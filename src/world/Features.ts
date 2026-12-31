import { clamp, smoothstep } from '../core/math.ts';
import { makeNoise, range, stream } from '../core/Rng.ts';
import {
  buildProfile, COURSE_LENGTH, GRID_S, GRID_X, LIP_SPECS, S_MIN, SHORE_Y, SURFACE, X_MIN, zoneBlend, ZONES,
} from './CourseSpec.ts';
import { Heightfield } from './Heightfield.ts';

export interface Lip {
  id: number;
  kind: 'lip' | 'barn';
  s: number;
  x: number;
  H: number;
  L: number;
  width: number;
  /** Total fall from the lip edge to the landing slope. */
  fall: number;
  /** Lateral drift of the course at the lip, dx/ds: the exit direction. */
  exit: number;
}

export interface Roll {
  s: number;
  x: number;
  h: number;
  ls: number;
  lx: number;
}

export interface CourseShape {
  /** Centreline x per grid row. */
  centre: Float32Array;
  /** Couloir gully half-width per grid row. */
  gully: Float32Array;
  profile: Float32Array;
  lips: Lip[];
  rolls: Roll[];
}

const rowOf = (s: number): number => clamp(Math.round(s - S_MIN), 0, GRID_S - 1);

export function shapeCourse(seed: string): CourseShape {
  const r = stream(seed, 'centreline');
  const p1 = r() * Math.PI * 2;
  const p2 = r() * Math.PI * 2;
  const l1 = range(r, 560, 700);
  const l2 = range(r, 290, 360);
  const pg = r() * 100;
  const wave = (s: number): number => 0.78 * Math.sin((s / l1) * Math.PI * 2 + p1) + 0.22 * Math.sin((s / l2) * Math.PI * 2 + p2);
  const centre = new Float32Array(GRID_S);
  const gully = new Float32Array(GRID_S);
  for (let i = 0; i < GRID_S; i++) {
    const s = i + S_MIN;
    const amp = zoneBlend(s, z => z.meander, 90) * smoothstep(70, 240, s);
    centre[i] = wave(s) * amp;
    gully[i] = 16.5 + 3.5 * Math.sin(s / 47 + pg);
  }

  const lr = stream(seed, 'lips');
  const lips: Lip[] = LIP_SPECS.map((spec, id) => {
    const first = id === 0;
    const narrow = id === 9;
    const s = Math.round(spec.s + range(lr, -10, 10) * (first ? 0.4 : 1));
    const side = narrow ? (lr() < 0.5 ? -4.5 : 4.5) : range(lr, -12, 12) * (first ? 0.25 : id === 1 ? 0.6 : 1);
    const H = spec.H * range(lr, 0.9, 1.1);
    return {
      id, kind: 'lip', s, x: centre[rowOf(s)] + side + (first ? 3 : 0), H, L: spec.L,
      width: spec.width, fall: spec.fall, exit: exitAt(centre, s),
    };
  });
  const bs = Math.round(range(lr, 2318, 2334));
  const barnSide = lr() < 0.5 ? -1 : 1;
  lips.push({
    id: lips.length, kind: 'barn', s: bs, x: centre[rowOf(bs)] + barnSide * range(lr, 30, 38), H: 2.4, L: 15, width: 12, fall: 5, exit: 0,
  });

  // Terrain rolls between lips: unweighting, float and pumpable compression.
  const rr = stream(seed, 'rolls');
  const rolls: Roll[] = [];
  for (let s = 45; s < 2480; s += range(rr, 26, 44)) {
    const nearLip = lips.some(l => s > l.s - 70 && s < l.s + 100 && l.kind === 'lip');
    const birch = s > 1300 && s < 1720;
    const couloir = s > 1740 && s < 2180;
    const h = (nearLip ? 0.55 : range(rr, 1.1, 2)) * (couloir ? 0.7 : 1);
    rolls.push({
      s, x: centre[rowOf(s)] + range(rr, -34, 34) * (couloir ? 0.3 : 1), h,
      ls: (birch ? 6 : 7.8) * range(rr, 0.9, 1.25), lx: birch ? range(rr, 6, 12) : range(rr, 14, 30),
    });
  }
  return { centre, gully, profile: buildProfile(), lips, rolls };
}

