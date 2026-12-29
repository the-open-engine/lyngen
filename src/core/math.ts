export const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
export const smooth = (a: number, b: number, x: number) => { x = clamp((x - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); };
/** Monotone cubic interpolation: no overshoot, so the fall line never reverses between control points. */
export function pchip(xs: number[], ys: number[]): (x: number) => number {
  const n = xs.length, h: number[] = [], s: number[] = [], m: number[] = [];
  for (let i = 0; i < n - 1; i++) { h[i] = xs[i + 1] - xs[i]; s[i] = (ys[i + 1] - ys[i]) / h[i]; }
  m[0] = s[0]; m[n - 1] = s[n - 2];
  for (let i = 1; i < n - 1; i++) {
    const a = 2 * h[i] + h[i - 1], b = h[i] + 2 * h[i - 1];
    m[i] = s[i - 1] * s[i] <= 0 ? 0 : (a + b) / (a / s[i - 1] + b / s[i]);
  }
  return x => {
    if (x <= xs[0]) return ys[0] + m[0] * (x - xs[0]);
    if (x >= xs[n - 1]) return ys[n - 1] + m[n - 1] * (x - xs[n - 1]);
    let i = 0; while (x > xs[i + 1]) i++;
    const t = (x - xs[i]) / h[i], t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h[i] * m[i]
         + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h[i] * m[i + 1];
  };
}

export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const DEG = Math.PI / 180;
/** Shortest signed angle from b to a. */
export const angleDiff = (a: number, b: number) => {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
};

/** Second-order spring, solved implicitly so it stays stable at very long frame times. */
export class Spring {
  v = 0;
  constructor(public x: number, private omega: number, private zeta = 1) {}
  reset(x: number): void { this.x = x; this.v = 0; }
  setRate(omega: number): void { this.omega = omega; }
  step(target: number, dt: number): number {
    const w = this.omega, f = 1 + 2 * dt * this.zeta * w, k = dt * w * w, det = 1 / (f + dt * k);
    const x = (f * this.x + dt * this.v + dt * k * target) * det;
    this.v = (this.v + k * (target - this.x)) * det;
    this.x = x;
    return x;
  }
}
