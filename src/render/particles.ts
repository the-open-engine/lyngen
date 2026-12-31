import * as THREE from 'three';
import { AIR_GLSL } from './atmosphere.ts';

/**
 * Snow in the air. Particles are spawned once on the CPU and flown entirely on the GPU with drag, gravity
 * and wind solved in closed form, so big powder clouds cost nothing per frame.
 */
export class SnowSpray {
  readonly points: THREE.Points;
  private cap: number;
  private head = 0;
  private a: THREE.BufferAttribute; private v: THREE.BufferAttribute; private m: THREE.BufferAttribute;
  private mat: THREE.ShaderMaterial;
  time = 0;

  constructor(cap: number) {
    this.cap = cap;
    const g = new THREE.BufferGeometry();
    this.a = new THREE.BufferAttribute(new Float32Array(cap * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.v = new THREE.BufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.m = new THREE.BufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
    (this.m.array as Float32Array).fill(-100);
    g.setAttribute('position', this.a);
    g.setAttribute('aVel', this.v); // velocity, drag
    g.setAttribute('aMeta', this.m); // birth, life, size, alpha
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uTime: { value: 0 }, uH: { value: 1080 }, uWind: { value: new THREE.Vector3(1.6, 0, 0.5) } },
      vertexShader: /* glsl */ `
        attribute vec4 aVel, aMeta; uniform float uTime, uH; uniform vec3 uWind; varying float vA; varying vec3 vP; varying float vFine;
        void main() {
          float t = uTime - aMeta.x; float q = t / aMeta.y;
          if (q < 0.0 || q > 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; vA = 0.0; return; }
          float k = aVel.w; float e = (1.0 - exp(-k * t)) / k;
          // Drift towards wind and terminal velocity.
          vec3 term = uWind + vec3(0.0, -9.0 / k, 0.0);
          vec3 p = position + aVel.xyz * e + term * (t - e);
          vP = p;
          float grow = aMeta.z * (0.55 + 1.9 * sqrt(q));
          vec4 mv = viewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          float px = grow * projectionMatrix[1][1] * uH * 0.5 / max(0.4, -mv.z);
          gl_PointSize = clamp(px, 1.5, uH * 0.5);
          vFine = smoothstep(0.12, 0.05, aMeta.z);
          vA = aMeta.w * smoothstep(0.0, 0.06, q) * pow(1.0 - q, 1.3) * smoothstep(1.2 + grow, 3.6 + grow * 3.0, -mv.z) * min(1.0, px / 1.5);
        }`,
      fragmentShader: /* glsl */ `
        varying float vA; varying vec3 vP; varying float vFine; ${AIR_GLSL}
        void main() {
          float r = length(gl_PointCoord - 0.5) * 2.0;
          float a = mix(exp(-r * r * 3.2) - 0.04, 1.0 - smoothstep(0.5, 1.0, r), vFine) * vA;
          if (a < 0.004) discard;
          vec3 V = normalize(vP - cameraPosition);
          // Backlit powder glows when it drifts between you and the moon.
          float fwd = pow(max(dot(V, MOON_D), 0.0), 3.0);
          vec3 c = vec3(0.30, 0.42, 0.68) + vec3(0.62, 0.76, 1.0) * (0.34 + 1.3 * fwd);
          gl_FragColor = vec4(applyAir(c, vP), a);
        }`,
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 70;
  }

  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, drag: number, life: number, size: number, alpha: number) {
    const i = this.head;
    this.head = (i + 1) % this.cap;
    this.a.setXYZ(i, x, y, z);
    this.v.setXYZW(i, vx, vy, vz, drag);
    this.m.setXYZW(i, this.time, life, size, alpha);
    this.a.addUpdateRange(i * 3, 3); this.v.addUpdateRange(i * 4, 4); this.m.addUpdateRange(i * 4, 4);
    this.a.needsUpdate = this.v.needsUpdate = this.m.needsUpdate = true;
  }

  /** A burst, e.g. a landing, a fall, or snow shaken from a tree. */
  burst(x: number, y: number, z: number, n: number, o: { vx?: number; vy?: number; vz?: number; spread: number; up: number; size: number; life: number; alpha: number; area: number; tall?: number }) {
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random());
      const s = o.spread * (0.3 + 0.7 * Math.random());
      const c = Math.cos(a), si = Math.sin(a);
      this.emit(x + c * r * o.area, y + 0.05 + Math.random() * (o.tall ?? 0.2), z + si * r * o.area,
        (o.vx ?? 0) * (0.3 + 0.6 * Math.random()) + c * s, (o.vy ?? 0) + o.up * (0.2 + Math.random()), (o.vz ?? 0) * (0.3 + 0.6 * Math.random()) + si * s,
        1.8 + Math.random() * 2.4, o.life * (0.5 + 0.8 * Math.random()), o.size * (0.4 + Math.random()), o.alpha * (0.5 + 0.5 * Math.random()));
    }
  }

  update(time: number, height: number) {
    this.time = time;
    this.mat.uniforms.uTime.value = time;
    this.mat.uniforms.uH.value = height;
  }

  afterRender() { this.a.clearUpdateRanges(); this.v.clearUpdateRanges(); this.m.clearUpdateRanges(); }
}

