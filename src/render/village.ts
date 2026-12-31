import * as THREE from 'three';
import type { HeightField } from '../world/heightfield.ts';
import type { CabinSite } from '../world/scatter.ts';
import { makeRng, smooth } from '../core/math.ts';
import { FINISH_D } from '../world/layout.ts';
import { AIR_GLSL, LAYER_REFLECT } from './atmosphere.ts';
import { box, merge, paint, tube } from './geo.ts';

type RGB = [number, number, number];
const REDS: RGB[] = [[0.58, 0.040, 0.028], [0.66, 0.056, 0.034], [0.50, 0.036, 0.028], [0.60, 0.066, 0.040], [0.54, 0.038, 0.026]];
const WHITE: RGB = [0.72, 0.74, 0.78];
const SNOW: RGB = [0.80, 0.87, 0.96];
const WOOD: RGB = [0.075, 0.058, 0.048];
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

interface Glow { x: number; y: number; z: number; size: number; power: number; tint: number }

/** Rorbuer on stilts, jetty, drying racks, boat, finish lanterns and bonfire. */
export class Village {
  readonly group = new THREE.Group();
  readonly firePos = new THREE.Vector3();
  private glowMat: THREE.ShaderMaterial;
  private flameMat: THREE.ShaderMaterial;
  private smokeMat: THREE.ShaderMaterial;
  private boat = new THREE.Group();

