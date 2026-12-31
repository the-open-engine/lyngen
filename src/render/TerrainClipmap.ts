import { BufferAttribute, BufferGeometry, Color, Group, Mesh, type Material } from 'three';
import { GRID_S, GRID_X, S_MIN, SURFACE, X_MIN } from '../world/CourseSpec.ts';
import { makeVistaHeight, type HeightFn } from '../world/Vista.ts';
import type { WorldData } from '../world/World.ts';
import { makeNoise, stream } from '../core/Rng.ts';

const N = 96;
const V = N + 1;
const LEVELS = 6;

export const TERRAIN_COLORS = {
  packed: new Color('#bccfe6'),
  powder: new Color('#d3e1f1'),
  ice: new Color('#8db3d3'),
  rock: new Color('#46536a'),
  lip: new Color('#7ad9d0'),
  shore: new Color('#33475c'),
};

interface Level {
  spacing: number;
  geometry: BufferGeometry;
  /** Origin in grid units of this level's spacing. */
  ox: number;
  os: number;
  holeX: number;
  holeS: number;
}

/**
 * Nested world-aligned rings around the camera, refilled from the heightfield as it moves.
 * Vertices sit on 1 m grid samples, so what you see is what the physics rides.
 */
export class TerrainClipmap {
  readonly group = new Group();
  private readonly levels: Level[] = [];
  private readonly heightFn: HeightFn;
  private readonly world: WorldData;
  private readonly lipTint: Float32Array;
  private readonly relief: Float32Array;
  private readonly h = new Float32Array((V + 2) * (V + 2));

