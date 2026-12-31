import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Mesh, type Texture } from 'three';
import type { Disposer } from '../../core/Disposer.ts';
import { clamp, smoothstep } from '../../core/math.ts';
import { WORLD } from '../../shaders/common.ts';
import type { WorldData } from '../../world/World.ts';
import { worldMaterial, type Uniforms } from './Lighting.ts';

const ROWS = 1000;
/** Vertices across one groove: skirt, rim crest, floor, rim crest, skirt. */
const COLS = 5;
const PER_ROW = COLS * 2;
const CRATERS = 14;
const CRATER_N = 8;
const RIM = 0.09;
/** Metres over which a mark feathers in and out. */
const FEATHER = 1.5;
const STRIDE = 0.5;

const VERT = /* glsl */ `
attribute vec4 aTrack; // metres across (or crater x), groove half-width (or crater z), depth, metres along
attribute vec4 aSide;  // right vector, throw side
attribute vec2 aKind;  // skid 0..1, crater flag
varying vec3 vWp;
varying vec4 vT;
varying vec4 vR;
varying vec3 vN;
varying vec2 vK;
void main() {
  vWp = position;
  vT = aTrack;
  vR = aSide;
  vN = normal;
  vK = aKind;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
  gl_Position.z -= 0.00022 * gl_Position.w + 0.0016;
}
`;
const FRAG = /* glsl */ `
${WORLD}
uniform sampler2D tSnow;
varying vec3 vWp;
varying vec4 vT;
varying vec4 vR;
varying vec3 vN;
varying vec2 vK;
void main() {
  float depth = vT.z;
  if (depth < 0.004) discard;
  vec2 xs = vec2(vWp.x, -vWp.z);
  vec3 toCam = uCam - vWp;
  float dist = length(toCam);
  vec3 v = toCam / dist;
  vec4 nz = texture(tSnow, xs * 0.9);
  vec4 fine = texture(tSnow, xs * 3.7);
  vec3 n0 = normalize(vN);
  vec3 R = vR.xyz;
  vec3 F = cross(n0, R);
  float floorMask, wall, rim, alpha;
  vec3 tilt;
  float skid = vK.x;
  if (vK.y < 0.5) {
    // Groove cross-section in real metres: packed floor, cut wall, crumbled rim heavier on the throw side.
    float x = vT.x;
    float g = vT.y;
    float px = fwidth(x) + 1e-5;
    float crisp = clamp(1.0 - px * 14.0, 0.0, 1.0);
    float a = abs(x) + ((nz.z - 0.5) * 0.050 + (fine.z - 0.5) * 0.022) * crisp;
    // A skid has no clean edge: it wanders, feathers and leaves untouched patches.
    vec4 broad = texture(tSnow, xs * 0.21);
    float ragged = (broad.z - 0.5) * 0.62 + (nz.w - 0.5) * 0.34;
    a += skid * (ragged * g + 0.10);
    float side = sign(x);
    float heavy = 1.0 + 0.95 * side * vR.w;
    float soft = 0.014 + px + skid * 0.16;
    floorMask = 1.0 - smoothstep(g - soft, g + 0.004, a);
    wall = smoothstep(g - soft, g, a) * (1.0 - smoothstep(g + 0.012, g + 0.030 + soft, a));
    float crest = g + 0.034;
    rim = smoothstep(g + 0.004, crest, a) * (1.0 - smoothstep(crest + 0.012, g + ${RIM.toFixed(3)}, a)) * heavy;
    float outer = smoothstep(crest, crest + 0.02, a) * (1.0 - smoothstep(crest + 0.03, g + ${RIM.toFixed(3)}, a)) * heavy;
    tilt = -R * side * (wall * 1.9 - outer * 0.34) * (0.35 + 0.85 * depth) * (1.0 - 0.6 * skid);
    alpha = 1.0 - smoothstep(g + ${(RIM * 0.62).toFixed(3)}, g + ${RIM.toFixed(3)}, a);
    // Skids drag the surface into long scratches.
    float comb = texture(tSnow, vec2(x * 1.3 + nz.z * 0.05, vT.w * 0.07)).z + 0.6 * texture(tSnow, vec2(x * 4.1, vT.w * 0.13 + 0.37)).z - 0.8;
    tilt += R * comb * skid * floorMask * 2.2 * clamp(1.0 - px * 6.0, 0.0, 1.0);
    // A far groove finer than a pixel fades by coverage instead of breaking into dashes.
    alpha *= 1.0 - smoothstep(0.09, 0.26, px);
    alpha *= 1.0 - skid * (0.25 + 0.55 * smoothstep(0.42, 0.62, broad.w)) * (1.0 - rim);
  } else {
    // Landing bowl: pushed-in floor, blown-out lip.
    vec2 p = vT.xy;
    float r = length(p) + (nz.z - 0.5) * 0.30 + (fine.z - 0.5) * 0.12;
    vec2 dir = p / max(length(p), 1e-3);
    floorMask = 1.0 - smoothstep(0.22, 0.52, r);
    wall = smoothstep(0.24, 0.42, r) * (1.0 - smoothstep(0.50, 0.62, r));
    rim = smoothstep(0.52, 0.66, r) * (1.0 - smoothstep(0.70, 0.98, r));
    float outer = smoothstep(0.66, 0.76, r) * (1.0 - smoothstep(0.80, 1.0, r));
    tilt = -(R * dir.x + F * dir.y) * (wall * 1.15 - outer * 0.75) * depth;
    alpha = 1.0 - smoothstep(0.78, 1.0, r);
  }
  alpha *= smoothstep(0.0, 0.34, depth);
  if (alpha < 0.01) discard;
  vec3 n = normalize(n0 + tilt + vec3(nz.z - 0.5, 0.0, nz.w - 0.5) * (0.16 + 0.75 * min(rim, 1.3)) + vec3(fine.z - 0.5, 0.0, fine.w - 0.5) * 0.30 * rim);
  vec2 uv = gridUv(xs);
  vec4 A = texture(tNearA, uv);
  float moon = min(smoothstep(0.02, 0.98, A.z), castShadow(vWp, n0, 1.0 - texture(tNearB, uv).g));
  float across = dot(R, uMoon);
  if (vK.y < 0.5) moon *= 1.0 - 0.62 * depth * (1.0 - skid * 0.8) * smoothstep(0.030, -0.030, vT.x * sign(across)) * floorMask * smoothstep(0.08, 0.45, abs(across));
  float ao = A.w * (1.0 - (0.34 * floorMask + 0.42 * wall) * depth * (1.0 - 0.45 * skid));
  float g = glints(vWp, n, v, dist) * (0.5 + 1.4 * rim);
  vec3 c = shadeSnow(n, v, vWp, moon, ao, floorMask * (0.12 + 0.08 * skid), (floorMask * 0.08 + rim * 0.10) * depth, dist, g);
  c += headlamp(vWp, n) * vec3(0.86, 0.92, 1.0);
  float w = texture(tNearB, uv).b;
  c += WARM * w * w * 0.75 * ao;
  gl_FragColor = vec4(applyFog(c, vWp), alpha);
}
`;

