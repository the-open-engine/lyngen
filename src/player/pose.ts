import * as THREE from 'three';
import { clamp, damp, lerp, smoothstep, wrapAngle } from '../core/rng.ts';
import { HIT } from '../core/config.ts';
import type { SkierState } from '../physics/SkierSim.ts';
import type { HeightField } from '../world/heightfield.ts';
import { BODY, PART, SCARF_LINKS } from './Skier.ts';

const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);
const vx = new THREE.Vector3();
const vy = new THREE.Vector3();
const vz = new THREE.Vector3();
const q1 = new THREE.Quaternion();
const q2 = new THREE.Quaternion();
const one = new THREE.Vector3(1, 1, 1);

/** Bone matrix from joint `a` to `b`, with -Z turned toward `front`. */
function bone(out: THREE.Matrix4, a: THREE.Vector3, b: THREE.Vector3, front: THREE.Vector3): void {
  vy.subVectors(a, b).normalize();
  vz.copy(front).multiplyScalar(-1).addScaledVector(vy, front.dot(vy));
  if (vz.lengthSq() < 1e-6) vz.set(0, 0, 1).addScaledVector(vy, -vy.z);
  vz.normalize();
  vx.crossVectors(vy, vz);
  out.makeBasis(vx, vy, vz).setPosition(a);
}

const ikD = new THREE.Vector3();
const ikH = new THREE.Vector3();
/** Two-bone IK. Returns the middle joint; pulls `end` in when it is out of reach. */
function solve(root: THREE.Vector3, end: THREE.Vector3, l1: number, l2: number, hint: THREE.Vector3, mid: THREE.Vector3): void {
  ikD.subVectors(end, root);
  const max = (l1 + l2) * 0.995;
  let d = ikD.length();
  if (d > max) {
    ikD.multiplyScalar(max / d);
    end.copy(root).add(ikD);
    d = max;
  }
  d = Math.max(d, Math.abs(l1 - l2) + 0.02);
  const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  ikD.normalize();
  ikH.copy(hint).addScaledVector(ikD, -hint.dot(ikD)).normalize();
  mid.copy(root).addScaledVector(ikD, a).addScaledVector(ikH, h);
}

export interface PoseView {
  x: number; y: number; z: number;
  yaw: number;
  courseYaw: number;
  time: number;
  finished: number;
}

/** Turns simulation state into 20 part matrices. Every angle comes from physics, never from key state. */
export class SkierPose {
  /** World position of the lamp, for the headlamp uniform. */
  readonly lamp = new THREE.Vector3();
  readonly lampDir = new THREE.Vector3(0, 0, -1);
  /** Ski centres in world space, left then right, for tracks and spray. */
  readonly skis = [new THREE.Vector3(), new THREE.Vector3()];
  readonly chest = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly root = new THREE.Matrix4();
  private comp = 0;
  private compV = 0;
  private air = 0;
  private brakeSide = 1;
  private wobble = 0;
  private readonly scarf = Array.from({ length: SCARF_LINKS + 1 }, () => new THREE.Vector3());
  private readonly scarfV = Array.from({ length: SCARF_LINKS + 1 }, () => new THREE.Vector3());
  private fresh = true;

  reset(): void {
    this.comp = 0;
    this.compV = 0;
    this.air = 0;
    this.brakeSide = 1;
    this.wobble = 0;
    this.fresh = true;
  }

  impact(speed: number): void {
    this.compV += Math.min(9, speed * 0.85);
  }

