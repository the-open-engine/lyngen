import {
  Color, DirectionalLight, Frustum, Matrix4, Mesh, NoToneMapping, PerspectiveCamera, PlaneGeometry, PMREMGenerator, Quaternion, Scene, SRGBColorSpace, Vector2,
  Vector3, Vector4, type WebGLRenderer,
} from 'three';
import type { CameraState } from '../../camera/ChaseCamera.ts';
import { composeShowcase, type Composition, type ShowcasePreset } from '../../camera/ShowcaseCamera.ts';
import { Disposer } from '../../core/Disposer.ts';
import type { SimEvent } from '../../core/Events.ts';
import { clamp, damp, lerp, smoothstep } from '../../core/math.ts';
import { capRatio, type QualitySettings } from '../../core/Quality.ts';
import type { SimSnapshot } from '../../player/PlayerSim.ts';
import { PoseDriver } from '../../player/SkierPose.ts';
import { buildFarRange, buildVista, visualHeights, type HeightGrid } from '../../world/Alpine.ts';
import { bakeFar, bakeWorld, type BakedWorld } from '../../world/LightBake.ts';
import type { WorldData } from '../../world/World.ts';
import type { RenderStats, ViewAdapter } from '../ViewAdapter.ts';
import { Fjord } from './Fjord.ts';
import { Forest, forestShared, type ForestShared } from './Forest.ts';
import { Cascades, castOnLayer, makeGlobals, MOON, MOON_COLOR, worldMaterial, type Uniforms } from './Lighting.ts';
import { Post } from './Post.ts';
import { Rocks, rockShared, type RockShared } from './Rocks.ts';
import type { Rails } from './Rails.ts';
import { buildShore, shoreShared, type ShoreShared } from './Rorbuer.ts';
import { Skier } from './skier/Skier.ts';
import { Sky } from './Sky.ts';
import { SkiEffects } from './SkiEffects.ts';
import { buildSpindrift, Snowfall, spindriftMaterial } from './Snowfx.ts';
import { buildFarMeshes, gridTextures, nearTextures, Terrain } from './Terrain.ts';
import { foliageTexture, noiseTexture, rockTexture, setAnisotropy, snowTexture } from './textures.ts';

const UP = new Vector3(0, 1, 0);
const AURORA_LIGHT = new Vector3(0.012, 0.105, 0.062);

interface Baked { seed: string; near: Float32Array; vista: HeightGrid; maps: BakedWorld }
const baked: Baked[] = [];

/** Pure function of the world. The two most recent bakes are kept, like the worlds themselves. */
function bakeFor(w: WorldData): Baked {
  const hit = baked.find(b => b.seed === w.seed);
  if (hit) return hit;
  const near = visualHeights(w.seed, w.hf);
  const vista = buildVista(w.seed, near);
  const b = { seed: w.seed, near, vista, maps: bakeWorld(w, near, vista) };
  baked.unshift(b);
  if (baked.length > 2) baked.pop();
  return b;
}

const BLOB_VERT = 'varying vec2 vUv; void main() { vUv = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position.z -= 0.0004 * gl_Position.w; }';
const BLOB_FRAG = 'varying vec2 vUv; uniform float uA; void main() { float d = length(vUv); float a = uA * smoothstep(1.0, 0.05, d); gl_FragColor = vec4(vec3(0.010, 0.024, 0.060), a); }';

/** Stage 3 view: cascaded and baked moonlight, clipmap snow, volumetric aurora, Fresnel fjord and an HDR film chain. */
export class FlagshipView implements ViewAdapter {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(54, 16 / 9, 0.35, 42000);
  private readonly session = new Disposer();
  private worldScope = new Disposer();
  private readonly globals: Uniforms;
  private readonly cascades: Cascades;
  private readonly terrain: Terrain;
  private readonly sky: Sky;
  private readonly fjord: Fjord;
  private readonly post: Post;
  private readonly skier: Skier;
  private readonly blob: Mesh;
  private readonly blobAlpha = { value: 0.5 };
  private readonly fx: SkiEffects;
  private readonly snowfall: Snowfall;
  private readonly driftMat: import('three').ShaderMaterial;
  private readonly shared: { forest: ForestShared; rock: RockShared; shore: ShoreShared };
  private forest!: Forest;
  private rocks!: Rocks;
  private driver = new PoseDriver();
  private world!: WorldData;
  private quality: QualitySettings;
  private rails: Rails | null = null;
  private stale = true;
  private cut = true;
  private size = new Vector2(1280, 720);
  private submitMs = 0;
  private lastFlagship: RenderStats['lastFlagship'] = null;
  private last = { calls: 0, triangles: 0 };
  /** The authored moment on screen, kept for inspection tools. */
  staged: Composition | null = null;
  private glow = 0.35;
  private pulse = 0;
  private fence: WebGLSync | null = null;
  private readonly frustum = new Frustum();
  private readonly pv = new Matrix4();
  private readonly dir = new Vector3();
  private readonly right = new Vector3();
  private readonly up = new Vector3();
  private readonly q = new Quaternion();
  private readonly n = new Vector3();
  private readonly skierAt = new Vector3();
  private skierHeight = 0;

