import { LinearFilter, Mesh, type ShaderMaterial, type WebGLRenderer, type WebGLRenderTarget } from 'three';
import type { Disposer } from '../../core/Disposer.ts';
import { SKY } from '../../shaders/common.ts';
import { MIRROR_LAYER, worldMaterial, type Uniforms } from './Lighting.ts';
import { colorTarget, fullscreenTriangle, Pass } from './passes.ts';

/** Aurora panorama: 250° of azimuth centred on the fjord, horizon to 70°. */
const PANO = /* glsl */ `
const float PANO_AZ = 4.36;
const float PANO_EL = 1.22;
vec2 panoUv(vec3 d) {
  float az = atan(d.x, -d.z);
  float el = asin(clamp(d.y, -1.0, 1.0));
  return vec2(az / PANO_AZ + 0.5, sqrt(max(el, 0.0) / PANO_EL));
}
`;

/**
 * Pass 1 works in plan view, as seen from above: for each compass bearing (u) and distance (v) it finds how
 * much curtain stands there. Curtains are folded lines in a domain-warped field, so folds and curls are real.
 */
const PLAN = /* glsl */ `
varying vec2 vUv;
uniform float uSkyTime;
uniform float uFlow;
uniform sampler2D tNoise;
const float PANO_AZ = 4.36;
void main() {
  float az = (vUv.x - 0.5) * PANO_AZ;
  float r = 90.0 * exp(vUv.y * 2.35);
  vec2 p = vec2(sin(az), cos(az)) * r / 100.0;
  float t = uSkyTime;
  vec2 q = p;
  // Slow, large folds; quicker small ones ride on top.
  vec2 w1 = texture(tNoise, p * 0.034 + vec2(t * 0.00100, -t * 0.0006)).rg - 0.5;
  vec2 w2 = texture(tNoise, p * 0.092 + vec2(-t * 0.0021, t * 0.0013) + 0.4).rg - 0.5;
  q += vec2(w1.x * 2.0, w1.r * 5.2) + vec2(w2.x * 0.7, w2.x * 1.25);
  // A slow vortex rolls the main arc into a hook, right of the mouth.
  vec2 c = vec2(1.5, 3.55);
  vec2 rel = q - c;
  float a = 2.1 * exp(-dot(rel, rel) * 0.42);
  q = c + mat2(cos(a), sin(a), -sin(a), cos(a)) * rel;
  float line = q.y - q.x * 0.20;
  float along = q.x + q.y * 0.25;
  float d1 = line - 3.0;
  float d2 = line - 4.5 - 0.2 * sin(along * 1.3);
  float d3 = line - 1.72;
  float g1 = exp(-d1 * d1 * 80.0) * 1.5 + 0.16 * exp(-d1 * d1 * 3.6);
  float g2 = exp(-d2 * d2 * 44.0) * 1.4 + 0.12 * exp(-d2 * d2 * 2.6);
  float g3 = exp(-d3 * d3 * 90.0) * 1.4 + 0.10 * exp(-d3 * d3 * 3.8);
  // Vertical rays: brightness varies along each curtain and drifts.
  float ray = texture(tNoise, vec2(along * 0.19 + t * 0.0042, 0.31)).r * 0.55 + texture(tNoise, vec2(along * 0.71 - t * 0.0090, 0.77)).r * 0.45;
  ray = smoothstep(0.26, 0.74, ray);
  float surge = 0.5 + 0.5 * sin(along * 1.1 - t * 0.35);
  float patchy = smoothstep(0.26, 0.62, texture(tNoise, vec2(along * 0.043 - t * 0.0016, 0.13)).r);
  float body = g1 * (0.50 + 0.70 * patchy) + g2 * (0.22 + 0.62 * patchy) * 0.72 + g3 * patchy * (0.14 + 0.5 * uFlow);
  body *= 0.26 + 1.25 * ray + uFlow * 0.35 * surge * ray;
  // Real aurora fades toward the sides of the panorama; there is never a seam.
  body *= smoothstep(0.0, 0.2, vUv.x) * smoothstep(1.0, 0.82, vUv.x);
  gl_FragColor = vec4(body * smoothstep(0.0, 0.08, vUv.y) * smoothstep(1.0, 0.80, vUv.y), ray, surge, 1.0);
}
`;

