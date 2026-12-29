import { Quaternion, Vector3 } from 'three';
import { clamp, DEG, lerp, smooth, Spring } from '../core/math';
import { CRASH_TIME, MAX_LEAN } from '../physics/skierSim';
import type { SimState } from '../physics/types';
import type { Heightfield } from '../terrain/heightfield';
import { B, LEN, SIDE, type SkierRig } from './rig';

const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1);
const v = () => new Vector3();

type Hand = [out: number, up: number, fwd: number];
export interface PoseContext { hf: Heightfield; time: number; arrival: boolean; summit: boolean }

interface PoseBlend { lean: number; l01: number; air: number; tuck: number; brake: number; still: number; dip: number; reach: number; grab: number }
interface HandSpec { sgn: number; outside: number; b: PoseBlend }
interface IkSpec { root: Vector3; end: Vector3; l1: number; l2: number; hint: Vector3 }

/** Turns simulation state into joint transforms: targets, then springs, then two-bone IK. */
export class SkierPose {
  readonly foot = [v(), v()];
  readonly chest = v();
  readonly right = v(); readonly up = v(); readonly fwd = v();
  skid = 0;

  private lean = new Spring(0, 9); private hip = new Spring(0.9, 14, 0.8); private pitch = new Spring(0.2, 9); private brake = new Spring(0, 9);
  private air = new Spring(0, 10); private tuck = new Spring(0, 7); private still = new Spring(1, 4); private dip = new Spring(0, 13, 0.62);
  private hands = [0, 1].map(() => [new Spring(0.2, 7), new Spring(-0.3, 7), new Spring(0.3, 7)]);
  private skidSide = 1;
  private surf = new Vector3(0, 1, 0);
  private inv = new Quaternion();

  constructor(private rig: SkierRig) {}

  land(vn: number): void { this.dip.v += clamp(vn * 0.045, 0.08, 0.38) * 13 * 2.2; }

  snap(s: SimState, ctx: PoseContext): void {
    this.surf.set(s.normal.x, s.normal.y, s.normal.z);
    this.dip.reset(0);
    for (let i = 0; i < 60; i++) this.update(s, ctx, 0.05);
  }

  private sampleBlend(s: SimState, ctx: PoseContext, dt: number): PoseBlend {
    const flying = !s.grounded && s.airtime > 0.05 ? 1 : 0;
    const lean = this.lean.step(s.lean, dt), l01 = Math.min(1, Math.abs(lean) / MAX_LEAN), air = this.air.step(flying, dt);
    const tuck = this.tuck.step(s.tuck * (1 - flying * 0.4), dt), brake = this.brake.step(s.brake * (1 - flying), dt);
    const still = this.still.step(ctx.summit || (ctx.arrival && s.speed < 1.5) ? 1 : 0, dt), dip = Math.max(-0.05, this.dip.step(0, dt));
    if (s.brake < 0.1 && Math.abs(s.lean) > 0.1) this.skidSide = Math.sign(s.lean);
    const reach = flying && s.vel.y < 0 ? 1 - smooth(0.25, 1.6, s.pos.y - ctx.hf.height(s.pos.x + s.vel.x * 0.12, s.pos.z + s.vel.z * 0.12)) : 0;
    return { lean, l01, air, tuck, brake, still, dip, reach, grab: air * smooth(0.45, 0.75, s.airtime) * (1 - reach) };
  }

  private updateRoot(s: SimState, flying: number, dt: number): void {
    const root = this.rig.root;
    this.surf.lerp(this.right.set(s.normal.x, s.normal.y, s.normal.z).lerp(Y, flying * 0.55), 1 - Math.exp(-dt * (flying ? 4 : 20))).normalize();
    const { up, fwd, right } = this;
    up.copy(this.surf);
    fwd.set(Math.sin(s.heading), 0, -Math.cos(s.heading)).addScaledVector(up, -(Math.sin(s.heading) * up.x - Math.cos(s.heading) * up.z)).normalize();
    right.crossVectors(fwd, up);
    root.position.set(s.pos.x, s.pos.y, s.pos.z);
    rootBasis(root.quaternion, right, up, fwd);
    if (s.crashT > 0) this.tumble(s, root.quaternion, root.position);
    this.inv.copy(root.quaternion).invert();
  }

