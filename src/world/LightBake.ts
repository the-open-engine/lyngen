import { clamp, smoothstep } from '../core/math.ts';
import type { HeightGrid } from './Alpine.ts';
import { COURSE_LENGTH, GRID_S, GRID_X, S_MIN, SHORE_Y, SURFACE, X_MIN } from './CourseSpec.ts';
import type { WorldData } from './World.ts';

/** Toward the moon: 38° left of the fall line, 24° up (DESIGN_BIBLE §4.1). */
export const MOON_AZ = 0.663;
export const MOON_EL = 0.419;
const DIR_X = -Math.sin(MOON_AZ);
const DIR_S = Math.cos(MOON_AZ);

/** Small ordered dither hides 8-bit steps in normals under raking light. */
const dither = (i: number): number => ((i * 0.754877666 + Math.floor(i / 97) * 0.569840291) % 1) - 0.5;
const q8 = (v: number, i: number): number => clamp(Math.round(v * 255 + dither(i) * 0.9), 0, 255);

/**
 * Height of the moon-shadow surface over every cell, found in one pass that walks away from the moon.
 * `border` supplies the shadow arriving from outside the grid.
 */
function shadowSurface(g: HeightGrid, tan: number, border?: (x: number, s: number) => number): Float32Array {
  const S = new Float32Array(g.w * g.h).fill(-1e4);
  const shift = (DIR_X / DIR_S) * (g.ds / g.dx);
  const drop = (g.ds / DIR_S) * tan;
  const i0 = Math.floor(shift);
  const f = shift - i0;
  for (let j = g.h - 2; j >= 0; j--) {
    const o = j * g.w;
    const p = o + g.w;
    for (let i = 0; i < g.w; i++) {
      const a = i + i0;
      if (a < 0 || a + 1 >= g.w) {
        if (border) S[o + i] = border(g.x0 + (i + shift) * g.dx, g.s0 + (j + 1) * g.ds) - drop;
        continue;
      }
      const ha = Math.max(S[p + a], g.H[p + a]);
      const hb = Math.max(S[p + a + 1], g.H[p + a + 1]);
      S[o + i] = ha + (hb - ha) * f - drop;
    }
  }
  return S;
}

const SKY_TANS = [0.22, 0.6, 1.35];
const SKY_WEIGHT = [0.3, 0.42, 0.28];

/** Fraction of the sky seen from each cell: eight compass sweeps at three elevations. */
function skyVisibility(g: HeightGrid): Float32Array {
  const { w, h, H } = g;
  const out = new Float32Array(w * h);
  const S = new Float32Array(w * h);
  for (const [dx, ds] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    const step = Math.hypot(dx * g.dx, ds * g.ds);
    for (let t = 0; t < 3; t++) {
      const drop = step * SKY_TANS[t];
      const weight = SKY_WEIGHT[t] / 8;
      const soft = 1 / (step * 1.6);
      const jA = ds > 0 ? h - 1 : 0;
      const jB = ds > 0 ? -1 : h;
      const iA = dx > 0 ? w - 1 : 0;
      const iB = dx > 0 ? -1 : w;
      const jd = ds > 0 ? -1 : 1;
      const id = dx > 0 ? -1 : 1;
      for (let j = jA; j !== jB; j += jd) {
        const nj = j + ds;
        const edgeRow = nj < 0 || nj >= h;
        for (let i = iA; i !== iB; i += id) {
          const o = j * w + i;
          const ni = i + dx;
          if (edgeRow || ni < 0 || ni >= w) {
            S[o] = -1e4;
            out[o] += weight;
            continue;
          }
          const p = nj * w + ni;
          const sh = (S[p] > H[p] ? S[p] : H[p]) - drop;
          S[o] = sh;
          const v = 1 - (sh - H[o]) * soft;
          out[o] += weight * (v > 1 ? 1 : v < 0 ? 0 : v);
        }
      }
    }
  }
  return out;
}

