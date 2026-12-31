import { stream } from '../core/Rng.ts';
import { COURSE_LENGTH } from './CourseSpec.ts';
import type { WorldData } from './World.ts';

/** Shore scenery without colliders. It lives here so the renderer and the finish camera agree on where it stands. */

/** Stockfish racks: metres from the centreline, and distance down the course. */
export const RACKS: readonly (readonly [dx: number, s: number])[] = [[-42, 2530], [49, 2528], [-66, 2516]];

export interface Stone { x: number; y: number; z: number; size: number; sy: number; yaw: number; seed: number }

/** Half-width either side of the pier where a finishing skier can come to rest. */
const STOP_HALF = 58;
const cache = new WeakMap<WorldData, Stone[]>();

/** Dark shingle along the tide line. Where skiers stop it is only ankle-high pebbles: nothing to glide through or hide behind. */
export function shingle(w: WorldData): Stone[] {
  const hit = cache.get(w);
  if (hit) return hit;
  const r = stream(w.seed, 'shingle');
  const px = w.centreX(COURSE_LENGTH);
  const out: Stone[] = [];
  for (let i = 0; i < 230; i++) {
    const x = (r() * 2 - 1) * 235;
    const off = Math.abs(x - px);
    if (off < 7) continue;
    let s = COURSE_LENGTH;
    while (s < COURSE_LENGTH + 80 && w.hf.heightAt(x, -s) > 0.35 + r() * 0.7) s += 0.5;
    const k = r();
    const size = off < STOP_HALF ? 0.1 + k * k * 0.17 : 0.22 + k * k * 0.85;
    const z = -(s + (r() - 0.4) * 3);
    out.push({ x, y: Math.max(-0.1, w.hf.heightAt(x, z)) + size * 0.08, z, size, sy: size * (0.5 + r() * 0.5), yaw: r() * 6.28, seed: r() });
  }
  cache.set(w, out);
  return out;
}
