import { Rng } from '../core/rng.ts';
import type { WorldSignature } from '../core/types.ts';
import { HeightField } from './heightfield.ts';
import { placeLips, type Lip } from './lips.ts';
import { Spine } from './profile.ts';
import { ObstacleGrid, placeLanterns, placeRocks, placeTrees, type Lantern, type Rock, type Tree } from './scatter.ts';

/** Renderer-free description of one seeded mountain: everything physics needs to know. */
export class Course {
  readonly seed: string;
  readonly rng: Rng;
  readonly spine: Spine;
  readonly lips: Lip[];
  readonly field: HeightField;
  readonly rocks: Rock[];
  readonly trees: Tree[];
  readonly lanterns: Lantern[];
  readonly grid: ObstacleGrid;

  constructor(seed: string) {
    this.seed = seed;
    this.rng = new Rng(seed);
    this.spine = new Spine(this.rng.fork('spine'));
    this.lips = placeLips(this.rng.fork('lips'));
    this.field = new HeightField(this.rng.fork('field'), this.spine, this.lips);
    const rules = { field: this.field, spine: this.spine, lips: this.lips };
    this.rocks = placeRocks(this.rng.fork('rocks'), rules);
    this.trees = placeTrees(this.rng.fork('trees'), rules, this.rocks);
    this.lanterns = placeLanterns(this.rng.fork('lanterns'), rules);
    this.grid = new ObstacleGrid(this.trees, this.rocks);
  }

  signature(): WorldSignature {
    const r = (v: number): number => Math.round(v * 1000) / 1000;
    const heights: number[] = [];
    for (let j = 0; j < 12; j++) for (let i = 0; i < 9; i++) heights.push(r(this.field.height(-200 + i * 50, -(20 + j * 165))));
    const spine: number[] = [];
    for (let j = 0; j < 12; j++) spine.push(r(this.spine.x(j * 170)));
    return {
      seed: this.seed,
      heights,
      spine,
      lips: this.lips.map(l => [r(l.s), r(l.height), r(l.skew)]),
      trees: this.trees.slice(0, 12).map(t => [r(t.x), r(t.y), r(t.z), r(t.scale)]),
      rocks: this.rocks.slice(0, 12).map(t => [r(t.x), r(t.y), r(t.z), r(t.radius)]),
      lanterns: this.lanterns.slice(0, 12).map(t => [r(t.x), r(t.y), r(t.z)]),
      counts: { trees: this.trees.length, rocks: this.rocks.length, lanterns: this.lanterns.length, lips: this.lips.length },
    };
  }
}