  constructor(world: WorldData, material: Material) {
    this.world = world;
    this.heightFn = makeVistaHeight(world.seed, world.hf);
    this.lipTint = markLips(world);
    this.relief = snowRelief(world);
    for (let i = 0; i < LEVELS; i++) {
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(new Float32Array(V * V * 3), 3));
      g.setAttribute('normal', new BufferAttribute(new Float32Array(V * V * 3), 3));
      g.setAttribute('color', new BufferAttribute(new Float32Array(V * V * 3), 3));
      g.setIndex(new BufferAttribute(new Uint16Array(N * N * 6), 1));
      const mesh = new Mesh(g, material);
      mesh.frustumCulled = false;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      this.levels.push({ spacing: 1 << i, geometry: g, ox: NaN, os: NaN, holeX: NaN, holeS: NaN });
    }
  }

  /** Recentres on a point biased along the view direction. Cheap when nothing crossed a cell. */
  update(x: number, s: number, dirX: number, dirS: number): void {
    let px = NaN;
    let ps = NaN;
    for (const l of this.levels) {
      const reach = (N / 2) * l.spacing * 0.42;
      const step = l.spacing * 2;
      const ox = Math.round((x + dirX * reach - (N / 2) * l.spacing) / step) * step;
      const os = Math.round((s + dirS * reach - (N / 2) * l.spacing) / step) * step;
      if (ox !== l.ox || os !== l.os) this.fill(l, ox, os);
      if (px !== l.holeX || ps !== l.holeS || ox !== l.ox || os !== l.os) this.index(l, ox, os, px, ps);
      l.ox = ox;
      l.os = os;
      l.holeX = px;
      l.holeS = ps;
      px = ox;
      ps = os;
    }
  }

  private fill(l: Level, ox: number, os: number): void {
    const { spacing: d, geometry } = l;
    const H = this.h;
    const W = V + 2;
    for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) H[j * W + i] = this.heightFn(ox + (i - 1) * d, os + (j - 1) * d);
    const pos = geometry.attributes.position.array as Float32Array;
    const nor = geometry.attributes.normal.array as Float32Array;
    const col = geometry.attributes.color.array as Float32Array;
    for (let j = 0; j < V; j++) {
      for (let i = 0; i < V; i++) {
        const k = (j * V + i) * 3;
        const c = (j + 1) * W + i + 1;
        let y = H[c];
        const dx = (H[c + 1] - H[c - 1]) / (2 * d);
        const ds = (H[c + W] - H[c - W]) / (2 * d);
        // Odd vertices on the rim take the coarser level's edge, closing T-junctions.
        if ((j === 0 || j === N) && i & 1) y = 0.5 * (H[c - 1] + H[c + 1]);
        else if ((i === 0 || i === N) && j & 1) y = 0.5 * (H[c - W] + H[c + W]);
        const x = ox + i * d;
        const s = os + j * d;
        pos[k] = x;
        pos[k + 1] = y;
        pos[k + 2] = -s;
        const inv = 1 / Math.sqrt(dx * dx + ds * ds + 1);
        nor[k] = -dx * inv;
        nor[k + 1] = inv;
        nor[k + 2] = ds * inv;
        this.shade(col, k, x, s, y, inv);
      }
    }
    geometry.attributes.position.needsUpdate = true;
    geometry.attributes.normal.needsUpdate = true;
    geometry.attributes.color.needsUpdate = true;
  }

  private shade(col: Float32Array, k: number, x: number, s: number, y: number, up: number): void {
    const T = TERRAIN_COLORS;
    const ix = x - X_MIN;
    const is = s - S_MIN;
    const inside = ix >= 0 && ix < GRID_X && is >= 0 && is < GRID_S;
    let c = T.powder;
    if (inside) {
      const surf = this.world.hf.surface[is * GRID_X + ix];
      c = surf === SURFACE.ice ? T.ice : surf === SURFACE.packed ? T.packed : T.powder;
    }
    const relief = inside ? this.relief[is * GRID_X + ix] : 1;
    const lip = inside ? this.lipTint[is * GRID_X + ix] : 0;
    const rock = lip > 0 ? 0 : Math.min(1, Math.max(0, (0.76 - up) * 7));
    const wet = y < 1.2 ? 1 : 0;
    const mix = (a: number, r: number, w: number, l: number): number => {
      const v = a + (r - a) * rock;
      const u = v + (l - v) * lip * 0.75;
      return u + (w - u) * wet;
    };
    col[k] = relief * mix(c.r, T.rock.r, T.shore.r, T.lip.r);
    col[k + 1] = relief * mix(c.g, T.rock.g, T.shore.g, T.lip.g);
    col[k + 2] = relief * mix(c.b, T.rock.b, T.shore.b, T.lip.b);
  }

  private index(l: Level, ox: number, os: number, holeX: number, holeS: number): void {
    const { spacing: d, geometry } = l;
    const idx = geometry.index!;
    const a = idx.array as Uint16Array;
    const hx = (holeX - ox) / d;
    const hs = (holeS - os) / d;
    const hole = Number.isNaN(holeX) ? 0 : N / 2;
    let n = 0;
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        if (hole && i >= hx && i < hx + hole && j >= hs && j < hs + hole) continue;
        const v = j * V + i;
        // Rows advance downhill (-Z), so this winding faces up.
        a[n++] = v; a[n++] = v + 1; a[n++] = v + V;
        a[n++] = v + 1; a[n++] = v + V + 1; a[n++] = v + V;
      }
    }
    idx.needsUpdate = true;
    geometry.setDrawRange(0, n);
  }

  dispose(): void {
    for (const l of this.levels) l.geometry.dispose();
    this.group.clear();
  }
}

/** Crests lighten, hollows darken, and fine downhill streaks give the eye speed to read. */
function snowRelief(world: WorldData): Float32Array {
  const grain = makeNoise(stream(world.seed, 'grain'));
  const H = world.hf.heights;
  const out = new Float32Array(GRID_X * GRID_S);
  const reach = 7 * GRID_X;
  for (let s = 0, i = 0; s < GRID_S; s++) {
    const a = s >= 7 ? -reach : 0;
    const b = s < GRID_S - 7 ? reach : 0;
    for (let x = 0; x < GRID_X; x++, i++) {
      const bend = H[i] - 0.5 * (H[i + a] + H[i + b]);
      out[i] = 1 + Math.min(0.14, Math.max(-0.2, bend * 0.2)) + 0.06 * grain(x / 2.3, s / 6.5);
    }
  }
  return out;
}

/** Ramp tint so every launch reads from far away. */
function markLips(world: WorldData): Float32Array {
  const tint = new Float32Array(GRID_X * GRID_S);
  for (const l of world.lips) {
    for (let s = Math.floor(l.s - l.L); s <= l.s; s++) {
      const t = 1 - (l.s - s) / l.L;
      for (let x = Math.ceil(l.x - l.width / 2); x <= l.x + l.width / 2; x++) {
        const i = (s - S_MIN) * GRID_X + (x - X_MIN);
        if (i >= 0 && i < tint.length) tint[i] = t * t;
      }
    }
  }
  return tint;
}