/** Where one ski is and what it is doing to the snow. */
export interface SkiMark { x: number; z: number }

/**
 * Marks both skis leave, in one draw: a carved groove per ski that follows the ski itself, wide scraped swaths in a skid,
 * and landing bowls. Every mark feathers in and out, and the newest row stays pinned under the skis.
 */
export class Tracks {
  readonly mesh: Mesh;
  private readonly verts = ROWS * PER_ROW + CRATERS * (CRATER_N + 1) ** 2;
  private readonly pos = new Float32Array(this.verts * 3);
  private readonly nor = new Float32Array(this.verts * 3);
  private readonly side = new Float32Array(this.verts * 4);
  private readonly track = new Float32Array(this.verts * 4);
  private readonly kind = new Float32Array(this.verts * 2);
  private readonly attrs: BufferAttribute[];
  private readonly geometry: BufferGeometry;
  private readonly g = { h: 0, nx: 0, ny: 1, nz: 0, surface: 0 };
  /** Per row: depth before feathering, and distance along the mark. */
  private readonly depth = new Float32Array(ROWS);
  private readonly along = new Float32Array(ROWS);
  private head = 0;
  private rows = 0;
  private bowl = 0;
  private bowls = 0;
  private lastX = 0;
  private lastZ = 0;
  private start = 0;
  private dist = 0;
  private linked = false;
  private world: WorldData | null = null;

