import type { SimInput } from '../core/types.ts';
import type { SkierState } from '../physics/SkierSim.ts';
import type { Course } from '../world/course.ts';

export interface Shot {
  /** Camera and target, offset from the skier as [right, up, forward] along the course. */
  eye: readonly [number, number, number];
  target: readonly [number, number, number];
  fov: number;
}

export interface Preset {
  /** Course distance and speed (m/s) at which the real simulation is started. */
  start(course: Course): { s: number; speed: number; lateral?: number };
  input(t: number, st: SkierState, course: Course): Partial<SimInput>;
  until(t: number, st: SkierState, course: Course): boolean;
  shot: Shot;
  flow: number;
  aurora: number;
  opening?: boolean;
  lights?: boolean;
}

const steerTo = (st: SkierState, course: Course, look: number): number => {
  const s = -st.z;
  const aim = Math.atan2(course.spine.x(s + look) - st.x, look) - st.yaw;
  return aim > 0.05 ? 1 : aim < -0.05 ? -1 : 0;
};

/** First stretch at or below `from` where the next `run` metres hold neither a lip nor a lantern beside the line. */
const openSnow = (c: Course, from: number, run: number): number => {
  for (let s = from; s < from + 160; s += 4) {
    const lip = c.lips.some(l => l.s > s - 26 && l.s < s + run + 14);
    const lamp = c.lanterns.some(l => -l.z > s - 6 && -l.z < s + run + 14);
    if (!lip && !lamp) return s;
  }
  return from;
};

/** Six deterministic frames. Each one runs the real simulation from a fixed start, so pose, plume and tracks are genuine. */
export const PRESETS: Record<string, Preset> = {
  summit_establishing: {
    start: () => ({ s: 2, speed: 0 }),
    input: () => ({}),
    until: () => true,
    shot: { eye: [2.5, 3.5, -5.6], target: [1.9, -0.9, 12], fov: 58 },
    flow: 0.8,
    aurora: 3.0,
    opening: true,
  },
  powder_carve_hero: {
    start: c => ({ s: openSnow(c, 215, 40), speed: 19 }),
    input: t => ({ steer: t < 0.95 ? 1 : -1 }),
    until: t => t > 2.05,
    shot: { eye: [2.7, -1.75, 4.6], target: [0.55, 0.72, 0], fov: 50 },
    flow: 0.75,
    aurora: 5.5,
  },
  skier_closeup: {
    start: c => ({ s: openSnow(c, 320, 16), speed: 13 }),
    input: t => ({ steer: t > 0.6 && t < 0.95 ? -1 : 0 }),
    until: t => t > 1.05,
    shot: { eye: [-1.7, -0.05, 2.35], target: [0.02, 0.78, 0], fov: 40 },
    flow: 0.7,
    aurora: 1.5,
  },
  birch_spruce_couloir: {
    start: () => ({ s: 1010, speed: 17 }),
    input: (t, st, c) => ({ steer: t < 1.6 ? steerTo(st, c, 26) : t < 2.1 ? 1 : -1 }),
    until: (t, st) => -st.z > 1062 || t > 5,
    shot: { eye: [1.5, 4.1, -6.2], target: [0.7, -2.2, 12], fov: 62 },
    flow: 0.6,
    aurora: 4.2,
    lights: true,
  },
  fjord_rorbuer_finale: {
    start: () => ({ s: 1858, speed: 9.5 }),
    input: (_t, st, c) => ({ steer: steerTo(st, c, 30) }),
    until: (t, st) => (st.finished && st.speed < 0.05) || t > 12,
    shot: { eye: [3.4, 3.5, -7.4], target: [1.6, 2.9, 12], fov: 60 },
    flow: 1,
    aurora: 2.2,
    lights: true,
  },
  lip_airtime_motion: {
    start: c => ({ s: c.lips[6].s - 34, speed: 23.5 }),
    input: (_t, st, c) => {
      const gap = c.lips[6].s + st.z;
      return { tuck: st.grounded, steer: st.grounded ? steerTo(st, c, 30) : 0, popPressed: st.grounded && gap < 2.2 && gap > 0, popHeld: gap < 2.2 };
    },
    until: (t, st) => (!st.grounded && st.airTime > 0.92) || t > 5,
    shot: { eye: [5.6, -1.9, 2.6], target: [-0.1, -0.35, -0.5], fov: 54 },
    flow: 0.85,
    aurora: 6.5,
  },
};

export const FALLBACK_PRESET = 'summit_establishing';