  private updateFeet(s: SimState, ctx: PoseContext, b: PoseBlend, hip: number): void {
    const root = this.rig.root, skid = this.skid, lift = b.air * Math.max(0, 0.84 - hip) * 0.7, stance = 0.18 + 0.03 * b.l01;
    for (const i of [0, 1]) {
      const sgn = i ? 1 : -1, o = i * SIDE, inside = sgn * Math.sign(b.lean) * b.l01;
      const lead = -0.12 * inside * (1 - b.air) - 0.03, f = _d.set(sgn * stance, 0, lead).applyAxisAngle(Y, -skid);
      const roll = b.lean * 0.92 * (1 - b.air) - 34 * DEG * b.brake * this.skidSide;
      if (s.grounded && s.crashT <= 0) {
        const w = _e.copy(f).applyQuaternion(root.quaternion).add(root.position);
        f.y += clamp((ctx.hf.height(w.x, w.z) - w.y) * this.surf.y, -0.16, 0.16);
      }
      f.y += lift + b.air * (i ? 0.05 : -0.02) + 0.006 + Math.abs(Math.sin(roll)) * 0.06;
      const ski = _e.set(0, 0, 1).applyAxisAngle(X, (8 * b.air * (1 - b.reach) - 4 * b.grab * sgn) * DEG).applyAxisAngle(Y, -skid + sgn * 0.02);
      const skiUp = _f.copy(Y).applyAxisAngle(_g.copy(ski).negate(), roll).normalize();
      this.foot[i].copy(f).applyQuaternion(root.quaternion).add(root.position);
      ankle[i].copy(f).addScaledVector(skiUp, LEN.ankle);
      this.rig.set(B.foot + o, ankle[i], skiUp, ski);
    }
  }

  private updateLimbs(s: SimState, b: PoseBlend, dt: number, spine: Vector3, torsoUp: Vector3): void {
    const tr = _R.crossVectors(spine, _back).normalize(), hr = _g.crossVectors(_hipsUp, _hipBack).normalize();
    for (const i of [0, 1]) {
      const sgn = i ? 1 : -1, o = i * SIDE, hipJ = _s1.copy(_pel).addScaledVector(hr, sgn * 0.105);
      const hint = _s2.copy(_hipBack).multiplyScalar(-1).addScaledVector(X, sgn * 0.16 + Math.sin(b.lean) * 0.45);
      solve({ root: hipJ, end: ankle[i], l1: LEN.thigh, l2: LEN.shin, hint }, knee);
      this.rig.set(B.thigh + o, hipJ, _s4.subVectors(hipJ, knee), _hipBack);
      this.rig.set(B.shin + o, knee, _s4.subVectors(knee, ankle[i]), _hipBack);
    }
    for (const i of [0, 1]) {
      const sgn = i ? 1 : -1, o = i * SIDE, outside = -sgn * Math.sign(b.lean) * b.l01;
      const t = handTarget({ sgn, outside, b }), S = this.hands[i];
      const shoulder = _s1.copy(_ch).addScaledVector(spine, 0.18).addScaledVector(tr, sgn * 0.205);
      const wave = s.crashT > 0 ? Math.sin(s.crashT * 17 + i * 2) * 0.3 : 0;
      const a = S[0].step(t[0] + Math.abs(wave), dt), u = S[1].step(t[1] + wave, dt), c = S[2].step(t[2], dt);
      const hand = _s2.copy(shoulder).addScaledVector(tr, sgn * a).addScaledVector(torsoUp, u).addScaledVector(Z, -c);
      const len = hand.distanceTo(shoulder), max = LEN.uarm + LEN.farm - 0.015;
      if (len > max) hand.lerp(shoulder, 1 - max / len);
      const hint = _s3.copy(torsoUp).multiplyScalar(-0.8).addScaledVector(tr, sgn * 0.75).addScaledVector(Z, 0.35);
      solve({ root: shoulder, end: hand, l1: LEN.uarm, l2: LEN.farm, hint }, knee);
      this.rig.set(B.uarm + o, shoulder, _s4.subVectors(shoulder, knee), Z);
      this.rig.set(B.farm + o, knee, _s4.subVectors(knee, hand), Z);
      this.setPole(o, sgn, hand, b);
    }
  }

