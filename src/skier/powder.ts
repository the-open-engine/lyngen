import { DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, PlaneGeometry, Vector3 } from 'three';
import { smooth } from '../core/math';
import { rngFor, type Rng } from '../core/rng';
import type { ResourceScope } from '../core/scope';
import type { Materials } from '../shaders/materials';
import type { SimState } from '../physics/types';

const MAX = 3600;

/** Ring buffer of snow puffs. The CPU writes births; the vertex shader does the rest. */
export class Powder {
  readonly mesh: Mesh;
  private pos = new InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
  private vel = new InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
  private n = 0; private debt = 0; private from = 0;
  private r: Rng = rngFor('lyngen', 'powder');
  private p = new Vector3(); private q = new Vector3();

  constructor(mat: Materials, scope: ResourceScope) {
    const quad = new PlaneGeometry(1, 1), g = scope.add(new InstancedBufferGeometry());
    g.setAttribute('position', quad.getAttribute('position')); g.setIndex(quad.getIndex());
    this.pos.setUsage(DynamicDrawUsage); this.vel.setUsage(DynamicDrawUsage);
    g.setAttribute('aPos', this.pos); g.setAttribute('aVel', this.vel);
    g.instanceCount = 0;
    this.mesh = new Mesh(g, mat.powder);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 5;
  }

  get triangles(): number { return Math.min(this.n, MAX) * 2; }

  reset(): void {
    this.n = this.debt = this.from = 0; this.r = rngFor('lyngen', 'powder');
    (this.mesh.geometry as InstancedBufferGeometry).instanceCount = 0; this.mesh.visible = false;
  }

  private spawn(p: Vector3, vx: number, vy: number, vz: number, t: number, life: number): void {
    const i = this.n++ % MAX;
    this.pos.setXYZW(i, p.x, p.y, p.z, t); this.vel.setXYZW(i, vx, vy, vz, life);
  }

  /**
   * Continuous spray from the tail half of the skis. Snow only ever leaves on the far side of a groove, so the plume
   * stands beside the tracks: in a carve all of it comes off the outside ski, running straight each ski dusts its own side.
   */
  carve(s: SimState, feet: Vector3[], right: Vector3, fwd: Vector3, skid: number, time: number, dt: number): void {
    if (!s.grounded || s.crashT > 0 || s.speed < 2) return;
    const lean = Math.sin(Math.abs(s.lean)), v = s.speed, turn = Math.sign(s.lean) || 1, set = smooth(0.06, 0.30, Math.max(lean, s.brake)), clear = 1 - s.brake;
    this.debt += Math.min(340, v * (3 + 26 * lean + 32 * s.brake) * Math.min(1, (v / 18) ** 2)) * dt;              // slow turns only dust the edge
    const count = Math.min(140, this.debt | 0);
    this.debt -= count;
    const { r, p, q } = this;
    for (let i = 0; i < count; i++) {
      const side = r() < 0.5 + 0.5 * set ? -turn : turn, foot = side > 0 ? 1 : 0, back = r() * dt;
      // Skis throw snow away from the turn; a skid throws it straight ahead down the hill.
      const out = (1.1 + 1.6 * lean + 0.32 * v * lean + 0.16 * v * s.brake) * (0.62 + 0.73 * r()), up = (1.0 + 3.0 * Math.max(lean, s.brake)) * (0.35 + 0.75 * r());
      q.copy(fwd).applyAxisAngle(this.up3, -skid);
      p.copy(feet[foot]).addScaledVector(q, -0.1 - 0.85 * r()).addScaledVector(right, side * (0.10 + (0.22 + 0.22 * r()) * clear));
      p.x -= s.vel.x * back; p.y -= s.vel.y * back - 0.06; p.z -= s.vel.z * back;
      this.spawn(p, side * right.x * out + s.vel.x * (0.35 + 0.25 * s.brake) + (r() - 0.5) * 1.2, side * right.y * out + s.vel.y * 0.35 + up, side * right.z * out + s.vel.z * (0.35 + 0.25 * s.brake) + (r() - 0.5) * 1.2,
        time - back, 0.75 + 0.95 * r());
      // Two heavy crystals per billow: they fly flat and far, and give the plume its hard glittering edge.
      for (let q = 0; q < 2; q++) {
        const fast = out * (0.9 + 1.3 * r()), lift = up * (0.7 + 1.1 * r());
        this.spawn(p, side * right.x * fast + s.vel.x * 0.55 + (r() - 0.5) * 1.6, side * right.y * fast + s.vel.y * 0.5 + lift, side * right.z * fast + s.vel.z * 0.55 + (r() - 0.5) * 1.6, time - back, -(0.45 + 0.6 * r()));
      }
    }
  }
  private up3 = new Vector3(0, 1, 0);

  /** Ring of snow from a landing or a fall. */
  burst(at: Vector3, s: SimState, count: number, force: number, time: number): void {
    const { r, p } = this;
    for (let i = 0; i < count; i++) {
      const a = r() * 6.2832, k = force * (0.3 + 0.7 * r());
      p.set(at.x + Math.cos(a) * 0.4 * r(), at.y + 0.1 + 0.25 * r(), at.z + Math.sin(a) * 0.4 * r());
      this.spawn(p, Math.cos(a) * k + s.vel.x * 0.45, (0.4 + r()) * k * 0.62, Math.sin(a) * k + s.vel.z * 0.45, time - r() * 0.05, 0.9 + 1.0 * r());
      this.spawn(p, Math.cos(a) * k * 1.5 + s.vel.x * 0.55, (0.6 + 1.3 * r()) * k * 0.7, Math.sin(a) * k * 1.5 + s.vel.z * 0.55, time - r() * 0.05, -(0.6 + 0.6 * r()));
    }
  }

  flush(): void {
    if (this.n === this.from) return;
    const wrote = this.n - this.from, a = this.from % MAX;
    if (wrote < MAX && a + wrote <= MAX) { this.pos.addUpdateRange(a * 4, wrote * 4); this.vel.addUpdateRange(a * 4, wrote * 4); }
    else { this.pos.clearUpdateRanges(); this.vel.clearUpdateRanges(); }
    this.pos.needsUpdate = this.vel.needsUpdate = true;
    this.from = this.n;
    (this.mesh.geometry as InstancedBufferGeometry).instanceCount = Math.min(this.n, MAX);
    this.mesh.visible = true;
  }
}
