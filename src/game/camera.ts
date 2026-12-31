import * as THREE from 'three';
import { clamp, damp, lerp, sat, smooth, wrapPi } from '../core/math.ts';
import type { HeightField } from '../world/heightfield.ts';
import type { SkierSim } from './physics.ts';

export type View = 'chase' | 'far' | 'helmet';
export const VIEWS: View[] = ['chase', 'far', 'helmet'];

/**
 * Chase camera. Angles are smoothed rather than positions, so it never lags at speed, and the terrain
 * itself is used to keep the horizon and the fjord in frame on steep pitches.
 */
export class CameraRig {
  readonly cam: THREE.PerspectiveCamera;
  view: View = 'chase';
  private field: HeightField;
  private yaw = 0; private pitch = -0.25; private dist = 6.4; private roll = 0; private lift = 0; private fov = 62;
  private y = 0; private shakeAmt = 0; private side = 0; private kick = 0; private hy = 0;
  private vy = 0; private distT = 6.2; private liftT = 1.6; private air = 0;
  private look = new THREE.Vector3();
  reducedMotion = false;

  constructor(field: HeightField) {
    this.field = field;
    this.cam = new THREE.PerspectiveCamera(62, 1, 0.4, 32000);
    this.cam.rotation.order = 'YXZ';
  }

  snap(s: SkierSim) {
    this.yaw = this.hy = s.heading;
    this.pitch = -0.24;
    this.dist = 6.2; this.roll = 0; this.lift = 0; this.fov = 62; this.y = s.y; this.vy = s.vy; this.distT = 6.2; this.liftT = 0; this.air = 0; this.shakeAmt = 0; this.side = 0; this.kick = 0;
  }

  shake(a: number) { this.shakeAmt = Math.min(1, this.shakeAmt + a); }
  punch(a: number) { this.kick = Math.min(1.4, this.kick + a); }

  follow(s: SkierSim, x: number, y: number, z: number, dt: number, time: number, head: THREE.Vector3) {
    const c = this.cam;
    const sp = Math.hypot(s.vx, s.vz);
    const fast = sat((s.speed - 6) / 26);
    const airborne = !s.grounded && !s.tumble;
    const course = sp > 1.5 ? Math.atan2(s.vx, -s.vz) : s.heading;
    // Follow where the body is going, leaning a little into where the skis point.
    const goal = course + wrapPi(s.heading - course) * 0.3;
    this.yaw += clamp(wrapPi(goal - this.yaw) * (1 - Math.exp(-(airborne ? 2.2 : lerp(3.4, 5.4, fast)) * dt)), -2.4 * dt, 2.4 * dt);
    this.shakeAmt = damp(this.shakeAmt, 0, 5.5, dt);
    this.kick = damp(this.kick, 0, 4.5, dt);
    const motion = this.reducedMotion ? 0.25 : 1;

    this.fov = damp(this.fov, 61 + 15 * fast * motion + (airborne ? 3 : 0) + this.kick * 5 * motion, 3.5, dt);
    this.roll = damp(this.roll, -clamp(s.latG, -2, 2) * 0.062 * motion, 5, dt);
    c.fov = this.fov;

    c.near = this.view === 'helmet' ? 0.16 : 0.4;
    if (this.view === 'helmet') {
      const turn = wrapPi(s.heading + (airborne ? s.spin : 0) + s.steer * 0.16 - this.hy) * (1 - Math.exp(-11 * dt));
      this.hy += clamp(turn, -7 * dt, 7 * dt);
      const fx = Math.sin(this.hy), fz = -Math.cos(this.hy);
      c.position.copy(head).addScaledVector(new THREE.Vector3(fx, 0, fz), 0.16);
      c.position.y = Math.max(c.position.y, this.field.heightAt(c.position.x, c.position.z) + 0.4);
      const sl = Math.atan2(fx * s.nx + fz * s.nz, s.ny);
      this.pitch = damp(this.pitch, -sl * 0.62 - 0.09, 6, dt);
      c.rotation.set(this.pitch + (airborne ? s.flip : 0), -this.hy, this.roll * 3.2);
      c.fov = this.fov + 12;
      this.applyShake(time, motion * 0.6);
      return;
    }

    const far = this.view === 'far';
    const fx = Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    // Two-stage smoothing keeps the camera's own velocity continuous through take-off and touchdown.
    this.air = damp(this.air, airborne ? 1 : 0, 5, dt);
    this.distT = damp(this.distT, (far ? 10.5 : 5.2) + 1.7 * fast + this.air * 2.3, 5, dt);
    this.dist = damp(this.dist, this.distT, 5, dt);
    this.liftT = damp(this.liftT, (far ? 2.6 : 1.55) + 0.35 * fast + this.air * 0.5, 5, dt);
    this.lift = damp(this.lift, this.liftT, 5, dt);
    this.side = damp(this.side, -s.steer * 0.55 * fast, 3, dt);
    // Vertical follow with velocity feed-forward: no lag in free fall, a soft dip into each landing.
    this.vy = damp(this.vy, s.vy, 14, dt);
    this.y += this.vy * dt + (y - this.y) * (1 - Math.exp(-9 * dt));

    // Behind a skier on a slope is uphill: ride above the snow there, looking down the mountain.
    const bx = x - fx * this.dist - fz * this.side, bz = z - fz * this.dist + fx * this.side;
    let ground = -1e9;
    for (const k of [0, 0.35, 0.7]) ground = Math.max(ground, this.field.heightAt(lerp(bx, x, k), lerp(bz, z, k)) - k * 0.6);
    const g0 = this.field.heightAt(bx, bz);
    // Smooth maximum, so cresting terrain lifts the camera instead of kicking it.
    const free = this.y + this.lift + (g0 - this.field.heightAt(x, z)) * 0.42, floor = ground + 1.05;
    const mix = Math.max(0, 1.6 - Math.abs(free - floor)) / 1.6;
    const want = Math.max(free, floor) + mix * mix * 0.4;
    this.hy = Number.isFinite(this.hy) ? this.hy : 0;
    c.position.set(bx, want, bz);

    // Aim down the line, but keep the world in frame.
    const aheadD = 13 + 12 * fast;
    const ax = x + fx * aheadD, az = z + fz * aheadD;
    const ay = lerp(this.field.heightAt(ax, az), this.y, 0.52) + 1.1;
    this.look.set(ax, ay, az);
    const flat = Math.hypot(ax - bx, az - bz);
    let pitch = Math.atan2(ay - want, flat);
    if (airborne) {
      // In the air, tip down to reveal the landing.
      const lp = Math.atan2(s.landY - want + 1.5, Math.max(4, Math.hypot(s.landX - bx, s.landZ - bz)));
      pitch = lerp(pitch, Math.min(pitch, lp), 0.35 * this.air * smooth(0.25, 0.9, s.airTime));
    }
    // The rider must never leave the frame.
    const rp = Math.atan2(this.y + 0.9 - want, Math.hypot(x - bx, z - bz));
    const half = (this.fov * Math.PI) / 360;
    pitch = clamp(pitch, rp - half * 0.7, rp + half * 0.62);
    this.pitch = damp(this.pitch, pitch, 7, dt);
    c.rotation.set(this.pitch - this.kick * 0.012, -this.yaw, this.roll);
    this.applyShake(time, motion);
  }

