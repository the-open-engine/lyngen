import { pchip, smooth } from '../core/math';
import { makeNoise2 } from '../core/noise';
import { rngFor } from '../core/rng';

export interface Lip { d: number; x: number; w: number; h: number }
export interface Mountain {
  seed: string; top: number; village: { x: number; side: -1 | 1 }; lips: Lip[];
  height(x: number, z: number): number;                    // analytic; only the baker and the outer mesh call it
  lineX(d: number): number;                                // meandering centre of the main line
  halfWidth(d: number): number;                            // skiable half width of the bowl / couloir
}
export function makeMountain(seed: string): Mountain {
  const r = rngFor(seed, 'macro'), n = makeNoise2(rngFor(seed, 'noise')), j = (a: number) => (r() * 2 - 1) * a;
  const top = 950 + j(18);
  const profile = pchip(
    [-300, -60, -7, 5, 20, 60, 200, 420, 700, 950, 1180, 1350, 1450, 1530, 1580, 1622, 1645, 1700],
    [top - 330, top - 62, top - 0.6, top - 1.4, top - 12.5, top - 46, top - 155 + j(14), top - 325 + j(22),
     top - 512 + j(26), top - 664 + j(22), top - 794 + j(12), 76 + j(8), 33, 9.5, 3.2, 0, -2.2, -14]);
  const f1 = r() * 6.28, f2 = r() * 6.28, a1 = 55 + r() * 45, a2 = 18 + r() * 22, l1 = 620 + r() * 260, l2 = 300 + r() * 90;
  const lineX = (d: number) => smooth(40, 420, d) * (1 - smooth(1150, 1500, d))
    * (a1 * Math.sin((d / l1) * 6.283 + f1) + a2 * Math.sin((d / l2) * 6.283 + f2));
  const halfWidth = pchip([-300, 0, 250, 600, 900, 1180, 1400, 1600],
    [70, 62, 120 + j(15), 150 + j(25), 105 + j(20), 84 + j(14), 230, 520]);
  const wallL = 55 + r() * 45, wallR = 55 + r() * 45;
  const village = { x: j(55), side: (r() < 0.5 ? -1 : 1) as -1 | 1 };
  const lips: Lip[] = [];
  for (let d = 150 + r() * 40; d < 1290; ) {
    lips.push({ d, x: lineX(d) + j(22), w: 13 + r() * 9, h: 1.5 + r() * 1.3 }); d += 165 + r() * 85;
  }
  const height = (x: number, z: number): number => {
    const d = -z, w = halfWidth(d), u = x - lineX(d), au = Math.abs(u), ax = Math.abs(x);
    let y = profile(d + 14 * n(x / 140, 77.7) * smooth(1450, 1600, d));                    // wobbled shoreline
    const up = smooth(8, 80, d) * (1 - smooth(1430, 1580, d));                             // detail off at start + apron
    y += Math.exp(-(d * d) / 8100) * smooth(10, 60, ax)                                    // saw-toothed summit arete
       * (8 * n(x / 60, 3.3) + 16 * smooth(40, 220, ax) * n(x / 130, 9.1) - 22 * smooth(60, 420, ax));
    y += smooth(w * 0.8, w * 0.8 + 190, au) * (u < 0 ? wallL : wallR) * up * (1 - 0.35 * smooth(900, 1400, d));
    const off = smooth(w * 0.42, w * 1.05, au);                                            // 0 on line, 1 on walls
    const rib = 1 - Math.abs(n((x + 14 * n(x / 90 + 7, d / 120)) / 74, d / 330 + 31));     // gabbro ribs run downhill
    y += rib * rib * rib * 24 * off * up * (1 - 0.45 * smooth(700, 1200, d));
    y += smooth(0.42, 0.62, n(x / 46 + 90, d / 60 + 12)) * 9 * up * smooth(22, 55, au) * (1 - smooth(1000, 1250, d)); // outcrops
    y += up * (7 * n(x / 160, d / 190) * smooth(20, 240, d) + 2.2 * n(x / 52 + 5, d / 58) * smooth(10, 120, d)
       + 0.5 * n(x / 17, d / 21) * (0.2 + 0.8 * off));                                     // rolls, bumps, chop
    y -= 5 * (1 - smooth(0, w * 0.8, au)) * up;                                            // gully draws the eye and the skis
    for (const L of lips) {                                                                // 26 m ramp, 6 m drop
      const e = d - L.d, q = (x - L.x) / L.w;
      if (e > -30 && e < 9 && q * q < 4) y += L.h * (e < 0 ? smooth(-26, 0, e) : 1 - smooth(0, 6, e)) * Math.exp(-q * q * q * q);
    }
    return y;
  };
  return { seed, top, village, lips, height, lineX, halfWidth };
}
