import { rngFor, type Rng } from '../core/rng';
import { makeNoise2 } from '../core/noise';
import { GRID, type Heightfield } from '../terrain/heightfield';
import type { Mountain } from '../terrain/mountain';
import type { ObstacleField } from './obstacles';

/** One placed prop. `s` is height for trees and radius for boulders. */
export interface Placed { x: number; y: number; z: number; s: number; yaw: number; tilt: number; vary: number }
export interface Placement { spruce: Placed[]; birch: Placed[]; boulders: Placed[] }

const COS40 = Math.cos(40 * Math.PI / 180);

const slopeCos = (hf: Heightfield, x: number, z: number) => {
  const gx = (hf.height(x + 2, z) - hf.height(x - 2, z)) / 4, gz = (hf.height(x, z + 2) - hf.height(x, z - 2)) / 4;
  return 1 / Math.sqrt(1 + gx * gx + gz * gz);
};

/** Keeps the 16 m line and every lip's run-up and landing free. */
function blocked(m: Mountain, x: number, d: number): boolean {
  if (Math.abs(x - m.lineX(d)) < 16) return true;
  return m.lips.some(L => d > L.d - 30 && d < L.d + 60 && Math.abs(x - L.x) < L.w + 9);
}

interface TreeBudget { spruce: number; birch: number }
interface GroveSpec { x: number; d: number; radius: number; count: number; edge: boolean; w: number }

function canPlaceTree(m: Mountain, hf: Heightfield, field: ObstacleField, p: { tx: number; td: number; w: number }): boolean {
  if (p.td > 1480 || Math.abs(p.tx) > 560) return false;
  if (Math.abs(p.tx - m.lineX(p.td)) < p.w * 0.36 || blocked(m, p.tx, p.td)) return false;
  return slopeCos(hf, p.tx, -p.td) >= COS40 - 0.03 && field.isClear(p.tx, -p.td, 1.7);
}

function pickTreeKind(r: Rng, edge: boolean, left: TreeBudget): 'birch' | 'spruce' | null {
  const preferBirch = r() < (edge ? 0.5 : 0.14);
  if (preferBirch && left.birch > 0) return 'birch';
  if (!preferBirch && left.spruce > 0) return 'spruce';
  if (left.birch > 0) return 'birch';
  return left.spruce > 0 ? 'spruce' : null;
}

function fillGrove(m: Mountain, hf: Heightfield, field: ObstacleField, out: Placement, spec: { r: Rng; grove: GroveSpec; left: TreeBudget }): void {
  const { r, grove, left } = spec;
  for (let i = 0; i < grove.count; i++) {
    const a = r() * 6.283, q = Math.sqrt(r()) * grove.radius, tx = grove.x + Math.cos(a) * q, td = grove.d + Math.sin(a) * q;
    const kind = pickTreeKind(r, grove.edge, left);
    const size = r(), yaw = r() * 6.283, tilt = r(), vary = r();
    if (!kind || !canPlaceTree(m, hf, field, { tx, td, w: grove.w })) continue;
    const isBirch = kind === 'birch';
    const s = isBirch ? 3 + size * 3 : (5 + size * 6) * (1 - 0.25 * q / grove.radius), y = hf.height(tx, -td);
    out[kind].push({ x: tx, y: y - 0.25, z: -td, s, yaw, tilt, vary });
    field.add({ x: tx, z: -td, r: isBirch ? 0.18 : 0.35, kind });
    left[kind]--;
  }
}

function placeBoulders(m: Mountain, hf: Heightfield, field: ObstacleField, out: Placed[]): void {
  const b = rngFor(m.seed, 'boulders');
  for (let tries = 0; tries < 4000 && out.length < 150; tries++) {
    const d = 220 + b() * 1080, w = m.halfWidth(d), side = b() < 0.5 ? -1 : 1, u = 24 + Math.pow(b(), 1.2) * (w * 1.1 - 24);
    const x = m.lineX(d) + side * u, s = 0.7 + Math.pow(b(), 1.8) * 1.7, yaw = b() * 6.283, tilt = b(), vary = b();
    if (u < 24 || blocked(m, x, d) || slopeCos(hf, x, -d) < 0.68 || !field.isClear(x, -d, s + 4)) continue;
    out.push({ x, y: hf.height(x, -d) + s * 0.12, z: -d, s, yaw, tilt, vary });
    field.add({ x, z: -d, r: s * 0.92, kind: 'boulder' });
  }
}

export function placeProps(m: Mountain, hf: Heightfield, field: ObstacleField): Placement {
  const out: Placement = { spruce: [], birch: [], boulders: [] };
  const r = rngFor(m.seed, 'trees'), clump = makeNoise2(rngFor(m.seed, 'clumps'));
  const groves: { x: number; d: number; r: number }[] = [];
  const left: TreeBudget = { spruce: 900, birch: 300 };
  for (let tries = 0; tries < 9000 && left.spruce + left.birch > 0; tries++) {
    const d = 880 + r() * 600, w = m.halfWidth(d), side = r() < 0.5 ? -1 : 1;
    const u = w * 0.38 + Math.pow(r(), 1.35) * 240, x = m.lineX(d) + side * u;
    const count = 5 + ((r() * 10) | 0), radius = 2.6 + Math.sqrt(count) * 1.75;
    const thin = d < 980 ? (d - 880) / 100 : 1;
    if (r() > thin || clump(x / 95, d / 95) < -0.12 || slopeCos(hf, x, -d) < COS40) continue;
    if (groves.some(g => (g.x - x) ** 2 + (g.d - d) ** 2 < (g.r + radius + 9) ** 2)) continue;
    groves.push({ x, d, r: radius });
    fillGrove(m, hf, field, out, { r, grove: { x, d, radius, count, edge: u < w * 0.62, w }, left });
  }
  placeBoulders(m, hf, field, out.boulders);
  return out;
}

/** Paints soft contact shade and a short moon shadow into the baked light map. */
export function shadeProps(p: Placement, map: Uint8Array): void {
  const dab = (x: number, z: number, radius: number, ch: 2 | 3, amount: number) => {
    const ci = (x - GRID.x0) / GRID.step, cj = (GRID.z0 - z) / GRID.step, q = Math.ceil(radius / GRID.step);
    for (let j = Math.round(cj) - q; j <= cj + q; j++) for (let i = Math.round(ci) - q; i <= ci + q; i++) {
      if (i < 0 || j < 0 || i >= GRID.nx || j >= GRID.nz) continue;
      const f = Math.max(0, 1 - Math.hypot(i - ci, j - cj) * GRID.step / radius), k = (j * GRID.nx + i) * 4 + ch;
      map[k] *= 1 - amount * f;
    }
  };
  const away = { x: 0.883, z: 0.469 };
  for (const t of p.spruce) {
    dab(t.x, t.z, 5, 3, 0.45);
    for (let q = 1; q <= 4; q++) dab(t.x + away.x * q * t.s * 0.36, t.z + away.z * q * t.s * 0.36, 4.4 - q * 0.45, 2, 0.75 - q * 0.1);
  }
  for (const t of p.birch) dab(t.x, t.z, 3.5, 3, 0.18);
  for (const t of p.boulders) { dab(t.x, t.z, t.s * 2 + 2, 3, 0.4); dab(t.x + away.x * t.s * 1.8, t.z + away.z * t.s * 1.8, t.s * 2 + 2, 2, 0.8); }
}
