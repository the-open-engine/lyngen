import { NeutralToneMapping, PerspectiveCamera, Scene, Vector3, WebGLRenderer } from 'three';
import { AudioEngine } from '../audio/audioEngine';
import { CameraRig } from '../camera/cameraRig';
import { FINISH_D, makeSimState, MAX_LEAN, SkierSim, STEP } from '../physics/skierSim';
import type { Controls, SimEvent, SimState } from '../physics/types';
import { createMaterials, type Materials } from '../shaders/materials';
import { shared } from '../shaders/uniforms';
import { SkierVisuals, type PoseContext } from '../skier/skierVisuals';
import type { Tracks } from '../skier/tracks';
import { GameUi } from '../ui/gameUi';
import { pilotArrival } from '../world/arrivalPilot';
import { Sky } from '../world/sky';
import { Spindrift } from '../world/spindrift';
import { buildWater } from '../world/water';
import { World } from '../world/world';
import { findCrashTarget } from './crashTest';
import { Input } from './input';
import { angleDiff, clamp, DEG, lerp } from './math';
import { Perf } from './perf';
import { ResourceScope } from './scope';
import { makeShot, type ShowcasePreset } from './showcase';

export type Mode = 'summit' | 'run' | 'crash' | 'arrival' | 'showcase';
export const DEFAULT_SEED = 'lyngen-001';

export const cleanSeed = (s: unknown): string => String(s ?? '').trim().slice(0, 32) || DEFAULT_SEED;

/** Owns every subsystem, the mode machine and the frame loop. */
export class Game {
  readonly sim = new SkierSim();
  readonly perf = new Perf();
  readonly audio = new AudioEngine();
  world!: World;
  paused = false;
  /** Smoothed frame state: what is drawn, half a step behind the simulation at most. */
  readonly view: SimState = makeSimState();

  private scope = new ResourceScope();
  private gl: WebGLRenderer;
  private scene = new Scene();
  private mat: Materials;
  private rig: CameraRig; private visuals: SkierVisuals; private sky: Sky;
  private spindrift: Spindrift; private input = new Input(); private ui: GameUi;
  readonly tracks: Tracks;
  private base: Exclude<Mode, 'crash'> = 'summit';
  private controls: Controls = { steer: 0, tuck: 0, brake: 0, jump: false };
  private prev = { x: 0, y: 0, z: 0, heading: 0 };
  private acc = 0; private last = 0; private frameNo = 0; private raf = 0;
  private ambient = 0; private simTime = 0; private arrivalT = 0; private carveHold = 0; private testT = 0;
  private dpr = 1; private slowT = 0; private frameAvg = 16;
  private ctx: PoseContext = { hf: null as never, time: 0, arrival: false, summit: true };
  private footL = new Vector3(); private footR = new Vector3(); private eye = new Vector3(); private look = new Vector3();

