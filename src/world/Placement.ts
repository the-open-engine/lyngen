import { clamp, lerp, smoothstep } from '../core/math.ts';
import { range, stream, type Rand } from '../core/Rng.ts';
import { COURSE_LENGTH, GRID_S, S_MIN } from './CourseSpec.ts';
import type { CourseShape, Lip } from './Features.ts';
import type { Heightfield } from './Heightfield.ts';

export type HazardKind = 'tree' | 'rock' | 'structure';

export interface Tree { x: number; y: number; z: number; kind: 'spruce' | 'birch'; height: number; r: number; yaw: number }
export interface Rock { x: number; y: number; z: number; r: number; height: number; yaw: number }
export interface Cabin { x: number; y: number; z: number; w: number; d: number; h: number; yaw: number }
export interface Fence { x: number; y: number; z: number; half: number; top: number }

export interface Collider {
  kind: HazardKind;
  /** Circle when half-extents are zero, otherwise a yawed box. */
  x: number;
  z: number;
  r: number;
  hx: number;
  hz: number;
  cos: number;
  sin: number;
  top: number;
  /** Radius of soft branches, 0 for none. */
  soft: number;
  /** Index into `fences` for old rails that give way when hit, otherwise -1. */
  fence: number;
}

export interface Gate { s: number; x: number; half: number; air: boolean }
/** A daring line is complete when its gates are crossed in order. */
export interface DaringLine { id: number; zone: number; name: string; gates: Gate[] }

export interface Placement {
  trees: Tree[];
  rocks: Rock[];
  cabins: Cabin[];
  fences: Fence[];
  colliders: Collider[];
  lines: DaringLine[];
  /** Safe-line x per grid row. */
  safe: Float32Array;
}

const SAFE_HALF = 7;
const rowOf = (s: number): number => clamp(Math.round(s - S_MIN), 0, GRID_S - 1);

export function placeWorld(seed: string, shape: CourseShape, hf: Heightfield): Placement {
  const { centre, gully, lips } = shape;
  const xc = (s: number): number => centre[rowOf(s)];
  const pr = stream(seed, 'lines');
  const sign = (): number => (pr() < 0.5 ? -1 : 1);

  const islandS = lips[3].s + 124;
  const islandSide = sign();
  const islandX = xc(islandS) + islandSide * range(pr, 6, 12);
  const stoneS = lips[9].s + 150;
  const stoneSide = sign();
  const stoneX = xc(stoneS) + stoneSide * 8.5;
  const birchSide = sign();
  const barn = lips[lips.length - 1];
  const fenceS = barn.s + 108;
  const fenceSide = barn.x < xc(barn.s) ? -1 : 1;
  const fenceGapX = xc(fenceS) + fenceSide * 19;

  const safe = buildSafeLine(shape, [
    { s: islandS, x: islandX - islandSide * 25 },
    { s: stoneS, x: xc(stoneS) - stoneSide * 7.5 },
    { s: 1360, x: xc(1360) - birchSide * 14 },
    { s: 1430, x: xc(1430) - birchSide * 10 },
    { s: 1610, x: xc(1610) - birchSide * 12 },
    { s: 1690, x: xc(1690) },
    { s: fenceS, x: xc(fenceS) - fenceSide * 7 },
    { s: COURSE_LENGTH, x: xc(COURSE_LENGTH) },
  ]);
  const tightX = (s: number): number => xc(s) + birchSide * (17 + 4 * Math.sin(s / 31));

  /** True where hard colliders are banned: safe line, lip run-ins and lip landings. */
  const reserved = (x: number, s: number, r: number): boolean => {
    if (s < 262 && Math.abs(x - xc(s)) < 11 + r) return true;
    if (Math.abs(x - safe[rowOf(s)]) < SAFE_HALF + r) return true;
    for (const l of lips) {
      const ds = s - l.s;
      if (ds > -45 && ds <= 4 && Math.abs(x - l.x) < l.width / 2 + r) return true;
      if (ds > 0 && ds < 96 && Math.abs(x - l.x - l.exit * ds) < 8.5 + r) return true;
    }
    return false;
  };
  const out: Placement = { trees: [], rocks: [], cabins: [], fences: [], colliders: [], lines: [], safe };

  placeRocks(seed, out, hf, shape, reserved, { islandS, islandX, stoneS, stoneX });
  placeTrees(seed, out, hf, shape, reserved, tightX, gully);
  placeShore(seed, out, hf, xc, { fenceS, fenceGapX, safeX: safe[rowOf(fenceS)] });

  const l = (i: number): Lip => lips[i];
  out.lines = [
    { id: 0, zone: 0, name: 'CORNICE DROP', gates: [{ s: l(0).s + 2, x: l(0).x + 10, half: 10, air: true }] },
    { id: 1, zone: 1, name: 'ISLAND GAP', gates: [{ s: islandS, x: islandX, half: 3.2, air: false }] },
    { id: 2, zone: 2, name: 'TRIPLE SHELF', gates: [5, 6, 7].map(i => ({ s: l(i).s + 3, x: l(i).x, half: l(i).width / 2 + 2, air: true })) },
    { id: 3, zone: 3, name: 'TIGHT BIRCHES', gates: [1390, 1420, 1450].map(s => ({ s, x: tightX(s), half: 3, air: false })) },
    { id: 4, zone: 4, name: 'CHOCKSTONE', gates: [{ s: stoneS, x: stoneX, half: 2.8, air: false }] },
    { id: 5, zone: 5, name: 'BARN TO PIER', gates: [
      { s: barn.s + 3, x: barn.x, half: barn.width / 2 + 2, air: true }, { s: fenceS, x: fenceGapX, half: 2.6, air: false },
    ] },
  ];
  return out;
}

