import { BufferAttribute, BufferGeometry, Mesh, type Material } from 'three';
import type { WorldData } from '../world/World.ts';

const SEGMENTS = 900;
const VERTS = 4;

/** Two continuous ski tracks in a ring buffer. A gap is left wherever the skier is airborne. */
export class TrailRibbon {
  readonly mesh: Mesh;
  private readonly pos = new Float32Array(SEGMENTS * VERTS * 3);
  private readonly geometry = new BufferGeometry();
  private readonly index = new Uint16Array(SEGMENTS * 12);
  private head = 0;
  private count = 0;
  private lastX = 0;
  private lastZ = 0;
  private linked = false;
  private readonly world: WorldData;

  constructor(world: WorldData, material: Material) {
    this.world = world;
    this.geometry.setAttribute('position', new BufferAttribute(this.pos, 3));
    this.geometry.setAttribute('normal', new BufferAttribute(new Float32Array(this.pos.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    this.geometry.setIndex(new BufferAttribute(this.index, 1));
    this.mesh = new Mesh(this.geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
  }

  clear(): void {
    this.head = this.count = 0;
    this.linked = false;
    this.index.fill(0);
    this.geometry.index!.needsUpdate = true;
  }

  lift(): void {
    this.linked = false;
  }

  /** Adds a cross-section once the skier has moved far enough. `width` grows with slip. */
  add(x: number, z: number, width: number): void {
    const dx = x - this.lastX;
    const dz = z - this.lastZ;
    const d = Math.hypot(dx, dz);
    if (this.linked && d < 0.7) return;
    const l = d > 0.01 && d < 5 ? d : 1;
    const rx = d < 5 ? -dz / l : 1;
    const rz = d < 5 ? dx / l : 0;
    const base = this.head * VERTS;
    const offs = [-0.21 - width, -0.21 + 0.06, 0.21 - 0.06, 0.21 + width];
    for (let i = 0; i < VERTS; i++) {
      const vx = x + rx * offs[i];
      const vz = z + rz * offs[i];
      this.pos[(base + i) * 3] = vx;
      this.pos[(base + i) * 3 + 1] = this.world.hf.heightAt(vx, vz) + 0.035;
      this.pos[(base + i) * 3 + 2] = vz;
    }
    const o = this.head * 12;
    if (this.linked) {
      const p = ((this.head + SEGMENTS - 1) % SEGMENTS) * VERTS;
      this.quad(o, p, base);
      this.quad(o + 6, p + 2, base + 2);
    } else this.index.fill(0, o, o + 12);
    // The oldest section loses its link so the ring never draws a wrap-around quad.
    const next = ((this.head + 1) % SEGMENTS) * 12;
    this.index.fill(0, next, next + 12);
    this.head = (this.head + 1) % SEGMENTS;
    this.count = Math.min(SEGMENTS, this.count + 1);
    this.lastX = x;
    this.lastZ = z;
    this.linked = true;
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.index!.needsUpdate = true;
    this.geometry.setDrawRange(0, this.count < SEGMENTS ? this.head * 12 : SEGMENTS * 12);
  }

  private quad(o: number, a: number, b: number): void {
    const I = this.index;
    I[o] = a; I[o + 1] = a + 1; I[o + 2] = b;
    I[o + 3] = a + 1; I[o + 4] = b + 1; I[o + 5] = b;
  }

  dispose(): void {
    this.geometry.dispose();
  }
}