/** Packs normal.xz, moon visibility and sky visibility for a grid. */
function packGrid(g: HeightGrid, moon: Float32Array[], sky: (i: number, j: number) => number, softness: number): Uint8Array {
  const { w, h, H } = g;
  const out = new Uint8Array(w * h * 4);
  for (let j = 0, k = 0; j < h; j++) {
    const up = j > 0 ? -w : 0;
    const dn = j < h - 1 ? w : 0;
    const invS = 1 / (g.ds * (dn - up) / w);
    for (let i = 0; i < w; i++, k++) {
      const l = i > 0 ? -1 : 0;
      const r = i < w - 1 ? 1 : 0;
      const hx = (H[k + r] - H[k + l]) / (g.dx * (r - l));
      const hs = (H[k + dn] - H[k + up]) * invS;
      const inv = 1 / Math.sqrt(hx * hx + hs * hs + 1);
      // Between the surfaces cast by the moon's lower and upper limb lies the penumbra: it widens with distance.
      const hi = moon[0][k];
      const lo = moon[1][k];
      const v = clamp((H[k] - lo + softness * 0.5) / (hi - lo + softness), 0, 1);
      const o = k * 4;
      out[o] = q8(-hx * inv * 0.5 + 0.5, k);
      out[o + 1] = q8(hs * inv * 0.5 + 0.5, k + 3);
      out[o + 2] = q8(v * v * (3 - 2 * v), k + 5);
      out[o + 3] = q8(sky(i, j), k + 7);
    }
  }
  return out;
}

const tanAt = (off: number): number => Math.tan(MOON_EL + off);

export interface NearMaps {
  /** normal.x, normal.z, moon visibility of terrain, sky visibility with contact occlusion. */
  a: Uint8Array;
  /** ice, long shadows of trees and props, warm practical light, launch-lip mask. */
  b: Uint8Array;
}

export interface BakedWorld { near: NearMaps; vista: Uint8Array }

export function bakeFar(g: HeightGrid): Uint8Array {
  const moon = [-0.02, 0.02].map(o => shadowSurface(g, tanAt(o)));
  const half = halve(g);
  const sky = skyVisibility(half);
  return packGrid(g, moon, (i, j) => sky[Math.min(half.h - 1, j >> 1) * half.w + Math.min(half.w - 1, i >> 1)], 18);
}

function halve(g: HeightGrid): HeightGrid {
  const w = (g.w + 1) >> 1;
  const h = (g.h + 1) >> 1;
  const H = new Float32Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) H[j * w + i] = g.H[Math.min(g.h - 1, j * 2) * g.w + Math.min(g.w - 1, i * 2)];
  return { w, h, x0: g.x0, s0: g.s0, dx: g.dx * 2, ds: g.ds * 2, H };
}

/** Moon visibility, sky visibility and contact grounding for the whole mountain. */
export function bakeWorld(w: WorldData, near: Float32Array, vista: HeightGrid): BakedWorld {
  const offs = [-0.028, 0.028];
  const far = offs.map(o => shadowSurface(vista, tanAt(o)));
  const vHalf = halve(vista);
  const vSky = skyVisibility(vHalf);
  const vistaMap = packGrid(vista, far, (i, j) => vSky[Math.min(vHalf.h - 1, j >> 1) * vHalf.w + Math.min(vHalf.w - 1, i >> 1)], 5);

  const g: HeightGrid = { w: GRID_X, h: GRID_S, x0: X_MIN, s0: S_MIN, dx: 1, ds: 1, H: near };
  const moon = offs.map((o, k) => {
    const S = far[k];
    return shadowSurface(g, tanAt(o), (x, s) => {
      const c = clamp(Math.round((x - vista.x0) / vista.dx), 0, vista.w - 1);
      const r = clamp(Math.round((s - vista.s0) / vista.ds), 0, vista.h - 1);
      return Math.max(S[r * vista.w + c], vista.H[r * vista.w + c]);
    });
  });
  const half = halve(g);
  const sky = skyVisibility(half);
  const contact = new Float32Array(GRID_X * GRID_S).fill(1);
  const b = new Uint8Array(GRID_X * GRID_S * 4);
  stampContact(w, contact);
  stampShadows(w, near, b);
  stampWarm(w, b);
  stampSurface(w, b);
  const a = packGrid(g, moon, (i, j) => {
    const x = i * 0.5;
    const y = j * 0.5;
    const x0 = Math.min(half.w - 2, x | 0);
    const y0 = Math.min(half.h - 2, y | 0);
    const fx = x - x0;
    const fy = y - y0;
    const o = y0 * half.w + x0;
    const top = sky[o] + (sky[o + 1] - sky[o]) * fx;
    const bot = sky[o + half.w] + (sky[o + half.w + 1] - sky[o + half.w]) * fx;
    return (top + (bot - top) * fy) * contact[j * GRID_X + i];
  }, 0.7);
  return { near: { a, b }, vista: vistaMap };
}

