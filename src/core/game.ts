import { AudioEngine } from '../audio/AudioEngine.ts';
import { CameraRig } from '../camera/CameraRig.ts';
import { FALLBACK_PRESET, PRESETS } from '../camera/showcase.ts';
import { SkierSim } from '../physics/SkierSim.ts';
import { Flow, recordRun } from '../player/Flow.ts';
import { SkierPose, type PoseView } from '../player/pose.ts';
import { Skier } from '../player/Skier.ts';
import { SnowFx } from '../player/SnowFx.ts';
import { Tracks } from '../player/Tracks.ts';
import { createGlobals } from '../render/globals.ts';
import { Renderer } from '../render/Renderer.ts';
import { Hud } from '../ui/Hud.ts';
import { SECTIONS, sectionAt } from '../world/profile.ts';
import { World } from '../world/World.ts';
import { COURSE, DEFAULT_SEED, HIT, PHYS } from './config.ts';
import { Input } from './Input.ts';
import { PerfStats } from './PerfStats.ts';
import { damp, lerp, wrapAngle } from './rng.ts';
import type { CollisionTestResult, DebugState, GameMode, SectionId, SimInput } from './types.ts';

const STEP_MS = PHYS.step * 1000;
const IDLE: SimInput = { steer: 0, tuck: false, brake: true, popHeld: false, popPressed: false };

/** Mode machine and frame loop. Simulation is fixed-step; everything else reads its state and events. */
export class Game {
  mode: GameMode = 'opening';
  paused = false;
  seed = DEFAULT_SEED;
  private readonly globals = createGlobals();
  private readonly renderer: Renderer;
  private readonly world: World;
  private readonly input: Input;
  private readonly rig = new CameraRig();
  private readonly audio = new AudioEngine();
  private readonly hud: Hud;
  private readonly skier: Skier;
  private readonly pose = new SkierPose();
  private readonly tracks: Tracks;
  private readonly fx: SnowFx;
  private readonly flow = new Flow();
  private readonly perf = new PerfStats();
  private readonly sim: SkierSim;
  private readonly view: PoseView = { x: 0, y: 0, z: 0, yaw: 0, courseYaw: 0, time: 0, finished: 0 };
  private readonly prev = { x: 0, y: 0, z: 0, yaw: 0 };
  private last = 0;
  private simTime = 0;
  private time = 0;
  private auroraClock = 0;
  private shownFlow = 0.35;
  /** Snow packed into the clothes: thrown on by falls and deep turns, shaken off slowly. */
  private frost = 0.3;
  private freshView = true;
  private resultShown = false;
  private raf = 0;
  private readonly found = new Int32Array(64);

