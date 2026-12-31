import { clamp, smoothstep } from '../core/math.ts';
import { makeNoise, stream } from '../core/Rng.ts';
import { GRID_S, GRID_X, S_MAX, S_MIN, X_MIN } from './CourseSpec.ts';
import type { Heightfield } from './Heightfield.ts';

export type HeightFn = (x: number, s: number) => number;

/**
 * Height everywhere: the playable grid inside its domain, then non-playable shoulders that carry
 * the same edge heights outward. Visual only; physics never leaves the grid.
 */
export function makeVistaHeight(seed: string, hf: Heightfield): HeightFn {
  const n = makeNoise(stream(seed, 'vista'));
  const xMax = X_MIN + GRID_X - 1;
  return (x, s) => {
    const ix = Math.round(x - X_MIN);
    const is = Math.round(s - S_MIN);
    if (ix >= 0 && ix < GRID_X && is >= 0 && is < GRID_S) return hf.heights[is * GRID_X + ix];
    const cx = clamp(x, X_MIN, xMax);
    const cs = clamp(s, S_MIN, S_MAX);
    const u = Math.abs(x - cx);
    const back = S_MIN - Math.min(s, S_MIN);
    const front = Math.max(s, S_MAX) - S_MAX;
    let h = hf.rawAt(Math.round(cx - X_MIN), Math.round(cs - S_MIN));
    const jag = 1 - Math.abs(n(x / 210 + 9, s / 240));
    const land = 1 - smoothstep(2350, 2760, s);
    if (u > 0) h += land * (1 - Math.exp(-u / 230)) * (60 + 230 * jag * jag) - Math.max(0, u - 650) * 0.42 - u * 0.03;
    if (back > 0) h += (1 - Math.exp(-back / 120)) * 90 * jag - back * 0.55;
    if (front > 0) h -= front * 0.3;
    return Math.max(h, -30);
  };
}
