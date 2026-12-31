import type * as THREE from 'three';

/** Rolling JS frame cost and the last frame's renderer counters. */
export class PerfStats {
  readonly render = { calls: 0, triangles: 0, geometries: 0, textures: 0 };
  private readonly ring = new Float32Array(240);
  private count = 0;
  private head = 0;
  private last = 0;
  private skip = 10;

  /** Build and warm-up frames would hide the steady cost, so they are left out. */
  reset(): void {
    this.count = 0;
    this.head = 0;
    this.skip = 10;
  }

  tick(ms: number): void {
    this.last = ms;
    if (this.skip > 0) {
      this.skip--;
      return;
    }
    this.ring[this.head] = ms;
    this.head = (this.head + 1) % this.ring.length;
    this.count = Math.min(this.ring.length, this.count + 1);
  }

  snapshot(info: THREE.WebGLInfo): void {
    this.render.calls = info.render.calls;
    this.render.triangles = info.render.triangles;
    this.render.geometries = info.memory.geometries;
    this.render.textures = info.memory.textures;
  }

  summary(): { last: number; avg: number; p95: number } {
    const r = (v: number): number => Math.round(v * 100) / 100;
    if (this.count === 0) return { last: r(this.last), avg: r(this.last), p95: r(this.last) };
    const sorted = Array.from(this.ring.subarray(0, this.count)).sort((a, b) => a - b);
    const avg = sorted.reduce((s, v) => s + v, 0) / sorted.length;
    return { last: r(this.last), avg: r(avg), p95: r(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]) };
  }
}