/** Smooth path that rolls past every lip on its open side and stays clear of hazards. */
function buildSafeLine(shape: CourseShape, extra: { s: number; x: number }[]): Float32Array {
  const xc = (s: number): number => shape.centre[rowOf(s)];
  const knots = [{ s: S_MIN, x: 0 }, { s: 20, x: 0 }, ...extra];
  for (const l of shape.lips) {
    if (l.kind === 'barn') {
      knots.push({ s: l.s, x: xc(l.s) });
      continue;
    }
    const side = l.id === 0 ? -1 : l.x > xc(l.s) ? -1 : 1;
    const reach = l.id === 0 ? l.width / 2 - 1 : l.width / 2 + (l.id === 9 ? 3 : 7);
    knots.push({ s: l.s - 6, x: l.x + side * reach });
  }
  knots.sort((a, b) => a.s - b.s);
  const out = new Float32Array(GRID_S);
  let k = 0;
  for (let i = 0; i < GRID_S; i++) {
    const s = i + S_MIN;
    while (k < knots.length - 2 && s > knots[k + 1].s) k++;
    const a = knots[k];
    const b = knots[Math.min(k + 1, knots.length - 1)];
    const t = smoothstep(a.s, b.s, s);
    // Interpolate offsets from the centreline so the line follows the meander.
    out[i] = shape.centre[i] + lerp(a.x - xc(a.s), b.x - xc(b.s), b === a ? 0 : t);
  }
  return out;
}

