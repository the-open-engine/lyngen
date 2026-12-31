import {
  DepthTexture, LinearFilter, Matrix4, NearestFilter, UnsignedByteType, UnsignedIntType, Vector2, Vector4, WebGLRenderTarget, HalfFloatType,
  type PerspectiveCamera, type WebGLRenderer,
} from 'three';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { Disposer } from '../../core/Disposer.ts';
import { WORLD } from '../../shaders/common.ts';
import type { Uniforms } from './Lighting.ts';
import { colorTarget, Pass } from './passes.ts';

const DEPTH = /* glsl */ `
uniform highp sampler2D tDepth;
uniform vec4 uProj; // 1/P00, 1/P11, near, far
float viewZ(vec2 uv) {
  float d = texture(tDepth, uv).r;
  return uProj.z * uProj.w / (uProj.w - d * (uProj.w - uProj.z));
}
vec3 viewPos(vec2 uv, float z) { return vec3((uv * 2.0 - 1.0) * uProj.xy, -1.0) * z; }
`;

/** Horizon-based ambient occlusion with a visibility-weighted arc (GTAO), normals rebuilt from depth. */
const GTAO = /* glsl */ `
varying vec2 vUv;
${DEPTH}
uniform vec2 uPx;
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
void main() {
  float z = viewZ(vUv);
  if (z > 420.0) { gl_FragColor = vec4(1.0, z, 0.0, 1.0); return; }
  vec3 p = viewPos(vUv, z);
  vec2 dx = vec2(uPx.x, 0.0);
  vec2 dy = vec2(0.0, uPx.y);
  vec3 l = p - viewPos(vUv - dx, viewZ(vUv - dx));
  vec3 r = viewPos(vUv + dx, viewZ(vUv + dx)) - p;
  vec3 b = p - viewPos(vUv - dy, viewZ(vUv - dy));
  vec3 t = viewPos(vUv + dy, viewZ(vUv + dy)) - p;
  vec3 n = normalize(cross(abs(l.z) < abs(r.z) ? l : r, abs(b.z) < abs(t.z) ? b : t));
  vec3 v = normalize(-p);
  // World radius grows with range so contacts stay visible at distance.
  float R = clamp(0.55 + z * 0.028, 0.55, 6.0);
  float rad = min(R / (z * uProj.y * 2.0), 0.16);
  float rot = ign(gl_FragCoord.xy);
  float jit = fract(rot * 7.31 + 0.37);
  float vis = 0.0;
  const int DIRS = 4;
  const int STEPS = 5;
  for (int i = 0; i < DIRS; i++) {
    float a = (float(i) + rot) * 3.14159265 / float(DIRS);
    vec2 dir = vec2(cos(a), sin(a));
    vec3 sd = vec3(dir, 0.0);
    vec3 od = normalize(sd - v * dot(sd, v));
    vec3 ax = normalize(cross(sd, v));
    vec3 pn = n - ax * dot(n, ax);
    float pl = length(pn) + 1e-4;
    float g = sign(dot(od, pn)) * acos(clamp(dot(pn, v) / pl, -1.0, 1.0));
    vec2 h = vec2(-1.0);
    for (int s = 0; s < STEPS; s++) {
      float q = (float(s) + jit) / float(STEPS);
      vec2 o = dir * vec2(uPx.x / uPx.y, 1.0) * max(q * q * rad, uPx.y * (float(s) + 1.0));
      vec3 e = viewPos(vUv + o, viewZ(vUv + o)) - p;
      vec3 f = viewPos(vUv - o, viewZ(vUv - o)) - p;
      float le = length(e);
      float lf = length(f);
      h.x = max(h.x, mix(dot(e / le, v), -1.0, smoothstep(R * 0.45, R, le)));
      h.y = max(h.y, mix(dot(f / lf, v), -1.0, smoothstep(R * 0.45, R, lf)));
    }
    float h1 = g + clamp(acos(clamp(h.x, -1.0, 1.0)) - g, -1.5708, 1.5708);
    float h2 = g + clamp(-acos(clamp(h.y, -1.0, 1.0)) - g, -1.5708, 1.5708);
    vis += pl * 0.25 * (cos(g) * 2.0 + 2.0 * (h1 + h2) * sin(g) - cos(2.0 * h1 - g) - cos(2.0 * h2 - g));
  }
  vis = clamp(vis / float(DIRS), 0.0, 1.0);
  gl_FragColor = vec4(mix(vis, 1.0, smoothstep(240.0, 420.0, z)), z, 0.0, 1.0);
}
`;