function exitAt(centre: Float32Array, s: number): number {
  return (centre[rowOf(s + 25)] - centre[rowOf(s - 25)]) / 50;
}

/** 2 m base grid -> bicubic 1 m grid -> stamped features. */
export function buildHeightfield(seed: string, shape: CourseShape): Heightfield {
  const { centre, gully, profile } = shape;
  const noise = makeNoise(stream(seed, 'terrain'));
  const iceNoise = makeNoise(stream(seed, 'surface'));
  const cx = 257;
  const cs = 1409;
  const coarse = new Float32Array(cx * cs);
  for (let j = 0; j < cs; j++) {
    const row = j * 2;
    const s = row + S_MIN;
    const xc = centre[row];
    const y = profile[row];
    const floor = zoneBlend(s, z => z.floor);
    const curve = zoneBlend(s, z => z.curve);
    const gm = smoothstep(1700, 1775, s) * (1 - smoothstep(2130, 2215, s));
    const hw = gully[row];
    const crest = 0.8 * (1 - smoothstep(150, 240, s));
    const ridge = 1 - smoothstep(180, 260, s);
    const headland = 1 - smoothstep(2500, 2720, s);
    const calm = smoothstep(-8, 22, s) * (1 - 0.75 * smoothstep(2420, 2540, s));
    for (let i = 0; i < cx; i++) {
      const x = i * 2 + X_MIN;
      const d = x - xc;
      const ad = Math.abs(d);
      const u = Math.max(0, ad - floor);
      const cap = Math.min(u, 60);
      let h = y + curve * cap * cap + 2 * curve * 60 * (u - cap);
      if (crest > 0) h += crest * Math.exp(-(d * d) / 420);
      if (gm > 0) h += gm * 13 * smoothstep(0, 25, ad - hw);
      const wall = Math.max(0, Math.abs(x) - 132) / 98;
      if (wall > 0) {
        h += headland * 118 * Math.pow(wall, 1.6);
        h += headland * smoothstep(0, 0.6, wall) * 9 * noise(x / 46 + 31, s / 58 + 7);
      }
      h += calm * (1.7 * noise(x / 46, s / 52) + 0.32 * noise(x / 19 + 50, s / 23));
      h += (0.012 + 0.03 * ridge) * noise(x / 5 + 11, s / 8 + 3);
      coarse[j * cx + i] = h;
    }
  }

  const heights = upsample(coarse, cx, cs);
  stampRolls(heights, shape.rolls);
  for (const lip of shape.lips) stampLip(heights, lip);
  stampPier(heights, centre[rowOf(COURSE_LENGTH)]);
  return new Heightfield(heights, buildSurface(shape, iceNoise));
}

function upsample(c: Float32Array, cx: number, cs: number): Float32Array {
  const out = new Float32Array(GRID_X * GRID_S);
  for (let j = 0; j < cs; j++) {
    const o = j * 2 * GRID_X;
    const r = j * cx;
    for (let i = 0; i < cx; i++) {
      out[o + i * 2] = c[r + i];
      if (i < cx - 1) {
        const a = c[r + Math.max(0, i - 1)];
        const d = c[r + Math.min(cx - 1, i + 2)];
        out[o + i * 2 + 1] = 0.5625 * (c[r + i] + c[r + i + 1]) - 0.0625 * (a + d);
      }
    }
  }
  for (let j = 0; j < cs - 1; j++) {
    const o = (j * 2 + 1) * GRID_X;
    const a = Math.max(0, j - 1) * 2 * GRID_X;
    const b = j * 2 * GRID_X;
    const d = (j + 1) * 2 * GRID_X;
    const e = Math.min(cs - 1, j + 2) * 2 * GRID_X;
    for (let i = 0; i < GRID_X; i++) out[o + i] = 0.5625 * (out[b + i] + out[d + i]) - 0.0625 * (out[a + i] + out[e + i]);
  }
  return out;
}