/** Runs `fn` for every cell in a box around (x, s). */
function around(x: number, s: number, reach: number, fn: (i: number, dx: number, ds: number) => void): void {
  const c0 = Math.max(0, Math.floor(x - reach - X_MIN));
  const c1 = Math.min(GRID_X - 1, Math.ceil(x + reach - X_MIN));
  const r0 = Math.max(0, Math.floor(s - reach - S_MIN));
  const r1 = Math.min(GRID_S - 1, Math.ceil(s + reach - S_MIN));
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) fn(r * GRID_X + c, c + X_MIN - x, r + S_MIN - s);
}

const boxDistance = (dx: number, dz: number, yaw: number, hx: number, hz: number): number => {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const lx = Math.abs(dx * c - dz * s) - hx;
  const lz = Math.abs(dx * s + dz * c) - hz;
  return Math.hypot(Math.max(lx, 0), Math.max(lz, 0)) + Math.min(Math.max(lx, lz), 0);
};

/** Occlusion pools under canopies, round boulders and along walls, so nothing looks placed on top. */
function stampContact(w: WorldData, out: Float32Array): void {
  for (const t of w.trees) {
    const canopy = t.kind === 'spruce' ? t.height * 0.19 : t.height * 0.2;
    const depth = t.kind === 'spruce' ? 0.42 : 0.14;
    around(t.x, -t.z, canopy + 1, (i, dx, ds) => {
      const d = Math.hypot(dx, ds);
      out[i] *= (1 - depth * (1 - smoothstep(canopy * 0.3, canopy + 0.8, d))) * (1 - 0.3 * (1 - smoothstep(0.2, 1.4, d)));
    });
  }
  for (const r of w.rocks) {
    around(r.x, -r.z, r.r + 2.4, (i, dx, ds) => {
      out[i] *= 0.42 + 0.58 * smoothstep(r.r * 0.75, r.r + 2, Math.hypot(dx, ds));
    });
  }
  for (const c of w.cabins) {
    around(c.x, -c.z, Math.max(c.w, c.d) / 2 + 3, (i, dx, ds) => {
      out[i] *= 0.4 + 0.6 * smoothstep(-0.6, 2.2, boxDistance(dx, -ds, c.yaw, c.w / 2, c.d / 2));
    });
  }
  for (const f of w.fences) around(f.x, -f.z, f.half + 1, (i, dx, ds) => { if (Math.abs(dx) < f.half) out[i] *= 0.75 + 0.25 * smoothstep(0, 1.2, Math.abs(ds)); });
}

