import { clamp, damp, lerp, smoothstep } from '../core/math.ts';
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
}

export const makePose = (): SkierPose => ({
  hipHeight: 0.86, hipBack: 0.05, lean: 0, pitch: 0.45, twist: 0, angulate: 0, tuck: 0, spread: 0, grab: 0, stagger: 0, skiPitch: 0, wobble: 0, tumble: 0,
});

/** Leg compression spring excited by landings and terrain, plus state-driven targets. */
export class PoseDriver {
  readonly pose = makePose();
  private squash = 0;
  private squashVel = 0;
  private time = 0;

  hit(strength: number): void {
    this.squashVel += strength;
  }

  update(s: SimSnapshot, dt: number, instant = false): SkierPose {
    this.time += dt;
    const p = this.pose;
    const k = (tau: number): number => (instant ? 1 : damp(dt, tau));
    this.squashVel += (-this.squash * 170 - this.squashVel * 17) * dt;
    this.squash = clamp(this.squash + this.squashVel * dt, -0.12, 0.42);

    const air = s.grounded || s.crashed ? 0 : 1;
    const flipping = s.flipAngle > 0 ? 1 : 0;
    const pace = smoothstep(6, 30, s.speed);
    const load = clamp((s.load - 1) * 0.09, 0, 0.16);
    const landing = air && s.predictedAir - s.airtime < 0.25 && s.predictedAir > 0.4 ? 1 : 0;

    let hip = 0.88 - 0.06 * pace - load;
    let pitch = 0.42 + 0.12 * pace;
    let back = 0.06;
    let tuck = 0;
    let spread = 0.15;
    if (s.tuck && !air) {
      hip = 0.62;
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
    hip -= s.preload * 0.24;
    pitch += s.preload * 0.25;
    back += s.preload * 0.1;
    if (air) {
      hip = landing ? 0.86 : flipping || s.grab ? 0.56 : 0.72;
      pitch = flipping ? 0.85 : s.grab ? 0.95 : 0.5;
      spread = flipping ? 0.2 : s.grab ? 0.5 : 0.9;
      tuck = flipping ? 0.7 : 0;
      back = 0.04;
    }
    const carve = s.grounded ? s.edge * smoothstep(2, 15, s.speed) : 0;
    const lean = clamp(carve * 0.86, -0.9, 0.9);
    p.hipHeight = lerp(p.hipHeight, hip, k(0.07));
    p.hipBack = lerp(p.hipBack, back, k(0.09));
    p.pitch = lerp(p.pitch, pitch, k(0.09));
    p.lean = lerp(p.lean, lean, k(0.05));
    p.angulate = lerp(p.angulate, -carve * 0.42, k(0.08));
    p.stagger = lerp(p.stagger, carve, k(0.07));
    p.twist = lerp(p.twist, s.brake ? -s.yawOffset * 0.7 : -carve * 0.25, k(0.09));
    p.tuck = lerp(p.tuck, tuck, k(0.09));
    p.spread = lerp(p.spread, spread + Math.abs(carve) * 0.35 * (1 - tuck), k(0.09));
    p.grab = lerp(p.grab, s.grab && s.airtime > 0.1 && !landing ? 1 : 0, k(0.08));
    p.skiPitch = lerp(p.skiPitch, air && !landing ? 0.16 : 0, k(0.1));
    p.wobble = s.wobble > 0 ? Math.sin(this.time * 34) * Math.min(1, s.wobble * 3) : 0;
    p.tumble = s.crashed ? tumbleAngle(s.crashTime) : 0;
    p.hipHeight = clamp(p.hipHeight - this.squash, 0.36, 1);
    return p;
  }
}

/** One readable roll during 0-0.40 s, then upright by 0.65 s. */
function tumbleAngle(t: number): number {
  return t < 0.4 ? smoothstep(0, 0.42, t) * Math.PI * 1.75 : lerp(Math.PI * 1.75, Math.PI * 2, smoothstep(0.4, 0.62, t));
}
