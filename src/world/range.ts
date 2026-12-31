import { Noise2, Rng, clamp, lerp, smoothstep } from '../core/rng.ts';
import { sweepShade } from './shade.ts';

export const RANGE = { cell: 26, x0: -9360, s0: -4700, nx: 721, ns: 601 } as const;

/** Lyngen beyond the skiable field: our own massif, the fjord, and the great wall across the water. */
export class RangeShape {
  /** Side on which the fjord runs out to open sea and the last light. */
  readonly openSide: number;
  private readonly noise: Noise2;
  private readonly phase: number;

  constructor(rng: Rng) {
    this.noise = new Noise2(rng);
    this.openSide = rng.sign();
    this.phase = rng.range(0, 6.283);
  }

  coast(x: number): number {
    const far = smoothstep(420, 1500, Math.abs(x));
    return 1927 + this.noise.at(x / 130, 3.7) * 14 * smoothstep(150, 400, Math.abs(x)) + this.noise.at(x / 1500, 8.2) * 620 * far;
  }

  farCoast(x: number): number {
    return 4850 + this.noise.at(x / 1900, 1.3) * 620 + this.noise.at(x / 520, 5.5) * 150;
  }

  height(x: number, s: number): number {
    const n = this.noise;
    const near = this.coast(x) - s;
    const far = s - this.farCoast(x);
    if (near < 0 && far < 0) return -26 * smoothstep(0, 60, Math.min(-near, -far));
    const wx = x + n.at(x / 900, s / 900) * 240;
    const ws = s + n.at(x / 900 + 40, s / 900) * 240;
    if (near >= 0) {
      const rise = 1 - Math.exp(-near / 900);
      const relief = n.alpine(wx / 2300 + 3.1, ws / 2300, 7);
      return near * 0.05 * Math.exp(-near / 400) + rise * (150 + 1700 * relief ** 1.45);
    }
    // The wall: a line of named-peak sized summits, seeded by a slow swell along the crest.
    const mouth = smoothstep(2400, 7000, x * this.openSide);
    const swell = 0.5 + 0.5 * Math.sin(x / 760 + this.phase + 1.4 * Math.sin(x / 1730 + this.phase * 2));
    const crest = Math.exp(-(((far - 1900 - 500 * n.at(x / 1500, 21.7)) / 1250) ** 2));
    const rise = 1 - Math.exp(-far / 620);
    const relief = n.alpine(wx / 1900, ws / 1900, 8);
    const body = 0.12 + 1.02 * relief ** 1.55;
    const h = far * 0.05 * Math.exp(-far / 380) + rise * body * (560 + crest * (1050 + 700 * swell));
    return h * lerp(1, 0.16, mouth);
  }

  /** Baked once per mountain and only when something draws it, so headless physics never pays for it. */
  bake(): RangeMap {
    return new RangeMap(this);
  }
}

/** Regular grid of the ranges with normals and moon shadow, read by the backdrop, its shader and the fjord mirror. */
export class RangeMap {
  readonly h = new Float32Array(RANGE.nx * RANGE.ns);
  /** RGBA8: normal x, normal z, moonlight, sky exposure. */
  readonly surface = new Uint8Array(RANGE.nx * RANGE.ns * 4);
  readonly shape: RangeShape;

  constructor(shape: RangeShape) {
    this.shape = shape;
    const { cell, x0, s0, nx, ns } = RANGE;
    const h = this.h;
    // Outlying country is only ever seen small, so every other post there is read off its neighbours.
    const remote = (i: number, j: number): boolean => {
      const x = Math.abs(x0 + i * cell);
      const s = s0 + j * cell;
      return x > 5200 || s < -1500 || s > 7700;
    };
    for (let j = 0; j < ns; j++) {
      for (let i = 0; i < nx; i++) if ((!(i & 1) && !(j & 1)) || !remote(i, j)) h[j * nx + i] = shape.height(x0 + i * cell, s0 + j * cell);
    }
    for (let j = 0; j < ns; j++) {
      for (let i = 0; i < nx; i++) {
        if ((!(i & 1) && !(j & 1)) || !remote(i, j)) continue;
        const k = j * nx + i;
        const u = i & 1;
        const v = (j & 1) * nx;
        h[k] = (h[k - u - v] + h[k + u - v] + h[k - u + v] + h[k + u + v]) / 4;
      }
    }
    const light = new Uint8Array(nx * ns * 2);
    sweepShade(this.h, nx, ns, cell, 34, light);
    for (let j = 0; j < ns; j++) {
      const up = Math.max(0, j - 1) * nx;
      const dn = Math.min(ns - 1, j + 1) * nx;
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        const hx = (this.h[j * nx + Math.min(nx - 1, i + 1)] - this.h[j * nx + Math.max(0, i - 1)]) / (cell * 2);
        const hs = (this.h[dn + i] - this.h[up + i]) / (cell * 2);
        const inv = 1 / Math.sqrt(1 + hx * hx + hs * hs);
        this.surface[k * 4] = (-hx * inv * 0.5 + 0.5) * 255;
        this.surface[k * 4 + 1] = (hs * inv * 0.5 + 0.5) * 255;
        this.surface[k * 4 + 2] = light[k * 2];
        this.surface[k * 4 + 3] = light[k * 2 + 1];
      }
    }
  }

  inside(x: number, s: number): boolean {
    const { cell, x0, s0, nx, ns } = RANGE;
    return x > x0 && x < x0 + (nx - 1) * cell && s > s0 && s < s0 + (ns - 1) * cell;
  }

  height(x: number, s: number): number {
    if (!this.inside(x, s)) return this.shape.height(x, s);
    const { cell, x0, s0, nx } = RANGE;
    const fx = (x - x0) / cell;
    const fs = (s - s0) / cell;
    const i = Math.floor(fx);
    const j = Math.floor(fs);
    const k = j * nx + i;
    const u = fx - i;
    const v = fs - j;
    return lerp(lerp(this.h[k], this.h[k + 1], u), lerp(this.h[k + nx], this.h[k + nx + 1], u), v);
  }

  /** Nearest surface texel, clamped to the grid. */
  texel(x: number, s: number): number {
    const { cell, x0, s0, nx, ns } = RANGE;
    return (clamp(Math.round((s - s0) / cell), 0, ns - 1) * nx + clamp(Math.round((x - x0) / cell), 0, nx - 1)) * 4;
  }
}
