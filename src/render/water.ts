import * as THREE from 'three';
import { AIR_GLSL, LAYER_REFLECT } from './atmosphere.ts';

const VERT = /* glsl */ `
varying vec3 vW; varying vec4 vR; uniform mat4 uTex;
void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vR = uTex * w; gl_Position = projectionMatrix * viewMatrix * w; }`;
const FRAG = /* glsl */ `
varying vec3 vW; varying vec4 vR;
uniform sampler2D uRefl, uNoise; uniform float uTime, uAuroraLevel;
${AIR_GLSL}
void main() {
  vec3 toCam = cameraPosition - vW; float dist = length(toCam); vec3 V = toCam / dist;
  vec2 p = vW.xz;
  float near = exp(-dist / 160.0), mid = exp(-dist / 900.0), far = exp(-dist / 5200.0);
  vec2 g = (texture2D(uNoise, p * 0.0042 + vec2(uTime * 0.0016, uTime * 0.0006)).gb - 0.5) * 0.10 * far;
  g += (texture2D(uNoise, p * 0.021 + vec2(-uTime * 0.0042, uTime * 0.0061)).gb - 0.5) * 0.17 * mid;
  g += (texture2D(uNoise, p * 0.093 + vec2(uTime * 0.013, uTime * 0.009)).gb - 0.5) * 0.19 * near;
  // Cat's-paws: patches where wind roughens the surface.
  float gust = smoothstep(0.42, 0.68, texture2D(uNoise, p * vec2(0.00042, 0.0011) + uTime * 0.0005).r);
  g *= 0.55 + 1.1 * gust;
  vec3 N = normalize(vec3(-g.x, 1.0, -g.y));
  float nv = max(dot(N, V), 0.0);
  float fres = 0.02 + 0.98 * pow(1.0 - nv, 5.0);
  fres = mix(fres, fres * 0.72 + 0.03, gust);
  vec2 ruv = vR.xy / vR.w + g * vec2(0.55, 1.1) * (0.25 + 0.75 * mid);
  // Ripples stretch reflections vertically; a few taps along that axis read as real water.
  float st = 0.006 + 0.02 * gust;
  vec3 refl = texture2D(uRefl, ruv).rgb * 0.4 + texture2D(uRefl, ruv + vec2(0.0, st)).rgb * 0.3 + texture2D(uRefl, ruv - vec2(0.0, st)).rgb * 0.3;
  vec3 deep = mix(vec3(0.0035, 0.012, 0.027), vec3(0.006, 0.022, 0.042), nv);
  vec3 c = mix(deep, refl, fres);
  // Moon road.
  vec3 H = normalize(V + MOON_D);
  float rough = mix(520.0, 90.0, clamp(1.0 - far + gust * 0.4, 0.0, 1.0));
  float sp = pow(max(dot(N, H), 0.0), rough);
  float glit = texture2D(uNoise, p * 0.017 + uTime * 0.01).a * texture2D(uNoise, p * 0.041 - uTime * 0.013).r;
  c += vec3(0.62, 0.76, 1.0) * sp * (0.25 + 3.4 * smoothstep(0.2, 0.42, glit)) * 0.9;
  gl_FragColor = vec4(applyAir(c, vW), 1.0);
}`;

/** The fjord: a planar reflection of sky, far range and village lights, broken up by wind. */
export class Fjord {
  readonly mesh: THREE.Mesh;
  readonly target: THREE.WebGLRenderTarget;
  private cam = new THREE.PerspectiveCamera();
  private mat: THREE.ShaderMaterial;
  private tex = new THREE.Matrix4();
  private plane = new THREE.Plane();
  private clip = new THREE.Vector4();
  private q = new THREE.Vector4();
  private frame = 0;

  constructor(noise: THREE.Texture, size: number) {
    this.target = new THREE.WebGLRenderTarget(size, size >> 1, { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG,
      uniforms: { uRefl: { value: this.target.texture }, uNoise: { value: noise }, uTex: { value: this.tex }, uTime: { value: 0 }, uAuroraLevel: { value: 0 } },
    });
    const g = new THREE.PlaneGeometry(27000, 5400, 40, 12).rotateX(-Math.PI / 2);
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.position.set(0, 0, -(2560 + 2700));
    this.mesh.updateMatrixWorld();
    this.mesh.matrixAutoUpdate = false;
    this.mesh.renderOrder = 5;
    this.cam.layers.set(LAYER_REFLECT);
  }

  update(r: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, time: number) {
    this.mat.uniforms.uTime.value = time;
    // High on the mountain the reflection barely changes; refresh it less often.
    const every = camera.position.y > 350 ? 3 : 1;
    if (this.frame++ % every) return;
    const c = this.cam;
    const e = camera.matrixWorld;
    const m = new THREE.Matrix4().makeScale(1, -1, 1).multiply(e).multiply(new THREE.Matrix4().makeScale(1, -1, 1));
    m.decompose(c.position, c.quaternion, c.scale);
    c.updateMatrixWorld();
    c.projectionMatrix.copy(camera.projectionMatrix);
    // Projective lookup for the mirrored view.
    this.tex.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(c.projectionMatrix).multiply(c.matrixWorldInverse);
    // Oblique near plane so nothing below the waterline leaks in.
    this.plane.set(new THREE.Vector3(0, 1, 0), -0.02).applyMatrix4(c.matrixWorldInverse);
    const pe = c.projectionMatrix.elements;
    this.clip.set(this.plane.normal.x, this.plane.normal.y, this.plane.normal.z, this.plane.constant);
    this.q.set((Math.sign(this.clip.x) + pe[8]) / pe[0], (Math.sign(this.clip.y) + pe[9]) / pe[5], -1, (1 + pe[10]) / pe[14]);
    this.clip.multiplyScalar(2 / this.clip.dot(this.q));
    pe[2] = this.clip.x; pe[6] = this.clip.y; pe[10] = this.clip.z + 1; pe[14] = this.clip.w;
    c.projectionMatrixInverse.copy(c.projectionMatrix).invert();

    const auto = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false;
    r.setRenderTarget(this.target);
    r.clear();
    r.render(scene, c);
    r.shadowMap.autoUpdate = auto;
  }
}