  private applyShake(t: number, k: number) {
    const a = this.shakeAmt * this.shakeAmt * k;
    if (a > 0.0004) {
      this.cam.rotation.x += Math.sin(t * 41) * 0.022 * a;
      this.cam.rotation.z += Math.sin(t * 33 + 1) * 0.024 * a;
      this.cam.position.y += Math.sin(t * 47 + 2) * 0.09 * a;
    }
    this.cam.updateProjectionMatrix();
  }

  /** Slow crane over the summit for the title. */
  title(s: SkierSim, t: number) {
    const c = this.cam;
    const a = Math.sin(t * 0.06) * 0.24;
    const r = 11 + Math.sin(t * 0.045) * 1.2;
    const px = s.x + 2.4 - Math.sin(a) * r, pz = s.z + Math.cos(a) * r;
    const py = Math.max(s.y + 8.6 + Math.sin(t * 0.07) * 0.6, this.field.heightAt(px, pz) + 2.0);
    c.position.set(px, py, pz);
    c.rotation.set(-0.30, 0.01 - a * 0.7, 0);
    c.fov = 60;
    c.updateProjectionMatrix();
  }

  /** Finish: settle low by the skier with the fjord behind, then drift around. */
  finish(s: SkierSim, t: number, dt: number) {
    const c = this.cam;
    const k = smooth(0, 4.5, t);
    const a = lerp(this.yaw, 0.0, k) + 0.42 * smooth(1, 14, t) * Math.cos(t * 0.06);
    const r = lerp(this.dist, 7.6, k);
    const px = s.x - Math.sin(a) * r + 1.6 * k, pz = s.z + Math.cos(a) * r;
    const py = Math.max(this.field.heightAt(px, pz) + 1.2, s.y + lerp(this.lift, 2.1, k));
    const e = 1 - Math.exp(-5 * dt);
    c.position.x += (px - c.position.x) * Math.max(e, 1 - k); c.position.y += (py - c.position.y) * e; c.position.z += (pz - c.position.z) * Math.max(e, 1 - k);
    this.pitch = damp(this.pitch, 0.03, 1.6, dt);
    this.roll = damp(this.roll, 0, 3, dt);
    this.fov = damp(this.fov, 58, 1.5, dt);
    c.fov = this.fov;
    const cy = c.rotation.y;
    c.rotation.set(this.pitch, cy + wrapPi(-a - 0.05 - cy) * (1 - Math.exp(-3 * dt)), this.roll);
    c.updateProjectionMatrix();
  }
}
