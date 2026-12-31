import { DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, PlaneGeometry, Vector3, type Texture } from 'three';
import type { Disposer } from '../../core/Disposer.ts';
import { clamp } from '../../core/math.ts';
import { WORLD } from '../../shaders/common.ts';
import { worldMaterial, type Uniforms } from './Lighting.ts';

/** Snow that hangs, snow that flies, snow in lumps, and what rock and bark throw. */
export const K = { mist: 0, crystal: 1, sheet: 2, spark: 3, bark: 4 } as const;
type Kind = (typeof K)[keyof typeof K];

const DRAG = [2.6, 0.75, 1.9, 1.1, 1.3];
const FALL = [1.1, 8.5, 5.6, 10, 11];
const GROW = [3.6, 0, 3.4, 0, 0];

const VERT = /* glsl */ `
attribute vec4 iPos;  // xyz, size
attribute vec4 iMisc; // life 0..1, kind + seed, screen stretch
uniform highp sampler2D tNearH;
uniform vec3 uHero;
uniform vec3 uCam;
varying vec2 vUv;
varying vec3 vWp;
varying vec4 vLife; // life, seed, kind, clearance
varying vec3 vAxis;
varying vec3 vAxisUp;
void main() {
  vUv = position.xy;
  float kind = floor(iMisc.y);
  float seed = fract(iMisc.y);
  vec3 r = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 u = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  float a = seed * 40.0;
  vec2 p = mat2(cos(a), sin(a), -sin(a), cos(a)) * position.xy;
  vAxis = r * cos(a) + u * sin(a);
  vAxisUp = u * cos(a) - r * sin(a);
  // Fast grains smear along their motion.
  vec2 st = iMisc.zw;
  float l = length(st);
  float hard = kind == 1.0 || kind > 2.5 ? 1.0 : 0.0;
  if (l > 0.001) p += st / l * dot(p, st / l) * min(l * mix(1.0, 5.0, hard), mix(1.6, 5.0, hard));
  vWp = iPos.xyz + (r * p.x + u * p.y) * iPos.w;
  // Clear the sight line: anything between the lens and the skier thins out.
  vec3 to = uHero - uCam;
  float len = length(to);
  vec3 dir = to / len;
  float t = dot(iPos.xyz - uCam, dir);
  float off = length(iPos.xyz - uCam - dir * t);
  float guard = (1.0 - smoothstep(len - 0.2, len + 0.6, t)) * (1.0 - smoothstep(0.35, 0.95, off - iPos.w * 0.8));
  float clear = mix(1.0, hard > 0.5 ? 0.45 : 0.05, guard) * smoothstep(0.9, 2.6, t);
  ivec2 g = ivec2(clamp(vec2(vWp.x + 256.0, -vWp.z + 32.0), vec2(0.0), vec2(511.0, 2815.0)));
  vec2 f = clamp(vec2(vWp.x + 256.0, -vWp.z + 32.0) - vec2(g), 0.0, 1.0);
  float h = mix(mix(texelFetch(tNearH, g, 0).r, texelFetch(tNearH, g + ivec2(1, 0), 0).r, f.x), mix(texelFetch(tNearH, g + ivec2(0, 1), 0).r, texelFetch(tNearH, g + ivec2(1, 1), 0).r, f.x), f.y);
  vLife = vec4(iMisc.x, seed, kind, clear);
  vWp.y = max(vWp.y, h - 1.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(vWp, 1.0);
  // Sink softly into the slope instead of slicing it.
  vLife.w *= mix(smoothstep(-0.02, 0.10 + iPos.w * 0.45, iPos.y - h + iPos.w * 0.25), 1.0, hard);
}
`;
const FRAG = /* glsl */ `
${WORLD}
varying vec2 vUv;
varying vec3 vWp;
varying vec4 vLife;
varying vec3 vAxis;
varying vec3 vAxisUp;
void main() {
  float d2 = dot(vUv, vUv);
  if (d2 > 1.0 || vLife.x <= 0.0) discard;
  float kind = vLife.z;
  float seed = vLife.y;
  if (kind > 2.5) {
    float core = 1.0 - d2;
    if (kind < 3.5) gl_FragColor = vec4(mix(vec3(1.0, 0.20, 0.03), vec3(1.0, 0.72, 0.36), vLife.x) * (1.0 + 7.0 * vLife.x * vLife.x), core * vLife.x);
    else gl_FragColor = vec4(vec3(0.085, 0.062, 0.050) * (0.5 + uMoonCol), smoothstep(0.0, 0.3, core) * smoothstep(0.0, 0.2, vLife.x));
    return;
  }
  vec3 v = normalize(uCam - vWp);
  vec2 guv = gridUv(vec2(vWp.x, -vWp.z));
  float moon = min(smoothstep(0.02, 0.98, texture(tNearA, guv).z), castShadow(vWp, vec3(0.0, 1.0, 0.0), 1.0));
  float back = pow(max(dot(-v, uMoon), 0.0), 3.0);
  float a;
  float lit;
  float spark = 0.0;
  if (kind == 1.0) {
    // One grain: hard, bright, turning in the light.
    a = smoothstep(1.0, 0.25, d2) * smoothstep(0.0, 0.25, vLife.x);
    float flash = pow(0.5 + 0.5 * sin(uTime * (22.0 + seed * 30.0) + seed * 90.0), 10.0);
    lit = 0.85 + 0.9 * back;
    spark = flash * (1.1 + 2.4 * back);
  } else {
    // One body of powder, not many puffs: each sprite is soft density, and the torn detail is noise shared by its
    // neighbours in world space, so overlapping sprites join into a single ragged curtain.
    float e = 1.0 - vLife.x;
    float z = sqrt(1.0 - d2);
    vec3 n = normalize(vAxis * vUv.x + vAxisUp * vUv.y + v * (z * 0.9 + 0.35));
    vec2 w2 = vec2(dot(vWp, normalize(vAxis * cos(seed * 40.0) - vAxisUp * sin(seed * 40.0))), vWp.y) + seed * 0.35;
    float big = texture(tNoise, w2 * 0.23 + seed).r;
    vec2 mid = texture(tNoise, w2 * 0.71 + 0.3).gb;
    float grit = texture(tNoise, w2 * 2.3).a;
    float core = exp(-3.4 * d2) - 0.033;
    float torn = (big - 0.5) * 0.7 + (mid.x - 0.5) * 0.55 + (mid.y - 0.5) * 0.25;
    if (kind == 0.0) a = clamp(core * (1.0 + torn * 1.3), 0.0, 1.0) * 0.26;
    else {
      float body = core * (1.05 + torn) + torn * (0.30 + 0.75 * e) * smoothstep(0.0, 0.25, core) - 0.04 - 0.22 * e;
      a = smoothstep(0.0, 1.0, body) * mix(0.30, 1.0, smoothstep(0.1, 0.75, vLife.x)) * (0.75 + 0.25 * smoothstep(0.3, 0.7, grit)) * 0.82;
      spark = smoothstep(0.68, 0.86, grit) * 0.22 * core;
    }
    a *= smoothstep(0.0, 0.5, vLife.x) * smoothstep(1.0, 0.94, vLife.x);
    // Shade side a clear step below lit snow, moon side a step above, and a glow when the moon is behind it.
    float wrap = clamp(dot(n, uMoon) * 0.55 + 0.45, 0.0, 1.0);
    lit = 0.70 + 1.05 * wrap + (big - 0.5) * 0.7 + 1.35 * back * (1.0 - 0.45 * z);
  }
  a *= vLife.w;
  if (a < 0.006) discard;
  // Airborne snow gathers sky from every side, so in moon shadow it lifts paler than the slope behind it, never bluer.
  vec3 sky = ambient(vec3(0.0, 1.0, 0.0)) - uAurora * 0.55;
  sky = mix(sky, vec3(dot(sky, vec3(0.25, 0.45, 0.30))) * vec3(0.92, 1.02, 1.14), 0.5) * mix(2.5, 1.35, moon);
  vec3 c = vec3(0.80, 0.88, 0.97) * (uMoonCol * moon * lit + sky);
  // Crystals pick up the aurora as the run comes together.
  c += (uMoonCol * moon * 0.9 + uAurora * (2.0 + 9.0 * uFlow)) * spark;
  c += headlamp(vWp, normalize(uLampPos.xyz - vWp + 1e-3)) * 0.75;
  float w = texture(tNearB, guv).b;
  c += WARM * w * w * 0.5;
  gl_FragColor = vec4(applyFog(c, vWp), clamp(a, 0.0, 0.92));
}
`;

