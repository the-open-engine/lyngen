import type { ReactiveMetrics, SectionId } from '../core/types.ts';

export interface LayerExtras {
  brake: number;
  pan: number;
  whistle: number;
  q: number;
  glideHz: number;
  flow: number;
  finished: boolean;
  /** Air rushing past a close trunk, and which side it passes on. */
  rush: number;
  rushPan: number;
  section: SectionId;
}

/** One open voicing per stretch of the mountain. The bass walks down with you and comes home at the shore. */
const PAD: Record<SectionId, readonly [number, number, number, number]> = {
  toppen: [73.42, 110, 146.83, 164.81],
  storskala: [73.42, 110, 146.83, 164.81],
  leppene: [98, 146.83, 196, 220],
  renna: [61.74, 92.5, 123.47, 146.83],
  skogen: [98, 146.83, 185, 220],
  fjaera: [73.42, 110, 146.83, 164.81],
};

/** Continuous beds. Parameters only ever glide, so nothing steps or clicks. */
export class Layers {
  private readonly ctx: AudioContext;
  private readonly sources: AudioScheduledSourceNode[] = [];
  private readonly nodes: AudioNode[] = [];
  private readonly windBand: BiquadFilterNode;
  private readonly windGain: GainNode;
  private readonly whistleGain: GainNode;
  private readonly glideLow: BiquadFilterNode;
  private readonly glideGain: GainNode;
  private readonly carveBand: BiquadFilterNode;
  private readonly carveGain: GainNode;
  private readonly carvePan: StereoPannerNode;
  private readonly brakeGain: GainNode;
  private readonly fjordGain: GainNode;
  private readonly padGain: GainNode;
  private readonly padLow: BiquadFilterNode;
  private readonly padOsc: OscillatorNode[] = [];
  private readonly rushGain: GainNode;
  private readonly rushPan: StereoPannerNode;
  private readonly glintGain: GainNode;
  private chord = '';

  constructor(ctx: AudioContext, out: AudioNode, space: AudioNode, noise: AudioBuffer) {
    this.ctx = ctx;
    const src = (rate: number, offset: number): AudioBufferSourceNode => {
      const n = ctx.createBufferSource();
      n.buffer = noise;
      n.loop = true;
      n.playbackRate.value = rate;
      n.start(0, offset);
      this.sources.push(n);
      return n;
    };
    const filter = (type: BiquadFilterType, f: number, q: number): BiquadFilterNode => {
      const b = ctx.createBiquadFilter();
      b.type = type;
      b.frequency.value = f;
      b.Q.value = q;
      this.nodes.push(b);
      return b;
    };
    const gain = (v = 0): GainNode => {
      const g = ctx.createGain();
      g.gain.value = v;
      this.nodes.push(g);
      return g;
    };
    const lfo = (hz: number, depth: number, to: AudioParam): void => {
      const o = ctx.createOscillator();
      o.frequency.value = hz;
      const g = gain(depth);
      o.connect(g).connect(to);
      o.start();
      this.sources.push(o);
    };

    this.windBand = filter('bandpass', 300, 0.55);
    this.windGain = gain();
    src(0.8, 0).connect(filter('lowpass', 2600, 0.3)).connect(this.windBand).connect(this.windGain).connect(out);
    this.whistleGain = gain();
    const whistle = filter('bandpass', 820, 18);
    lfo(0.21, 120, whistle.frequency);
    src(1, 1.1).connect(whistle).connect(this.whistleGain).connect(out);

    this.glideLow = filter('lowpass', 600, 0.4);
    this.glideGain = gain();
    src(0.6, 2.2).connect(filter('highpass', 90, 0.4)).connect(this.glideLow).connect(this.glideGain).connect(out);

    this.carveBand = filter('bandpass', 1200, 2);
    this.carveGain = gain();
    const flutter = gain(0.8);
    lfo(28, 0.22, flutter.gain);
    lfo(6.7, 0.12, flutter.gain);
    this.carvePan = ctx.createStereoPanner();
    this.nodes.push(this.carvePan);
    src(1.1, 3.1).connect(this.carveBand).connect(flutter).connect(this.carveGain).connect(this.carvePan).connect(out);

    this.brakeGain = gain();
    const scrape = src(0.9, 0.6);
    scrape.connect(filter('bandpass', 620, 0.5)).connect(this.brakeGain);
    const rumble = gain(1.5);
    scrape.connect(filter('lowpass', 130, 0.7)).connect(rumble).connect(this.brakeGain);
    this.brakeGain.connect(out);

    this.fjordGain = gain();
    const laps = gain(0.5);
    lfo(0.23, 0.34, laps.gain);
    lfo(0.37, 0.16, laps.gain);
    src(0.45, 1.7).connect(filter('bandpass', 420, 0.7)).connect(laps).connect(this.fjordGain).connect(out);

    this.padLow = filter('lowpass', 500, 0.6);
    this.padGain = gain();
    // Each note is a pair pulled apart in pitch and to either side, so the chord breathes and has width.
    PAD.toppen.forEach((hz, i) => {
      const g = gain(i === 3 ? 0.10 : 0.16);
      lfo(0.07 + i * 0.023, 0.06, g.gain);
      for (const side of [-1, 1]) {
        const o = ctx.createOscillator();
        o.type = i % 2 ? 'sine' : 'triangle';
        o.frequency.value = hz * 2;
        o.detune.value = side * (3.5 + i * 1.3);
        const p = ctx.createStereoPanner();
        p.pan.value = side * (0.25 + i * 0.15);
        this.nodes.push(p);
        o.connect(p).connect(g);
        o.start();
        this.sources.push(o);
        this.padOsc.push(o);
      }
      g.connect(this.padLow);
    });
    this.padLow.connect(this.padGain).connect(out);
    this.padGain.connect(space);
    // At full flow the curtains themselves begin to ring.
    this.glintGain = gain();
    [1174.66, 1760, 2349.32].forEach((hz, i) => {
      const o = ctx.createOscillator();
      o.frequency.value = hz;
      const g = gain(0.33);
      lfo(0.11 + i * 0.07, 0.3, g.gain);
      o.connect(g).connect(this.glintGain);
      o.start();
      this.sources.push(o);
    });
    this.glintGain.connect(space);

    this.rushGain = gain();
    this.rushPan = ctx.createStereoPanner();
    this.nodes.push(this.rushPan);
    src(1.25, 2.7).connect(filter('highpass', 900, 0.5)).connect(filter('lowpass', 5200, 0.4)).connect(this.rushGain).connect(this.rushPan).connect(out);
  }

