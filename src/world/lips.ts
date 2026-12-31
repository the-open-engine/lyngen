import type { Rng } from '../core/rng.ts';
import { clamp, smoothstep } from '../core/rng.ts';
import { clearWidth, type Spine } from './profile.ts';

export interface Lip {
  /** Course distance of the edge on the spine. */
  s: number;
  height: number;
  runIn: number;
  /** Edge skew: metres of s per metre of lateral offset. */
  skew: number;
  half: number;
}

/** [centre, height, run-in] from the bible, heights raised until measured airtime matches after spline smoothing. */
const PLAN: readonly (readonly [number, number, number])[] = [
  [95, 1.0, 10], [185, 1.15, 10], [285, 1.25, 10], [390, 1.3, 10], [500, 1.35, 10],
  [610, 2.1, 13], [705, 2.3, 13], [810, 2.3, 13],
  [1215, 1.5, 12],
  [1390, 1.2, 10], [1540, 1.2, 10],
];

const FALL = 5;

export function placeLips(rng: Rng): Lip[] {
  return PLAN.map(([s, height, runIn]) => ({
    s: s + rng.range(-1, 1) * (s === 1215 ? 5 : 12),
    height: height * rng.range(0.94, 1.04),
    runIn,
    skew: Math.tan(rng.range(-0.12, 0.12)),
    half: clearWidth(s) + (s > 900 && s < 1240 ? 3 : 7),
  }));
}

export const lipEdge = (lip: Lip, lateral: number): number => lip.s + lip.skew * lateral;

/** Extra snow height from one lip at course distance s and lateral offset d. */
export function lipHeight(lip: Lip, s: number, d: number): number {
  const ad = Math.abs(d);
  const fade = lip.half * 0.45 + 4;
  if (ad > lip.half + fade) return 0;
  const along = s - lipEdge(lip, d);
  if (along <= -lip.runIn || along >= FALL) return 0;
  const side = 1 - smoothstep(lip.half, lip.half + fade, ad);
  if (along <= 0) {
    const u = 1 + along / lip.runIn;
    return lip.height * u * u * side;
  }
  const t = clamp(along / FALL, 0, 1);
  return lip.height * (1 - t) * (1 - t) * (1 + 0.6 * t) * side;
}

/** Signed distance to the nearest lip edge ahead (negative) or behind (positive) along the course. */
export function lipOffset(lips: readonly Lip[], spine: Spine, x: number, s: number): number {
  let best = 1e9;
  for (const lip of lips) {
    const d = x - spine.x(lip.s);
    if (Math.abs(d) > lip.half + 5) continue;
    const along = s - lipEdge(lip, d);
    if (Math.abs(along) < Math.abs(best)) best = along;
  }
  return best;
}