  update(st: SkierState, view: PoseView, field: HeightField, parts: THREE.Matrix4[], dt: number): void {
    // Leg suspension: 6 Hz, damping ratio 0.7.
    const w = 6 * 2 * Math.PI;
    let left = dt;
    while (left > 0) {
      const h = Math.min(left, 1 / 120);
      this.compV += (-w * w * this.comp - 2 * 0.7 * w * this.compV) * h;
      this.comp = clamp(this.comp + this.compV * h, -0.08, 0.35);
      left -= h;
    }
    const brake = st.brake * (1 - 0.72 * view.finished);
    const airborne = !st.grounded;
    const reach = airborne ? 1 - smoothstep(0.30, 0.08, st.airLeft) : 0;
    this.air += ((airborne ? reach : 0) - this.air) * damp(airborne ? 9 : 14, dt);
    const air = this.air;
    this.wobble = st.wobble > 0 ? st.wobble / HIT.wobble : this.wobble * (1 - damp(10, dt));

    // Orientation of the ski plane.
    if (airborne) {
      const sp = Math.max(4, Math.hypot(st.vx, st.vy, st.vz));
      vy.set(-st.vx * st.vy, sp * sp - st.vy * st.vy, -st.vz * st.vy).normalize().lerp(Y, 0.35).normalize();
      if (st.airLeft < 0.3) vy.lerp(vx.set(st.nx, st.ny, st.nz), 0.5).normalize();
    } else vy.set(st.nx, st.ny, st.nz);
    if (this.fresh) this.up.copy(vy);
    else this.up.lerp(vy, damp(airborne ? 6 : 24, dt)).normalize();

    if (Math.abs(st.edge) > 0.08) this.brakeSide = Math.sign(st.edge);
    const brakeYaw = st.brake * this.brakeSide * 1.22;
    const heading = view.yaw + st.spin + st.shifty + brakeYaw;
    const rel = wrapAngle(heading - view.courseYaw);
    const f = vx.set(Math.sin(heading), 0, -Math.cos(heading));
    f.addScaledVector(this.up, -f.dot(this.up)).normalize();
    const forward = f.clone();
    const right = new THREE.Vector3().crossVectors(forward, this.up);
    this.root.makeBasis(right, this.up, forward.clone().negate()).setPosition(view.x, view.y, view.z);

    const tumble = st.tumble > 0 ? 1 - st.tumble / HIT.tumbleLock : 0;
    if (tumble > 0) {
      const roll = smoothstep(0, HIT.tumbleRoll / HIT.tumbleLock, tumble) * Math.PI * 2;
      const lift = Math.sin(Math.min(1, tumble / 0.7) * Math.PI) * 0.35;
      q1.setFromAxisAngle(X, -roll);
      this.root.multiply(new THREE.Matrix4().makeTranslation(0, 0.5 + lift, 0));
      this.root.multiply(new THREE.Matrix4().makeRotationFromQuaternion(q1));
      this.root.multiply(new THREE.Matrix4().makeTranslation(0, -0.5, 0));
    }

    const wob = Math.sin(view.time * 24) * this.wobble * 0.12;
    const slopeLean = airborne ? 0 : Math.atan2(right.y, Math.max(0.2, this.up.y)) * 0.9;
    const lean = clamp(st.lean + slopeLean + brake * this.brakeSide * 0.34 + wob, -1.12, 1.12);
    const carve = Math.min(1, Math.abs(st.lean) / 0.8);
    const ball = tumble > 0 ? smoothstep(1, 0.75, tumble) : 0;
    const crouch = clamp(
      0.24 + 0.50 * st.tuck * (1 - air) + 0.24 * brake + this.comp * 1.9 + carve * 0.18 + air * (0.42 + 0.2 * st.grab) + ball * 0.6 - view.finished * 0.16,
      0, 1,
    );
    const hipH = lerp(0.97, 0.47, crouch);
    const breathe = Math.sin(view.time * 1.9) * 0.008 * (1 - st.tuck);
    const hip = new THREE.Vector3(Math.sin(lean) * hipH, Math.cos(lean) * hipH + breathe, 0.05 + 0.17 * crouch - 0.05 * air);
    const inside = Math.sign(lean) || 1;

    // Skis: each follows its own snow height, edged toward the inside of the turn.
    const edgeRoll = airborne ? st.lean * 0.4 : clamp(st.lean * 1.05 + brake * this.brakeSide * 0.55 + slopeLean * 0.45, -1.05, 1.05);
    const spread = 0.135 + 0.07 * carve + 0.05 * brake + 0.03 * this.comp;
    const ankles = [new THREE.Vector3(), new THREE.Vector3()];
    const inv = new THREE.Matrix4();
    for (let k = 0; k < 2; k++) {
      const s = k === 0 ? -1 : 1;
      const lead = s === inside ? -0.13 * carve - 0.05 * brake : 0.06 * carve;
      const pos = new THREE.Vector3(s * spread, 0, lead + (airborne ? s * 0.03 : 0));
      const m = parts[k === 0 ? PART.skiL : PART.skiR];
      vz.copy(pos).applyMatrix4(this.root);
      if (!airborne && tumble === 0) {
        const lift = clamp((field.height(vz.x, vz.z) - vz.y) * this.up.y, -0.16, 0.2);
        pos.y += lift + 0.004 + Math.abs(Math.sin(edgeRoll)) * 0.045;
      } else pos.y += air * 0.02;
      q1.setFromAxisAngle(Z, -edgeRoll);
      if (airborne) q1.multiply(q2.setFromAxisAngle(X, 0.10 * air));
      m.compose(pos, q1, one);
      ankles[k].set(0, BODY.ankle, 0.03).applyMatrix4(m);
      m.premultiply(this.root);
      this.skis[k].setFromMatrixPosition(m);
    }

    // Upper body: quiet, countering the skis and facing down the hill.
    const counter = clamp(rel, -1.7, 1.7);
    const flex = 0.36 + 0.86 * st.tuck * (1 - air * 0.5) + this.comp * 1.5 + 0.12 * carve + 0.16 * brake + air * 0.30 + ball * 0.9 - view.finished * 0.26;
    const tm = parts[PART.torso];
    const qt = new THREE.Quaternion()
      .setFromAxisAngle(Y, counter * 0.55)
      .multiply(q1.setFromAxisAngle(Z, -lean * 0.52))
      .multiply(q2.setFromAxisAngle(X, -flex));
    tm.compose(vz.copy(hip).addScaledVector(Y, 0.07), qt, one);
    const qp = new THREE.Quaternion()
      .setFromAxisAngle(Y, counter * 0.22)
      .multiply(q1.setFromAxisAngle(Z, -lean * 0.8))
      .multiply(q2.setFromAxisAngle(X, -flex * 0.42));
    parts[PART.pelvis].compose(hip, qp, one);

    const neck = new THREE.Vector3(0, 0.485, -0.015).applyMatrix4(tm);
    const qh = new THREE.Quaternion()
      .setFromAxisAngle(Y, counter * 0.86)
      .multiply(q1.setFromAxisAngle(Z, -lean * 0.25))
      .multiply(q2.setFromAxisAngle(X, -0.10 + 0.18 * st.tuck + view.finished * 0.48 - ball * 0.8));
    parts[PART.head].compose(neck, qh, one);

    // Legs.
    const knee = new THREE.Vector3();
    const front = new THREE.Vector3();
    for (let k = 0; k < 2; k++) {
      const s = k === 0 ? -1 : 1;
      const h = new THREE.Vector3(s * BODY.hipX, -0.03, 0).applyMatrix4(parts[PART.pelvis]);
      front.set(Math.sin(lean) * 0.55 + s * 0.10, 0.1, -1).normalize();
      solve(h, ankles[k], BODY.thigh, BODY.shin, front, knee);
      bone(parts[k === 0 ? PART.thighL : PART.thighR], h, knee, front);
      bone(parts[k === 0 ? PART.shinL : PART.shinR], knee, ankles[k], front);
    }

    // Arms and poles.
    const push = st.poling * (st.speed < 7 ? 1 : 0);
    const stroke = Math.sin(view.time * 6.2);
    for (let k = 0; k < 2; k++) {
      const s = k === 0 ? -1 : 1;
      const isIn = s === inside ? 1 : 0;
      const hand = new THREE.Vector3(s * 0.34, 0.20, -0.44);
      hand.lerp(vz.set(s * 0.085, 0.24, -0.62), st.tuck * (1 - air));
      hand.x += s * 0.10 * carve * (1 - isIn);
      hand.y += carve * (isIn ? -0.24 : 0.10) * (1 - st.tuck);
      hand.lerp(vz.set(s * 0.56, 0.36, -0.20), air * 0.8 * (1 - st.grab));
      hand.lerp(vz.set(s * 0.46, 0.24, -0.34), brake * 0.7);
      hand.lerp(vz.set(s * 0.32, 0.20 - 0.12 * stroke, -0.22 - 0.34 * stroke), push);
      hand.lerp(vz.set(s * 0.30, 0.10, -0.34), view.finished);
      hand.applyAxisAngle(Y, counter * 0.5);
      hand.add(hip);
      if (st.grab > 0.01 && k === 1) {
        const m = inv.copy(this.root).invert().multiply(parts[PART.skiR]);
        hand.lerp(vz.set(0.12, 0.16, -0.16).applyMatrix4(m), st.grab);
      }
      const shoulder = new THREE.Vector3(s * BODY.shoulderX, BODY.shoulderY, 0).applyMatrix4(tm);
      const elbow = new THREE.Vector3();
      front.set(s * 0.75, -0.55, 0.45).normalize();
      solve(shoulder, hand, BODY.upperArm, BODY.foreArm, front, elbow);
      bone(parts[k === 0 ? PART.armL : PART.armR], shoulder, elbow, vz.set(0, 0, -1).clone());
      bone(parts[k === 0 ? PART.foreL : PART.foreR], elbow, hand, Y);
      const poleDir = new THREE.Vector3(s * 0.16, -0.62, 0.60)
        .lerp(vz.set(s * 0.10, 0.02, 1), st.tuck * (1 - air))
        .lerp(vz.set(s * 0.30, -0.55, 0.75), air)
        .lerp(vz.set(s * 0.05, -0.95, 0.30 + 0.30 * stroke), push)
        .lerp(vz.set(s * 0.10, -1, -0.02), view.finished)
        .normalize();
      const tipAt = hand.clone().add(poleDir);
      bone(parts[k === 0 ? PART.poleL : PART.poleR], hand, tipAt, Z);
    }

    for (let i = 0; i < PART.scarf; i++) {
      if (i === PART.skiL || i === PART.skiR) continue;
      parts[i].premultiply(this.root);
    }
    this.lamp.set(0, 0.215, -0.16).applyMatrix4(parts[PART.head]);
    this.lampDir.set(0, -0.30, -1).transformDirection(parts[PART.head]);
    this.chest.set(0, 0.3, 0).applyMatrix4(tm);
    this.updateScarf(st, view, parts, dt);
    this.fresh = false;
  }