  constructor(field: HeightField, cabins: CabinSite[]) {
    const solid: THREE.BufferGeometry[] = [];
    const lit: THREE.BufferGeometry[] = [];
    const glows: Glow[] = [];
    const smoke: THREE.Vector3[] = [];
    const rng = makeRng(808);

    cabins.forEach((c, idx) => {
      const M = new THREE.Matrix4().compose(V(c.x, c.y, c.z), new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), c.rot), V(1, 1, 1));
      const put = (g: THREE.BufferGeometry, list = solid) => list.push(g.applyMatrix4(M));
      const { w, l } = c;
      const h = 3.0, pitch = 0.72, rise = (w / 2) * Math.tan(pitch), red = REDS[c.tone];
      // Clad walls: slim battens catch the light like real vertical panelling.
      put(box(w, h, l, 0, h / 2, 0, red));
      for (let x = -w / 2 + 0.3; x < w / 2; x += 0.42) for (const s of [-1, 1]) put(box(0.06, h, 0.05, x, h / 2, s * (l / 2 + 0.02), red.map((v) => v * 1.25) as RGB));
      for (let z = -l / 2 + 0.3; z < l / 2; z += 0.42) for (const s of [-1, 1]) put(box(0.05, h, 0.06, s * (w / 2 + 0.02), h / 2, z, red.map((v) => v * 1.25) as RGB));
      // Gables.
      const gable = new THREE.BufferGeometry();
      const gz = l / 2;
      gable.setAttribute('position', new THREE.Float32BufferAttribute([-w / 2, h, gz, w / 2, h, gz, 0, h + rise, gz, w / 2, h, -gz, -w / 2, h, -gz, 0, h + rise, -gz], 3));
      gable.computeVertexNormals();
      put(paint(gable, () => red));
      // Roof: dark slab, thick snow, white bargeboards.
      const rl = w / 2 / Math.cos(pitch) + 0.45;
      for (const s of [-1, 1]) {
        const cx = (s * (w / 4 + 0.13)), cy = h + rise / 2 - 0.08;
        put(box(rl, 0.12, l + 0.9, cx, cy, 0, WOOD, 0, 0, -s * pitch));
        put(box(rl - 0.06, 0.34 + 0.1 * rng(), l + 0.7, cx + s * 0.13, cy + 0.2, 0, SNOW, 0, 0, -s * pitch));
        for (const e of [-1, 1]) put(box(rl, 0.2, 0.07, cx, cy + 0.02, e * (l / 2 + 0.47), WHITE, 0, 0, -s * pitch));
        for (const e of [-1, 1]) put(box(0.16, h, 0.16, s * w / 2, h / 2, e * l / 2, WHITE));
      }
      put(box(0.55, 0.42, l + 0.72, 0, h + rise + 0.18, 0, SNOW));
      // Windows: warm panes behind white frames.
      const pane = (x: number, y: number, z: number, side: 'x' | 'z', s: number, big = 1) => {
        const pw = 0.95 * big, ph = 1.05;
        const heat = 0.65 + rng() * 0.7;
        const out = 0.06;
        const lamp: RGB = [2.9 * heat, 1.28 * heat, 0.36 * heat];
        if (side === 'z') {
          put(box(pw, ph, 0.05, x, y, z + s * out, lamp), lit);
          put(box(pw + 0.24, 0.12, 0.1, x, y + ph / 2 + 0.05, z + s * 0.08, WHITE)); put(box(pw + 0.24, 0.12, 0.12, x, y - ph / 2 - 0.05, z + s * 0.08, WHITE));
          for (const e of [-1, 0, 1]) put(box(e ? 0.12 : 0.05, ph, 0.1, x + (e * (pw + 0.1)) / 2, y, z + s * 0.08, WHITE));
        } else {
          put(box(0.05, ph, pw, x + s * out, y, z, lamp), lit);
          put(box(0.1, 0.12, pw + 0.24, x + s * 0.08, y + ph / 2 + 0.05, z, WHITE)); put(box(0.12, 0.12, pw + 0.24, x + s * 0.08, y - ph / 2 - 0.05, z, WHITE));
          for (const e of [-1, 0, 1]) put(box(0.1, ph, e ? 0.12 : 0.05, x + s * 0.08, y, z + (e * (pw + 0.1)) / 2, WHITE));
        }
      };
      for (const s of [-1, 1]) {
        pane(-w * 0.24, 1.65, s * l / 2, 'z', s); pane(w * 0.24, 1.65, s * l / 2, 'z', s);
        if (rng() > 0.3) pane(0, h + rise * 0.36, s * l / 2, 'z', s, 0.72);
        for (const f of [-0.28, 0.08, 0.34]) if (rng() > 0.25) pane(s * w / 2, 1.65, f * l, 'x', s);
      }
      put(box(0.95, 2.05, 0.08, 0, 1.03, l / 2 + 0.05, [0.12, 0.14, 0.15]));
      // Deck, snow on deck, stilts, rail.
      put(box(w + 2.2, 0.18, l + 2.6, 0, -0.1, 0, WOOD));
      put(box(w + 2.0, 0.1, l + 2.4, 0, 0.03, 0, SNOW));
      for (let i = -1; i <= 1; i++) for (let j = -2; j <= 2; j++) put(paint(tube(V(i * (w / 2 + 0.7), -6, j * (l / 4 + 0.5)), V(i * (w / 2 + 0.7), 0, j * (l / 4 + 0.5)), 0.13, 0.12, 5), () => WOOD));
      for (const y of [0.55, 1.0]) put(box(w + 2.1, 0.07, 0.07, 0, y, -l / 2 - 1.2, WOOD));
      for (let x = -w / 2 - 1; x <= w / 2 + 1; x += 1.4) put(box(0.08, 1.05, 0.08, x, 0.5, -l / 2 - 1.2, WOOD));
      // Chimney.
      put(box(0.6, 1.5, 0.6, w * 0.17, h + rise * 0.92, -l * 0.2, [0.16, 0.13, 0.13]));
      put(box(0.72, 0.16, 0.72, w * 0.17, h + rise * 0.92 + 0.8, -l * 0.2, SNOW));
      if (idx % 3 !== 1) smoke.push(V(w * 0.17, h + rise + 0.9, -l * 0.2).applyMatrix4(M));

      const g = (x: number, y: number, z: number, size: number, power: number) => {
        const p = V(x, y, z).applyMatrix4(M);
        glows.push({ x: p.x, y: p.y, z: p.z, size, power, tint: rng() });
      };
      g(0, 1.8, l / 2 + 0.7, 5.5, 0.34); g(0, 1.8, -l / 2 - 0.7, 5.5, 0.34);
      g(-w / 2 - 0.6, 1.8, 0, 4.2, 0.26); g(w / 2 + 0.6, 1.8, 0, 4.2, 0.26);
      field.addWarmLight(c.x, c.z, 24, 0.85);
    });

    // Finish: two lantern poles, a bonfire, and a jetty running out from it.
    const lantern = (x: number, z: number, h = 2.6, base?: number) => {
      const y = base ?? field.heightAt(x, z);
      solid.push(paint(tube(V(x, y - 0.4, z), V(x, y + h, z), 0.07, 0.05, 5), () => WOOD));
      solid.push(box(0.36, 0.07, 0.36, x, y + h + 0.36, z, SNOW));
      lit.push(box(0.2, 0.3, 0.2, x, y + h + 0.16, z, [4.6, 2.1, 0.62]));
      glows.push({ x, y: y + h + 0.16, z, size: 2.6, power: 0.8, tint: 0.5 });
      if (base === undefined) field.addWarmLight(x, z, 13, 0.75);
    };
    for (let k = 0; k < 5; k++) for (const s of [-1, 1]) lantern(s * (13 + k * 1.1), -(FINISH_D - 8 + k * 15));
    const fx = 9, fz = -2632;
    const fy = field.heightAt(fx, fz);
    this.firePos.set(fx, fy + 0.5, fz);
    for (let k = 0; k < 7; k++) {
      const a = (k / 7) * Math.PI * 2;
      solid.push(paint(tube(V(fx + Math.cos(a) * 0.75, fy, fz + Math.sin(a) * 0.75), V(fx, fy + 1.15, fz), 0.09, 0.05, 5), () => [0.03, 0.02, 0.018]));
    }
    glows.push({ x: fx, y: fy + 0.9, z: fz, size: 11, power: 0.7, tint: 0 });
    for (let k = 0; k < 5; k++) {
      const a = 0.6 + k * 1.05;
      solid.push(box(1.7, 0.42, 0.42, fx + Math.cos(a) * 3.5, fy + 0.2, fz + Math.sin(a) * 3.5, WOOD, 0, -a + Math.PI / 2, 0));
      solid.push(box(1.66, 0.12, 0.4, fx + Math.cos(a) * 3.5, fy + 0.45, fz + Math.sin(a) * 3.5, SNOW, 0, -a + Math.PI / 2, 0));
    }
    field.addWarmLight(fx, fz, 30, 1.1);

    const jz0 = -2676, jl = 46, jy = 1.5;
    solid.push(box(3.4, 0.2, jl, 0, jy, jz0 - jl / 2, WOOD), box(2.9, 0.1, jl - 0.4, 0, jy + 0.13, jz0 - jl / 2, SNOW));
    solid.push(box(11, 0.2, 3.6, 0, jy, jz0 - jl, WOOD), box(10.6, 0.1, 3.2, 0, jy + 0.13, jz0 - jl, SNOW));
    for (let z = 2; z <= jl; z += 5.5) for (const s of [-1, 1]) {
      solid.push(paint(tube(V(s * 1.6, -5, jz0 - z), V(s * 1.6, jy + (z % 11 < 6 ? 0.9 : 0), jz0 - z), 0.15, 0.13, 6), () => WOOD));
      if (z % 11 < 6) lantern(s * 1.6, jz0 - z, 1.5, jy);
    }

    // Stockfish racks (hjell).
    for (const [rx, rz] of [[-52, -2604], [47, -2608], [128, -2600]] as const) {
      for (let k = 0; k < 5; k++) {
        const z = rz - k * 3.2, y = field.heightAt(rx, z);
        for (const s of [-1, 1]) solid.push(paint(tube(V(rx + s * 2.3, y - 0.3, z), V(rx - s * 0.25, y + 3.9, z), 0.08, 0.06, 4), () => WOOD));
      }
      const y = field.heightAt(rx, rz - 6.4);
      for (const [ox, oy] of [[0, 3.6], [-0.75, 2.4], [0.75, 2.4], [-1.4, 1.35], [1.4, 1.35]]) {
        solid.push(box(0.09, 0.09, 13.6, rx + ox, y + oy, rz - 6.4, WOOD), box(0.12, 0.06, 13.4, rx + ox, y + oy + 0.07, rz - 6.4, SNOW));
        if (oy < 3) for (let k = 0; k < 26; k++) solid.push(box(0.09, 0.42 + rng() * 0.15, 0.13, rx + ox, y + oy - 0.27, rz - 0.3 - k * 0.48, [0.27, 0.235, 0.19], (rng() - 0.5) * 0.3));
      }
    }

    // Fishing boat at the end of the jetty.
    const hull = new THREE.BoxGeometry(2.7, 1.5, 8.4, 4, 3, 12);
    const hp = hull.attributes.position;
    for (let i = 0; i < hp.count; i++) {
      const t = hp.getZ(i) / 4.2, v = (hp.getY(i) + 0.75) / 1.5;
      const bow = t < 0 ? 1 - Math.pow(-t, 2.4) * 0.94 : 1 - Math.pow(t, 4) * 0.3;
      hp.setX(i, hp.getX(i) * bow * (0.5 + 0.5 * Math.sqrt(v)));
      hp.setY(i, hp.getY(i) + (t < 0 ? t * t * 0.75 * v : t * t * 0.2 * v));
    }
    hull.computeVertexNormals();
    const bp = [
      paint(hull, (p) => (p.y > 0.5 ? [0.62, 0.65, 0.7] : p.y > 0.28 ? [0.04, 0.12, 0.24] : [0.5, 0.53, 0.58])),
      box(1.7, 1.6, 2.1, 0, 1.5, 1.4, [0.66, 0.68, 0.72]), box(1.9, 0.12, 2.4, 0, 2.36, 1.4, SNOW), box(1.9, 0.1, 5.2, 0, 0.72, -0.4, SNOW),
      paint(tube(V(0, 2.3, 1.4), V(0, 5, 1.6), 0.06, 0.03, 5), () => WOOD), paint(tube(V(0, 0.9, -1.4), V(0, 3.6, -1.7), 0.06, 0.03, 5), () => WOOD),
    ];
    const boatMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const bm = new THREE.Mesh(merge(bp), boatMat);
    const bw = new THREE.Mesh(merge([box(1.74, 0.5, 1.7, 0, 1.75, 1.35, [2.6, 1.25, 0.42]), box(1.3, 0.5, 2.14, 0, 1.75, 1.4, [2.6, 1.25, 0.42]), box(0.14, 0.14, 0.14, 0, 5.05, 1.6, [6, 5, 3.6])]), new THREE.MeshBasicMaterial({ vertexColors: true }));
    this.boat.add(bm, bw);
    this.boat.position.set(8.4, 0.15, jz0 - jl + 1);
    glows.push({ x: 8.4, y: 5.2, z: jz0 - jl + 2.6, size: 3, power: 0.8, tint: 1 });

    // A handful of lit farms on the far shore, so the fjord feels inhabited.
    for (let k = 0; k < 34; k++) {
      const g = (k * 0.618) % 1;
      glows.push({ x: -5200 + g * 10400 + rng() * 260, y: 14 + rng() * 34, z: -(6330 + rng() * 500), size: 5, power: 0.5 + rng() * 0.5, tint: rng() * 0.6 });
    }

    const wallMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const walls = new THREE.Mesh(merge(solid), wallMat);
    walls.castShadow = walls.receiveShadow = true;
    const lights = new THREE.Mesh(merge(lit), new THREE.MeshBasicMaterial({ vertexColors: true }));
    this.group.add(walls, lights, this.boat);

    // --- Light halos. Clamped to a minimum pixel size: this is what makes the village visible from the summit.
    const n = glows.length;
    const pos = new Float32Array(n * 3), dat = new Float32Array(n * 3);
    glows.forEach((g, i) => { pos.set([g.x, g.y, g.z], i * 3); dat.set([g.size, g.power, g.tint], i * 3); });
    const gg = new THREE.BufferGeometry();
    gg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    gg.setAttribute('aGlow', new THREE.BufferAttribute(dat, 3));
    this.glowMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uH: { value: 1080 }, uTime: { value: 0 } },
      vertexShader: /* glsl */ `
        attribute vec3 aGlow; uniform float uH, uTime; varying vec3 vC; varying float vCore; ${AIR_GLSL}
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          // Pull towards the eye so halos are not cut in half by their own wall.
          mv.xyz *= 1.0 - min(1.2, aGlow.x * 0.25) / max(4.0, length(mv.xyz));
          gl_Position = projectionMatrix * mv;
          float px = aGlow.x * projectionMatrix[1][1] * uH * 0.5 / max(1.0, -mv.z);
          float mn = uH * 0.0062;
          gl_PointSize = max(px, mn);
          vCore = smoothstep(mn * 5.0, mn * 1.2, px);
          float tw = 0.92 + 0.08 * sin(uTime * (3.0 + aGlow.z * 5.0) + aGlow.z * 60.0);
          vC = mix(vec3(1.0, 0.42, 0.11), vec3(1.0, 0.70, 0.38), aGlow.z) * aGlow.y * tw * airTransmit(position) * smoothstep(1.0, 9.0, -mv.z);
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vC; varying float vCore;
        void main() {
          float r = length(gl_PointCoord - 0.5) * 2.0;
          float a = pow(max(0.0, 1.0 - r), 2.6);
          gl_FragColor = vec4(vC * (a * 0.55 + vCore * (2.8 * exp(-r * r * 9.0))), 1.0);
        }`,
    });
    const halo = new THREE.Points(gg, this.glowMat);
    halo.frustumCulled = false;
    halo.renderOrder = 60;
    this.group.add(halo);

    // --- Bonfire: crossed cards of licking flame.
    const fg = new THREE.PlaneGeometry(2.3, 2.9);
    fg.translate(0, 1.35, 0);
    this.flameMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, uniforms: { uTime: { value: 0 } },
      vertexShader: `varying vec2 vUv; void main() { vUv = uv; vec4 c = modelViewMatrix * vec4(0.0, position.y, 0.0, 1.0); c.x += position.x; gl_Position = projectionMatrix * c; }`,
      fragmentShader: /* glsl */ `
        varying vec2 vUv; uniform float uTime;
        float h(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
        float n(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
        void main() {
          vec2 p = vec2((vUv.x - 0.5) * 2.0, vUv.y);
          float f = n(vec2(p.x * 3.0, p.y * 3.2 - uTime * 3.4)) * 0.6 + n(vec2(p.x * 7.0, p.y * 7.0 - uTime * 6.1)) * 0.4;
          p.x += (f - 0.5) * 0.7 * p.y;
          float body = 1.0 - smoothstep(0.0, 0.62 * (1.0 - p.y * 0.95), abs(p.x));
          float a = body * smoothstep(0.98, 0.15, p.y + (f - 0.5) * 0.8) * smoothstep(0.0, 0.08, p.y);
          gl_FragColor = vec4(mix(vec3(1.6, 0.22, 0.03), vec3(4.6, 2.3, 0.65), a * a) * a * 1.3, 1.0);
        }`,
    });
    const flame = new THREE.Mesh(fg, this.flameMat);
    flame.position.set(fx, fy, fz);
    flame.renderOrder = 61;
    this.group.add(flame);

    // --- Chimney smoke.
    const per = 16;
    const sp = new Float32Array(smoke.length * per * 3), sd = new Float32Array(smoke.length * per);
    smoke.forEach((p, i) => { for (let k = 0; k < per; k++) { sp.set([p.x, p.y, p.z], (i * per + k) * 3); sd[i * per + k] = k / per + i * 7; } });
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(sp, 3));
    sg.setAttribute('aPhase', new THREE.BufferAttribute(sd, 1));
    this.smokeMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { uH: { value: 1080 }, uTime: { value: 0 } },
      vertexShader: /* glsl */ `
        attribute float aPhase; uniform float uH, uTime; varying float vA; varying vec3 vP;
        void main() {
          float t = fract(aPhase + uTime * 0.05); float s = floor(aPhase);
          vec3 p = position + vec3(t * t * 9.0 + sin(t * 9.0 + s) * 0.5 * t, t * 9.5, -t * t * 3.0);
          vP = p; vA = smoothstep(0.0, 0.08, t) * (1.0 - t) * (1.0 - t);
          vec4 mv = viewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = (0.7 + t * 4.2) * projectionMatrix[1][1] * uH * 0.5 / max(1.0, -mv.z);
        }`,
      fragmentShader: /* glsl */ `
        varying float vA; varying vec3 vP; ${AIR_GLSL}
        void main() {
          float r = length(gl_PointCoord - 0.5) * 2.0;
          float a = pow(max(0.0, 1.0 - r), 1.6) * vA * 0.42;
          if (a < 0.004) discard;
          gl_FragColor = vec4(applyAir(vec3(0.115, 0.15, 0.25), vP), a);
        }`,
    });
    const sm = new THREE.Points(sg, this.smokeMat);
    sm.frustumCulled = false;
    sm.renderOrder = 59;
    this.group.add(sm);

    this.group.traverse((o) => o.layers.enable(LAYER_REFLECT));
  }

  update(time: number, height: number, light: THREE.PointLight, camDist: number) {
    this.glowMat.uniforms.uTime.value = this.flameMat.uniforms.uTime.value = this.smokeMat.uniforms.uTime.value = time;
    this.glowMat.uniforms.uH.value = this.smokeMat.uniforms.uH.value = height;
    this.boat.position.y = 0.1 + Math.sin(time * 0.9) * 0.07;
    this.boat.rotation.z = Math.sin(time * 0.7) * 0.025;
    light.position.copy(this.firePos).y += 0.7;
    const fl = 0.8 + 0.12 * Math.sin(time * 11) + 0.1 * Math.sin(time * 17.3 + 1) + 0.06 * Math.sin(time * 31);
    light.intensity = 62 * fl * (1 - smooth(250, 330, camDist));
  }
}