  update(s: SimState, ctx: PoseContext, dt: number): void {
    const b = this.sampleBlend(s, ctx, dt);
    this.updateRoot(s, !s.grounded && s.airtime > 0.05 ? 1 : 0, dt);
    const breathe = Math.sin(ctx.time * 1.7) * 0.008;
    let h = lerp(lerp(lerp(0.82 - 0.17 * b.l01 * (1 - b.tuck), 0.6, b.tuck), 0.7, b.brake), 0.9, b.still);
    h = lerp(h, lerp(0.62, 0.84, b.reach), b.air);
    const hip = clamp(this.hip.step(h, dt) + breathe - b.dip, 0.42, 0.93), crouch = clamp((0.92 - hip) / 0.4, 0, 1);
    const pitch = this.pitch.step(lerp(lerp(lerp(22 + 6 * b.l01, 66, b.tuck), 20, b.brake), lerp(30, 9, b.still), Math.max(b.air, b.still)) * DEG, dt) + b.dip * 0.9;

    const bodyUp = _a.copy(Y).applyQuaternion(this.inv).lerp(Y, 0.72 - 0.35 * b.still).normalize();
    bodyUp.z += 0.34 * b.brake; bodyUp.normalize();
    const cl = Math.cos(b.lean), sl = Math.sin(b.lean), legUp = _b.set(bodyUp.x * cl + bodyUp.y * sl, bodyUp.y * cl - bodyUp.x * sl, bodyUp.z);
    const tl = b.lean * 0.6, torsoUp = _c.set(bodyUp.x * Math.cos(tl) + bodyUp.y * Math.sin(tl), bodyUp.y * Math.cos(tl) - bodyUp.x * Math.sin(tl), bodyUp.z);
    this.skid = b.brake * 70 * DEG * this.skidSide;

    this.updateFeet(s, ctx, b, hip);
    const mid = _d.copy(ankle[0]).add(ankle[1]).multiplyScalar(0.5); mid.y -= LEN.ankle * 0.9;
    _pel.copy(mid).addScaledVector(legUp, hip); _pel.z += 0.03 + 0.24 * crouch * (1 - 0.4 * b.brake);
    _back.set(0, 0, 1).applyAxisAngle(Y, -b.lean * 0.28); _hipBack.set(0, 0, 1).applyAxisAngle(Y, -this.skid * 0.55);
    const spine = _T.copy(torsoUp).multiplyScalar(Math.cos(pitch)).addScaledVector(_back, -Math.sin(pitch)).normalize();
    _hipsUp.copy(legUp).lerp(spine, 0.45).normalize();
    this.rig.set(B.pelvis, _pel, _hipsUp, _hipBack);
    const lower = _g.copy(_hipsUp).lerp(spine, 0.6).normalize(), sp = _s1.copy(_pel).addScaledVector(_hipsUp, 0.16);
    this.rig.set(B.spine, sp, lower, _back);
    _ch.copy(sp).addScaledVector(lower, 0.18);
    this.rig.set(B.chest, _ch, spine, _back);
    this.chest.copy(_ch).applyQuaternion(this.rig.root.quaternion).add(this.rig.root.position);
    const neck = _s3.copy(_ch).addScaledVector(spine, 0.26);
    const headUp = _s4.copy(spine).lerp(_s5.copy(torsoUp).addScaledVector(Z, 0.12), 0.86).normalize();
    this.rig.set(B.head, neck, headUp, _s5.set(0, 0, 1).applyAxisAngle(Y, -b.lean * 0.45));
    this.updateLimbs(s, b, dt, spine, torsoUp);
  }

