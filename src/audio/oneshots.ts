/** D E F# A B, rising an octave at a time. */
const SCALE = [587.33, 659.25, 739.99, 880, 987.77] as const;

/** Short events. Every node chain frees itself when its source ends. */
export class OneShots {
  private readonly ctx: AudioContext;
  private readonly out: AudioNode;
  private readonly space: AudioNode;
  private readonly noise: AudioBuffer;
  private turn = 0;

  constructor(ctx: AudioContext, out: AudioNode, space: AudioNode, noise: AudioBuffer) {
    this.ctx = ctx;
    this.out = out;
    this.space = space;
    this.noise = noise;
  }

  private tone(type: OscillatorType, f0: number, f1: number, dur: number, level: number, delay = 0, wet = false): void {
    const t = this.ctx.currentTime + delay;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(level, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.out);
    if (wet) g.connect(this.space);
    o.start(t);
    o.stop(t + dur + 0.02);
    o.onended = () => {
      o.disconnect();
      g.disconnect();
    };
  }

  private puff(type: BiquadFilterType, f0: number, f1: number, q: number, dur: number, level: number, pan = 0, delay = 0): void {
    const t = this.ctx.currentTime + delay;
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise;
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(level, t + Math.min(0.03, dur * 0.25));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const p = this.ctx.createStereoPanner();
    p.pan.value = pan;
    s.connect(f).connect(g).connect(p).connect(this.out);
    this.turn = (this.turn + 0.73) % 3;
    s.start(t, this.turn);
    s.stop(t + dur + 0.02);
    s.onended = () => {
      s.disconnect();
      f.disconnect();
      g.disconnect();
      p.disconnect();
    };
  }

  pop(clean: boolean): void {
    this.tone('sine', 80, clean ? 190 : 160, 0.13, 0.42);
    this.puff('highpass', 1800, 3200, 0.7, 0.09, clean ? 0.3 : 0.2);
  }

  land(impact: number): void {
    const k = Math.min(1, impact / 12);
    this.tone('sine', 92, 52, 0.18 + 0.16 * k, 0.25 + 0.55 * k);
    this.puff('lowpass', 1500 + 900 * k, 240, 0.4, 0.26 + 0.3 * k, 0.22 + 0.42 * k);
  }

  /** Steel setting into snow at the top of a turn. */
  bite(side: number, k: number): void {
    this.puff('bandpass', 1500 + 1700 * k, 3600 + 900 * k, 1.6, 0.13, 0.10 + 0.22 * k, side * 0.5);
    this.puff('lowpass', 420, 160, 0.6, 0.16, 0.10 + 0.16 * k, side * 0.3);
  }

  /** A halyard against a mast somewhere down at the pier. */
  tink(level: number): void {
    const f = 2350 + (this.turn * 190) % 400;
    this.tone('sine', f, f * 0.998, 0.5, 0.05 * level * 4, 0, true);
    this.tone('sine', f * 2.71, f * 2.7, 0.16, 0.02 * level * 4, 0, true);
    if (this.turn > 1.6) this.tone('sine', f * 1.01, f, 0.4, 0.03 * level * 4, 0.21, true);
    this.turn = (this.turn + 0.41) % 3;
  }

  brush(side: number): void {
    this.puff('bandpass', 3400, 1300, 1.1, 0.26, 0.34, side * 0.7);
  }

  glance(strength: number): void {
    this.tone('triangle', 185, 120, 0.12, 0.35 + 0.3 * strength);
    this.puff('bandpass', 900, 380, 1.4, 0.2, 0.32);
  }

  tumble(): void {
    [0, 0.19, 0.4].forEach((d, i) => {
      this.tone('sine', 78 - i * 8, 44, 0.2, 0.6 - i * 0.14, d);
      this.puff('lowpass', 900, 200, 0.5, 0.24, 0.42 - i * 0.1, i % 2 ? 0.3 : -0.3, d);
    });
  }

  bell(index: number): void {
    const f = SCALE[index % 5] * (index >= 10 ? 2 : index >= 5 ? 1.5 : 1);
    const t = this.ctx.currentTime;
    const car = this.ctx.createOscillator();
    const mod = this.ctx.createOscillator();
    const dep = this.ctx.createGain();
    const g = this.ctx.createGain();
    car.frequency.value = f;
    mod.frequency.value = f * 2.76;
    dep.gain.setValueAtTime(f * 1.3, t);
    dep.gain.exponentialRampToValueAtTime(1, t + 0.7);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.2, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.9);
    mod.connect(dep).connect(car.frequency);
    car.connect(g).connect(this.out);
    g.connect(this.space);
    car.start(t);
    mod.start(t);
    car.stop(t + 2);
    mod.stop(t + 2);
    car.onended = () => {
      car.disconnect();
      mod.disconnect();
      dep.disconnect();
      g.disconnect();
    };
  }

  finish(): void {
    [293.66, 369.99, 440, 587.33].forEach((f, i) => this.tone('sine', f, f * 1.001, 2.6, 0.13, 0.15 + i * 0.16, true));
  }
}
