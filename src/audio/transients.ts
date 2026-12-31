import { clamp } from '../core/math.ts';
import { CHORDS } from './layers.ts';
import type { NoiseBank } from './noise.ts';

const MAX_VOICES = 30;
/** Small sounds give way before a hit ever would. */
const MAX_QUIET = 16;
/** D pentatonic, climbed by surges as the multiplier grows. */
const SCALE = [293.66, 329.63, 369.99, 440, 493.88, 587.33];

interface Shape { delay?: number; attack?: number; pan?: number; to?: number; wet?: number; quiet?: boolean }

/** Short synthesised one-shots. Each voice disconnects its whole chain when it ends. */
export class Transients {
  last: string | null = null;
  voices = 0;
  private readonly ctx: BaseAudioContext;
  private readonly bank: NoiseBank;
  private readonly out: AudioNode;
  private readonly valley: AudioNode;

  constructor(ctx: BaseAudioContext, bank: NoiseBank, out: AudioNode, valley: AudioNode) {
    this.ctx = ctx;
    this.bank = bank;
    this.out = out;
    this.valley = valley;
  }

  /** source → filters → envelope → pan → dry bus, plus an optional send into the valley. */
  private voice(make: () => AudioScheduledSourceNode, filter: ((t: number) => AudioNode) | null, peak: number, dur: number, o: Shape): void {
    if (this.voices >= (o.quiet ? MAX_QUIET : MAX_VOICES)) return;
    this.voices++;
    const t = this.ctx.currentTime + (o.delay ?? 0);
    const src = make();
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + (o.attack ?? 0.004));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const p = this.ctx.createStereoPanner();
    const pan = clamp(o.pan ?? 0, -1, 1);
    p.pan.setValueAtTime(pan, t);
    if (o.to !== undefined) p.pan.linearRampToValueAtTime(clamp(o.to, -1, 1), t + dur);
    const chain: AudioNode[] = filter ? [src, filter(t), g, p] : [src, g, p];
    for (let i = 1; i < chain.length; i++) chain[i - 1].connect(chain[i]);
    p.connect(this.out);
    if (o.wet) {
      const w = this.ctx.createGain();
      w.gain.value = o.wet;
      p.connect(w).connect(this.valley);
      chain.push(w);
    }
    src.start(t);
    src.stop(t + dur + 0.03);
    src.onended = () => {
      this.voices--;
      for (const c of chain) c.disconnect();
    };
  }

  private tone(type: OscillatorType, f0: number, f1: number, peak: number, dur: number, o: Shape = {}): void {
    this.voice(() => {
      const t = this.ctx.currentTime + (o.delay ?? 0);
      const s = this.ctx.createOscillator();
      s.type = type;
      s.frequency.setValueAtTime(f0, t);
      s.frequency.exponentialRampToValueAtTime(f1, t + dur);
      return s;
    }, null, peak, dur, o);
  }

  private hiss(kind: keyof NoiseBank, type: BiquadFilterType, f0: number, f1: number, q: number, peak: number, dur: number, o: Shape = {}): void {
    this.voice(() => {
      const s = this.ctx.createBufferSource();
      s.buffer = this.bank[kind];
      s.loop = true;
      // A different slice of noise every time, so repeats never sound stamped.
      s.loopStart = Math.random() * 1.5;
      s.loopEnd = s.buffer.duration;
      return s;
    }, t => {
      const f = this.ctx.createBiquadFilter();
      f.type = type;
      f.Q.value = q;
      f.frequency.setValueAtTime(f0, t);
      f.frequency.exponentialRampToValueAtTime(f1, t + dur);
      return f;
    }, peak, dur, o);
  }

  /** A struck body: inharmonic partials that die at their own rates. */
  private strike(f: number, partials: readonly number[], peak: number, dur: number, o: Shape = {}): void {
    partials.forEach((m, i) => this.tone('sine', f * m, f * m * 0.985, peak / (1 + i * 0.7), dur / (1 + i * 0.55), { attack: 0.002, ...o }));
  }

  edgeSet(side: number, speed: number): void {
    this.last = 'edge';
    const k = clamp(speed / 30, 0.2, 1);
    this.hiss('white', 'bandpass', 1300, 2900, 1.6, 0.10 + k * 0.16, 0.11, { pan: side * 0.5, attack: 0.002, quiet: true });
    this.hiss('grain', 'lowpass', 2400, 700, 0.6, 0.35 * k, 0.16, { pan: side * 0.4, quiet: true });
  }

  rebound(side: number): void {
    this.last = 'rebound';
    this.hiss('white', 'bandpass', 1300, 3400, 1.8, 0.4, 0.17, { pan: side * 0.6, to: -side * 0.3, attack: 0.003 });
    this.hiss('grain', 'lowpass', 1800, 500, 0.6, 0.5, 0.22, { pan: side * 0.5 });
    this.tone('sine', 158, 66, 0.34, 0.16);
    // The ski snapping straight.
    this.tone('triangle', 300, 520, 0.07, 0.12, { delay: 0.02, wet: 0.3 });
  }

  pop(strength: number): void {
    this.last = 'pop';
    const k = clamp(strength / 8, 0.3, 1);
    this.tone('sine', 136, 60, 0.26 + k * 0.3, 0.17);
    this.hiss('white', 'bandpass', 700, 3000, 0.9, 0.16 + k * 0.14, 0.17);
    this.tone('triangle', 190, 420, 0.06 + k * 0.08, 0.14, { wet: 0.4 });
    this.hiss('pink', 'bandpass', 420, 1500, 1.1, 0.35 * k, 0.5, { attack: 0.12, delay: 0.03 });
  }

  land(impact: number, stomp: boolean, clean: boolean, chord: number, reward: boolean): void {
    this.last = stomp ? 'stomp' : clean ? 'landing' : 'landing_rough';
    const k = clamp(impact / 14, 0.16, 1.1);
    // Chest: a falling sub. Body: packed snow giving way. Skin: a slap of ski bases and flying crust.
    this.tone('sine', 128, 36, 0.85 * k, 0.24 + 0.16 * k, { wet: 0.1 });
    this.hiss('brown', 'lowpass', 1300, 120, 0.7, 1.5 * k, 0.34 + 0.2 * k, { wet: 0.22 });
    this.hiss('white', 'bandpass', 1500, 520, 0.8, 0.42 * k, 0.09, { attack: 0.001, wet: 0.25 });
    this.hiss('grain', 'lowpass', 3600, 600, 0.5, 0.9 * k, 0.5, { attack: 0.012 });
    if (stomp) {
      this.tone('sine', 58, 31, 0.9 * clamp(k, 0.5, 1), 0.52, { wet: 0.2 });
      this.hiss('brown', 'bandpass', 260, 90, 1.2, 1.2 * k, 0.4, { delay: 0.05, wet: 0.5 });
    }
    if (!clean) {
      this.hiss('white', 'highpass', 1700, 800, 0.6, 0.26, 0.42);
      this.hiss('grain', 'bandpass', 2200, 900, 0.9, 0.8, 0.4);
    } else if (reward) {
      const c = CHORDS[chord];
      [c[2] * 2, c[3] * 2, c[4] * 2].forEach((f, i) => this.tone('triangle', f, f, 0.075, 0.9, { delay: 0.07 + i * 0.05, attack: 0.01, pan: (i - 1) * 0.5, wet: 0.8 }));
    }
  }

  /** Something solid going past the ear: it arrives, bends down, and is behind you. */
  whoosh(side: number, double: boolean, chord: number): void {
    this.last = double ? 'thread' : 'near_miss';
    const pass = (s: number, delay: number): void => {
      this.hiss('pink', 'bandpass', 2300, 330, 1.5, 1.5, 0.42, { pan: s * 0.95, to: s * 0.35, attack: 0.09, delay });
      this.hiss('brown', 'lowpass', 700, 140, 0.8, 0.9, 0.36, { pan: s * 0.8, attack: 0.08, delay });
      this.tone('sine', 250, 118, 0.12, 0.34, { pan: s * 0.9, attack: 0.07, delay });
    };
    pass(side || 1, 0);
    if (double) pass(-(side || 1), 0.05);
    const c = CHORDS[chord];
    const notes = double ? [c[2] * 2, c[3] * 2, c[4] * 2, c[2] * 4] : [c[3] * 2, c[4] * 2];
    notes.forEach((f, i) => this.tone('triangle', f, f, double ? 0.1 : 0.08, double ? 1 : 0.6, { delay: 0.1 + i * 0.06, attack: 0.012, pan: side * 0.4, wet: 0.9 }));
  }

  /** A trunk or boulder slipping by, close but not close enough to pay. */
  passBy(pan: number, near: number, speed: number): void {
    const k = near * clamp(speed / 26, 0.15, 1.1);
    this.hiss('pink', 'bandpass', 900 + speed * 26, 260, 1.1, 0.8 * k, 0.26, { pan, to: pan * 0.5, attack: 0.07, quiet: true });
  }

  surge(multiplier: number): void {
    const i = clamp(multiplier - 1, 0, 4);
    const f = SCALE[i];
    this.hiss('gust', 'bandpass', 400, 2400, 1, 0.4 + i * 0.06, 0.5, { attack: 0.16 });
    this.tone('triangle', f, f, 0.09, 0.5, { wet: 0.7, pan: -0.3 });
    this.tone('triangle', f * 4 / 3, f * 4 / 3, 0.09, 0.7, { delay: 0.085, wet: 0.8, pan: 0.3 });
    if (i >= 2) this.tone('sine', f * 2, f * 2, 0.05, 1, { delay: 0.17, wet: 1 });
  }

  line(): void {
    this.last = 'line';
    [293.66, 440, 587.33, 739.99, 880].forEach((f, i) => {
      this.tone('triangle', f, f, 0.12, 1.1, { delay: i * 0.075, attack: 0.008, pan: i * 0.3 - 0.6, wet: 0.9 });
      this.tone('sine', f * 2.005, f * 2, 0.035, 0.7, { delay: i * 0.075, pan: 0.6 - i * 0.3, wet: 1 });
    });
    this.tone('sine', 73.42, 73.42, 0.3, 1, { attack: 0.03 });
  }

  /** Crossing into a new zone: one bell in the new key. */
  zone(chord: number): void {
    const c = CHORDS[chord];
    this.strike(c[4] * 2, [1, 2.01, 2.99], 0.07, 2.2, { wet: 1, quiet: true });
    this.tone('sine', c[0], c[0], 0.16, 1.6, { attack: 0.2, quiet: true });
  }

  /** The run finds a pulse: a quiet pluck on each half-beat once the multiplier climbs. */
  pulse(step: number, chord: number, level: number): void {
    const c = CHORDS[chord];
    const f = c[[2, 3, 4, 3, 2, 4, 3, 4][step % 8]] * (step % 16 > 11 ? 4 : 2);
    this.tone('triangle', f, f, 0.03 + 0.035 * level, 0.3, { pan: step % 2 ? 0.45 : -0.45, wet: 0.55, quiet: true });
    if (level > 0.45 && step % 4 === 0) this.tone('sine', 92, 44, 0.3 * level, 0.2, { quiet: true });
    if (level > 0.7 && step % 2 === 1) this.hiss('white', 'highpass', 6500, 8000, 0.6, 0.035 * level, 0.05, { pan: 0.2, quiet: true });
  }

  glance(kind: string, side: number): void {
    this.last = 'glance';
    const pan = side * 0.7;
    this.tone('sine', 165, 58, 0.55, 0.2);
    if (kind === 'rock') {
      this.hiss('white', 'bandpass', 3400, 1500, 3.5, 0.75, 0.22, { pan, attack: 0.001, wet: 0.3 });
      this.strike(1180, [1, 1.47, 2.09, 2.73], 0.12, 0.34, { pan, wet: 0.5 });
    } else {
      this.strike(212, [1, 1.62, 2.41], 0.36, 0.16, { pan, wet: 0.4 });
      this.hiss('grain', 'bandpass', 1900, 900, 0.8, 0.9, 0.24, { pan });
    }
  }

  /** Dry rails snapping: two sharp cracks, then boards dropping in the snow. */
  smash(side: number): void {
    this.last = 'smash';
    const pan = side * 0.4;
    for (const [delay, f, power] of [[0, 1500, 0.95], [0.045, 1050, 0.7]]) {
      this.hiss('white', 'bandpass', f * 1.8, f * 0.7, 1.3, power, 0.07, { delay, pan, attack: 0.001, wet: 0.5 });
      this.strike(f * 0.42, [1, 1.71, 2.56], 0.3, 0.12, { delay, pan, wet: 0.45 });
    }
    for (const [delay, f, p] of [[0.19, 330, -0.5], [0.31, 262, 0.4], [0.46, 390, 0.1]]) this.strike(f, [1, 1.58, 2.44], 0.12, 0.14, { delay, pan: p, wet: 0.4 });
  }

  branch(): void {
    this.last = 'branch';
    this.hiss('grain', 'bandpass', 2600, 900, 0.7, 0.9, 0.3);
    this.hiss('brown', 'lowpass', 1500, 240, 0.6, 1, 0.5, { delay: 0.04, attack: 0.03 });
  }

  crash(): void {
    this.last = 'crash';
    this.tone('sine', 112, 29, 1, 0.45, { wet: 0.25 });
    this.hiss('brown', 'lowpass', 1900, 110, 0.7, 1.7, 0.7, { wet: 0.35 });
    this.hiss('white', 'bandpass', 1100, 420, 0.7, 0.5, 0.12, { attack: 0.001, wet: 0.4 });
    this.hiss('grain', 'lowpass', 3000, 500, 0.5, 1.1, 0.8, { delay: 0.05, attack: 0.04 });
    // Skis and poles clattering, then the second bounce.
    for (const [delay, f, pan] of [[0.07, 640, -0.4], [0.16, 870, 0.5], [0.29, 520, 0.1]]) this.strike(f, [1, 1.58, 2.32], 0.12, 0.2, { delay, pan, wet: 0.4 });
    this.tone('sine', 84, 36, 0.55, 0.26, { delay: 0.24 });
  }

  /** Back on the skis: a short lift that says go. */
  recovered(): void {
    this.hiss('white', 'bandpass', 900, 2600, 1.1, 0.2, 0.2, { attack: 0.05 });
    this.tone('triangle', 220, 293.66, 0.07, 0.26, { attack: 0.02, wet: 0.5 });
  }

  start(): void {
    this.last = 'start';
    this.hiss('gust', 'bandpass', 300, 1700, 0.9, 0.7, 1.1, { attack: 0.45, wet: 0.3 });
    [146.83, 220, 329.63].forEach((f, i) => this.tone('triangle', f, f, 0.09, 1.9, { delay: i * 0.1, attack: 0.05, pan: (i - 1) * 0.5, wet: 0.9 }));
  }

  finish(): void {
    this.last = 'finish';
    this.hiss('white', 'highpass', 2600, 800, 0.5, 0.34, 1.5);
    this.hiss('grain', 'lowpass', 2600, 400, 0.5, 0.8, 1.2);
    [73.42, 146.83, 220, 293.66, 369.99, 440, 587.33].forEach((f, i) => this.tone('triangle', f, f, 0.12 - i * 0.008, 4.2, { delay: 0.3 + i * 0.1, attack: 0.2, pan: (i % 2 ? 1 : -1) * i * 0.1, wet: 0.9 }));
    // The boat in the fjord has seen you.
    for (const f of [110, 138.6]) this.tone('triangle', f, f * 0.995, 0.17, 1.5, { delay: 2.1, attack: 0.12, pan: 0.45, wet: 1.2 });
  }

  creak(level: number): void {
    this.tone('sawtooth', 70 + level * 60, 84 + level * 80, 0.022 + level * 0.014, 0.08, { quiet: true });
    this.hiss('grain', 'lowpass', 700 + level * 700, 500, 0.7, 0.16 + level * 0.2, 0.09, { quiet: true });
  }

  bell(): void {
    this.strike(523.25, [1, 2.38, 3.92], 0.05, 2.6, { pan: 0.5, wet: 1, quiet: true });
  }

  /** Pancake ice shifting: a low groan and a tick. */
  ice(): void {
    this.tone('sine', 210, 74, 0.09, 0.8, { attack: 0.03, pan: -0.6, wet: 1.2, quiet: true });
    this.hiss('grain', 'bandpass', 1700, 700, 1.4, 0.2, 0.2, { delay: 0.1, pan: -0.5, wet: 0.6, quiet: true });
  }
}
