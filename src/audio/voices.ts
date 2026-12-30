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

/** Fire-and-forget sounds. Every node disconnects itself; at most sixteen sound at once. */
export class OneShots {
  private live = new Set<{ stop: () => void }>();

  constructor(private ctx: AudioContext, private noise: AudioBuffer, private out: AudioNode) {}

  get count(): number { return this.live.size; }

  private play(src: AudioScheduledSourceNode, chain: AudioNode[], at: number, dur: number): void {
    if (this.live.size >= 16) this.live.values().next().value?.stop();
    let prev: AudioNode = src;
    for (const n of chain) { prev.connect(n); prev = n; }
    prev.connect(this.out);
    const free = () => { src.disconnect(); for (const n of chain) n.disconnect(); this.live.delete(entry); };
    const entry = { stop: () => { src.onended = null; try { src.stop(); } catch { /* not started yet */ } free(); } };
    this.live.add(entry);
    src.onended = free;
    src.start(at); src.stop(at + dur);
  }

  private grain(at: number, dur: number, type: BiquadFilterType, f: number, q: number, level: number, attack = 0.004): void {
    const { ctx } = this, s = ctx.createBufferSource(), g = gain(ctx, 0);
    s.buffer = this.noise; s.loop = true; s.loopStart = (f * 0.0013) % 3;
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(level, at + attack); g.gain.exponentialRampToValueAtTime(0.0008, at + dur);
    this.play(s, [filter(ctx, type, f, q), g], at, dur + 0.02);
  }

  private tone(at: number, f0: number, f1: number, dur: number, level: number, attack: number): void {
    const { ctx } = this, o = ctx.createOscillator(), g = gain(ctx, 0);
    o.frequency.setValueAtTime(f0, at); o.frequency.exponentialRampToValueAtTime(f1, at + Math.min(dur, 0.14));
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(level, at + attack); g.gain.exponentialRampToValueAtTime(0.0008, at + dur);
    this.play(o, [g], at, dur + 0.03);
  }

  /** Weight first, then the pack giving way, then thrown snow settling. */
  land(vn: number): void {
    const t = this.ctx.currentTime, k = Math.min(1, Math.max(0.12, vn / 11));
    this.tone(t, 84, 34, 0.24 + 0.22 * k, k * 0.95, 0.004);
    this.grain(t, 0.16 + 0.14 * k, 'lowpass', 230, 0.7, k * 1.7);
    this.grain(t + 0.014, 0.11, 'bandpass', 980, 0.8, k * 0.26);
    if (k > 0.3) this.grain(t + 0.05, 0.35 + 0.5 * k, 'highpass', 3200, 0.5, k * 0.10, 0.05);
  }

  /** Impact, a tumble of breaking crust, and the slide that follows. */
  crash(v: number): void {
    const t = this.ctx.currentTime, r = rngFor('crash', String(Math.floor(t * 10))), k = Math.min(1, Math.max(0.5, v / 16));
    this.tone(t, 70, 30, 0.42, 0.9 * k, 0.004);
    this.grain(t, 0.45, 'lowpass', 170, 0.7, 1.6 * k);
    for (let i = 0; i < 8; i++) this.grain(t + 0.015 + i * 0.075 + r() * 0.035, 0.055 + r() * 0.05, 'bandpass', 420 + r() * 1500, 1.3, 0.8 * k * (1 - i * 0.10));
    this.grain(t + 0.12, 1.1, 'bandpass', 620, 0.5, 0.26 * k, 0.12);
  }

  jump(): void { const t = this.ctx.currentTime; this.tone(t, 150, 78, 0.11, 0.26, 0.003); this.grain(t, 0.13, 'bandpass', 820, 0.8, 0.34); }

  /** One small wave under the pier planks. */
  lap(near: number, pan: number): void {
    const t = this.ctx.currentTime, k = 0.05 * near;
    this.grain(t, 0.7, 'bandpass', 420 + 160 * pan, 1.2, k, 0.16); this.grain(t + 0.22, 0.4, 'bandpass', 900 + 260 * pan, 1.8, k * 0.45, 0.07);
  }

  creak(): void { const t = this.ctx.currentTime; this.tone(t, 128, 104, 0.4, 0.014, 0.09); this.tone(t + 0.07, 247, 212, 0.3, 0.006, 0.08); }

  arrive(): void { const t = this.ctx.currentTime; this.tone(t, 196, 196, 6.2, 0.05, 1.2); this.tone(t + 0.25, 294, 294, 6, 0.05, 1.2); }

  stopAll(): void { for (const l of [...this.live]) l.stop(); }
}
