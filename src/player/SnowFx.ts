import * as THREE from 'three';
import { FX } from '../core/config.ts';
import { Rng } from '../core/rng.ts';
import type { SkierState } from '../physics/SkierSim.ts';
import { worldMaterial, type GlobalUniforms } from '../render/globals.ts';
import { FLAKE_FRAG, FLAKE_VERT, SPRAY_FRAG, SPRAY_VERT } from '../shaders/particles.glsl.ts';

/** Snow plumes, landing bursts, branch dumps and falling snow. The CPU only writes spawn records. */
export class SnowFx {
  readonly spray: THREE.Points;
  readonly flakes: THREE.Points;
  private readonly birth: THREE.BufferAttribute;
  private readonly motion: THREE.BufferAttribute;
  private readonly time = { value: 0 };
  private readonly flow = { value: new THREE.Vector3() };
  private head = 0;
  private dirty = 0;
  /** Set by reset(): the next upload must be complete, never a partial range. */
  private whole = true;
  private debt = 0;
  private rng = new Rng('fx');

  constructor(globals: GlobalUniforms, pixels: { value: number }) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(FX.particles * 3), 3));
    this.birth = new THREE.BufferAttribute(new Float32Array(FX.particles * 4).fill(-99), 4);
    this.motion = new THREE.BufferAttribute(new Float32Array(FX.particles * 4), 4);
    this.birth.setUsage(THREE.DynamicDrawUsage);
    this.motion.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('birth', this.birth);
    g.setAttribute('motion', this.motion);
    const params = { transparent: true, depthWrite: false } as const;
    this.spray = new THREE.Points(g, worldMaterial(globals, SPRAY_VERT, SPRAY_FRAG, { uFxTime: this.time, uPixels: pixels }, params));
    this.spray.frustumCulled = false;
    this.spray.renderOrder = 12;

    const f = new THREE.BufferGeometry();
    const p = new Float32Array(FX.snowfall * 3);
    const rng = new Rng('flakes');
    for (let i = 0; i < p.length; i++) p[i] = rng.next();
    f.setAttribute('position', new THREE.BufferAttribute(p, 3));
    this.flakes = new THREE.Points(f, worldMaterial(globals, FLAKE_VERT, FLAKE_FRAG, { uFxTime: this.time, uPixels: pixels, uFlow: this.flow }, params));
    this.flakes.frustumCulled = false;
    this.flakes.renderOrder = 13;
  }

  reset(): void {
    this.time.value = 0;
    (this.birth.array as Float32Array).fill(-99);
    this.head = 0;
    this.debt = 0;
    this.dirty = 0;
    this.whole = true;
    this.rng = new Rng('fx');
    this.flow.value.set(0, 0, 0);
  }

  advance(dt: number, wind: number): void {
    this.time.value += dt;
    this.flow.value.x += dt * (0.9 + wind * 2.4);
    this.flow.value.y -= dt * 0.85;
    this.flow.value.z -= dt * (0.4 + wind);
  }

  private spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, life: number, back = 0): void {
    const i = this.head;
    const b = this.birth.array as Float32Array;
    const m = this.motion.array as Float32Array;
    b[i * 4] = x;
    b[i * 4 + 1] = y;
    b[i * 4 + 2] = z;
    b[i * 4 + 3] = this.time.value - back;
    m[i * 4] = vx;
    m[i * 4 + 1] = vy;
    m[i * 4 + 2] = vz;
    m[i * 4 + 3] = Math.max(2, Math.floor(size * 100)) + Math.min(0.96, life / 4);
    this.head = (i + 1) % FX.particles;
    this.dirty++;
  }

  /** Continuous spray for one frame. */
  ride(st: SkierState, skis: readonly THREE.Vector3[], dt: number): void {
    const r = this.rng;
    if (!st.grounded || st.speed < 1.5) return;
    const v = st.speed;
    const edge = Math.abs(st.edge);
    const soft = st.snowType === 'powder' ? 1 : st.snowType === 'windpack' ? 0.62 : 0.3;
    const carve = edge * Math.min(1.3, (v / 20) ** 2);
    const rate = (40 * Math.min(1, v / 18) + 640 * carve + 640 * st.brake * Math.min(1, v / 9)) * soft + (st.tumble > 0 ? 420 : 0);
    this.debt += rate * dt;
    const n = Math.min(60, Math.floor(this.debt));
    this.debt = Math.min(2, this.debt - n);
    if (n <= 0) return;
    const fx = Math.sin(st.velYaw);
    const fz = -Math.cos(st.velYaw);
    const turn = Math.sign(st.edge) || 1;
    // Snow is thrown to the outside of the turn from the loaded outside ski.
    const ox = -Math.cos(st.velYaw) * turn;
    const oz = -Math.sin(st.velYaw) * turn;
    const outer = skis[turn > 0 ? 0 : 1];
    const inner = skis[turn > 0 ? 1 : 0];
    for (let i = 0; i < n; i++) {
      const back = r.next() * dt;
      const ski = r.next() < 0.78 ? outer : inner;
      const along = r.range(-0.8, 0.55);
      const x = ski.x - fx * (along + v * back) + ox * 0.08;
      const z = ski.z - fz * (along + v * back) + oz * 0.08;
      const y = ski.y - st.vy * back + 0.04;
      const throwOut = v * (0.10 + 0.24 * edge) * r.range(0.35, 1.25);
      const rise = (0.5 + v * (0.055 + 0.13 * edge)) * r.range(0.4, 1.25);
      const keep = 0.42 + 0.34 * st.brake;
      const size = r.range(0.05, 0.12) + carve * r.range(0.02, 0.16) + st.brake * r.range(0.02, 0.18);
      const life = r.range(0.35, 0.8) + carve * 0.4;
      if (st.brake > 0.3) {
        const fan = r.range(-1, 1);
        this.spawn(x, y, z, st.vx * keep + ox * fan * 3 + fx * 2, st.vy * keep + rise * 1.2, st.vz * keep + oz * fan * 3 + fz * 2, size, life);
      } else {
        this.spawn(x, y, z, st.vx * keep + ox * throwOut, st.vy * keep + rise, st.vz * keep + oz * throwOut, size, life);
      }
    }
  }

  burst(x: number, y: number, z: number, power: number, vx: number, vy: number, vz: number, count: number): void {
    const r = this.rng;
    for (let i = 0; i < count; i++) {
      const a = r.range(0, 6.283);
      const s = r.range(0.4, 1) * (1.2 + power * 3.2);
      this.spawn(
        x + Math.cos(a) * 0.35, y + 0.08, z + Math.sin(a) * 0.35,
        vx * 0.42 + Math.cos(a) * s, vy * 0.42 + r.range(0.6, 1.5) * (1 + power * 2.4), vz * 0.42 + Math.sin(a) * s,
        r.range(0.12, 0.34) + power * 0.16, r.range(0.6, 1.25),
      );
    }
  }

  /** Snow shaken loose from a branch overhead. */
  dump(x: number, y: number, z: number): void {
    const r = this.rng;
    for (let i = 0; i < 26; i++) this.spawn(x + r.range(-0.8, 0.8), y + r.range(1.2, 3.2), z + r.range(-0.8, 0.8), r.range(-0.6, 0.6), r.range(-0.8, 0.3), r.range(-0.6, 0.6), r.range(0.08, 0.24), r.range(0.7, 1.3));
  }

  /** Call once, right before drawing. */
  upload(): void {
    if (!this.whole && this.dirty <= 0) return;
    for (const a of [this.birth, this.motion]) {
      a.clearUpdateRanges();
      if (!this.whole && this.dirty < this.head) a.addUpdateRange((this.head - this.dirty) * 4, this.dirty * 4);
      a.needsUpdate = true;
    }
    this.dirty = 0;
    this.whole = false;
  }
}
