import { COURSE } from '../core/config.ts';
import { Noise2, Rng, clamp, smoothstep } from '../core/rng.ts';
import type { HeightField } from './heightfield.ts';
import { lipEdge, type Lip } from './lips.ts';
import { clearWidth, type Spine } from './profile.ts';

export type ObstacleKind = 'tree' | 'rock';

export interface Tree {
  x: number; y: number; z: number;
  spruce: boolean;
  scale: number;
  yaw: number;
  /** Down-slope lean from wind and snow creep, radians. */
  lean: number;
  tint: number;
}

export interface Rock {
  x: number; y: number; z: number;
  radius: number;
  height: number;
  yaw: number;
  shape: number;
}

export interface Lantern {
  x: number; y: number; z: number;
}

const HASH_CELL = 8;
const HASH_NX = 128;
const HASH_NS = 320;

/** Uniform grid of circular colliders in the ground plane. */
export class ObstacleGrid {
  readonly x: Float32Array;
  readonly z: Float32Array;
  readonly radius: Float32Array;
  readonly top: Float32Array;
  readonly kind: Uint8Array;
  private readonly start: Int32Array;
  private readonly items: Int32Array;
  readonly count: number;

  constructor(trees: readonly Tree[], rocks: readonly Rock[]) {
    const n = trees.length + rocks.length;
    this.count = n;
    this.x = new Float32Array(n);
    this.z = new Float32Array(n);
    this.radius = new Float32Array(n);
    this.top = new Float32Array(n);
    this.kind = new Uint8Array(n);
    trees.forEach((t, i) => {
      this.x[i] = t.x;
      this.z[i] = t.z;
      this.radius[i] = (t.spruce ? 0.24 : 0.17) * t.scale;
      this.top[i] = t.y + 6 * t.scale;
    });
    rocks.forEach((r, k) => {
      const i = trees.length + k;
      this.x[i] = r.x;
      this.z[i] = r.z;
      this.radius[i] = r.radius;
      this.top[i] = r.y + r.height;
      this.kind[i] = 1;
    });
    const counts = new Int32Array(HASH_NX * HASH_NS + 1);
    const cells = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      cells[i] = ObstacleGrid.cell(this.x[i], this.z[i]);
      counts[cells[i] + 1]++;
    }
    for (let c = 0; c < HASH_NX * HASH_NS; c++) counts[c + 1] += counts[c];
    this.start = counts;
    this.items = new Int32Array(n);
    const fill = counts.slice();
    for (let i = 0; i < n; i++) this.items[fill[cells[i]]++] = i;
  }

  private static cell(x: number, z: number): number {
    const i = clamp(Math.floor((x + 512) / HASH_CELL), 0, HASH_NX - 1);
    const j = clamp(Math.floor((-z + 256) / HASH_CELL), 0, HASH_NS - 1);
    return j * HASH_NX + i;
  }

  /** Writes indices near a point to `out` and returns how many. */
  query(x: number, z: number, out: Int32Array): number {
    const i = clamp(Math.floor((x + 512) / HASH_CELL), 0, HASH_NX - 1);
    const j = clamp(Math.floor((-z + 256) / HASH_CELL), 0, HASH_NS - 1);
    let n = 0;
    for (let b = Math.max(0, j - 1); b <= Math.min(HASH_NS - 1, j + 1); b++) {
      for (let a = Math.max(0, i - 1); a <= Math.min(HASH_NX - 1, i + 1); a++) {
        const c = b * HASH_NX + a;
        for (let k = this.start[c]; k < this.start[c + 1] && n < out.length; k++) out[n++] = this.items[k];
      }
    }
    return n;
  }

  kindOf(i: number): ObstacleKind {
    return this.kind[i] === 1 ? 'rock' : 'tree';
  }
}

export interface PlacementRules {
  field: HeightField;
  spine: Spine;
  lips: readonly Lip[];
}

/** Fairness checks from bible 2.3 and 2.4. Only ever removes candidates. */
export function isFair(rules: PlacementRules, x: number, s: number, radius: number, top: number): boolean {
  const { field, spine, lips } = rules;
  const d = Math.abs(x - spine.x(s));
  if (s < 75 && s > -8) return false;
  if (d < clearWidth(s) + radius) return false;
  for (const lip of lips) {
    const along = s - lipEdge(lip, x - spine.x(lip.s));
    if (along > -lip.runIn - 2 && along < 32 && d < lip.half + 9) return false;
  }
  if (d < 55) {
    // Must be visible from the line 40 m before it, so nothing hides behind a roll.
    const eyeS = s - 40;
    const eyeX = spine.x(eyeS) + (x - spine.x(s)) * 0.5;
    const eyeY = field.height(eyeX, -eyeS) + 1.6;
    for (let t = 0.2; t < 0.97; t += 0.11) {
      const px = eyeX + (x - eyeX) * t;
      const ps = eyeS + (s - eyeS) * t;
      if (field.height(px, -ps) > eyeY + (top - eyeY) * t) return false;
    }
  }
  return true;
}

