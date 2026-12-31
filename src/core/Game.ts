import { WebGLRenderer } from 'three';
import { AudioEngine } from '../audio/AudioEngine.ts';
import { blendCamera, ChaseCamera, finishCamera, makeCamera, titleCamera } from '../camera/ChaseCamera.ts';
import { isPreset, type ShowcasePreset } from '../camera/ShowcaseCamera.ts';
import { makeSnapshot, PlayerSim, type SimSnapshot } from '../player/PlayerSim.ts';
import { GreyboxView } from '../render/greybox/GreyboxView.ts';
import type { ViewAdapter } from '../render/ViewAdapter.ts';
import { Hud, el } from '../ui/Hud.ts';
import { formatDelta, formatTime, loadBest, saveBest, Screens, type Best } from '../ui/Screens.ts';
import { CSS } from '../ui/styles.ts';
import type { ZoneId } from '../world/CourseSpec.ts';
import { getWorld, type WorldData } from '../world/World.ts';
import { Clock, STEP } from './Clock.ts';
import { Disposer } from './Disposer.ts';
import type { SimEvent } from './Events.ts';
import { Input, type Command } from './Input.ts';
import { PRACTICE_SPEED } from './keys.ts';
import { lerp, lerpAngle, smoothstep } from './math.ts';
import { detectQuality, type QualitySettings } from './Quality.ts';

export type Mode = 'title' | 'running' | 'paused' | 'finished' | 'showcase';
export const DEFAULT_SEED = 'lyngen-blue-hour';
const INTRO = 1.15;

/** Mode machine and frame loop. Owns every subsystem. */
export class Game {
  readonly audio = new AudioEngine();
  readonly clock = new Clock();
  readonly view: ViewAdapter;
  readonly quality: QualitySettings;
  sim!: PlayerSim;
  world!: WorldData;
  mode: Mode = 'title';

  private readonly disposer = new Disposer();
  private readonly input: Input;
  private readonly hud: Hud;
  private readonly screens: Screens;
  private readonly chase: ChaseCamera;
  private readonly snap: SimSnapshot = makeSnapshot();
  private readonly events: SimEvent[] = [];
  private readonly introCam = makeCamera();
  private readonly outCam = makeCamera();
  private readonly finishFrom = makeCamera();
  private readonly container: HTMLElement;
  private intro = INTRO;
  private modeTime = 0;
  private lastFrame = performance.now();
  private raf = 0;
  /** Stills draw a few frames, then hold until something changes. */
  private stillFrames = 0;
  private best: Best | null = null;
  /** Set by practiseZone: partial runs never earn medals or overwrite a best. */
  private practice = false;

  constructor(container: HTMLElement) {
    this.container = container;
    const style = el('style', '', document.head);
    style.textContent = CSS;
    this.quality = detectQuality();
    const renderer = new WebGLRenderer({ antialias: this.quality.antialias, powerPreference: 'high-performance' });
    container.append(renderer.domElement);
    this.view = new GreyboxView(renderer, this.quality);
    const ui = el('div', 'ui', container);
    this.hud = new Hud(ui);
    this.screens = new Screens(ui);
    this.chase = new ChaseCamera(matchMedia('(prefers-reduced-motion: reduce)').matches);
    this.input = new Input(container, this.disposer, c => this.command(c), z => this.practiseZone(z), () => this.audio.unlock());
    this.disposer.listen(window, 'resize', () => this.resize());
    const onHide = (): void => {
      if (document.hidden && this.mode === 'running') this.setPaused(true);
    };
    this.disposer.defer(() => {
      for (const node of [style, renderer.domElement, ui]) node.remove();
    });
    document.addEventListener('visibilitychange', onHide);
    this.disposer.defer(() => document.removeEventListener('visibilitychange', onHide));
    this.resize();
    this.setSeed(DEFAULT_SEED);
    this.raf = requestAnimationFrame(this.frame);
  }

  // ── Commands ─────────────────────────────────────────────────────────────

