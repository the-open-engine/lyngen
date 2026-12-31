import * as THREE from 'three';
import { Rng, clamp, lerp, smoothstep } from '../core/rng.ts';

const SIZE = 512;

/** Gradient noise that repeats after `px` by `py` cells over the unit square. */
function tileNoise(rng: Rng, px: number, py: number): (u: number, v: number) => number {
  const g = new Float32Array(px * py * 2);
  for (let i = 0; i < px * py; i++) {
    const a = rng.next() * Math.PI * 2;
    g[i * 2] = Math.cos(a) * 1.5;
    g[i * 2 + 1] = Math.sin(a) * 1.5;
  }
  return (u, v) => {
    const x = (u - Math.floor(u)) * px;
    const y = (v - Math.floor(v)) * py;
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const fx = x - xi;
    const fy = y - yi;
    const x0 = xi % px;
    const x1 = (xi + 1) % px;
    const y0 = (yi % py) * px;
    const y1 = ((yi + 1) % py) * px;
    const su = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
    const sv = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const a = g[(y0 + x0) * 2] * fx + g[(y0 + x0) * 2 + 1] * fy;
    const b = g[(y0 + x1) * 2] * (fx - 1) + g[(y0 + x1) * 2 + 1] * fy;
    const c = g[(y1 + x0) * 2] * fx + g[(y1 + x0) * 2 + 1] * (fy - 1);
    const d = g[(y1 + x1) * 2] * (fx - 1) + g[(y1 + x1) * 2 + 1] * (fy - 1);
    return lerp(lerp(a, b, su), lerp(c, d, su), sv);
  };
}

/** Packs a height tile as slope x, slope y, height, extra. */
function pack(h: Float32Array, extra: Float32Array, gain: number): THREE.DataTexture {
  const n = SIZE;
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    const up = ((y + n - 1) % n) * n;
    const dn = ((y + 1) % n) * n;
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      const dx = h[y * n + ((x + 1) % n)] - h[y * n + ((x + n - 1) % n)];
      const dy = h[dn + x] - h[up + x];
      data[i * 4] = clamp(127.5 + dx * gain, 0, 255);
      data[i * 4 + 1] = clamp(127.5 + dy * gain, 0, 255);
      data[i * 4 + 2] = clamp(h[i] * 255, 0, 255);
      data[i * 4 + 3] = clamp(extra[i] * 255, 0, 255);
    }
  }
  const tex = new THREE.DataTexture(data, n, n, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/** Wind-carved snow: sastrugi running along u, their flanks scalloped, over soft drifts and grain. */
export function snowTexture(): THREE.DataTexture {
  const n = SIZE;
  const rng = new Rng('lyngen/snow');
  const warp = tileNoise(rng, 5, 7);
  const patch = tileNoise(rng, 3, 5);
  const ridge = tileNoise(rng, 6, 15);
  const rib = tileNoise(rng, 15, 34);
  const drift = tileNoise(rng, 6, 8);
  const fine = tileNoise(rng, 64, 96);
  const h = new Float32Array(n * n);
  const grain = new Float32Array(n * n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const u = x / n;
      const v = y / n;
      const w = warp(u, v);
      const vv = v + w * 0.050;
      const uu = u + w * 0.05;
      const p = smoothstep(-0.35, 0.45, patch(u, v));
      // Steep lee side, long windward tail: the profile leans.
      const q = ridge(uu, vv);
      const r = 1 - Math.min(1, Math.sqrt(q * q + 0.006) * 1.6);
      const s = 1 - Math.min(1, Math.abs(rib(uu, vv + r * 0.006)) * 1.5);
      const i = y * n + x;
      h[i] = 0.30 + 0.26 * drift(u, v) + 0.21 * r * r * p + 0.060 * s * (0.2 + 0.8 * p) + 0.034 * fine(u, v);
      grain[i] = rng.next();
    }
  }
  return pack(h, grain, 1500);
}

/** Split, frost-shattered gabbro: flat tilted facets meeting in hard creases, at two sizes. */
export function rockTexture(): THREE.DataTexture {
  const n = SIZE;
  const rng = new Rng('lyngen/rock');
  const facets = (cells: number, tilt: number): Float32Array => {
    const c = new Float32Array(cells * cells * 5);
    for (let i = 0; i < cells * cells; i++) {
      c[i * 5] = rng.next();
      c[i * 5 + 1] = rng.next();
      c[i * 5 + 2] = rng.range(-tilt, tilt);
      c[i * 5 + 3] = rng.range(-tilt, tilt);
      c[i * 5 + 4] = rng.next();
    }
    const out = new Float32Array(n * n);
    let lo = 9;
    let hi = -9;
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const u = (x / n) * cells;
        const v = (y / n) * cells;
        const xi = Math.floor(u);
        const yi = Math.floor(v);
        // Upper envelope of leaning pyramids: always continuous, so facets meet in creases and never in drawn lines.
        let top = -9;
        for (let b = -1; b <= 1; b++) {
          for (let a = -1; a <= 1; a++) {
            const k = (((yi + b + cells) % cells) * cells + ((xi + a + cells) % cells)) * 5;
            const dx = u - (xi + a + c[k]);
            const dy = v - (yi + b + c[k + 1]);
            const turn = c[k + 2] * 3;
            const ex = Math.abs(dx + dy * turn);
            const ey = Math.abs(dy - dx * turn);
            const z = c[k + 4] * 0.55 + dx * c[k + 2] + dy * c[k + 3] - Math.max(ex * 1.15, ey * 0.62, (ex + ey) * 0.72);
            if (z > top) top = z;
          }
        }
        out[y * n + x] = top;
        lo = Math.min(lo, top);
        hi = Math.max(hi, top);
      }
    }
    for (let i = 0; i < out.length; i++) out[i] = (out[i] - lo) / (hi - lo);
    return out;
  };
  const big = facets(6, 0.40);
  const mid = facets(17, 0.40);
  const stain = tileNoise(rng, 6, 5);
  const grit = tileNoise(rng, 90, 90);
  const h = new Float32Array(n * n);
  const tone = new Float32Array(n * n);
  for (let i = 0; i < h.length; i++) {
    const u = (i % n) / n;
    const v = Math.floor(i / n) / n;
    h[i] = clamp(big[i] * 0.66 + mid[i] * 0.27 + 0.04 + grit(u, v) * 0.02, 0, 1);
    tone[i] = clamp(0.5 + 0.35 * stain(u, v) + 0.18 * (mid[i] - 0.4) + 0.12 * grit(u, v), 0, 1);
  }
  return pack(h, tone, 900);
}
