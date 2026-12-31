import { BufferAttribute, BufferGeometry, Points, PointsMaterial } from 'three';
import type { Disposer } from '../../core/Disposer.ts';

/** Small CPU point pool: carve fans, landing rings, impact bursts. Visual only. */
export class Spray {
  readonly points: Points;
  private readonly pos: Float32Array;
  private readonly vel: Float32Array;
  private readonly life: Float32Array;
  private readonly geometry = new BufferGeometry();
  private next = 0;
  private seed = 1;
  private readonly max: number;

  constructor(max: number, d: Disposer) {
    this.max = max;
    this.pos = new Float32Array(max * 3).fill(-1000);
    this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.geometry.setAttribute('position', new BufferAttribute(this.pos, 3));
    const mat = d.add(new PointsMaterial({ color: '#f2f8ff', size: 0.16, transparent: true, opacity: 0.85, depthWrite: false }));
    d.add(this.geometry);
    this.points = new Points(this.geometry, mat);
    this.points.frustumCulled = false;
  }

  /** Cheap visual noise in [-1, 1]; never touches simulation streams. */
  private n(): number {
    this.seed = (Math.imul(this.seed, 1103515245) + 12345) & 0x7fffffff;
    return this.seed / 0x3fffffff - 1;
  }

  emit(count: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, spread: number, life = 0.6): void {
    for (let i = 0; i < count; i++) {
      const k = this.next * 3;
      const f = 0.55 + 0.45 * Math.abs(this.n());
      this.pos[k] = x + this.n() * 0.25;
      this.pos[k + 1] = y + 0.05;
      this.pos[k + 2] = z + this.n() * 0.25;
      this.vel[k] = vx * f + this.n() * spread;
      this.vel[k + 1] = vy * f + Math.abs(this.n()) * spread * 0.6;
      this.vel[k + 2] = vz * f + this.n() * spread;
      this.life[this.next] = life * (0.6 + 0.4 * Math.abs(this.n()));
      this.next = (this.next + 1) % this.max;
    }
  }

  ring(x: number, y: number, z: number, vx: number, vz: number, power: number): void {
    const n = Math.round(24 + power * 3);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      this.emit(1, x, y, z, vx * 0.5 + Math.cos(a) * power * 0.45, 1.5 + power * 0.18, vz * 0.5 + Math.sin(a) * power * 0.45, 0.8, 0.8);
    }
  }

  update(dt: number): void {
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      const k = i * 3;
      if (this.life[i] <= 0) {
        this.pos[k + 1] = -1000;
        continue;
      }
      const drag = Math.exp(-dt * 1.6);
      this.vel[k] *= drag;
      this.vel[k + 1] = this.vel[k + 1] * drag - 8 * dt;
      this.vel[k + 2] *= drag;
      this.pos[k] += this.vel[k] * dt;
      this.pos[k + 1] += this.vel[k + 1] * dt;
      this.pos[k + 2] += this.vel[k + 2] * dt;
    }
    this.geometry.attributes.position.needsUpdate = true;
  }

  clear(): void {
    this.life.fill(0);
    this.pos.fill(-1000);
    this.geometry.attributes.position.needsUpdate = true;
  }
}
