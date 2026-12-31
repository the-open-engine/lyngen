/** Seeded randomness: xmur3 string hash feeding sfc32. */
export function hashSeed(str: string): () => number {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (h ^= h >>> 16) >>> 0;
  };
}

export class Rng {
  private readonly key: string;
  private a: number;
  private b: number;
  private c: number;
  private d: number;

  constructor(key: string) {
    this.key = key;
    const h = hashSeed(key);
    this.a = h();
    this.b = h();
    this.c = h();
    this.d = h();
    for (let i = 0; i < 12; i++) this.next();
  }

  /** Independent stream, so changing one generator stage never reshuffles another. */
  fork(name: string): Rng {
    return new Rng(`${this.key}/${name}`);
  }

  next(): number {
    const t = (((this.a + this.b) | 0) + this.d) | 0;
    this.d = (this.d + 1) | 0;
    this.a = this.b ^ (this.b >>> 9);
    this.b = (this.c + (this.c << 3)) | 0;
    this.c = (this.c << 21) | (this.c >>> 11);
    this.c = (this.c + t) | 0;
    return (t >>> 0) / 4294967296;
  }

  range(lo: number, hi: number): number {
    return lo + (hi - lo) * this.next();
  }

  sign(): number {
    return this.next() < 0.5 ? -1 : 1;
  }
}

/** 2D gradient noise in about [-1, 1] with a seeded permutation. */
export class Noise2 {
  private readonly perm = new Uint8Array(512);
  private readonly gx = new Float32Array(256);
  private readonly gy = new Float32Array(256);

  constructor(rng: Rng) {
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) {
      p[i] = i;
      const a = rng.next() * Math.PI * 2;
      this.gx[i] = Math.cos(a) * 1.5;
      this.gy[i] = Math.sin(a) * 1.5;
    }
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(rng.next() * (i + 1));
      const t = p[i];
      p[i] = p[j];
      p[j] = t;
    }
    for (let i = 0; i < 512; i++) this.perm[i] = p[i & 255];
  }

  at(x: number, y: number): number {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const fx = x - xi;
    const fy = y - yi;
    const X = xi & 255;
    const Y = yi & 255;
    const { perm, gx, gy } = this;
    const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
    const v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const a = perm[perm[X] + Y];
    const b = perm[perm[X + 1] + Y];
    const c = perm[perm[X] + Y + 1];
    const d = perm[perm[X + 1] + Y + 1];
    const n00 = gx[a] * fx + gy[a] * fy;
    const n10 = gx[b] * (fx - 1) + gy[b] * fy;
    const n01 = gx[c] * fx + gy[c] * (fy - 1);
    const n11 = gx[d] * (fx - 1) + gy[d] * (fy - 1);
    const n0 = n00 + (n10 - n00) * u;
    const n1 = n01 + (n11 - n01) * u;
    return n0 + (n1 - n0) * v;
  }

  /** Value and both slopes of the last atD() call. */
  v = 0;
  dx = 0;
  dy = 0;

  /** Same noise as at(), also leaving its analytic slopes in dx and dy. */
  atD(x: number, y: number): number {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const fx = x - xi;
    const fy = y - yi;
    const X = xi & 255;
    const Y = yi & 255;
    const { perm, gx, gy } = this;
    const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
    const v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const du = 30 * fx * fx * (fx * (fx - 2) + 1);
    const dv = 30 * fy * fy * (fy * (fy - 2) + 1);
    const a = perm[perm[X] + Y];
    const b = perm[perm[X + 1] + Y];
    const c = perm[perm[X] + Y + 1];
    const d = perm[perm[X + 1] + Y + 1];
    const n00 = gx[a] * fx + gy[a] * fy;
    const n10 = gx[b] * (fx - 1) + gy[b] * fy;
    const n01 = gx[c] * fx + gy[c] * (fy - 1);
    const n11 = gx[d] * (fx - 1) + gy[d] * (fy - 1);
    const k = n00 - n10 - n01 + n11;
    this.v = n00 + (n10 - n00) * u + (n01 - n00) * v + k * u * v;
    this.dx = gx[a] + (gx[b] - gx[a]) * u + (gx[c] - gx[a]) * v + (gx[a] - gx[b] - gx[c] + gx[d]) * u * v + du * (n10 - n00 + k * v);
    this.dy = gy[a] + (gy[b] - gy[a]) * u + (gy[c] - gy[a]) * v + (gy[a] - gy[b] - gy[c] + gy[d]) * u * v + dv * (n01 - n00 + k * u);
    return this.v;
  }

  /**
   * Glaciated relief in about [0, 1]. Creases become arêtes, and detail fades where the ground is already
   * steep, so faces stay clean while ridges and valley floors break up, as erosion leaves them.
   */
  alpine(x: number, y: number, octaves: number): number {
    let sum = 0;
    let norm = 0;
    let amp = 1;
    let steep = 0;
    let weight = 1;
    for (let i = 0; i < octaves; i++) {
      const n = this.atD(x, y);
      const s = Math.sqrt(n * n + (i < 2 ? 0.0006 : 0.003));
      const r = Math.max(0, 1 - 1.3 * s);
      sum += (amp * r * weight) / (1 + steep);
      steep += (this.dx * this.dx + this.dy * this.dy) * amp * amp * 0.085;
      norm += amp;
      weight = 0.35 + 0.65 * r;
      const nx = x * 1.62 - y * 1.21 + 5.3;
      y = x * 1.21 + y * 1.62 + 11.9;
      x = nx;
      amp *= 0.47;
    }
    return sum / norm;
  }

  fbm(x: number, y: number, octaves: number): number {
    let sum = 0;
    let amp = 0.5;
    for (let i = 0; i < octaves; i++) {
      sum += amp * this.at(x, y);
      x = x * 2.03 + 17.1;
      y = y * 2.03 - 9.7;
      amp *= 0.5;
    }
    return sum;
  }

  /** Sharp-crested noise in [0, 1], for alpine skylines. */
  ridged(x: number, y: number, octaves: number): number {
    let sum = 0;
    let amp = 0.5;
    let prev = 1;
    let norm = 0;
    for (let i = 0; i < octaves; i++) {
      const r = 1 - Math.min(1, Math.abs(this.at(x, y)) * 1.35);
      const n = r * r * prev;
      sum += n * amp;
      norm += amp;
      prev = Math.min(1, n * 1.6 + 0.15);
      x = x * 2.07 + 5.3;
      y = y * 2.07 + 11.9;
      amp *= 0.5;
    }
    return sum / norm;
  }
}

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smoothstep = (a: number, b: number, v: number): number => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** Frame-rate independent smoothing factor. */
export const damp = (rate: number, dt: number): number => 1 - Math.exp(-rate * dt);
export const wrapAngle = (a: number): number => {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
};
