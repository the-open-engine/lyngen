import { clamp, fbm, lerp, noise2, sat, smooth } from '../core/math.ts';
import { centerX, powderAt, terrainHeight } from './layout.ts';

export interface Surface {
  h: number;
  nx: number; ny: number; nz: number;
  powder: number;
  rock: number;
}
export const makeSurface = (): Surface => ({ h: 0, nx: 0, ny: 1, nz: 0, powder: 0.5, rock: 0 });

/** Direction towards the moon, the shadow-casting key light. Shared by CPU bakes and rendering. */
export const MOON_DIR: [number, number, number] = (() => {
  const v = [-0.56, 0.4, -0.76];
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
})();

export interface FieldSpec { x0: number; d0: number; cell: number; nx: number; nd: number; detail: number }

/**
 * A regular height grid. Queries use a uniform cubic B-spline, so the surface under the skis is C2
 * smooth: no triangle edges to catch on and continuous curvature for clean take-offs.
 */
export class HeightField {
  readonly spec: FieldSpec;
  /** Raw spline control heights. */
  readonly c: Float32Array;
  /** Spline surface evaluated at the grid nodes. */
  readonly h: Float32Array;
  /** nx, nz, moon visibility, sky occlusion */
  readonly shade: Float32Array;
  /** rock, powder, warm light, forest tint */
  readonly mat: Uint8Array;
  readonly wx = new Float64Array(4);
  readonly wd = new Float64Array(4);

  constructor(spec: FieldSpec) {
    this.spec = spec;
    const n = spec.nx * spec.nd;
    this.c = new Float32Array(n);
    this.h = new Float32Array(n);
    this.shade = new Float32Array(n * 4);
    this.mat = new Uint8Array(n * 4);
  }

  /** Generates in slices so the loading screen can breathe. Yields progress 0..1. */
  *generate(): Generator<number> {
    const { x0, d0, cell, nx, nd } = this.spec;
    const { c, h } = this;
    for (let j = 0; j < nd; j++) {
      const d = d0 + j * cell;
      for (let i = 0; i < nx; i++) c[j * nx + i] = terrainHeight(x0 + i * cell, d);
      if (j % 48 === 47) yield (0.62 * j) / nd;
    }
    for (let j = 0; j < nd; j++) {
      const a = Math.max(0, j - 1) * nx;
      const b = j * nx;
      const e = Math.min(nd - 1, j + 1) * nx;
      for (let i = 0; i < nx; i++) {
        const l = Math.max(0, i - 1);
        const r = Math.min(nx - 1, i + 1);
        h[b + i] =
          (16 * c[b + i] + 4 * (c[b + l] + c[b + r] + c[a + i] + c[e + i]) + c[a + l] + c[a + r] + c[e + l] + c[e + r]) / 36;
      }
    }
    yield 0.66;
    yield* this.bakeShading();
  }

