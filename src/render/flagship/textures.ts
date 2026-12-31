import {
  ClampToEdgeWrapping, DataTexture, FloatType, LinearFilter, LinearMipmapLinearFilter, NearestFilter, RedFormat, RepeatWrapping, RGBAFormat, UnsignedByteType,
  type WebGLRenderer,
} from 'three';
import { clamp, smoothstep } from '../../core/math.ts';
import { stream } from '../../core/Rng.ts';

/** All textures are generated at boot; nothing is downloaded. */

type Field = (u: number, v: number) => number;

/** Tileable value noise with `cells` lattice points per tile. */
function tile(name: string, cells: number, cellsV = cells): Field {
  const r = stream('lyngen-textures', name);
  const t = Float32Array.from({ length: cells * cellsV }, () => r() * 2 - 1);
  return (u, v) => {
    const x = u * cells;
    const y = v * cellsV;
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = x - x0;
    const fy = y - y0;
    const a = ((x0 % cells) + cells) % cells;
    const b = (a + 1) % cells;
    const c = (((y0 % cellsV) + cellsV) % cellsV) * cells;
    const d = (c + cells) % (cells * cellsV);
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const top = t[c + a] + (t[c + b] - t[c + a]) * sx;
    return top + (t[d + a] + (t[d + b] - t[d + a]) * sx - top) * sy;
  };
}

function fbm(name: string, cells: number, octaves: number, cellsV = cells, gain = 0.5): Field {
  const n = Array.from({ length: octaves }, (_, i) => tile(`${name}${i}`, cells << i, cellsV << i));
  return (u, v) => {
    let s = 0;
    let a = 1;
    let w = 0;
    for (const f of n) {
      s += f(u, v) * a;
      w += a;
      a *= gain;
    }
    return s / w;
  };
}

/** Distance to the nearest and second-nearest tileable feature points. */
function cells(name: string, count: number): (u: number, v: number) => [number, number, number] {
  const r = stream('lyngen-textures', name);
  const p = Float32Array.from({ length: count * count * 2 }, () => r());
  const out: [number, number, number] = [0, 0, 0];
  return (u, v) => {
    const x = u * count;
    const y = v * count;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    let a = 9;
    let b = 9;
    for (let j = -1; j <= 1; j++) {
      for (let i = -1; i <= 1; i++) {
        const k = ((((iy + j) % count) + count) % count) * count + ((((ix + i) % count) + count) % count);
        const d = Math.hypot(ix + i + p[k * 2] - x, iy + j + p[k * 2 + 1] - y);
        if (d < a) {
          b = a;
          a = d;
          out[2] = k;
        } else if (d < b) b = d;
      }
    }
    out[0] = a;
    out[1] = b;
    return out;
  };
}

/** Live filtered textures and the anisotropy each deserves. */
const filtered = new Map<DataTexture, number>();

/**
 * Anisotropic filtering costs a software rasteriser a quarter of its frame, so live play there goes without.
 * Changes the sampler state in place: re-uploading every map on each switch would stall.
 */
export function setAnisotropy(renderer: WebGLRenderer, on: boolean): void {
  const gl = renderer.getContext();
  const ext = renderer.extensions.get('EXT_texture_filter_anisotropic') as { TEXTURE_MAX_ANISOTROPY_EXT: number } | null;
  if (!ext) return;
  for (const [t, full] of filtered) {
    const want = on ? full : 1;
    if (t.anisotropy === want) continue;
    t.anisotropy = want;
    const handle = (renderer.properties.get(t) as { __webglTexture?: WebGLTexture }).__webglTexture;
    if (!handle) continue;
    renderer.state.bindTexture(gl.TEXTURE_2D, handle);
    gl.texParameterf(gl.TEXTURE_2D, ext.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(want, renderer.capabilities.getMaxAnisotropy()));
  }
}

export function dataTexture(data: Uint8Array, w: number, h: number, repeat: boolean, aniso = 4): DataTexture {
  const t = new DataTexture(data, w, h, RGBAFormat, UnsignedByteType);
  t.wrapS = t.wrapT = repeat ? RepeatWrapping : ClampToEdgeWrapping;
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = aniso;
  t.needsUpdate = true;
  filtered.set(t, aniso);
  t.addEventListener('dispose', () => filtered.delete(t));
  return t;
}