  private updateScarf(st: SkierState, view: PoseView, parts: THREE.Matrix4[], dt: number): void {
    const p = this.scarf;
    p[0].set(0.05, 0.49, 0.075).applyMatrix4(parts[PART.torso]);
    const wind = new THREE.Vector3(-st.vx, -st.vy, -st.vz).multiplyScalar(1.1);
    wind.x += 1.6;
    if (this.fresh) {
      for (let i = 1; i <= SCARF_LINKS; i++) {
        p[i].copy(p[i - 1]).addScaledVector(vz.copy(wind).add(vy.set(0, -4, 0)).normalize(), BODY.scarf);
        this.scarfV[i].set(0, 0, 0);
      }
    }
    const h = Math.min(dt, 1 / 30);
    for (let i = 1; i <= SCARF_LINKS; i++) {
      // Cloth relaxes toward the relative wind, with flutter growing toward the free end.
      const gust = 1.2 + st.speed * 0.42;
      const flap = Math.sin(view.time * 15 - i * 1.55) * gust;
      vz.copy(wind);
      vz.y -= 7.5 - flap;
      vz.x += Math.cos(view.time * 11 - i * 1.2) * gust * 0.7;
      vz.normalize().multiplyScalar(BODY.scarf).add(p[i - 1]);
      p[i].lerp(vz, damp(26 - i * 2, h));
      vy.subVectors(p[i], p[i - 1]).setLength(BODY.scarf);
      p[i].copy(p[i - 1]).add(vy);
      vx.set(this.root.elements[8], this.root.elements[9], this.root.elements[10]).addScaledVector(this.up, 0.6);
      const front = vx.clone();
      bone(parts[PART.scarf + i - 1], p[i - 1], p[i], front);
    }
  }
}