const AO_BLUR = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tMap;
uniform vec2 uStep;
void main() {
  vec4 c = texture(tMap, vUv);
  float s = c.r;
  float w = 1.0;
  for (int i = -3; i <= 3; i++) {
    if (i == 0) continue;
    vec4 t = texture(tMap, vUv + uStep * float(i));
    float k = exp(-float(i * i) * 0.13) * max(0.0, 1.0 - abs(t.g - c.g) / (0.03 * c.g + 0.12));
    s += t.r * k;
    w += k;
  }
  gl_FragColor = vec4(s / w, c.g, 0.0, 1.0);
}
`;

/** Half-resolution march through drifting mist: moon shafts, lamp cone and lit-window haze. */
const VOLUME = /* glsl */ `
varying vec2 vUv;
${WORLD}
${DEPTH}
uniform mat4 uCamWorld;
void main() {
  float z = viewZ(vUv);
  vec3 dir = mat3(uCamWorld) * vec3((vUv * 2.0 - 1.0) * uProj.xy, -1.0);
  float len = length(dir);
  dir /= len;
  float reach = min(z * len, 340.0);
  const int N = 18;
  float jit = ign(gl_FragCoord.xy);
  float mu = max(dot(dir, uMoon), 0.0);
  float phase = 0.035 + 0.50 * pow(mu, 9.0) + 0.60 * pow(mu, 44.0);
  vec3 sum = vec3(0.0);
  float trans = 1.0;
  float prev = 0.0;
  for (int i = 0; i < N; i++) {
    float q = (float(i) + jit) / float(N);
    float d = reach * q * q;
    float dt = max(d - prev, 0.0);
    prev = d;
    vec3 p = uCam + dir * d;
    vec2 xs = vec2(p.x, -p.z);
    float inside = insideGrid(xs);
    // Mist pools in the valley, hangs in the trees and streams off the ridge.
    float low = exp(-max(p.y, 0.0) / 130.0);
    float wood = smoothstep(1240.0, 1420.0, xs.y) * (1.0 - smoothstep(2180.0, 2420.0, xs.y));
    float nz = texture(tNoise, p.xz * 0.006 + vec2(p.y * 0.011 - uTime * 0.004, uTime * 0.0025)).r;
    float dens = (0.0004 + 0.0014 * low + 0.0030 * wood) * (0.12 + 2.0 * smoothstep(0.36, 0.74, nz));
    vec4 A = inside > 0.0 ? texture(tNearA, gridUv(xs)) : vec4(1.0);
    float moon = smoothstep(0.02, 0.98, A.z) * castShadow(p, vec3(0.0), 1.0);
    vec3 l = uMoonCol * vec3(0.72, 0.94, 1.12) * moon * phase + (ambient(vec3(0.0, 1.0, 0.0)) * 0.20);
    if (uLampPos.w > 0.0) {
      vec3 t = p - uLampPos.xyz;
      float td = length(t);
      float c = dot(t / max(td, 0.01), uLampDir);
      l += vec3(1.0, 0.86, 0.66) * uLampPos.w * smoothstep(0.88, 0.99, c) * (1.0 - smoothstep(8.0, 34.0, td)) * 0.62 / (1.0 + td * td * 0.02);
    }
    float w = inside > 0.0 ? texture(tNearB, gridUv(xs)).b : 0.0;
    l += WARM * w * w * exp(-max(p.y - 3.0, 0.0) * 0.24) * 1.6;
    float a = 1.0 - exp(-dens * dt);
    sum += trans * a * l;
    trans *= 1.0 - a;
  }
  gl_FragColor = vec4(sum, trans);
}
`;

const VOLUME_BLUR = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tMap;
uniform vec2 uStep;
${DEPTH}
void main() {
  float z = viewZ(vUv);
  vec4 s = texture(tMap, vUv);
  float w = 1.0;
  for (int i = -4; i <= 4; i++) {
    if (i == 0) continue;
    vec2 uv = vUv + uStep * float(i);
    float k = exp(-float(i * i) * 0.09) * max(0.02, 1.0 - abs(viewZ(uv) - z) / (0.08 * z + 0.4));
    s += texture(tMap, uv) * k;
    w += k;
  }
  gl_FragColor = s / w;
}
`;

