import { rngFor } from '../core/rng';

/** 4 s of seeded white noise shared by every voice. */
export function noiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  const n = ctx.sampleRate * 4, b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0), r = rngFor('lyngen', 'noise');
  for (let i = 0; i < n; i++) d[i] = r() * 2 - 1;
  return b;
}

export const filter = (ctx: AudioContext, type: BiquadFilterType, f: number, q = 0.7): BiquadFilterNode => {
  const n = ctx.createBiquadFilter();
  n.type = type; n.frequency.value = f; n.Q.value = q;
  return n;
};

export const gain = (ctx: AudioContext, v: number): GainNode => { const g = ctx.createGain(); g.gain.value = v; return g; };

interface GrainSpec { at: number; dur: number; type: BiquadFilterType; f: number; q: number; level: number; attack?: number }
interface ToneSpec { at: number; f0: number; f1: number; dur: number; level: number; attack: number }

/** Fire-and-forget sounds. Every node disconnects itself; at most eight sound at once. */
export class OneShots {
  private live = new Set<{ stop: () => void }>();

  constructor(private ctx: AudioContext, private noise: AudioBuffer, private out: AudioNode) {}

  get count(): number { return this.live.size; }

  private play(src: AudioScheduledSourceNode, chain: AudioNode[], at: number, dur: number): void {
    if (this.live.size >= 8) this.live.values().next().value?.stop();
    let prev: AudioNode = src;
    for (const n of chain) { prev.connect(n); prev = n; }
    prev.connect(this.out);
    const free = () => { src.disconnect(); for (const n of chain) n.disconnect(); this.live.delete(entry); };
    const entry = { stop: () => { src.onended = null; try { src.stop(); } catch {} free(); } };
    this.live.add(entry);
    src.onended = free;
    src.start(at); src.stop(at + dur);
  }

  private grain(spec: GrainSpec): void {
    const { at, dur, type, f, q, level, attack = 0.004 } = spec;
    const { ctx } = this, s = ctx.createBufferSource(), g = gain(ctx, 0);
    s.buffer = this.noise; s.loop = true; s.loopStart = (f * 0.0013) % 3;
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(level, at + attack); g.gain.exponentialRampToValueAtTime(0.0008, at + dur);
    this.play(s, [filter(ctx, type, f, q), g], at, dur + 0.02);
  }

  private tone(spec: ToneSpec): void {
    const { at, f0, f1, dur, level, attack } = spec;
    const { ctx } = this, o = ctx.createOscillator(), g = gain(ctx, 0);
    o.frequency.setValueAtTime(f0, at); o.frequency.exponentialRampToValueAtTime(f1, at + Math.min(dur, 0.14));
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(level, at + attack); g.gain.exponentialRampToValueAtTime(0.0008, at + dur);
    this.play(o, [g], at, dur + 0.03);
  }

  land(vn: number): void {
    const t = this.ctx.currentTime, k = Math.min(0.9, Math.max(0.12, vn / 11));
    this.tone({ at: t, f0: 92, f1: 44, dur: 0.2, level: k * 0.8, attack: 0.005 });
    this.grain({ at: t, dur: 0.18, type: 'lowpass', f: 260, q: 0.6, level: k * 1.5 });
    this.grain({ at: t + 0.012, dur: 0.1, type: 'bandpass', f: 1100, q: 0.8, level: k * 0.22 });
  }

  crash(): void {
    const t = this.ctx.currentTime, r = rngFor('crash', String(Math.floor(t * 10)));
    this.grain({ at: t, dur: 0.42, type: 'lowpass', f: 180, q: 0.7, level: 1.6 });
    for (let i = 0; i < 6; i++) {
      this.grain({ at: t + 0.02 + i * 0.085 + r() * 0.03, dur: 0.06 + r() * 0.04, type: 'bandpass', f: 500 + r() * 1200, q: 1.1, level: 0.75 * (1 - i * 0.12) });
    }
  }

  jump(): void { this.grain({ at: this.ctx.currentTime, dur: 0.12, type: 'bandpass', f: 760, q: 0.7, level: 0.28 }); }

  creak(): void {
    const t = this.ctx.currentTime;
    this.tone({ at: t, f0: 128, f1: 104, dur: 0.4, level: 0.014, attack: 0.09 });
    this.tone({ at: t + 0.07, f0: 247, f1: 212, dur: 0.3, level: 0.006, attack: 0.08 });
  }

  arrive(): void {
    const t = this.ctx.currentTime;
    this.tone({ at: t, f0: 196, f1: 196, dur: 6.2, level: 0.05, attack: 1.2 });
    this.tone({ at: t + 0.25, f0: 294, f1: 294, dur: 6, level: 0.05, attack: 1.2 });
  }

  stopAll(): void { for (const l of [...this.live]) l.stop(); }
}
