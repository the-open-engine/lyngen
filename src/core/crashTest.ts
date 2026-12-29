import { flatness } from '../physics/recovery';
import type { SimWorld } from '../physics/types';

const RUN_IN = 9;

/** Nearest tree or boulder with an open, even run-in directly above it. */
export function findCrashTarget(w: SimWorld, x: number, z: number): { x: number; z: number; heading: number } | null {
  let best: { x: number; z: number; heading: number } | null = null, bestD = Infinity;
  for (const o of w.obstacles.all) {
    if (o.kind === 'building') continue;
    const sx = o.x, sz = o.z + RUN_IN, d = Math.hypot(o.x - x, o.z - z);
    if (d >= bestD) continue;
    const cross = Math.abs(w.hf.height(o.x + 2, o.z + 4) - w.hf.height(o.x - 2, o.z + 4)) / 4;
    if (cross > 0.2 || flatness(w, sx, sz) < 0.74 || flatness(w, o.x, o.z + 3) < 0.7) continue;
    let open = true;
    for (let q = 1.6 + o.r; q <= RUN_IN + 1 && open; q += 0.8) open = !w.obstacles.near(o.x, o.z + q, 1, p => p !== o && Math.hypot(p.x - o.x, p.z - o.z - q) < p.r + 0.8);
    if (!open) continue;
    best = { x: sx, z: sz, heading: 0 }; bestD = d;
  }
  return best;
}
