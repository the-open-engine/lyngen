import { clamp, smoothstep } from '../core/math.ts';
import { makeNoise, stream } from '../core/Rng.ts';
import { GRID_S, GRID_X, S_MAX, S_MIN, X_MIN } from './CourseSpec.ts';
import type { Heightfield } from './Heightfield.ts';

/** Regular height grid: column = x, row = course distance s. Visual only. */
export interface HeightGrid {
  w: number;
  h: number;
  x0: number;
  s0: number;
  /** Cell size along x and s. */
  dx: number;
  ds: number;
  H: Float32Array;
}

type Noise = (x: number, y: number) => number;

/** Ridged fractal whose fine octaves fade on steep ground: sharp arêtes above smooth snow aprons. */
function alpine(n: Noise, x: number, y: number, octaves: number, round = 0, gain = 0.48): number {
  let sum = 0;
  let amp = 0.5;
  let gate = 1;
  let f = 1;
  for (let i = 0; i < octaves; i++) {
    const c = 0.8;
    const s = 0.6;
    const rx = (x * c - y * s) * f + i * 17.3;
    const ry = (x * s + y * c) * f + i * 9.1;
    let v = 1 - Math.abs(n(rx, ry));
    v = v * v * (1 - round) + v * round * 0.78;
    v *= gate;
    gate = clamp(v * 1.7, 0, 1);
    sum += v * amp;
    amp *= gain;
    f *= 2.07;
  }
  return sum;
}

export const VISTA_CELL = 6;
const VW = 860;
const VH = 860;

/** The playable grid with extra crag relief on the walls beyond any ridden ground. */
export function visualHeights(seed: string, hf: Heightfield): Float32Array {
  const n = makeNoise(stream(seed, 'crag'));
  const H = hf.heights.slice();
  for (let r = 0, i = 0; r < GRID_S; r++) {
    const s = r + S_MIN;
    const land = 1 - smoothstep(2440, 2580, s);
    for (let c = 0; c < GRID_X; c++, i++) {
      const ax = Math.abs(c + X_MIN);
      if (ax < 214 || land <= 0) continue;
      const k = smoothstep(214, 246, ax) * land;
      const x = c + X_MIN;
      H[i] += k * (9 * (1 - Math.abs(n(x / 34, s / 21))) + 4 * (1 - Math.abs(n(x / 13 + 5, s / 9))) - 8);
    }
  }
  return H;
}

/** Shoulders around the course: serrated crests, buttresses and gullies that carry the grid's edge heights outward. */
export function buildVista(seed: string, near: Float32Array): HeightGrid {
  const n = makeNoise(stream(seed, 'vista'));
  const g: HeightGrid = { w: VW, h: VH, x0: -(VW / 2) * VISTA_CELL, s0: -1080, dx: VISTA_CELL, ds: VISTA_CELL, H: new Float32Array(VW * VH) };
  const xMax = X_MIN + GRID_X - 1;
  for (let j = 0, i = 0; j < VH; j++) {
    const s = g.s0 + j * VISTA_CELL;
    const cs = clamp(s, S_MIN, S_MAX);
    const row = Math.round(cs - S_MIN) * GRID_X;
    const coast = 1 - smoothstep(2300, 2740, s);
    for (let c = 0; c < VW; c++, i++) {
      const x = g.x0 + c * VISTA_CELL;
      const cx = clamp(x, X_MIN, xMax);
      let h = near[row + Math.round(cx - X_MIN)];
      const u = Math.abs(x - cx);
      const back = Math.max(0, S_MIN - s);
      const front = Math.max(0, s - S_MAX);
      if (u > 0) {
        const crest = 200 + 70 * n(s / 310, x > 0 ? 3.5 : 8.5);
        const rise = 1 - Math.exp(-u / 85);
        const a = alpine(n, x / 380 + 4, s / 300, 6);
        h += coast * rise * (10 + 330 * Math.pow(a, 1.55)) * (0.62 + 0.38 * smoothstep(0, 200, u));
        h -= Math.max(0, u - crest) * (0.5 + 0.22 * n(s / 500, x / 500));
        h -= (1 - coast) * u * 0.05;
      }
      if (back > 0) h += (1 - Math.exp(-back / 90)) * 210 * alpine(n, x / 300 + 40, s / 300, 6) - back * 0.42;
      if (front > 0) h -= front * 0.3;
      g.H[i] = Math.max(h, -60);
    }
  }
  return g;
}