export interface Burst {
  kind: Kind;
  count: number;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  /** Random velocity added on every axis. */
  spread: number;
  life: number;
  size: number;
  /** Half-extents of the source line: along (ax, az) in metres. */
  ax?: number; az?: number;
  /** Path covered since the last frame. Grains are spread along it and aged to match, so low frame rates never clump. */
  px?: number; py?: number; pz?: number; dt?: number;
}

/** Pooled snow, spark and bark particles in one instanced draw. Visual only: it never touches simulation streams. */
export class Spray {
  readonly mesh: Mesh;
  readonly hero = new Vector3();
  private readonly pos: Float32Array;
  private readonly misc: Float32Array;
  private readonly vel: Float32Array;
  private readonly life: Float32Array;
  private readonly span: Float32Array;
  private readonly size: Float32Array;
  private readonly kind: Uint8Array;
  private readonly attrs: InstancedBufferAttribute[];
  private readonly geometry: InstancedBufferGeometry;
  private readonly height = { value: null as Texture | null };
  private readonly max: number;
  private next = 0;
  private seed = 1;
  private high = 0;

  constructor(max: number, globals: Uniforms, d: Disposer) {
    this.max = max;
    const g = d.add(new InstancedBufferGeometry());
    const quad = new PlaneGeometry(2, 2);
    g.setAttribute('position', quad.attributes.position);
    g.setIndex(quad.index);
    this.pos = new Float32Array(max * 4);
    this.misc = new Float32Array(max * 4);
    this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.span = new Float32Array(max).fill(1);
    this.size = new Float32Array(max);
    this.kind = new Uint8Array(max);
    this.attrs = [new InstancedBufferAttribute(this.pos, 4), new InstancedBufferAttribute(this.misc, 4)];
    this.attrs.forEach(a => a.setUsage(DynamicDrawUsage));
    g.setAttribute('iPos', this.attrs[0]);
    g.setAttribute('iMisc', this.attrs[1]);
    g.instanceCount = 0;
    this.geometry = g;
    this.mesh = new Mesh(g, d.add(worldMaterial(globals, { tNearH: this.height, uHero: { value: this.hero } }, { vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false })));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 34;
    this.mesh.visible = false;
  }

