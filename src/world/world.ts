import * as THREE from 'three';
import { Disposer } from '../core/Disposer.ts';
import { MOON_DIR, type GlobalUniforms } from '../render/globals.ts';
import { Backdrop } from './Backdrop.ts';
import { Course } from './course.ts';
import { Forest } from './Forest.ts';
import { Glow, Lanterns, Rocks, Village } from './Props.ts';
import { Aurora, Sky, Water } from './Sky.ts';
import { Terrain } from './Terrain.ts';

/** Owns everything seeded. Shared geometry and materials live once; per-seed resources go to the Disposer. */
export class World {
  readonly scene: THREE.Scene;
  readonly shadowScene: THREE.Scene;
  readonly aurora: Aurora;
  readonly sky: Sky;
  readonly lanterns: Lanterns;
  readonly village: Village;
  course!: Course;
  private readonly globals: GlobalUniforms;
  private readonly terrain: Terrain;
  private readonly forest: Forest;
  private readonly rocks: Rocks;
  private readonly backdrop: Backdrop;
  private readonly water: Water;
  private readonly glow: Glow;
  private readonly disposer = new Disposer();
  private seeded: THREE.Object3D[] = [];

  constructor(scene: THREE.Scene, shadowScene: THREE.Scene, globals: GlobalUniforms, pixels: { value: number }) {
    this.scene = scene;
    this.shadowScene = shadowScene;
    this.globals = globals;
    this.terrain = new Terrain(globals);
    this.forest = new Forest(globals);
    this.rocks = new Rocks(globals);
    this.lanterns = new Lanterns(globals);
    this.village = new Village(globals);
    this.backdrop = new Backdrop(globals);
    this.sky = new Sky(globals);
    this.aurora = new Aurora(globals);
    this.water = new Water(globals, this.village.streaks);
    this.glow = new Glow(pixels);
    scene.add(this.terrain.mesh, this.forest.group, this.rocks.mesh, this.lanterns.mesh, this.water.mesh, this.sky.mesh);
    shadowScene.add(this.forest.shadowGroup, this.rocks.shadow);
  }

  build(seed: string): void {
    this.dispose();
    const course = new Course(seed);
    this.course = course;
    const flat = Math.hypot(MOON_DIR.x, MOON_DIR.z);
    for (const t of course.trees) {
      const len = t.spruce ? 9 * t.scale : 6 * t.scale;
      course.field.stampShade(t.x, -t.z, -MOON_DIR.x / flat, MOON_DIR.z / flat, len, 3.2 * t.scale, t.spruce ? 0.34 : 0.16);
    }
    for (const r of course.rocks) course.field.stampShade(r.x, -r.z, -MOON_DIR.x / flat, MOON_DIR.z / flat, r.height * 1.6, r.radius * 1.5, 0.25);
    this.terrain.setField(course.field, this.disposer, this.globals.uNoise.value.anisotropy);
    this.forest.setTrees(course.trees);
    this.rocks.set(course.rocks);
    this.lanterns.set(course.lanterns);
    const range = this.backdrop.build(course.field, this.disposer);
    this.water.setSkyline(this.backdrop.skyline(course.field, this.disposer));
    const village = this.village.build(course.rng.fork('village'), course.field, course.spine, this.disposer, this.globals);
    const glow = this.glow.build(course.lanterns, this.village.windows, this.disposer);
    this.seeded = [range, village, glow];
    this.scene.add(...this.seeded);
    const look = course.rng.fork('sky');
    this.aurora.setPhase(look.range(0, 6.283));
    this.globals.uGlowSide.value = look.sign();
  }

  update(camera: THREE.PerspectiveCamera, lit: Uint8Array, x: number, z: number, dt: number, force = false): void {
    const e = camera.matrixWorld.elements;
    // Bias the fine rings toward what the lens is looking at.
    const l = Math.hypot(e[8], e[10]) || 1;
    this.terrain.update(e[12] - (e[8] / l) * 18, e[14] - (e[10] / l) * 18);
    this.forest.update(camera, force);
    this.lanterns.update(lit, x, z, dt, this.globals, this.glow);
    this.sky.update(camera);
  }

  dispose(): void {
    if (this.seeded.length) this.scene.remove(...this.seeded);
    this.seeded = [];
    this.disposer.disposeAll();
  }
}