const FW = 1536;
const FH = 512;

/** The Lyngen range across the fjord. Same mountains for every seed: it is a real place. */
export function buildFarRange(): HeightGrid {
  const n = makeNoise(stream('lyngen', 'far'));
  const g: HeightGrid = { w: FW, h: FH, x0: -15000, s0: 4300, dx: 30000 / (FW - 1), ds: 10200 / (FH - 1), H: new Float32Array(FW * FH) };
  for (let j = 0, i = 0; j < FH; j++) {
    const s = g.s0 + j * g.ds;
    for (let c = 0; c < FW; c++, i++) {
      const x = g.x0 + c * g.dx;
      const wx = x + 260 * n(x / 900, s / 900) + 90 * n(x / 300 + 7, s / 300);
      const ws = s + 260 * n(x / 900 + 50, s / 900 + 9) + 90 * n(x / 300 + 80, s / 300);
      const shore = 5350 + 700 * n(x / 2600 + 3, 1.7) + 260 * n(x / 800, 9.2) - 900 * smoothstep(3500, 9000, x);
      const inland = ws - shore;
      // The fjord mouth opens right of centre and holds the last twilight.
      const mouth = 1500 + (s - 5200) * 0.17;
      const open = smoothstep(560, 2100 + (s - 5200) * 0.06, Math.abs(wx - mouth));
      const massif = 0.74 + 0.42 * n(wx / 3300 + 11, ws / 2900 + 4);
      const a = alpine(n, wx / 2700 + 1.3, ws / 2300 + 2.2, 7, 0.4, 0.42);
      const front = smoothstep(-120, 1900, inland);
      const tall = 0.55 + 0.75 * smoothstep(5600, 9500, s);
      let h = 1720 * front * open * tall * (0.10 + 1.12 * Math.pow(a, 1.12)) * clamp(massif, 0.35, 1.15);
      h += 150 * smoothstep(-60, 700, inland) * open * (0.6 + 0.4 * a);
      h += (inland < 0 || open < 0.01 ? -90 : -22);
      // Low outer islands close the fjord mouth, so the sea never ends in a ruled line.
      const outer = smoothstep(11800, 13600, s) * (1 - open);
      if (outer > 0) h = Math.max(h, -90 + outer * (150 + 430 * alpine(n, wx / 2100 + 9, ws / 1700, 5, 0.6, 0.42)));
      g.H[i] = Math.max(-90, h);
    }
  }
  settle(g, 1.05, 12);
  return g;
}

/** Thermal erosion: anything steeper than the slope of repose slides, turning needles into faces and aprons. */
function settle(g: HeightGrid, slope: number, rounds: number): void {
  const { w, h, H } = g;
  const steps = [[1, g.dx * slope], [w, g.ds * slope], [w + 1, Math.hypot(g.dx, g.ds) * slope], [w - 1, Math.hypot(g.dx, g.ds) * slope]];
  for (let k = 0; k < rounds; k++) {
    for (const [o, limit] of steps) {
      for (let i = w, end = w * (h - 1) - 1; i < end; i++) {
        const d = H[i] - H[i + o];
        const over = Math.abs(d) - limit;
        if (over <= 0) continue;
        const m = Math.sign(d) * over * 0.25;
        H[i] -= m;
        H[i + o] += m;
      }
    }
  }
}
