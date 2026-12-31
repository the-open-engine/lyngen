/** 120 Hz accumulator and tick statistics. */
export const STEP = 1 / 120;
const MAX_FRAME = 0.25;
const WINDOW = 240;

export class Clock {
  private acc = 0;
  private readonly ticks = new Float32Array(WINDOW);
  private readonly sorted = new Float32Array(WINDOW);
  private count = 0;
  private lastTick = 0;

  /** Adds real time and returns how many fixed steps to run. */
  advance(dt: number): number {
    this.acc += Math.min(Math.max(dt, 0), MAX_FRAME);
    const n = Math.floor(this.acc / STEP + 1e-6);
    this.acc = Math.max(0, this.acc - n * STEP);
    return n;
  }

  get alpha(): number {
    return this.acc / STEP;
  }

  reset(): void {
    this.acc = 0;
  }

  recordTick(ms: number): void {
    this.ticks[this.count % WINDOW] = ms;
    this.count++;
    this.lastTick = ms;
  }

  stats(): { last: number; avg: number; p95: number } {
    const n = Math.min(this.count, WINDOW);
    if (n === 0) return { last: 0, avg: 0, p95: 0 };
    let sum = 0;
    for (let i = 0; i < n; i++) {
      sum += this.ticks[i];
      this.sorted[i] = this.ticks[i];
    }
    const view = this.sorted.subarray(0, n).sort();
    const r = (v: number): number => Math.round(v * 1000) / 1000;
    return { last: r(this.lastTick), avg: r(sum / n), p95: r(view[Math.min(n - 1, Math.floor(n * 0.95))]) };
  }
}
