import { clamp, damp, lerp, smoothstep, wrapPi } from '../core/math.ts';
import type { SimSnapshot } from './PlayerSim.ts';

/**
 * Smoothed body targets in skier space: x right, y up, -z along the skis, origin at the snow.
 * Stage 3's articulated rig reads the same pose.
 */
export interface SkierPose {
  hipHeight: number;
  hipBack: number;
  /** Whole-body lean into the turn, radians, + = right. */
  lean: number;
  /** Torso forward pitch and yaw relative to the skis. */
  pitch: number;
  twist: number;
  /** Counter-lean of the torso: the angulation that shows an edge is loaded. */
  angulate: number;
  /** Hands: 0 = neutral forward, 1 = tucked in, 1 = spread wide, 1 = reaching to grab. */
  tuck: number;
  spread: number;
  grab: number;
  /** Knee lift of the inside leg, signed by turn direction. */
  stagger: number;
  skiPitch: number;
  wobble: number;
  tumble: number;
  /** Feet drawn up under the body in the air, metres. */
  lift: number;
  /** Ski tips opened (+) or crossed (-), radians. */
  splay: number;
  /** Head turn and nod relative to the chest. */
  look: number;
  nod: number;
  /** 0..1 pole plant on each side: [left, right]. */
  plant: [number, number];
  /** Double-pole push: -1 arms reaching forward .. +1 driven back. 0 = off. */
  push: number;
  /** Loose arms: landings, spins, wobbles and tumbles. */
  flail: number;
  /** Ski bend: + tips and tails up under load. */
  flex: number;
  /** 0..1 slow breath, and how much the skier is simply standing. */
  breath: number;
  idle: number;
}

export const makePose = (): SkierPose => ({
  hipHeight: 0.86, hipBack: 0.05, lean: 0, pitch: 0.45, twist: 0, angulate: 0, tuck: 0, spread: 0, grab: 0, stagger: 0, skiPitch: 0, wobble: 0, tumble: 0,
  lift: 0, splay: 0, look: 0, nod: 0, plant: [0, 0], push: 0, flail: 0, flex: 0, breath: 0, idle: 0,
});

/** Leg compression spring excited by landings and terrain, plus state-driven targets. */
export class PoseDriver {
  readonly pose = makePose();
  /** Smoothed hip height before the legs' spring is added, so the dip is the same at any frame rate. */
  private hip = 0.86;
  private squash = 0;
  private squashVel = 0;
  private time = 0;
  private stroke = 0;
  private flail = 0;
  private lastVy = 0;
  private ride = false;
  private lastYaw = 0;
  private readonly planted = [9, 9];

  hit(strength: number): void {
    this.squashVel += strength;
    if (strength > 1) this.flail = Math.min(1, this.flail + strength * 0.16);
  }

  /** Pole touch that starts a turn. `side` is the new inside hand: -1 left, +1 right. */
  plant(side: number): void {
    this.planted[side < 0 ? 0 : 1] = 0;
  }

  update(s: SimSnapshot, dt: number, instant = false): SkierPose {
    this.time += dt;
    const p = this.pose;
    const k = (tau: number): number => (instant ? 1 : damp(dt, tau));
    // Rolls and dips push up through the legs while the hips keep their line.
    if (s.grounded && this.ride && !instant) this.squashVel += clamp(s.vy - this.lastVy, -0.8, 0.8) * 0.55;
    this.lastVy = s.vy;
    this.ride = s.grounded && !s.crashed;
    // Stepped finely, so a slow frame can never make the legs ring.
    const steps = Math.max(1, Math.ceil(dt / 0.012));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      this.squashVel += (-this.squash * 170 - this.squashVel * 17) * h;
      this.squash = clamp(this.squash + this.squashVel * h, -0.12, 0.42);
    }

    const air = s.grounded || s.crashed ? 0 : 1;
    const flipping = s.flipAngle > 0 ? 1 : 0;
    const pace = smoothstep(6, 30, s.speed);
    const load = clamp((s.load - 1) * 0.09, 0, 0.16);
    const landing = air && s.predictedAir - s.airtime < 0.25 && s.predictedAir > 0.4 ? 1 : 0;

