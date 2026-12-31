import { clamp, lerp, smoothstep } from '../core/rng.ts';
import type { ReactiveMetrics, SimEvent } from '../core/types.ts';
import type { SkierState } from '../physics/SkierSim.ts';
import { Layers } from './layers.ts';
import { OneShots } from './oneshots.ts';

const MASTER = 0.85;

/** Procedural sound. Targets are computed every frame even before a gesture unlocks the context. */
export class AudioEngine {
  readonly metrics: ReactiveMetrics = {
    windGain: 0, windCutoffHz: 250, glideGain: 0, carveGain: 0, carveCutoffHz: 900, fjordGain: 0, padGain: 0,
  };
  muted = false;
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private tone: BiquadFilterNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private layers: Layers | null = null;
  private shots: OneShots | null = null;
  private paused = false;
  private brakeGain = 0;
  private bells = 0;
  private gust = 0;

  get initialized(): boolean {
    return this.ctx !== null;
  }

  get running(): boolean {
    return this.ctx?.state === 'running' && !this.paused;
  }

  /** Call from a real user gesture. */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended' && !this.paused) void this.ctx.resume().catch(() => {});
      return;
    }
    if (typeof AudioContext === 'undefined') return;
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.tone = ctx.createBiquadFilter();
    this.tone.type = 'lowpass';
    this.tone.frequency.value = 18000;
    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -10;
    this.limiter.ratio.value = 12;
    this.limiter.attack.value = 0.003;
    this.limiter.release.value = 0.18;
    this.master.connect(this.tone).connect(this.limiter).connect(ctx.destination);
    const noise = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate);
    const d = noise.getChannelData(0);
    let seed = 22695477;
    for (let i = 0; i < d.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
      d[i] = seed / 2147483648;
    }
    this.layers = new Layers(ctx, this.master, noise);
    this.shots = new OneShots(ctx, this.master, noise);
    void ctx.resume().catch(() => {});
    this.applyMaster(0.4);
  }

  private applyMaster(ramp = 0.06): void {
    if (!this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    const g = this.master.gain;
    g.cancelScheduledValues(now);
    g.setTargetAtTime(this.muted || this.paused ? 0 : MASTER, now, ramp / 3);
  }

  setMuted(m: boolean): void {
    this.muted = m;
    this.applyMaster();
  }

  setPaused(p: boolean): void {
    if (this.paused === p) return;
    this.paused = p;
    this.applyMaster();
    const ctx = this.ctx;
    if (!ctx) return;
    if (p) {
      window.setTimeout(() => {
        if (this.paused && ctx.state === 'running') void ctx.suspend().catch(() => {});
      }, 120);
    } else void ctx.resume().catch(() => {});
  }

  resetRun(): void {
    this.bells = 0;
  }

  update(st: SkierState, flow: number, time: number, active: boolean, finished: boolean): void {
    const m = this.metrics;
    const v = st.speed;
    const v01 = clamp(v / 30, 0, 1);
    const high = smoothstep(200, 800, st.y);
    const s = -st.z;
    const grounded = st.grounded && st.tumble <= 0;
    this.gust = 0.5 + 0.5 * Math.sin(time * 0.31) * Math.sin(time * 0.173 + 1.7);
    const calm = finished ? 0.35 : 1;
    m.windGain = clamp((0.045 + 0.07 * high * (0.5 + this.gust) + 0.42 * v01 * v01) * (st.grounded ? 1 : 1.58) * calm, 0, 0.8);
    m.windCutoffHz = lerp(250, 1900, clamp(v01 * 0.9 + this.gust * 0.08 + (st.grounded ? 0 : 0.06), 0, 1));
    const texture = st.snowType === 'ice' ? 1.3 : st.snowType === 'windpack' ? 1.1 : 0.85;
    m.glideGain = grounded && active ? clamp(0.26 * smoothstep(0.5, 16, v) * texture, 0, 0.5) : 0;
    const edge = Math.abs(st.edge);
    m.carveGain = grounded && active ? clamp(0.62 * smoothstep(0.12, 1, edge) * smoothstep(3, 22, v), 0, 0.7) : 0;
    m.carveCutoffHz = lerp(900, 3800, clamp(v01 * 0.75 + edge * 0.25, 0, 1));
    m.fjordGain = 0.22 * smoothstep(1400, 1860, s);
    m.padGain = 0.025 + 0.15 * smoothstep(0.25, 0.95, flow) + (finished ? 0.05 : 0);
    this.brakeGain = grounded && active ? 0.55 * st.brake * smoothstep(1, 12, v) : 0;
    this.layers?.update(m, {
      brake: this.brakeGain,
      pan: clamp(-st.edge * 0.5, -0.6, 0.6),
      whistle: 0.05 * high * this.gust * (0.4 + v01),
      q: lerp(1.5, 5, edge),
      glideHz: lerp(500, 2400, v01) * (st.snowType === 'powder' ? 0.8 : 1.15),
      flow,
      finished,
    });
  }

  on(e: SimEvent): void {
    const o = this.shots;
    if (!o || !this.running) return;
    if (e.type === 'takeoff' && e.popped) o.pop(e.clean);
    else if (e.type === 'land') o.land(e.impact);
    else if (e.type === 'brush') o.brush(e.side);
    else if (e.type === 'glance') o.glance(e.strength);
    else if (e.type === 'tumble') {
      o.tumble();
      const now = this.ctx!.currentTime;
      this.tone!.frequency.cancelScheduledValues(now);
      this.tone!.frequency.setTargetAtTime(700, now, 0.03);
      this.tone!.frequency.setTargetAtTime(18000, now + 0.5, 0.15);
    } else if (e.type === 'lantern') o.bell(this.bells++);
    else if (e.type === 'finish') o.finish();
  }

  dispose(): void {
    this.layers?.dispose();
    this.master?.disconnect();
    this.tone?.disconnect();
    this.limiter?.disconnect();
    if (this.ctx) void this.ctx.close().catch(() => {});
    this.ctx = null;
    this.layers = null;
    this.shots = null;
  }
}
