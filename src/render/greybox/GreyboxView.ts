import {
  CircleGeometry, DirectionalLight, Fog, HemisphereLight, Mesh, MeshBasicMaterial, MeshLambertMaterial, NoToneMapping, PCFShadowMap,
  PerspectiveCamera, Quaternion, Scene, SRGBColorSpace, Vector3, WebGLRenderer,
} from 'three';
import type { CameraState } from '../../camera/ChaseCamera.ts';
import { composeShowcase, type ShowcasePreset } from '../../camera/ShowcaseCamera.ts';
import { Disposer } from '../../core/Disposer.ts';
import type { SimEvent } from '../../core/Events.ts';
import { clamp } from '../../core/math.ts';
import { capRatio, type QualitySettings } from '../../core/Quality.ts';
import type { SimSnapshot } from '../../player/PlayerSim.ts';
import { PoseDriver } from '../../player/SkierPose.ts';
import { SkierRig } from '../../player/SkierRig.ts';
import type { WorldData } from '../../world/World.ts';
import { TerrainClipmap } from '../TerrainClipmap.ts';
import { TrailRibbon } from '../TrailRibbon.ts';
import type { RenderStats, ViewAdapter } from '../ViewAdapter.ts';
import { buildScenery, type TreeOccluders } from './Scenery.ts';
import { Spray } from './Spray.ts';

/** Moon direction from DESIGN_BIBLE §4.1: 38° left of the fall line, 24° up. */
const MOON = new Vector3(-Math.sin(0.663) * Math.cos(0.419), Math.sin(0.419), -Math.cos(0.663) * Math.cos(0.419));
const UP = new Vector3(0, 1, 0);

/** Stage 2 view: matte colour-coded primitives, two lights, one shadow map. */
export class GreyboxView implements ViewAdapter {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(54, 16 / 9, 0.3, 26000);
  private readonly session = new Disposer();
  private worldScope = new Disposer();
  private readonly rig: SkierRig;
  private driver = new PoseDriver();
  private readonly blob: Mesh;
  private readonly sun: DirectionalLight;
  private readonly spray: Spray;
  private readonly terrainMat: MeshLambertMaterial;
  private readonly trailMat: MeshLambertMaterial;
  private terrain!: TerrainClipmap;
  private trail!: TrailRibbon;
  private occluders!: TreeOccluders;
  private world!: WorldData;
  private quality: QualitySettings;
  private submitMs = 0;
  private lastFlagship: RenderStats['lastFlagship'] = null;
  private sprayDebt = 0;
  private readonly n = new Vector3();
  private readonly q = new Quaternion();
  private readonly dir = new Vector3();