  private command(c: Command): void {
    if (c === 'mute') this.audio.toggleMute();
    else if (c === 'start') this.startRun();
    else if (c === 'restart') this.restart();
    else if (this.mode === 'running') this.setPaused(true);
    else if (this.mode === 'paused') this.setPaused(false);
  }

  /** Ignored while a run is in progress, so a stray Enter or click never costs anything. */
  startRun(): void {
    if (this.mode === 'finished') return this.restart();
    if (this.mode !== 'title') return;
    this.beginRun();
    this.intro = 0;
  }

  restart(): void {
    this.beginRun();
    this.intro = INTRO;
  }

  private beginRun(): void {
    this.input.edges.length = 0;
    this.sim.releaseAll();
    this.sim.reset();
    for (const a of this.input.held) this.sim.key(a, true);
    this.clock.reset();
    this.best = loadBest(this.world.seed);
    this.practice = false;
    this.copySnap(1);
    this.chase.snapTo(this.snap, this.world);
    this.hud.clear();
    this.setMode('running');
  }

  setPaused(paused: boolean): void {
    if (paused && this.mode === 'running') {
      // Edges that arrived before the pause key still count: a released pop fires on resume.
      this.applyEdges(Infinity);
      this.sim.releaseAll();
      this.setMode('paused');
    } else if (!paused && this.mode === 'paused') {
      this.input.edges.length = 0;
      for (const a of this.input.held) this.sim.key(a, true);
      this.clock.reset();
      this.setMode('running');
    }
  }

  /** Synchronous rebuild. The previous world's GPU resources are released first. */
  setSeed(seed: string): void {
    this.world = getWorld(seed);
    this.sim = new PlayerSim(this.world);
    for (const a of this.input.held) this.sim.key(a, true);
    this.view.build(this.world, this.quality);
    this.best = loadBest(seed);
    this.clock.reset();
    this.copySnap(1);
    this.chase.snapTo(this.snap, this.world);
    this.events.length = 0;
    this.setMode('title');
  }

  setShowcaseView(name: string): boolean {
    if (!isPreset(name)) return false;
    this.showcase(name);
    return true;
  }

  private showcase(preset: ShowcasePreset): void {
    this.view.showcase(preset, this.world);
    this.setMode('showcase');
  }

  /** Practice entry: a fresh run that starts at a zone. Never earns medals or bests. */
  practiseZone(zone: ZoneId, speed = PRACTICE_SPEED): void {
    const a = this.world.anchors[zone];
    if (!a) return;
    this.restart();
    this.practice = true;
    this.sim.place(a.x, a.s, speed);
    this.copySnap(1);
    this.chase.snapTo(this.snap, this.world);
    this.intro = INTRO;
  }

  private setMode(mode: Mode): void {
    this.mode = mode;
    this.modeTime = 0;
    this.stillFrames = 0;
    this.hud.root.hidden = mode === 'title' || mode === 'showcase' || mode === 'finished';
    this.screens.show(mode === 'title' || mode === 'paused' || mode === 'finished' ? mode : null);
  }

  // ── Frame ────────────────────────────────────────────────────────────────

  private readonly frame = (now: number): void => {
    this.raf = requestAnimationFrame(this.frame);
    const start = performance.now();
    // Event timestamps and rAF share a clock, so edges map onto exact substeps.
    const dt = Math.max(0, (now - this.lastFrame) / 1000);
    this.modeTime += Math.min(dt, 0.25);
    const live = this.mode === 'running' || (this.mode === 'finished' && !this.sim.settled);
    if (live) this.simulate(now, dt);
    else {
      // While stopped, key edges still update held state but never act.
      this.input.edges.length = 0;
      this.clock.reset();
    }
    this.lastFrame = now;
    this.present(Math.min(dt, 0.25), live);
    this.events.length = 0;
    const draw = this.shouldDraw(live);
    this.clock.recordTick(performance.now() - start);
    if (draw) this.view.render();
  };

