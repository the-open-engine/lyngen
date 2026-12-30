import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Mesh, Vector3 } from 'three';
import type { ResourceScope } from '../core/scope';
import type { Materials } from '../shaders/materials';
import type { Heightfield } from '../terrain/heightfield';

const SECTIONS = 3700, HALF = 0.175, GAP = 0.62;

/**
 * Twin carved grooves in one preallocated geometry, kept for the whole run.
 * A section holds four vertices (left ski pair, right ski pair) and the twelve indices joining it to the previous one.
 */
export class Tracks {
  readonly mesh: Mesh;
  private pos = new BufferAttribute(new Float32Array(SECTIONS * 12), 3);
  private aT = new BufferAttribute(new Float32Array(SECTIONS * 16), 4);
  private aS = new BufferAttribute(new Float32Array(SECTIONS * 8), 2);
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
    for (const a of [this.pos, this.aT, this.aS, this.idx]) a.setUsage(DynamicDrawUsage);
    g.setAttribute('position', this.pos); g.setAttribute('aT', this.aT); g.setAttribute('aS', this.aS); g.setIndex(this.idx);
    this.mesh = new Mesh(g, mat.track);
    this.mesh.frustumCulled = false; this.mesh.matrixAutoUpdate = false; this.mesh.renderOrder = 1;
    this.reset();
  }

  /** Points laid this run, both skis. */
  get count(): number { return Math.min(this.n, SECTIONS) * 2; }

  get triangles(): number { return Math.min(this.n + 1, SECTIONS) * 4; }

  reset(): void { this.n = this.along = this.from = 0; this.open = false; this.dirty = false; this.mesh.geometry.setDrawRange(0, 0); this.mesh.visible = false; }

  /** Lifts the pen so the next point starts a fresh pair of grooves. */
  lift(): void { this.open = false; }

  /**
   * Feeds the current ski positions. The newest section follows the skis every step and is fixed in place
   * once it is GAP metres from the previous one, so the grooves always reach the boots.
   * `bank` is the signed lean, -1..1: it decides which side of each groove the snow is piled on.
   */
  lay(left: Vector3, right: Vector3, vx: number, vz: number, depth: number, skid: number, bank: number, hf: Heightfield): void {
    if (this.open && Math.hypot(left.x - this.tip.x, left.z - this.tip.z) > 4) this.open = false;
    this.tip.copy(left);
    const moved = Math.hypot(left.x - this.anchor.x, left.z - this.anchor.z);
    if (!this.open) { this.write(left, right, vx, vz, depth, skid, bank, hf, false); this.anchor.copy(left); this.n++; this.write(left, right, vx, vz, depth, skid, bank, hf, true); this.open = true; return; }
    this.write(left, right, vx, vz, depth, skid, bank, hf, true, moved);
    if (moved < GAP) return;
    this.along += moved; this.anchor.copy(left); this.n++;
    this.write(left, right, vx, vz, depth, skid, bank, hf, true);
  }

  /** Writes section n, joined to the one before it when `joined`. */
  private write(left: Vector3, right: Vector3, vx: number, vz: number, depth: number, skid: number, bank: number, hf: Heightfield, joined: boolean, ahead = 0): void {
    const l = Math.hypot(vx, vz) || 1, sx = -vz / l, sz = vx / l, half = HALF * (1 + 2.0 * skid);
    const slot = this.n % SECTIONS, base = slot * 4, prev = ((slot + SECTIONS - 1) % SECTIONS) * 4;
    for (let s = 0; s < 2; s++) for (let e = 0; e < 2; e++) {
      const p = s ? right : left, k = e ? 1 : -1, x = p.x + sx * half * k, z = p.z + sz * half * k, i = base + s * 2 + e;
      this.pos.setXYZ(i, x, hf.height(x, z) + 0.05, z);
      this.aT.setXYZW(i, k, this.along + ahead, depth, -bank);
      this.aS.setXY(i, sx, sz);
    }
    this.link(slot, joined ? prev : base, base);
    // Overwriting the oldest section also breaks its link to the one after it.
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
    for (const [b, per] of [[this.pos, 12], [this.aT, 16], [this.aS, 8], [this.idx, 12]] as const) {
      if (a + wrote <= SECTIONS) b.addUpdateRange(a * per, wrote * per); else b.clearUpdateRanges();
      b.needsUpdate = true;
    }
    this.from = Math.max(0, this.n - 1); this.dirty = false;
    this.mesh.geometry.setDrawRange(0, Math.min(this.n + 1, SECTIONS) * 12);
    this.mesh.visible = true;
  }
}