  constructor(renderer: WebGLRenderer, quality: QualitySettings) {
    this.renderer = renderer;
    this.quality = quality;
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.toneMapping = NoToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap;
    renderer.info.autoReset = false;

    const d = this.session;
    this.scene.fog = new Fog('#5f7f9f', 700, 15000);
    this.scene.add(new HemisphereLight('#a9c6ee', '#53688c', 1.55));
    const sun = new DirectionalLight('#dbe7ff', 2.1);
    sun.castShadow = true;
    sun.shadow.mapSize.setScalar(quality.shadowSize);
    const c = sun.shadow.camera;
    c.left = c.bottom = -46;
    c.right = c.top = 46;
    c.near = 10;
    c.far = 260;
    sun.shadow.bias = -0.0008;
    sun.shadow.normalBias = 0.08;
    this.sun = sun;
    this.scene.add(sun, sun.target);
    d.defer(() => sun.dispose());

    this.terrainMat = d.add(new MeshLambertMaterial({ vertexColors: true }));
    this.trailMat = d.add(new MeshLambertMaterial({ color: '#7f9cc0', polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    this.rig = new SkierRig(d);
    this.scene.add(this.rig.root);
    const blobMat = d.add(new MeshBasicMaterial({ color: '#0d1a33', transparent: true, opacity: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
    this.blob = new Mesh(d.add(new CircleGeometry(1, 20).rotateX(-Math.PI / 2)), blobMat);
    this.scene.add(this.blob);
    this.spray = new Spray(quality.particles, d);
    this.scene.add(this.spray.points);
  }

  build(world: WorldData, quality: QualitySettings): void {
    this.worldScope.dispose();
    this.worldScope = new Disposer();
    const d = this.worldScope;
    this.world = world;
    this.quality = quality;
    this.terrain = d.add(new TerrainClipmap(world, this.terrainMat));
    this.trail = d.add(new TrailRibbon(world, this.trailMat));
    const { group: scenery, occluders } = buildScenery(world, d);
    this.occluders = occluders;
    this.scene.add(this.terrain.group, this.trail.mesh, scenery);
    d.defer(() => this.scene.remove(this.terrain.group, this.trail.mesh, scenery));
    this.spray.clear();
    this.driver = new PoseDriver();
  }

  update(snap: SimSnapshot, events: readonly SimEvent[], cam: CameraState, dt: number): void {
    for (const e of events) this.react(e, snap);
    this.rig.apply(snap, this.driver.update(snap, dt), dt);
    this.emitSpray(snap, dt);
    this.spray.update(dt);
    if (snap.grounded && snap.speed > 1) this.trail.add(snap.x, snap.z, clamp(snap.slip * 0.04 + Math.abs(snap.edge) * 0.05, 0.02, 0.45));
    else if (!snap.grounded) this.trail.lift();
    this.frame(snap, cam);
  }

  private react(e: SimEvent, snap: SimSnapshot): void {
    if (e.type === 'start') {
      this.trail.clear();
      this.spray.clear();
    } else if (e.type === 'landing') {
      this.spray.ring(e.x, e.y, e.z, snap.vx, snap.vz, clamp(e.value, 3, 16));
      this.driver.hit(clamp(e.value * 0.34, 0.6, 5.2));
    } else if (e.type === 'crash') this.spray.ring(e.x, e.y + 0.4, e.z, snap.vx, snap.vz, 14);
    else if (e.type === 'glance') this.spray.emit(26, e.x, e.y + 0.8, e.z, snap.vx * 0.6, 3, snap.vz * 0.6, 3);
    else if (e.type === 'branch') this.spray.emit(18, e.x, e.y + 1.6, e.z, snap.vx * 0.5, 1, snap.vz * 0.5, 2, 0.9);
    else if (e.type === 'rebound') {
      const h = snap.heading;
      this.spray.emit(40, e.x, e.y, e.z, -Math.cos(h) * e.side * 7 + snap.vx * 0.35, 4.6, -Math.sin(h) * e.side * 7 + snap.vz * 0.35, 1.8, 0.9);
    } else if (e.type === 'pop') this.driver.hit(-2.4);
  }

  /** Snow leaves the loaded edge, away from the turn. */
  private emitSpray(s: SimSnapshot, dt: number): void {
    if (!s.grounded || s.speed < 4) return;
    const bite = Math.abs(s.edge) * clamp(s.speed / 22, 0, 1);
    const rate = bite * 95 + (s.brake ? 170 : 0) + clamp(s.slip - 1, 0, 6) * 18 + (s.surface === 1 ? s.speed * 0.6 : 0);
    this.sprayDebt += rate * dt;
    const n = Math.min(24, Math.floor(this.sprayDebt));
    this.sprayDebt -= n;
    if (n <= 0) return;
    const h = s.heading;
    const out = s.brake ? 0 : -s.edge * (2.5 + s.speed * 0.16);
    const fwd = s.brake ? 0.75 : 0.25;
    this.spray.emit(n, s.x, s.y, s.z, Math.cos(h) * out + s.vx * fwd, 1.6 + bite * 2.6 + (s.brake ? 2.4 : 0), Math.sin(h) * out + s.vz * fwd, 1.1, 0.75);
  }

  private frame(s: SimSnapshot, cam: CameraState): void {
    const c = this.camera;
    c.position.set(cam.x, cam.y, cam.z);
    c.up.set(0, 1, 0);
    c.lookAt(cam.tx, cam.ty, cam.tz);
    c.rotateZ(-cam.roll);
    if (Math.abs(c.fov - cam.fov) > 0.01) {
      c.fov = cam.fov;
      c.updateProjectionMatrix();
    }
    this.dir.set(cam.tx - cam.x, 0, cam.tz - cam.z).normalize();
    this.terrain.update(cam.x, -cam.z, this.dir.x, -this.dir.z);

    this.occluders.update(cam.x, cam.z, s.x, s.z);
    const g = this.world.hf.heightAt(s.x, s.z);
    this.blob.position.set(s.x, g + 0.05, s.z);
    this.n.set(s.nx, s.ny, s.nz);
    this.blob.quaternion.copy(this.q.setFromUnitVectors(UP, this.n));
    this.blob.scale.setScalar(clamp(0.42 + (s.y - g) * 0.1, 0.42, 1.4));

    // Snap the shadow frustum to whole texels so shadows never crawl.
    const cell = 92 / this.quality.shadowSize;
    const fx = s.x + this.dir.x * 22;
    const fz = s.z + this.dir.z * 22;
    const tx = Math.round(fx / cell) * cell;
    const tz = Math.round(fz / cell) * cell;
    this.sun.target.position.set(tx, g - 6, tz);
    this.sun.position.copy(this.sun.target.position).addScaledVector(MOON, 130);
  }

  showcase(preset: ShowcasePreset, world: WorldData): void {
    const c = composeShowcase(preset, world);
    this.trail.clear();
    this.spray.clear();
    for (const p of c.trail) this.trail.add(p.x, p.z, 0.08);
    this.driver = new PoseDriver();
    this.driver.update(c.snap, 0.016, true);
    this.rig.apply(c.snap, this.driver.pose, 0.016, true);
    if (c.spray) {
      for (let i = 0; i < 26; i++) {
        this.emitSpray(c.snap, 0.03);
        this.spray.update(0.02);
      }
    }
    this.frame(c.snap, c.cam);
  }

  render(): void {
    const t = performance.now();
    this.renderer.info.reset();
    this.renderer.render(this.scene, this.camera);
    this.submitMs = performance.now() - t;
    const { calls, triangles } = this.renderer.info.render;
    if (this.quality.tier === 'flagship') this.lastFlagship = { calls, triangles };
  }

  resize(w: number, h: number, dpr: number): void {
    this.renderer.setPixelRatio(capRatio(dpr, w, h));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  stats(): RenderStats {
    const i = this.renderer.info;
    return {
      calls: i.render.calls, triangles: i.render.triangles, geometries: i.memory.geometries, textures: i.memory.textures,
      submitMs: Math.round(this.submitMs * 100) / 100, tier: this.quality.tier, lastFlagship: this.lastFlagship,
    };
  }

  dispose(): void {
    this.worldScope.dispose();
    this.session.dispose();
    this.renderer.dispose();
  }
}