  constructor(renderer: WebGLRenderer, quality: QualitySettings) {
    this.renderer = renderer;
    this.quality = quality;
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.toneMapping = NoToneMapping;
    renderer.shadowMap.enabled = false;
    renderer.info.autoReset = false;
    renderer.setClearColor(new Color(0, 0, 0), 1);
    const d = this.session;
    const noise = d.add(noiseTexture());
    const detail = { snow: d.add(snowTexture()), rock: d.add(rockTexture()) };
    const g = this.globals = makeGlobals(noise);
    this.scene.matrixWorldAutoUpdate = true;

    this.cascades = new Cascades(g, d);
    this.terrain = new Terrain(g, detail, d);
    const far = buildFarRange();
    this.sky = new Sky(g, d);
    this.fjord = new Fjord(g, this.sky, detail.snow, d);
    this.scene.add(this.terrain.group, buildFarMeshes(far, bakeFar(far), g, detail, d), this.sky.dome, this.fjord.mesh);
    this.shared = { forest: forestShared(g, d.add(foliageTexture()), d), rock: rockShared(g, detail, d), shore: shoreShared(g, d) };
    this.driftMat = spindriftMaterial(g, d);

    // Stock PBR materials (the skier) are lit by one real light; its shadows come from the shared cascades.
    const moon = new DirectionalLight(MOON_COLOR, 1.02 * Math.PI);
    moon.position.copy(MOON);
    this.scene.add(moon, moon.target);
    this.skier = new Skier(g, d);
    castOnLayer(this.skier.mesh);
    this.scene.add(this.skier.mesh);
    this.blob = new Mesh(d.add(new PlaneGeometry(2, 2).rotateX(-Math.PI / 2)), d.add(worldMaterial({}, { uA: this.blobAlpha }, { vertexShader: BLOB_VERT, fragmentShader: BLOB_FRAG, transparent: true, depthWrite: false })));
    this.blob.renderOrder = 13;
    this.scene.add(this.blob);

    this.fx = new SkiEffects(quality.particles, g, detail.snow, d);
    this.snowfall = new Snowfall(2600, g, d);
    this.scene.add(...this.fx.meshes, this.snowfall.points);
    this.post = new Post(g, d);
    if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__LY = this;
  }

  build(world: WorldData, quality: QualitySettings): void {
    this.world = world;
    this.quality = quality;
    // Seeds can be switched several times in one task; bake only for the one that gets drawn.
    this.stale = true;
  }

  /** Bakes light and uploads the current world on first use. */
  prepare(): void {
    if (!this.stale || !this.world) return;
    this.stale = false;
    this.worldScope.dispose();
    this.worldScope = new Disposer();
    const d = this.worldScope;
    const w = this.world;
    const b = bakeFor(w);
    const near = nearTextures(b.near, b.maps.near.a, b.maps.near.b);
    const vista = gridTextures(b.vista, b.maps.vista);
    for (const t of [near.h, near.a, near.b, vista.h, vista.a]) d.add(t);
    this.globals.tNearA.value = near.a;
    this.globals.tNearB.value = near.b;
    this.terrain.setWorld({ nearH: near.h, vistaH: vista.h, vistaA: vista.a }, b.vista);
    this.fjord.setHeights(near.h);
    this.forest = new Forest(w, this.shared.forest, this.scene, this.cascades.casters, d);
    this.rocks = new Rocks(w, this.shared.rock, this.scene, this.cascades.casters, d);
    this.rails = buildShore(w, this.shared.shore, this.scene, this.cascades.casters, d);
    const drift = buildSpindrift(w, this.driftMat, d);
    this.scene.add(drift);
    d.defer(() => this.scene.remove(drift));
    this.skier.ground = w.hf;
    this.fx.setWorld(w, near.h);
    this.driver = new PoseDriver();
    this.cut = true;
  }