class Spacing {
  private readonly cells = new Map<number, number[]>();
  private readonly size: number;

  constructor(size: number) {
    this.size = size;
  }

  tryAdd(x: number, s: number, min: number): boolean {
    const i = Math.floor(x / this.size);
    const j = Math.floor(s / this.size);
    for (let b = j - 1; b <= j + 1; b++) {
      for (let a = i - 1; a <= i + 1; a++) {
        const list = this.cells.get(b * 4096 + a);
        if (!list) continue;
        for (let k = 0; k < list.length; k += 2) {
          const dx = list[k] - x;
          const ds = list[k + 1] - s;
          if (dx * dx + ds * ds < min * min) return false;
        }
      }
    }
    const key = j * 4096 + i;
    const list = this.cells.get(key);
    if (list) list.push(x, s);
    else this.cells.set(key, [x, s]);
    return true;
  }
}

export function placeRocks(rng: Rng, rules: PlacementRules): Rock[] {
  const { field, spine } = rules;
  const spacing = new Spacing(16);
  const rocks: Rock[] = [];
  const add = (x: number, s: number, radius: number, checked: boolean): void => {
    const height = radius * rng.range(0.75, 1.25);
    const y = field.height(x, -s) - radius * 0.22;
    if (checked && !isFair(rules, x, s, radius + 1.5, y + height)) return;
    if (!spacing.tryAdd(x, s, 16)) return;
    rocks.push({ x, y, z: -s, radius, height, yaw: rng.range(0, 6.283), shape: rng.next() });
  };
  // Summit teeth frame the start from behind.
  for (let i = 0; i < 16; i++) add(rng.sign() * rng.range(7, 70), rng.range(-34, -9), rng.range(0.9, 2.6), false);
  // First hazards: a readable cluster on the skier's left only.
  for (let i = 0; i < 60; i++) {
    const s = rng.range(80, 240);
    add(spine.x(s) - rng.range(44, 78), s, rng.range(0.8, 1.9), true);
  }
  for (let i = 0; i < 120; i++) {
    const s = rng.range(300, 900);
    const d = rng.range(clearWidth(s) + 7, 95);
    const x = spine.x(s) + rng.sign() * d;
    const radius = rng.range(0.8, 2.2);
    // Where the banks funnel skiers toward Renna, the banks themselves stay clear.
    if (s < 740 || d < spine.bankStart(s) - 4) add(x, s, radius, true);
  }
  for (let i = 0; i < 40; i++) {
    const s = rng.range(1260, 1700);
    add(spine.x(s) + rng.sign() * rng.range(16, 90), s, rng.range(0.7, 1.4), true);
  }
  return rocks;
}

export function placeTrees(rng: Rng, rules: PlacementRules, rocks: readonly Rock[]): Tree[] {
  const { field, spine } = rules;
  const spacing = new Spacing(9);
  for (const r of rocks) spacing.tryAdd(r.x, -r.z, 0);
  const grove = new Noise2(rng.fork('grove'));
  const trees: Tree[] = [];
  const g = { h: 0, hx: 0, hz: 0 };
  const add = (x: number, s: number, min: number): void => {
    field.sample(x, -s, g);
    if (g.h < 1.6 || Math.hypot(g.hx, g.hz) > 1.15) return;
    const renna = s < 1240;
    const spruceChance = smoothstep(1330, 1500, s) * 0.85 + (s > 1240 ? 0.08 : 0);
    const spruce = rng.next() < spruceChance;
    const scale = (spruce ? rng.range(0.85, 1.55) : rng.range(0.7, 1.2)) * (renna ? 0.62 : 1);
    if (!isFair(rules, x, s, 0.6, g.h + 2.5)) return;
    if (!spacing.tryAdd(x, s, min)) return;
    trees.push({
      x, y: g.h - 0.12, z: -s, spruce, scale,
      yaw: rng.range(0, 6.283),
      lean: spruce ? rng.range(-0.02, 0.05) : rng.range(0.02, renna ? 0.34 : 0.14),
      tint: rng.next(),
    });
  };
  // Wind-bent birches cling to the couloir sides, above the line the walls carry a wide skier along.
  for (let i = 0; i < 90; i++) {
    const s = rng.range(955, 1235);
    add(spine.x(s) + rng.sign() * rng.range(17.5, 22), s, 11);
  }
  // A few lean in lower down. None stand near the mouth, where the banks do the steering.
  for (let i = 0; i < 9; i++) {
    const s = rng.range(1060, 1225);
    add(spine.x(s) + rng.sign() * rng.range(10.5, 14), s, 24);
  }
  // Glades that frame the clear line.
  for (let i = 0; i < 2600; i++) {
    const s = rng.range(1245, 1700);
    const edge = clearWidth(s);
    const d = edge + 0.8 + Math.pow(rng.next(), 1.35) * 85;
    const thin = 1 - smoothstep(1600, 1700, s) * 0.8;
    if (rng.next() > thin * (0.62 + 0.55 * grove.at(s / 60, d / 45))) continue;
    add(spine.x(s) + rng.sign() * d, s, 7.6);
  }
  // Shore birches beside the apron.
  for (let i = 0; i < 90; i++) {
    const s = rng.range(1700, 1860);
    add(spine.x(s) + rng.sign() * rng.range(20, 90), s, 9);
  }
  return plantStands(rng.fork('stands'), rules, trees, spacing);
}