  private *bakeShading(): Generator<number> {
    const { x0, d0, cell, nx, nd, detail } = this.spec;
    const { h, shade, mat } = this;
    const inv = 1 / (2 * cell);
    const [mx, my, mz] = MOON_DIR;
    const flat = Math.hypot(mx, mz);
    const sx = mx / flat;
    const sd = -mz / flat;
    const rise = my / flat;
    // March in growing steps towards the moon; the closest pass gives a soft penumbra.
    const steps: number[] = [];
    for (let s = cell * 2; s < 2600; s *= 1.2) steps.push(s);
    const occ: [number, number][] = [];
    for (let k = 0; k < 8; k++) occ.push([Math.cos((k * Math.PI) / 4), Math.sin((k * Math.PI) / 4)]);
    // Bake shadows at a coarser stride; the filter hides it and it keeps loading short.
    const st = cell <= 2 ? 3 : 1;
    const cw = Math.ceil(nx / st) + 1;
    const ch = Math.ceil(nd / st) + 1;
    const vis = new Float32Array(cw * ch);
    const ao = new Float32Array(cw * ch);
    for (let j = 0; j < ch; j++) {
      const gj = Math.min(nd - 1, j * st);
      for (let i = 0; i < cw; i++) {
        const gi = Math.min(nx - 1, i * st);
        const y0 = h[gj * nx + gi] + 0.4;
        let v = 1;
        for (const s of steps) {
          const px = gi + (sx * s) / cell;
          const pd = gj + (sd * s) / cell;
          if (px < 0 || pd < 0 || px > nx - 1 || pd > nd - 1) break;
          const clear = y0 + rise * s - h[Math.round(pd) * nx + Math.round(px)];
          v = Math.min(v, 0.5 + clear / (0.085 * s + 1.2));
          if (v <= 0) break;
        }
        let o = 0;
        for (const [ox, od] of occ) {
          let best = 0;
          for (const r of [14, 38, 90]) {
            const px = clamp(Math.round(gi + (ox * r) / cell), 0, nx - 1);
            const pd = clamp(Math.round(gj + (od * r) / cell), 0, nd - 1);
            best = Math.max(best, (h[pd * nx + px] - y0) / r);
          }
          o += Math.min(1, best);
        }
        vis[j * cw + i] = sat(v);
        ao[j * cw + i] = 1 - 0.62 * sat(o / 8);
      }
      if (j % 40 === 39) yield 0.66 + (0.22 * j) / ch;
    }
    for (let j = 0; j < nd; j++) {
      const d = d0 + j * cell;
      const jm = Math.max(0, j - 1) * nx;
      const jp = Math.min(nd - 1, j + 1) * nx;
      const fj = j / st;
      const j0 = Math.floor(fj);
      const tj = fj - j0;
      for (let i = 0; i < nx; i++) {
        const x = x0 + i * cell;
        const k = j * nx + i;
        const gx = (h[j * nx + Math.min(nx - 1, i + 1)] - h[j * nx + Math.max(0, i - 1)]) * inv;
        const gd = (h[jp + i] - h[jm + i]) * inv;
        const l = 1 / Math.sqrt(1 + gx * gx + gd * gd);
        const fi = i / st;
        const i0 = Math.floor(fi);
        const ti = fi - i0;
        const a = j0 * cw + i0;
        const b = a + cw;
        shade[k * 4] = -gx * l;
        shade[k * 4 + 1] = gd * l; // z = -d, so the gradient flips sign twice
        shade[k * 4 + 2] = lerp(lerp(vis[a], vis[a + 1], ti), lerp(vis[b], vis[b + 1], ti), tj);
        shade[k * 4 + 3] = lerp(lerp(ao[a], ao[a + 1], ti), lerp(ao[b], ao[b + 1], ti), tj);
        const slope = Math.hypot(gx, gd);
        const y = h[k];
        const n = fbm(x / 21, d / 21, detail);
        const strata = noise2(x / 160 + y / 60, y / 17);
        // Open pistes stay snow: the short steep face under a lip must never turn to stone.
        const au = Math.abs(x - centerX(d));
        const rib = Math.max(1 - Math.abs(au - 63) / 34, 0) * smooth(1200, 1290, d) * (1 - smooth(1540, 1640, d));
        const open = (1 - smooth(130, 200, au)) * (1 - smooth(0, 0.35, rib)) * smooth(-10, 30, d);
        const rock = smooth(0.86, 1.18, slope + n * 0.62 * (1 - open) + strata * 0.16 - open * 0.9);
        mat[k * 4] = rock * 255;
        mat[k * 4 + 1] = powderAt(x, d) * (1 - rock) * 255;
        mat[k * 4 + 2] = 0;
        // Distant forest tint on low slopes of the far shore and the neighbouring fjord sides.
        const f = (1 - smooth(200, 430, y + 90 * n)) * smooth(4, 26, y) * (1 - smooth(0.7, 0.95, slope));
        mat[k * 4 + 3] = f * sat(0.55 + n * 1.5) * 255 * smooth(420, 640, Math.abs(x) + Math.max(0, d - 2700));
      }
      if (j % 64 === 63) yield 0.88 + (0.12 * j) / nd;
    }
    yield 1;
  }

  private weights(t: number, w: Float64Array) {
    const a = 1 - t;
    const t2 = t * t;
    w[0] = (a * a * a) / 6;
    w[1] = (3 * t2 * t - 6 * t2 + 4) / 6;
    w[2] = (-3 * t2 * t + 3 * t2 + 3 * t + 1) / 6;
    w[3] = (t2 * t) / 6;
  }

  heightAt(x: number, z: number): number {
    const { x0, d0, cell, nx, nd } = this.spec;
    const gx = clamp((x - x0) / cell, 1, nx - 3);
    const gd = clamp((-z - d0) / cell, 1, nd - 3);
    const i = Math.floor(gx);
    const j = Math.floor(gd);
    const { wx, wd, c } = this;
    this.weights(gx - i, wx);
    this.weights(gd - j, wd);
    let s = 0;
    for (let b = 0; b < 4; b++) {
      const o = (j - 1 + b) * nx + i - 1;
      s += wd[b] * (wx[0] * c[o] + wx[1] * c[o + 1] + wx[2] * c[o + 2] + wx[3] * c[o + 3]);
    }
    return s;
  }