  update(snap: SimSnapshot, events: readonly SimEvent[], cam: CameraState, dt: number): void {
    this.prepare();
    this.globals.uTime.value = ((this.globals.uTime.value as number) + dt) % 3600;
    for (const e of events) this.react(e, snap);
    this.skier.apply(snap, this.driver.update(snap, dt), dt);
    this.fx.update(snap, this.skier.feet, this.skier.marks, this.skier.mouth, dt);
    this.fx.spray.hero.set(snap.x, snap.y + 0.8, snap.z);
    this.fx.spray.update(dt, this.right, this.up);
    this.pulse *= Math.exp(-dt / 0.7);
    this.glow += (clamp(snap.flow, 0, 1) - this.glow) * damp(dt, 0.8);
    this.light(snap, this.glow, this.pulse);
    this.forestStep(cam, snap, dt);
    this.frame(snap, cam);
    this.post.speed = smoothstep(24, 42, snap.speed) * 0.9 + clamp(this.pulse, 0, 1) * 0.3;
    this.post.frost = smoothstep(27, 42, snap.speed) * 0.85 + clamp(this.pulse, 0, 1) * 0.25;
    this.post.flash.w *= Math.exp(-dt / 0.24);
  }

  private forestStep(cam: CameraState, s: SimSnapshot, dt: number): void {
    this.n.set(cam.x, cam.y, cam.z);
    this.forest.occlude(this.n, s.x, s.z, dt);
  }

  /** The aurora is the flow meter: brighter, faster to pulse and more violet as the run comes together. */
  private light(s: SimSnapshot, flow: number, pulse: number): void {
    const g = this.globals;
    g.uFlow.value = flow;
    const gain = 0.78 + 0.72 * flow + 0.55 * pulse;
    this.sky.pano.uAuroraGain.value = gain;
    (g.uAurora.value as Vector3).copy(AURORA_LIGHT).multiplyScalar(0.55 + 0.75 * flow + 0.6 * pulse);
    const yaw = s.heading + s.yawOffset * 0.6;
    const lamp = 1 - smoothstep(330, 430, s.y);
    this.skier.lamp = lamp;
    (g.uLampPos.value as Vector4).set(s.x + Math.sin(yaw) * 0.25, s.y + 1.55, s.z - Math.cos(yaw) * 0.25, lamp * 0.62);
    (g.uLampDir.value as Vector3).set(Math.sin(yaw), -0.36, -Math.cos(yaw)).normalize();
  }

  private react(e: SimEvent, snap: SimSnapshot): void {
    this.skier.dust(this.fx.react(e, snap));
    if (e.type === 'start') {
      this.fx.clear();
      this.rails?.mend();
      this.cut = true;
    } else if (e.type === 'smash') this.rails?.smash(e.value, e.x);
    else if (e.type === 'landing') this.driver.hit(clamp(e.value * 0.34, 0.6, 5.2));
    else if (e.type === 'surge') this.pulse = Math.min(1.2, this.pulse + 0.25 + e.value * 0.16);
    else if (e.type === 'pop') this.driver.hit(-2.4);
    else if (e.type === 'rebound' || e.type === 'edgeSet') this.driver.plant(e.side);
    this.payoff(e);
  }

  /** Bold acts light the edge of vision for a moment, on the side they happened. */
  private payoff(e: SimEvent): void {
    const flash = (r: number, g: number, b: number, side: number, power: number): void => {
      this.post.flash.set(r, g, b, power);
      this.post.flashSide = side;
    };
    if (e.type === 'nearMiss') flash(0.16, 0.62, 0.5, e.side, 0.7);
    else if (e.type === 'thread') flash(0.2, 0.8, 0.62, 0, 1);
    else if (e.type === 'line') flash(1, 0.6, 0.24, 0, 0.9);
    else if (e.type === 'landing' && e.side > 0 && e.label) flash(0.22, 0.6, 0.62, 0, 0.75);
    else if (e.type === 'rebound') flash(0.12, 0.42, 0.42, -e.side, 0.4);
  }

