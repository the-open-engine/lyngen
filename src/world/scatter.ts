import { band, lerp, makeRng, noise2, sat, smooth, TAU } from '../core/math.ts';
import { centerX, gladeLines, LIPS, SHORE_D } from './layout.ts';
import { makeSurface } from './heightfield.ts';
import type { HeightField } from './heightfield.ts';

export type PropKind = 'spruce' | 'birch' | 'rock';
export interface Prop { kind: PropKind; x: number; y: number; z: number; s: number; rot: number; variant: number; moon: number; nx: number; nz: number }
export interface Obstacle { id: number; kind: 'tree' | 'rock' | 'cabin'; x: number; z: number; r: number; top: number }
export interface Wisp { x: number; y: number; z: number; taken: boolean }
export interface CabinSite { x: number; z: number; y: number; rot: number; w: number; l: number; tone: number }

const CELL = 12;

export class ObstacleGrid {
  readonly map = new Map<number, Obstacle[]>();
  count = 0;
  private key(i: number, j: number) { return (i + 4096) * 8192 + (j + 4096); }
  add(o: Omit<Obstacle, 'id'>) {
    const ob: Obstacle = { ...o, id: this.count++ };
    const k = this.key(Math.floor(o.x / CELL), Math.floor(o.z / CELL));
    const a = this.map.get(k);
    if (a) a.push(ob);
    else this.map.set(k, [ob]);
  }
  near(x: number, z: number, range: number, out: Obstacle[]): Obstacle[] {
    out.length = 0;
    const i0 = Math.floor((x - range) / CELL), i1 = Math.floor((x + range) / CELL);
    const j0 = Math.floor((z - range) / CELL), j1 = Math.floor((z + range) / CELL);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const a = this.map.get(this.key(i, j));
      if (a) for (const o of a) out.push(o);
    }
    return out;
  }
}

/** Keep take-offs and landings clear so every lip is an honest invitation. */
function inLipCorridor(u: number, d: number): boolean {
  for (const l of LIPS) if (d > l.d - 45 && d < l.d + 85 && Math.abs(u - l.u) < l.hw * 0.8 + 3) return true;
  return false;
}

function gladeDistance(u: number, d: number): number {
  const g = gladeLines(d);
  return Math.min(Math.abs(u - g[0]), Math.abs(u - g[1]), Math.abs(u - g[2]));
}

export interface Scatter { props: Prop[]; obstacles: ObstacleGrid; wisps: Wisp[]; cabins: CabinSite[] }

