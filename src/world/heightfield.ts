import { Noise2, Rng, clamp, lerp, smoothstep } from '../core/rng.ts';
import type { SnowType } from '../core/types.ts';
import { Spine, bankHeight, clearWidth, profileY } from './profile.ts';
import { lipHeight, type Lip } from './lips.ts';

export const FIELD = { cell: 2, nx: 513, ns: 1281, x0: -512, s0: -256 } as const;

const wu = new Float64Array(4);
const du = new Float64Array(4);

export interface GroundSample {
  h: number;
  /** Partial derivatives in world axes. */
  hx: number;
  hz: number;
}

/** Ranges and coastlines beyond the skiable mountain, valid for any coordinate. */
export class RangeShape {
  private readonly noise: Noise2;
  private readonly openSide: number;

  constructor(rng: Rng) {
    this.noise = new Noise2(rng);
    this.openSide = rng.sign();
  }

  coast(x: number): number {
    const far = smoothstep(420, 1500, Math.abs(x));
    return 1927 + this.noise.at(x / 130, 3.7) * 14 * smoothstep(150, 400, Math.abs(x)) + this.noise.at(x / 1500, 8.2) * 620 * far;
  }

  height(x: number, s: number): number {
    const n = this.noise;
    const near = this.coast(x) - s;
    const farCoast = 4700 + n.at(x / 1900, 1.3) * 700 + n.at(x / 520, 5.5) * 160;
    const far = s - farCoast;
    if (near < 0 && far < 0) return -26 * smoothstep(0, 60, Math.min(-near, -far));
    const wx = x + n.at(x / 700, s / 700) * 260;
    const ws = s + n.at(x / 700 + 40, s / 700) * 260;
    const ridge = n.ridged(wx / 1500, ws / 1500, 5);
    if (near >= 0) {
      const rise = 1 - Math.exp(-near / 1000);
      return near * 0.05 * Math.exp(-near / 400) + rise * (330 + 1180 * ridge);
    }
    const fjordMouth = smoothstep(2600, 6200, x * this.openSide);
    const rise = 1 - Math.exp(-far / 900);
    return (far * 0.04 * Math.exp(-far / 500) + rise * (180 + 1500 * ridge)) * lerp(1, 0.22, fjordMouth);
  }
}

/**
 * Single source of truth for the snow surface. Baked once per seed, sampled with the same
 * uniform cubic B-spline by the physics and by the terrain vertex shader.
 */
export class HeightField {
  readonly data = new Float32Array(FIELD.nx * FIELD.ns);
  /** RGBA8: normal x, normal z, wind-pack/ice mask, soft occlusion. */
  readonly surface = new Uint8Array(FIELD.nx * FIELD.ns * 4);
  readonly range: RangeShape;
  private readonly spine: Spine;
  private readonly scratch: GroundSample = { h: 0, hx: 0, hz: 0 };

  constructor(rng: Rng, spine: Spine, lips: readonly Lip[]) {
    this.spine = spine;
    this.range = new RangeShape(rng.fork('range'));
    this.bake(new Noise2(rng.fork('field')), lips);
    this.bakeSurface(new Noise2(rng.fork('surface')));
  }

  private bake(noise: Noise2, lips: readonly Lip[]): void {
    const { cell, nx, ns, x0, s0 } = FIELD;
    const left = new Float64Array(4);
    const right = new Float64Array(4);
    for (let j = 0; j < ns; j++) {
      const s = s0 + j * cell;
      const base = profileY(s);
      const spineX = this.spine.x(s);
      const clear = clearWidth(s);
      const shore = 1 - smoothstep(1700, 1880, s);
      const top = smoothstep(-20, 60, s);
      this.spine.bankRow(s, 0, left);
      this.spine.bankRow(s, 1, right);
      const active = lips.filter(l => s > l.s - l.runIn - 6 && s < l.s + 12);
      for (let i = 0; i < nx; i++) {
        const x = x0 + i * cell;
        const d = x - spineX;
        const ad = Math.abs(d);
        const outer = smoothstep(260, 500, Math.abs(x));
        let h = 0;
        if (outer < 1) {
          const row = d < 0 ? left : right;
          const wild = smoothstep(clear, clear + 70, ad);
          h = base + bankHeight(row, ad) * smoothstep(-60, 40, s);
          h += noise.at(x / 95, s / 95) * lerp(0.55, 7, wild) * shore;
          h += noise.at(x / 36 + 9, s / 36) * lerp(0.13, 1.1, wild) * shore;
          const crag = smoothstep(row[0] + 34, row[0] + 85, ad);
          if (crag > 0) h += crag * (noise.ridged(x / 85, s / 85, 3) - 0.3) * 24 * shore * top;
          // Rock teeth stand along the ridge either side of the start, never in front of it.
          if (s < 30) h += noise.ridged(x / 34, s / 34, 2) * 11 * smoothstep(26, 60, ad) * smoothstep(30, -4, s) * smoothstep(-60, -10, s);
          for (const lip of active) h += lipHeight(lip, s, d);
        }
        if (outer > 0) h = lerp(h, this.range.height(x, s), outer);
        this.data[j * nx + i] = h;
      }
    }
  }

