import { clamp } from '../core/math';
import type { SimWorld } from './types';

const LIMIT = Math.cos(42 * Math.PI / 180);

/** Up component of the surface normal at a point: 1 is flat. */
export function flatness(w: SimWorld, x: number, z: number): number {
  const e = 1.2, gx = (w.hf.height(x + e, z) - w.hf.height(x - e, z)) / (2 * e), gz = (w.hf.height(x, z + e) - w.hf.height(x, z - e)) / (2 * e);
  return 1 / Math.sqrt(1 + gx * gx + gz * gz);
}

/** First safe, open patch of snow a little further down, drifting toward the main line. */
export function findRecovery(w: SimWorld, x: number, z: number): { x: number; z: number } {
  const d0 = clamp(-z, 0, 1545);
  let best = { x: w.mountain.lineX(d0 + 20), z: -(d0 + 20) }, bestFlat = -1;
  for (let step = 6; step <= 60; step += 3) {
    const d = Math.min(d0 + step, 1552), line = w.mountain.lineX(d);
    for (let k = 0; k <= 5; k++) {
      const px = x + (line - x) * Math.min(1, k * 0.2 + step / 90);
      const f = flatness(w, px, -d);
      if (!w.obstacles.isClear(px, -d, 5)) continue;
      if (f > LIMIT) return { x: px, z: -d };
      if (f > bestFlat) { bestFlat = f; best = { x: px, z: -d }; }
    }
  }
  return best;
}
