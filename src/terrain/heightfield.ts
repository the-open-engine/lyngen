import { clamp } from '../core/math';
import { fillHollows } from './drainage';
import type { Mountain } from './mountain';

export const GRID = { x0: -600, z0: 300, step: 2.5, nx: 481, nz: 801 } as const;           // x -600..600, z 300..-1700
export class Heightfield {
  readonly data = new Float32Array(GRID.nx * GRID.nz);
  constructor(m: Mountain) {
    for (let k = 0, j = 0; j < GRID.nz; j++) for (let i = 0; i < GRID.nx; i++)
      this.data[k++] = m.height(GRID.x0 + i * GRID.step, GRID.z0 - j * GRID.step);
    fillHollows(this.data, GRID);
  }
  /** Samples the exact rendered LOD0 triangle (diagonal b-c), so skis never float or sink. */
  height(x: number, z: number): number {
    const fx = clamp((x - GRID.x0) / GRID.step, 0, GRID.nx - 1.001), fz = clamp((GRID.z0 - z) / GRID.step, 0, GRID.nz - 1.001);
    const i = fx | 0, j = fz | 0, u = fx - i, v = fz - j, k = j * GRID.nx + i, g = this.data;
    const a = g[k], b = g[k + 1], c = g[k + GRID.nx], d = g[k + GRID.nx + 1];
    return u + v <= 1 ? a + (b - a) * u + (c - a) * v : d + (c - d) * (1 - u) + (b - d) * (1 - v);
  }
}
