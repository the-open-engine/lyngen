import type { SectionId } from '../core/types.ts';
import { Rng, clamp, lerp, smoothstep } from '../core/rng.ts';
import { COURSE } from '../core/config.ts';

/** [s, slope in degrees]. Negative s is the ridge crest and the far side behind the start. */
const SLOPE: readonly (readonly [number, number])[] = [
  [-256, -34], [-44, -34], [-16, 0], [0, 16], [12, 26], [45, 31], [110, 27], [150, 26], [200, 29], [420, 29],
  [560, 22], [600, 20], [900, 22], [940, 30], [1200, 30], [1250, 22], [1640, 19], [1700, 14], [1800, 9],
  [1860, 4], [1920, 2], [1932, 9], [2000, 9], [2304, 1],
];

/** [s, bankStart, bankRadius, maxBankSlope, bankHeight] measured outward from the spine. */
const BANK: readonly (readonly number[])[] = [
  [-256, 60, 220, 0.15, 6], [0, 58, 200, 0.2, 8], [110, 65, 70, 0.75, 46], [560, 65, 70, 0.75, 46],
  [720, 58, 62, 0.75, 46], [800, 38, 44, 0.8, 46], [870, 21, 24, 1.0, 46], [945, 11, 10, 1.6, 48],
  [1195, 11, 10, 1.6, 42], [1290, 46, 50, 0.6, 26],
  [1400, 62, 80, 0.5, 22], [1640, 70, 90, 0.4, 14], [1800, 90, 130, 0.2, 6], [1900, 120, 200, 0.1, 2],
  [2304, 120, 200, 0.1, 2],
];

const CLEAR: readonly (readonly [number, number])[] = [
  [-256, 40], [60, 40], [80, 36], [350, 36], [380, 22], [560, 22], [600, 16], [890, 16], [920, 9], [1235, 9],
  [1260, 8], [1640, 8], [1660, 12], [2304, 12],
];

export const SECTIONS: readonly { id: SectionId; from: number; name: string }[] = [
  { id: 'toppen', from: -256, name: 'Toppen' },
  { id: 'storskala', from: 60, name: 'Storskåla' },
  { id: 'leppene', from: 560, name: 'Leppene' },
  { id: 'renna', from: 900, name: 'Renna' },
  { id: 'skogen', from: 1240, name: 'Skogen' },
  { id: 'fjaera', from: 1640, name: 'Fjæra' },
];

export function sectionAt(s: number): SectionId {
  let id: SectionId = 'toppen';
  for (const sec of SECTIONS) if (s >= sec.from) id = sec.id;
  return id;
}

function knots(table: readonly (readonly number[])[], s: number, col: number): number {
  if (s <= table[0][0]) return table[0][col];
  for (let i = 1; i < table.length; i++) {
    if (s <= table[i][0]) {
      const a = table[i - 1];
      const b = table[i];
      return lerp(a[col], b[col], (s - a[0]) / (b[0] - a[0]));
    }
  }
  return table[table.length - 1][col];
}

export const clearWidth = (s: number): number => knots(CLEAR, s, 1);

const S0 = -256;
const S1 = 2304;
let profileCache: Float64Array | null = null;

function profileTable(): Float64Array {
  if (profileCache) return profileCache;
  const n = S1 - S0 + 1;
  const y = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    y[i] = y[i - 1] - Math.tan((knots(SLOPE, S0 + i - 0.5, 1) * Math.PI) / 180);
  }
  const offset = 0.05 - y[COURSE.shore + 2 - S0];
  for (let i = 0; i < n; i++) y[i] += offset;
  profileCache = y;
  return y;
}

/** Height of the untouched course centreline at distance s. */
export function profileY(s: number): number {
  const t = profileTable();
  const f = clamp(s, S0, S1 - 1e-6) - S0;
  const i = Math.min(t.length - 2, Math.floor(f));
  return lerp(t[i], t[i + 1], f - i);
}

/** Seeded invisible racing line. Everything clear, lit or built is placed relative to it. */
export class Spine {
  private readonly phase: number[];
  private readonly wave: number[];
  private readonly offset: number;
  private readonly bankScale: number[];

  constructor(rng: Rng) {
    this.phase = [rng.range(0, 6.283), rng.range(0, 6.283)];
    this.wave = [6.283 / rng.range(640, 780), 6.283 / rng.range(280, 340)];
    this.offset = this.raw(0);
    this.bankScale = [rng.range(0.9, 1.1), rng.range(0.9, 1.1)];
  }

  private raw(s: number): number {
    return 26 * Math.sin(s * this.wave[0] + this.phase[0]) + 6.5 * Math.sin(s * this.wave[1] + this.phase[1]);
  }

  x(s: number): number {
    const amp = lerp(0.18, 1, smoothstep(330, 720, s));
    return clamp((this.raw(s) - this.offset * smoothstep(500, 0, s)) * amp, -45, 45) * smoothstep(-10, 60, s);
  }

  /** Yaw of the course direction: 0 is straight down -Z, positive toward +X. */
  yaw(s: number): number {
    return Math.atan((this.x(s + 4) - this.x(s - 4)) / 8);
  }

  bankStart(s: number): number {
    return knots(BANK, s, 1);
  }

  /** How closely the rock of Renna presses in: 0 on open slopes, 1 inside the couloir. Always continuous. */
  confinement(s: number): number {
    return smoothstep(760, 935, s) * (1 - smoothstep(1195, 1275, s));
  }

  /** Angle at which the banks converge, so steering can lead wide skiers in ahead of them. */
  convergence(s: number): number {
    return Math.atan(Math.max(0, this.bankStart(s) - this.bankStart(s + 20)) / 20);
  }

  bankRow(s: number, side: number, out: Float64Array): void {
    out[0] = knots(BANK, s, 1);
    out[1] = knots(BANK, s, 2) * this.bankScale[side];
    out[2] = knots(BANK, s, 3);
    out[3] = knots(BANK, s, 4) * this.bankScale[1 - side];
  }
}

export function bankHeight(row: Float64Array, dist: number): number {
  const e = dist - row[0];
  if (e <= 0) return 0;
  const knee = row[2] * row[1];
  const b = e < knee ? (e * e) / (2 * row[1]) : (knee * knee) / (2 * row[1]) + row[2] * (e - knee);
  return row[3] * (1 - Math.exp(-b / row[3]));
}
