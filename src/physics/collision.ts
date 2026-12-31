import { HIT } from '../core/config.ts';
import type { ObstacleGrid } from '../world/scatter.ts';

export interface Contact {
  kind: 'none' | 'brush' | 'glance' | 'direct';
  index: number;
  /** Contact normal, obstacle to skier, ground plane. */
  nx: number;
  nz: number;
  closing: number;
  /** Penetration along the normal, metres. */
  depth: number;
  rock: boolean;
}

export const contactRadius = (radius: number): number => radius * HIT.trunkScale + HIT.skier;

/** Bible 2.3: a crash needs both real closing speed and a square angle. Everything else deflects. */
export function classifyHit(vx: number, vz: number, nx: number, nz: number): { closing: number; direct: boolean } {
  const speed = Math.hypot(vx, vz);
  const closing = -(vx * nx + vz * nz);
  const angle = speed > 0.01 ? Math.asin(Math.min(1, Math.max(0, closing / speed))) : 0;
  return { closing, direct: closing >= HIT.directSpeed && angle >= HIT.directAngle };
}

const near = new Int32Array(96);

/** Sweeps the segment travelled this step against nearby trunks and rocks. */
export function sweep(
  grid: ObstacleGrid, x0: number, z0: number, x1: number, z1: number, y: number,
  vx: number, vz: number, out: Contact,
): Contact {
  out.kind = 'none';
  out.index = -1;
  const n = grid.query(x1, z1, near);
  const dx = x1 - x0;
  const dz = z1 - z0;
  const len2 = dx * dx + dz * dz;
  let bestT = 2;
  for (let k = 0; k < n; k++) {
    const i = near[k];
    if (y > grid.top[i] - 0.15) continue;
    const ox = grid.x[i];
    const oz = grid.z[i];
    let t = len2 > 0 ? ((ox - x0) * dx + (oz - z0) * dz) / len2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const r = contactRadius(grid.radius[i]);
    const px = x0 + dx * t - ox;
    const pz = z0 + dz * t - oz;
    const dist2 = px * px + pz * pz;
    if (dist2 < r * r && t < bestT) {
      // Back up to the moment of touch so the normal describes the real strike angle.
      const sx = x0 - ox;
      const sz = z0 - oz;
      const b = sx * dx + sz * dz;
      const c = sx * sx + sz * sz - r * r;
      const disc = b * b - len2 * c;
      const th = len2 > 0 && disc > 0 && c > 0 ? Math.max(0, (-b - Math.sqrt(disc)) / len2) : 0;
      let nx = x0 + dx * th - ox;
      let nz = z0 + dz * th - oz;
      const l = Math.hypot(nx, nz) || 1;
      nx /= l;
      nz /= l;
      const c2 = classifyHit(vx, vz, nx, nz);
      bestT = t;
      out.kind = c2.direct ? 'direct' : 'glance';
      out.index = i;
      out.nx = nx;
      out.nz = nz;
      out.closing = c2.closing;
      out.depth = Math.max(0, r - Math.hypot(x1 - ox, z1 - oz));
      out.rock = grid.kind[i] === 1;
    } else if (out.kind === 'none' && len2 > 0) {
      // Closest approach happens inside this step: a clean near miss.
      const reach = r + HIT.brushRadius;
      const raw = ((ox - x0) * dx + (oz - z0) * dz) / len2;
      if (dist2 < reach * reach && raw > 0 && raw <= 1) {
        out.kind = 'brush';
        out.index = i;
        out.rock = grid.kind[i] === 1;
        out.nx = px;
        out.nz = pz;
        out.depth = 0;
        out.closing = 0;
      }
    }
  }
  return out;
}
