import type { SimEvent } from '../core/Events.ts';
import { clamp } from '../core/math.ts';
import type { SimSnapshot } from '../player/PlayerSim.ts';
import { zoneIndexAt } from '../world/CourseSpec.ts';
import type { WorldData } from '../world/World.ts';
import { Layers } from './layers.ts';
import { makeNoiseBank, makeValley } from './noise.ts';
import { Transients } from './transients.ts';

export interface AudioState {
  initialized: boolean;
  muted: boolean;
  running: boolean;
  /** Live one-shot voices; returns to zero when nothing is happening. */
  voices: number;
  reactiveMetrics: {
    wind: number; edge: number; powder: number; fjord: number; forest: number; pad: number; lastTransient: string | null;
  };
}

const MASTER = 0.85;
/** Seconds from "be quiet" to the context going to sleep; the fade is long done by then. */
const SLEEP = 0.25;
/** Half-beat length of the Flow pulse, 116 bpm. */
const BEAT = 60 / 116 / 2;

/** The mix: beds and hits share a compressor; hits also reach a valley reverb. */
export class Mix {
  readonly layers: Layers;
  readonly hits: Transients;
  readonly duck: BiquadFilterNode;
  readonly master: GainNode;
  readonly beds: GainNode;
  private readonly nodes: AudioNode[];

  constructor(ctx: BaseAudioContext) {
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 3;
    comp.attack.value = 0.008;
    comp.release.value = 0.18;
    const limit = ctx.createDynamicsCompressor();
    limit.threshold.value = -2;
    limit.knee.value = 1;
    limit.ratio.value = 20;
    limit.attack.value = 0.002;
    this.duck = ctx.createBiquadFilter();
    this.duck.type = 'lowpass';
    this.duck.frequency.value = 20000;
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.beds = ctx.createGain();
    const valley = ctx.createConvolver();
    valley.buffer = makeValley(ctx);
    const wet = ctx.createGain();
    wet.gain.value = 0.55;
    this.beds.connect(comp);
    valley.connect(wet).connect(comp);
    comp.connect(this.duck).connect(limit).connect(this.master).connect(ctx.destination);
    const bank = makeNoiseBank(ctx);
    this.layers = new Layers(ctx, bank, this.beds, valley);
    this.hits = new Transients(ctx, bank, comp, valley);
    this.nodes = [comp, limit, this.duck, this.master, this.beds, valley, wet];
  }

  dispose(): void {
    this.layers.dispose();
    for (const n of this.nodes) n.disconnect();
  }
}

/**
 * One AudioContext per session, created on the first gesture. Everything is synthesised.
 * Mute, pause, a lost window or a hidden tab fade to true silence and then put the context to sleep.
 */
export class AudioEngine {
  muted = false;
  private ctx: AudioContext | null = null;
  private mix!: Mix;
  private paused = false;
  private away = document.hidden;
  private awake = false;
  private sleep = 0;
  private creakClock = 0;
  private bellClock = 6;
  private iceClock = 4;
  private pulseClock = 0;
  private pulseStep = 0;
  private passClock = 0;
  private lastZ = 0;
  private muffle = 0;
  private trees: { world: WorldData | null; z: Float32Array; x: Float32Array; r: Float32Array } = { world: null, z: new Float32Array(), x: new Float32Array(), r: new Float32Array() };
  private readonly onAway = (): void => this.setAway(true);
  private readonly onBack = (): void => this.setAway(document.hidden);

  constructor() {
    window.addEventListener('blur', this.onAway);
    window.addEventListener('pagehide', this.onAway);
    window.addEventListener('focus', this.onBack);
    window.addEventListener('pageshow', this.onBack);
    document.addEventListener('visibilitychange', this.onBack);
  }