/** Ambient ice crystals in a box that wraps around the camera; also the main cue for speed. */
export class AirCrystals {
  readonly points: THREE.Points;
  private mat: THREE.ShaderMaterial;
  constructor(n: number) {
    const p = new Float32Array(n * 3), s = new Float32Array(n);
    for (let i = 0; i < n; i++) { p.set([Math.random(), Math.random(), Math.random()], i * 3); s[i] = Math.random(); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(s, 1));
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uOff: { value: new THREE.Vector3() }, uH: { value: 1080 }, uTime: { value: 0 }, uAmt: { value: 1 } },
      vertexShader: /* glsl */ `
        attribute float aSeed; uniform vec3 uOff; uniform float uH, uTime, uAmt; varying float vA; varying vec3 vP;
        void main() {
          vec3 B = vec3(44.0, 26.0, 44.0);
          vec3 w = position * B + uOff + vec3(sin(uTime * 0.7 + aSeed * 40.0), cos(uTime * 0.5 + aSeed * 70.0) * 0.6, sin(uTime * 0.6 + aSeed * 90.0)) * 0.5;
          vec3 rel = mod(w - cameraPosition, B) - B * 0.5;
          vP = cameraPosition + rel;
          vec4 mv = viewMatrix * vec4(vP, 1.0);
          gl_Position = projectionMatrix * mv;
          float px = (0.018 + 0.030 * aSeed * aSeed) * projectionMatrix[1][1] * uH * 0.5 / max(0.3, -mv.z);
          gl_PointSize = max(px, 1.4);
          vA = min(1.0, px / 1.4) * smoothstep(1.6, 4.5, -mv.z) * (1.0 - smoothstep(13.0, 22.0, length(rel))) * 0.75 * step(aSeed, uAmt);
        }`,
      fragmentShader: /* glsl */ `
        varying float vA; varying vec3 vP; ${AIR_GLSL}
        void main() {
          float r = length(gl_PointCoord - 0.5) * 2.0;
          float a = (1.0 - smoothstep(0.3, 1.0, r)) * vA;
          if (a < 0.01) discard;
          float f = pow(max(dot(normalize(vP - cameraPosition), MOON_D), 0.0), 4.0);
          gl_FragColor = vec4(vec3(0.50, 0.62, 0.86) * (0.75 + 1.6 * f), a);
        }`,
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 71;
  }
  update(time: number, dt: number, height: number, amount: number, wind: number) {
    const o = this.mat.uniforms.uOff.value as THREE.Vector3;
    o.x += (1.2 + wind * 6) * dt; o.y -= 0.75 * dt; o.z += (0.3 + wind * 2) * dt;
    this.mat.uniforms.uTime.value = time;
    this.mat.uniforms.uH.value = height;
    this.mat.uniforms.uAmt.value = amount;
  }
}

/** Collectable motes of aurora. */
export class WispField {
  readonly points: THREE.Points;
  private mat: THREE.ShaderMaterial;
  private st: THREE.BufferAttribute;
  constructor(list: { x: number; y: number; z: number }[]) {
    const g = new THREE.BufferGeometry();
    const p = new Float32Array(list.length * 3);
    list.forEach((w, i) => p.set([w.x, w.y, w.z], i * 3));
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    this.st = new THREE.BufferAttribute(new Float32Array(list.length).fill(-1), 1);
    g.setAttribute('aTaken', this.st);
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 }, uH: { value: 1080 } },
      vertexShader: /* glsl */ `
        attribute float aTaken; uniform float uTime, uH; varying float vA; varying float vS;
        void main() {
          vec3 p = position; float ph = position.x * 1.7 + position.z * 0.31;
          p.y += sin(uTime * 1.7 + ph) * 0.12;
          float t = aTaken < 0.0 ? 0.0 : uTime - aTaken;
          p.y += t * 3.0;
          vec4 mv = viewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          float dist = length(mv.xyz);
          float px = (1.05 + t * 7.0) * projectionMatrix[1][1] * uH * 0.5 / max(1.0, -mv.z);
          gl_PointSize = clamp(px, 3.0, uH * 0.4);
          vA = (1.0 - smoothstep(140.0, 230.0, dist)) * (aTaken < 0.0 ? 1.0 : exp(-t * 5.0)) * smoothstep(0.5, 2.0, dist);
          vS = 0.8 + 0.2 * sin(uTime * 3.1 + ph);
        }`,
      fragmentShader: /* glsl */ `
        varying float vA; varying float vS;
        void main() {
          float r = length(gl_PointCoord - 0.5) * 2.0;
          float core = exp(-r * r * 42.0), halo = pow(max(0.0, 1.0 - r), 3.0);
          gl_FragColor = vec4((vec3(0.7, 1.5, 1.1) * core * 1.8 + vec3(0.06, 0.62, 0.36) * halo * 0.5) * vA * vS, 1.0);
        }`,
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 65;
  }
  take(i: number, time: number) { this.st.setX(i, time); this.st.needsUpdate = true; }
  reset() { (this.st.array as Float32Array).fill(-1); this.st.needsUpdate = true; }
  update(time: number, h: number) { this.mat.uniforms.uTime.value = time; this.mat.uniforms.uH.value = h; }
}
