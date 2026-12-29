import type { Obstacle, ObstacleField } from '../world/obstacles';
import type { Vec3 } from './types';

export const SKIER_RADIUS = 0.38;
/** Above this closing speed a contact is a crash; below it the skier slides around. */
const CRASH_SPEED = 6;
/** Clearing an obstacle in the air: how far above the snow the skier passes over it. */
const CLEAR_HEIGHT: Record<Obstacle['kind'], number> = { spruce: 9, birch: 5, boulder: 0.9, building: 7 };

export interface CollisionQuery { from: Vec3; next: Vec3; vel: Vec3; heightAboveSnow: number; canCrash: boolean }

function contactNormal(fx: number, fz: number, dx: number, dz: number, R: number): [number, number] {
  const L2 = dx * dx + dz * dz, c = fx * fx + fz * fz - R * R;
  let nx = fx, nz = fz;
  if (c > 0 && L2 > 1e-9) {
    const b = fx * dx + fz * dz, disc = Math.max(0, b * b - L2 * c), t0 = (-b - Math.sqrt(disc)) / L2;
    nx = fx + dx * t0; nz = fz + dz * t0;
  }
  const l = Math.hypot(nx, nz);
  return l < 1e-6 ? [0, 1] : [nx / l, nz / l];
}

function resolveHit(o: Obstacle, q: CollisionQuery): number {
  const clear = CLEAR_HEIGHT[o.kind] * (o.kind === 'boulder' ? o.r : 1);
  if (q.heightAboveSnow > clear) return 0;
  const R = o.r + SKIER_RADIUS, dx = q.next.x - q.from.x, dz = q.next.z - q.from.z;
  const fx = q.from.x - o.x, fz = q.from.z - o.z, L2 = dx * dx + dz * dz;
  const t = L2 > 1e-9 ? Math.max(0, Math.min(1, -(fx * dx + fz * dz) / L2)) : 0;
  const cx = fx + dx * t, cz = fz + dz * t;
  if (cx * cx + cz * cz >= R * R) return 0;
  const [nx, nz] = contactNormal(fx, fz, dx, dz, R);
  const closing = -(q.vel.x * nx + q.vel.z * nz);
  q.next.x = o.x + nx * (R + 0.01);
  q.next.z = o.z + nz * (R + 0.01);
  if (closing <= 0) return 0;
  q.vel.x += nx * closing; q.vel.z += nz * closing;
  return q.canCrash && closing > CRASH_SPEED ? closing : 0;
}

/**
 * Swept circle against nearby cylinders. Mutates `next` and `vel` to resolve contact.
 * Returns the closing speed when the hit is hard enough to be a crash, otherwise 0.
 */
export function collide(field: ObstacleField, q: CollisionQuery): number {
  let crash = 0;
  const reach = Math.hypot(q.next.x - q.from.x, q.next.z - q.from.z) + 1;
  field.near(q.next.x, q.next.z, reach, o => {
    const hit = resolveHit(o, q);
    if (hit > crash) crash = hit;
  });
  return crash;
}
