import { AIR, LAND, PHYS } from '../core/config.ts';
import { clamp } from '../core/rng.ts';
import type { GroundSample, HeightField } from '../world/heightfield.ts';

const MEMORY = Math.round(AIR.pitchMemory / PHYS.step);

/**
 * Remembers the snow gradient under the skis for the last 0.1 s. Taking off uses the steepest recent
 * up-pitch along the current direction, so a lip launches cleanly and turning never fakes a take-off.
 */
export class PitchMemory {
  private readonly gx = new Float64Array(MEMORY);
  private readonly gz = new Float64Array(MEMORY);
  private head = 0;
  private size = 0;

  clear(): void {
    this.size = 0;
    this.head = 0;
  }

  push(g: GroundSample): void {
    this.gx[this.head] = g.hx;
    this.gz[this.head] = g.hz;
    this.head = (this.head + 1) % MEMORY;
    if (this.size < MEMORY) this.size++;
  }

  steepest(dirX: number, dirZ: number): number {
    let best = -9;
    for (let i = 0; i < this.size; i++) {
      const v = this.gx[i] * dirX + this.gz[i] * dirZ;
      if (v > best) best = v;
    }
    return best;
  }
}

const probe: GroundSample = { h: 0, hx: 0, hz: 0 };

/** Seconds of ballistic flight until the snow, up to 4 s. */
export function predictAir(field: HeightField, x: number, y: number, z: number, vx: number, vy: number, vz: number): number {
  const dt = 1 / 40;
  let gap = 0;
  for (let t = dt; t < 4; t += dt) {
    const drag = AIR_DRAG * Math.hypot(vx, vy, vz) * dt;
    vx -= vx * drag;
    vy -= vy * drag + PHYS.gravity * dt;
    vz -= vz * drag;
    x += vx * dt;
    y += vy * dt;
    z += vz * dt;
    const next = y - field.sample(x, z, probe).h;
    if (next <= 0 && t > dt * 1.5) return t - dt * (gap > 0 ? clamp(-next / (gap - next), 0, 1) : 0);
    gap = next;
  }
  return 4;
}
const AIR_DRAG = PHYS.dragAir;

export type LandingQuality = 'clean' | 'heavy' | 'veryHeavy' | 'overload';

export function classifyLanding(impact: number): { quality: LandingQuality; keep: number } {
  if (impact <= LAND.clean) return { quality: 'clean', keep: LAND.keepClean };
  if (impact <= LAND.heavy) {
    const t = (impact - LAND.clean) / (LAND.heavy - LAND.clean);
    return { quality: 'heavy', keep: 1 - (LAND.heavyLossMin + (LAND.heavyLossMax - LAND.heavyLossMin) * t) };
  }
  if (impact <= LAND.overload) return { quality: 'veryHeavy', keep: 1 - LAND.heavyLossMax };
  return { quality: 'overload', keep: 0.5 };
}
