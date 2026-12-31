import * as THREE from 'three';
import { worldMaterial, type GlobalUniforms } from '../render/globals.ts';
import { TRACK_FRAG, TRACK_VERT } from '../shaders/particles.glsl.ts';
import type { SkierState } from '../physics/SkierSim.ts';
import type { HeightField } from '../world/heightfield.ts';

const ROWS = 480;
const STEP = 0.42;

/** Two ribbons laid on the snow: thin crisp arcs when carving, broad smears when braking. */
export class Tracks {
  readonly mesh: THREE.Mesh;
  private readonly pos: THREE.BufferAttribute;
  private readonly info: THREE.BufferAttribute;
  private head = 0;
  private readonly last = [new THREE.Vector3(1e9, 0, 0), new THREE.Vector3(1e9, 0, 0)];
  private broken = true;
  /** Set by reset(): the next draw must send whole buffers, whatever rows were written since. */
  private whole = true;

  constructor(globals: GlobalUniforms) {
    const g = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(ROWS * 4 * 3), 3);
    this.info = new THREE.BufferAttribute(new Float32Array(ROWS * 4 * 4), 4);
    this.pos.setUsage(THREE.DynamicDrawUsage);
    this.info.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.pos);
    g.setAttribute('info', this.info);
    const idx: number[] = [];
    for (let r = 0; r < ROWS; r++) {
      const n = (r + 1) % ROWS;
      for (const k of [0, 2]) {
        const a = r * 4 + k;
        const b = n * 4 + k;
        idx.push(a, a + 1, b, b, a + 1, b + 1);
      }
    }
    g.setIndex(idx);
    const mat = worldMaterial(globals, TRACK_VERT, TRACK_FRAG, {}, { transparent: true, depthWrite: false, side: THREE.DoubleSide });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10;
  }

  reset(): void {
    (this.info.array as Float32Array).fill(0);
    (this.pos.array as Float32Array).fill(0);
    this.head = 0;
    this.broken = true;
    this.last[0].x = this.last[1].x = 1e9;
    this.whole = true;
    this.pos.needsUpdate = true;
    this.info.needsUpdate = true;
  }

  private row(index: number, st: SkierState, skis: readonly THREE.Vector3[], field: HeightField, alpha: number): void {
    const p = this.pos.array as Float32Array;
    const q = this.info.array as Float32Array;
    const rx = Math.cos(st.velYaw);
    const rz = Math.sin(st.velYaw);
    const smear = st.brake * 0.72;
    const half = 0.115 + Math.abs(st.edge) * 0.055 + smear;
    const strength = alpha * Math.min(1, 0.62 + Math.abs(st.edge) * 0.38 + st.brake * 0.1) * (st.snowType === 'ice' ? 0.35 : 1);
    for (let k = 0; k < 2; k++) {
      for (let e = 0; e < 2; e++) {
        const s = e === 0 ? -1 : 1;
        const x = skis[k].x + rx * half * s;
        const z = skis[k].z + rz * half * s;
        const v = index * 4 + k * 2 + e;
        p[v * 3] = x;
        p[v * 3 + 1] = field.height(x, z) + 0.035;
        p[v * 3 + 2] = z;
        q[v * 4] = s;
        q[v * 4 + 1] = strength;
        q[v * 4 + 2] = rx > 0 ? 1 : -1;
        q[v * 4 + 3] = 0;
      }
    }
    this.pos.addUpdateRange(index * 12, 12);
    this.info.addUpdateRange(index * 16, 16);
  }

  /**
   * Call right before drawing. Rows may have been written over many follow() calls since the last draw;
   * three.js clears the ranges itself once it has uploaded them.
   */
  upload(): void {
    if (!this.whole) return;
    this.pos.clearUpdateRanges();
    this.info.clearUpdateRanges();
    this.whole = false;
  }

  update(st: SkierState, skis: readonly THREE.Vector3[], field: HeightField): void {
    if (!st.grounded || st.tumble > 0.05) {
      if (!this.broken) this.breakLine(st, skis, field);
      return;
    }
    if (st.speed < 0.3 || skis[0].distanceTo(this.last[0]) < STEP) return;
    if (this.broken) {
      this.row(this.head, st, skis, field, 0);
      this.head = (this.head + 1) % ROWS;
      this.broken = false;
    }
    this.row(this.head, st, skis, field, 1);
    this.head = (this.head + 1) % ROWS;
    // The slot after the newest row is always blank, which hides the seam of the ring buffer.
    this.row(this.head, st, skis, field, 0);
    this.last[0].copy(skis[0]);
    this.pos.needsUpdate = true;
    this.info.needsUpdate = true;
  }

  private breakLine(st: SkierState, skis: readonly THREE.Vector3[], field: HeightField): void {
    this.row(this.head, st, skis, field, 0);
    this.head = (this.head + 1) % ROWS;
    this.broken = true;
    this.pos.needsUpdate = true;
    this.info.needsUpdate = true;
  }
}
