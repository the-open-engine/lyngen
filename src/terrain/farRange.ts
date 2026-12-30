import { clamp, smooth } from '../core/math';
import { makeNoise2 } from '../core/noise';
import { rngFor } from '../core/rng';
import { FAR_FRAME } from '../shaders/terrain.glsl';
import { MOON } from './lighting';

const { z: CZ, r0: R0, r1: R1, pow: POW, span: SPAN } = FAR_FRAME;
/** Samples of the polar field: azimuth x radius. */
export const FAR = { w: 1537, h: 321 } as const;

/**
 * Peaks across the fjord on a polar grid about (0, -800). Two ranges stand one behind the other with a hazy valley
 * between them. Everything that needs the far range (mesh, light map, horizon, shoreline lamps) reads this one field.
 */
export class FarRange {
  readonly data = new Float32Array(FAR.w * FAR.h);

  constructor(seed: string) {
    const n = makeNoise2(rngFor(seed, 'far')), { w: W, h: H } = FAR, mouth = 0.18;
    for (let i = 0; i < W; i++) {
      const az = -SPAN + (2 * SPAN * i) / (W - 1), sx = Math.sin(az), cz = Math.cos(az);
      const shore = 3010 + 55 * n(az * 5, 5) + 380 * smooth(0.28, 0.7, n(az * 1.6, 11.3));      // headlands and bays
      const gap = 1 - 0.80 * Math.exp(-((az - mouth) ** 2) / 0.014);                            // fjord mouth: a breath of open horizon
      const open = 1 - smooth(0.85, 1.25, Math.abs(az)), foot = (150 + 130 * n(az * 4.3, 71.5)) * gap * open;   // low foothills on the shore opposite, a plane of their own
      const crest = 4150 + 420 * n(az * 1.9, 21.7), tall = 0.86 + 0.42 * n(az * 1.35, 40.1);
      for (let j = 0; j < H; j++) {
        const D = radius(j / (H - 1)), x = sx * D, z = -cz * D;
        const wx = x + 260 * n(x / 1500 + 7, z / 1500), wz = z + 260 * n(x / 1500, z / 1500 + 19);
        let a = 0, k = 1, f = 1 / 2150, p = 1;
        for (let o = 0; o < 8; o++) {                                                           // ridged multifractal: sharp aretes, smooth bowls
          let v = 1 - Math.abs(n(wx * f + o * 17, wz * f)); v = o < 2 ? v * v * (1.6 - 0.6 * v) : v * v; a += v * k * p; p = Math.min(1, v * 1.3); k *= o ? 0.44 : 0.36; f *= 2.07;
        }
        const rise = clamp((D - shore - 240 * open) / (1250 - 150 * open), 0, 1), back = smooth(5700, 7600, D);
        const front = Math.exp(-(((D - crest) / 1150) ** 2)), env = tall * (0.50 + 0.62 * front) * (1 - back) + back * (1.18 + 0.25 * n(az * 2.7, 60));
        const spur = 1 - 0.34 * smooth(5000, 5600, D) * (1 - smooth(5900, 6900, D));
        this.data[j * W + i] = -22 + Math.pow(rise, 0.72) * Math.max(-20, a * 1080 - 520) * env * spur * gap + clamp((D - shore) / 1250, 0, 1) * 95 * (1 - 0.6 * (1 - gap))
          + foot * (0.6 + 0.5 * a) * smooth(0, 460, D - shore) * (1 - 0.92 * smooth(420, 900, D - shore));
      }
    }
    this.settle(n);
  }

  /** No wall stands steeper than rock can: two sweeps clip the field to a maximum gradient, which removes slab-sided spires. */
  private settle(n: (x: number, y: number) => number): void {
    const { w: W, h: H } = FAR, g = this.data, da = (2 * SPAN) / (W - 1);
    for (let pass = 0; pass < 2; pass++) {
      const s = pass ? -1 : 1, i0 = pass ? W - 1 : 0, j0 = pass ? H - 1 : 0;
      for (let b = 0, j = j0; b < H; b++, j += s) {
        const D = radius(j / (H - 1)), limit = 1.95 - 0.6 * smooth(5200, 5900, D), run = da * D, out = b ? Math.abs(D - radius((j - s) / (H - 1))) : 0;
        for (let a = 0, i = i0; a < W; a++, i += s) {
          const k = j * W + i, steep = limit * (0.92 + 0.62 * n(i * 0.047, D / 420) + 0.3 * n(i * 0.13 + 9, D / 170)), across = steep * run, up = steep * out, diag = steep * Math.hypot(run, out);   // ribs and gullies, not cones
          let v = g[k];
          if (a) v = Math.min(v, g[k - s] + across);
          if (b) { v = Math.min(v, g[k - s * W] + up); if (a) v = Math.min(v, g[k - s * W - s] + diag); if (a < W - 1) v = Math.min(v, g[k - s * W + s] + diag); }
          g[k] = v;
        }
      }
    }
  }

