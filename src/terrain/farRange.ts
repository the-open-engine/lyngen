import { clamp } from '../core/math';
import { makeNoise2 } from '../core/noise';
import { rngFor } from '../core/rng';

/** Peaks across the fjord. Mesh: polar grid about (0,-800), azimuth +-135 deg x 240, radius 2400..7600 x 40 (t^1.25). */
export function makeFarHeight(seed: string): (x: number, z: number) => number {
  const n = makeNoise2(rngFor(seed, 'far'));
  return (x, z) => {
    const D = Math.hypot(x, z + 800), az = Math.atan2(x, -(z + 800));
    let a = 0, w = 1, f = 1 / 2300, p = 1;
    for (let o = 0; o < 6; o++) {                          // ridged multifractal: sharp aretes, smooth bowls
      let v = 1 - Math.abs(n(x * f + o * 17, z * f)); v *= v; a += v * w * p; p = Math.min(1, v * 1.25); w *= 0.42; f *= 2.1;
    }
    const rise = clamp((D - (3000 + 500 * n(az * 2, 5))) / 1500, 0, 1);
    const gap = 1 - 0.75 * Math.exp(-((az - 0.18) ** 2) / 0.012);                          // fjord mouth: a breath of open horizon
    return -20 + rise ** 0.75 * (a * 900 - 330) * gap + rise * 60;
  };
}
