import { Matrix4, Mesh, PerspectiveCamera, PlaneGeometry, Plane, Vector2, Vector3, Vector4, type Scene, type WebGLRenderer, type WebGLRenderTarget } from 'three';
import type { Disposer } from '../../core/Disposer.ts';
import { WORLD } from '../../shaders/common.ts';
import { MIRROR_LAYER, worldMaterial, type Uniforms } from './Lighting.ts';
import { colorTarget } from './passes.ts';
import { PANO_READ, type Sky } from './Sky.ts';

const VERT = /* glsl */ `
varying vec3 vWp;
varying vec4 vClip;
void main() {
  vWp = position;
  vClip = projectionMatrix * viewMatrix * vec4(position, 1.0);
  gl_Position = vClip;
}
`;

const FRAG = /* glsl */ `
${WORLD}
${PANO_READ}
uniform sampler2D tMirror;
uniform sampler2D tSnow;
uniform highp sampler2D tNearH;
uniform vec4 uGlow; // x, z, strength, unused
varying vec3 vWp;
varying vec4 vClip;

void main() {
  vec3 wp = vWp;
  vec3 toCam = uCam - wp;
  float dist = length(toCam);
  vec3 v = toCam / dist;
  // Calm water: a long swell, wind ripple and cat's-paw gusts that roughen patches.
  vec2 p = wp.xz;
  vec2 a = texture(tSnow, p * 0.012 + vec2(uTime * 0.0042, uTime * 0.0017)).zw - 0.5;
  vec2 b = texture(tSnow, p.yx * 0.047 - vec2(uTime * 0.0091, -uTime * 0.0052)).zw - 0.5;
  vec2 c = texture(tSnow, p * 0.21 + vec2(-uTime * 0.021, uTime * 0.026)).zw - 0.5;
  float gust = smoothstep(0.38, 0.70, texture(tNoise, p * 0.0011 + vec2(uTime * 0.0012, 0.0)).r * 0.6 + texture(tNoise, p * vec2(0.0047, 0.0019)).r * 0.4);
  float chop = mix(0.45, 1.25, gust);
  vec2 s = (a * 0.10 + b * 0.10 + c * 0.075) * chop;
  float far = smoothstep(200.0, 5000.0, dist);
  s *= mix(1.0, 0.55, far);
  vec3 n = normalize(vec3(s.x, 1.0, s.y));
  float ndv = max(dot(n, v), 0.0);
  float rough = mix(0.05, 0.13, gust) + 0.05 * far;
  float fres = 0.02 + 0.98 * pow(1.0 - sat(ndv), 5.0);
  fres = mix(fres, fres * 0.72, gust);

  // Planar mirror. Waves lie almost edge-on, so highlights smear into long vertical streaks.
  vec2 uv = vClip.xy / vClip.w * 0.5 + 0.5;
  uv.x = 1.0 - uv.x;
  float reach = mix(0.030, 0.085, gust) * (1.0 - 0.55 * far) + 0.012;
  vec2 o = vec2(s.x * 0.20, s.y * 0.26) / (1.0 + dist * 0.004);
  vec3 refl = vec3(0.0);
  float w = 0.0;
  float jit = (ign(gl_FragCoord.xy) - 0.5) * 0.6;
  int taps = uFull > 0.5 ? 4 : 2;
  for (int i = -taps; i <= taps; i++) {
    float t = (float(i) + jit) / float(taps);
    float g = exp(-t * t * 1.9);
    refl += texture(tMirror, clamp(uv + o + vec2(s.x * t * 0.05, t * reach), 0.002, 0.998)).rgb * g;
    w += g;
  }
  refl /= w;

  // Deep water keeps a trace of blue-green; aurora soaks into it from above.
  vec3 deep = vec3(0.0035, 0.0125, 0.0240) + uAurora * vec3(0.03, 0.05, 0.05) + ambient(vec3(0.0, 1.0, 0.0)) * vec3(0.010, 0.022, 0.028);
  vec3 col = mix(deep, refl, clamp(fres, 0.0, 1.0));

  // Moonglade: a stretched lobe that breaks into glitter up close.
  vec3 h = normalize(uMoon + v);
  vec3 hn = normalize(vec3(h.x, h.y, h.z));
  float slope2 = dot(hn.xz - n.xz * 0.9, hn.xz - n.xz * 0.9) / (hn.y * hn.y);
  float m2 = rough * rough;
  float glade = exp(-slope2 / m2) / (m2 * 8.0);
  float fm = 0.02 + 0.98 * pow(1.0 - sat(dot(v, h)), 5.0);
  float spark = mix(0.35 + 2.4 * pow(texture(tNoise, p * 0.13 + uTime * 0.012).a, 4.0) * 4.0, 1.0, smoothstep(60.0, 900.0, dist));
  col += uMoonCol * glade * fm * 0.55 * spark;

  // Frazil ice and slush gather where the bed rises; a thin lapping edge marks the tide.
  vec2 xs = vec2(p.x, -p.y);
  if (insideGrid(xs) > 0.0) {
    vec2 g = xs + vec2(256.0, 32.0);
    ivec2 ig = ivec2(floor(g));
    vec2 f = g - vec2(ig);
    float h0 = mix(mix(texelFetch(tNearH, ig, 0).r, texelFetch(tNearH, ig + ivec2(1, 0), 0).r, f.x), mix(texelFetch(tNearH, ig + ivec2(0, 1), 0).r, texelFetch(tNearH, ig + ivec2(1, 1), 0).r, f.x), f.y);
    float depth = -h0;
    vec4 nn = texture(tNoise, p * 0.085);
    vec4 nf = texture(tNoise, p * 0.31 + 0.4);
    // Detail widens with the pixel footprint, so plates and wash blur with distance instead of breaking into dashes.
    float foot = max(length(dFdx(p)), length(dFdy(p)));
    float soft = smoothstep(0.25, 3.0, foot);
    float plate = mix(smoothstep(0.40, 0.60, nn.b + (nf.r - 0.5) * 0.25), 0.55, soft);
    // Right at the tide the slush closes up and meets the ice on the beach.
    plate = mix(plate, max(plate, 0.6), smoothstep(0.55, 0.0, depth));
    float ice = smoothstep(2.3, 0.5, depth + (nn.r - 0.5) * 2.6 + (nf.b - 0.5) * 0.8) * plate;
    float lap = smoothstep(0.42, 0.0, abs(depth - 0.22 - 0.14 * sin(uTime * 0.7 + p.x * 0.21 + nn.r * 6.0))) * (1.0 - 0.7 * soft);
    float moon = min(texture(tNearA, gridUv(xs)).z, castShadow(wp, vec3(0.0, 1.0, 0.0), 1.0 - texture(tNearB, gridUv(xs)).g));
    vec3 slush = shadeSnow(normalize(vec3((nf.r - 0.5) * 0.35, 1.0, (nf.g - 0.5) * 0.35)), v, wp, moon, 0.8, 0.45, 0.0, dist, 0.0) * 0.62;
    float warm = texture(tNearB, gridUv(xs)).b;
    slush += WARM * warm * warm * 0.5;
    col = mix(col, slush, clamp(ice * 0.78 + lap * 0.32 * (0.5 + nf.a), 0.0, 0.9));
  }
  gl_FragColor = vec4(applyFog(col, wp), 1.0);
}
`;

