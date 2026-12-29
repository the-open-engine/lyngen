import { rngFor } from '../core/rng';
import type { Heightfield } from '../terrain/heightfield';
import type { Mountain } from '../terrain/mountain';
import type { ObstacleField } from './obstacles';

export interface Cabin { x: number; z: number; floor: number; yaw: number; wall: 0 | 1 | 2; stilts: boolean; lit: number; chimney: -1 | 1 }
export interface VillageLayout {
  shoreZ: number;
  centre: { x: number; y: number; z: number };
  side: -1 | 1;
  cabins: Cabin[];
  pier: { x: number; z0: number; z1: number; y: number; w: number };
  /** Snow apron at the head of the pier: where every run ends. */
  apron: { x: number; z: number };
  boat: { x: number; z: number; yaw: number };
  /** x, y, z, intensity. Positive is a village lamp, negative a far-shore lamp. */
  lamps: [number, number, number, number][];
}

/** Placement only: pure data derived from the shoreline of this seed. */
export function layoutVillage(m: Mountain, hf: Heightfield): VillageLayout {
  const r = rngFor(m.seed, 'village'), j = (a: number) => (r() * 2 - 1) * a;
  const { x: vx, side } = m.village;
  let shoreZ = -1500;
  while (shoreZ > -1690 && hf.height(vx, shoreZ) >= 0) shoreZ -= 0.5;
  const cabins: Cabin[] = [];
  const cabin = (dx: number, dz: number, stilts: boolean, wall: 0 | 1 | 2) => {
    const x = vx + dx * side + j(0.8), z = shoreZ + dz + j(1);
    let top = -9;
    for (const a of [-3.5, 0, 3.5]) for (const b of [-4.5, 0, 4.5]) top = Math.max(top, hf.height(x + a, z + b));
    cabins.push({ x, z, floor: Math.max(stilts ? 2.1 : 0.6, top + 0.35), yaw: j(0.09), wall, stilts, lit: 2 + ((r() * 3) | 0), chimney: r() < 0.5 ? -1 : 1 });
  };
  cabin(-15, -2, true, 0); cabin(-1, -3, true, 1); cabin(13, -1.5, true, 0);
  cabin(-22, 14, false, 2); cabin(-8, 13, false, 0); cabin(6.5, 14.5, false, 1);

  const px = vx + 44 * side;
  let headZ = shoreZ + 24;                                       // first dry snow above the pier
  while (headZ > shoreZ - 12 && hf.height(px, headZ) > 0.9) headZ -= 0.5;
  const pier = { x: px, z0: headZ + 3, z1: headZ - 35, y: 1.55, w: 2.6 };
  const lamps: VillageLayout['lamps'] = [];
  for (let i = 0; i < 3; i++) lamps.push([cabins[i].x, cabins[i].floor + 1.7, cabins[i].z - 5.2, 0.95 + j(0.2)]);
  for (let i = 3; i < 6; i++) lamps.push([cabins[i].x, cabins[i].floor + 1.6, cabins[i].z + 5.2, 0.9 + j(0.2)]);
  lamps.push([cabins[2].x + 4.2 * side, cabins[2].floor + 1.6, cabins[2].z, 0.8]);
  for (const t of [0.06, 0.5, 0.96]) lamps.push([px + 1.15 * side, pier.y + 2.5, pier.z0 + (pier.z1 - pier.z0) * t, 1.05 + j(0.15)]);

  const heads = [-0.62 + j(0.08), -0.2 + j(0.08), 0.34 + j(0.08), 0.78 + j(0.08)], counts = [3, 3, 2, 2];
  heads.forEach((az, c) => {
    for (let i = 0; i < counts[c]; i++) {
      const a = az + (i - (counts[c] - 1) / 2) * 0.034 + j(0.01), R = 3050;
      lamps.push([Math.sin(a) * R, 9 + r() * 10, -800 - Math.cos(a) * R, -(0.6 + r() * 0.7)]);
    }
  });
  return {
    shoreZ, side, cabins, pier, lamps,
    centre: { x: vx, y: 3, z: shoreZ + 4 },
    apron: { x: px, z: headZ + 9 },
    boat: { x: px - 4.6 * side, z: pier.z1 + 11, yaw: 0.06 * side },
  };
}

export function addVillageObstacles(v: VillageLayout, field: ObstacleField): void {
  for (const c of v.cabins) for (const k of [-2.2, 2.2]) {
    field.add({ x: c.x - Math.sin(c.yaw) * k, z: c.z - Math.cos(c.yaw) * k, r: 3.9, kind: 'building' });
  }
}
