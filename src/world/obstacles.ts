export type ObstacleKind = 'spruce' | 'birch' | 'boulder' | 'building';
export interface Obstacle { x: number; z: number; r: number; kind: ObstacleKind }

const CELL = 8;
const key = (i: number, j: number) => (i + 512) * 4096 + (j + 2048);

/** Spatial hash of vertical cylinders. Pure data, shared by collision, recovery and placement. */
export class ObstacleField {
  readonly all: Obstacle[] = [];
  private cells = new Map<number, Obstacle[]>();
  private maxR = 0;

  add(o: Obstacle): void {
    this.all.push(o);
    this.maxR = Math.max(this.maxR, o.r);
    const k = key(Math.floor(o.x / CELL), Math.floor(o.z / CELL)), c = this.cells.get(k);
    if (c) c.push(o); else this.cells.set(k, [o]);
  }

  private visitCell(k: number, fn: (o: Obstacle) => boolean | void): boolean {
    const c = this.cells.get(k);
    if (!c) return false;
    for (let n = 0; n < c.length; n++) if (fn(c[n]) === true) return true;
    return false;
  }

  /** Calls fn for each obstacle whose edge may lie within `reach` of the point. Stops early when fn returns true. */
  near(x: number, z: number, reach: number, fn: (o: Obstacle) => boolean | void): boolean {
    const span = Math.ceil((reach + this.maxR) / CELL), ci = Math.floor(x / CELL), cj = Math.floor(z / CELL);
    for (let i = ci - span; i <= ci + span; i++) {
      for (let j = cj - span; j <= cj + span; j++) {
        if (this.visitCell(key(i, j), fn)) return true;
      }
    }
    return false;
  }

  /** True when no obstacle edge is closer than `gap`. */
  isClear(x: number, z: number, gap: number): boolean {
    return !this.near(x, z, gap, o => Math.hypot(o.x - x, o.z - z) < o.r + gap);
  }
}