const MERGE = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tScene;
uniform sampler2D tAo;
uniform sampler2D tVolume;
void main() {
  vec3 c = clamp(texture(tScene, vUv).rgb, vec3(0.0), vec3(60.0));
  if (!(c.r + c.g + c.b >= 0.0)) c = vec3(0.0);
  float ao = texture(tAo, vUv).r;
  // Bright, directly lit pixels owe less to ambient, so they are occluded less.
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float k = mix(1.0, ao, mix(0.92, 0.42, smoothstep(0.25, 1.1, l)));
  vec3 tint = mix(vec3(0.72, 0.86, 1.10), vec3(1.0), k);
  c *= k * tint;
  vec4 v = texture(tVolume, vUv);
  gl_FragColor = vec4(c * v.a + v.rgb, 1.0);
}
`;

const PREFILTER = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tMap;
uniform vec2 uPx;
vec3 tap(vec2 o) {
  vec3 c = min(texture(tMap, vUv + o * uPx).rgb, vec3(14.0));
  float m = max(c.r, max(c.g, c.b));
  // Soft knee: lit snow stays below, windows, moon, glints and aurora cores pass.
  float s = clamp(m - 0.62, 0.0, 0.86);
  s = s * s / 1.72;
  c *= max(s, m - 1.10) / max(m, 1e-4);
  return c / (1.0 + dot(c, vec3(0.2126, 0.7152, 0.0722)) * 0.35);
}
void main() {
  gl_FragColor = vec4((tap(vec2(-0.5, -0.5)) + tap(vec2(1.5, -0.5)) + tap(vec2(-0.5, 1.5)) + tap(vec2(1.5, 1.5))) * 0.25, 1.0);
}
`;

const DOWN = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tMap;
uniform vec2 uPx;
#define T(x, y) texture(tMap, vUv + vec2(x, y) * uPx).rgb
void main() {
  vec3 c = T(0.0, 0.0) * 0.125;
  c += (T(-2.0, 2.0) + T(2.0, 2.0) + T(-2.0, -2.0) + T(2.0, -2.0)) * 0.03125;
  c += (T(0.0, 2.0) + T(-2.0, 0.0) + T(2.0, 0.0) + T(0.0, -2.0)) * 0.0625;
  c += (T(-1.0, 1.0) + T(1.0, 1.0) + T(-1.0, -1.0) + T(1.0, -1.0)) * 0.125;
  gl_FragColor = vec4(c, 1.0);
}
`;

const UP = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tMap;
uniform sampler2D tFine;
uniform vec2 uPx;
uniform float uSpread;
#define T(x, y) texture(tMap, vUv + vec2(x, y) * uPx).rgb
void main() {
  vec3 c = T(0.0, 0.0) * 4.0 + (T(-1.0, 0.0) + T(1.0, 0.0) + T(0.0, -1.0) + T(0.0, 1.0)) * 2.0 + T(-1.0, -1.0) + T(1.0, -1.0) + T(-1.0, 1.0) + T(1.0, 1.0);
  gl_FragColor = vec4(texture(tFine, vUv).rgb + c / 16.0 * uSpread, 1.0);
}
`;

