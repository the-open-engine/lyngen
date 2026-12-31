import { band, clamp, fbm, lerp, noise2, ridged, sat, smooth } from '../core/math.ts';

/**
 * The mountain is described analytically. `d` is horizontal distance down the run (world z = -d),
 * `x` is lateral, `u` is lateral offset from the meandering fall line.
 */
export const START_D = 42;
export const FINISH_D = 2552;
export const SHORE_D = 2690;

export interface Zone { d: number; name: string; sub: string }
export const ZONES: Zone[] = [
  { d: -100, name: 'Eggen', sub: 'The windswept ridge' },
  { d: 70, name: 'Storskåla', sub: 'The great powder bowl' },
  { d: 590, name: 'Hylla', sub: 'The shelf' },
  { d: 830, name: 'Nedre skål', sub: 'The lower bowl' },
  { d: 1190, name: 'Rennene', sub: 'Three couloirs. Pick one' },
  { d: 1660, name: 'Bjørkelia', sub: 'Birch and spruce' },
  { d: 2380, name: 'Fjæra', sub: 'The fjord edge' },
];

/** Slope of the fall line in degrees, keyed by distance. */
const SLOPE: [number, number][] = [
  [-200, -40], [-60, -38], [-26, -8], [-10, 5], [34, 9], [50, 17], [66, 33], [180, 34], [400, 32], [530, 27],
  [610, 18], [770, 15], [806, 24], [850, 31], [980, 31], [1080, 23], [1180, 20], [1226, 32], [1420, 36],
  [1560, 31], [1700, 24], [1850, 20], [2050, 21], [2250, 17], [2345, 15], [2440, 10], [2520, 6.5], [2600, 3.6],
  [2672, 3], [2694, 6], [2720, 13], [2800, 8], [3000, 2], [3400, 0],
];

const P0 = -200;
const PN = 3601;
const PROFILE = new Float64Array(PN);
{
  let k = 0;
  let h = 0;
  for (let i = 0; i < PN; i++) {
    const d = P0 + i;
    while (k < SLOPE.length - 2 && d > SLOPE[k + 1][0]) k++;
    const [d0, s0] = SLOPE[k];
    const [d1, s1] = SLOPE[k + 1];
    const t = clamp((d - d0) / (d1 - d0), 0, 1);
    PROFILE[i] = h;
    h -= Math.tan((lerp(s0, s1, t * t * (3 - 2 * t)) * Math.PI) / 180);
  }
  const shore = PROFILE[SHORE_D - P0];
  for (let i = 0; i < PN; i++) PROFILE[i] -= shore;
}

export function profile(d: number): number {
  const f = clamp(d - P0, 0, PN - 1.001);
  const i = Math.floor(f);
  return PROFILE[i] + (PROFILE[i + 1] - PROFILE[i]) * (f - i);
}

export const SUMMIT_H = profile(START_D);

export function centerX(d: number): number {
  return 78 * Math.sin((d - 150) / 310) * smooth(150, 480, d) * (1 - smooth(2050, 2480, d));
}

export interface Lip { d: number; u: number; hw: number; h: number; L: number; D: number }
/** Wind lips and rollers: ramp length L, height h, then a short drop D onto a steeper landing. */
export const LIPS: Lip[] = [
  { d: 132, u: 6, hw: 30, h: 1.5, L: 14, D: 6 },
  { d: 225, u: -46, hw: 20, h: 1.9, L: 15, D: 6 },
  { d: 318, u: 40, hw: 24, h: 2.3, L: 17, D: 6 },
  { d: 452, u: -8, hw: 27, h: 2.2, L: 17, D: 6 },
  { d: 552, u: 74, hw: 18, h: 1.6, L: 14, D: 6 },
  { d: 806, u: 6, hw: 42, h: 2.5, L: 19, D: 7 },
  { d: 905, u: -84, hw: 17, h: 1.9, L: 15, D: 6 },
  { d: 1002, u: 52, hw: 20, h: 2.0, L: 16, D: 6 },
  { d: 1222, u: -2, hw: 17, h: 1.8, L: 15, D: 7 },
  { d: 1246, u: 142, hw: 16, h: 1.5, L: 14, D: 6 },
  { d: 1330, u: -138, hw: 14, h: 1.5, L: 14, D: 6 },
  { d: 1520, u: 128, hw: 14, h: 1.6, L: 14, D: 6 },
  { d: 1682, u: -4, hw: 19, h: 1.8, L: 15, D: 6 },
  { d: 1880, u: -62, hw: 13, h: 1.6, L: 14, D: 6 },
  { d: 1985, u: 52, hw: 13, h: 1.6, L: 14, D: 6 },
  { d: 2150, u: -4, hw: 15, h: 1.7, L: 15, D: 6 },
  { d: 2318, u: 4, hw: 26, h: 2.1, L: 18, D: 8 },
];

/** Lateral offsets of the clean glade lines through the forest and couloirs. */
export function gladeLines(d: number): [number, number, number] {
  const f = smooth(1560, 1800, d);
  return [
    lerp(-132, -58, f) + 13 * Math.sin(d / 74),
    lerp(-2, -2, f) + 9 * f * Math.sin(d / 92 + 1.4),
    lerp(134, 56, f) + 14 * Math.sin(d / 83 + 2.6),
  ];
}

const RIB_L = -64;
const RIB_R = 62;

