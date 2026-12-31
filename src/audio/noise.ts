/** Looping noise beds, generated once per context. */
export interface NoiseBank { white: AudioBuffer; pink: AudioBuffer; brown: AudioBuffer }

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
  };
}
