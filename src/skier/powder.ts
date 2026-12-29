import { DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, PlaneGeometry, Vector3 } from 'three';
import { rngFor, type Rng } from '../core/rng';
import type { ResourceScope } from '../core/scope';
import type { Materials } from '../shaders/materials';
import type { SimState } from '../physics/types';

const MAX = 1500;
interface PuffSpec { p: Vector3; vx: number; vy: number; vz: number; t: number; life: number }
export interface CarveSprayInput { s: SimState; feet: Vector3[]; right: Vector3; fwd: Vector3; skid: number; time: number; dt: number }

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

  reset(): void {
    this.n = this.debt = this.from = 0; this.r = rngFor('lyngen', 'powder');
    (this.mesh.geometry as InstancedBufferGeometry).instanceCount = 0; this.mesh.visible = false;
  }

  private spawn(spec: PuffSpec): void {
    const i = this.n++ % MAX;
    this.pos.setXYZW(i, spec.p.x, spec.p.y, spec.p.z, spec.t);
    this.vel.setXYZW(i, spec.vx, spec.vy, spec.vz, spec.life);
  }

  /** Continuous spray from the tail half of the outside ski. */
  carve(input: CarveSprayInput): void {
    const { s, feet, right, fwd, skid, time, dt } = input;
    if (!s.grounded || s.crashT > 0 || s.speed < 2) return;
    const lean = Math.sin(Math.abs(s.lean)), v = s.speed, turn = Math.sign(s.lean) || 1;
    this.debt += Math.min(420, v * (4 + 34 * lean + 40 * s.brake) * Math.min(1, v / 8)) * dt;
    const count = Math.min(140, this.debt | 0);
    this.debt -= count;
    const { r, p, q } = this;
    for (let i = 0; i < count; i++) {
      const outer = r() < 0.72 ? (turn > 0 ? 0 : 1) : (turn > 0 ? 1 : 0), back = r() * dt;
      const out = (0.28 * v * lean + 0.16 * v * s.brake) * (0.45 + 0.9 * r()), up = (1.0 + 3.0 * Math.max(lean, s.brake)) * (0.35 + 0.75 * r());
      q.copy(fwd).applyAxisAngle(this.up3, -skid);
      p.copy(feet[outer]).addScaledVector(q, -0.1 - 0.85 * r()).addScaledVector(right, (r() - 0.5) * 0.2);
      p.x -= s.vel.x * back; p.y -= s.vel.y * back - 0.06; p.z -= s.vel.z * back;
      this.spawn({
        p,
        vx: -turn * right.x * out + s.vel.x * (0.35 + 0.25 * s.brake) + (r() - 0.5) * 1.2,
        vy: -turn * right.y * out + s.vel.y * 0.35 + up,
        vz: -turn * right.z * out + s.vel.z * (0.35 + 0.25 * s.brake) + (r() - 0.5) * 1.2,
        t: time - back,
        life: 0.7 + 0.8 * r(),
      });
    }
  }
  private up3 = new Vector3(0, 1, 0);

  /** Ring of snow from a landing or a fall. */
  burst(at: Vector3, s: SimState, count: number, force: number, time: number): void {
    const { r, p } = this;
    for (let i = 0; i < count; i++) {
      const a = r() * 6.2832, k = force * (0.3 + 0.7 * r());
      p.set(at.x + Math.cos(a) * 0.4 * r(), at.y + 0.1 + 0.25 * r(), at.z + Math.sin(a) * 0.4 * r());
      this.spawn({
        p,
        vx: Math.cos(a) * k + s.vel.x * 0.45,
        vy: (0.4 + r()) * k * 0.62,
        vz: Math.sin(a) * k + s.vel.z * 0.45,
        t: time - r() * 0.05,
        life: 0.8 + 0.9 * r(),
      });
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
