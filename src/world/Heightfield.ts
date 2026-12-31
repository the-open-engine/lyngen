import { GRID_S, GRID_X, S_MIN, SURFACE, WATER_Y, X_MIN } from './CourseSpec.ts';

export interface GroundSample {
  h: number;
  nx: number;
  ny: number;
  nz: number;
  surface: number;
}

/** 1 m grid, row = course distance, column = x. Bicubic for physics, raw array for the GPU. */
export class Heightfield {
  readonly heights: Float32Array;
  readonly surface: Uint8Array;
  private readonly wx = new Float64Array(4);
  private readonly wz = new Float64Array(4);
  private readonly dx = new Float64Array(4);
  private readonly dz = new Float64Array(4);

  constructor(heights: Float32Array, surface: Uint8Array) {
    this.heights = heights;
    this.surface = surface;
  }

  /** Raw terrain height at integer grid coordinates, clamped. */
  rawAt(ix: number, is: number): number {
    const c = ix < 0 ? 0 : ix >= GRID_X ? GRID_X - 1 : ix;
    const r = is < 0 ? 0 : is >= GRID_S ? GRID_S - 1 : is;
    return this.heights[r * GRID_X + c];
  }

  heightAt(x: number, z: number): number {
    const gx = clampGrid(x - X_MIN, GRID_X);
    const gs = clampGrid(-z - S_MIN, GRID_S);
    const ix = Math.floor(gx);
    const is = Math.floor(gs);
    weights(gx - ix, this.wx);
    weights(gs - is, this.wz);
    let h = 0;
    for (let j = 0; j < 4; j++) {
      const row = (is - 1 + j) * GRID_X + ix - 1;
      const H = this.heights;
      h += this.wz[j] * (this.wx[0] * H[row] + this.wx[1] * H[row + 1] + this.wx[2] * H[row + 2] + this.wx[3] * H[row + 3]);
    }
    return h < WATER_Y ? WATER_Y : h;
  }

  sample(x: number, z: number, out: GroundSample): GroundSample {
    const gx = clampGrid(x - X_MIN, GRID_X);
    const gs = clampGrid(-z - S_MIN, GRID_S);
    const ix = Math.floor(gx);
    const is = Math.floor(gs);
    const fx = gx - ix;
    const fs = gs - is;
    weights(fx, this.wx);
    weights(fs, this.wz);
    slopes(fx, this.dx);
    slopes(fs, this.dz);
    const H = this.heights;
    let h = 0;
    let dhdx = 0;
    let dhds = 0;
    for (let j = 0; j < 4; j++) {
      const row = (is - 1 + j) * GRID_X + ix - 1;
      const a = H[row];
      const b = H[row + 1];
      const c = H[row + 2];
      const d = H[row + 3];
      const v = this.wx[0] * a + this.wx[1] * b + this.wx[2] * c + this.wx[3] * d;
      h += this.wz[j] * v;
      dhds += this.dz[j] * v;
      dhdx += this.wz[j] * (this.dx[0] * a + this.dx[1] * b + this.dx[2] * c + this.dx[3] * d);
    }
    if (h < WATER_Y) {
      out.h = WATER_Y;
      out.nx = 0;
      out.ny = 1;
      out.nz = 0;
      out.surface = SURFACE.water;
      return out;
    }
    // s = -z, so dh/dz = -dh/ds and the normal is (-dh/dx, 1, dh/ds).
    const inv = 1 / Math.sqrt(dhdx * dhdx + dhds * dhds + 1);
    out.h = h;
    out.nx = -dhdx * inv;
    out.ny = inv;
    out.nz = dhds * inv;
    out.surface = this.surface[Math.round(gs) * GRID_X + Math.round(gx)];
    return out;
  }
}

function clampGrid(v: number, n: number): number {
  return v < 1 ? 1 : v > n - 3.001 ? n - 3.001 : v;
}

function weights(t: number, w: Float64Array): void {
  const t2 = t * t;
  const t3 = t2 * t;
  w[0] = 0.5 * (-t3 + 2 * t2 - t);
  w[1] = 0.5 * (3 * t3 - 5 * t2 + 2);
  w[2] = 0.5 * (-3 * t3 + 4 * t2 + t);
  w[3] = 0.5 * (t3 - t2);
}

function slopes(t: number, w: Float64Array): void {
  const t2 = t * t;
  w[0] = 0.5 * (-3 * t2 + 4 * t - 1);
  w[1] = 0.5 * (9 * t2 - 10 * t);
  w[2] = 0.5 * (-9 * t2 + 8 * t + 1);
  w[3] = 0.5 * (3 * t2 - 2 * t);
}