/** Pass 2 integrates the plan along each sight line through an altitude profile: sharp green hem, tall fading rays. */
const INTEGRATE = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tPlan;
uniform float uFlow;
uniform float uSteps;
const float PANO_EL = 1.22;
void main() {
  float el = vUv.y * vUv.y * PANO_EL;
  float tanE = tan(el);
  vec3 sum = vec3(0.0);
  float n = uSteps;
  float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  j = mix(0.5, j, n > 80.0 ? 1.0 : 0.3);
  for (float i = 0.0; i < n; i += 1.0) {
    float v = (i + j) / n;
    float r = 90.0 * exp(v * 2.35);
    float h = r * tanE;
    if (h < 34.0 || h > 260.0) continue;
    vec4 p = texture(tPlan, vec2(vUv.x, v));
    float tall = 26.0 + 54.0 * p.g;
    float hem = smoothstep(38.0, 47.0, h);
    float prof = hem * exp(-(h - 47.0) / tall);
    float core = exp(-pow((h - 50.0) / 9.0, 2.0));
    vec3 c = vec3(0.055, 0.86, 0.36) * prof;
    c += vec3(0.20, 0.95, 0.50) * core * 0.55;
    c += vec3(0.44, 0.13, 0.98) * hem * smoothstep(74.0, 150.0, h) * exp(-(h - 74.0) / (tall * 1.5)) * (0.42 + 0.9 * uFlow);
    c += vec3(0.95, 0.12, 0.42) * smoothstep(36.0, 42.0, h) * exp(-pow((h - 43.0) / 4.0, 2.0)) * (0.10 + 0.5 * uFlow) * p.b;
    sum += c * p.r;
  }
  sum *= 6.4 / n;
  // Air near the horizon swallows the lowest light.
  sum *= smoothstep(0.02, 0.14, el);
  gl_FragColor = vec4(sum, 1.0);
}
`;

const DOME_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  // Works for the main view, the mirrored view and environment captures alike.
  vec3 e = vec3((position.x + projectionMatrix[2][0]) / projectionMatrix[0][0], (position.y + projectionMatrix[2][1]) / projectionMatrix[1][1], -1.0);
  vDir = transpose(mat3(viewMatrix)) * e;
  gl_Position = vec4(position.xy, 0.9999999, 1.0);
}
`;

export const PANO_READ = /* glsl */ `
${PANO}
uniform sampler2D tPanoA;
uniform sampler2D tPanoB;
uniform float uPanoMix;
uniform float uAuroraGain;
vec3 auroraLight(vec3 d) {
  if (d.y < 0.005) return vec3(0.0);
  vec2 uv = panoUv(d);
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y > 1.0) return vec3(0.0);
  return mix(texture(tPanoA, uv).rgb, texture(tPanoB, uv).rgb, uPanoMix) * uAuroraGain * smoothstep(1.0, 0.8, uv.y);
}
`;

const DOME_FRAG = /* glsl */ `
${SKY}
${PANO_READ}
uniform float uMirror;
varying vec3 vDir;
vec3 h33(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}
/** Stars on a direction grid: many faint, few bright, each with its own colour and twinkle. */
vec3 stars(vec3 d, float scale, float keep, float px) {
  vec3 p = d * scale;
  vec3 id = floor(p);
  vec3 r = h33(id);
  if (r.x > keep) return vec3(0.0);
  vec3 c = (id + 0.25 + 0.5 * h33(id + 7.0)) / scale;
  float a = length(d - normalize(c)) / px;
  float mag = pow(r.y, 14.0) * 4.6 + 0.13;
  float tw = 0.75 + 0.25 * sin(uTime * (2.0 + r.z * 5.0) + r.y * 40.0) * smoothstep(0.5, 0.05, d.y);
  vec3 tint = mix(vec3(0.68, 0.82, 1.0), vec3(1.0, 0.86, 0.70), r.z * r.z);
  return tint * mag * tw * exp(-a * a * (1.15 - 0.4 * r.y));
}
void main() {
  vec3 d = normalize(vDir);
  vec3 c = skyBase(d);
  vec3 au = auroraLight(d);
  float veil = 0.0;
  if (d.y > 0.0) {
    // Thin cirrus combed out by the jet stream.
    vec2 cp = d.xz / (d.y + 0.16);
    vec2 cq = vec2(cp.x * 0.80 + cp.y * 0.6, cp.y * 0.80 - cp.x * 0.6);
    float n = texture(tNoise, cq * vec2(0.05, 0.24) + vec2(uTime * 0.0004, 0.0)).r * 0.6 + texture(tNoise, cq * vec2(0.13, 0.7) + 0.3).r * 0.4;
    veil = smoothstep(0.47, 0.82, n) * smoothstep(0.03, 0.25, d.y);
    float m = max(dot(d, uMoon), 0.0);
    c += veil * (uMoonCol * (0.007 + 0.085 * pow(m, 18.0)) + vec3(0.004, 0.009, 0.020));
  }
  if (uMirror < 0.5) {
    float px = max(length(fwidth(d)), 0.00035) * 0.44;
    float clear = smoothstep(0.03, 0.22, d.y) * (1.0 - veil * 0.7) / (1.0 + dot(au, vec3(1.6)));
    c += (stars(d, 95.0, 0.17, px) + stars(d, 210.0, 0.10, px) * 0.55) * clear;
    // Moon: limb-darkened disc with maria, a tight corona and a faint 22-degree ring.
    float cosm = dot(d, uMoon);
    float ang = acos(clamp(cosm, -1.0, 1.0));
    float R = 0.0135;
    vec3 rx = normalize(cross(uMoon, vec3(0.0, 1.0, 0.0)));
    vec2 mp = vec2(dot(d, rx), dot(d, cross(rx, uMoon))) / R;
    float maria = texture(tNoise, mp * 0.13 + 0.42).r;
    float disc = smoothstep(R + px, R - px, ang);
    c = mix(c, vec3(1.0, 0.985, 0.94) * (4.4 - 1.5 * smoothstep(0.42, 0.62, maria)) * sqrt(max(1.05 - dot(mp, mp), 0.05)), disc);
    c += uMoonCol * (0.26 * exp(-ang * 44.0) + 0.018 * exp(-pow((ang - 0.384) * 34.0, 2.0)));
  }
  gl_FragColor = vec4(c + au, 1.0);
}
`;