  constructor(globals: Uniforms, snow: Texture, d: Disposer) {
    const g = d.add(new BufferGeometry());
    const make = (name: string, a: Float32Array, size: number): BufferAttribute => {
      const b = new BufferAttribute(a, size);
      b.setUsage(DynamicDrawUsage);
      g.setAttribute(name, b);
      return b;
    };
    this.attrs = [make('position', this.pos, 3), make('normal', this.nor, 3), make('aSide', this.side, 4), make('aTrack', this.track, 4), make('aKind', this.kind, 2)];
    const idx: number[] = [];
    // Bowls first, so a growing draw range never has to skip them.
    const c0 = ROWS * PER_ROW;
    for (let c = 0; c < CRATERS; c++) {
      const b = c0 + c * (CRATER_N + 1) ** 2;
      for (let j = 0; j < CRATER_N; j++) {
        for (let i = 0; i < CRATER_N; i++) {
          const v = b + j * (CRATER_N + 1) + i;
          idx.push(v, v + 1, v + CRATER_N + 1, v + 1, v + CRATER_N + 2, v + CRATER_N + 1);
        }
      }
    }
    for (let r = 0; r < ROWS; r++) {
      const a = r * PER_ROW;
      const b = ((r + 1) % ROWS) * PER_ROW;
      for (let k = 0; k < 2; k++) {
        for (let j = 0; j < COLS - 1; j++) {
          const o = k * COLS + j;
          idx.push(a + o, a + o + 1, b + o, a + o + 1, b + o + 1, b + o);
        }
      }
    }
    g.setIndex(idx);
    this.geometry = g;
    this.mesh = new Mesh(g, d.add(worldMaterial(globals, { tSnow: { value: snow } }, { vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, side: 2 })));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 12;
    this.clear();
  }

  setWorld(w: WorldData): void {
    this.world = w;
    this.clear();
  }

  clear(): void {
    this.head = this.rows = this.bowl = this.bowls = 0;
    this.linked = false;
    this.track.fill(0);
    this.pos.fill(0);
    for (const a of this.attrs) {
      a.clearUpdateRanges();
      a.needsUpdate = true;
    }
    this.range();
  }

  private range(): void {
    const bowls = CRATERS * CRATER_N * CRATER_N * 6;
    const rows = this.rows >= ROWS ? ROWS : Math.max(0, this.head);
    this.geometry.setDrawRange(this.bowls > 0 ? 0 : bowls, (this.bowls > 0 ? bowls : 0) + rows * (COLS - 1) * 12);
    this.mesh.visible = rows > 0 || this.bowls > 0;
  }

  private upload(v: number, count: number): void {
    for (const a of this.attrs) {
      a.addUpdateRange(v * a.itemSize, count * a.itemSize);
      a.needsUpdate = true;
    }
  }

  private put(v: number, x: number, z: number, lift: number, rx: number, rz: number, t: readonly [number, number, number, number], kick: number, skid: number, bowl: number): void {
    const g = this.g;
    this.world!.hf.sample(x, z, g);
    this.pos[v * 3] = x;
    this.pos[v * 3 + 1] = g.h + 0.008 + lift;
    this.pos[v * 3 + 2] = z;
    this.nor[v * 3] = g.nx;
    this.nor[v * 3 + 1] = g.ny;
    this.nor[v * 3 + 2] = g.nz;
    const dot = rx * g.nx + rz * g.nz;
    this.side[v * 4] = rx - g.nx * dot;
    this.side[v * 4 + 1] = -g.ny * dot;
    this.side[v * 4 + 2] = rz - g.nz * dot;
    this.side[v * 4 + 3] = kick;
    this.track.set(t, v * 4);
    this.kind[v * 2] = skid;
    this.kind[v * 2 + 1] = bowl;
  }

  private writeRow(row: number, skis: readonly SkiMark[], rx: number, rz: number, width: number, depth: number, edge: number, skid: number): void {
    const half = width + RIM;
    const f = this.linked ? smoothstep(0, FEATHER, this.dist - this.start) : 0;
    this.depth[row] = depth;
    this.along[row] = this.dist;
    for (let k = 0; k < 2; k++) {
      // The outside ski carries the turn and cuts deeper.
      const load = clamp(1 + (k === 0 ? 1 : -1) * edge * 0.28, 0.6, 1.3);
      const w = width * (0.35 + 0.65 * f);
      const crest = w + 0.034;
      const across = [-half, -crest, 0, crest, half];
      for (let j = 0; j < COLS; j++) {
        const u = across[j];
        const kick = clamp(-edge * 1.1, -1, 1);
        const lift = j === 1 || j === 3 ? 0.021 * depth * f * (1 + 0.9 * Math.sign(u) * kick) : 0;
        this.put(row * PER_ROW + k * COLS + j, skis[k].x + rx * u, skis[k].z + rz * u, lift, rx, rz, [u, w, clamp(depth * load, 0, 1) * f, this.dist], kick, skid, 0);
      }
    }
  }

