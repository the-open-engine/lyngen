import { Quaternion, Vector3 } from 'three';
import { clamp, DEG, lerp, smooth, Spring } from '../core/math';
import { CRASH_TIME, MAX_LEAN } from '../physics/skierSim';
import type { SimState } from '../physics/types';
import type { Heightfield } from '../terrain/heightfield';
import { B, LEN, SIDE, type SkierRig } from './rig';

const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1);
const v = () => new Vector3();

/** Joint targets for one hand, in torso space: out from the shoulder, up, forward. */
type Hand = [out: number, up: number, fwd: number];

export interface PoseContext { hf: Heightfield; time: number; arrival: boolean; summit: boolean }

/** Turns simulation state into joint transforms: targets, then springs, then two-bone IK. */
export class SkierPose {
  /** World position between the skis, for camera, shadow and effects. */
  readonly foot = [v(), v()];
  readonly chest = v();
  /** Nape and the direction out of the pack, world space: where the scarf hangs. */
  readonly nape = v(); readonly aft = v();
  readonly right = v(); readonly up = v(); readonly fwd = v();
  /** Current skid angle of the skis relative to travel, radians. */
  skid = 0;

  private lean = new Spring(0, 9); private hip = new Spring(0.9, 14, 0.8); private pitch = new Spring(0.2, 9); private brake = new Spring(0, 9);
  private air = new Spring(0, 10); private tuck = new Spring(0, 7); private still = new Spring(1, 4); private dip = new Spring(0, 13, 0.62);
  private hands = [0, 1].map(() => [new Spring(0.2, 7), new Spring(-0.3, 7), new Spring(0.3, 7)]);
  private skidSide = 1;
  private surf = new Vector3(0, 1, 0);
  private inv = new Quaternion();

  constructor(private rig: SkierRig) {}

  land(vn: number): void { this.dip.v += clamp(vn * 0.045, 0.08, 0.38) * 13 * 2.2; }

  /** Jumps straight to the target pose with no spring lag. Used by restarts and showcase views. */
  snap(s: SimState, ctx: PoseContext): void {
    this.surf.set(s.normal.x, s.normal.y, s.normal.z);
    this.dip.reset(0);
    for (let i = 0; i < 60; i++) this.update(s, ctx, 0.05);
  }