const COMPOSITE = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tMap;
uniform sampler2D tBloom;
uniform sampler2D tNoise;
uniform float uBloom;
uniform float uSpeed;
uniform float uTime;
uniform float uExposure;
uniform float uFull;
uniform vec2 uPx;
uniform float uFrost;
uniform vec4 uFlash;
uniform float uFlashSide;

vec3 agxCurve(vec3 x) {
  vec3 x2 = x * x;
  vec3 x4 = x2 * x2;
  return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}
/** AgX: highlights roll to white through their own hue instead of clipping. */
vec3 agx(vec3 c) {
  const mat3 IN = mat3(0.842479062253094, 0.0423282422610123, 0.0423756549057051, 0.0784335999999992, 0.878468636469772, 0.0784336, 0.0792237451477643, 0.0791661274605434, 0.879142973793104);
  const mat3 OUT = mat3(1.19687900512017, -0.0528968517574562, -0.0529716355144438, -0.0980208811401368, 1.15190312990417, -0.0980434501171241, -0.0990297440797205, -0.0989611768448433, 1.15107367264116);
  c = IN * max(c, vec3(1e-6));
  c = clamp((log2(c) + 12.47393) / 16.5, 0.0, 1.0);
  c = agxCurve(c);
  // Look: a little more slope and chroma than base AgX, for cold clean contrast.
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = pow(max(c, vec3(0.0)), vec3(1.20));
  c = l + (c - l) * 1.30;
  return OUT * c;
}
void main() {
  vec2 d = vUv - 0.5;
  float r = dot(d, d);
  float edge = smoothstep(0.05, 0.42, r) * uSpeed;
  vec3 c;
  if (edge > 0.003) {
    // Radial motion smear and lens split, edges only; the middle of the frame stays sharp.
    vec3 s = vec3(0.0);
    float jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    int n = uFull > 0.5 ? 8 : 4;
    for (int i = 0; i < n; i++) {
      float t = (float(i) + jit) / float(n) - 0.35;
      vec2 o = d * t * edge * 0.045;
      s += vec3(texture(tMap, vUv - o * 1.10).r, texture(tMap, vUv - o).g, texture(tMap, vUv - o * 0.90).b);
    }
    c = s / float(n);
  } else c = texture(tMap, vUv).rgb;
  c += texture(tBloom, vUv).rgb * uBloom;
  // Frost and streaming crystals at the very edge of vision.
  if (uFrost > 0.001) {
    vec2 q = vec2(atan(d.y, d.x) * 2.2, log(length(d) + 0.02) * 0.55 - uTime * 0.9);
    float f = smoothstep(0.66, 0.9, texture(tNoise, q * vec2(1.0, 0.22)).a) * smoothstep(0.14, 0.42, r) * uFrost;
    c += vec3(0.30, 0.42, 0.60) * f * 0.5;
  }
  if (uFlash.w > 0.004) {
    // Payoff light: a soft wash at the rim of vision, weighted to the side it came from.
    float rim = smoothstep(0.10, 0.52, r) * (1.0 - abs(uFlashSide) + abs(uFlashSide) * smoothstep(-0.12, 0.5, d.x * uFlashSide));
    c += uFlash.rgb * rim * uFlash.w * 0.34;
  }
  c *= uExposure * (1.0 - 0.40 * smoothstep(0.10, 0.62, r));
  c = agx(c);
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  // Grade: cold ink in the shadows, neutral snow, a touch of warmth kept for lamplight.
  c = mix(c, c * vec3(0.90, 0.985, 1.13) + vec3(0.0, 0.0018, 0.0075), 1.0 - smoothstep(0.0, 0.50, l));
  c = mix(vec3(l), c, 1.08);
  float g = fract(sin(dot(gl_FragCoord.xy + fract(uTime) * 61.0, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
  c += g * 0.013 * (1.0 - 0.6 * l);
  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}
`;

/** Edge-directed smoothing plus a light sharpen; also the upscaler for the software tier. */
const FXAA = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tMap;
uniform vec2 uPx;
float lum(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
void main() {
  vec3 m = texture(tMap, vUv).rgb;
  float nw = lum(texture(tMap, vUv + vec2(-1.0, -1.0) * uPx).rgb);
  float ne = lum(texture(tMap, vUv + vec2(1.0, -1.0) * uPx).rgb);
  float sw = lum(texture(tMap, vUv + vec2(-1.0, 1.0) * uPx).rgb);
  float se = lum(texture(tMap, vUv + vec2(1.0, 1.0) * uPx).rgb);
  float lm = lum(m);
  float lo = min(lm, min(min(nw, ne), min(sw, se)));
  float hi = max(lm, max(max(nw, ne), max(sw, se)));
  float floorC = max(0.03, hi * 0.08);
  if (hi - lo < floorC) { gl_FragColor = vec4(m, 1.0); return; }
  vec2 dir = vec2(-((nw + ne) - (sw + se)), (nw + sw) - (ne + se));
  float k = 1.0 / (min(abs(dir.x), abs(dir.y)) + max((nw + ne + sw + se) * 0.03125, 0.0078));
  dir = clamp(dir * k, -8.0, 8.0) * uPx;
  vec3 a = 0.5 * (texture(tMap, vUv + dir * (1.0 / 3.0 - 0.5)).rgb + texture(tMap, vUv + dir * (2.0 / 3.0 - 0.5)).rgb);
  vec3 b = a * 0.5 + 0.25 * (texture(tMap, vUv - dir * 0.5).rgb + texture(tMap, vUv + dir * 0.5).rgb);
  float lb = lum(b);
  // Ease in with contrast: a hard on/off test leaves a dotted rim round every tree.
  gl_FragColor = vec4(mix(m, lb < lo || lb > hi ? a : b, smoothstep(1.0, 2.2, (hi - lo) / floorC)), 1.0);
}
`;

/** Catmull-Rom enlargement in five fetches, held inside the local range so it sharpens without halos. */
const ENLARGE = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tMap;
uniform vec2 uPx;
void main() {
  vec2 p = vUv / uPx;
  vec2 c = floor(p - 0.5) + 0.5;
  vec2 f = p - c;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  vec2 w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2;
  vec2 t0 = (c - 1.0) * uPx;
  vec2 t3 = (c + 2.0) * uPx;
  vec2 t12 = (c + w2 / w12) * uPx;
  vec3 m = texture(tMap, t12).rgb;
  vec3 n = texture(tMap, vec2(t12.x, t0.y)).rgb;
  vec3 s = texture(tMap, vec2(t12.x, t3.y)).rgb;
  vec3 w = texture(tMap, vec2(t0.x, t12.y)).rgb;
  vec3 e = texture(tMap, vec2(t3.x, t12.y)).rgb;
  float wm = w12.x * w12.y;
  float wn = w12.x * w0.y;
  float ws = w12.x * w3.y;
  float ww = w0.x * w12.y;
  float we = w3.x * w12.y;
  vec3 r = (m * wm + n * wn + s * ws + w * ww + e * we) / (wm + wn + ws + ww + we);
  vec3 lo = min(m, min(min(n, s), min(w, e)));
  vec3 hi = max(m, max(max(n, s), max(w, e)));
  gl_FragColor = vec4(clamp(r, lo, hi), 1.0);
}
`;

export interface PostSettings { full: boolean; width: number; height: number }

/** HDR half-float chain: MSAA scene, GTAO, volumetrics, multi-mip bloom, AgX, grade, SMAA. */
export class Post {
  scene!: WebGLRenderTarget;
  /** 0..1 edge blur, and frost streak strength. */
  speed = 0;
  frost = 0;
  /** Edge-of-vision light for payoffs: colour and strength, and the side it comes from (0 = both). */
  readonly flash = new Vector4();
  flashSide = 0;
  private readonly targets = new Disposer();
  private readonly p: Record<'gtao' | 'aoBlur' | 'volume' | 'volBlur' | 'merge' | 'pre' | 'down' | 'up' | 'composite' | 'fxaa' | 'enlarge', Pass>;
  private readonly smaa: SMAAPass;
  private readonly proj = new Vector4();
  private readonly camWorld = { value: new Matrix4() };
  private set: PostSettings | null = null;
  private ao: WebGLRenderTarget[] = [];
  private vol: WebGLRenderTarget[] = [];
  private merged!: WebGLRenderTarget;
  private mips: WebGLRenderTarget[] = [];
  private ups: WebGLRenderTarget[] = [];
  private ldr!: WebGLRenderTarget;
  private smooth!: WebGLRenderTarget;

  constructor(globals: Uniforms, d: Disposer) {
    const px = (): Uniforms => ({ tMap: { value: null }, uPx: { value: new Vector2() } });
    const depth = { tDepth: { value: null }, uProj: { value: this.proj } };
    this.p = {
      gtao: new Pass(GTAO, { ...depth, uPx: { value: new Vector2() } }, d),
      aoBlur: new Pass(AO_BLUR, { tMap: { value: null }, uStep: { value: new Vector2() } }, d),
      volume: new Pass(VOLUME, { ...globals, ...depth, uCamWorld: this.camWorld }, d),
      volBlur: new Pass(VOLUME_BLUR, { ...depth, tMap: { value: null }, uStep: { value: new Vector2() } }, d),
      merge: new Pass(MERGE, { tScene: { value: null }, tAo: { value: null }, tVolume: { value: null } }, d),
      pre: new Pass(PREFILTER, px(), d),
      down: new Pass(DOWN, px(), d),
      up: new Pass(UP, { ...px(), tFine: { value: null }, uSpread: { value: 0.85 } }, d),
      composite: new Pass(COMPOSITE, {
        tMap: { value: null }, tBloom: { value: null }, tNoise: globals.tNoise, uBloom: { value: 0.10 }, uSpeed: { value: 0 }, uTime: globals.uTime,
        uExposure: { value: 0.88 }, uFull: globals.uFull, uPx: { value: new Vector2() }, uFrost: { value: 0 }, uFlash: { value: this.flash }, uFlashSide: { value: 0 },
      }, d),
      fxaa: new Pass(FXAA, px(), d),
      enlarge: new Pass(ENLARGE, px(), d),
    };
    this.smaa = new SMAAPass();
    this.smaa.renderToScreen = true;
    d.defer(() => {
      this.targets.dispose();
      this.smaa.dispose();
    });
  }

  private readonly shared = (): { value: unknown }[] => [this.p.gtao.u.tDepth, this.p.volume.u.tDepth, this.p.volBlur.u.tDepth];

  configure(s: PostSettings): void {
    const o = this.set;
    if (o && o.full === s.full && o.width === s.width && o.height === s.height) return;
    this.set = s;
    this.targets.dispose();
    const { width: w, height: h, full } = s;
    const t = this.targets;
    const depth = new DepthTexture(w, h, UnsignedIntType);
    depth.minFilter = depth.magFilter = NearestFilter;
    this.scene = t.add(new WebGLRenderTarget(w, h, { type: HalfFloatType, samples: full ? 4 : 0, minFilter: LinearFilter, magFilter: LinearFilter, depthTexture: depth }));
    t.add(depth);
    for (const u of this.shared()) u.value = depth;
    if (full) {
      this.ao = [0, 1].map(() => t.add(colorTarget(w / 2, h / 2)));
      this.vol = [0, 1].map(() => t.add(colorTarget(w / 2, h / 2)));
      this.merged = t.add(colorTarget(w, h));
    }
    const levels = full ? 6 : 4;
    this.mips = Array.from({ length: levels }, (_, i) => t.add(colorTarget(w / 2 ** (i + (full ? 1 : 2)), h / 2 ** (i + (full ? 1 : 2)))));
    this.ups = this.mips.slice(0, -1).map(m => t.add(colorTarget(m.width, m.height)));
    this.ldr = t.add(colorTarget(w, h, UnsignedByteType));
    if (!full) this.smooth = t.add(colorTarget(w, h, UnsignedByteType));
    if (full) this.smaa.setSize(w, h);
  }

  render(renderer: WebGLRenderer, cam: PerspectiveCamera): void {
    const s = this.set!;
    const { p } = this;
    const e = cam.projectionMatrix.elements;
    this.proj.set(1 / e[0], 1 / e[5], cam.near, cam.far);
    let hdr = this.scene;
    if (s.full) {
      this.camWorld.value.copy(cam.matrixWorld);
      (p.gtao.u.uPx.value as Vector2).set(2 / s.width, 2 / s.height);
      p.gtao.run(renderer, this.ao[0]);
      p.aoBlur.u.tMap.value = this.ao[0].texture;
      (p.aoBlur.u.uStep.value as Vector2).set(2 / s.width, 0);
      p.aoBlur.run(renderer, this.ao[1]);
      p.aoBlur.u.tMap.value = this.ao[1].texture;
      (p.aoBlur.u.uStep.value as Vector2).set(0, 2 / s.height);
      p.aoBlur.run(renderer, this.ao[0]);
      p.volume.run(renderer, this.vol[0]);
      p.volBlur.u.tMap.value = this.vol[0].texture;
      (p.volBlur.u.uStep.value as Vector2).set(2 / s.width, 0);
      p.volBlur.run(renderer, this.vol[1]);
      p.volBlur.u.tMap.value = this.vol[1].texture;
      (p.volBlur.u.uStep.value as Vector2).set(0, 2 / s.height);
      p.volBlur.run(renderer, this.vol[0]);
      p.merge.u.tScene.value = this.scene.texture;
      p.merge.u.tAo.value = this.ao[0].texture;
      p.merge.u.tVolume.value = this.vol[0].texture;
      p.merge.run(renderer, this.merged);
      hdr = this.merged;
    }
    this.bloom(renderer, hdr);
    const c = p.composite.u;
    c.tMap.value = hdr.texture;
    c.tBloom.value = this.ups[0].texture;
    c.uSpeed.value = this.speed;
    c.uFrost.value = this.frost;
    c.uFlashSide.value = this.flashSide;
    p.composite.run(renderer, this.ldr);
    if (s.full) this.smaa.render(renderer, this.ldr, this.ldr, 0, false);
    else {
      p.fxaa.u.tMap.value = this.ldr.texture;
      (p.fxaa.u.uPx.value as Vector2).set(1 / s.width, 1 / s.height);
      p.fxaa.run(renderer, this.smooth);
      p.enlarge.u.tMap.value = this.smooth.texture;
      (p.enlarge.u.uPx.value as Vector2).set(1 / s.width, 1 / s.height);
      p.enlarge.run(renderer, null);
    }
  }

  private bloom(renderer: WebGLRenderer, hdr: WebGLRenderTarget): void {
    const { pre, down, up } = this.p;
    pre.u.tMap.value = hdr.texture;
    (pre.u.uPx.value as Vector2).set(1 / hdr.width, 1 / hdr.height);
    pre.run(renderer, this.mips[0]);
    for (let i = 1; i < this.mips.length; i++) {
      down.u.tMap.value = this.mips[i - 1].texture;
      (down.u.uPx.value as Vector2).set(1 / this.mips[i - 1].width, 1 / this.mips[i - 1].height);
      down.run(renderer, this.mips[i]);
    }
    let src = this.mips[this.mips.length - 1];
    for (let i = this.ups.length - 1; i >= 0; i--) {
      up.u.tMap.value = src.texture;
      up.u.tFine.value = this.mips[i].texture;
      (up.u.uPx.value as Vector2).set(1 / src.width, 1 / src.height);
      up.run(renderer, this.ups[i]);
      src = this.ups[i];
    }
  }

  compile(renderer: WebGLRenderer): void {
    for (const pass of Object.values(this.p)) pass.compile(renderer);
  }
}
