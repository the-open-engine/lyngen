import { clamp, lerp } from '../core/rng.ts';

/** Where the moon stands. World axes, unit length. Low in the sky so every ripple and ridge casts. */
export const MOON: readonly [number, number, number] = (() => {
  const v = [-0.80, 0.50, 0.30];
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l] as const;
})();

/**
 * Cast moon shadows and open-sky exposure for a height grid (x across, course distance down).
 * One pass along the light: each column inherits the shadow ceiling of the column nearer the moon.
 * Writes two bytes per sample: direct light, then sky exposure.
 */
export function sweepShade(h: Float32Array, nx: number, ns: number, cell: number, soft: number, out: Uint8Array): void {
  const rowStep = MOON[2] / -MOON[0];
  const run = cell * Math.hypot(1, rowStep);
  const drop = (run * MOON[1]) / Math.hypot(MOON[0], MOON[2]);
  let prev = new Float32Array(ns);
  let next = new Float32Array(ns);
  for (let j = 0; j < ns; j++) prev[j] = h[j * nx] - 1e3;
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < ns; j++) {
      // Light arrives from -x and from up the hill, that is from a smaller row index.
      const r = Math.max(0, j - rowStep);
      const r0 = Math.floor(r);
      const ceil = lerp(prev[r0], prev[Math.min(ns - 1, r0 + 1)], r - r0) - drop;
      const y = h[j * nx + i];
      next[j] = Math.max(y, ceil);
      out[(j * nx + i) * 2] = 255 * (1 - clamp((ceil - y) / soft, 0, 1));
    }
    const t = prev;
    prev = next;
    next = t;
  }
  // Sky exposure from two rings of neighbours at growing reach.
  const at = (i: number, j: number): number => h[clamp(j, 0, ns - 1) * nx + clamp(i, 0, nx - 1)];
  for (let j = 0; j < ns; j++) {
    for (let i = 0; i < nx; i++) {
      const y = h[j * nx + i];
      let occ = 0;
      for (const d of [3, 9]) {
        const inv = 1 / (d * cell);
        occ += Math.max(0, (at(i - d, j) - y) * inv) + Math.max(0, (at(i + d, j) - y) * inv)
          + Math.max(0, (at(i, j - d) - y) * inv * 0.6) + Math.max(0, (at(i, j + d) - y) * inv);
      }
      out[(j * nx + i) * 2 + 1] = 255 * clamp(1 - occ * 0.20, 0.25, 1);
    }
  }
}