  update(s: SimState, ctx: PoseContext, dt: number): void {
    const { rig } = this, root = rig.root;
    const flying = !s.grounded && s.airtime > 0.05 ? 1 : 0;
    // The simulation edges fully at any speed. A body can only hang that far into a turn when speed holds it up.
    const carry = lerp(0.40, 1, smooth(7, 22, s.speed)), lean = this.lean.step(s.lean * carry, dt), l01 = Math.min(1, Math.abs(lean) / MAX_LEAN), air = this.air.step(flying, dt);
    const tuck = this.tuck.step(s.tuck * (1 - flying * 0.4), dt), brake = this.brake.step(s.brake * (1 - flying), dt);
    const still = this.still.step(ctx.summit || (ctx.arrival && s.speed < 1.5) ? 1 : 0, dt), dip = Math.max(-0.05, this.dip.step(0, dt));
    if (s.brake < 0.1 && Math.abs(s.lean) > 0.1) this.skidSide = Math.sign(s.lean);
    // Legs reach for the snow just before touchdown.
    let reach = 0;
    if (flying && s.vel.y < 0) reach = 1 - smooth(0.25, 1.6, s.pos.y - ctx.hf.height(s.pos.x + s.vel.x * 0.12, s.pos.z + s.vel.z * 0.12));
    const grab = air * smooth(0.45, 0.75, s.airtime) * (1 - reach);

    // Root frame: ski direction on the surface, blended toward world up in flight.
    this.surf.lerp(this.right.set(s.normal.x, s.normal.y, s.normal.z).lerp(Y, flying * 0.55), 1 - Math.exp(-dt * (flying ? 4 : 20))).normalize();
    const { up, fwd, right } = this;
    up.copy(this.surf);
    fwd.set(Math.sin(s.heading), 0, -Math.cos(s.heading)).addScaledVector(up, -(Math.sin(s.heading) * up.x - Math.cos(s.heading) * up.z)).normalize();
    right.crossVectors(fwd, up);
    root.position.set(s.pos.x, s.pos.y, s.pos.z);
    rootBasis(root.quaternion, right, up, fwd);
    if (s.crashT > 0) this.tumble(s, root.quaternion, root.position);
    this.inv.copy(root.quaternion).invert();

    // Hips.
    const breathe = Math.sin(ctx.time * 1.7) * 0.008;
    let h = 0.82 + (0.16 * (1 - carry) - 0.08 * smooth(0.5, 1, l01)) * Math.min(1, Math.abs(s.lean) / 0.5) * (1 - tuck);     // slow turns are skied tall, fast ones low
    h = lerp(h, 0.6, tuck); h = lerp(h, 0.7, brake); h = lerp(h, 0.9, still);
    h = lerp(h, lerp(0.62, 0.84, reach), air);
    const hip = clamp(this.hip.step(h, dt) + breathe - dip, 0.42, 0.93), crouch = clamp((0.92 - hip) / 0.4, 0, 1);
    const pitch = this.pitch.step(lerp(lerp(lerp(22 + 6 * l01, 66, tuck), 20, brake), lerp(30, 9, still), Math.max(air, still)) * DEG, dt) + dip * 0.9;

    // Body axis: between surface normal and gravity, then the whole-body lean.
    const bodyUp = _a.copy(Y).applyQuaternion(this.inv).lerp(Y, 0.72 - 0.35 * still).normalize();
    bodyUp.z += 0.34 * brake;                                      // sit back against the skid
    bodyUp.normalize();
    const ll = lean * 1.06, cl = Math.cos(ll), sl = Math.sin(ll), legUp = _b.set(bodyUp.x * cl + bodyUp.y * sl, bodyUp.y * cl - bodyUp.x * sl, bodyUp.z);
    const tl = lean * 0.46, torsoUp = _c.set(bodyUp.x * Math.cos(tl) + bodyUp.y * Math.sin(tl), bodyUp.y * Math.cos(tl) - bodyUp.x * Math.sin(tl), bodyUp.z);
    const skid = this.skid = brake * 70 * DEG * this.skidSide;

    // Feet first: planted, led by the inside ski, turned across travel when braking.
    const lift = air * Math.max(0, 0.84 - hip) * 0.7, stance = 0.215 + 0.075 * l01;
    for (const i of [0, 1]) {
      const sgn = i ? 1 : -1, o = i * SIDE, inside = sgn * Math.sign(lean) * l01;
      const lead = -0.12 * inside * (1 - air) - 0.03, f = _d.set(sgn * stance, 0, lead).applyAxisAngle(Y, -skid);
      const roll = lean * 0.92 * (1 - air) - 34 * DEG * brake * this.skidSide;
      if (s.grounded && s.crashT <= 0) {
        const w = _e.copy(f).applyQuaternion(root.quaternion).add(root.position);
        f.y += clamp((ctx.hf.height(w.x, w.z) - w.y) * this.surf.y, -0.16, 0.16);
      }
      f.y += lift + air * (i ? 0.05 : -0.02) + 0.006;
      // Edged skis pivot on the lower edge, so raise the centre by the half width.
      f.y += Math.abs(Math.sin(roll)) * 0.06;
      const ski = _e.set(0, 0, 1).applyAxisAngle(X, (8 * air * (1 - reach) - 4 * grab * sgn) * DEG).applyAxisAngle(Y, -skid + sgn * 0.02);
      const skiUp = _f.copy(Y).applyAxisAngle(_g.copy(ski).negate(), roll).normalize();
      this.foot[i].copy(f).applyQuaternion(root.quaternion).add(root.position);
      ankle[i].copy(f).addScaledVector(skiUp, LEN.ankle);
      rig.set(B.foot + o, ankle[i], skiUp, ski);
    }

    // Pelvis and torso.
    const mid = _d.copy(ankle[0]).add(ankle[1]).multiplyScalar(0.5);
    mid.y -= LEN.ankle * 0.9;
    const pelvis = _pel.copy(mid).addScaledVector(legUp, hip);
    pelvis.z += 0.03 + 0.24 * crouch * (1 - 0.4 * brake);
    // Hips stay clear of the snow, measured against the real slope under them rather than the plane of the skis.
    if (s.grounded && s.crashT <= 0) {
      const w = _e.copy(pelvis).applyQuaternion(root.quaternion).add(root.position), clear = (w.y - ctx.hf.height(w.x, w.z)) * this.surf.y;
      pelvis.y += clamp(lerp(0.62, 0.44, tuck) - clear, 0, 0.3);
    }
    const twist = -lean * 0.28, hipYaw = -skid * 0.55;
    const back = _e.set(0, 0, 1).applyAxisAngle(Y, twist), hipBack = _f.set(0, 0, 1).applyAxisAngle(Y, hipYaw);
    const spine = _T.copy(torsoUp).multiplyScalar(Math.cos(pitch)).addScaledVector(back, -Math.sin(pitch)).normalize();
    const hipsUp = _h.copy(legUp).lerp(spine, 0.45).normalize();
    rig.set(B.pelvis, pelvis, hipsUp, hipBack);
    const lower = _g.copy(hipsUp).lerp(spine, 0.6).normalize(), sp = _s1.copy(pelvis).addScaledVector(hipsUp, 0.16);
    rig.set(B.spine, sp, lower, back);
    const ch = _ch.copy(sp).addScaledVector(lower, 0.18);
    rig.set(B.chest, ch, spine, back);
    this.chest.copy(ch).applyQuaternion(root.quaternion).add(root.position);
    this.aft.copy(back).addScaledVector(spine, -back.dot(spine)).normalize();
    this.nape.copy(ch).addScaledVector(spine, 0.30).addScaledVector(this.aft, 0.115).applyQuaternion(root.quaternion).add(root.position);
    this.aft.applyQuaternion(root.quaternion);
    const neck = _s3.copy(ch).addScaledVector(spine, 0.26);
    const headUp = _s4.copy(spine).lerp(_s5.copy(torsoUp).addScaledVector(Z, 0.12), 0.86).normalize();
    rig.set(B.head, neck, headUp, _s5.set(0, 0, 1).applyAxisAngle(Y, -lean * 0.45));

    // Legs.
    const tr = _R.crossVectors(spine, back).normalize(), hr = _g.crossVectors(hipsUp, hipBack).normalize();
    for (const i of [0, 1]) {
      const sgn = i ? 1 : -1, o = i * SIDE, hipJ = _s1.copy(pelvis).addScaledVector(hr, sgn * 0.105);
      const hint = _s2.copy(hipBack).multiplyScalar(-1).addScaledVector(X, sgn * 0.16 + Math.sin(lean) * 0.45);
      solve(hipJ, ankle[i], LEN.thigh, LEN.shin, hint, knee);
      if (s.grounded && knee.y < 0.24) solve(hipJ, ankle[i], LEN.thigh, LEN.shin, hint.addScaledVector(Y, 1.1), knee);   // a dropped knee never drags
      rig.set(B.thigh + o, hipJ, _s4.subVectors(hipJ, knee), hipBack);
      rig.set(B.shin + o, knee, _s4.subVectors(knee, ankle[i]), hipBack);
    }
    // Arms.
    for (const i of [0, 1]) {
      const sgn = i ? 1 : -1, o = i * SIDE, outside = -sgn * Math.sign(lean) * l01;
      const t = handTarget(sgn, outside, tuck, brake, air, grab, still, dip);
      const S = this.hands[i], shoulder = _s1.copy(ch).addScaledVector(spine, 0.18).addScaledVector(tr, sgn * 0.205);
      const wave = s.crashT > 0 ? Math.sin(s.crashT * 17 + i * 2) * 0.3 : 0;
      const a = S[0].step(t[0] + Math.abs(wave), dt), b = S[1].step(t[1] + wave, dt), c = S[2].step(t[2], dt);
      const hand = _s2.copy(shoulder).addScaledVector(tr, sgn * a).addScaledVector(torsoUp, b).addScaledVector(Z, -c);
      const len = hand.distanceTo(shoulder), max = LEN.uarm + LEN.farm - 0.015;
      if (len > max) hand.lerp(shoulder, 1 - max / len);
      const hint = _s3.copy(torsoUp).multiplyScalar(-0.8).addScaledVector(tr, sgn * 0.75).addScaledVector(Z, 0.35);
      solve(shoulder, hand, LEN.uarm, LEN.farm, hint, knee);
      rig.set(B.uarm + o, shoulder, _s4.subVectors(shoulder, knee), Z);
      rig.set(B.farm + o, knee, _s4.subVectors(knee, hand), Z);
      this.setPole(o, sgn, hand, tuck, brake, air, still);
    }
  }