export function scatter(field: HeightField): Scatter {
  const rng = makeRng(2024);
  const props: Prop[] = [];
  const obstacles = new ObstacleGrid();
  const S = makeSurface();

  // --- Forest: jittered grid keeps a fair minimum gap between trunks.
  const step = 7.4;
  for (let d = 1040; d < SHORE_D - 18; d += step) {
    for (let x = -600; x < 600; x += step) {
      const px = x + (rng() - 0.5) * step * 0.62;
      const pd = d + (rng() - 0.5) * step * 0.62;
      const roll = rng();
      const pick = rng();
      const size = rng();
      const rot = rng() * TAU;
      const u = px - centerX(pd);
      const clump = noise2(px / 58, pd / 58) * 0.5 + noise2(px / 21 + 7, pd / 21) * 0.25;
      let p = 0.34 * smooth(1050, 1750, pd) + clump * 0.75 * smooth(1040, 1350, pd);
      p *= lerp(1, 0.25, smooth(2360, 2500, pd));
      if (Math.abs(u) > 95) p += 0.14 * smooth(1500, 1800, pd);
      if (Math.abs(u) > 175) p += 0.18;
      const gd = gladeDistance(u, pd);
      const clear = pd < 1650 ? 11 : 9;
      if (gd < clear) continue;
      p *= smooth(clear, clear + 16, gd) * 0.75 + 0.25;
      if (roll > p) continue;
      if (inLipCorridor(u, pd)) continue;
      if (pd > 2470 && Math.abs(px) < 210) continue;
      field.sample(px, -pd, S);
      if (S.ny < 0.74 || S.rock > 0.35 || S.h < 2.5) continue;
      const spruceShare = 0.12 + 0.62 * smooth(1500, 2050, pd) + noise2(px / 90 + 3, pd / 90) * 0.35;
      const kind: PropKind = pick < spruceShare ? 'spruce' : 'birch';
      const s = kind === 'spruce' ? lerp(0.62, 1.38, size * size * 0.8 + 0.2 * smooth(1400, 2200, pd)) : lerp(0.72, 1.22, size);
      props.push({ kind, x: px, y: S.h - 0.12, z: -pd, s, rot, variant: Math.floor(pick * 97) % 3, moon: field.moonAt(px, -pd), nx: 0, nz: 0 });
      // Hit radius is deliberately slimmer than the visual trunk plus boughs.
      obstacles.add({ kind: 'tree', x: px, z: -pd, r: kind === 'spruce' ? 0.2 * s + 0.06 : 0.15, top: S.h + (kind === 'spruce' ? 8 : 5) * s });
    }
  }

  field.tintForest(props);

  // --- Rocks: ridge teeth, moraine on the shelf, rib crests.
  for (let k = 0; k < 5200; k++) {
    const pd = -70 + rng() * 2500;
    const px = -470 + rng() * 940;
    const a = rng();
    const b = rng();
    const rot = rng() * TAU;
    const u = px - centerX(pd);
    const au = Math.abs(u);
    let p = 0.012;
    p += 0.42 * (1 - smooth(-20, 60, pd)) * smooth(11, 40, au);
    p += 0.16 * band(600, 680, 1120, 1220, pd) * smooth(0.05, 0.5, noise2(px / 46, pd / 46));
    p += 0.3 * band(1190, 1260, 1540, 1660, pd) * Math.max(Math.exp(-(((u + 64) / 20) ** 2)), Math.exp(-(((u - 62) / 20) ** 2)));
    p += 0.16 * smooth(190, 270, au) * (1 - smooth(1900, 2300, pd));
    p *= 1 - smooth(2150, 2300, pd);
    if (a > p) continue;
    if (inLipCorridor(u, pd) || gladeDistance(u, pd) < 8 && pd > 1100) continue;
    if (pd < 110 && au < 17) continue;
    field.sample(px, -pd, S);
    const s = 0.55 + b * b * (au > 200 || pd < 40 ? 4.2 : 2.3);
    props.push({ kind: 'rock', x: px, y: S.h - 0.28 * s, z: -pd, s, rot, variant: Math.floor(b * 91) % 4, moon: field.moonAt(px, -pd), nx: S.nx, nz: S.nz });
    if (s > 0.75) obstacles.add({ kind: 'rock', x: px, z: -pd, r: s * 0.72, top: S.h + s * 0.62 });
  }

  // --- Shoreline rorbuer.
  const cabins: CabinSite[] = [];
  const xs = [-196, -168, -141, -115, -88, -60, -34, 33, 58, 86, 112, 143, 171, 203, 232];
  xs.forEach((x, i) => {
    const back = i % 4 === 2 ? 34 : 0;
    let d = 2650;
    while (field.heightAt(x, -d) > 1.15 && d < 2740) d += 1;
    d -= back;
    const y = Math.max(1.9, field.heightAt(x, -d) + 1.0);
    const w = 6.4 + (i % 3) * 0.8;
    const l = 9.5 + ((i * 7) % 4) * 0.9;
    const rot = (noise2(i * 3.7, 1.1) * 0.35);
    cabins.push({ x, z: -d, y, rot, w, l, tone: i % 5 });
    for (const o of [-0.32, 0, 0.32]) {
      obstacles.add({ kind: 'cabin', x: x + Math.sin(rot) * o * l, z: -d + Math.cos(rot) * o * l, r: w * 0.52, top: y + 7 });
    }
  });

  // --- Wisps: floating aurora motes that trace the flight off each lip and mark the glades.
  const wisps: Wisp[] = [];
  const add = (x: number, y: number, d: number) => wisps.push({ x, y, z: -d, taken: false });
  for (const l of LIPS) {
    const x = centerX(l.d) + l.u;
    const v = l.d < 150 ? 15 : 19;
    const h0 = field.heightAt(x, -l.d + 0.5);
    const hb = field.heightAt(x, -l.d + 2.5);
    const ang = Math.atan2(h0 - hb, 2) + 0.06;
    for (let k = 0; k < 5; k++) {
      const t = 0.12 + k * 0.24;
      const d = l.d + Math.cos(ang) * v * t;
      const y = Math.max(h0 + Math.sin(ang) * v * t - 4.6 * t * t, field.heightAt(x, -d)) + 1.15;
      add(x + (centerX(d) - centerX(l.d)) * 0.5, y, d);
    }
  }
  for (const [g, d0, d1] of [[0, 1400, 1480], [1, 1400, 1480], [2, 1600, 1680], [0, 1740, 1810], [2, 1800, 1870], [1, 1960, 2050], [0, 2060, 2130], [2, 2200, 2270]] as const) {
    for (let d = d0; d <= d1; d += 14) {
      const x = centerX(d) + gladeLines(d)[g];
      add(x, field.heightAt(x, -d) + 1.0, d);
    }
  }
  return { props, obstacles, wisps, cabins };
}

export const forestShelter = (d: number) => sat((d - 1300) / 500);