  private bakeSurface(noise: Noise2): void {
    const { cell, nx, ns, x0, s0 } = FIELD;
    const d = this.data;
    for (let j = 0; j < ns; j++) {
      const s = s0 + j * cell;
      const ju = Math.max(0, j - 1) * nx;
      const jd = Math.min(ns - 1, j + 1) * nx;
      const spineX = this.spine.x(s);
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        const il = Math.max(0, i - 1);
        const ir = Math.min(nx - 1, i + 1);
        const hx = (d[j * nx + ir] - d[j * nx + il]) / (cell * 2);
        const hs = (d[jd + i] - d[ju + i]) / (cell * 2);
        const inv = 1 / Math.sqrt(1 + hx * hx + hs * hs);
        const x = x0 + i * cell;
        const off = Math.abs(x - spineX);
        const wind = noise.at(x / 70, s / 110) + 0.25 * noise.at(x / 19, s / 34);
        const high = smoothstep(420, 780, d[k]);
        let mask = smoothstep(-0.1, 0.45, wind + high * 0.3 - 0.12) * 0.55;
        // Scoured ice only near the ridge line and well away from the clear line.
        mask += smoothstep(0.1, 0.5, wind) * high * smoothstep(40, 60, off) * 0.45;
        // Cheap hollow term: neighbours above this texel darken it.
        const k2 = nx * 3;
        const lap = (d[Math.max(0, k - 3)] + d[Math.min(d.length - 1, k + 3)] + d[Math.max(0, k - k2)] + d[Math.min(d.length - 1, k + k2)]) / 4 - d[k];
        const o = k * 4;
        this.surface[o] = clamp((-hx * inv * 0.5 + 0.5) * 255, 0, 255);
        this.surface[o + 1] = clamp((hs * inv * 0.5 + 0.5) * 255, 0, 255);
        this.surface[o + 2] = clamp(mask * 255, 0, 255);
        this.surface[o + 3] = clamp(255 - Math.max(0, lap) * 60, 90, 255);
      }
    }
  }

  /** Darkens the baked occlusion with a soft streak, used for distant tree shadows. */
  stampShade(x: number, s: number, dx: number, ds: number, length: number, width: number, strength: number): void {
    const { cell, nx, ns, x0, s0 } = FIELD;
    const reach = length + width;
    const i0 = Math.max(0, Math.floor((x - x0 - reach) / cell));
    const i1 = Math.min(nx - 1, Math.ceil((x - x0 + reach) / cell));
    const j0 = Math.max(0, Math.floor((s - s0 - reach) / cell));
    const j1 = Math.min(ns - 1, Math.ceil((s - s0 + reach) / cell));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const px = x0 + i * cell - x;
        const ps = s0 + j * cell - s;
        const t = clamp((px * dx + ps * ds) / length, 0, 1);
        const qx = px - dx * length * t;
        const qs = ps - ds * length * t;
        const f = 1 - (qx * qx + qs * qs) / (width * width);
        if (f <= 0) continue;
        const o = (j * nx + i) * 4 + 3;
        this.surface[o] = Math.max(70, this.surface[o] * (1 - strength * f * (1 - 0.6 * t)));
      }
    }
  }

  sample(x: number, z: number, out: GroundSample): GroundSample {
    const { cell, nx, ns, x0, s0 } = FIELD;
    const fx = clamp((x - x0) / cell, 1, nx - 2.001);
    const fs = clamp((-z - s0) / cell, 1, ns - 2.001);
    const i = Math.min(nx - 3, Math.floor(fx));
    const j = Math.min(ns - 3, Math.floor(fs));
    const t = fx - i;
    const u = fs - j;
    const t2 = t * t;
    const t3 = t2 * t;
    const u2 = u * u;
    const u3 = u2 * u;
    const wx0 = (1 - 3 * t + 3 * t2 - t3) / 6;
    const wx1 = (4 - 6 * t2 + 3 * t3) / 6;
    const wx2 = (1 + 3 * t + 3 * t2 - 3 * t3) / 6;
    const wx3 = t3 / 6;
    const dx0 = (-1 + 2 * t - t2) / 2;
    const dx1 = (-4 * t + 3 * t2) / 2;
    const dx2 = (1 + 2 * t - 3 * t2) / 2;
    const dx3 = t2 / 2;
    wu[0] = (1 - 3 * u + 3 * u2 - u3) / 6;
    wu[1] = (4 - 6 * u2 + 3 * u3) / 6;
    wu[2] = (1 + 3 * u + 3 * u2 - 3 * u3) / 6;
    wu[3] = u3 / 6;
    du[0] = (-1 + 2 * u - u2) / 2;
    du[1] = (-4 * u + 3 * u2) / 2;
    du[2] = (1 + 2 * u - 3 * u2) / 2;
    du[3] = u2 / 2;
    const d = this.data;
    let h = 0;
    let gx = 0;
    let gs = 0;
    for (let r = 0; r < 4; r++) {
      const o = (j - 1 + r) * nx + i - 1;
      const a = d[o];
      const b = d[o + 1];
      const c = d[o + 2];
      const e = d[o + 3];
      const row = a * wx0 + b * wx1 + c * wx2 + e * wx3;
      h += row * wu[r];
      gs += row * du[r];
      gx += (a * dx0 + b * dx1 + c * dx2 + e * dx3) * wu[r];
    }
    out.h = h;
    out.hx = gx / cell;
    out.hz = -gs / cell;
    return out;
  }

  height(x: number, z: number): number {
    return this.sample(x, z, this.scratch).h;
  }

  snowMask(x: number, z: number): number {
    const i = clamp(Math.round((x - FIELD.x0) / FIELD.cell), 0, FIELD.nx - 1);
    const j = clamp(Math.round((-z - FIELD.s0) / FIELD.cell), 0, FIELD.ns - 1);
    return this.surface[(j * FIELD.nx + i) * 4 + 2] / 255;
  }

  snowType(x: number, z: number): SnowType {
    const m = this.snowMask(x, z);
    return m > 0.72 ? 'ice' : m > 0.34 ? 'windpack' : 'powder';
  }
}
