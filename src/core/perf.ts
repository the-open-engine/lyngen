import type { WebGLRenderer } from 'three';

const SIZE = 240;

/** CPU tick ring buffer plus the last frame's renderer counters. */
export class Perf {
  private ring = new Float64Array(SIZE);
  private n = 0;
  last = 0;
  readonly render = { calls: 0, triangles: 0, geometries: 0, textures: 0 };

  push(ms: number): void { this.last = ms; this.ring[this.n++ % SIZE] = ms; }

  captureRender(info: WebGLRenderer['info']): void {
    this.render.calls = info.render.calls;
    this.render.triangles = info.render.triangles;
    this.render.geometries = info.memory.geometries;
    this.render.textures = info.memory.textures;
  }

  summary(): { last: number; avg: number; p95: number } {
    const count = Math.min(this.n, SIZE);
    if (!count) return { last: 0, avg: 0, p95: 0 };
    const a = Array.from(this.ring.subarray(0, count)).sort((x, y) => x - y);
    const round = (x: number) => Math.round(x * 1000) / 1000;
    return { last: round(this.last), avg: round(a.reduce((s, x) => s + x, 0) / count), p95: round(a[Math.min(count - 1, Math.floor(count * 0.95))]) };
  }
}