/**
 * The woods away from the line. Trees gather in stands with open snow between them, tall at the heart and ragged at
 * the rim, and keep off ground too steep to hold soil. The glade beside the line is only ever thinned, never added to.
 */
function plantStands(rng: Rng, rules: PlacementRules, glade: readonly Tree[], spacing: Spacing): Tree[] {
  const { field, spine } = rules;
  const broad = new Noise2(rng.fork('broad'));
  const ragged = new Noise2(rng.fork('ragged'));
  const wood = (x: number, s: number): number => broad.at(x / 74, s / 96) + 0.45 * ragged.at(x / 24, s / 27);
  const steep = (x: number, s: number): number => {
    field.sample(x, -s, g);
    return Math.hypot(g.hx, g.hz);
  };
  const g = { h: 0, hx: 0, hz: 0 };
  const trees = glade.filter(t => {
    const s = -t.z;
    const d = Math.abs(t.x - spine.x(s));
    if (s < 1240 || d < 34) return true;
    return steep(t.x, s) < 0.72 && wood(t.x, s) > -0.10 - smoothstep(70, 34, d) * 0.5;
  });
  for (let i = 0; i < 15000; i++) {
    const s = rng.range(1150, 1868);
    const d = rng.range(60, 452);
    const x = spine.x(s) + rng.sign() * d;
    const size = rng.next();
    const lone = rng.next();
    const tint = rng.next();
    const heart = wood(x, s) - 0.06 - smoothstep(1690, 1860, s) * 0.22 - smoothstep(0.35, 0.75, 1 - (s - 1150) / 420) * 0.25;
    if (heart < 0 && lone > 0.035) continue;
    if (Math.abs(x) > 500 || steep(x, s) > 0.70 || g.h < 2.2) continue;
    // Bible 2.4 spacing wherever a skier could stray; closed canopy only far up the banks.
    if (!spacing.tryAdd(x, s, d < 125 ? 7.6 : 5.2)) continue;
    const spruce = lone > 0.12 + smoothstep(1420, 1240, s) * 0.30 + smoothstep(1700, 1850, s) * 0.35 || heart > 0.42;
    const grown = 0.72 + 0.62 * smoothstep(0, 0.40, heart);
    trees.push({
      x, y: g.h - 0.12, z: -s, spruce, tint,
      scale: (spruce ? 0.78 + 0.52 * size : 0.68 + 0.42 * size) * grown,
      yaw: tint * 97.3 % 6.283,
      lean: spruce ? 0.01 : 0.05,
    });
  }
  return trees;
}

export function placeLanterns(rng: Rng, rules: PlacementRules): Lantern[] {
  const { field, spine, lips } = rules;
  const out: Lantern[] = [];
  let side = rng.sign();
  for (let i = 0; i < COURSE.lanterns; i++) {
    let s = 130 + (i * (1800 - 130)) / (COURSE.lanterns - 1) + rng.range(-14, 14);
    for (const lip of lips) if (s > lip.s - 16 && s < lip.s + 30) s = lip.s + 34;
    const reach = Math.min(14, clearWidth(s) - 2);
    const x = spine.x(s) + side * rng.range(Math.min(4.5, reach - 1), reach);
    out.push({ x, y: field.height(x, -s), z: -s });
    side = -side;
  }
  return out;
}
