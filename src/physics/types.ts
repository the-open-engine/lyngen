import type { Heightfield } from '../terrain/heightfield';
import type { Mountain } from '../terrain/mountain';
import type { ObstacleField } from '../world/obstacles';

export interface Vec3 { x: number; y: number; z: number }

export interface Controls { steer: number; tuck: number; brake: number; jump: boolean }

export interface SimState {
  pos: Vec3; vel: Vec3; normal: Vec3;
  speed: number; heading: number;
  /** Signed lean in radians, positive to the right. */
  lean: number;
  tuck: number; brake: number;
  grounded: boolean;
  /** Current flight in seconds, 0 on the ground. */
  airtime: number;
  /** Normal speed at the last landing. */
  lastImpact: number;
  elapsed: number; crashCount: number;
  /** Seconds left of the current crash, 0 when skiing. */
  crashT: number;
  invulnT: number;
}

export type SimEvent = { type: 'jump' | 'land' | 'crash' | 'recover' | 'finish'; value: number };

/** Everything the simulation needs to know about a seed. Pure data. */
export interface SimWorld {
  hf: Heightfield;
  mountain: Mountain;
  obstacles: ObstacleField;
  /** Where the arrival auto-steer aims. */
  pier: { x: number; z: number };
}