/** Every tree and prop throws its long moon shadow into the map: this covers all ground past the cascades. */
function stampShadows(w: WorldData, H: Float32Array, b: Uint8Array): void {
  const cast = (x: number, z: number, height: number, half: number, taper: number, dark: number): void => {
    const s = -z;
    const c = clamp(Math.round(x - X_MIN), 1, GRID_X - 2);
    const r = clamp(Math.round(s - S_MIN), 12, GRID_S - 2);
    // Away from the moon is uphill, so the slope catches the shadow early.
    const slope = (H[(r - 10) * GRID_X + c] - H[r * GRID_X + c]) / 10;
    const len = height / Math.max(0.3, Math.tan(MOON_EL) + slope * DIR_S);
    around(x - DIR_X * len * 0.5, s - DIR_S * len * 0.5, len * 0.5 + half, (i, dx, ds) => {
      const px = dx - DIR_X * len * 0.5;
      const ps = ds - DIR_S * len * 0.5;
      const t = -(px * DIR_X + ps * DIR_S) / len;
      if (t < -0.05 || t > 1) return;
      const across = Math.abs(px * DIR_S - ps * DIR_X);
      const width = half * (1 - taper * clamp(t, 0, 1));
      const v = dark * (1 - smoothstep(width * 0.55, width + 0.7, across)) * (1 - 0.5 * t);
      const o = i * 4 + 1;
      b[o] = Math.max(b[o], Math.round(clamp(v, 0, 1) * 255));
    });
  };
  for (const t of w.trees) cast(t.x, t.z, t.height * 0.95, t.height * (t.kind === 'spruce' ? 0.17 : 0.15), t.kind === 'spruce' ? 0.92 : 0.3, t.kind === 'spruce' ? 1 : 0.42);
  for (const r of w.rocks) cast(r.x, r.z, r.height * 0.8, r.r, 0.5, 1);
  for (const c of w.cabins) cast(c.x, c.z, c.h + 1.2, Math.max(c.w, c.d) * 0.5, 0.25, 1);
}

/** Window and lamp pools on the snow. Square-root encoded. */
function stampWarm(w: WorldData, b: Uint8Array): void {
  const add = (i: number, v: number): void => {
    const o = i * 4 + 2;
    const e = b[o] / 255;
    b[o] = Math.round(clamp(Math.sqrt(e * e + v), 0, 1) * 255);
  };
  w.cabins.forEach((c, k) => {
    const lit = 0.62 + 0.38 * ((k * 0.618) % 1);
    around(c.x, -c.z, 17, (i, dx, ds) => {
      const d = Math.max(0, boxDistance(dx, -ds, c.yaw, c.w / 2, c.d / 2));
      if (d < 16) add(i, (lit * 0.62 * (1 - smoothstep(9, 16, d))) / (1 + d * d * 0.16));
    });
  });
  const px = w.centreX(COURSE_LENGTH);
  for (const o of PIER_LAMPS) {
    around(px + 3.7, COURSE_LENGTH + o, 13, (i, dx, ds) => {
      const d = Math.hypot(dx, ds);
      add(i, (0.7 * (1 - smoothstep(6, 13, d))) / (1 + d * d * 0.13));
    });
  }
}

export const PIER_LAMPS = [6, 20, 34, 48];
export const PIER_DECK = SHORE_Y - 0.6;

function stampSurface(w: WorldData, b: Uint8Array): void {
  const surf = w.hf.surface;
  for (let r = 2; r < GRID_S - 2; r++) {
    for (let c = 2; c < GRID_X - 2; c++) {
      const i = r * GRID_X + c;
      let v = 0;
      for (const o of [0, -2, 2, -2 * GRID_X, 2 * GRID_X, -1, 1, -GRID_X, GRID_X]) if (surf[i + o] === SURFACE.ice) v++;
      if (v) b[i * 4] = Math.round((v / 9) * 255);
    }
  }
  for (const l of w.lips) {
    for (let s = Math.floor(l.s - l.L); s <= l.s + 1; s++) {
      const t = clamp(1 - (l.s - s) / l.L, 0, 1);
      for (let x = Math.ceil(l.x - l.width / 2); x <= l.x + l.width / 2; x++) {
        const i = (s - S_MIN) * GRID_X + (x - X_MIN);
        const side = smoothstep(0, 2.5, l.width / 2 - Math.abs(x - l.x));
        if (i >= 0 && i < GRID_X * GRID_S) b[i * 4 + 3] = Math.max(b[i * 4 + 3], Math.round(255 * t * t * t * side));
      }
    }
  }
}
