import * as THREE from 'three';
import { AIR_GLSL, LAYER_REFLECT } from './atmosphere.ts';
import { FullscreenPass } from './post.ts';

const AURORA_FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D uNoise; uniform float uTime, uLevel;
float hash(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
// Curtains are the zero-crossings of slow warped noise, stretched east-west like the real oval.
float curtain(vec2 p, float lod, out float rays) {
  vec2 q = p * vec2(0.030, 0.062);
  vec2 w = texture2D(uNoise, q * 0.42 + vec2(uTime * 0.0011, -uTime * 0.0006)).ra - 0.5;
  q += w * vec2(0.22, 0.10);
  float n = texture2D(uNoise, q * 0.36 + vec2(uTime * 0.0016, 0.11), 2.0 + lod).a - 0.5;
  float line = exp(-abs(n) * 30.0);
  float mask = smoothstep(0.40, 0.68, texture2D(uNoise, q * 0.16 + vec2(-uTime * 0.0009, 0.63), 2.0).r + 0.16 * uLevel);
  float r = texture2D(uNoise, p * vec2(0.115, 0.03) + vec2(uTime * 0.006, 0.0), lod).r;
  float r2 = texture2D(uNoise, p * vec2(0.36, 0.06) - vec2(uTime * 0.011, 0.0), lod).a;
  rays = smoothstep(0.22, 0.78, r) * (0.45 + 0.9 * smoothstep(0.3, 0.75, r2));
  // The main arc hangs over the fjord, always ahead of the rider, folding slowly.
  float fold = texture2D(uNoise, vec2(p.x * 0.021 + uTime * 0.0021, 0.37), 1.0).r - 0.5;
  float fold2 = texture2D(uNoise, vec2(p.x * 0.077 - uTime * 0.0034, 0.71), 1.0).a - 0.5;
  float arc = p.y + 4.9 + fold * 7.0 + fold2 * 1.5 + p.x * 0.12;
  float hero = exp(-abs(arc) * 3.4) * 1.25 * smoothstep(0.30, 0.52, texture2D(uNoise, vec2(p.x * 0.016 - uTime * 0.0012, 0.9), 2.0).a + 0.12 * uLevel);
  return line * mask * 0.75 + hero;
}
void main() {
  vec2 q = vUv * 2.0 - 1.0;
  float r2 = dot(q, q);
  if (r2 > 1.0) { gl_FragColor = vec4(0.0); return; }
  vec3 d = vec3(2.0 * q.x, 1.0 - r2, 2.0 * q.y) / (1.0 + r2);
  vec3 acc = vec3(0.0);
  if (d.y > 0.015) {
    float j = hash(gl_FragCoord.xy);
    vec2 per = d.xz / max(d.y, 0.03);
    float lod = clamp(log2(0.30 / max(d.y, 0.02)), 0.0, 4.0);
    for (int i = 0; i < STEPS; i++) {
      float a = (float(i) + j) / float(STEPS);
      float alt = 1.0 + 2.6 * a;
      float rays;
      float c = curtain(per * alt, lod, rays);
      float prof = smoothstep(0.0, 0.05, a) * exp(-a * 3.6);
      vec3 col = mix(vec3(0.10, 1.0, 0.42), vec3(0.08, 0.62, 0.72), smoothstep(0.08, 0.4, a));
      col = mix(col, vec3(0.50, 0.14, 0.78), smoothstep(0.32, 0.85, a));
      // Active curtains get a crimson-pink hem.
      col += vec3(0.75, 0.10, 0.36) * smoothstep(0.10, 0.0, a) * uLevel * 0.7;
      acc += col * c * prof * mix(0.7, rays, 0.35 + 0.6 * a + 0.2 * uLevel);
    }
    acc *= 7.5 / float(STEPS) * smoothstep(0.06, 0.24, d.y);
    // Diffuse veil under the arcs.
    acc += vec3(0.03, 0.22, 0.13) * exp(-pow((d.y - 0.22) * 4.2, 2.0)) * smoothstep(0.4, -0.7, d.z) * 0.22;
  }
  gl_FragColor = vec4(acc * (0.55 + 1.15 * uLevel), 1.0);
}`;

const SKY_FRAG = /* glsl */ `
varying vec3 vDir;
uniform sampler2D uAurora, uNoise; uniform float uTime; uniform vec2 uTexel;
${AIR_GLSL}
float h13(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
void main() {
  vec3 d = normalize(vDir);
  vec3 c = skyBase(d);
  float up = smoothstep(-0.02, 0.05, d.y);
  // Stars, fading into the twilight band.
  vec3 sp = d * 165.0; vec3 id = floor(sp); vec3 fr = fract(sp) - 0.5;
  float h = h13(id);
  float fade = smoothstep(0.06, 0.5, d.y);
  if (h > 0.985) {
    vec3 o = (vec3(h13(id + 3.1), h13(id + 7.7), h13(id + 11.3)) - 0.5) * 0.6;
    float s = smoothstep(0.16, 0.0, length(fr - o));
    float mag = pow(fract(h * 917.0), 5.0);
    float tw = 0.75 + 0.25 * sin(uTime * (2.0 + 5.0 * fract(h * 331.0)) + h * 900.0);
    c += mix(vec3(0.75, 0.86, 1.0), vec3(1.0, 0.86, 0.7), fract(h * 53.0)) * s * (0.12 + 1.9 * mag) * tw * fade;
  }
  // Thin cirrus catching the last light.
  vec2 cp = d.xz / (d.y + 0.16);
  float ci = texture2D(uNoise, cp * vec2(0.035, 0.12) + vec2(uTime * 0.0004, 0.2)).r * 0.6 + texture2D(uNoise, cp * vec2(0.11, 0.33) + 0.5).a * 0.4;
  ci = smoothstep(0.52, 0.86, ci) * smoothstep(0.02, 0.12, d.y) * (1.0 - smoothstep(0.3, 0.7, d.y));
  float az = dot(d.xz / max(length(d.xz), 1e-4), GLOW_D) * 0.5 + 0.5;
  c += mix(vec3(0.05, 0.08, 0.16), vec3(0.52, 0.22, 0.25), pow(az, 3.0) * exp(-max(d.y, 0.0) * 3.0)) * ci * 0.55;
  // Moon.
  float m = dot(d, MOON_D);
  float disc = smoothstep(0.99988, 0.99992, m);
  vec3 mr = normalize(cross(MOON_D, vec3(0.0, 1.0, 0.0)));
  vec2 mp = vec2(dot(d, mr), dot(d, cross(mr, MOON_D))) * 34.0;
  float maria = texture2D(uNoise, mp * 0.35 + 0.3).r;
  c = mix(c, vec3(2.5, 2.6, 2.75) * (0.62 + 0.5 * smoothstep(0.35, 0.6, maria)), disc);
  // Aurora sits behind haze but in front of the stars.
  vec2 auv = d.xz / (1.0 + max(d.y, 0.0)) * 0.5 + 0.5;
  vec3 au = texture2D(uAurora, auv + uTexel * vec2(0.9, 0.4)).rgb + texture2D(uAurora, auv + uTexel * vec2(-0.4, 0.9)).rgb
    + texture2D(uAurora, auv + uTexel * vec2(-0.9, -0.4)).rgb + texture2D(uAurora, auv + uTexel * vec2(0.4, -0.9)).rgb;
  c += au * 0.25 * up * (1.0 - 0.75 * disc);
  gl_FragColor = vec4(c, 1.0);
}`;

export class Sky {
  readonly mesh: THREE.Mesh;
  readonly aurora: THREE.WebGLRenderTarget;
  private pass: FullscreenPass;
  private mat: THREE.ShaderMaterial;
  private frame = 0;

  constructor(noise: THREE.Texture, size: number, steps: number) {
    this.aurora = new THREE.WebGLRenderTarget(size, size, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.pass = new FullscreenPass(AURORA_FRAG, { uNoise: { value: noise }, uTime: { value: 0 }, uLevel: { value: 0.4 } }, { STEPS: steps });
    this.mat = new THREE.ShaderMaterial({
      vertexShader: `varying vec3 vDir; void main() { vDir = position; vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }`,
      fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false,
      uniforms: { uAurora: { value: this.aurora.texture }, uNoise: { value: noise }, uTime: { value: 0 }, uTexel: { value: new THREE.Vector2(1.3 / size, 1.3 / size) } },
    });
    this.mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(10, 3), this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 50;
    this.mesh.layers.enable(LAYER_REFLECT);
  }

  update(r: THREE.WebGLRenderer, time: number, level: number) {
    this.mat.uniforms.uTime.value = time;
    if (this.frame++ % 2) return;
    this.pass.uniforms.uTime.value = time;
    this.pass.uniforms.uLevel.value = level;
    this.pass.render(r, this.aurora);
  }
}