/** Near-black Fresnel fjord with a planar mirror of peaks, sky and lit windows. */
export class Fjord {
  readonly mesh: Mesh;
  private readonly own: Uniforms;
  private readonly sky: Sky;
  private target: WebGLRenderTarget;
  private readonly cam = new PerspectiveCamera();
  private readonly clip = new Vector4();
  private readonly plane = new Plane();
  private readonly q = new Vector4();
  private readonly inv = new Matrix4();
  private frame = 0;
  private readonly globals: Uniforms;
  private readonly eye = new Vector3();

  constructor(globals: Uniforms, sky: Sky, snow: unknown, d: Disposer) {
    this.globals = globals;
    this.sky = sky;
    this.target = colorTarget(4, 4);
    this.own = { ...sky.pano, tMirror: { value: this.target.texture }, tSnow: { value: snow }, tNearH: { value: null }, uGlow: { value: new Vector4() } };
    const g = d.add(new PlaneGeometry(60000, 30000, 1, 1).rotateX(-Math.PI / 2).translate(0, 0, -15000 - 2420));
    this.mesh = new Mesh(g, d.add(worldMaterial(globals, this.own, { vertexShader: VERT, fragmentShader: FRAG })));
    this.mesh.renderOrder = 10;
    this.mesh.frustumCulled = false;
    d.defer(() => this.target.dispose());
    this.cam.layers.set(MIRROR_LAYER);
    this.cam.matrixAutoUpdate = false;
  }

  setHeights(t: unknown): void {
    this.own.tNearH.value = t;
  }

  resize(size: Vector2): void {
    if (this.target.width === size.x && this.target.height === size.y) return;
    this.target.dispose();
    this.target = colorTarget(size.x, size.y);
    this.target.depthBuffer = true;
    this.own.tMirror.value = this.target.texture;
    this.frame = 0;
  }

  /** Draws the mirrored view with an oblique near plane at the waterline. */
  mirror(renderer: WebGLRenderer, scene: Scene, view: PerspectiveCamera, every: number, force: boolean): void {
    if (!force && this.frame++ % every !== 0) return;
    const c = this.cam;
    c.projectionMatrix.copy(view.projectionMatrix);
    // Reflect across y = 0, then flip x so triangle winding stays the same.
    this.inv.makeScale(1, -1, 1).multiply(view.matrixWorld).multiply(new Matrix4().makeScale(-1, 1, 1));
    c.matrixWorld.copy(this.inv);
    c.matrixWorldInverse.copy(this.inv).invert();
    this.plane.set(new Vector3(0, 1, 0), 0.4).applyMatrix4(c.matrixWorldInverse);
    this.clip.set(this.plane.normal.x, this.plane.normal.y, this.plane.normal.z, this.plane.constant);
    const e = c.projectionMatrix.elements;
    this.q.set((Math.sign(this.clip.x) + e[8]) / e[0], (Math.sign(this.clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
    this.clip.multiplyScalar(2 / this.clip.dot(this.q));
    e[2] = this.clip.x;
    e[6] = this.clip.y;
    e[10] = this.clip.z + 1;
    e[14] = this.clip.w;
    c.projectionMatrixInverse.copy(c.projectionMatrix).invert();

    const eye = this.globals.uCam.value as Vector3;
    this.eye.copy(eye);
    eye.y = -eye.y;
    this.sky.domeUniforms.uMirror.value = 1;
    const auto = c.matrixWorldAutoUpdate;
    c.matrixWorldAutoUpdate = false;
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(scene, c);
    c.matrixWorldAutoUpdate = auto;
    this.sky.domeUniforms.uMirror.value = 0;
    eye.copy(this.eye);
  }
}
