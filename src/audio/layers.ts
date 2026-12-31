import { clamp, smoothstep } from '../core/math.ts';
import type { SimSnapshot } from '../player/PlayerSim.ts';
import type { WorldData } from '../world/World.ts';
import type { NoiseBank } from './noise.ts';

export interface LayerLevels { wind: number; edge: number; powder: number; fjord: number; forest: number; pad: number }

interface NoiseLayer { gain: GainNode; filters: BiquadFilterNode[]; pan: StereoPannerNode }

/** Continuous beds driven every frame by the skier. */
export class Layers {
  readonly levels: LayerLevels = { wind: 0, edge: 0, powder: 0, fjord: 0, forest: 0, pad: 0 };
  private readonly ctx: AudioContext;
  private readonly windLow: NoiseLayer;
  private readonly windHigh: NoiseLayer;
  private readonly edge: NoiseLayer;
  private readonly powder: NoiseLayer;
  private readonly forest: NoiseLayer;
  private readonly fjord: NoiseLayer;
  private readonly pad: GainNode;
  private readonly padTop: GainNode;
  private readonly sources: AudioScheduledSourceNode[] = [];

  constructor(ctx: AudioContext, bank: NoiseBank, out: AudioNode) {
    this.ctx = ctx;
    const noise = (buffer: AudioBuffer, rate: number, specs: [BiquadFilterType, number, number][]): NoiseLayer => {
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      src.playbackRate.value = rate;
      let node: AudioNode = src;
      const filters = specs.map(([type, freq, q]) => {
        const f = ctx.createBiquadFilter();
        f.type = type;
        f.frequency.value = freq;
        f.Q.value = q;
        node.connect(f);
        node = f;
        return f;
      });
      const gain = ctx.createGain();
      gain.gain.value = 0;
      const pan = ctx.createStereoPanner();
      node.connect(gain).connect(pan).connect(out);
      src.start();
      this.sources.push(src);
      return { gain, filters, pan };
    };
    this.windLow = noise(bank.pink, 0.9, [['bandpass', 320, 0.6]]);
    this.windHigh = noise(bank.pink, 1.13, [['bandpass', 900, 1.1]]);
    this.edge = noise(bank.white, 1, [['highpass', 1800, 0.5], ['peaking', 3200, 2.2]]);
    this.edge.filters[1].gain.value = 11;
    this.powder = noise(bank.brown, 1, [['lowpass', 320, 0.7]]);
    this.forest = noise(bank.pink, 0.6, [['lowpass', 420, 0.8]]);
    this.fjord = noise(bank.brown, 0.7, [['bandpass', 240, 0.5]]);

    // Open fifths in D; the upper pair fades in with Flow.
    this.pad = ctx.createGain();
    this.pad.gain.value = 0;
    this.padTop = ctx.createGain();
    this.padTop.gain.value = 0;
    this.padTop.connect(this.pad);
    this.pad.connect(out);
    const osc = (type: OscillatorType, freq: number, level: number, dest: AudioNode): void => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = type;
      o.frequency.value = freq;
      g.gain.value = level;
      o.connect(g).connect(dest);
      o.start();
      this.sources.push(o);
    };
    osc('triangle', 73.42, 0.5, this.pad);
    osc('sine', 110.3, 0.42, this.pad);
    osc('sine', 146.5, 0.3, this.pad);
    osc('sine', 220.8, 0.3, this.padTop);
    osc('triangle', 293.1, 0.16, this.padTop);
    osc('sine', 440.9, 0.1, this.padTop);
  }

  update(s: SimSnapshot, world: WorldData, moving: boolean): void {
    const t = this.ctx.currentTime;
    const set = (p: AudioParam, v: number, tau: number): void => {
      p.setTargetAtTime(v, t, tau);
    };
    const v = clamp(s.speed / 40, 0, 1.15);
    const high = smoothstep(80, 900, s.y);
    const air = s.grounded ? 0 : 1;
    const contact = s.grounded && moving ? 1 : 0;
    const gust = 0.5 + 0.5 * Math.sin(t * 0.7) * Math.sin(t * 0.31 + 1);
    const L = this.levels;

    L.wind = clamp(0.07 + 0.07 * high * (0.6 + gust) + v * v * 0.62 + air * 0.12 * v + s.surge * 0.12, 0, 1);
    set(this.windLow.gain.gain, L.wind * 1.1, 0.12);
    set(this.windLow.filters[0].frequency, 300 + v * 420 + gust * 90, 0.15);
    set(this.windHigh.gain.gain, L.wind * (0.18 + v * 0.75), 0.12);
    set(this.windHigh.filters[0].frequency, 620 + v * 800 + air * 160, 0.15);
    set(this.windLow.pan.pan, Math.sin(t * 0.23) * 0.35, 0.3);

    const ice = s.surface === 2 ? 1 : 0;
    const bite = Math.abs(s.edge) * smoothstep(2, 24, s.speed);
    const scrape = clamp(s.slip / 7, 0, 1) + (s.brake ? 0.7 : 0);
    L.edge = contact * clamp(0.05 * smoothstep(1, 10, s.speed) + bite * 0.55 + scrape * 0.5 + ice * 0.12 * v, 0, 1);
    // Skis leave the snow: both snow layers cut inside 30 ms.
    const cut = contact ? 0.035 : 0.009;
    set(this.edge.gain.gain, L.edge * 0.3, cut);
    set(this.edge.filters[0].frequency, 1800 + bite * 1300 + ice * 1600, 0.05);
    set(this.edge.filters[1].frequency, 2700 + v * 1700 + ice * 1100, 0.05);
    set(this.edge.pan.pan, clamp(s.edge * 0.45, -0.6, 0.6), 0.06);

    const depth = s.surface === 1 ? 1 : s.surface === 0 ? 0.45 : 0.15;
    const flutter = 0.82 + 0.18 * Math.sin(t * (11 + v * 16));
    L.powder = contact * clamp(depth * v * (0.5 + s.load * 0.3) * flutter, 0, 1);
    set(this.powder.gain.gain, L.powder * 0.85, cut);
    set(this.powder.filters[0].frequency, 180 + v * 260 + s.load * 40, 0.06);

    const bin = clamp(Math.floor(-s.z / 16), 0, world.treeDensity.length - 1);
    L.forest = world.treeDensity[bin];
    set(this.forest.gain.gain, L.forest * (0.12 + v * 0.3), 0.4);

    L.fjord = 1 - smoothstep(8, 130, s.y);
    const lap = 0.55 + 0.45 * Math.sin(t * 0.9) * Math.sin(t * 0.37);
    set(this.fjord.gain.gain, L.fjord * lap * 0.55, 0.25);

    L.pad = 0.12 + s.flow * 0.88;
    set(this.pad.gain, 0.02 + s.flow * 0.055, 0.5);
    set(this.padTop.gain, smoothstep(0.2, 0.9, s.flow), 0.6);
  }

  dispose(): void {
    for (const s of this.sources) s.stop();
  }
}
