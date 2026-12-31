import { clamp, smoothstep } from '../core/math.ts';
import type { SimSnapshot } from '../player/PlayerSim.ts';
import { zoneIndexAt } from '../world/CourseSpec.ts';
import type { WorldData } from '../world/World.ts';
import type { NoiseBank } from './noise.ts';

export interface LayerLevels { wind: number; edge: number; powder: number; fjord: number; forest: number; pad: number }

interface NoiseLayer { gain: GainNode; filters: BiquadFilterNode[]; pan: StereoPannerNode; src: AudioBufferSourceNode }

/** One open voicing per zone, in Hz: root, fifth, octave, colour, top. All share D's scale, so every change glides. */
export const CHORDS: readonly (readonly number[])[] = [
  [73.42, 110, 146.83, 220, 329.63], // Tinden: D sus2, wide open
  [61.74, 92.5, 146.83, 220, 293.66], // Storskåla: B minor 7
  [98, 146.83, 196, 246.94, 369.99], // Hyllene: G major 7
  [82.41, 123.47, 164.81, 246.94, 293.66], // Bjørkeskogen: E minor 7
  [61.74, 92.5, 123.47, 220, 277.18], // Grandjuvet: B minor 9, the tight one
  [73.42, 110, 185, 220, 293.66], // Fjæra: D major, home
];

/** Continuous beds driven every frame by the skier. */
export class Layers {
  readonly levels: LayerLevels = { wind: 0, edge: 0, powder: 0, fjord: 0, forest: 0, pad: 0 };
  private readonly ctx: BaseAudioContext;
  private readonly windL: NoiseLayer;
  private readonly windR: NoiseLayer;
  private readonly windHigh: NoiseLayer;
  private readonly whistle: NoiseLayer;
  private readonly tear: NoiseLayer;
  private readonly drift: NoiseLayer;
  private readonly edge: NoiseLayer;
  private readonly sing: NoiseLayer;
  private readonly chatter: NoiseLayer;
  private readonly rumble: NoiseLayer;
  private readonly powder: NoiseLayer;
  private readonly crumble: NoiseLayer;
  private readonly forest: NoiseLayer;
  private readonly fjord: NoiseLayer;
  private readonly laps: NoiseLayer;
  private readonly pad: GainNode;
  private readonly padTone: BiquadFilterNode;
  private readonly padTop: GainNode;
  private readonly voices: { o: OscillatorNode; note: number; mul: number }[] = [];
  private readonly sources: AudioScheduledSourceNode[] = [];
  private readonly nodes: AudioNode[] = [];
  private zone = -1;

