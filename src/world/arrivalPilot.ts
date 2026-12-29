import { angleDiff, clamp } from '../core/math';
import type { Controls, SimState } from '../physics/types';

/** Steers the last metres: turn toward the pier apron, then a hockey stop on the snow. */
export function pilotArrival(s: SimState, target: { x: number; z: number }, out: Controls): void {
  const dx = target.x - s.pos.x, down = s.pos.z - target.z, dist = Math.hypot(dx, down);
  // Aim at the apron, but never uphill: a fast or wide line simply stops level with it.
  const want = Math.atan2(dx, Math.max(down, 12)), err = angleDiff(want, s.heading);
  out.steer = Math.abs(err) < 0.04 ? 0 : clamp(err * 2.4, -1, 1);
  const room = Math.max(1, Math.min(dist, Math.max(down, 1) * 1.6) - 3);
  const need = s.speed * s.speed / (2 * room);
  out.brake = down < 4 || need > 5.2 ? 1 : 0;
  out.tuck = 0;
  out.jump = false;
}
