import { clamp } from '../core/math.ts';
import type { NoiseBank } from './noise.ts';

const MAX_VOICES = 12;
/** D pentatonic, used by surges as the multiplier climbs. */
const SCALE = [293.66, 329.63, 369.99, 440, 493.88, 587.33];

/** Short synthesised one-shots. Each voice disconnects itself when it ends. */
export class Transients {
  last: string | null = null;
  private voices = 0;
  private readonly ctx: AudioContext;
  private readonly bank: NoiseBank;
  private readonly out: AudioNode;

  constructor(ctx: AudioContext, bank: NoiseBank, out: AudioNode) {
    this.ctx = ctx;
    this.bank = bank;
    this.out = out;
  }

  private voice(src: AudioScheduledSourceNode, chain: AudioNode[], dur: number, delay = 0): void {
    if (this.voices >= MAX_VOICES) return;
    this.voices++;
    let node: AudioNode = src;
    for (const c of chain) {
      node.connect(c);
      node = c;
    }
    node.connect(this.out);
    const t = this.ctx.currentTime + delay;
    src.start(t);
    src.stop(t + dur + 0.03);
    src.onended = () => {
      this.voices--;
      src.disconnect();
      for (const c of chain) c.disconnect();
    };
  }

  private env(peak: number, attack: number, dur: number, delay = 0): GainNode {
    const g = this.ctx.createGain();
    const t = this.ctx.currentTime + delay;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    return g;
  }

  private tone(type: OscillatorType, f0: number, f1: number, peak: number, dur: number, delay = 0, attack = 0.004): void {
    const o = this.ctx.createOscillator();
    o.type = type;
    const t = this.ctx.currentTime + delay;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    this.voice(o, [this.env(peak, attack, dur, delay)], dur, delay);
  }

  private hiss(kind: keyof NoiseBank, type: BiquadFilterType, f0: number, f1: number, q: number, peak: number, dur: number, pan = 0, attack = 0.005): void {
    const s = this.ctx.createBufferSource();
    s.buffer = this.bank[kind];
    s.loop = true;
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    const t = this.ctx.currentTime;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const p = this.ctx.createStereoPanner();
    p.pan.value = clamp(pan, -1, 1);
    this.voice(s, [f, this.env(peak, attack, dur), p], dur);
  }

  edgeSet(side: number, speed: number): void {
    this.last = 'edge';
    this.hiss('white', 'bandpass', 1500, 2600, 1.4, 0.1 + clamp(speed / 200, 0, 0.12), 0.09, side * 0.5, 0.002);
  }

  rebound(side: number): void {
    this.last = 'rebound';
    this.hiss('white', 'bandpass', 1400, 2700, 2, 0.4, 0.14, side * 0.6, 0.002);
    this.tone('sine', 150, 78, 0.22, 0.12);
  }

  pop(strength: number): void {
    this.last = 'pop';
    this.hiss('white', 'bandpass', 700, 2600, 0.9, 0.2, 0.13);
    this.tone('sine', 128, 74, 0.2 + strength * 0.035, 0.13);
  }

  land(impact: number, stomp: boolean, clean: boolean): void {
    this.last = stomp ? 'stomp' : clean ? 'landing' : 'landing_rough';
    const k = clamp(impact / 15, 0.2, 1);
    this.tone('sine', 110, 44, 0.65 * k, 0.2);
    this.hiss('brown', 'lowpass', 900, 160, 0.6, 1.1 * k, 0.36);
    if (stomp) this.tone('sine', 62, 38, 0.55 * k, 0.3);
    if (!clean) this.hiss('white', 'highpass', 1500, 900, 0.6, 0.22, 0.34);
  }

  whoosh(side: number, double: boolean): void {
    this.last = double ? 'thread' : 'near_miss';
    this.hiss('pink', 'bandpass', 1500, 420, 1.6, 1.1, 0.3, side * 0.85, 0.05);
    if (double) this.hiss('pink', 'bandpass', 1900, 500, 1.8, 0.9, 0.36, -side * 0.85, 0.12);
  }

  surge(multiplier: number): void {
    const f = SCALE[clamp(multiplier - 1, 0, 4)];
    this.tone('triangle', f, f, 0.085, 0.3);
    this.tone('triangle', f * 4 / 3, f * 4 / 3, 0.085, 0.45, 0.085);
  }

  line(): void {
    this.last = 'line';
    [293.66, 440, 587.33, 880].forEach((f, i) => this.tone('triangle', f, f, 0.1, 0.6, i * 0.07));
  }

  glance(kind: string, side: number): void {
    this.last = 'glance';
    if (kind === 'rock') this.hiss('white', 'bandpass', 2400, 1300, 3, 0.55, 0.12, side * 0.7, 0.001);
    else this.tone('square', 210, 105, 0.16, 0.08);
    this.tone('sine', 150, 70, 0.3, 0.12);
  }

  branch(): void {
    this.last = 'branch';
    this.hiss('brown', 'lowpass', 1400, 300, 0.6, 0.7, 0.32);
  }

  crash(): void {
    this.last = 'crash';
    this.tone('sine', 95, 34, 0.85, 0.34);
    this.hiss('brown', 'lowpass', 1600, 140, 0.7, 1.3, 0.5);
  }

  finish(): void {
    this.last = 'finish';
    this.hiss('white', 'highpass', 2600, 900, 0.5, 0.3, 1.4);
    [146.83, 220, 293.66, 369.99, 440].forEach((f, i) => this.tone('triangle', f, f, 0.1, 3.4, 0.35 + i * 0.09, 0.25));
  }

  creak(level: number): void {
    this.tone('sawtooth', 70 + level * 60, 80 + level * 75, 0.018, 0.07);
  }

  bell(): void {
    this.tone('sine', 523.25, 521, 0.035, 2.4, 0, 0.01);
    this.tone('sine', 1244, 1240, 0.012, 1.4, 0, 0.01);
  }
}