  private frame(s: SimSnapshot, cam: CameraState): void {
    const c = this.camera;
    c.position.set(cam.x, cam.y, cam.z);
    c.up.copy(UP);
    c.lookAt(cam.tx, cam.ty, cam.tz);
    c.rotateZ(-cam.roll);
    if (Math.abs(c.fov - cam.fov) > 0.01) {
      c.fov = cam.fov;
      c.updateProjectionMatrix();
    }
    c.updateMatrixWorld();
    (this.globals.uCam.value as Vector3).copy(c.position);
    this.right.setFromMatrixColumn(c.matrixWorld, 0);
    this.up.setFromMatrixColumn(c.matrixWorld, 1);
    this.dir.setFromMatrixColumn(c.matrixWorld, 2).negate();
    const g = this.world.hf.heightAt(s.x, s.z);
    this.skierAt.set(s.x, s.y, s.z);
    this.skierHeight = s.y - g;
    this.blob.position.set(s.x, g + 0.02, s.z);
    this.blob.quaternion.copy(this.q.setFromUnitVectors(UP, this.n.set(s.nx, s.ny, s.nz)));
    this.blob.scale.setScalar(clamp(0.7 + (s.y - g) * 0.12, 0.7, 1.7));
    this.blobAlpha.value = 0.42;
  }

  showcase(preset: ShowcasePreset, world: WorldData): void {
    if (this.world !== world) this.build(world, this.quality);
    this.prepare();
    this.stage(composeShowcase(preset, world));
    this.post.speed = preset === 'lip_launch_motion' ? 0.75 : 0;
  }

  /** Draws one authored moment: a frozen pose with its track, plume and shader clock. */
  private stage(c: Composition): void {
    this.staged = c;
    this.globals.uTime.value = c.time;
    this.fx.clear();
    this.driver = new PoseDriver();
    this.driver.update(c.snap, 0.016, true);
    this.glow = c.snap.flow;
    this.pulse = 0;
    this.light(c.snap, c.snap.flow, 0);
    this.skier.apply(c.snap, this.driver.pose, 0.016, true);
    this.frame(c.snap, c.cam);
    this.fx.spray.hero.set(c.snap.x, c.snap.y + 0.8, c.snap.z);
    this.preroll(c);
    this.post.frost = 0;
    this.post.flash.w = 0;
    this.cut = true;
  }

  /** Lays the authored track, then runs the emitters up to the skier so a frozen frame holds a fully developed plume. */
  private preroll(c: Composition): void {
    const s = c.snap;
    const p = { ...s };
    const skis = [new Vector3(), new Vector3()];
    const marks = [new Vector3(), new Vector3()];
    const own = this.skier.feet.map(f => [f.x - s.x, f.z - s.z]);
    const ends = this.skier.marks;
    const fx = Math.sin(s.heading);
    const fz = -Math.cos(s.heading);
    const n = c.trail.length;
    for (let i = 0; i < n; i++) {
      const a = c.trail[Math.max(0, i - 1)];
      const b = c.trail[Math.min(n - 1, i + 1)];
      const at = c.trail[i];
      const heading = Math.atan2(b.x - a.x, -(b.z - a.z));
      const bend = i > 1 && i < n - 2 ? Math.atan2(c.trail[i + 2].x - at.x, -(c.trail[i + 2].z - at.z)) - Math.atan2(at.x - c.trail[i - 2].x, -(at.z - c.trail[i - 2].z)) : 0;
      const last = smoothstep(n - 9, n - 1, i);
      Object.assign(p, { x: at.x, z: at.z, heading, edge: lerp(clamp(bend * 7, -1, 1), s.edge, last), slip: s.slip * last, yawOffset: s.yawOffset * last, brake: s.brake && last > 0.3 });
      p.y = this.world.hf.heightAt(p.x, p.z);
      p.vx = Math.sin(heading) * s.speed;
      p.vz = -Math.cos(heading) * s.speed;
      const stance = 0.15 + Math.abs(p.edge) * 0.05;
      skis.forEach((k, j) => {
        const side = (j === 0 ? -1 : 1) * stance;
        k.set(lerp(p.x + Math.cos(heading) * side, p.x + own[j][0], last), 0, lerp(p.z + Math.sin(heading) * side, p.z + own[j][1], last));
      });
      // The groove closes on the tails, so the last stretch of trail stays under the skis unmarked.
      skis.forEach((k, j) => {
        const past = (k.x - ends[j].x) * fx + (k.z - ends[j].z) * fz;
        const near = smoothstep(-2.5, 0, past);
        marks[j].set(lerp(k.x, ends[j].x, near), 0, lerp(k.z, ends[j].z, near));
      });
      const step = Math.hypot(at.x - a.x, at.z - a.z) / Math.max(4, s.speed);
      const live = c.spray && i > n - 90;
      this.fx.update(p, skis, marks, null, live ? step * 1.7 : 1e-6);
      if (live) this.fx.spray.update(step, this.right, this.up);
    }
    if (!s.grounded) {
      const back = 0.02;
      for (let i = 24; i >= 0; i--) {
        const t = i * back;
        Object.assign(p, s, { x: s.x - s.vx * t, y: s.y - (s.vy + 6.5 * t) * t, z: s.z - s.vz * t, airtime: Math.max(0, s.airtime - t) });
        skis.forEach((k, j) => k.set(p.x + own[j][0], 0, p.z + own[j][1]));
        this.fx.update(p, skis, skis, null, back);
        this.fx.spray.update(back, this.right, this.up);
      }
    }
  }