  /** The shaft trails behind the hand and is kept from stabbing through the snow. */
  private setPole(o: number, sgn: number, hand: Vector3, tuck: number, brake: number, air: number, still: number): void {
    const dir = _s4.set(sgn * 0.2, -0.72, 0.7);
    dir.lerp(_s5.set(sgn * 0.1, -0.2, 1), tuck).lerp(_s5.set(sgn * 0.45, -0.75, 0.45), brake * 0.8).lerp(_s5.set(sgn * 0.35, -0.5, 0.85), air * 0.8).lerp(_s5.set(sgn * 0.1, -1, 0.1), still);
    dir.normalize();
    const lowest = -(hand.y - 0.03) / LEN.pole;
    if (air < 0.5 && dir.y < lowest) {
      const y = clamp(lowest, -1, 0.2), k = Math.sqrt(Math.max(0, 1 - y * y)) / Math.max(1e-3, Math.hypot(dir.x, dir.z));
      dir.set(dir.x * k, y, dir.z * k);
    }
    this.rig.set(B.pole + o, hand, dir.negate(), Z);
  }

  private tumble(s: SimState, q: Quaternion, p: Vector3): void {
    const t = CRASH_TIME - s.crashT, ease = 1 - Math.pow(1 - t / CRASH_TIME, 1.6);
    q.multiply(_q.setFromAxisAngle(X, -ease * 540 * DEG)).multiply(_q.setFromAxisAngle(Y, ease * 2.2));
    // Rotate about the body's centre rather than the boots.
    p.addScaledVector(this.up, 0.62).add(_a.set(0, -0.62, 0).applyQuaternion(q));
    p.y += 0.35 * Math.sin(Math.min(1, t / 0.5) * Math.PI);
  }
}