/** Whole-massif height: own peninsula, the fjord trough, and the range on the far shore. */
function massif(x: number, d: number): number {
  const wx = x + 420 * noise2(x / 2300 + 3.1, d / 2300 - 7.7);
  const wd = d + 420 * noise2(x / 2300 - 9.2, d / 2300 + 4.4);
  const r = ridged(wx / 3100 + 11.3, wd / 3100 + 2.7, 7);
  const s1 = SHORE_D + 40 + 190 * noise2(x / 1300, 4.5) * smooth(500, 1500, Math.abs(x));
  const s2 = 6300 + 620 * noise2(x / 2600, 9.1) + 160 * noise2(x / 700, 2.2);
  if (d < s1) {
    const t = sat((s1 - d) / 2300);
    return Math.pow(t, 0.92) * (240 + 1180 * r) + 2 * sat(t * 40);
  }
  if (d > s2) {
    const t = sat((d - s2) / 2300);
    return Math.pow(t, 0.8) * (230 + 1500 * r) + 2 * sat(t * 40);
  }
  return -4 - 60 * sat(Math.min(d - s1, s2 - d) / 300);
}

function horn(x: number, d: number, cx: number, cd: number, rad: number, h: number): number {
  const q = Math.hypot(x - cx, (d - cd) * 1.15) / rad;
  if (q >= 1) return 0;
  const a = 1 - q;
  return h * a * a * (1.35 - 0.35 * a) * (0.72 + 0.62 * ridged(x / 85 + 4.2, d / 85, 4));
}

/** Full terrain height, defined everywhere. */
export function terrainHeight(x: number, d: number): number {
  const cx = centerX(d);
  const u = x - cx;
  const au = Math.abs(u);
  const outer = smooth(540, 1150, Math.abs(x) + Math.max(0, d - 2600) * 0.3) ;
  const beyond = smooth(2800, 3100, d);
  const m = Math.max(outer, beyond, 1 - smooth(-420, -190, d));
  if (m >= 1) return massif(x, d);

  let h = profile(d);
  const down = sat((d - 60) / 400);

  // Bowl cross-section, widening on the shelf and again in the forest.
  const w = lerp(185, 262, band(420, 640, 1900, 2300, d) * 0.6 + 0.4 * smooth(1700, 2100, d));
  const bowlA = 46 * smooth(30, 240, d) * (1 - 0.72 * smooth(1700, 2380, d));
  h += bowlA * Math.pow(Math.min(au / w, 1.9), 2.3);

  // Flanking arêtes: jagged crests that frame the run and turn riders back into the bowl.
  const env = smooth(-10, 260, d) * (1 - smooth(1950, 2520, d));
  if (au > 180 && env > 0) {
    const crest = 452 + 34 * noise2(d / 260, u > 0 ? 3.3 : 8.8);
    const q = 1 - Math.abs(au - crest) / 215;
    if (q > 0) {
      const jag = ridged(x / 120 + 1.7, d / 120, 5);
      h += env * Math.pow(q, 1.35) * (92 + 150 * jag * q);
    }
  }
  h += horn(x, d, -250, -52, 215, 150) + horn(x, d, 322, -34, 230, 118) + horn(x, d, -520, 30, 260, 150);

  // Rock ribs dividing the three couloirs.
  const ribW = band(1196, 1300, 1520, 1650, d);
  if (ribW > 0 && au < 150) {
    const wob = 7 * noise2(d / 46, 2.1);
    const jag = 0.75 + 0.5 * ridged(x / 38, d / 38 + 5, 3);
    const l = Math.exp(-Math.pow((u - RIB_L - wob) / 21, 2));
    const r = Math.exp(-Math.pow((u - RIB_R - wob) / 21, 2));
    h += ribW * 38 * jag * (l + r);
  }

  // Rollers and pillows. Kept long-wavelength so speed turns them into float, not chatter.
  const open = 1 - 0.55 * smooth(1700, 2300, d);
  const calm = 1 - 0.85 * smooth(2330, 2520, d);
  h += noise2(x / 78 + 4.1, d / 62 + 1.3) * 1.75 * open * calm * down;
  h += noise2(x / 27 - 2.7, d / 24 + 6.1) * 0.42 * calm * (0.35 + 0.65 * down);
  // Gullies in the shelf and forest: long, down-slope banks to carve against.
  h += noise2(x / 34 + 8.4, d / 190) * 2.0 * band(560, 700, 2250, 2450, d) * calm;
  // Sastrugi on the ridge.
  h += noise2(x / 9, d / 3.8 + x / 30) * 0.12 * (1 - smooth(40, 170, d));

  for (const lip of LIPS) {
    const t = d - lip.d - 0.004 * (u - lip.u) * (u - lip.u) - 1.6 * noise2(x / 19, lip.d);
    if (t < -lip.L || t > lip.D) continue;
    const side = 1 - smooth(lip.hw * 0.62, lip.hw, Math.abs(u - lip.u));
    if (side <= 0) continue;
    if (t <= 0) {
      const q = (t + lip.L) / lip.L;
      h += lip.h * side * q * q;
    } else {
      h += lip.h * side * (1 - smooth(0, lip.D, t));
    }
  }

  if (d > 2560) h += (1 - smooth(2560, 2640, d)) * 0 + noise2(x / 60, d / 40) * 0.7 * smooth(2560, 2620, d) * (1 - smooth(2670, 2690, d));
  if (m > 0) h = lerp(h, massif(x, d), m);
  return h;
}

/** Snow character: 0 = wind crust, 1 = deep cold powder. */
export function powderAt(x: number, d: number): number {
  const base = lerp(0.12, 0.8, smooth(40, 150, d));
  const n = fbm(x / 95 + 3, d / 130 - 2, 3);
  return clamp(base + n * 0.62 - 0.3 * smooth(2420, 2560, d), 0, 1);
}