  constructor(private host: HTMLElement, seed: string) {
    const gl = this.gl = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    gl.toneMapping = NeutralToneMapping; gl.toneMappingExposure = 1;
    gl.info.autoReset = false; gl.setClearColor(0x06142a, 1);
    host.append(gl.domElement);
    const { scope, scene } = this, mat = this.mat = createMaterials(scope);
    this.sky = new Sky(mat, scope);
    this.visuals = new SkierVisuals(mat, scope, scene);
    this.tracks = this.visuals.tracks;
    this.spindrift = new Spindrift(mat, scope);
    scene.add(this.sky.dome, buildWater(mat, scope), this.spindrift.mesh);
    this.rig = new CameraRig();
    this.ui = new GameUi(host, {
      resume: () => this.setPaused(false), restart: () => this.restart(), seed: s => this.setSeed(s), mute: () => this.toggleMute(), openSeed: () => this.setPaused(true),
    });
    this.wire();
    this.dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    this.resize();
    this.setSeed(seed);
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  get mode(): Mode { return this.base === 'run' && this.sim.s.crashT > 0 ? 'crash' : this.base; }
  get camera(): PerspectiveCamera { return this.rig.cam; }

  private wire(): void {
    const { input, audio } = this, onResize = () => { this.resize(); this.render(); };
    input.onGesture = () => audio.unlock();
    input.onCommand = k => {
      if (k === 'restart') this.restart();
      else if (k === 'pause') this.setPaused(!this.paused);
      else this.toggleMute();
    };
    input.onPlayKey = () => {
      if (this.base !== 'summit' || this.paused) return false;
      this.startRun();
      return true;
    };
    input.onFocusChange = b => audio.setBlurred(b);
    input.onHidden = h => { audio.setHidden(h); if (h && this.base === 'run') this.setPaused(true); this.last = performance.now(); };
    window.addEventListener('resize', onResize);
    this.scope.onDispose(() => window.removeEventListener('resize', onResize));
  }

  private resize(): void {
    const w = Math.max(1, this.host.clientWidth), h = Math.max(1, this.host.clientHeight);
    this.gl.setPixelRatio(this.dpr); this.gl.setSize(w, h, false);
    this.rig.resize(w, h);
    this.mat.glow.uniforms.uPx.value = h;
  }

  // --- public actions, shared by keyboard, UI and the debug hook -------------------------------------------

  /** Builds the new mountain first, so a failure leaves the current one untouched. */
  setSeed(raw: string): void {
    const seed = cleanSeed(raw), next = new World(seed, this.mat), old = this.world as World | undefined;
    this.world = next; next.activate();
    this.sky.setSeed(seed); this.ctx.hf = next.hf;
    this.sim.setWorld(next.sim);
    this.scene.add(next.group);
    old?.dispose();
    this.ui.setSeed(seed);
    this.restart();
    this.draw(0, true);
  }

  restart(): void {
    this.sim.reset(); this.base = 'summit'; this.testT = 0;
    this.clearRun(); this.setPaused(false); this.syncView(true);
    this.world.ghost.reset(); this.audio.reset(); this.input.dropLatches();
    this.rig.toTitle(); this.ui.summit();
    this.ctx.arrival = false; this.ctx.summit = true; this.visuals.pose.snap(this.view, this.ctx);
  }

  startRun(): void {
    if (this.base === 'run') { this.setPaused(false); return; }
    if (this.base !== 'summit') this.restart();
    this.setPaused(false);
    this.base = 'run'; this.ctx.summit = false;
    this.sim.pushOff();
    this.rig.toChase(this.sim.s); this.ui.run();
  }

  setPaused(p: boolean): void {
    if (p && this.base === 'showcase') this.restart();
    this.paused = p; this.audio.setPaused(p); this.input.dropLatches();
    if (p) this.ui.pause(this.world.seed); else this.ui.unpause();
  }

  toggleMute(): void { this.audio.setMuted(!this.audio.muted); this.ui.setMuted(this.audio.muted); }

  /** Freezes a deterministic moment. `restart()` returns to normal play. */
  showcase(preset: ShowcasePreset): void {
    this.restart();
    const { sim, world, rig, view } = this, shot = makeShot(preset, world), c: Controls = { steer: 0, tuck: 0, brake: 0, jump: false };
    this.base = 'showcase'; this.ambient = 12; this.ui.showcase();
    sim.place(shot.start.x, -shot.start.d, shot.start.heading, shot.start.speed);
    this.ctx.summit = shot.camera.kind === 'title'; this.ctx.arrival = shot.camera.kind === 'arrival';
    this.syncView(true); this.visuals.pose.snap(view, this.ctx);
    for (let i = 0, n = Math.round(shot.time / STEP); i < n && !shot.until?.(sim.s); i++) {
      shot.controls(i * STEP, c); sim.step(c); this.afterStep();
      if (i % 2) { this.syncView(true); this.visuals.pose.update(view, this.ctx, STEP * 2); this.spray(STEP * 2); }
    }
    shot.pin?.(sim.s, world);
    this.syncView(true); this.visuals.pose.snap(view, this.ctx);
    if (shot.camera.kind === 'chase') { rig.toChase(view, true); for (let i = 0; i < 90; i++) rig.update(view, world.sim, world.layout, 1 / 30); }
    else if (shot.camera.kind === 'arrival') { rig.toArrival(); for (let i = 0; i < 40; i++) rig.update(view, world.sim, world.layout, 0.1); }
    else if (shot.camera.kind === 'fixed') { const fov = shot.camera.place(view, world, this.eye, this.look); rig.fix(this.eye, this.look, fov); }
    this.ui.update(this.hudData());
    this.draw(0, true);
  }

  /** Drives the skier into a real obstacle; the ordinary collision code does the rest. */
  crashTest(): void {
    if (this.base !== 'run' || this.sim.finished) { this.restart(); this.startRun(); }
    this.setPaused(false);
    const { sim } = this, t = findCrashTarget(this.world.sim, sim.s.pos.x, sim.s.pos.z);
    if (t) { sim.place(t.x, t.z, t.heading, 14); this.tracks.lift(); this.syncView(true); this.rig.toChase(sim.s, true); this.testT = 1.5; }
    else this.testT = STEP;
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.world.dispose(); this.input.dispose(); this.audio.dispose(); this.ui.dispose(); this.scope.dispose(); this.gl.dispose(); this.gl.domElement.remove();
  }

  // --- frame -----------------------------------------------------------------------------------------------

  private frame = (now: number): void => {
    this.raf = requestAnimationFrame(this.frame);
    const raw = Math.max(0, (now - this.last) / 1000), dt = Math.min(0.25, raw);
    this.last = now;
    this.draw(dt, false);
    this.adaptResolution(raw);
  };

  private draw(dt: number, force: boolean): void {
    const t0 = performance.now();
    if (!force) this.command();
    const live = !this.paused && this.base !== 'showcase';
    if (live && dt > 0) this.advance(dt);
    this.place(live ? dt : 0);
    if (!force) this.perf.push(performance.now() - t0);
    this.render(force);
  }

  /** Reads held keys. A movement key held through a restart drops straight in again. */
  private command(): void {
    const { input, controls: c } = this;
    input.sample(c);
    if (this.paused || this.base === 'showcase') { c.steer = c.tuck = c.brake = 0; c.jump = false; return; }
    if (this.base === 'summit' && (c.steer || c.tuck || c.brake || c.jump)) { c.jump = false; this.startRun(); }
  }

  private stepSubTick(): void {
    const { sim, controls: c } = this;
    if (this.base === 'arrival') pilotArrival(sim.s, this.world.layout.apron, c);
    if (this.testT > 0) { c.steer = c.tuck = c.brake = 0; c.jump = false; }
    this.prev.x = sim.s.pos.x; this.prev.y = sim.s.pos.y; this.prev.z = sim.s.pos.z; this.prev.heading = sim.s.heading;
    const before = sim.s.crashCount, events = sim.step(c);
    c.jump = false;
    for (let i = 0; i < events.length; i++) this.on(events[i]);
    this.tickCrashTest(before);
    this.afterStep();
  }

  private tickCrashTest(before: number): void {
    if (this.testT <= 0) return;
    this.testT -= STEP;
    if (this.sim.s.crashCount > before) this.testT = 0;
    else if (this.testT <= 0) { this.sim.crash(14); this.on({ type: 'crash', value: 14 }); }
  }

  private advance(dt: number): void {
    this.ambient += dt;
    if (this.base === 'summit') { this.syncView(true); this.visuals.pose.update(this.view, this.ctx, dt); this.ctx.time = this.ambient; return; }
    this.acc += dt;
    while (this.acc >= STEP) { this.acc -= STEP; this.stepSubTick(); }
    this.ctx.time = this.ambient;
    this.syncView(false);
    this.visuals.pose.update(this.view, this.ctx, dt);
    this.spray(dt);
    if (this.base === 'arrival') {
      this.arrivalT += dt;
      if (this.sim.s.speed < 3 || this.arrivalT > 5) this.rig.toArrival();
    }
  }

  /** Per-step bookkeeping that must not depend on frame rate. */
  private afterStep(): void {
    const { s } = this.sim;
    this.simTime += STEP;
    this.updateTracks(s);
    if (this.base !== 'run') return;
    this.world.ghost.record(s.elapsed, s.pos.x, s.pos.z, s.heading);
    if (s.grounded && Math.abs(s.lean) >= 35 * DEG && s.speed > 6) this.carveHold += STEP;
    else { if (this.carveHold > 3) this.ui.flash('Long carve'); this.carveHold = 0; }
  }

  private updateTracks(s: SimState): void {
    if (s.grounded && s.crashT <= 0 && s.speed > 0.8) {
      const rx = Math.cos(s.heading) * 0.18, rz = Math.sin(s.heading) * 0.18;
      this.footL.set(s.pos.x - rx, 0, s.pos.z - rz); this.footR.set(s.pos.x + rx, 0, s.pos.z + rz);
      this.tracks.lay({
        left: this.footL, right: this.footR, vx: s.vel.x, vz: s.vel.z,
        depth: 0.35 + 0.65 * Math.min(1, Math.abs(s.lean) / MAX_LEAN), skid: s.brake, hf: this.world.hf,
      });
    } else if (s.crashT > 0 || s.airtime > 0.12) this.tracks.lift();
  }

  private on(e: SimEvent): void {
    const { sim, view } = this, s = sim.s;
    this.audio.event(e);
    if (e.type === 'land') {
      this.visuals.pose.land(e.value); this.rig.impact(e.value);
      this.visuals.powder.burst(this.eye.set(s.pos.x, s.pos.y, s.pos.z), s, Math.round(clamp(40 + e.value * 14, 40, 160)), 1.4 + e.value * 0.34, this.simTime);
      if (sim.lastAir > 0.7 && this.base === 'run') this.ui.flash(`Air ${sim.lastAir.toFixed(1)} s`);
    } else if (e.type === 'crash') {
      this.rig.impact(9); this.carveHold = 0;
      this.visuals.powder.burst(this.eye.set(s.pos.x, s.pos.y + 0.4, s.pos.z), s, 220, 5.2, this.simTime);
    } else if (e.type === 'recover') {
      this.tracks.lift(); this.prev.x = s.pos.x; this.prev.y = s.pos.y; this.prev.z = s.pos.z; this.prev.heading = s.heading;
      this.syncView(true); this.visuals.pose.snap(view, this.ctx); this.rig.toChase(s);
    } else if (e.type === 'finish') {
      this.world.ghost.record(e.value, s.pos.x, s.pos.z, s.heading);
      const best = this.world.ghost.finish(e.value);
      this.base = 'arrival'; this.arrivalT = 0; this.ctx.arrival = true;
      this.ui.arrive(e.value, this.world.ghost.best?.time ?? e.value, best);
    }
  }

  private spray(dt: number): void {
    const { pose, powder } = this.visuals;
    powder.carve({ s: this.view, feet: pose.foot, right: pose.right, fwd: pose.fwd, skid: pose.skid, time: this.simTime, dt });
  }

  /** Copies simulation state into the drawn state, interpolating the last partial step. */
  private syncView(exact: boolean): void {
    const s = this.sim.s, v = this.view, a = exact ? 1 : this.acc / STEP, p = this.prev;
    if (exact) { p.x = s.pos.x; p.y = s.pos.y; p.z = s.pos.z; p.heading = s.heading; }
    v.pos.x = lerp(p.x, s.pos.x, a); v.pos.y = lerp(p.y, s.pos.y, a); v.pos.z = lerp(p.z, s.pos.z, a);
    v.heading = p.heading + angleDiff(s.heading, p.heading) * a;
    v.vel.x = s.vel.x; v.vel.y = s.vel.y; v.vel.z = s.vel.z; v.normal.x = s.normal.x; v.normal.y = s.normal.y; v.normal.z = s.normal.z;
    v.speed = s.speed; v.lean = s.lean; v.tuck = s.tuck; v.brake = s.brake; v.grounded = s.grounded; v.airtime = s.airtime; v.lastImpact = s.lastImpact;
    v.elapsed = s.elapsed; v.crashCount = s.crashCount; v.crashT = s.crashT; v.invulnT = s.invulnT;
  }

  private clearRun(): void { this.acc = 0; this.simTime = 0; this.carveHold = 0; this.tracks.reset(); this.visuals.powder.reset(); }

  /** Positions everything that follows the skier or the camera. */
  private place(dt: number): void {
    const { rig, view, world, audio } = this, cam = rig.cam;
    if (dt > 0) rig.update(view, world.sim, world.layout, dt); else if (rig.mode === 'title') rig.update(view, world.sim, world.layout, 0);
    shared.uTime.value = this.ambient; shared.uSim.value = this.simTime;
    this.tracks.flush(); this.visuals.powder.flush();
    world.terrain.update(cam); world.props.update(cam); world.village.update(this.ambient);
    this.spindrift.update(cam.position, this.ambient, world.hf);
    if (!this.paused) audio.update(view, { active: this.base === 'run' || this.base === 'arrival', pierDistance: Math.hypot(view.pos.x - world.layout.apron.x, view.pos.z - world.layout.apron.z) }, dt);
    this.ui.update(this.hudData());
  }

  private hudData() {
    const s = this.view, g = this.world.ghost;
    return { speedKmh: s.speed * 3.6, altitude: Math.max(0, s.pos.y), progress: clamp(-s.pos.z / FINISH_D, 0, 1), elapsed: s.elapsed, hasBest: g.best !== null, delta: this.base === 'run' ? g.delta(s.elapsed, s.pos.z) : null };
  }

  private render(force = true): void {
    const { gl, scene } = this;
    if (!this.world) return;
    gl.info.reset();
    if (force || this.frameNo++ % 2 === 0) this.sky.renderAurora(gl);
    this.visuals.rig.root.updateMatrixWorld(true);
    this.visuals.shadow.render(gl, scene, this.visuals.pose.chest);
    gl.render(scene, this.rig.cam);
    this.perf.captureRender(gl.info);
  }

  /** Drops resolution a step when frames stay slow; never below one device pixel. */
  private adaptResolution(raw: number): void {
    if (this.base === 'showcase' || raw > 0.5) return;
    this.frameAvg = lerp(this.frameAvg, raw * 1000, 0.05);
    this.slowT = this.frameAvg > 20 ? this.slowT + raw : 0;
    if (this.slowT > 2 && this.dpr > 1) { this.dpr = Math.max(1, this.dpr - 0.25); this.slowT = 0; this.resize(); }
  }
}
