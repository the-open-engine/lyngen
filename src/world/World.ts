import { clamp } from '../core/math.ts';
import { COURSE_LENGTH, GRID_S, S_MIN, ZONES, type ZoneId } from './CourseSpec.ts';
import { buildHeightfield, shapeCourse, type CourseShape, type Lip } from './Features.ts';
import type { Heightfield } from './Heightfield.ts';
import { placeWorld, type Placement } from './Placement.ts';

export interface Anchor { x: number; s: number }

export interface WorldData extends Placement {
  seed: string;
  hf: Heightfield;
  shape: CourseShape;
  lips: Lip[];
  anchors: Record<ZoneId, Anchor>;
  /** Trees per 16 m course bin, normalised 0..1, for audio. */
  treeDensity: Float32Array;
  centreX(s: number): number;
  safeX(s: number): number;
}

export interface WorldSignature {
  seed: string;
  heightHash: number;
  heights: number[];
  trees: number;
  rocks: number;
  lips: number[][];
  firstTrees: number[][];
}

const cache: WorldData[] = [];

/** Pure function of the seed. The two most recent worlds are cached. */
export function getWorld(seed: string): WorldData {
  const hit = cache.find(w => w.seed === seed);
  if (hit) return hit;
  const world = buildWorld(seed);
  cache.unshift(world);
  if (cache.length > 2) cache.pop();
  return world;
}

export function buildWorld(seed: string): WorldData {
  const shape = shapeCourse(seed);
  const hf = buildHeightfield(seed, shape);
  const placed = placeWorld(seed, shape, hf);
  const row = (s: number): number => clamp(Math.round(s - S_MIN), 0, GRID_S - 1);
  const treeDensity = new Float32Array(Math.ceil(COURSE_LENGTH / 16) + 4);
  for (const t of placed.trees) {
    const i = Math.floor(-t.z / 16);
    if (Math.abs(t.x - shape.centre[row(-t.z)]) < 60) treeDensity[i] = Math.min(1, treeDensity[i] + 1 / 18);
  }
  const anchors = {} as Record<ZoneId, Anchor>;
  for (const z of ZONES) {
    const s = z.id === 'ridge' ? 0 : z.s0 + 12;
    anchors[z.id] = { s, x: placed.safe[row(s)] };
  }
  return {
    ...placed, seed, hf, shape, lips: shape.lips, anchors, treeDensity,
    centreX: s => shape.centre[row(s)],
    safeX: s => placed.safe[row(s)],
  };
}

const r3 = (v: number): number => Math.round(v * 1000) / 1000;

export function worldSignature(w: WorldData): WorldSignature {
  let hash = 2166136261;
  const H = w.hf.heights;
  for (let i = 0; i < H.length; i += 97) {
    hash ^= Math.round(H[i] * 1000);
    hash = Math.imul(hash, 16777619);
  }
  const heights: number[] = [];
  for (let i = 0; i < 16; i++) heights.push(r3(w.hf.heightAt(((i * 37) % 160) - 80, -(80 + i * 155))));
  return {
    seed: w.seed, heightHash: hash >>> 0, heights, trees: w.trees.length, rocks: w.rocks.length,
    lips: w.lips.map(l => [r3(l.s), r3(l.x), r3(l.H)]),
    firstTrees: w.trees.slice(0, 5).map(t => [r3(t.x), r3(t.y), r3(t.z)]),
  };
}
