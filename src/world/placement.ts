import { rngFor } from '../core/rng';
import { makeNoise2 } from '../core/noise';
import { GRID, type Heightfield } from '../terrain/heightfield';
import type { Mountain } from '../terrain/mountain';
import type { ObstacleField } from './obstacles';

/** One placed prop. `s` is height for trees and radius for boulders, which also carry the slope normal they rest on. */
export interface Placed { x: number; y: number; z: number; s: number; yaw: number; tilt: number; vary: number; nx?: number; nz?: number }
export interface Placement { spruce: Placed[]; birch: Placed[]; boulders: Placed[] }

const slopeCos = (hf: Heightfield, x: number, z: number) => {
  const gx = (hf.height(x + 2, z) - hf.height(x - 2, z)) / 4, gz = (hf.height(x, z + 2) - hf.height(x, z - 2)) / 4;
  return 1 / Math.sqrt(1 + gx * gx + gz * gz);
};

/** Keeps the 16 m line and every lip's run-up and landing free. */
function blocked(m: Mountain, x: number, d: number): boolean {
  if (Math.abs(x - m.lineX(d)) < 16) return true;
  return m.lips.some(L => d > L.d - 30 && d < L.d + 60 && Math.abs(x - L.x) < L.w + 9);
}

export function placeProps(m: Mountain, hf: Heightfield, field: ObstacleField): Placement {
  const out: Placement = { spruce: [], birch: [], boulders: [] };
  const r = rngFor(m.seed, 'trees'), clump = makeNoise2(rngFor(m.seed, 'clumps'));
  const cos40 = Math.cos(40 * Math.PI / 180);
  const groves: { x: number; d: number; r: number }[] = [];
  let spruce = 900, birch = 300;
  for (let tries = 0; tries < 9000 && spruce + birch > 0; tries++) {
    const d = 880 + r() * 600, w = m.halfWidth(d), side = r() < 0.5 ? -1 : 1;
    const u = w * 0.38 + Math.pow(r(), 1.35) * 240, x = m.lineX(d) + side * u;
    const count = 5 + ((r() * 10) | 0), radius = 2.6 + Math.sqrt(count) * 1.75;
    const thin = d < 980 ? (d - 880) / 100 : 1;                  // tree line thins with altitude
    if (r() > thin || clump(x / 95, d / 95) < -0.12 || slopeCos(hf, x, -d) < cos40) continue;
    if (groves.some(g => (g.x - x) ** 2 + (g.d - d) ** 2 < (g.r + radius + 9) ** 2)) continue;
    groves.push({ x, d, r: radius });
    const edge = u < w * 0.62;                                   // birch at the edges, spruce behind
    for (let i = 0; i < count; i++) {
      const a = r() * 6.283, q = Math.sqrt(r()) * radius, tx = x + Math.cos(a) * q, td = d + Math.sin(a) * q;
      const isBirch = r() < (edge ? 0.5 : 0.14) ? birch > 0 : spruce <= 0, size = r(), yaw = r() * 6.283, tilt = r(), vary = r();
      if ((isBirch ? birch : spruce) <= 0 || td > 1480 || Math.abs(tx) > 560) continue;
      if (Math.abs(tx - m.lineX(td)) < w * 0.36 || blocked(m, tx, td) || slopeCos(hf, tx, -td) < cos40 - 0.03) continue;
      if (!field.isClear(tx, -td, 1.7)) continue;
      const s = isBirch ? 3 + size * 3 : (5 + size * 6) * (1 - 0.25 * q / radius), y = hf.height(tx, -td);
      (isBirch ? out.birch : out.spruce).push({ x: tx, y: y - 0.25, z: -td, s, yaw, tilt, vary });
      field.add({ x: tx, z: -td, r: isBirch ? 0.18 : 0.35, kind: isBirch ? 'birch' : 'spruce' });
      if (isBirch) birch--; else spruce--;
    }
  }
  const b = rngFor(m.seed, 'boulders');
  for (let tries = 0; tries < 4000 && out.boulders.length < 150; tries++) {
    const d = 220 + b() * 1080, w = m.halfWidth(d), side = b() < 0.5 ? -1 : 1, u = 24 + Math.pow(b(), 1.2) * (w * 1.1 - 24);
    const x = m.lineX(d) + side * u, s = 0.7 + Math.pow(b(), 1.8) * 1.7, yaw = b() * 6.283, tilt = b(), vary = b();
    if (u < 24 || blocked(m, x, d) || slopeCos(hf, x, -d) < 0.68 || !field.isClear(x, -d, s + 4)) continue;
    const gx = (hf.height(x + 2, -d) - hf.height(x - 2, -d)) / 4, gz = (hf.height(x, -d + 2) - hf.height(x, -d - 2)) / 4, l = 1 / Math.sqrt(1 + gx * gx + gz * gz);
    out.boulders.push({ x, y: hf.height(x, -d) + s * 0.05, z: -d, s, yaw, tilt, vary, nx: -gx * l, nz: -gz * l });
    field.add({ x, z: -d, r: s * 0.92, kind: 'boulder' });
  }
  flank(m, hf, field, out);
  return out;
}

/**
 * The tree couloir: from the tree line down, groves close in on both sides of the line, bare birches on the inside and
 * spruce behind them, with gaps to slip through. Drawn from its own stream, after everything else has found its place.
 */
function flank(m: Mountain, hf: Heightfield, field: ObstacleField, out: Placement): void {
  const r = rngFor(m.seed, 'couloir'), cos = Math.cos(41 * Math.PI / 180);
  for (const side of [-1, 1]) for (let d = 1010 + r() * 14; d < 1390; d += 17 + r() * 15) {
    const thick = d > 1080 && d < 1215 ? 1 : 0.62, count = Math.round((9 + r() * 6) * thick), near = 21 + r() * 5;
    for (let i = 0; i < count; i++) {
      const isBirch = i < 2 + r() * 2.2, td = d + (r() - 0.5) * 19, off = near + (isBirch ? r() * 6 : 5 + Math.pow(r(), 0.8) * 24), x = m.lineX(td) + side * off;
      const size = r(), yaw = r() * 6.283, tilt = r(), vary = r();
      if (blocked(m, x, td) || Math.abs(x) > 560 || slopeCos(hf, x, -td) < cos || !field.isClear(x, -td, isBirch ? 1.3 : 1.9)) continue;
      const s = isBirch ? 4.6 + size * 2.8 : 5.5 + size * 6.5;
      (isBirch ? out.birch : out.spruce).push({ x, y: hf.height(x, -td) - 0.25, z: -td, s, yaw, tilt, vary });
      field.add({ x, z: -td, r: isBirch ? 0.18 : 0.35, kind: isBirch ? 'birch' : 'spruce' });
    }
  }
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
  const away = { x: 0.883, z: 0.469 };                           // horizontal direction away from the moon
  for (const t of p.spruce) {
    dab(t.x, t.z, 5, 3, 0.45);
    for (let q = 1; q <= 4; q++) dab(t.x + away.x * q * t.s * 0.36, t.z + away.z * q * t.s * 0.36, 4.4 - q * 0.45, 2, 0.75 - q * 0.1);
  }
  for (const t of p.birch) dab(t.x, t.z, 3.5, 3, 0.18);
  for (const t of p.boulders) { dab(t.x, t.z, t.s * 2 + 2, 3, 0.4); dab(t.x + away.x * t.s * 1.8, t.z + away.z * t.s * 1.8, t.s * 2 + 2, 2, 0.8); }
}