function handTarget(sgn: number, outside: number, tuck: number, brake: number, air: number, grab: number, still: number, dip: number): Hand {
  let a = 0.15 + 0.1 * Math.max(0, -outside), b = -0.27 + 0.09 * outside, c = 0.36 + 0.09 * outside;
  const to = (x: number, y: number, z: number, k: number) => { a = lerp(a, x, k); b = lerp(b, y, k); c = lerp(c, z, k); };
  to(-0.14, -0.13, 0.42, tuck);
  to(0.4, -0.12, 0.2, brake * 0.9);
  to(0.32, -0.14, 0.28, air);
  if (sgn > 0) to(0.1, -0.52, 0.16, grab); else to(0.46, 0.16, -0.02, grab);
  to(0.13, -0.33, 0.28, still);
  return [a, b - dip * 0.5, c];
}

function rootBasis(q: Quaternion, r: Vector3, u: Vector3, f: Vector3): void {
  // Quaternion from an orthonormal basis (right, up, -forward).
  const m00 = r.x, m10 = r.y, m20 = r.z, m01 = u.x, m11 = u.y, m21 = u.z, m02 = -f.x, m12 = -f.y, m22 = -f.z, t = m00 + m11 + m22;
  if (t > 0) { const s = 0.5 / Math.sqrt(t + 1); q.set((m21 - m12) * s, (m02 - m20) * s, (m10 - m01) * s, 0.25 / s); }
  else if (m00 > m11 && m00 > m22) { const s = 2 * Math.sqrt(1 + m00 - m11 - m22); q.set(0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s); }
  else if (m11 > m22) { const s = 2 * Math.sqrt(1 + m11 - m00 - m22); q.set((m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s); }
  else { const s = 2 * Math.sqrt(1 + m22 - m00 - m11); q.set((m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s); }
}

/** Two-bone IK. `end` is pulled in when out of reach; the middle joint bends toward `hint`. */
function solve(root: Vector3, end: Vector3, l1: number, l2: number, hint: Vector3, out: Vector3): void {
  const dir = _i1.subVectors(end, root), d = clamp(dir.length(), 0.05, l1 + l2 - 0.002);
  dir.normalize();
  const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  const side = _i2.copy(hint).addScaledVector(dir, -hint.dot(dir));
  if (side.lengthSq() < 1e-8) side.set(0, 0, -1);
  out.copy(root).addScaledVector(dir, a).addScaledVector(side.normalize(), h);
}

const _a = v(), _b = v(), _c = v(), _d = v(), _e = v(), _f = v(), _g = v(), _h = v(), _T = v(), _R = v(), _ch = v(), _pel = v();
const _s1 = v(), _s2 = v(), _s3 = v(), _s4 = v(), _s5 = v(), _i1 = v(), _i2 = v(), knee = v(), ankle = [v(), v()], _q = new Quaternion();
