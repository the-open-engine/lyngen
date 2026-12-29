import type { Rng } from './rng';

export type Noise2 = (x: number, y: number) => number;     // seeded gradient noise, about [-1, 1]
export function makeNoise2(rng: Rng): Noise2 {
  const q = Array.from({ length: 256 }, (_, i) => i), p = new Uint8Array(512);
  for (let i = 255; i > 0; i--) { const j = (rng() * (i + 1)) | 0; [q[i], q[j]] = [q[j], q[i]]; }
  for (let i = 0; i < 512; i++) p[i] = q[i & 255];
  const gx = new Float64Array(256), gy = new Float64Array(256);
  for (let i = 0; i < 256; i++) { const a = (i / 256) * Math.PI * 2; gx[i] = Math.cos(a); gy[i] = Math.sin(a); }
  return (x, y) => {
    const X = Math.floor(x), Y = Math.floor(y), fx = x - X, fy = y - Y;
    const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10), v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const a = p[X & 255], b = p[(X + 1) & 255], y0 = Y & 255, y1 = (Y + 1) & 255;
    const A = p[a + y0], B = p[b + y0], C = p[a + y1], D = p[b + y1];
    const n00 = gx[A] * fx + gy[A] * fy, n10 = gx[B] * (fx - 1) + gy[B] * fy;
    const n01 = gx[C] * fx + gy[C] * (fy - 1), n11 = gx[D] * (fx - 1) + gy[D] * (fy - 1);
    const l = n00 + (n10 - n00) * u;
    return 1.5 * (l + (n01 + (n11 - n01) * u - l) * v);
  };
}