/** Gradient, stars, cirrus, moon and a volumetric aurora kept in a panorama that water and fog can also read. */
export class Sky {
  readonly dome: Mesh;
  readonly domeUniforms: Uniforms;
  /** Uniforms for anything that reflects the sky. */
  readonly pano: Uniforms;
  private readonly plan: Pass;
  private readonly integrate: Pass;
  private planTarget: WebGLRenderTarget;
  private targets: WebGLRenderTarget[] = [];
  private back = 0;
  private slice = 0;
  private slices = 4;
  private fresh = false;
  private full: boolean | null = null;
  private readonly globals: Uniforms;

  constructor(globals: Uniforms, d: Disposer) {
    this.globals = globals;
    this.pano = { tPanoA: { value: null }, tPanoB: { value: null }, uPanoMix: { value: 0 }, uAuroraGain: { value: 1 } };
    this.plan = new Pass(PLAN, { uSkyTime: { value: 0 }, uFlow: globals.uFlow, tNoise: globals.tNoise }, d);
    this.integrate = new Pass(INTEGRATE, { tPlan: { value: null }, uFlow: globals.uFlow, uSteps: { value: 40 } }, d);
    this.planTarget = colorTarget(8, 8);
    this.domeUniforms = { uMirror: { value: 0 } };
    const mat = d.add(worldMaterial(globals, { ...this.pano, ...this.domeUniforms }, { vertexShader: DOME_VERT, fragmentShader: DOME_FRAG, depthWrite: false }));
    this.dome = new Mesh(fullscreenTriangle(), mat);
    this.dome.frustumCulled = false;
    this.dome.renderOrder = 20;
    this.dome.layers.enable(MIRROR_LAYER);
    d.defer(() => {
      this.planTarget.dispose();
      this.targets.forEach(t => t.dispose());
    });
  }

  configure(full: boolean): void {
    if (this.full === full) return;
    this.full = full;
    this.planTarget.dispose();
    this.targets.forEach(t => t.dispose());
    this.planTarget = colorTarget(full ? 1536 : 768, full ? 192 : 96);
    this.targets = [0, 1].map(() => colorTarget(full ? 1536 : 512, full ? 512 : 192));
    for (const t of this.targets) t.texture.minFilter = t.texture.magFilter = LinearFilter;
    this.integrate.u.tPlan.value = this.planTarget.texture;
    this.integrate.u.uSteps.value = full ? 96 : 44;
    this.slices = full ? 4 : 12;
    this.fresh = false;
  }

  /** Forget history, so the next update draws a complete panorama. */
  reset(): void {
    this.fresh = false;
  }

  /** Draws one slice per frame and cross-fades finished panoramas, so motion stays smooth and cheap. */
  update(renderer: WebGLRenderer): void {
    const time = this.globals.uTime.value as number;
    if (!this.fresh) {
      this.plan.u.uSkyTime.value = time;
      this.plan.run(renderer, this.planTarget);
      for (const t of this.targets) {
        t.scissorTest = false;
        this.integrate.run(renderer, t);
      }
      this.pano.tPanoA.value = this.targets[0].texture;
      this.pano.tPanoB.value = this.targets[1].texture;
      this.fresh = true;
      this.back = 0;
      this.slice = 0;
      this.pano.uPanoMix.value = 1;
      return;
    }
    // While the hidden panorama is redrawn, the visible one is the only one sampled.
    const t = this.targets[this.back];
    const half = this.slices;
    if (this.slice < half) {
      if (this.slice === 0) {
        this.plan.u.uSkyTime.value = time + 0.1;
        this.plan.run(renderer, this.planTarget);
      }
      const w = t.width / half;
      t.scissorTest = true;
      t.scissor.set(Math.floor(this.slice * w), 0, Math.ceil(w), t.height);
      this.integrate.run(renderer, t);
      t.scissorTest = false;
    } else {
      const k = (this.slice - half + 1) / half;
      this.pano.uPanoMix.value = this.back === 0 ? 1 - k : k;
    }
    this.slice++;
    if (this.slice >= half * 2) {
      this.slice = 0;
      this.back = 1 - this.back;
    }
  }

  get material(): ShaderMaterial {
    return this.dome.material as ShaderMaterial;
  }
}