  update(m: ReactiveMetrics, x: LayerExtras): void {
    const t = this.ctx.currentTime;
    const to = (p: AudioParam, v: number, tau: number): void => {
      p.setTargetAtTime(v, t, tau);
    };
    // Leaving the snow cuts contact sound almost at once: that silence is the jump.
    const contact = m.glideGain === 0 ? 0.012 : 0.04;
    to(this.windGain.gain, m.windGain, 0.08);
    to(this.windBand.frequency, m.windCutoffHz, 0.08);
    to(this.whistleGain.gain, x.whistle, 0.3);
    to(this.glideGain.gain, m.glideGain, contact);
    to(this.glideLow.frequency, x.glideHz, 0.06);
    to(this.carveGain.gain, m.carveGain, contact);
    to(this.carveBand.frequency, m.carveCutoffHz, 0.04);
    to(this.carveBand.Q, x.q, 0.05);
    to(this.carvePan.pan, x.pan, 0.05);
    to(this.brakeGain.gain, x.brake, 0.035);
    to(this.fjordGain.gain, m.fjordGain, 0.4);
    to(this.padGain.gain, m.padGain, 0.6);
    to(this.padLow.frequency, 320 + 1500 * x.flow, 0.8);
    to(this.glintGain.gain, 0.030 * Math.max(0, x.flow - 0.55) / 0.45, 0.9);
    to(this.rushGain.gain, x.rush, 0.03);
    to(this.rushPan.pan, x.rushPan, 0.04);
    const chord = x.finished ? 'home' : x.section;
    if (chord !== this.chord) {
      // The ninth resolves down to F sharp at the shore: open fifths become D major.
      this.chord = chord;
      const notes = x.finished ? [73.42, 110, 146.83, 185] : PAD[x.section];
      this.padOsc.forEach((o, i) => to(o.frequency, notes[i >> 1] * 2, 0.5));
    }
  }

  dispose(): void {
    for (const s of this.sources) {
      s.stop();
      s.disconnect();
    }
    for (const n of this.nodes) n.disconnect();
  }
}
