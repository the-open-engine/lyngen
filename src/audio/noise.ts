/** Looping noise beds, generated once per context. `grain` is broken crust, `gust` is wind that already swells and tears. */
export interface NoiseBank { white: AudioBuffer; pink: AudioBuffer; brown: AudioBuffer; grain: AudioBuffer; gust: AudioBuffer }

export function makeNoiseBank(ctx: BaseAudioContext): NoiseBank {
  const len = Math.floor(ctx.sampleRate * 3);
  const make = (fill: (out: Float32Array, rnd: () => number) => void): AudioBuffer => {
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    let seed = 22222;
    fill(buffer.getChannelData(0), () => {
      seed = (Math.imul(seed, 196314165) + 907633515) | 0;
      return seed / 2147483648;
    });
    return buffer;
  };
  /** Crossfade the ends so the loop has no click. */
  const seal = (o: Float32Array): void => {
    const n = 2048;
    for (let i = 0; i < n; i++) {
      const t = i / n;
      o[len - n + i] = o[len - n + i] * (1 - t) + o[i] * t;
    }
  };
  return {
    white: make((o, r) => {
      for (let i = 0; i < len; i++) o[i] = r() * 0.8;
    }),
    pink: make((o, r) => {
      let a = 0, b = 0, c = 0;
      for (let i = 0; i < len; i++) {
        const w = r();
        a = 0.99765 * a + w * 0.099046;
        b = 0.963 * b + w * 0.2965164;
        c = 0.57 * c + w * 1.0526913;
        o[i] = (a + b + c + w * 0.1848) * 0.16;
      }
      seal(o);
    }),
    brown: make((o, r) => {
      let a = 0;
      for (let i = 0; i < len; i++) {
        a = (a + 0.02 * r()) / 1.02;
        o[i] = a * 3.4;
      }
      seal(o);
    }),
    grain: make((o, r) => {
      // Sparse cracks of many sizes, each ringing for a few samples.
      let ring = 0;
      let env = 0;
      for (let i = 0; i < len; i++) {
        const w = r();
        if (Math.abs(w) > 0.986) env = Math.max(env, 0.25 + Math.abs(r()) * 0.75);
        env *= 0.988;
        ring = ring * 0.35 + r() * env;
        o[i] = clampUnit(ring * 1.25);
      }
      seal(o);
    }),
    gust: make((o, r) => {
      let a = 0, b = 0, tear = 0, goal = 0;
      const hold = Math.floor(ctx.sampleRate * 0.07);
      for (let i = 0; i < len; i++) {
        if (i % hold === 0) goal = Math.pow(Math.abs(r()), 1.4);
        tear += (goal - tear) * (24 / ctx.sampleRate);
        const w = r();
        a = 0.985 * a + w * 0.12;
        b = 0.86 * b + w * 0.3;
        o[i] = (a * 0.6 + b * 0.5) * (0.22 + tear * 1.5);
      }
      seal(o);
    }),
  };
}

const clampUnit = (v: number): number => Math.max(-1, Math.min(1, v));

/** The valley answering: a dark, wide tail with two late returns off the far walls. */
export function makeValley(ctx: BaseAudioContext): AudioBuffer {
  const rate = ctx.sampleRate;
  const len = Math.floor(rate * 2.9);
  const buffer = ctx.createBuffer(2, len, rate);
  let seed = 9091;
  for (let c = 0; c < 2; c++) {
    const o = buffer.getChannelData(c);
    const walls = [0.29 + c * 0.05, 0.66 - c * 0.06];
    let low = 0;
    for (let i = 0; i < len; i++) {
      seed = (Math.imul(seed, 196314165) + 907633515) | 0;
      const t = i / rate;
      let e = Math.exp(-t * 2.5) * Math.min(1, t * 60) * 0.55;
      for (const w of walls) if (t > w) e += Math.exp(-(t - w) * 9) * (0.55 - w * 0.4) * Math.min(1, (t - w) * 120);
      // Air eats the top end as the tail grows older.
      const k = 0.5 * Math.exp(-t * 2.2) + 0.05;
      low += ((seed / 2147483648) * e - low) * k;
      o[i] = low;
    }
  }
  return buffer;
}