  setHeights(t: Texture): void {
    this.height.value = t;
  }

  /** -1..1 */
  private n(): number {
    this.seed = (Math.imul(this.seed, 1103515245) + 12345) & 0x7fffffff;
    return this.seed / 0x3fffffff - 1;
  }

  emit(b: Burst): void {
    for (let i = 0; i < b.count; i++) {
      const k = this.next;
      this.next = (k + 1) % this.max;
      const f = 0.16 + 0.98 * Math.abs(this.n());
      const back = Math.abs(this.n());
      const age = (b.dt ?? 0) * back;
      const run = this.n();
      const vx = b.vx * f + this.n() * b.spread;
      const vy = b.vy * f + Math.abs(this.n()) * b.spread * 0.55;
      const vz = b.vz * f + this.n() * b.spread;
      this.pos[k * 4] = b.x - (b.px ?? 0) * back + (b.ax ?? 0) * run + this.n() * 0.05 + vx * age;
      this.pos[k * 4 + 1] = b.y - (b.py ?? 0) * back + 0.03 + vy * age;
      this.pos[k * 4 + 2] = b.z - (b.pz ?? 0) * back + (b.az ?? 0) * run + this.n() * 0.05 + vz * age;
      this.vel[k * 3] = vx;
      this.vel[k * 3 + 1] = vy - FALL[b.kind] * age;
      this.vel[k * 3 + 2] = vz;
      this.span[k] = b.life * (0.6 + 0.8 * Math.abs(this.n()));
      this.life[k] = this.span[k] - age;
      this.size[k] = b.size * (0.55 + 0.9 * Math.abs(this.n()));
      this.kind[k] = b.kind;
      this.misc[k * 4 + 1] = b.kind + 0.02 + Math.abs(this.n()) * 0.95;
      this.high = Math.max(this.high, k + 1);
    }
  }

  /** `right` and `up` are camera axes, so fast grains streak along their screen motion. */
  update(dt: number, right: Vector3, up: Vector3): void {
    const { pos, vel, misc } = this;
    let top = 0;
    const drag = DRAG.map(k => Math.exp(-dt * k));
    for (let i = 0; i < this.high; i++) {
      const p = i * 4;
      if (this.life[i] <= 0) {
        misc[p] = pos[p + 3] = 0;
        continue;
      }
      this.life[i] -= dt;
      const v = i * 3;
      const kind = this.kind[i];
      const k = drag[kind];
      // Mist drifts with the valley wind and curls as it slows.
      const drift = kind === 0 ? dt : 0;
      const phase = this.life[i] * 3 + i;
      vel[v] = vel[v] * k + (1.3 + Math.sin(phase) * 1.4) * drift;
      vel[v + 1] = vel[v + 1] * k - FALL[kind] * dt + Math.cos(phase * 1.3) * 0.5 * drift;
      vel[v + 2] = vel[v + 2] * k + (0.5 + Math.cos(phase) * 1.4) * drift;
      pos[p] += vel[v] * dt;
      pos[p + 1] += vel[v + 1] * dt;
      pos[p + 2] += vel[v + 2] * dt;
      const t = clamp(this.life[i] / this.span[i], 0, 1);
      misc[p] = t;
      pos[p + 3] = this.size[i] * (0.55 + GROW[kind] * (1 - t) * (0.6 + 0.4 * t));
      const s = kind === 1 || kind > 2 ? 0.045 : 0.085 * (0.4 + 0.6 * t);
      misc[p + 2] = (vel[v] * right.x + vel[v + 1] * right.y + vel[v + 2] * right.z) * s;
      misc[p + 3] = (vel[v] * up.x + vel[v + 1] * up.y + vel[v + 2] * up.z) * s;
      top = i + 1;
    }
    this.high = top;
    this.geometry.instanceCount = top;
    this.mesh.visible = top > 0;
    if (top === 0) return;
    for (const a of this.attrs) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, top * 4);
      a.needsUpdate = true;
    }
  }

  clear(): void {
    this.life.fill(0);
    this.high = 0;
    this.next = 0;
    this.seed = 1;
    this.geometry.instanceCount = 0;
    this.mesh.visible = false;
  }
}
