import type { Collider } from '../world/Placement.ts';
import { GRID_S, S_MIN, X_MIN } from '../world/CourseSpec.ts';
import { T } from './tuning.ts';
import type { Body } from './SkiPhysics.ts';

const CELL = 8;
const COLS = 64;
const ROWS = Math.ceil(GRID_S / CELL);
const MARGIN = 3.2;
const NO_HITS: readonly number[] = [];

export interface Hit {
  index: number;
  nx: number;
  nz: number;
  depth: number;
  /** Speed into the surface along the contact normal. */
  closing: number;
  /** Both crash conditions met: hard closing speed and a near-centre hit. */
  solid: boolean;
}

/** Spatial hash over static hazards with near-miss detection. No allocation per step. */
export class Colliders {
  readonly list: readonly Collider[];
  private readonly cells: (number[] | undefined)[] = [];
  private readonly paid: Uint8Array;
  private readonly wasAbove: Uint8Array;
  /** Fence panels already smashed this run. They no longer touch anything. */
  private readonly broken: Uint8Array;
  readonly hit: Hit = { index: -1, nx: 0, nz: 0, depth: 0, closing: 0, solid: false };
  /** Hazards passed closely this step: index and side (-1 left, +1 right). */
  readonly near: { count: number; side: number; cleared: boolean } = { count: 0, side: 0, cleared: false };
  branch = -1;

  constructor(list: readonly Collider[]) {
    this.list = list;
    this.paid = new Uint8Array(list.length);
    this.wasAbove = new Uint8Array(list.length);
    this.broken = new Uint8Array(list.length);
    list.forEach((c, i) => {
      const reach = Math.max(c.r, c.soft) + MARGIN;
      const c0 = Math.max(0, Math.floor((c.x - reach - X_MIN) / CELL));
      const c1 = Math.min(COLS - 1, Math.floor((c.x + reach - X_MIN) / CELL));
      const r0 = Math.max(0, Math.floor((-c.z - reach - S_MIN) / CELL));
      const r1 = Math.min(ROWS - 1, Math.floor((-c.z + reach - S_MIN) / CELL));
      for (let r = r0; r <= r1; r++) for (let k = c0; k <= c1; k++) (this.cells[r * COLS + k] ??= []).push(i);
    });
  }

  reset(): void {
    this.paid.fill(0);
    this.wasAbove.fill(0);
    this.broken.fill(0);
  }

  /** Takes a hazard out of play until the next run. */
  smash(i: number): void {
    this.broken[i] = 1;
  }

  at(x: number, z: number): readonly number[] {
    const c = Math.floor((x - X_MIN) / CELL);
    const r = Math.floor((-z - S_MIN) / CELL);
    return c < 0 || c >= COLS || r < 0 ? NO_HITS : this.cells[r * COLS + c] ?? NO_HITS;
  }

  /** Distance from a point to a hazard surface; fills nx/nz with the outward normal. */
  private separation(c: Collider, x: number, z: number): number {
    const h = this.hit;
    const dx = x - c.x;
    const dz = z - c.z;
    if (c.hx === 0) {
      const d = Math.hypot(dx, dz) || 1e-4;
      h.nx = dx / d;
      h.nz = dz / d;
      return d - c.r;
    }
    const lx = dx * c.cos - dz * c.sin;
    const lz = dx * c.sin + dz * c.cos;
    const px = Math.max(-c.hx, Math.min(c.hx, lx));
    const pz = Math.max(-c.hz, Math.min(c.hz, lz));
    let ox = lx - px;
    let oz = lz - pz;
    let d = Math.hypot(ox, oz);
    if (d < 1e-5) {
      const ex = c.hx - Math.abs(lx);
      const ez = c.hz - Math.abs(lz);
      ox = ex < ez ? Math.sign(lx) || 1 : 0;
      oz = ex < ez ? 0 : Math.sign(lz) || 1;
      d = -Math.min(ex, ez);
    } else {
      ox /= d;
      oz /= d;
    }
    h.nx = ox * c.cos + oz * c.sin;
    h.nz = -ox * c.sin + oz * c.cos;
    return d;
  }

  /** Tests the moved body. Returns true on hard contact (details in `hit`). */
  test(b: Body, px: number, pz: number): boolean {
    this.near.count = 0;
    this.branch = -1;
    const ids = this.at(b.x, b.z);
    const hs = Math.hypot(b.vx, b.vz);
    for (let k = 0; k < ids.length; k++) {
      const i = ids[k];
      if (this.broken[i] === 1) continue;
      const c = this.list[i];
      const above = b.y > c.top - 0.05;
      const gap = this.separation(c, b.x, b.z) - T.skierRadius;
      if (gap < 0 && !above) {
        const h = this.hit;
        h.index = i;
        h.depth = -gap;
        h.closing = -(b.vx * h.nx + b.vz * h.nz);
        h.solid = this.isSolid(c, b, hs) && this.wasAbove[i] === 0;
        this.paid[i] = 1;
        return true;
      }
      this.wasAbove[i] = above && gap < 0.6 ? 1 : 0;
      if (c.soft > 0 && gap < c.soft - c.r && b.y < c.top - 1) this.branch = i;
      if (this.paid[i] === 0 && hs > T.nearSpeed) this.checkPass(i, c, b, px, pz, gap, above);
    }
    return false;
  }

  private checkPass(i: number, c: Collider, b: Body, px: number, pz: number, gap: number, above: boolean): void {
    if (gap > T.nearGap || b.y > c.top + 2.5) return;
    const now = b.vx * (b.x - c.x) + b.vz * (b.z - c.z);
    const was = b.vx * (px - c.x) + b.vz * (pz - c.z);
    if (was > 0 || now <= 0) return;
    if (c.kind === 'structure' && !above && gap > 0.9) return;
    this.paid[i] = 1;
    this.near.count++;
    // side = sign of (right vector · to-hazard); right of (vx,vz) is (-vz,vx).
    this.near.side = Math.sign(-b.vz * (c.x - b.x) + b.vx * (c.z - b.z)) || 1;
    this.near.cleared = above;
  }

  private isSolid(c: Collider, b: Body, hs: number): boolean {
    const h = this.hit;
    if (h.closing < T.crashClosing || hs < 1) return false;
    if (c.hx > 0) return h.closing > hs * 0.6;
    const offset = Math.abs((b.vx * (c.z - b.z) - b.vz * (c.x - b.x)) / hs);
    return offset <= T.crashCentre * (c.r + T.skierRadius);
  }

  /** Clear distance along a heading, up to `max`, for choosing a recovery direction. */
  clearance(x: number, z: number, heading: number, max: number): number {
    const dx = Math.sin(heading);
    const dz = -Math.cos(heading);
    for (let d = 1.5; d < max; d += 1.5) {
      const ax = x + dx * d;
      const az = z + dz * d;
      for (const i of this.at(ax, az)) if (this.broken[i] === 0 && this.separation(this.list[i], ax, az) < 1.1) return d;
    }
    return max;
  }
}
