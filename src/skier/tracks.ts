import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Mesh, Vector3 } from 'three';
import type { ResourceScope } from '../core/scope';
import type { Materials } from '../shaders/materials';
import type { Heightfield } from '../terrain/heightfield';

const SECTIONS = 2400, HALF = 0.125, GAP = 1;
export interface TrackSample { left: Vector3; right: Vector3; vx: number; vz: number; depth: number; skid: number; hf: Heightfield }

/**
 * Twin carved grooves in one preallocated geometry, kept for the whole run.
 * A section holds four vertices (left ski pair, right ski pair) and the twelve indices joining it to the previous one.
 */
export class Tracks {
  readonly mesh: Mesh;
  private pos = new BufferAttribute(new Float32Array(SECTIONS * 12), 3);
  private aT = new BufferAttribute(new Float32Array(SECTIONS * 12), 3);
  private idx = new BufferAttribute(new Uint16Array(SECTIONS * 12), 1);
  private n = 0;
  private along = 0;
  private open = false;
  private anchor = new Vector3();
  private tip = new Vector3();
  private from = 0;
  private dirty = false;

  constructor(mat: Materials, scope: ResourceScope) {
    const g = scope.add(new BufferGeometry());
    for (const a of [this.pos, this.aT, this.idx]) a.setUsage(DynamicDrawUsage);
    g.setAttribute('position', this.pos); g.setAttribute('aT', this.aT); g.setIndex(this.idx);
    this.mesh = new Mesh(g, mat.track);
    this.mesh.frustumCulled = false; this.mesh.matrixAutoUpdate = false; this.mesh.renderOrder = 1;
    this.reset();
  }

  /** Points laid this run, both skis. */
  get count(): number { return Math.min(this.n, SECTIONS) * 2; }

  reset(): void { this.n = this.along = this.from = 0; this.open = false; this.dirty = false; this.mesh.geometry.setDrawRange(0, 0); this.mesh.visible = false; }

  /** Lifts the pen so the next point starts a fresh pair of grooves. */
  lift(): void { this.open = false; }

  /**
   * Feeds the current ski positions. The newest section follows the skis every step and is fixed in place
   * once it is a metre from the previous one, so the grooves always reach the boots.
   */
  lay(s: TrackSample): void {
    if (this.open && Math.hypot(s.left.x - this.tip.x, s.left.z - this.tip.z) > 4) this.open = false;
    this.tip.copy(s.left);
    const moved = Math.hypot(s.left.x - this.anchor.x, s.left.z - this.anchor.z);
    if (!this.open) { this.write(s, false, 0); this.anchor.copy(s.left); this.n++; this.write(s, true, 0); this.open = true; return; }
    this.write(s, true, moved);
    if (moved < GAP) return;
    this.along += moved; this.anchor.copy(s.left); this.n++;
    this.write(s, true, 0);
  }

  /** Writes section n, joined to the one before it when `joined`. */
  private write(s: TrackSample, joined: boolean, ahead: number): void {
    const l = Math.hypot(s.vx, s.vz) || 1, sx = -s.vz / l, sz = s.vx / l, half = HALF * (1 + 2.1 * s.skid);
    const slot = this.n % SECTIONS, base = slot * 4, prev = ((slot + SECTIONS - 1) % SECTIONS) * 4;
    for (let side = 0; side < 2; side++) for (let e = 0; e < 2; e++) {
      const p = side ? s.right : s.left, k = e ? 1 : -1, x = p.x + sx * half * k, z = p.z + sz * half * k, i = base + side * 2 + e;
      this.pos.setXYZ(i, x, s.hf.height(x, z) + 0.035, z);
      this.aT.setXYZ(i, k, this.along + ahead, s.depth);
    }
    this.link(slot, joined ? prev : base, base);
    if (this.n >= SECTIONS) { const next = (slot + 1) % SECTIONS; this.link(next, next * 4, next * 4); }
    this.dirty = true;
  }

  private link(slot: number, a: number, b: number): void {
    for (let s = 0; s < 2; s++) {
      const q = slot * 12 + s * 6, o = s * 2, i = this.idx;
      i.setXYZ(q, a + o, a + o + 1, b + o + 1); i.setXYZ(q + 3, a + o, b + o + 1, b + o);
    }
  }

  /** Uploads only the sections written since the last frame. */
  flush(): void {
    if (!this.dirty) return;
    // From the first section touched since the last upload through the live tip, plus the link after a wrap.
    const a = this.from % SECTIONS, wrote = this.n - this.from + 2;
    for (const b of [this.pos, this.aT, this.idx]) {
      if (a + wrote <= SECTIONS) b.addUpdateRange(a * 12, wrote * 12); else b.clearUpdateRanges();
      b.needsUpdate = true;
    }
    this.from = Math.max(0, this.n - 1); this.dirty = false;
    this.mesh.geometry.setDrawRange(0, Math.min(this.n + 1, SECTIONS) * 12);
    this.mesh.visible = true;
  }
}
