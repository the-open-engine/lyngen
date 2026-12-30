import { Matrix4, PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { angleDiff, clamp, DEG, lerp, smooth, Spring } from '../core/math';
import { MAX_LEAN } from '../physics/skierSim';
import type { SimState, SimWorld } from '../physics/types';
import type { VillageLayout } from '../world/villageLayout';

export type CameraMode = 'title' | 'chase' | 'arrival' | 'fixed';

const UP = new Vector3(0, 1, 0), BLEND = 1.1, EASE_IN = 3.5;
const inOut = (t: number) => t * t * t * (t * (6 * t - 15) + 10);

/** Composes "skier low, destination high" in every mode, and never enters the snow. */
export class CameraRig {
  readonly cam = new PerspectiveCamera(62, 16 / 9, 0.4, 14000);
  mode: CameraMode = 'title';
  private yaw = new Spring(0, 3.6); private slope = new Spring(0.5, 2.6); private roll = new Spring(0, 4.5); private shift = new Spring(0, 3);
  private fov = new Spring(62, 2.2); private speed = new Spring(0, 3); private rise = new Spring(0, 4); private lift = 0;
  private base = new Spring(0, 9); private hitT = 9; private hitA = 0;
  private from = { p: new Vector3(), q: new Quaternion(), fov: 62 };
  private blend = 1; private blendTime = BLEND; private time = 0; private arrivalT = 0;
  private eye = new Vector3(); private look = new Vector3(); private q = new Quaternion(); private rq = new Quaternion(); private m = new Matrix4();
  private calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  resize(w: number, h: number): void { this.cam.aspect = w / Math.max(1, h); this.cam.updateProjectionMatrix(); }

  /** Cuts straight to the opening composition. */
  toTitle(): void { this.mode = 'title'; this.blend = 1; this.time = 0; this.hitT = 9; this.lift = 0; }

  /** Eases from wherever the camera is now into the chase. */
  toChase(s: SimState, cut = false): void {
    this.capture(cut ? 0 : BLEND);
    this.mode = 'chase';
    const v = Math.hypot(s.vel.x, s.vel.z);
    this.yaw.reset(frame(v > 1 ? Math.atan2(s.vel.x, -s.vel.z) : s.heading));
    this.slope.reset(this.descent(s, this.yaw.x)); this.speed.reset(s.speed); this.fov.reset(this.wantFov(s));
    this.roll.reset(s.lean * 0.22); this.shift.reset(this.wantShift(s)); this.rise.reset(s.grounded ? 0 : 0.7); this.base.reset(s.pos.y); this.lift = 0; this.hitT = 9;
  }

  toArrival(): void { if (this.mode === 'arrival') return; this.capture(EASE_IN); this.mode = 'arrival'; this.arrivalT = 0; }

  /** Places the camera for a showcase view. */
  fix(eye: Vector3, look: Vector3, fov: number, roll = 0): void {
    this.mode = 'fixed'; this.blend = 1;
    this.eye.copy(eye); this.look.copy(look);
    this.apply(fov, roll);
  }

  impact(vn: number): void { if (!this.calm) { this.hitT = 0; this.hitA = Math.min(0.3, vn * 0.028); } }

  private capture(time: number): void {
    this.from.p.copy(this.cam.position); this.from.q.copy(this.cam.quaternion); this.from.fov = this.cam.fov;
    this.blendTime = Math.max(1e-3, time); this.blend = time > 0 ? 0 : 1;
  }

  /** How steeply the ground falls away in the direction the lens faces; in flight, how steeply the skier does. */
  private descent(s: SimState, yaw: number): number {
    const h = Math.hypot(s.vel.x, s.vel.z);
    if (!s.grounded && h > 2) return clamp(-s.vel.y / h, -0.3, 1.1);
    return clamp((s.normal.x * Math.sin(yaw) - s.normal.z * Math.cos(yaw)) / Math.max(0.3, s.normal.y), -0.3, 1.1);
  }
  private wantFov(s: SimState): number { return this.calm ? 64 : lerp(60, 74, smooth(0, 36, s.speed)) + (s.grounded ? 0 : 2); }
  private wantShift(s: SimState): number { return (s.lean / MAX_LEAN) * 2.2; }

  update(s: SimState, w: SimWorld, layout: VillageLayout, dt: number): void {
    this.time += dt;
    if (this.mode === 'fixed') return;
    if (this.mode === 'title') this.title(w);
    else if (this.mode === 'arrival') this.arrival(layout, w, dt);
    else this.chase(s, w, dt);
    this.blendIn(dt);
  }

  private title(w: SimWorld): void {
    const h0 = w.hf.height(0, 0), sway = this.calm ? 0 : 0.06 * Math.sin((this.time / 9) * Math.PI * 2), tall = 1 - smooth(0.55, 1.5, this.cam.aspect);   // a tall frame moves in behind the skier
    this.eye.set(2.3 - 1.5 * tall + sway, h0 + 5.0 + sway * 0.4, 2.5); this.look.set(0.8 - 0.3 * tall, h0 - 1.9, -26);
    this.apply(71, 0);
  }

  private chase(s: SimState, w: SimWorld, dt: number): void {
    const { pos, vel } = s, vh = Math.hypot(vel.x, vel.z), soft = s.grounded ? 1 : 0.6;
    const target = s.crashT > 0 || vh < 1.5 ? (vh < 1.5 ? s.heading : this.yaw.x) : Math.atan2(vel.x, -vel.z);
    const yaw = this.yaw.x = this.yaw.step(this.yaw.x + angleDiff(frame(target), this.yaw.x), dt * soft);
    const slope = this.slope.step(this.descent(s, yaw), dt), k = smooth(0, 33, this.speed.step(s.speed, dt));
    const shift = this.shift.step(this.wantShift(s), dt), rise = this.rise.step(s.grounded ? 0 : 0.7, dt);
    const back = 4.6 + 0.75 * k, high = 2.05 - 0.25 * k + rise, dx = Math.sin(yaw), dz = -Math.cos(yaw);
    // Vertical follow is slightly soft so rollers read as motion instead of camera jitter.
    const y = this.base.x = clamp(this.base.step(pos.y, dt * 1.6), pos.y - 1.2, pos.y + 1.2);
    // On a traverse the lens swings round behind the skis and climbs a little, so the grooves lie open to view while it still looks down the fjord.
    const turn = Math.abs(yaw) / (42 * DEG), behind = yaw * (1 + 0.32 * turn * turn), bx = Math.sin(behind), bz = -Math.cos(behind);
    this.eye.set(pos.x - bx * back, y + back * slope * 0.74 + high + 0.80 * turn * turn, pos.z - bz * back);
    this.clear(s, w, dt);
    this.hitT += dt;
    if (this.hitT < 0.35) this.eye.y -= this.hitA * Math.sin(this.hitT * 7 * Math.PI * 2 * 0.5) * Math.exp(-this.hitT * 7) * 1.6;
    const ahead = 9;
    this.look.set(pos.x + dx * ahead - dz * shift, y - ahead * slope * 0.40 + 1.38 + 0.4 * rise, pos.z + dz * ahead + dx * shift);
    // On a traverse the lens may be lifted high over the slope: tip it down until the boots clear the lower edge.
    const fov = this.fov.step(this.wantFov(s), dt), flat = Math.hypot(this.look.x - this.eye.x, this.look.z - this.eye.z);
    const boots = Math.atan2(this.eye.y - pos.y, Math.hypot(pos.x - this.eye.x, pos.z - this.eye.z)), pitch = boots - fov * 0.5 * DEG * lerp(0.79, 0.60, smooth(0.25, 0.8, Math.abs(shift) / 2.2));
    this.look.y = Math.min(this.look.y, this.eye.y - Math.tan(Math.min(pitch, 1.2)) * flat);
    const roll = this.calm ? 0 : clamp(this.roll.step(s.crashT > 0 ? 0 : s.lean * 0.22, dt), -9 * DEG, 9 * DEG);
    this.apply(fov, roll);
  }

  /** Lifts the eye clear of the snow at itself and along the sight line: up fast, down slowly. */
  private clear(s: SimState, w: SimWorld, dt: number): void {
    const { eye } = this;
    let need = Math.max(0, w.hf.height(eye.x, eye.z) + 1.3 - eye.y);
    for (const t of [0.25, 0.5, 0.75]) {
      const x = lerp(eye.x, s.pos.x, t), z = lerp(eye.z, s.pos.z, t), y = lerp(eye.y, s.pos.y + 1, t), gap = 1.3 * (1 - t) + 0.35 * t;
      need = Math.max(need, Math.min(4, (w.hf.height(x, z) + gap - y) / (1 - t)));
    }
    this.lift += (need - this.lift) * (1 - Math.exp(-dt * (need > this.lift ? 18 : 3)));
    eye.y += this.lift;
    // Hard floor in case the smoothing lags behind a sudden rise.
    eye.y = Math.max(eye.y, w.hf.height(eye.x, eye.z) + 0.8);
  }

  private arrival(v: VillageLayout, w: SimWorld, dt: number): void {
    this.arrivalT += dt;
    arrivalView(v, this.arrivalT, this.eye, this.look);
    this.eye.y = Math.max(this.eye.y, w.hf.height(this.eye.x, this.eye.z) + 1.3);
    this.apply(52, 0);
  }

  private blendIn(dt: number): void {
    if (this.blend >= 1) return;
    this.blend = Math.min(1, this.blend + dt / this.blendTime);
    const k = inOut(this.blend), { cam } = this, arc = this.mode === 'arrival' ? Math.sin(k * Math.PI) * 7 : 0;
    cam.position.lerpVectors(this.from.p, this.eye, k); cam.position.y += arc;
    cam.quaternion.slerpQuaternions(this.from.q, this.q, k);
    cam.fov = lerp(this.from.fov, cam.fov, k);
    cam.updateProjectionMatrix(); cam.updateMatrixWorld();
  }

  private apply(fov: number, roll: number): void {
    const { cam } = this;
    this.q.setFromRotationMatrix(this.m.lookAt(this.eye, this.look, UP));
    if (roll) this.q.multiply(this.rq.setFromAxisAngle(_z, -roll));
    cam.position.copy(this.eye); cam.quaternion.copy(this.q); cam.fov = fov;
    cam.updateProjectionMatrix(); cam.updateMatrixWorld();
  }
}

const _z = new Vector3(0, 0, 1);

/**
 * Lens bearing for a direction of travel. Small turns are followed almost fully; a traverse swings the view at most
 * ~40 degrees off the fjord, so the way down never leaves the frame and the skier shows a three-quarter side.
 */
const frame = (travel: number): number => 42 * DEG * Math.tanh(travel / (48 * DEG));

/** Low over the water beside the pier: cabins, gold columns, aurora, and the mountain just skied. */
export function arrivalView(v: VillageLayout, t: number, eye: Vector3, look: Vector3): void {
  const drift = 0.25 * Math.min(t, 40);
  eye.set(v.centre.x + (62 - drift) * v.side, 3.4, v.shoreZ - 46);
  look.set(v.centre.x - 30 * v.side, 7, v.shoreZ);
}
