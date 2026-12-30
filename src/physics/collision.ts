import type { Obstacle, ObstacleField } from '../world/obstacles';
import type { Vec3 } from './types';

export const SKIER_RADIUS = 0.38;
/** Above this closing speed a contact is a crash; below it the skier slides around. */
const CRASH_SPEED = 6;
/** Clearing an obstacle in the air: how far above the snow the skier passes over it. */
const CLEAR_HEIGHT: Record<Obstacle['kind'], number> = { spruce: 9, birch: 5, boulder: 0.9, building: 7 };

/**
 * Swept circle against nearby cylinders. Mutates `next` and `vel` to resolve contact.
 * Returns the closing speed when the hit is hard enough to be a crash, otherwise 0.
 */
export function collide(field: ObstacleField, from: Vec3, next: Vec3, vel: Vec3, heightAboveSnow: number, canCrash: boolean): number {
  let crash = 0;
  const reach = Math.hypot(next.x - from.x, next.z - from.z) + 1;
  field.near(next.x, next.z, reach, o => {
    if (heightAboveSnow > CLEAR_HEIGHT[o.kind] * (o.kind === 'boulder' ? o.r : 1)) return;
    const R = o.r + SKIER_RADIUS;
    const dx = next.x - from.x, dz = next.z - from.z, fx = from.x - o.x, fz = from.z - o.z;
    // Closest approach along the segment, so thin trunks are never skipped at speed.
    const L2 = dx * dx + dz * dz;
    const t = L2 > 1e-9 ? Math.max(0, Math.min(1, -(fx * dx + fz * dz) / L2)) : 0;
    const cx = fx + dx * t, cz = fz + dz * t;
    if (cx * cx + cz * cz >= R * R) return;
    // Contact normal at first touch: walk back to the circle when we started outside it.
    let nx = fx, nz = fz;
    const c = fx * fx + fz * fz - R * R;
    if (c > 0 && L2 > 1e-9) {
      const b = fx * dx + fz * dz, disc = Math.max(0, b * b - L2 * c), t0 = (-b - Math.sqrt(disc)) / L2;
      nx = fx + dx * t0; nz = fz + dz * t0;
    }
    let l = Math.hypot(nx, nz);
    if (l < 1e-6) { nx = 0; nz = 1; l = 1; }
    nx /= l; nz /= l;
    const closing = -(vel.x * nx + vel.z * nz);
    next.x = o.x + nx * (R + 0.01);
    next.z = o.z + nz * (R + 0.01);
    if (closing <= 0) return;
    if (canCrash && closing > CRASH_SPEED) crash = Math.max(crash, closing);
    vel.x += nx * closing; vel.z += nz * closing;
  });
  return crash;
}