function placeRocks(
  seed: string, out: Placement, hf: Heightfield, shape: CourseShape,
  reserved: (x: number, s: number, r: number) => boolean,
  spots: { islandS: number; islandX: number; stoneS: number; stoneX: number },
): void {
  const r = stream(seed, 'rocks');
  const xc = (s: number): number => shape.centre[rowOf(s)];
  /** Skier's eye 48 m upslope (1.6 s at 30 m/s) must see the upper part of the rock. */
  const visible = (x: number, s: number, top: number): boolean => {
    const eyeY = hf.heightAt(x, -(s - 48)) + 2.3;
    for (let d = 4; d < 46; d += 2) {
      const line = eyeY + (top - eyeY) * (d / 48);
      if (hf.heightAt(x, -(s - 48 + d)) > line) return false;
    }
    return true;
  };
  const add = (x: number, s: number, rad: number, height: number, force = false, room = 9): boolean => {
    if (!force && reserved(x, s, rad)) return false;
    const y = hf.heightAt(x, -s);
    if (!force && !visible(x, s, y + height * 0.8)) return false;
    if (!force && out.rocks.some(o => Math.hypot(o.x - x, -o.z - s) < rad + o.r + room)) return false;
    out.rocks.push({ x, y, z: -s, r: rad, height, yaw: r() * 6.28 });
    out.colliders.push(circle('rock', x, -s, rad * 0.9, y + height * 0.92, 0));
    return true;
  };

  // Twin islands: a 6 m gap through the middle of the bowl. Placed first, always present.
  const { islandS, islandX, stoneS, stoneX } = spots;
  for (const side of [-1, 1]) {
    add(islandX + side * 6.4, islandS, 3.6, 4.2, true);
    add(islandX + side * 10.6, islandS + 3.5, 2.9, 3.4, true);
    add(islandX + side * 8.2, islandS + 6.5, 2.4, 2.6, true);
  }
  add(stoneX - 4.8, stoneS, 2.3, 3.4, true);
  add(stoneX + 4.8, stoneS, 2.3, 3.8, true);

  for (let s = 34; s < 262; s += range(r, 7, 12)) {
    for (const side of [-1, 1]) {
      const rad = range(r, 1, 2.1);
      add(xc(s) + side * (11.3 + rad + r() * r() * 14), s + range(r, -3, 3), rad, rad * range(r, 1.1, 1.6), false, 4);
    }
  }
  // Boulders on the valley floor: the lazy straight line always asks for a decision.
  for (let s = 345; s < 1290; s += range(r, 46, 70)) add(xc(s) + range(r, -5, 5), s, range(r, 1.9, 2.8), range(r, 2.4, 3.6));
  scatter(r, 40, 270, 815, 95, (x, s) => add(x, s, range(r, 1.2, 3), range(r, 1.6, 3.6)), xc);
  // Rock bands flank each marquee lip, just outside the landing lane.
  for (const i of [5, 6, 7]) {
    const l = shape.lips[i];
    for (const side of [-1, 1]) {
      for (let k = 0; k < 3; k++) add(l.x + side * (11.5 + k * 4.5 + r()), l.s + 7 + k * 2, range(r, 1.6, 2.4), range(r, 2, 3));
    }
  }
  scatter(r, 26, 840, 1290, 85, (x, s) => add(x, s, range(r, 1.1, 2.6), range(r, 1.5, 3)), xc);
  // Outcrops along both side walls: riding a wall is a line to steer, not a way round the course.
  for (const side of [-1, 1]) {
    for (let s = 330; s < 1290; s += range(r, 38, 62)) add(side * range(r, 128, 172), s, range(r, 1.8, 3), range(r, 2.4, 3.8));
  }
  scatter(r, 9, 1320, 1700, 60, (x, s) => add(x, s, range(r, 1, 1.8), range(r, 1.4, 2.2)), xc);
  scatter(r, 9, 1770, 2170, 15, (x, s) => add(x, s, range(r, 1, 1.7), range(r, 1.4, 2.4)), xc);
  scatter(r, 12, 2200, 2510, 90, (x, s) => add(x, s, range(r, 0.9, 1.7), range(r, 1.2, 2)), xc);
}

function scatter(r: Rand, want: number, s0: number, s1: number, half: number, add: (x: number, s: number) => boolean, xc: (s: number) => number): void {
  let left = want;
  for (let tries = 0; tries < want * 7 && left > 0; tries++) {
    const s = range(r, s0, s1);
    if (add(xc(s) + range(r, -half, half), s)) left--;
  }
}

function placeTrees(
  seed: string, out: Placement, hf: Heightfield, shape: CourseShape,
  reserved: (x: number, s: number, r: number) => boolean, tightX: (s: number) => number, gully: Float32Array,
): void {
  const r = stream(seed, 'trees');
  const add = (kind: Tree['kind'], x: number, s: number, rad: number, height: number, force = false): boolean => {
    const soft = kind === 'spruce' ? 1.5 : 1;
    if (Math.abs(x) > 222 || (!force && reserved(x, s, rad + 0.4))) return false;
    if (out.rocks.some(o => Math.hypot(o.x - x, -o.z - s) < o.r + 2)) return false;
    const y = hf.heightAt(x, -s);
    out.trees.push({ x, y, z: -s, kind, height, r: rad, yaw: r() * 6.28 });
    out.colliders.push(circle('tree', x, -s, rad, y + height * 0.9, soft));
    return true;
  };

  // The tight birch line: hand-placed trunk pairs with 3.2-3.8 m of daylight.
  for (let s = 1378; s < 1466; s += range(r, 11, 15)) {
    const gap = range(r, 3.2, 3.8);
    const x = tightX(s);
    const skew = range(r, -1.6, 1.6);
    add('birch', x - gap / 2 - 0.25, s + skew, 0.25, range(r, 6, 8.5), true);
    add('birch', x + gap / 2 + 0.25, s - skew, 0.25, range(r, 6, 8.5), true);
  }

  const cell = 6.8;
  for (let s = 1000; s < 2530; s += cell) {
    for (let gx = -218; gx < 218; gx += cell) {
      const sj = s + r() * cell * 0.85;
      const x = gx + r() * cell * 0.85;
      const roll = r();
      const size = r();
      const kindRoll = r();
      const xc = shape.centre[rowOf(sj)];
      const ad = Math.abs(x - xc);
      if (sj > 1366 && sj < 1476 && Math.abs(x - tightX(sj)) < 5) continue;
      const p = density(sj, ad, gully[rowOf(sj)]);
      if (roll > p.density) continue;
      if (kindRoll < p.birch) add('birch', x, sj, range(r, 0.2, 0.28), 5 + size * 4);
      else add('spruce', x, sj, range(r, 0.24, 0.35), 6.5 + size * 7.5);
    }
  }
}

