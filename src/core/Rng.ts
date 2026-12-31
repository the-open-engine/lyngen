/** String hash + named seeded streams. The only source of randomness in world/sim code. */
export type Rand = () => number;

export function hashString(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 2246822507);
  h ^= h >>> 13;
  h = Math.imul(h, 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Each named stream is independent, so changing one system never reshuffles another. */
export function stream(seed: string, name: string): Rand {
  let a = hashString(`${seed}::${name}`);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const range = (r: Rand, lo: number, hi: number): number => lo + (hi - lo) * r();

/** Smooth value noise in [-1, 1], tiled every 256 cells. */
export function makeNoise(rand: Rand): (x: number, y: number) => number {
  const table = new Float32Array(65536);
  for (let i = 0; i < table.length; i++) table[i] = rand() * 2 - 1;
  return (x, y) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
    const v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const x0 = ix & 255;
    const x1 = (ix + 1) & 255;
    const y0 = (iy & 255) << 8;
    const y1 = ((iy + 1) & 255) << 8;
    const a = table[y0 | x0];
    const c = table[y1 | x0];
    const top = a + (table[y0 | x1] - a) * u;
    const bot = c + (table[y1 | x1] - c) * u;
    return top + (bot - top) * v;
  };
}
