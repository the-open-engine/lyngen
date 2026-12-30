import { clamp, smooth } from '../core/math';
import { MAX_LEAN } from '../physics/skierSim';
import type { SimEvent, SimState } from '../physics/types';
import { filter, gain, noiseBuffer, OneShots } from './voices';

interface Graph {
  ctx: AudioContext; master: GainNode; shots: OneShots;
  carveBP: BiquadFilterNode; carve: GainNode; glide: GainNode;
  edge: StereoPannerNode; scrape: GainNode; scrapeBP: BiquadFilterNode;
  windLo: BiquadFilterNode; windHi: BiquadFilterNode; windHiG: GainNode; wind: GainNode; whistle: GainNode; whistleBP: BiquadFilterNode; coast: GainNode;
}

export interface AudioScene { active: boolean; pierDistance: number }

/** All sound. Three looping noise sources live for the whole page; everything else is parameter motion. */
export class AudioEngine {
  muted = false;
  private g: Graph | null = null;
  private paused = false; private hidden = false; private blurred = false;
  private token = 0; private suspendTimer = 0; private creakAt = 0; private lapAt = 1; private airHush = 0;
  private want = { carve: 0, wind: 0 };

  get initialized(): boolean { return this.g !== null; }

  /** Creates the graph. Call only from a user gesture. */
  unlock(): void {
    if (this.g) { if (this.level() > 0 && this.g.ctx.state === 'suspended') this.applyOutput(); return; }
    const Ctor = window.AudioContext as typeof AudioContext | undefined;
    if (!Ctor) return;
    let ctx: AudioContext;
    try { ctx = new Ctor({ latencyHint: 'interactive' }); } catch { return; }
    const noise = noiseBuffer(ctx), sfx = gain(ctx, 1), comp = ctx.createDynamicsCompressor(), master = gain(ctx, 0);
    comp.threshold.value = -14; comp.ratio.value = 3;
    sfx.connect(comp).connect(master).connect(ctx.destination);
    const loop = (offset: number) => { const s = ctx.createBufferSource(); s.buffer = noise; s.loop = true; s.start(0, offset); return s; };
    const snow = loop(0), air = loop(1.3), sea = loop(2.6);
    const carveBP = filter(ctx, 'bandpass', 900), carve = gain(ctx, 0), glide = gain(ctx, 0), edge = ctx.createStereoPanner(), scrape = gain(ctx, 0), scrapeBP = filter(ctx, 'bandpass', 420, 0.9);
    edge.connect(sfx);
    snow.connect(filter(ctx, 'highpass', 180)).connect(carveBP).connect(carve).connect(edge);
    snow.connect(scrapeBP).connect(scrape).connect(edge);                                  // broad, low roar of skis pushed sideways
    snow.connect(filter(ctx, 'lowpass', 420)).connect(glide).connect(sfx);
    const windLo = filter(ctx, 'bandpass', 180, 0.6), windHi = filter(ctx, 'bandpass', 700, 0.5), windHiG = gain(ctx, 0.5), wind = gain(ctx, 0);
    air.connect(windLo).connect(wind); air.connect(windHi).connect(windHiG).connect(wind); wind.connect(sfx);
    const whistleBP = filter(ctx, 'bandpass', 1200, 11), whistle = gain(ctx, 0);
    air.connect(whistleBP).connect(whistle).connect(sfx);                                  // helmet vents at full tuck
    const coast = gain(ctx, 0), swell = gain(ctx, 0.7), lfo = ctx.createOscillator(), depth = gain(ctx, 0.3);
    lfo.frequency.value = 0.11; lfo.connect(depth).connect(swell.gain); lfo.start();
    sea.connect(filter(ctx, 'lowpass', 320)).connect(swell).connect(coast).connect(sfx);
    this.g = { ctx, master, shots: new OneShots(ctx, noise, sfx), carveBP, carve, glide, edge, scrape, scrapeBP, windLo, windHi, windHiG, wind, whistle, whistleBP, coast };
    this.applyOutput();
  }

  private level(): number { return this.muted || this.paused || this.hidden ? 0 : this.blurred ? 0.25 : 1; }

  /** The only place that touches the master level or the context's running state. */
  private applyOutput(): void {
    const { g } = this;
    if (!g) return;
    const token = ++this.token, level = this.level(), sleep = this.paused || this.hidden, { ctx } = g;
    const ramp = () => {
      const t = ctx.currentTime;
      g.master.gain.cancelScheduledValues(t);
      g.master.gain.setTargetAtTime(level * 0.9, t, sleep ? 0.018 : 0.013);
    };
    window.clearTimeout(this.suspendTimer);
    if (!sleep) { ctx.resume().then(() => { if (token === this.token) ramp(); }, () => {}); return; }
    ramp();
    this.suspendTimer = window.setTimeout(() => { if (token === this.token) ctx.suspend().catch(() => {}); }, 110);
  }