function density(s: number, ad: number, hw: number): { density: number; birch: number } {
  if (s < 1290) return { density: 0.3 * smoothstep(1000, 1290, s) * smoothstep(48, 88, ad) * (1 - smoothstep(110, 180, ad)), birch: 0.45 };
  if (s < 1715) {
    const fringe = 1 - smoothstep(62, 112, ad);
    return { density: 0.05 + 0.27 * fringe * smoothstep(1290, 1350, s), birch: ad < 70 ? 0.88 : 0.35 };
  }
  if (s < 2190) {
    const bank = smoothstep(hw + 9, hw + 24, ad) * (1 - smoothstep(52, 105, ad));
    return { density: 0.46 * bank + 0.05 * smoothstep(hw - 2, hw + 6, ad), birch: 0.1 };
  }
  return { density: 0.2 * smoothstep(46, 92, ad) * (1 - smoothstep(120, 200, ad)) * (1 - smoothstep(2440, 2530, s)), birch: 0.45 };
}

function placeShore(
  seed: string, out: Placement, hf: Heightfield, xc: (s: number) => number,
  f: { fenceS: number; fenceGapX: number; safeX: number },
): void {
  const r = stream(seed, 'shore');
  // Fence with a wide safe gap and a 5 m daring gap; low enough to pop over.
  const z = -f.fenceS;
  const gaps = [{ x: f.fenceGapX, h: 2.5 }, { x: f.safeX, h: 11 }].sort((a, b) => a.x - b.x);
  const mid = xc(f.fenceS);
  let x = mid - 62;
  for (const end of [...gaps.map(g => [g.x - g.h, g.x + g.h]), [mid + 62, mid + 62]]) {
    while (end[0] - x > 0.8) {
      const len = Math.min(5, end[0] - x);
      const cx = x + len / 2;
      const y = hf.heightAt(cx, z);
      out.fences.push({ x: cx, y, z, half: len / 2, top: y + 1.05 });
      out.colliders.push({ ...box('structure', cx, z, len / 2, 0.12, 0, y + 1.05), fence: out.fences.length - 1 });
      x += len;
    }
    x = Math.max(x, end[1]);
  }

  const px = xc(COURSE_LENGTH);
  for (let i = 0; i < 11; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const k = Math.floor(i / 2);
    const cx = px + side * (17 + k * 14.5 + range(r, -1.5, 1.5));
    const s = 2556 + range(r, -5, 13) - k * 2;
    const yaw = range(r, -0.16, 0.16);
    const w = range(r, 6, 8);
    const d = range(r, 8, 11);
    const h = range(r, 3.6, 4.6);
    const y = Math.max(1.6, hf.heightAt(cx, -s));
    out.cabins.push({ x: cx, y, z: -s, w, d, h, yaw });
    out.colliders.push(box('structure', cx, -s, w / 2, d / 2, yaw, y + h + 1.5));
  }
}

function circle(kind: HazardKind, x: number, z: number, r: number, top: number, soft: number): Collider {
  return { kind, x, z, r, hx: 0, hz: 0, cos: 1, sin: 0, top, soft, fence: -1 };
}

function box(kind: HazardKind, x: number, z: number, hx: number, hz: number, yaw: number, top: number): Collider {
  return { kind, x, z, r: Math.hypot(hx, hz), hx, hz, cos: Math.cos(yaw), sin: Math.sin(yaw), top, soft: 0, fence: -1 };
}
