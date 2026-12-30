import type { Mountain } from './mountain';

/** Highest ground across the mountain, left to right, normalised to 0..1 on both axes. */
export function makeFarProfile(m: Mountain): [number, number][] {
  const out: [number, number][] = [], N = 64;
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i <= N; i++) {
    const x = -420 + (840 * i) / N;
    let y = -Infinity;
    for (let d = -40; d <= 560; d += 40) y = Math.max(y, m.height(x, -d) + d * 0.30);         // lower shoulders count a little, as they do to the eye
    lo = Math.min(lo, y); hi = Math.max(hi, y);
    out.push([i / N, y]);
  }
  return out.map(([x, y]) => [x, (y - lo) / Math.max(1, hi - lo)]);
}

/** Elevation down the main line, 0..1 against distance 0..1. */
export function descentProfile(m: Mountain, height: (x: number, z: number) => number, end: number): [number, number][] {
  const out: [number, number][] = [], N = 48;
  for (let i = 0; i <= N; i++) { const d = (end * i) / N; out.push([i / N, height(m.lineX(d), -d) / m.top]); }
  return out;
}