  /** `width` is the groove half-width; `depth` 0..1 how hard the ski bites; `skid` 0..1 how far it is sideways. */
  add(skis: readonly SkiMark[], width: number, depth: number, edge: number, skid: number): void {
    if (!this.world) return;
    const x = (skis[0].x + skis[1].x) / 2;
    const z = (skis[0].z + skis[1].z) / 2;
    let dx = x - this.lastX;
    let dz = z - this.lastZ;
    let step = Math.hypot(dx, dz);
    if (this.linked && step > 9) this.lift();
    if (!this.linked) {
      // Open a new mark: this row and the next start at zero depth.
      this.start = this.dist = this.dist + 1;
      this.lastX = x;
      this.lastZ = z;
      dx = dz = step = 0;
    }
    if (this.linked && step < 0.02) return;
    const l = step || 1;
    const rx = step > 0 ? -dz / l : 1;
    const rz = step > 0 ? dx / l : 0;
    const base = this.dist;
    this.dist = base + step;
    this.writeRow(this.head, skis, rx, rz, width, depth, edge, skid);
    this.upload(this.head * PER_ROW, PER_ROW);
    const commit = !this.linked || step >= STRIDE;
    if (!commit) {
      this.dist = base;
      return this.range();
    }
    this.linked = true;
    this.lastX = x;
    this.lastZ = z;
    this.advance();
  }

  /** Moves to the next row and folds it, and the one after, out of sight so the ring never joins its own tail. */
  private advance(): void {
    const from = this.head * PER_ROW;
    this.head = (this.head + 1) % ROWS;
    this.rows = Math.min(ROWS, this.rows + 1);
    const to = this.head * PER_ROW;
    for (let j = 0; j < PER_ROW; j++) {
      for (const [a, n] of [[this.pos, 3], [this.nor, 3], [this.side, 4], [this.track, 4]] as const) a.copyWithin((to + j) * n, (from + j) * n, (from + j) * n + n);
    }
    const after = ((this.head + 1) % ROWS) * PER_ROW;
    for (let j = 0; j < PER_ROW; j++) this.track[(after + j) * 4 + 2] = 0;
    this.upload(to, PER_ROW);
    this.upload(after, PER_ROW);
    this.range();
  }

  /** Skis leave the snow: the last metres shallow out to nothing instead of ending in a cut. */
  lift(): void {
    if (!this.linked) return;
    this.linked = false;
    for (let k = 1; k <= 8; k++) {
      const row = (this.head - k + ROWS) % ROWS;
      const back = this.dist - this.along[row];
      if (back > FEATHER || k > this.rows || this.along[row] < this.start) break;
      const f = smoothstep(0, FEATHER, back);
      for (let j = 0; j < PER_ROW; j++) this.track[(row * PER_ROW + j) * 4 + 2] *= f;
      this.upload(row * PER_ROW, PER_ROW);
    }
    const tip = this.head * PER_ROW;
    for (let j = 0; j < PER_ROW; j++) this.track[(tip + j) * 4 + 2] = 0;
    this.upload(tip, PER_ROW);
    this.advance();
  }

  /** A bowl where a landing or a fall hit, stretched along travel. */
  crater(x: number, z: number, heading: number, power: number): void {
    if (!this.world || power < 0.12) return;
    const rx = Math.cos(heading);
    const rz = Math.sin(heading);
    const w = 0.55 + power * 0.65;
    const l = 0.95 + power * 1.5;
    const base = ROWS * PER_ROW + this.bowl * (CRATER_N + 1) ** 2;
    for (let j = 0; j <= CRATER_N; j++) {
      for (let i = 0; i <= CRATER_N; i++) {
        const u = (i / CRATER_N) * 2 - 1;
        const v = (j / CRATER_N) * 2 - 1;
        const r = Math.hypot(u, v);
        const lift = 0.05 * power * smoothstep(0.4, 0.7, r) * (1 - smoothstep(0.75, 1, r));
        this.put(base + j * (CRATER_N + 1) + i, x + rx * u * w + rz * v * l, z + rz * u * w - rx * v * l, lift, rx, rz, [u, v, 0.35 + power * 0.65, 0], 0, 0, 1);
      }
    }
    this.upload(base, (CRATER_N + 1) ** 2);
    this.bowl = (this.bowl + 1) % CRATERS;
    this.bowls = Math.min(CRATERS, this.bowls + 1);
    this.range();
  }
}