export function heightTexture(data: Float32Array, w: number, h: number): DataTexture {
  const t = new DataTexture(data, w, h, RedFormat, FloatType);
  t.minFilter = t.magFilter = NearestFilter;
  t.wrapS = t.wrapT = ClampToEdgeWrapping;
  t.needsUpdate = true;
  return t;
}

const b8 = (v: number): number => Math.round(clamp(v, 0, 1) * 255);

/** R smooth fbm, G ridged fbm, B cell distance, A fine grain. */
export function noiseTexture(): DataTexture {
  const S = 256;
  const f = fbm('fbm', 4, 5);
  const r = fbm('ridge', 5, 4);
  const c = cells('cells', 10);
  const g = fbm('grain', 48, 2);
  const d = new Uint8Array(S * S * 4);
  for (let y = 0, i = 0; y < S; y++) {
    for (let x = 0; x < S; x++, i += 4) {
      const u = x / S;
      const v = y / S;
      d[i] = b8(0.5 + f(u, v) * 0.85);
      d[i + 1] = b8(1 - Math.abs(r(u, v)) * 2.4);
      d[i + 2] = b8(c(u, v)[0]);
      d[i + 3] = b8(0.5 + g(u, v) * 0.7);
    }
  }
  return dataTexture(d, S, S, true);
}

/** Central-difference slopes of a tileable height field, scaled to fill the 8-bit range. */
function slopes(H: Float32Array, S: number, gain: number, out: Uint8Array, channel: number): void {
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const dx = H[y * S + ((x + 1) % S)] - H[y * S + ((x + S - 1) % S)];
      const dy = H[((y + 1) % S) * S + x] - H[((y + S - 1) % S) * S + x];
      out[i * 4 + channel] = b8(0.5 - dx * gain);
      out[i * 4 + channel + 1] = b8(0.5 - dy * gain);
    }
  }
}

/** RG: wind-carved sastrugi slopes. BA: soft powder lumps. */
export function snowTexture(): DataTexture {
  const S = 512;
  const long = fbm('sastrugi', 3, 5, 11, 0.56);
  const warp = fbm('warp', 3, 4);
  const mask = fbm('mask', 3, 3);
  const lumps = fbm('lumps', 7, 5, 7, 0.58);
  const A = new Float32Array(S * S);
  const B = new Float32Array(S * S);
  for (let y = 0, i = 0; y < S; y++) {
    for (let x = 0; x < S; x++, i++) {
      const u = x / S;
      const v = y / S;
      const w = warp(u, v) * 0.11;
      // Sharp windward lip, long lee tail, in broken patches.
      const n = long(u + w * 0.6, v + w);
      const lip = Math.pow(clamp(0.5 + n * 1.1, 0, 1), 2.2);
      A[i] = lip * (0.35 + 0.65 * smoothstep(-0.25, 0.3, mask(u, v))) + n * 0.12;
      B[i] = lumps(u + w * 0.3, v) * 0.62;
    }
  }
  const out = new Uint8Array(S * S * 4);
  slopes(A, S, 6.5, out, 0);
  slopes(B, S, 5.5, out, 2);
  return dataTexture(out, S, S, true, 8);
}

/** Tileable cells that each hold one random tilt: hewn facets instead of drawn cracks. */
function facetField(name: string, count: number): (u: number, v: number, out: Float32Array) => void {
  const near = cells(name, count);
  const r = stream('lyngen-textures', `${name}tilt`);
  const tilt = Float32Array.from({ length: 4096 }, () => r() * 2 - 1);
  return (u, v, out) => {
    const [a, b, id] = near(u, v);
    out[0] = tilt[(id * 2) % 4096];
    out[1] = tilt[(id * 2 + 1) % 4096];
    out[2] = smoothstep(0, 0.22, b - a);
    out[3] = tilt[(id * 7 + 3) % 4096];
  };
}