function stampRolls(H: Float32Array, rolls: Roll[]): void {
  for (const b of rolls) {
    const r0 = rowOf(b.s - b.ls * 3);
    const r1 = rowOf(b.s + b.ls * 3);
    const c0 = clamp(Math.floor(b.x - b.lx * 3 - X_MIN), 0, GRID_X - 1);
    const c1 = clamp(Math.ceil(b.x + b.lx * 3 - X_MIN), 0, GRID_X - 1);
    for (let r = r0; r <= r1; r++) {
      const ds = (r + S_MIN - b.s) / b.ls;
      const gs = b.h * Math.exp(-0.5 * ds * ds);
      for (let c = c0; c <= c1; c++) {
        const dx = (c + X_MIN - b.x) / b.lx;
        H[r * GRID_X + c] += gs * Math.exp(-0.5 * dx * dx);
      }
    }
  }
}

/** Bench + ramp + crisp edge. The ground past the edge is untouched, so landings keep the full slope. */
function stampLip(H: Float32Array, lip: Lip): void {
  const barn = lip.kind === 'barn';
  const bench = lip.fall - lip.H;
  const approach = barn ? 26 : lip.L + 36 + bench * 5;
  const dropLen = 4;
  const half = lip.width / 2;
  const feather = barn ? 3 : 7;
  const r1 = rowOf(lip.s + 16);
  const c0 = clamp(Math.floor(lip.x - half - feather - X_MIN), 0, GRID_X - 1);
  const c1 = clamp(Math.ceil(lip.x + half + feather - X_MIN), 0, GRID_X - 1);
  for (let r = rowOf(lip.s - approach); r <= r1; r++) {
    const ds = r + S_MIN - lip.s;
    for (let c = c0; c <= c1; c++) {
      const dx = c + X_MIN - lip.x;
      const lat = 1 - smoothstep(half - 1, half + feather, Math.abs(dx));
      if (lat <= 0) continue;
      // First lip: the skier's-left third rolls in gently, the right side is the cornice drop.
      const roll = lip.id === 0 ? 1 - smoothstep(-half + 2, -half + 10, dx) : 0;
      let h: number;
      if (ds <= 0) {
        const t = clamp((ds + lip.L) / lip.L, 0, 1);
        h = bench * smoothstep(-approach, -lip.L * 0.4, ds) + lip.H * Math.pow(t, 1.65) * (1 - 0.75 * roll);
      } else {
        h = lip.fall * (1 - 0.3 * roll) * (1 - smoothstep(0, dropLen + 11 * roll, ds));
      }
      H[r * GRID_X + c] += h * lat;
    }
  }
}

/** Snow-covered pier: a rideable finger past the shoreline. */
function stampPier(H: Float32Array, x: number): void {
  for (let r = rowOf(COURSE_LENGTH + 2); r <= rowOf(COURSE_LENGTH + 52); r++) {
    for (let c = Math.floor(x - 5 - X_MIN); c <= Math.ceil(x + 5 - X_MIN); c++) {
      const lat = 1 - smoothstep(3.2, 4.4, Math.abs(c + X_MIN - x));
      if (lat <= 0) continue;
      const i = r * GRID_X + c;
      if (H[i] < SHORE_Y - 0.6) H[i] += (SHORE_Y - 0.6 - H[i]) * lat;
    }
  }
}

function buildSurface(shape: CourseShape, noise: (x: number, y: number) => number): Uint8Array {
  const out = new Uint8Array(GRID_X * GRID_S);
  for (let r = 0; r < GRID_S; r++) {
    const s = r + S_MIN;
    const xc = shape.centre[r];
    const ridge = s < ZONES[1].s0;
    const couloir = s > 1740 && s < 2180;
    const shore = s > 2200;
    const hw = shape.gully[r];
    for (let c = 0; c < GRID_X; c += 1) {
      const x = c + X_MIN;
      const ad = Math.abs(x - xc);
      let v: number = SURFACE.powder;
      if (ridge) v = noise(x / 13, s / 26) > 0.3 && s > 25 ? SURFACE.ice : SURFACE.packed;
      else if (couloir && ad < hw) v = noise(x / 9 + 40, s / 22) > 0.36 ? SURFACE.ice : SURFACE.packed;
      else if (shore) v = SURFACE.packed;
      out[r * GRID_X + c] = v;
    }
  }
  for (const lip of shape.lips) {
    for (let r = rowOf(lip.s - lip.L - 12); r <= rowOf(lip.s + 3); r++) {
      const c0 = Math.ceil(lip.x - lip.width / 2 - X_MIN);
      out.fill(SURFACE.packed, r * GRID_X + c0, r * GRID_X + c0 + lip.width);
    }
  }
  return out;
}