  /** Safe to call on every gesture. */
  unlock(): void {
    // A gesture proves the window has the player's attention, whatever focus events said.
    this.away = document.hidden;
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      this.mix = new Mix(this.ctx);
    }
    this.settle();
  }

  toggleMute(): void {
    this.muted = !this.muted;
    this.settle();
  }

  /** Pause, and stills that stop the world, are silent. */
  setPaused(paused: boolean): void {
    if (paused === this.paused) return;
    this.paused = paused;
    this.settle();
  }

  private setAway(away: boolean): void {
    this.away = away;
    this.settle();
  }

  /** Brings the context to the state the game asks for. Timers, not frames: a hidden tab gets no frames. */
  private settle(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const want = !this.muted && !this.paused && !this.away;
    if (want) {
      clearTimeout(this.sleep);
      this.sleep = 0;
      if (ctx.state === 'suspended') void ctx.resume();
      if (!this.awake) this.fade(MASTER, 0.05);
    } else if (this.awake || (ctx.state === 'running' && !this.sleep)) {
      this.fade(0, 0.018);
      clearTimeout(this.sleep);
      this.sleep = window.setTimeout(() => {
        this.sleep = 0;
        if (!this.awake && ctx.state === 'running') void ctx.suspend();
      }, SLEEP * 1000);
    }
    this.awake = want;
  }

  private fade(to: number, tau: number): void {
    const t = this.ctx!.currentTime;
    const g = this.mix.master.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.setTargetAtTime(to, t, tau);
    if (to === 0) g.setValueAtTime(0, t + tau * 8);
  }

  update(snap: SimSnapshot, events: readonly SimEvent[], world: WorldData, dt: number, moving: boolean): void {
    const ctx = this.ctx;
    if (!ctx) return;
    this.mix.layers.measure(snap, world, moving);
    const z0 = this.lastZ;
    this.lastZ = snap.z;
    // A sleeping clock would hold every scheduled voice open, so nothing is scheduled until it runs.
    if (!this.awake || ctx.state !== 'running') return;
    this.muffle = Math.max(0, this.muffle - dt);
    this.mix.duck.frequency.setTargetAtTime(this.muffle > 0 ? 600 : 20000, ctx.currentTime, this.muffle > 0 ? 0.03 : 0.09);
    this.mix.layers.update(snap);
    const chord = zoneIndexAt(-snap.z);
    let loud = false;
    for (const e of events) {
      loud ||= e.type === 'landing' || e.type === 'crash' || e.type === 'nearMiss' || e.type === 'thread';
      this.play(e, snap, chord);
    }
    // The world ducks for an instant so a hit lands in clear air.
    if (loud) {
      const g = this.mix.beds.gain;
      const t = ctx.currentTime;
      g.cancelScheduledValues(t);
      g.setTargetAtTime(0.42, t, 0.012);
      g.setTargetAtTime(1, t + 0.12, 0.16);
    }
    this.clocks(snap, world, dt, z0, chord, moving);
  }

  private clocks(snap: SimSnapshot, world: WorldData, dt: number, z0: number, chord: number, moving: boolean): void {
    const { hits, layers } = this.mix;
    this.creakClock -= dt;
    if (snap.preload > 0.05 && snap.preload < 1 && this.creakClock <= 0) {
      this.creakClock = 0.085;
      hits.creak(snap.preload);
    }
    this.bellClock -= dt;
    if (this.bellClock <= 0) {
      this.bellClock = 7 + Math.random() * 5;
      if (layers.levels.fjord > 0.35) hits.bell();
    }
    this.iceClock -= dt;
    if (this.iceClock <= 0) {
      this.iceClock = 3 + Math.random() * 5;
      if (layers.levels.fjord > 0.6) hits.ice();
    }
    this.pulseClock -= dt;
    if (this.pulseClock <= 0) {
      this.pulseClock = Math.max(this.pulseClock + BEAT, BEAT * 0.5);
      this.pulseStep++;
      const level = clamp((snap.multiplier - 1) / 4, 0, 1);
      if (moving && level > 0 && !snap.crashed) hits.pulse(this.pulseStep, chord, level);
    }
    this.passClock -= dt;
    if (moving && this.passClock <= 0 && Math.abs(snap.z - z0) < 8) this.passTrees(snap, world, z0);
  }

  /** The nearest trunk that crossed the skier's shoulder this frame. */
  private passTrees(s: SimSnapshot, world: WorldData, z0: number): void {
    const t = this.trees;
    if (t.world !== world) {
      const sorted = [...world.trees].sort((a, b) => b.z - a.z);
      t.world = world;
      t.z = Float32Array.from(sorted, o => o.z);
      t.x = Float32Array.from(sorted, o => o.x);
      t.r = Float32Array.from(sorted, o => o.r);
    }
    // z falls downhill and the list is sorted the same way.
    let lo = 0;
    let hi = t.z.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (t.z[mid] >= z0) lo = mid + 1;
      else hi = mid;
    }
    let best = 7;
    let side = 0;
    for (let i = lo; i < t.z.length && t.z[i] >= s.z; i++) {
      const gap = Math.abs(t.x[i] - s.x) - t.r[i];
      if (gap < best) {
        best = gap;
        side = Math.sign(t.x[i] - s.x);
      }
    }
    if (!side) return;
    this.passClock = 0.07;
    this.mix.hits.passBy(side * (0.55 + best * 0.06), 1 - Math.max(0, best) / 7, s.speed);
  }

  private play(e: SimEvent, snap: SimSnapshot, chord: number): void {
    const h = this.mix.hits;
    switch (e.type) {
      case 'start': return h.start();
      case 'edgeSet': return h.edgeSet(e.side, e.value);
      case 'rebound': return h.rebound(e.side);
      case 'pop': return h.pop(e.value);
      case 'landing': return h.land(e.value, e.side > 0 && snap.surge > 0.7, e.side > 0, chord, e.side > 0 && e.label !== '');
      case 'nearMiss': return h.whoosh(e.side, false, chord);
      case 'thread': return h.whoosh(e.side, true, chord);
      case 'surge': return h.surge(snap.multiplier);
      case 'line': return h.line();
      case 'split': return h.zone(chord);
      case 'glance': return h.glance(e.label, e.side);
      case 'smash': return h.smash(e.side);
      case 'branch': return h.branch();
      case 'crash':
        this.muffle = 0.3;
        return h.crash();
      case 'recovered': return h.recovered();
      case 'finish': return h.finish();
      default: return;
    }
  }

  state(): AudioState {
    const r = (v: number): number => Math.round(v * 1000) / 1000;
    const l = this.ctx ? this.mix.layers.levels : { wind: 0, edge: 0, powder: 0, fjord: 0, forest: 0, pad: 0 };
    return {
      initialized: this.ctx !== null,
      muted: this.muted,
      running: this.ctx?.state === 'running',
      voices: this.ctx ? this.mix.hits.voices : 0,
      reactiveMetrics: {
        wind: r(l.wind), edge: r(l.edge), powder: r(l.powder), fjord: r(l.fjord), forest: r(l.forest), pad: r(l.pad),
        lastTransient: this.ctx ? this.mix.hits.last : null,
      },
    };
  }

  dispose(): void {
    clearTimeout(this.sleep);
    window.removeEventListener('blur', this.onAway);
    window.removeEventListener('pagehide', this.onAway);
    window.removeEventListener('focus', this.onBack);
    window.removeEventListener('pageshow', this.onBack);
    document.removeEventListener('visibilitychange', this.onBack);
    if (!this.ctx) return;
    this.mix.dispose();
    void this.ctx.close();
    this.ctx = null;
  }
}
