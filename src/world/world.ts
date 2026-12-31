import * as THREE from 'three';
import { Disposer } from '../core/Disposer.ts';
import { MOON_DIR, type GlobalUniforms } from '../render/globals.ts';
import { Backdrop } from './Backdrop.ts';
import { Course } from './course.ts';
import { Forest } from './Forest.ts';
import { Glow, Lanterns, Rocks, Smoke, Village } from './Props.ts';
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
  private readonly smoke: Smoke;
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
    this.smoke = new Smoke(globals, pixels);
    scene.add(this.terrain.group, this.forest.group, this.rocks.group, this.lanterns.mesh, this.water.mesh, this.sky.mesh);
    shadowScene.add(this.forest.shadowGroup, this.rocks.shadow);
  }

  /** One-off paintings that need the renderer. */
  prepare(gl: THREE.WebGLRenderer): void {
    this.forest.paintCards(gl);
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
    const map = course.field.range.bake();
    const range = this.backdrop.build(course.field, map, this.disposer);
    this.water.setMirror(this.backdrop.mirror(map, this.disposer));
    const village = this.village.build(course.rng.fork('village'), course.field, course.spine, this.disposer, this.globals);
    this.lanterns.doors = this.village.doors;
    const hamlets = this.farShore(course);
    const glow = this.glow.build(course.lanterns, [...this.village.windows, ...hamlets], this.disposer);
    const smoke = this.smoke.build(this.village.chimneys, this.disposer);
    this.seeded = [...range, village, glow, smoke];
    this.scene.add(...this.seeded);
    const look = course.rng.fork('sky');
    this.aurora.setPhase(look.range(0, 6.283), course.field.range.openSide);
    this.globals.uGlowSide.value = course.field.range.openSide;
  }

  /** A few lamps across the water: somebody else's village, for scale. */
  private farShore(course: Course): THREE.Vector4[] {
    const rng = course.rng.fork('hamlets');
    const range = course.field.range;
    const out: THREE.Vector4[] = [];
    for (let h = 0; h < 4; h++) {
      const x = -3000 + h * 1750 + rng.range(-400, 400);
      const n = Math.floor(rng.range(3, 8));
      for (let i = 0; i < n; i++) {
        const px = x + rng.range(-150, 150);
        out.push(new THREE.Vector4(px, rng.range(9, 34), -(range.farCoast(px) + rng.range(20, 120)), rng.range(0.12, 0.26)));
      }
    }
    return out;
  }

  update(camera: THREE.PerspectiveCamera, lit: Uint8Array, x: number, z: number, dt: number, force = false): void {
    const e = camera.matrixWorld.elements;
    // Bias the fine rings toward what the lens is looking at.
    const l = Math.hypot(e[8], e[10]) || 1;
    this.terrain.update(e[12] - (e[8] / l) * 18, e[14] - (e[10] / l) * 18, camera);
    this.backdrop.update(camera);
    this.forest.update(camera, force);
    this.rocks.update(camera, force);
    this.lanterns.update(lit, x, z, dt, this.globals, this.glow);
    this.sky.update(camera);
  }

  dispose(): void {
    if (this.seeded.length) this.scene.remove(...this.seeded);
    this.seeded = [];
    this.disposer.disposeAll();
  }
}