  private setPole(o: number, sgn: number, hand: Vector3, b: PoseBlend): void {
    const dir = _s4.set(sgn * 0.2, -0.72, 0.7);
    dir.lerp(_s5.set(sgn * 0.1, -0.2, 1), b.tuck).lerp(_s5.set(sgn * 0.45, -0.75, 0.45), b.brake * 0.8).lerp(_s5.set(sgn * 0.35, -0.5, 0.85), b.air * 0.8).lerp(_s5.set(sgn * 0.1, -1, 0.1), b.still);
    dir.normalize();
    const lowest = -(hand.y - 0.03) / LEN.pole;
    if (b.air < 0.5 && dir.y < lowest) {
      const y = clamp(lowest, -1, 0.2), k = Math.sqrt(Math.max(0, 1 - y * y)) / Math.max(1e-3, Math.hypot(dir.x, dir.z));
      dir.set(dir.x * k, y, dir.z * k);
    }
    this.rig.set(B.pole + o, hand, dir.negate(), Z);
  }

  private tumble(s: SimState, q: Quaternion, p: Vector3): void {
    const t = CRASH_TIME - s.crashT, ease = 1 - Math.pow(1 - t / CRASH_TIME, 1.6);
    q.multiply(_q.setFromAxisAngle(X, -ease * 540 * DEG)).multiply(_q.setFromAxisAngle(Y, ease * 2.2));
    p.addScaledVector(this.up, 0.62).add(_a.set(0, -0.62, 0).applyQuaternion(q));
    p.y += 0.35 * Math.sin(Math.min(1, t / 0.5) * Math.PI);
  }
}

function handTarget({ sgn, outside, b }: HandSpec): Hand {
  let a = 0.15 + 0.1 * Math.max(0, -outside), u = -0.27 + 0.09 * outside, c = 0.36 + 0.09 * outside;
  const to = (x: number, y: number, z: number, k: number) => { a = lerp(a, x, k); u = lerp(u, y, k); c = lerp(c, z, k); };
  to(-0.14, -0.13, 0.42, b.tuck);
  to(0.4, -0.12, 0.2, b.brake * 0.9);
  to(0.32, -0.14, 0.28, b.air);
  if (sgn > 0) to(0.1, -0.52, 0.16, b.grab); else to(0.46, 0.16, -0.02, b.grab);
  to(0.13, -0.33, 0.28, b.still);
  return [a, u - b.dip * 0.5, c];
}

function rootBasis(q: Quaternion, r: Vector3, u: Vector3, f: Vector3): void {
  const m00 = r.x, m10 = r.y, m20 = r.z, m01 = u.x, m11 = u.y, m21 = u.z, m02 = -f.x, m12 = -f.y, m22 = -f.z, t = m00 + m11 + m22;
  if (t > 0) { const s = 0.5 / Math.sqrt(t + 1); q.set((m21 - m12) * s, (m02 - m20) * s, (m10 - m01) * s, 0.25 / s); }
  else if (m00 > m11 && m00 > m22) { const s = 2 * Math.sqrt(1 + m00 - m11 - m22); q.set(0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s); }
  else if (m11 > m22) { const s = 2 * Math.sqrt(1 + m11 - m00 - m22); q.set((m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s); }
  else { const s = 2 * Math.sqrt(1 + m22 - m00 - m11); q.set((m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s); }
}

function solve({ root, end, l1, l2, hint }: IkSpec, out: Vector3): void {
  const dir = _i1.subVectors(end, root), d = clamp(dir.length(), 0.05, l1 + l2 - 0.002);
  dir.normalize();
  const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  const side = _i2.copy(hint).addScaledVector(dir, -hint.dot(dir));
  if (side.lengthSq() < 1e-8) side.set(0, 0, -1);
  out.copy(root).addScaledVector(dir, a).addScaledVector(side.normalize(), h);
}

const _a = v(), _b = v(), _c = v(), _d = v(), _e = v(), _f = v(), _g = v(), _hipsUp = v(), _back = v(), _hipBack = v(), _T = v(), _R = v(), _ch = v(), _pel = v();
const _s1 = v(), _s2 = v(), _s3 = v(), _s4 = v(), _s5 = v(), _i1 = v(), _i2 = v(), knee = v(), ankle = [v(), v()], _q = new Quaternion();