  /** Feeds queued key edges up to a timestamp into the simulation, oldest first. */
  private applyEdges(until: number): void {
    const edges = this.input.edges;
    let used = 0;
    while (used < edges.length && edges[used].time <= until) {
      this.sim.key(edges[used].action, edges[used].down);
      used++;
    }
    if (used > 0) edges.splice(0, used);
  }

  private simulate(now: number, dt: number): void {
    const steps = this.clock.advance(dt);
    const span = now - this.lastFrame;
    for (let i = 0; i < steps; i++) {
      // On slow hosts the clamp compresses the frame; edges keep their relative timing.
      this.applyEdges(this.lastFrame + (span * (i + 1)) / steps);
      this.sim.step(STEP);
    }
    if (this.sim.events.length > 0) {
      this.events.push(...this.sim.events);
      this.sim.events.length = 0;
    }
    if (this.mode === 'running' && this.sim.finished) this.finish();
  }

  private finish(): void {
    Object.assign(this.finishFrom, this.outCam);
    this.screens.fillResults(this.sim, this.best, this.practice);
    if (this.practice) return this.setMode('finished');
    if (!this.best || this.sim.time < this.best.time) saveBest(this.world.seed, { time: this.sim.time, splits: [...this.sim.splits] });
    this.setMode('finished');
  }

  private present(dt: number, live: boolean): void {
    if (this.mode === 'showcase') return;
    this.copySnap(live ? this.clock.alpha : 1);
    const { snap, events } = this;
    let cam = this.outCam;
    if (this.mode === 'title') cam = titleCamera(this.world, this.modeTime, cam);
    else if (this.mode === 'finished') {
      this.chase.update(snap, events, this.world, dt);
      cam = finishCamera(snap, this.world, this.modeTime, this.finishFrom, cam);
    } else if (this.mode === 'running') {
      const c = this.chase.update(snap, events, this.world, dt);
      this.intro = Math.min(INTRO, this.intro + dt);
      const t = smoothstep(0, INTRO, this.intro);
      cam = blendCamera(t < 1 ? titleCamera(this.world, 0, this.introCam) : c, c, t, cam);
    }
    this.view.update(snap, events, cam, this.mode === 'paused' ? 0 : dt);
    this.audio.update(snap, events, this.world, dt, this.mode === 'paused', snap.speed > 0.8 && this.mode !== 'title');
    if (this.mode === 'running') {
      this.hud.update(snap, dt);
      this.hud.react(events, e => this.splitText(e));
    }
  }

  private splitText(e: SimEvent): string {
    const i = this.sim.splits.length - 1;
    const best = this.best?.splits[i];
    return best === undefined ? `${e.label}  ${formatTime(e.value)}` : `${e.label}  ${formatDelta(e.value - best)}`;
  }

  /** Showcase always holds. Slow hosts also hold title, pause and settled results. */
  private shouldDraw(live: boolean): boolean {
    if (live) return true;
    const hold = this.mode === 'showcase' || this.mode === 'paused' || this.quality.tier === 'software';
    if (!hold) return true;
    const limit = this.mode === 'finished' ? 40 : 3;
    return this.stillFrames++ < limit;
  }

  private copySnap(alpha: number): void {
    const a = this.sim.prev;
    const b = this.sim.cur;
    const o = Object.assign(this.snap, b);
    if (alpha >= 1) return;
    o.x = lerp(a.x, b.x, alpha);
    o.y = lerp(a.y, b.y, alpha);
    o.z = lerp(a.z, b.z, alpha);
    o.heading = lerpAngle(a.heading, b.heading, alpha);
    o.yawOffset = lerpAngle(a.yawOffset, b.yawOffset, alpha);
    o.flipAngle = b.flipAngle > a.flipAngle ? lerp(a.flipAngle, b.flipAngle, alpha) : b.flipAngle;
    o.edge = lerp(a.edge, b.edge, alpha);
  }

  private resize(): void {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.view.resize(w, h, this.quality.pixelRatio);
    this.stillFrames = 0;
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.disposer.dispose();
    this.audio.dispose();
    this.view.dispose();
  }
}
