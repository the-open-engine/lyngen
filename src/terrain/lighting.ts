import { clamp } from '../core/math';
import { GRID, type Heightfield } from './heightfield';

export const MOON = [-0.8186, 0.3746, -0.4353] as const;   // unit vector TO the moon: 62 deg left of the fall line, 22 deg up
/** RGBA8 per grid vertex: normal.x, normal.z, moon visibility (soft), ambient occlusion. */
export function bakeLighting(hf: Heightfield): Uint8Array {
  const { nx, nz, step: s, x0, z0 } = GRID, g = hf.data, out = new Uint8Array(nx * nz * 4);
  const at = (i: number, j: number) => g[clamp(j, 0, nz - 1) * nx + clamp(i, 0, nx - 1)];
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i, y = g[k], gx = at(i + 1, j) - at(i - 1, j), gz = at(i, j - 1) - at(i, j + 1), l = Math.hypot(gx, 2 * s, gz);
    let vis = 1;
    for (let q = 0, D = 5; q < 25 && vis > 0; q++, D *= 1.17) {
      const X = x0 + i * s + MOON[0] * D, Z = z0 - j * s + MOON[2] * D;
      if (X < x0 || X > x0 + (nx - 1) * s) break;
      vis = Math.min(vis, 1 - clamp((hf.height(X, Z) - y - 0.6 - MOON[1] * D) / (D * 0.1), 0, 1));
    }
    let occ = 0;
    for (const q of [4, 12]) occ += ((at(i + q, j) + at(i - q, j) + at(i, j + q) + at(i, j - q)) / 4 - y) / (q * s);
    out[k * 4] = (-gx / l * 0.5 + 0.5) * 255; out[k * 4 + 1] = (-gz / l * 0.5 + 0.5) * 255;
    out[k * 4 + 2] = vis * 255; out[k * 4 + 3] = clamp(1 - occ * 1.5, 0, 1) * 255;
  }
  return out;
}