  render(still = false): void {
    if (!this.world) return;
    this.prepare();
    const t = performance.now();
    const r = this.renderer;
    const full = this.quality.tier === 'flagship' || still;
    const scale = full ? 1 : this.quality.scale;
    if (!full && this.busy()) return;
    r.info.reset();
    const w = Math.round(this.size.x * scale);
    const h = Math.round(this.size.y * scale);
    this.post.configure({ full, width: w, height: h });
    this.cascades.setSize(full ? 2048 : this.quality.shadowSize);
    this.sky.configure(full);
    setAnisotropy(r, full);
    this.globals.uFull.value = full ? 1 : 0;
    this.snowfall.setDensity(full ? 2600 : 1100);
    this.snowfall.u.uPx.value = h;
    const eye = this.camera.position;
    this.pv.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.pv);
    this.terrain.update(eye, this.dir, this.pv);

    const fresh = this.cut || still;
    if (fresh) {
      this.cascades.reset();
      this.sky.reset();
    }
    this.sky.update(r);
    if (!this.scene.environment) this.captureEnvironment();
    // The first cascade is centred 5.5 m ahead of the lens and trusted to about 10 m from there.
    const skier = this.skierAt;
    const skierNear = this.skierHeight < 1.2 && this.n.copy(eye).addScaledVector(this.dir, 5.5).distanceTo(skier) < 4.5;
    this.cascades.render(r, this.scene, eye, this.dir, full, fresh, skierNear, (c, radius, level) => {
      this.forest.cast(c, radius, level);
      this.rocks.cast(c, radius, level);
    });
    this.forest.update(eye, this.frustum, full);
    this.rocks.update(eye, this.frustum, full);
    this.fjord.resize(full ? new Vector2(w >> 1, h >> 1) : new Vector2(w >> 2, h >> 2));
    this.fjord.mirror(r, this.scene, this.camera, full ? 1 : 5, fresh);
    r.setRenderTarget(this.post.scene);
    r.clear();
    r.render(this.scene, this.camera);
    this.post.render(r, this.camera);
    r.setRenderTarget(null);
    this.cut = false;

    if (!full) {
      const gl = r.getContext() as WebGL2RenderingContext;
      this.fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
    }
    this.submitMs = performance.now() - t;
    const { calls, triangles } = r.info.render;
    this.last = { calls, triangles };
    if (full) this.lastFlagship = { calls, triangles };
  }

  /**
   * A software rasteriser can take several display frames to finish one image. Rather than queue more behind it, and
   * stall input and simulation with them, skip drawing until it is done: the run stays in real time.
   */
  private busy(): boolean {
    if (!this.fence) return false;
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (gl.getSyncParameter(this.fence, gl.SYNC_STATUS) !== gl.SIGNALED) return true;
    gl.deleteSync(this.fence);
    this.fence = null;
    return false;
  }

  /** One prefiltered capture of the sky lights every glossy surface on the skier. */
  private captureEnvironment(): void {
    const s = new Scene();
    const dome = this.sky.dome;
    const parent = dome.parent;
    s.add(dome);
    const gen = new PMREMGenerator(this.renderer);
    const target = gen.fromScene(s, 0, 0.1, 100);
    gen.dispose();
    parent?.add(dome);
    this.scene.environment = target.texture;
    this.session.defer(() => target.dispose());
  }

  resize(w: number, h: number, dpr: number): void {
    const ratio = capRatio(dpr, w, h);
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h, false);
    this.renderer.getDrawingBufferSize(this.size);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  stats(): RenderStats {
    const m = this.renderer.info.memory;
    return {
      ...this.last, geometries: m.geometries, textures: m.textures,
      submitMs: Math.round(this.submitMs * 100) / 100, tier: this.quality.tier, lastFlagship: this.lastFlagship,
    };
  }

  dispose(): void {
    this.worldScope.dispose();
    this.session.dispose();
    this.renderer.dispose();
  }
}