  constructor(ctx: BaseAudioContext, bank: NoiseBank, out: AudioNode, valley: AudioNode) {
    this.ctx = ctx;
    const noise = (buffer: AudioBuffer, rate: number, pan: number, specs: [BiquadFilterType, number, number][]): NoiseLayer => {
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
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      node.connect(gain).connect(p).connect(out);
      // Each bed starts at its own place in the loop, so shared buffers never line up.
      src.start(0, (this.sources.length * 0.61) % buffer.duration);
      this.sources.push(src);
      this.nodes.push(src, ...filters, gain, p);
      return { gain, filters, pan: p, src };
    };
    this.windL = noise(bank.pink, 0.9, -0.75, [['bandpass', 300, 0.55]]);
    this.windR = noise(bank.pink, 0.83, 0.75, [['bandpass', 340, 0.55]]);
    this.windHigh = noise(bank.gust, 1.1, 0, [['bandpass', 900, 0.9]]);
    this.whistle = noise(bank.pink, 1, 0.3, [['bandpass', 1150, 22], ['bandpass', 1150, 9]]);
    this.tear = noise(bank.gust, 1.7, 0, [['highpass', 1900, 0.4], ['lowpass', 7000, 0.4]]);
    this.drift = noise(bank.gust, 0.55, -0.3, [['highpass', 4200, 0.5]]);
    this.edge = noise(bank.white, 1, 0, [['highpass', 1500, 0.5], ['peaking', 3200, 2], ['lowpass', 8500, 0.4]]);
    this.edge.filters[1].gain.value = 9;
    this.sing = noise(bank.white, 0.94, 0, [['bandpass', 2100, 26], ['peaking', 3150, 14]]);
    this.sing.filters[1].gain.value = 14;
    this.chatter = noise(bank.grain, 0.8, 0, [['bandpass', 1500, 0.7]]);
    this.rumble = noise(bank.brown, 1.4, 0, [['bandpass', 95, 0.9]]);
    this.powder = noise(bank.brown, 1, 0, [['lowpass', 380, 0.7]]);
    this.crumble = noise(bank.grain, 0.5, 0, [['lowpass', 1300, 0.5], ['highpass', 220, 0.5]]);
    this.forest = noise(bank.gust, 0.5, 0.2, [['lowpass', 620, 0.6]]);
    this.fjord = noise(bank.brown, 0.7, -0.15, [['bandpass', 240, 0.5]]);
    this.laps = noise(bank.gust, 0.42, 0.35, [['bandpass', 780, 1.2]]);

    this.pad = ctx.createGain();
    this.pad.gain.value = 0;
    this.padTone = ctx.createBiquadFilter();
    this.padTone.type = 'lowpass';
    this.padTone.frequency.value = 400;
    this.padTone.Q.value = 0.6;
    this.padTop = ctx.createGain();
    this.padTop.gain.value = 0;
    this.padTop.connect(this.pad);
    this.padTone.connect(this.pad);
    this.pad.connect(out);
    this.pad.connect(valley);
    this.nodes.push(this.pad, this.padTone, this.padTop);
    // Slightly detuned pairs drift against each other: the shimmer is the aurora moving.
    const osc = (type: OscillatorType, note: number, mul: number, level: number, pan: number, dest: AudioNode): void => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      const p = ctx.createStereoPanner();
      o.type = type;
      o.frequency.value = CHORDS[0][note] * mul;
      g.gain.value = level;
      p.pan.value = pan;
      o.connect(g).connect(p).connect(dest);
      o.start();
      this.voices.push({ o, note, mul });
      this.sources.push(o);
      this.nodes.push(o, g, p);
    };
    osc('triangle', 0, 1, 0.5, 0, this.padTone);
    for (const [note, level] of [[1, 0.2], [2, 0.17], [3, 0.13]] as const) {
      osc('sawtooth', note, 1.0022, level, -0.6, this.padTone);
      osc('sawtooth', note, 0.9976, level, 0.6, this.padTone);
    }
    osc('sine', 3, 2.003, 0.16, -0.7, this.padTop);
    osc('sine', 4, 1.998, 0.15, 0.7, this.padTop);
    osc('sine', 4, 4.006, 0.045, 0.3, this.padTop);
  }

  /** What each family is doing, 0..1. Pure: it runs even while the context sleeps. */
  measure(s: SimSnapshot, world: WorldData, moving: boolean): void {
    const L = this.levels;
    const v = clamp(s.speed / 40, 0, 1.15);
    const high = smoothstep(80, 900, s.y);
    const contact = s.grounded && moving ? 1 : 0;
    const ice = s.surface === 2 ? 1 : 0;
    L.wind = clamp(0.08 + 0.09 * high + v * v * 0.64 + (s.grounded ? 0 : 0.12) * v + s.surge * 0.12, 0, 1);
    const bite = Math.abs(s.edge) * smoothstep(2, 24, s.speed);
    const scrape = clamp(s.slip / 7, 0, 1) + (s.brake ? 0.7 : 0);
    L.edge = contact * clamp(0.05 * smoothstep(1, 10, s.speed) + bite * 0.55 + scrape * 0.5 + ice * 0.12 * v, 0, 1);
    const depth = s.surface === 1 ? 1 : s.surface === 0 ? 0.45 : 0.15;
    L.powder = contact * clamp(depth * v * (0.55 + s.load * 0.3), 0, 1);
    L.forest = world.treeDensity[clamp(Math.floor(-s.z / 16), 0, world.treeDensity.length - 1)];
    L.fjord = 1 - smoothstep(8, 130, s.y);
    L.pad = 0.12 + s.flow * 0.88;
  }

  update(s: SimSnapshot): void {
    const t = this.ctx.currentTime;
    const set = (p: AudioParam, v: number, tau: number): void => {
      p.setTargetAtTime(v, t, tau);
    };
    const L = this.levels;
    const v = clamp(s.speed / 40, 0, 1.15);
    const high = smoothstep(80, 900, s.y);
    const air = s.grounded ? 0 : 1;
    const gust = 0.5 + 0.5 * Math.sin(t * 0.7) * Math.sin(t * 0.31 + 1);

    // Wind: a wide body, a torn mid that follows speed, a thin whistle, and a tearing edge past 90 km/h.
    const body = L.wind * (0.8 + 0.35 * gust);
    set(this.windL.gain.gain, body * 1.05, 0.12);
    set(this.windR.gain.gain, body * 1.05, 0.12);
    // In the air the ground noise drops away and the wind turns hollow.
    const pitch = 280 + v * 420 + gust * 70 - air * 90;
    set(this.windL.filters[0].frequency, pitch, 0.15);
    set(this.windR.filters[0].frequency, pitch * 1.13, 0.15);
    set(this.windHigh.gain.gain, L.wind * (0.2 + v * 0.95), 0.12);
    set(this.windHigh.filters[0].frequency, 620 + v * 1000 + air * 260, 0.15);
    set(this.windHigh.pan.pan, clamp(-s.edge * 0.4, -0.5, 0.5), 0.15);
    set(this.whistle.gain.gain, 0.5 * high * gust * (1 - v * 0.6) + air * v * 1.5, 0.2);
    const note = 940 + 320 * gust + v * 560 + clamp(s.vy, -14, 8) * 22 * air;
    set(this.whistle.filters[0].frequency, note, 0.14);
    set(this.whistle.filters[1].frequency, note, 0.14);
    set(this.tear.gain.gain, smoothstep(23, 42, s.speed) * 0.42 + s.surge * 0.1, 0.12);
    set(this.tear.filters[0].frequency, 1500 + v * 1300, 0.2);
    set(this.drift.gain.gain, high * (0.10 + 0.22 * gust) * (1 - 0.5 * v), 0.5);

    // Skis. Everything here cuts inside 30 ms when they leave the snow.
    const ice = s.surface === 2 ? 1 : 0;
    const soft = s.surface === 1 ? 1 : 0;
    const contact = L.edge > 0 || L.powder > 0 ? 1 : 0;
    const bite = contact * Math.abs(s.edge) * smoothstep(2, 24, s.speed);
    const cut = contact ? 0.035 : 0.009;
    const pan = clamp(s.edge * 0.45, -0.6, 0.6);
    set(this.edge.gain.gain, L.edge * (0.27 - 0.09 * soft), cut);
    set(this.edge.filters[0].frequency, 1300 + bite * 1300 + ice * 1500 - soft * 300, 0.05);
    set(this.edge.filters[1].frequency, 2500 + v * 1500 + bite * 700 + ice * 1100, 0.05);
    set(this.edge.filters[2].frequency, 5200 + v * 3600 + ice * 3000 - soft * 1800, 0.08);
    set(this.edge.pan.pan, pan, 0.06);
    // A loaded edge sings; the note climbs as the turn tightens.
    set(this.sing.gain.gain, bite * bite * (0.5 + ice * 0.6 - soft * 0.35) * (0.5 + 0.25 * clamp(s.load, 0, 2.4)), cut);
    set(this.sing.filters[0].frequency, 1500 + v * 650 + Math.abs(s.edge) * 420, 0.05);
    set(this.sing.filters[1].frequency, 2300 + v * 980 + Math.abs(s.edge) * 640, 0.05);
    set(this.sing.pan.pan, pan * 1.2, 0.06);
    const rough = contact * v * (0.35 + ice * 0.75 - soft * 0.2 + (s.brake ? 0.5 : 0));
    set(this.chatter.gain.gain, rough * 0.85, cut);
    set(this.chatter.src.playbackRate, 0.45 + v * 1.1, 0.08);
    set(this.chatter.filters[0].frequency, 900 + v * 1100 + ice * 900, 0.08);
    set(this.rumble.gain.gain, contact * v * v * (0.75 + 0.35 * s.load), cut);
    set(this.rumble.filters[0].frequency, 70 + v * 60, 0.1);
    const flutter = 0.82 + 0.18 * Math.sin(t * (11 + v * 16));
    set(this.powder.gain.gain, L.powder * flutter * 0.95, cut);
    set(this.powder.filters[0].frequency, 190 + v * 330 + s.load * 50, 0.06);
    set(this.crumble.gain.gain, L.powder * 0.8 + contact * (s.brake ? 0.55 * v : 0), cut);
    set(this.crumble.src.playbackRate, 0.35 + v * 0.7, 0.08);
    set(this.crumble.pan.pan, -pan * 0.8, 0.06);

    // Places.
    set(this.forest.gain.gain, L.forest * (0.35 + v * 0.55), 0.4);
    set(this.forest.filters[0].frequency, 480 + v * 700, 0.3);
    const lap = 0.5 + 0.5 * Math.sin(t * 0.9) * Math.sin(t * 0.37);
    set(this.fjord.gain.gain, L.fjord * (0.25 + lap * 0.4), 0.25);
    set(this.laps.gain.gain, L.fjord * lap * lap * 0.6 * (1 - v * 0.5), 0.2);

    // Aurora: barely there at rest, wide open at full Flow. Each zone has its own chord.
    const zone = zoneIndexAt(-s.z);
    if (zone !== this.zone) {
      this.zone = zone;
      for (const o of this.voices) set(o.o.frequency, CHORDS[zone][o.note] * o.mul, 0.7);
    }
    const wave = 0.8 + 0.2 * Math.sin(t * 0.53) * Math.sin(t * 0.21 + 2);
    set(this.pad.gain, (0.05 + s.flow * 0.13) * wave, 0.5);
    set(this.padTone.frequency, 260 + s.flow * 1300 + s.surge * 500, 0.3);
    set(this.padTop.gain, 0.12 + smoothstep(0.15, 0.9, s.flow) * 0.88 * (0.7 + 0.3 * Math.sin(t * 1.7)), 0.4);
  }

  get activeSources(): number {
    return this.sources.length;
  }

  dispose(): void {
    for (const s of this.sources) s.stop();
    for (const n of this.nodes) n.disconnect();
    this.sources.length = this.nodes.length = this.voices.length = 0;
  }
}