/** RG: faceted rock slopes. B: crevice occlusion. A: mineral variation. */
export function rockTexture(): DataTexture {
  const S = 512;
  const layers: [ReturnType<typeof facetField>, number][] = [[facetField('slabs', 5), 0.42], [facetField('blocks', 12), 0.34], [facetField('chips', 29), 0.24]];
  const n = fbm('rough', 9, 5);
  const wx = fbm('rockwarpx', 5, 4);
  const wy = fbm('rockwarpy', 5, 4);
  const vein = fbm('vein', 3, 5);
  const H = new Float32Array(S * S);
  const out = new Uint8Array(S * S * 4);
  const f = new Float32Array(4);
  const base = new Float32Array(S * S * 2);
  for (let y = 0, i = 0; y < S; y++) {
    for (let x = 0; x < S; x++, i++) {
      const u = x / S;
      const v = y / S;
      const a = wx(u, v) * 0.07;
      const b = wy(u, v) * 0.07;
      let cav = 1;
      let tone = 0;
      for (const [field, weight] of layers) {
        // Blocks are longer along the bedding than across it.
        field(u + a, v + b, f);
        base[i * 2] += f[0] * weight * 0.8;
        base[i * 2 + 1] += f[1] * weight;
        cav *= 1 - (1 - f[2]) * weight * 0.8;
        tone += f[3] * weight;
      }
      H[i] = n(u, v) * 0.42;
      out[i * 4 + 2] = b8(0.16 + 0.80 * cav + n(u, v) * 0.18);
      out[i * 4 + 3] = b8(0.5 + vein(u, v) * 0.6 + tone * 0.22);
    }
  }
  slopes(H, S, 3.6, out, 0);
  for (let i = 0; i < S * S; i++) {
    out[i * 4] = clamp(out[i * 4] + base[i * 2] * 118, 0, 255);
    out[i * 4 + 1] = clamp(out[i * 4 + 1] + base[i * 2 + 1] * 118, 0, 255);
  }
  return dataTexture(out, S, S, true, 8);
}

/** Atlas columns: spruce bough, birch twigs, then a two-column skirt of hanging boughs. */
export const ATLAS = { bough: [0.004, 0.246], twig: [0.254, 0.496], skirt: [0.504, 0.996] } as const;