  sample(x: number, z: number, out: Surface): Surface {
    const { x0, d0, cell, nx, nd } = this.spec;
    const gx = clamp((x - x0) / cell, 1, nx - 3);
    const gd = clamp((-z - d0) / cell, 1, nd - 3);
    const i = Math.floor(gx);
    const j = Math.floor(gd);
    const tx = gx - i;
    const td = gd - j;
    const { wx, wd, c, mat } = this;
    this.weights(tx, wx);
    this.weights(td, wd);
    const ax = 1 - tx;
    const ad = 1 - td;
    const x0w = -0.5 * ax * ax, x1w = 1.5 * tx * tx - 2 * tx, x2w = -1.5 * tx * tx + tx + 0.5, x3w = 0.5 * tx * tx;
    const dw = [-0.5 * ad * ad, 1.5 * td * td - 2 * td, -1.5 * td * td + td + 0.5, 0.5 * td * td];
    let h = 0;
    let hx = 0;
    let hd = 0;
    for (let b = 0; b < 4; b++) {
      const o = (j - 1 + b) * nx + i - 1;
      const row = wx[0] * c[o] + wx[1] * c[o + 1] + wx[2] * c[o + 2] + wx[3] * c[o + 3];
      h += wd[b] * row;
      hd += dw[b] * row;
      hx += wd[b] * (x0w * c[o] + x1w * c[o + 1] + x2w * c[o + 2] + x3w * c[o + 3]);
    }
    hx /= cell;
    hd /= cell;
    const l = 1 / Math.sqrt(1 + hx * hx + hd * hd);
    out.h = h;
    out.nx = -hx * l;
    out.ny = l;
    out.nz = hd * l;
    const k = (Math.round(gd) * nx + Math.round(gx)) * 4;
    out.rock = mat[k] / 255;
    out.powder = mat[k + 1] / 255;
    return out;
  }

  /** Moon visibility at a point, used to tint instanced props to match baked terrain shadow. */
  moonAt(x: number, z: number): number {
    const { x0, d0, cell, nx, nd } = this.spec;
    const i = clamp(Math.round((x - x0) / cell), 0, nx - 1);
    const j = clamp(Math.round((-z - d0) / cell), 0, nd - 1);
    return this.shade[(j * nx + i) * 4 + 2];
  }

  /** Darkens the snow around trees so a distant forest reads as a mass, not as dots. */
  tintForest(trees: { x: number; z: number; s: number; kind: string }[]) {
    const { x0, d0, cell, nx, nd } = this.spec;
    for (const t of trees) {
      const ci = Math.round((t.x - x0) / cell), cj = Math.round((-t.z - d0) / cell);
      const w = (t.kind === 'spruce' ? 74 : 34) * t.s;
      for (let j = Math.max(0, cj - 3); j <= Math.min(nd - 1, cj + 3); j++) for (let i = Math.max(0, ci - 3); i <= Math.min(nx - 1, ci + 3); i++) {
        const k = (j * nx + i) * 4 + 3;
        this.mat[k] = Math.min(255, this.mat[k] + w * sat(1 - Math.hypot(i - ci, j - cj) / 3.6));
      }
    }
  }

  /** Adds warm lamp light to the ground around a point (cabin windows, lanterns). */
  addWarmLight(x: number, z: number, radius: number, power: number) {
    const { x0, d0, cell, nx, nd } = this.spec;
    const r = Math.ceil(radius / cell);
    const ci = Math.round((x - x0) / cell);
    const cj = Math.round((-z - d0) / cell);
    for (let j = Math.max(0, cj - r); j <= Math.min(nd - 1, cj + r); j++) {
      for (let i = Math.max(0, ci - r); i <= Math.min(nx - 1, ci + r); i++) {
        const q = Math.hypot(i - ci, j - cj) * cell;
        const f = power / (1 + (q * q) / 14) * sat(1 - q / radius);
        const k = (j * nx + i) * 4 + 2;
        this.mat[k] = Math.min(255, this.mat[k] + f * 255);
      }
    }
  }
}

/** Playable mountain: 1280 x 3072 m at 2 m. */
export const NEAR_SPEC: FieldSpec = { x0: -640, d0: -160, cell: 2, nx: 641, nd: 1537, detail: 3 };
/** Neighbouring peaks on our own side of the fjord. */
export const FLANK_SPEC: FieldSpec = { x0: -9000, d0: -4500, cell: 25, nx: 721, nd: 313, detail: 3 };
/** The range across the water. */
export const RANGE_SPEC: FieldSpec = { x0: -13000, d0: 5400, cell: 22, nx: 1183, nd: 320, detail: 3 };
