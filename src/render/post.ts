import * as THREE from 'three';

const QUAD_VERT = `varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const TRI = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
const CAM = new THREE.Camera();

export class FullscreenPass {
  readonly mat: THREE.ShaderMaterial;
  private scene = new THREE.Scene();
  constructor(frag: string, uniforms: Record<string, THREE.IUniform>, defines: Record<string, unknown> = {}, blend = false) {
    this.mat = new THREE.ShaderMaterial({
      vertexShader: QUAD_VERT, fragmentShader: frag, uniforms, defines, depthTest: false, depthWrite: false,
      blending: blend ? THREE.AdditiveBlending : THREE.NoBlending, transparent: blend,
    });
    const m = new THREE.Mesh(TRI, this.mat);
    m.frustumCulled = false;
    this.scene.add(m);
  }
  get uniforms() { return this.mat.uniforms; }
  render(r: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget | null) {
    r.setRenderTarget(target);
    r.render(this.scene, CAM);
  }
}

const DOWN = /* glsl */ `
varying vec2 vUv; uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uFirst;
vec3 s(vec2 o) { return texture2D(tSrc, vUv + o * uTexel).rgb; }
void main() {
  vec3 a = s(vec2(-1.0)), b = s(vec2(1.0, -1.0)), c = s(vec2(-1.0, 1.0)), d = s(vec2(1.0));
  vec3 e = s(vec2(0.0));
  vec3 col = (a + b + c + d) * 0.1875 + e * 0.25;
  if (uFirst > 0.5) {
    // Soft threshold with luma weighting so single bright pixels do not flicker.
    col = min(col, vec3(12.0));
    float l = max(col.r, max(col.g, col.b));
    col *= smoothstep(0.55, 1.5, l) / (1.0 + l * 0.12);
  }
  gl_FragColor = vec4(col, 1.0);
}`;
const UP = /* glsl */ `
varying vec2 vUv; uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uGain;
vec3 s(vec2 o) { return texture2D(tSrc, vUv + o * uTexel).rgb; }
void main() {
  vec3 c = s(vec2(0.0)) * 4.0 + (s(vec2(1.0, 0.0)) + s(vec2(-1.0, 0.0)) + s(vec2(0.0, 1.0)) + s(vec2(0.0, -1.0))) * 2.0
    + s(vec2(1.0)) + s(vec2(-1.0)) + s(vec2(1.0, -1.0)) + s(vec2(-1.0, 1.0));
  gl_FragColor = vec4(c / 16.0 * uGain, 1.0);
}`;
const FINAL = /* glsl */ `
varying vec2 vUv; uniform sampler2D tScene, tBloom; uniform float uTime, uSpeed, uFade, uAspect, uFrost;
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
// ACES fit with partial luminance preservation, so deep blues stay blue and lamps stay warm.
vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
vec3 film(vec3 x) {
  float l = max(1e-5, dot(x, vec3(0.2126, 0.7152, 0.0722)));
  vec3 a = aces(x), b = x * (aces(vec3(l)).r / l);
  return mix(a, clamp(b, 0.0, 1.0), 0.32 * (1.0 - smoothstep(0.4, 1.4, l)));
}
void main() {
  vec2 c = vUv - 0.5;
  float r2 = dot(c * vec2(uAspect, 1.0) / 0.9, c * vec2(uAspect, 1.0) / 0.9);
  vec3 col;
  float blur = uSpeed * smoothstep(0.10, 0.62, r2);
  if (blur > 0.01) {
    // Edge-only radial streaking: speed is felt in peripheral vision, the line ahead stays sharp.
    float j = hash(gl_FragCoord.xy + fract(uTime) * 61.0);
    col = vec3(0.0);
    for (int i = 0; i < 6; i++) col += texture2D(tScene, vUv - c * blur * 0.042 * (float(i) + j) / 6.0).rgb;
    col /= 6.0;
  } else col = texture2D(tScene, vUv).rgb;
  col += texture2D(tBloom, vUv).rgb * 0.55;
  col *= 1.02 - 0.42 * smoothstep(0.15, 1.05, r2);
  col = film(col * 0.80);
  // Cool shadows, faintly warm highlights.
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(l), col, 1.10);
  col += vec3(-0.004, 0.001, 0.012) * (1.0 - l);
  col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));
  col += (hash(gl_FragCoord.xy + fract(uTime * 7.0) * 113.0) - 0.5) * 0.018;
  if (uFrost > 0.01) {
    // Snow on the goggles after a fall, melting from the centre out.
    vec2 q = c * vec2(uAspect, 1.0);
    mat2 R = mat2(0.80, 0.60, -0.60, 0.80);
    float n = vn(R * q * 8.0) * 0.6 + vn(R * R * q * 19.0) * 0.4;
    float m = smoothstep(0.0, 0.75, n * 0.65 + r2 * 1.15 - 1.30 + uFrost * 0.95);
    col = mix(col, vec3(0.62, 0.73, 0.90) * (0.85 + 0.2 * n), m * 0.8);
  }
  gl_FragColor = vec4(col * uFade, 1.0);
}`;

/** HDR scene target, small dual-filter bloom, single combined grade. */
export class Post {
  scene: THREE.WebGLRenderTarget;
  private mips: THREE.WebGLRenderTarget[] = [];
  private down = new FullscreenPass(DOWN, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uFirst: { value: 0 } });
  private up = new FullscreenPass(UP, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uGain: { value: 1 } }, {}, true);
  private final = new FullscreenPass(FINAL, { tScene: { value: null }, tBloom: { value: null }, uTime: { value: 0 }, uSpeed: { value: 0 }, uFade: { value: 1 }, uAspect: { value: 1 }, uFrost: { value: 0 } });
  speed = 0; fade = 1; frost = 0;

  constructor(samples: number) {
    this.scene = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    for (let i = 0; i < 6; i++) this.mips.push(new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter }));
  }

  resize(w: number, h: number) {
    this.scene.setSize(w, h);
    this.mips.forEach((m, i) => m.setSize(Math.max(2, w >> (i + 1)), Math.max(2, h >> (i + 1))));
  }

  render(r: THREE.WebGLRenderer, time: number) {
    let src = this.scene;
    this.mips.forEach((m, i) => {
      this.down.uniforms.tSrc.value = src.texture;
      this.down.uniforms.uTexel.value.set(1 / src.width, 1 / src.height);
      this.down.uniforms.uFirst.value = i === 0 ? 1 : 0;
      this.down.render(r, m);
      src = m;
    });
    const auto = r.autoClear;
    r.autoClear = false;
    for (let i = this.mips.length - 1; i > 0; i--) {
      this.up.uniforms.tSrc.value = this.mips[i].texture;
      this.up.uniforms.uTexel.value.set(1 / this.mips[i].width, 1 / this.mips[i].height);
      this.up.uniforms.uGain.value = 0.82;
      this.up.render(r, this.mips[i - 1]);
    }
    r.autoClear = auto;
    const u = this.final.uniforms;
    u.tScene.value = this.scene.texture;
    u.tBloom.value = this.mips[0].texture;
    u.uTime.value = time;
    u.uSpeed.value = this.speed;
    u.uFade.value = this.fade;
    u.uFrost.value = this.frost;
    u.uAspect.value = this.scene.width / this.scene.height;
    this.final.render(r, null);
  }
}