  setMuted(m: boolean): void { this.muted = m; this.applyOutput(); }
  setPaused(p: boolean): void { if (p !== this.paused) { this.paused = p; this.applyOutput(); } }
  setHidden(h: boolean): void { if (h !== this.hidden) { this.hidden = h; this.applyOutput(); } }
  setBlurred(b: boolean): void { if (b !== this.blurred) { this.blurred = b; this.applyOutput(); } }

  event(e: SimEvent): void {
    const s = this.g?.shots;
    if (!s || this.paused || this.hidden) return;
    if (e.type === 'land' && e.value > 0.8) s.land(e.value);
    else if (e.type === 'crash') s.crash(e.value);
    else if (e.type === 'jump') s.jump();
    else if (e.type === 'finish') s.arrive();
  }

  /** Restart: tails of the previous run stop, the loops keep breathing. */
  reset(): void { this.g?.shots.stopAll(); this.airHush = 0; this.lapAt = 1; }

  update(s: SimState, scene: AudioScene, dt: number): void {
    const { g } = this;
    if (!g) return;
    const v = clamp(s.speed / 33, 0, 1), e = clamp(Math.abs(s.lean) / MAX_LEAN, 0, 1), b = s.brake, alt = clamp(s.pos.y / 950, 0, 1);
    const contact = scene.active && s.grounded && s.crashT <= 0 ? 1 : 0;
    this.airHush = s.grounded ? 0 : this.airHush + dt;
    const hush = s.grounded ? 1 : this.airHush < 0.3 ? 0.5 : Math.min(1.3, 0.5 + (this.airHush - 0.3) * 0.9);
    this.want.carve = contact * (0.05 * v + 0.34 * e * v + 0.12 * b * v);
    this.want.wind = (0.035 + 0.05 * alt + 0.3 * v * v) * (s.grounded ? 1 : 1.15);
    const t = g.ctx.currentTime, gust = 1 + (0.10 + 0.16 * alt) * (Math.sin(t * 0.53) * 0.6 + Math.sin(t * 1.27 + 1.9) * 0.4), to = (p: AudioParam, x: number, tau: number) => p.setTargetAtTime(x, t, tau);
    to(g.carveBP.frequency, 900 + 2600 * v + 1500 * e, 0.045); to(g.carveBP.Q, 0.7 + 2.6 * e, 0.045);
    to(g.carve.gain, this.want.carve * 1.6, contact ? 0.045 : 0.008);
    to(g.edge.pan, clamp(s.lean / MAX_LEAN, -1, 1) * 0.38, 0.07);                          // the loaded edge is heard on its own side
    to(g.scrape.gain, contact * b * Math.sqrt(v) * 0.85, contact ? 0.05 : 0.008); to(g.scrapeBP.frequency, 300 + 620 * v, 0.06);
    to(g.whistle.gain, (scene.active ? 1 : 0) * smooth(0.62, 1, v) * (0.35 + 0.65 * s.tuck) * 0.16, 0.25); to(g.whistleBP.frequency, (1050 + 620 * v) * gust, 0.3);
    to(g.glide.gain, contact * 0.1 * Math.sqrt(v) * 1.8, contact ? 0.08 : 0.008);
    to(g.windLo.frequency, (180 + 340 * v) * gust, 0.18); to(g.windHi.frequency, (700 + 1500 * v) * gust, 0.18);
    to(g.windHiG.gain, 0.5 * hush, 0.06); to(g.wind.gain, this.want.wind * 1.5 * gust, 0.18);
    to(g.coast.gain, 0.16 * smooth(420, 60, scene.pierDistance) * 1.6, 0.6);
    if (scene.pierDistance < 190 && g.ctx.state === 'running' && !this.paused && (this.lapAt -= dt) <= 0) {
      g.shots.lap(smooth(190, 40, scene.pierDistance), Math.sin(t * 3.1) * 0.6); this.lapAt = 0.9 + ((t * 5.7) % 1.7);
    }
    if (scene.pierDistance < 120 && g.ctx.state === 'running' && !this.paused) {
      if (this.creakAt <= 0) this.creakAt = 3;
      this.creakAt -= dt;
      if (this.creakAt <= 0) { g.shots.creak(); this.creakAt = 6 + ((t * 7.3) % 5); }
    }
  }

  debug(): { initialized: boolean; muted: boolean; running: boolean; carveGain: number; windGain: number } {
    const r = (x: number) => Math.round(x * 10000) / 10000;
    return { initialized: this.initialized, muted: this.muted, running: this.g?.ctx.state === 'running', carveGain: this.g ? r(this.want.carve) : 0, windGain: this.g ? r(this.want.wind) : 0 };
  }

  dispose(): void { window.clearTimeout(this.suspendTimer); this.g?.shots.stopAll(); void this.g?.ctx.close().catch(() => {}); this.g = null; }
}