  constructor(host: HTMLElement) {
    this.renderer = new Renderer(host, this.globals);
    this.world = new World(this.renderer.scene, this.renderer.shadowScene, this.globals, this.renderer.pixels);
    this.skier = new Skier(this.globals);
    this.tracks = new Tracks(this.globals);
    this.fx = new SnowFx(this.globals, this.renderer.pixels);
    this.renderer.scene.add(this.skier.mesh, this.tracks.group, this.fx.spray, this.fx.flakes);
    this.renderer.shadowScene.add(this.skier.shadow);
    this.hud = new Hud(host, {
      resume: () => this.togglePause(),
      restart: () => this.restart(),
      newMountain: () => this.newMountain(),
    });
    this.world.prepare(this.renderer.gl);
    this.world.build(this.seed);
    this.sim = new SkierSim(this.world.course);
    this.input = new Input(this.renderer.canvas);
    this.input.onUnlock = () => this.audio.unlock();
    this.input.onAction = a => {
      if (a === 'start') return this.start();
      if (a === 'pause') return this.togglePause();
      if (a === 'mute') this.audio.setMuted(!this.audio.muted);
      else if (a === 'restart') this.restart();
      else if (a === 'newSeed' && (this.paused || this.mode === 'finished')) this.newMountain();
      return true;
    };
    window.addEventListener('resize', () => this.renderer.resize());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && !this.paused && (this.mode === 'riding' || this.mode === 'recovering')) this.togglePause();
      // The title and finish scenes have no pause, but a hidden tab should still fall silent.
      this.audio.setPaused(document.hidden || this.paused);
    });
    this.enterOpening();
  }

  run(): void {
    this.last = this.simTime = performance.now();
    const loop = (now: number): void => {
      this.raf = requestAnimationFrame(loop);
      this.frame(now);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop(): void {
    cancelAnimationFrame(this.raf);
    this.input.dispose();
    this.audio.dispose();
    this.world.dispose();
    this.renderer.gl.dispose();
  }

  // Commands

  private enterOpening(): void {
    this.sim.setWorld(this.world.course);
    this.resetRun();
    this.mode = 'opening';
    this.rig.setMode('opening', true);
    this.hud.setCourse(this.world.course.lanterns, this.seed, this.sim.state.y);
    this.hud.mode('opening');
    this.perf.reset();
  }

  private resetRun(): void {
    this.setPause(false);
    this.input.clear();
    this.flow.reset();
    this.shownFlow = this.flow.value;
    this.frost = 0.3;
    this.tracks.reset();
    this.fx.reset();
    this.pose.reset();
    this.audio.resetRun();
    this.hud.resetRun();
    this.resultShown = false;
    this.view.finished = 0;
    this.freshView = true;
    this.simTime = performance.now();
    this.syncPrev();
    this.renderer.setFull(false);
    this.rig.snap(this.sim.state, this.world.course.field);
  }

  private syncPrev(): void {
    const st = this.sim.state;
    this.prev.x = st.x;
    this.prev.y = st.y;
    this.prev.z = st.z;
    this.prev.yaw = st.yaw;
  }

  setSeed(seed: string): void {
    this.seed = seed || DEFAULT_SEED;
    this.world.build(this.seed);
    this.enterOpening();
  }

  private newMountain(): void {
    const names = ['jiekkevarre', 'store-lenangstind', 'trollvasstind', 'tafeltind', 'rornestind', 'isskardtind', 'sofiatind', 'daltind'];
    const n = Math.floor(performance.now()) + names.indexOf(this.seed.split('.')[0]) + 1;
    this.setSeed(`${names[n % names.length]}.${(n * 7919) % 997}`);
  }

  /** Returns true when this call actually started the run. */
  start(): boolean {
    if (this.paused || this.mode !== 'opening') return false;
    this.mode = 'riding';
    this.rig.setMode('chase', false);
    this.hud.mode('riding');
    this.perf.reset();
    this.simTime = performance.now();
    return true;
  }

  startRun(section?: SectionId): void {
    const from = SECTIONS.find(x => x.id === section);
    const top = !from || section === 'toppen';
    this.sim.reset(top ? COURSE.startS : from.from + 4, top ? 0 : 50 / 3.6);
    this.beginRiding();
  }

  restart(): void {
    this.sim.reset(COURSE.startS, 0);
    this.beginRiding();
  }

  private beginRiding(): void {
    this.resetRun();
    this.mode = 'riding';
    this.rig.setMode('chase', true);
    this.hud.mode('riding');
    this.perf.reset();
  }

  togglePause(): boolean {
    if (this.mode === 'opening' || this.mode === 'showcase' || this.mode === 'finished') return false;
    this.setPause(!this.paused);
    return true;
  }

  private setPause(on: boolean): void {
    this.paused = on;
    this.renderer.dim = on ? 1 : 0;
    this.audio.setPaused(on);
    this.hud.setPaused(on);
    this.input.clear();
    this.simTime = performance.now();
  }

  setShowcaseView(name: string): void {
    const preset = PRESETS[name] ?? PRESETS[FALLBACK_PRESET];
    const { course } = this.world;
    const from = preset.start(course);
    this.sim.reset(from.s, from.speed, from.lateral ?? 0);
    this.resetRun();
    this.mode = 'showcase';
    this.hud.mode('hidden');
    this.renderer.setFull(true);
    this.time = 40;
    this.globals.uTime.value = 40;
    this.globals.uWind.value = 0.4;
    const st = this.sim.state;
    let t = 0;
    let odd = false;
    while (!preset.until(t, st, course) && t < 14) {
      const input: SimInput = { steer: 0, tuck: false, brake: false, popHeld: false, popPressed: false, ...preset.input(t, st, course) };
      this.sim.step(input);
      this.drainEvents(true);
      this.tracks.step(st, course.field);
      t += PHYS.step;
      odd = !odd;
      if (odd) continue;
      this.time += PHYS.step * 2;
      this.follow(1, PHYS.step * 2, true);
    }
    if (preset.lights) this.sim.lanternLit.fill(1);
    this.flow.value = this.shownFlow = preset.flow;
    this.auroraClock = preset.aurora;
    for (let i = 0; i < 90; i++) {
      if (!st.finished && !preset.opening) break;
      this.follow(1, 1 / 60, false);
    }
    const yaw = course.spine.yaw(-st.z);
    const place = (o: readonly [number, number, number]): [number, number, number] => [
      st.x + Math.cos(yaw) * o[0] + Math.sin(yaw) * o[2], st.y + o[1], st.z + Math.sin(yaw) * o[0] - Math.cos(yaw) * o[2],
    ];
    const eye = place(preset.shot.eye);
    const target = place(preset.shot.target);
    this.rig.frame(...eye, ...target, preset.shot.fov, this.renderer.aspect, course.field);
    this.freshView = true;
    this.perf.reset();
  }

  /** Runs a real head-on strike on a private skier, so the live run is never touched. */
  collisionTest(): CollisionTestResult {
    const { course } = this.world;
    const sim = new SkierSim(course);
    sim.reset(130, 60 / 3.6);
    const st = sim.state;
    const ahead = (d: number): { x: number; z: number; radius: number } => ({
      x: st.x + Math.sin(st.velYaw) * d, z: st.z - Math.cos(st.velYaw) * d, radius: 0.2,
    });
    const free: SimInput = { ...IDLE, brake: false };
    sim.virtualTrunk = ahead(0.5);
    let locked = 0;
    let speedAfter = 0;
    let reason: CollisionTestResult['failureReason'] = null;
    for (let t = 0; t < 2.5; t += PHYS.step) {
      sim.step(free);
      if (st.failureCount > 0 && !reason) {
        reason = st.failureReason;
        sim.virtualTrunk = null;
      }
      if (st.tumble > 0) locked += PHYS.step;
      if (sim.events.some(e => e.type === 'recovered')) {
        speedAfter = st.speed * 3.6;
        sim.virtualTrunk = ahead(0.5);
      } else if (st.tumble <= 0 && st.failureCount > 0 && st.immune < HIT.immunity - 0.4) sim.virtualTrunk = null;
      sim.events.length = 0;
    }
    return {
      hitRegistered: st.failureCount > 0,
      failureReason: reason,
      lockedSec: Math.round(locked * 1000) / 1000,
      speedAfterKmh: Math.round(speedAfter * 10) / 10,
      secondFailureDuringImmunity: st.failureCount > 1,
    };
  }

  signature(): ReturnType<World['course']['signature']> {
    return this.world.course.signature();
  }

  // Frame

  private frame(now: number): void {
    const dt = Math.min(Math.max(0, now - this.last) / 1000, PHYS.maxCatchUp);
    this.renderer.adapt(now - this.last);
    this.last = now;
    const t0 = performance.now();
    this.renderer.gl.info.reset();
    const live = !this.paused && this.mode !== 'showcase';

    if (live && this.mode !== 'opening') {
      if (now - this.simTime > PHYS.maxCatchUp * 1000) this.simTime = now - PHYS.maxCatchUp * 1000;
      while (this.simTime + STEP_MS <= now) {
        this.simTime += STEP_MS;
        this.syncPrev();
        this.sim.step(this.input.advance(this.simTime));
        this.drainEvents(false);
        this.tracks.step(this.sim.state, this.world.course.field);
      }
    } else {
      this.simTime = now;
      this.input.advance(now);
    }
    this.updateMode();

    if (live) {
      this.time += dt;
      this.auroraClock += dt * lerp(0.02, 0.05, this.shownFlow) * 2.2;
      const alpha = this.mode === 'opening' ? 1 : Math.min(1, Math.max(0, (now - this.simTime) / STEP_MS));
      this.follow(alpha, dt, this.mode !== 'opening');
      const { field, spine } = this.world.course;
      this.rig.update(this.sim.state, this.view.x, this.view.y, this.view.z, field, spine, this.renderer.aspect, dt);
    }
    this.refreshWorld(dt);
    const st = this.sim.state;
    const active = this.mode === 'riding' || this.mode === 'recovering' || this.mode === 'finished';
    this.audio.update(st, this.flow.value, this.time, active, st.finished, this.nearest());
    if (!this.paused) this.hud.update(st, dt, this.mode === 'riding' || this.mode === 'recovering');
    this.perf.tick(performance.now() - t0);
    this.draw();
    this.perf.snapshot(this.renderer.gl.info);
  }

  /** Closest trunk or stone beside the skier: signed side and distance, for the rush of air as it passes. */
  private nearest(): { side: number; dist: number } {
    const { x, z, velYaw } = this.sim.state;
    const { grid } = this.world.course;
    const n = grid.query(x, z, this.found);
    let dist = 99;
    let side = 0;
    for (let k = 0; k < n; k++) {
      const dx = grid.x[this.found[k]] - x;
      const dz = grid.z[this.found[k]] - z;
      const d = Math.hypot(dx, dz) - grid.radius[this.found[k]];
      if (d >= dist) continue;
      dist = d;
      side = (dx * Math.cos(velYaw) + dz * Math.sin(velYaw)) / Math.max(1, d);
    }
    return { side, dist };
  }

  private updateMode(): void {
    const st = this.sim.state;
    if (this.mode === 'riding' && st.tumble > 0) this.mode = 'recovering';
    else if (this.mode === 'recovering' && st.tumble <= 0) this.mode = 'riding';
    if (st.finished && (this.mode === 'riding' || this.mode === 'recovering')) {
      this.mode = 'finished';
      this.rig.setMode('finish', false);
    }
    if (this.mode === 'finished' && !this.resultShown && st.speed < 2) {
      this.resultShown = true;
      const run = { time: st.elapsed, lanterns: this.flow.lanterns, longestAir: st.longestAir, topSpeed: st.topSpeed };
      this.hud.showResult(run, recordRun(this.seed, run));
      this.hud.mode('finished');
    }
  }

  private drainEvents(silent: boolean): void {
    const { events, state: st } = this.sim;
    if (events.length === 0) return;
    for (const e of events) {
      this.flow.on(e);
      if (e.type === 'takeoff' && e.popped) this.rig.pop();
      if (e.type === 'takeoff') this.fx.splash(st, e.popped ? 0.16 : 0.06);
      else if (e.type === 'land') {
        this.fx.splash(st, Math.min(1, e.impact / 11));
        this.tracks.land(st, this.world.course.field, e.impact);
        this.pose.impact(e.impact);
        this.rig.land(e.impact);
      } else if (e.type === 'brush') this.fx.dump(st.x + e.side * 0.8, st.y, st.z);
      else if (e.type === 'glance') this.fx.burst(st.x, st.y + 0.3, st.z, 0.3, st.vx, st.vy, st.vz, 40);
      else if (e.type === 'tumble') this.fx.burst(st.x, st.y, st.z, 0.9, st.vx, st.vy, st.vz, 170);
      if (!silent) {
        this.audio.on(e);
        this.hud.on(e, this.flow.lanterns);
      }
    }
    events.length = 0;
  }

  /** Moves everything attached to the skier to the interpolated state. */
  private follow(alpha: number, dt: number, moving: boolean): void {
    const st = this.sim.state;
    const v = this.view;
    v.x = lerp(this.prev.x, st.x, alpha);
    v.y = lerp(this.prev.y, st.y, alpha);
    v.z = lerp(this.prev.z, st.z, alpha);
    v.yaw = this.prev.yaw + wrapAngle(st.yaw - this.prev.yaw) * alpha;
    if (this.mode === 'showcase' || !moving) {
      v.x = st.x;
      v.y = st.y;
      v.z = st.z;
      v.yaw = st.yaw;
    }
    const { field, spine } = this.world.course;
    v.courseYaw = spine.yaw(-v.z);
    v.time = this.time;
    const rest = this.mode === 'opening' || (st.finished && st.speed < 1) ? 1 : 0;
    v.finished += (rest * (this.mode === 'opening' ? 0.55 : 1) - v.finished) * damp(3, dt);
    this.pose.update(st, v, field, this.skier.parts, dt);
    this.skier.sync();
    if (moving) {
      const caked = st.tumble > 0 ? 0.74 : 0.28 + 0.34 * Math.abs(st.edge) * Math.min(1, st.speed / 20) + 0.25 * st.brake;
      this.frost += (caked - this.frost) * damp(caked > this.frost ? (st.tumble > 0 ? 6 : 0.7) : 0.12, dt);
      this.flow.update(st, dt);
      this.fx.ride(st, this.pose.skis, dt);
    }
    this.tracks.stance = this.pose.skis[0].distanceTo(this.pose.skis[1]) / 2;
    this.fx.setBody(this.pose.chest.x, this.pose.chest.y - 0.28, this.pose.chest.z);
    this.fx.setDrift(st.vx, st.vy, st.vz);
    this.fx.advance(dt, this.globals.uWind.value);
  }

  private refreshWorld(dt: number): void {
    const st = this.sim.state;
    const g = this.globals;
    this.shownFlow += (this.flow.value - this.shownFlow) * damp(0.9, dt);
    g.uAuroraGain.value = 0.62 + 0.85 * this.shownFlow;
    if (this.mode !== 'showcase') g.uTime.value = this.time;
    g.uWind.value = 0.25 + 0.55 * Math.min(1, Math.max(0, st.y / 813)) * (0.75 + 0.25 * Math.sin(this.time * 0.4));
    g.uHeadPos.value.set(this.pose.lamp.x, this.pose.lamp.y, this.pose.lamp.z, 0.9);
    g.uHeadDir.value.copy(this.pose.lampDir);
    this.skier.setFrost(this.frost);
    this.skier.setPulse(st.immune > 0 && st.tumble <= 0 ? 0.5 + 0.5 * Math.sin(this.time * 9) : 0);
    this.world.update(this.rig.camera, this.sim.lanternLit, this.view.x, this.view.z, this.freshView ? 1 : dt, this.freshView);
  }

  private draw(): void {
    this.tracks.upload();
    this.fx.upload();
    const e = this.rig.camera.matrixWorld.elements;
    const l = Math.hypot(e[8], e[10]) || 1;
    const focus = { x: this.view.x, y: this.view.y, z: this.view.z, fx: -e[8] / l, fz: -e[10] / l };
    this.renderer.render(this.rig.camera, this.world.aurora, this.auroraClock, focus, this.freshView);
    this.freshView = false;
  }

  // Inspection

  getState(): DebugState {
    const st = this.sim.state;
    const n = (v: number, d = 3): number => {
      const k = 10 ** d;
      const r = Math.round(v * k) / k;
      return Number.isFinite(r) ? r : 0;
    };
    const m = this.audio.metrics;
    return {
      mode: this.mode,
      seed: this.seed,
      elapsedSec: n(st.elapsed),
      scoreOrProgress: n(st.progress, 5),
      primaryMetric: n(st.speed * 3.6, 2),
      position: { x: n(st.x), y: n(st.y), z: n(st.z) },
      velocity: { x: n(st.vx), y: n(st.vy), z: n(st.vz) },
      groundedOrActive: st.grounded,
      failureCount: st.failureCount,
      failureReason: st.failureReason,
      inFailureOrRecovery: st.tumble > 0,
      paused: this.paused,
      finished: st.finished,
      audio: {
        initialized: this.audio.initialized,
        muted: this.audio.muted,
        running: this.audio.running,
        reactiveMetrics: {
          windGain: n(m.windGain), windCutoffHz: n(m.windCutoffHz, 0), glideGain: n(m.glideGain), carveGain: n(m.carveGain),
          carveCutoffHz: n(m.carveCutoffHz, 0), fjordGain: n(m.fjordGain), padGain: n(m.padGain),
        },
      },
      render: { ...this.perf.render },
      tickMs: this.perf.summary(),
      section: sectionAt(-st.z),
      airTimeSec: n(st.grounded ? 0 : st.airTime),
      longestAirSec: n(st.longestAir),
      edge: n(st.edge),
      flow: n(this.flow.value),
      lanternsLit: this.flow.lanterns,
      snowType: st.snowType,
      lastContact: st.lastContact,
    };
  }
}