    // Athletic neutral: ankles, knees and hips all bent, chest over the boots, lower and longer the faster it runs.
    const sway = this.time * 2.3;
    const alive = s.grounded ? pace : 0;
    let hip = 0.84 - 0.15 * pace - load + (Math.sin(this.time * 9.1) * 0.008 + Math.sin(sway * 1.7) * 0.012) * alive;
    let pitch = 0.5 + 0.34 * pace;
    let back = 0.09 + 0.09 * pace;
    let tuck = 0;
    let spread = 0.05;
    if (s.tuck && !air) {
      hip = 0.58;
      pitch = 1.12;
      back = 0.16;
      tuck = 1;
      spread = 0;
    }
    if (s.brake) {
      hip = 0.66;
      pitch = 0.5;
      spread = 0.8;
      tuck = 0;
    }
    if (s.finished && s.grounded) {
      // Low and wide while the edges bite, then up tall to look out over the fjord.
      const rest = 1 - smoothstep(0.7, 5, s.speed);
      hip = lerp(hip, 0.95, rest);
      pitch = lerp(pitch, 0.14, rest);
      back = lerp(back, 0.03, rest);
      spread = lerp(spread, 0.12, rest);
    }
    hip -= s.preload * 0.24;
    pitch += s.preload * 0.25;
    back += s.preload * 0.1;
    if (air) {
      hip = landing ? 0.86 : flipping || s.grab ? 0.56 : 0.72;
      pitch = flipping ? 0.85 : s.grab ? 1.12 : 0.5;
      spread = flipping ? 0.2 : s.grab ? 0.5 : 0.9;
      tuck = flipping ? 0.7 : 0;
      back = 0.04;
    }
    const carve = s.grounded ? s.edge * smoothstep(2, 15, s.speed) : 0;
    // A hockey stop sits back against the hill, over edges that push the snow ahead.
    const sit = s.brake ? Math.sin(clamp(s.yawOffset, -1.4, 1.4)) * 0.62 * smoothstep(2, 14, s.speed) : 0;
    // Weight drifts from foot to foot in a glide.
    const lean = clamp(s.brake ? sit : carve * 0.86 + Math.sin(sway) * 0.03 * alive * (1 - Math.abs(carve)), -0.9, 0.9);
    this.hip = lerp(this.hip, hip, k(0.07));
    p.hipBack = lerp(p.hipBack, back, k(0.09));
    p.pitch = lerp(p.pitch, pitch, k(0.09));
    p.lean = lerp(p.lean, lean, k(0.05));
    p.angulate = lerp(p.angulate, s.brake ? -sit * 0.75 : -carve * 0.42, k(0.08));
    p.stagger = lerp(p.stagger, s.brake ? sit * 0.6 : carve, k(0.07));
    p.twist = lerp(p.twist, s.brake ? -s.yawOffset * 0.7 : -carve * 0.25, k(0.09));
    p.tuck = lerp(p.tuck, tuck, k(0.09));
    p.spread = lerp(p.spread, spread + Math.abs(carve) * 0.35 * (1 - tuck), k(0.09));
    p.grab = lerp(p.grab, s.grab && s.airtime > 0.1 && !landing ? 1 : 0, k(0.08));
    p.skiPitch = lerp(p.skiPitch, air && !landing ? 0.16 : 0, k(0.1));
    p.wobble = s.wobble > 0 ? Math.sin(this.time * 34) * Math.min(1, s.wobble * 3) : 0;
    p.tumble = s.crashed ? tumbleAngle(s.crashTime) : 0;
    this.secondary(s, dt, k, air, flipping, landing, carve);
    p.hipHeight = clamp(this.hip - this.squash * 1.7, 0.36, 1);
    return p;
  }

  /** Everything that makes the figure look alive: eyes, hands, breath, poles and ski flex. */
  private secondary(s: SimSnapshot, dt: number, k: (tau: number) => number, air: number, flipping: number, landing: number, carve: number): void {
    const p = this.pose;
    const spin = dt > 0.001 ? clamp(wrapPi(s.yawOffset - this.lastYaw) / dt, -7, 7) : 0;
    this.lastYaw = s.yawOffset;
    this.flail = Math.max(0, this.flail - dt * 2.4);
    const loose = Math.max(this.flail, s.crashed ? 1 : 0, s.wobble > 0 ? 0.7 : 0);
    p.flail = lerp(p.flail, loose, k(0.05));
    p.lift = lerp(p.lift, air && !landing ? (s.grab ? 0.42 : flipping ? 0.32 : clamp(s.airtime * 0.6, 0, 0.17)) : 0, k(landing ? 0.07 : 0.1));
    p.splay = lerp(p.splay, s.grab && air ? -0.2 : flipping ? 0.05 : air ? 0.07 : s.brake ? 0.02 : 0.015, k(0.12));
    // Eyes lead: into the turn, round a spin, back over a flip, down to the landing.
    p.look = lerp(p.look, air ? clamp(spin * 0.16, -0.9, 0.9) : s.brake ? -clamp(s.yawOffset, -1.2, 1.2) * 0.45 : carve * 0.42, k(0.1));
    p.nod = lerp(p.nod, flipping ? (s.flipAngle < 3.6 ? 0.75 : -0.2) : air ? -0.28 : 0, k(0.12));
    const slow = s.grounded && !s.brake && !s.crashed && s.speed > 0.6 && s.speed < 9.5 ? 1 - smoothstep(7.5, 9.5, s.speed) : 0;
    this.stroke = slow > 0 ? this.stroke + dt * 7.4 : 0;
    p.push = lerp(p.push, slow > 0 ? -Math.cos(this.stroke) * slow : 0, k(0.05));
    for (const i of [0, 1]) {
      this.planted[i] += dt;
      const t = this.planted[i] / 0.34;
      p.plant[i] = t < 1 && s.grounded ? Math.sin(t * Math.PI) : p.plant[i] * (1 - k(0.05));
    }
    const chatter = s.grounded ? Math.sin(this.time * 71) * 0.004 * smoothstep(14, 36, s.speed) : 0;
    p.flex = lerp(p.flex, s.grounded ? clamp((s.load - 1) * 0.05 + this.squash * 0.5 + Math.abs(carve) * 0.055 + s.preload * 0.05, 0, 0.17) : -0.035, k(0.04)) + chatter;
    p.idle = lerp(p.idle, s.grounded && !s.crashed ? 1 - smoothstep(0.2, 1.2, s.speed) : 0, k(0.18));
    p.breath = (0.5 + 0.5 * Math.sin(this.time * 1.9)) * p.idle;
  }
}

/** One readable roll during 0-0.40 s, then upright by 0.65 s. */
function tumbleAngle(t: number): number {
  return t < 0.4 ? smoothstep(0, 0.42, t) * Math.PI * 1.75 : lerp(Math.PI * 1.75, Math.PI * 2, smoothstep(0.4, 0.62, t));
}