/** R coverage, G snow, B shade. Drawn once on a detached canvas. */
export function foliageTexture(): DataTexture {
  const C = 256;
  const W = C * 4;
  const H = 512;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, W, H);
  g.lineCap = 'round';
  const r = stream('lyngen-textures', 'foliage');
  const line = (x0: number, y0: number, x1: number, y1: number, w: number, snow: number, shade: number): void => {
    g.strokeStyle = `rgb(255,${b8(snow)},${b8(shade)})`;
    g.lineWidth = w;
    g.beginPath();
    g.moveTo(x0, y0);
    g.lineTo(x1, y1);
    g.stroke();
  };
  const clip = (x: number, w: number): void => {
    g.save();
    g.beginPath();
    g.rect(x + 1, 0, w - 2, H);
    g.clip();
  };
  /** A twig of needles from (x, y) toward `angle`. */
  const spray = (x: number, y: number, angle: number, len: number, snowy: number): void => {
    const n = Math.max(5, Math.round(len / 3));
    for (let i = 0; i < n; i++) {
      const t = i / n;
      const px = x + Math.cos(angle) * len * t;
      const py = y + Math.sin(angle) * len * t + t * t * len * 0.1;
      const nl = (13 - 7 * t) * (0.75 + r() * 0.5);
      for (const side of [-1, 1]) {
        const a = angle + side * (0.6 + r() * 0.35);
        line(px, py, px + Math.cos(a) * nl, py + Math.sin(a) * nl, 2.3, r() < snowy ? 0.55 + r() * 0.45 : 0, 0.35 + 0.65 * t * (0.6 + r() * 0.4));
      }
    }
    line(x, y, x + Math.cos(angle) * len, y + Math.sin(angle) * len + len * 0.1, 2.6, 0, 0.2);
  };

  // Bough: base at the bottom of the tile, tip at the top.
  clip(0, C);
  for (let i = 0; i < 30; i++) {
    const t = i / 30;
    const y = H - 12 - t * (H - 40);
    const len = 112 * Math.pow(1 - t, 0.75) * smoothstep(-0.12, 0.2, t) + 12;
    for (const side of [-1, 1]) spray(C / 2, y, -Math.PI / 2 + side * (0.95 - t * 0.3 + r() * 0.2), len * (0.8 + r() * 0.3), 0.24);
  }
  for (let i = 0; i < 26; i++) {
    const t = r();
    const y = H - 20 - t * (H - 70);
    const span = 78 * (1 - t) + 8;
    g.fillStyle = `rgb(255,255,${b8(0.75 + r() * 0.25)})`;
    g.beginPath();
    g.ellipse(C / 2 + (r() - 0.5) * span * 1.5, y, 7 + r() * 11 * (1.2 - t), 5 + r() * 9, r() * 3, 0, 7);
    g.fill();
  }
  line(C / 2, H, C / 2, 26, 5, 0.1, 0.15);
  g.restore();

  // Birch: fine frosted twigs that fork again and again.
  clip(C, C);
  const twig = (x: number, y: number, a: number, len: number, w: number, depth: number): void => {
    const x1 = x + Math.cos(a) * len;
    const y1 = y + Math.sin(a) * len;
    line(x, y, x1, y1, w, depth > 1 ? 0.12 + 0.35 * r() : 0.35 + 0.65 * r(), 0.3 + 0.17 * (4 - depth));
    if (depth === 0) return;
    const kids = r() < 0.55 ? 2 : 3;
    for (let k = 0; k < kids; k++) twig(x1, y1, a + (k - (kids - 1) / 2) * 0.62 + (r() - 0.5) * 0.5, len * (0.66 + r() * 0.2), Math.max(1.6, w * 0.7), depth - 1);
    if (depth > 1) twig(x + (x1 - x) * 0.55, y + (y1 - y) * 0.55, a + (r() < 0.5 ? -1 : 1) * (0.55 + r() * 0.4), len * 0.6, Math.max(1.6, w * 0.6), depth - 2);
  };
  for (const a of [-0.42, 0.02, 0.44]) twig(C * 1.5, H - 2, -Math.PI / 2 + a, 128, 4.8, 4);
  g.restore();

  // Skirt: overlapping hanging boughs at uneven heights, dense above and ragged at the hem.
  clip(C * 2, C * 2);
  g.fillStyle = `rgb(255,0,${b8(0.10)})`;
  g.fillRect(C * 2, 0, C * 2, 190);
  const boughs = Array.from({ length: 58 }, () => ({ x: C * 2 + r() * C * 2, y: Math.pow(r(), 0.9) * 330 - 30 })).sort((p, q) => q.y - p.y);
  for (const p of boughs) {
    const len = 105 + r() * 75;
    const lean = (r() - 0.5) * 0.5;
    const shade = r();
    for (let k = 0; k < 6; k++) {
      const t = k / 6;
      for (const side of [-1, 1]) spray(p.x + Math.sin(lean) * len * t, p.y + len * t, Math.PI / 2 + lean + side * (0.95 - t * 0.55), (1 - t * 0.6) * 40, 0.10 + 0.12 * shade);
    }
    spray(p.x, p.y, Math.PI / 2 + lean, len, 0.12);
    if (r() < 0.72) {
      g.fillStyle = `rgb(255,255,${b8(0.75 + r() * 0.25)})`;
      for (let k = 0; k < 3; k++) {
        const t = r() * 0.55;
        g.beginPath();
        g.ellipse(p.x + Math.sin(lean) * len * t + (r() - 0.5) * 22, p.y + len * t, 6 + r() * 11, 7 + r() * 14, lean, 0, 7);
        g.fill();
      }
    }
  }
  g.restore();

  // Rows are flipped so v = 0 is the bottom of the drawing.
  const src = g.getImageData(0, 0, W, H).data;
  const out = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) out.set(src.subarray((H - 1 - y) * W * 4, (H - y) * W * 4), y * W * 4);
  return dataTexture(out, W, H, false, 4);
}
