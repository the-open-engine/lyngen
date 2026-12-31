import { smoothstep } from '../core/math.ts';

/** Course distance s = -z. All values from DESIGN_BIBLE §2.5. */
export const COURSE_LENGTH = 2560;
export const SUMMIT_Y = 926;
export const SHORE_Y = 3;
export const WATER_Y = 0;

export const GRID_X = 513;
export const GRID_S = 2817;
export const X_MIN = -256;
export const S_MIN = -32;
export const S_MAX = S_MIN + GRID_S - 1;

export type ZoneId = 'ridge' | 'bowl' | 'shelves' | 'birch' | 'couloir' | 'shore';

export interface Zone {
  id: ZoneId;
  name: string;
  s0: number;
  s1: number;
  slope: number;
  meander: number;
  /** Half-width of the nearly flat floor, and side curvature beyond it. */
  floor: number;
  curve: number;
}

export const ZONES: readonly Zone[] = [
  { id: 'ridge', name: 'Tinden', s0: 0, s1: 220, slope: 16, meander: 18, floor: 30, curve: 0.0035 },
  { id: 'bowl', name: 'Storskåla', s0: 220, s1: 820, slope: 25, meander: 60, floor: 28, curve: 0.0024 },
  { id: 'shelves', name: 'Hyllene', s0: 820, s1: 1300, slope: 21, meander: 45, floor: 40, curve: 0.003 },
  { id: 'birch', name: 'Bjørkeskogen', s0: 1300, s1: 1720, slope: 19, meander: 45, floor: 45, curve: 0.003 },
  { id: 'couloir', name: 'Grandjuvet', s0: 1720, s1: 2180, slope: 22, meander: 40, floor: 60, curve: 0.003 },
  { id: 'shore', name: 'Fjæra', s0: 2180, s1: COURSE_LENGTH, slope: 10, meander: 18, floor: 75, curve: 0.002 },
];

export function zoneIndexAt(s: number): number {
  for (let i = ZONES.length - 1; i > 0; i--) if (s >= ZONES[i].s0) return i;
  return 0;
}

/** Blend a per-zone value with smooth ±22 m transitions. */
export function zoneBlend(s: number, pick: (z: Zone) => number, half = 22): number {
  let v = pick(ZONES[0]);
  for (let i = 1; i < ZONES.length; i++) {
    const t = smoothstep(ZONES[i].s0 - half, ZONES[i].s0 + half, s);
    if (t > 0) v += (pick(ZONES[i]) - v) * t;
  }
  return v;
}

/** Centreline altitude for every grid row, summit 926 m to shore 3 m, then below the water. */
export function buildProfile(): Float32Array {
  // The opening pitch is steeper than the ridge average so the first seconds already pull.
  const dropIn = (s: number): number => 1 + 0.55 * smoothstep(2, 10, s) * (1 - smoothstep(38, 62, s)) - 0.12 * smoothstep(62, 90, s) * (1 - smoothstep(190, 220, s));
  const slopeAt = (s: number): number => zoneBlend(s, z => Math.tan((z.slope * Math.PI) / 180)) * dropIn(s);
  let total = 0;
  for (let s = 0; s < COURSE_LENGTH; s++) total += slopeAt(s + 0.5);
  const k = (SUMMIT_Y - SHORE_Y) / total;
  const y = new Float32Array(GRID_S);
  const row0 = -S_MIN;
  y[row0] = SUMMIT_Y;
  for (let i = row0 - 1; i >= 0; i--) y[i] = y[i + 1] + 0.12;
  for (let i = row0 + 1; i < GRID_S; i++) {
    const s = i - row0;
    const drop = s <= COURSE_LENGTH ? slopeAt(s - 0.5) * k : 0.16;
    y[i] = Math.max(-14, y[i - 1] - drop);
  }
  return y;
}

/** Lip table: s, height H, ramp L, width, total fall past the edge. */
export interface LipSpec {
  s: number;
  H: number;
  L: number;
  width: number;
  fall: number;
}

export const LIP_SPECS: readonly LipSpec[] = [
  { s: 95, H: 1.5, L: 12, width: 34, fall: 5 },
  { s: 175, H: 1.4, L: 12, width: 24, fall: 4.6 },
  { s: 300, H: 1.9, L: 14, width: 24, fall: 5.2 },
  { s: 520, H: 2.1, L: 16, width: 24, fall: 5.6 },
  { s: 720, H: 1.9, L: 14, width: 22, fall: 5.2 },
  { s: 900, H: 2.6, L: 18, width: 26, fall: 6.4 },
  { s: 1060, H: 2.9, L: 20, width: 26, fall: 7 },
  { s: 1220, H: 3.3, L: 22, width: 28, fall: 7.8 },
  { s: 1500, H: 1.6, L: 12, width: 18, fall: 5 },
  { s: 1900, H: 1.8, L: 12, width: 14, fall: 5 },
];

export const SURFACE = { packed: 0, powder: 1, ice: 2, water: 3 } as const;
