import type { SimEvent } from '../core/Events.ts';
import type { SimSnapshot } from '../player/PlayerSim.ts';
import type { WorldData } from '../world/World.ts';
import { Layers } from './layers.ts';
import { makeNoiseBank } from './noise.ts';
import { Transients } from './transients.ts';

export interface AudioState {
  initialized: boolean;
  muted: boolean;
  running: boolean;
  reactiveMetrics: {
    wind: number; edge: number; powder: number; fjord: number; forest: number; pad: number; lastTransient: string | null;
  };
}

const MASTER = 0.85;

/** One AudioContext per session, created on the first gesture. Everything is synthesised. */
export class AudioEngine {
  muted = false;
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private duck!: BiquadFilterNode;
  private duckGain!: GainNode;
  private layers!: Layers;
  private hits!: Transients;
  private creakClock = 0;
  private bellClock = 6;
  private muffle = 0;

  /** Safe to call on every gesture. */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    this.ctx = ctx;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 3;
    const limit = ctx.createDynamicsCompressor();
    limit.threshold.value = -2;
    limit.ratio.value = 20;
    limit.attack.value = 0.002;
    this.duck = ctx.createBiquadFilter();
    this.duck.type = 'lowpass';
    this.duck.frequency.value = 20000;
    this.duckGain = ctx.createGain();
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : MASTER;
    comp.connect(this.duck).connect(this.duckGain).connect(limit).connect(this.master).connect(ctx.destination);
    const bank = makeNoiseBank(ctx);
    this.layers = new Layers(ctx, bank, comp);
    this.hits = new Transients(ctx, bank, comp);
    if (ctx.state === 'suspended') void ctx.resume();
  }

  toggleMute(): void {
    this.muted = !this.muted;
    if (this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : MASTER, this.ctx.currentTime, 0.013);
  }

  update(snap: SimSnapshot, events: readonly SimEvent[], world: WorldData, dt: number, paused: boolean, moving: boolean): void {
    const ctx = this.ctx;
    if (!ctx) return;
    this.muffle = Math.max(0, this.muffle - dt);
    const low = paused ? 500 : this.muffle > 0 ? 700 : 20000;
    this.duck.frequency.setTargetAtTime(low, ctx.currentTime, 0.04);
    this.duckGain.gain.setTargetAtTime(paused ? 0.15 : 1, ctx.currentTime, 0.06);
    if (paused) return;
    this.layers.update(snap, world, moving);
    for (const e of events) this.play(e, snap);
    this.creakClock -= dt;
    if (snap.preload > 0.05 && snap.preload < 1 && this.creakClock <= 0) {
      this.creakClock = 0.09;
      this.hits.creak(snap.preload);
    }
    this.bellClock -= dt;
    if (this.bellClock <= 0) {
      this.bellClock = 7 + Math.abs(Math.sin(ctx.currentTime)) * 5;
      if (this.layers.levels.fjord > 0.35) this.hits.bell();
    }
  }

  private play(e: SimEvent, snap: SimSnapshot): void {
    const h = this.hits;
    switch (e.type) {
      case 'edgeSet': return h.edgeSet(e.side, e.value);
      case 'rebound': return h.rebound(e.side);
      case 'pop': return h.pop(e.value);
      case 'landing': return h.land(e.value, e.side > 0 && snap.surge > 0.7, e.side > 0);
      case 'nearMiss': return h.whoosh(e.side, false);
      case 'thread': return h.whoosh(e.side, true);
      case 'surge': return h.surge(snap.multiplier);
      case 'line': return h.line();
      case 'glance': return h.glance(e.label, e.side);
      case 'branch': return h.branch();
      case 'crash':
        this.muffle = 0.3;
        return h.crash();
      case 'finish': return h.finish();
      default: return;
    }
  }

  state(): AudioState {
    const r = (v: number): number => Math.round(v * 1000) / 1000;
    const l = this.ctx ? this.layers.levels : { wind: 0, edge: 0, powder: 0, fjord: 0, forest: 0, pad: 0 };
    return {
      initialized: this.ctx !== null,
      muted: this.muted,
      running: this.ctx?.state === 'running',
      reactiveMetrics: {
        wind: r(l.wind), edge: r(l.edge), powder: r(l.powder), fjord: r(l.fjord), forest: r(l.forest), pad: r(l.pad),
        lastTransient: this.ctx ? this.hits.last : null,
      },
    };
  }

  dispose(): void {
    if (!this.ctx) return;
    this.layers.dispose();
    void this.ctx.close();
    this.ctx = null;
  }
}