  /** Bilinear height at grid coordinates. */
  private at(u: number, v: number): number {
    const i = Math.min(u | 0, FAR.w - 2), j = Math.min(v | 0, FAR.h - 2), a = u - i, b = v - j, k = j * FAR.w + i, g = this.data;
    return (g[k] * (1 - a) + g[k + 1] * a) * (1 - b) + (g[k + FAR.w] * (1 - a) + g[k + FAR.w + 1] * a) * b;
  }

  height(x: number, z: number): number {
    const dz = z - CZ, D = Math.sqrt(x * x + dz * dz), az = Math.atan2(x, -dz);
    if (D < R0 || D > R1 || Math.abs(az) > SPAN) return -22;
    return this.at(((az / SPAN) * 0.5 + 0.5) * (FAR.w - 1), Math.pow((D - R0) / (R1 - R0), 1 / POW) * (FAR.h - 1));
  }

  /** First dry ground at this azimuth. */
  shoreline(az: number): number {
    const sx = Math.sin(az), cz = Math.cos(az);
    for (let D = 2700; D < 3700; D += 6) if (this.height(sx * D, CZ - cz * D) > 1.5) return D;
    return 3700;
  }

  /** RGBA8 per sample: normal.x, normal.z, moon visibility, occlusion. */
  light(): Uint8Array {
    const { w: W, h: H } = FAR, g = this.data, out = new Uint8Array(W * H * 4), dAz = (2 * SPAN) / (W - 1), vis = this.moon();
    for (let j = 0; j < H; j++) {
      const j0 = Math.max(0, j - 1), j1 = Math.min(H - 1, j + 1), D = radius(j / (H - 1)), dR = radius(j1 / (H - 1)) - radius(j0 / (H - 1));
      for (let i = 0; i < W; i++) {
        const i0 = Math.max(0, i - 1), i1 = Math.min(W - 1, i + 1), k = j * W + i, az = -SPAN + dAz * i, s = Math.sin(az), c = Math.cos(az);
        const ga = (g[j * W + i1] - g[j * W + i0]) / ((i1 - i0) * dAz * D), gr = (g[j1 * W + i] - g[j0 * W + i]) / dR;
        const dry = smooth(-4, 26, g[k]), nx = -(gr * s + ga * c) * dry, nz = -(-gr * c + ga * s) * dry, l = Math.sqrt(nx * nx + 1 + nz * nz);     // radial (s,-c), tangent (c,s)
        const q = 10, jl = Math.max(0, j - 4), jh = Math.min(H - 1, j + 4);
        const occ = ((g[j * W + Math.max(0, i - q)] + g[j * W + Math.min(W - 1, i + q)] + g[jl * W + i] + g[jh * W + i]) / 4 - g[k]) / 95;
        out[k * 4] = (nx / l * 0.5 + 0.5) * 255; out[k * 4 + 1] = (nz / l * 0.5 + 0.5) * 255;
        const u = Math.min(HW - 1, i >> 1), v = Math.min(HH - 1, j >> 1);
        out[k * 4 + 2] = vis[v * HW + u] * 255; out[k * 4 + 3] = clamp(1 - occ * dry, 0, 1) * 255;
      }
    }
    return out;
  }

  /** Soft moon shadows at half resolution. */
  private moon(): Float32Array {
    const vis = new Float32Array(HW * HH), len = Math.hypot(MOON[0], MOON[1], MOON[2]), mx = MOON[0] / len, my = MOON[1] / len, mz = MOON[2] / len;
    for (let j = 0; j < HH; j++) {
      const D = radius((j * 2) / (FAR.h - 1));
      for (let i = 0; i < HW; i++) {
        const y = this.data[j * 2 * FAR.w + i * 2];
        if (y < 0) { vis[j * HW + i] = 1; continue; }                                          // open water: shadow must not bleed onto the beach
        const az = -SPAN + (2 * SPAN * i * 2) / (FAR.w - 1), x = Math.sin(az) * D, z = CZ - Math.cos(az) * D;
        let v = 1;
        for (let q = 0, s = 45; q < 12 && v > 0; q++, s *= 1.42) v = Math.min(v, 1 - clamp((this.height(x + mx * s, z + mz * s) - y - 10 - my * s) / (s * 0.09), 0, 1));
        vis[j * HW + i] = v;
      }
    }
    return vis;
  }
}

const HW = (FAR.w + 1) >> 1, HH = (FAR.h + 1) >> 1;
export const radius = (v: number) => R0 + (R1 - R0) * Math.pow(v, POW);
