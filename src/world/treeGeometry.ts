import { IcosahedronGeometry, Vector3, type BufferGeometry } from 'three';
import { smooth } from '../core/math';
import { mulberry32 } from '../core/rng';
import { GeoBuilder, vec, type Rgb } from './geoBuilder';

const TRUNK: Rgb = [0.022, 0.019, 0.020];
const BARK: Rgb = [0.34, 0.36, 0.40], TWIG: Rgb = [0.105, 0.112, 0.140], RIME: Rgb = [0.40, 0.47, 0.58], STONE: Rgb = [0.034, 0.046, 0.074];

/** How much detail an instance carries: 0 beside the piste, 1 middle distance, 2 far slope, 3 a fleck on the horizon. */
export type Detail = 0 | 1 | 2 | 3;

/**
 * Unit-height spruce: tiers of drooping boughs, each tier one pleated skirt with a long tip and a notch per bough.
 * Normals follow the cone, so the tree shades as one soft volume; the shader lays the same load of snow on every tier
 * at every detail level and frays the hem into needles up close.
 */
export function spruceGeometry(detail: Detail): BufferGeometry {
  const g = new GeoBuilder(), r = mulberry32(11), tiers = [11, 8, 5, 3][detail], boughs = [10, 8, 6, 5][detail], fine = detail === 0;
  if (detail < 2) g.limb(vec(0, -0.05, 0), vec(0, 0.2, 0), 0.020, 0.014, 5, TRUNK, undefined, false);
  const TAU = Math.PI * 2, n = (a: number, up: number) => vec(Math.cos(a), up, -Math.sin(a)).normalize(), at = (a: number, q: number, y: number) => vec(Math.cos(a) * q, y, -Math.sin(a) * q);
  for (let t = 0; t < tiers; t++) {
    const f = t / (tiers - 1), y = 0.10 + 0.78 * Math.pow(f, 0.94), step = 0.86 / tiers, rad = 0.200 * Math.pow(1 - f, 0.86) + 0.020;
    const crown = Math.min(1, y + step * 1.55 + 0.035), core = t === tiers - 1 ? 0 : rad * 0.10, off = r() * TAU, seed = r(), c = (a: number): Rgb => [a / TAU, seed, 0];
    const tip = Array.from({ length: boughs }, () => ({ reach: rad * (0.80 + 0.42 * r()), drop: 0.016 + 0.036 * r() * (1 - f * 0.6), turn: (r() - 0.5) * 0.34 }));
    for (let k = 0; k < boughs; k++) {
      const { reach, drop, turn } = tip[k], wide = TAU / boughs, a0 = off + k * wide, a1 = a0 + wide, m = a0 + wide * (0.5 + turn);
      const T0 = at(a0, core, crown), T1 = at(a1, core, crown), N0 = at(a0, rad * 0.60, y + 0.014), N1 = at(a1, rad * 0.60, y + 0.014), P = at(m, reach, y - drop);
      const nt0 = n(a0, 0.75), nt1 = n(a1, 0.75), nn0 = n(a0 + 0.22, 0.42), nn1 = n(a1 - 0.22, 0.42), np = n(m, 0.72), ct: [Rgb, Rgb] = [c(a0), c(a1)], cm = c(m);
      if (fine) {
        // A rounded back on each bough: the load bulges before it droops.
        const B = at(m, reach * 0.60, (crown + y) * 0.5 - drop * 0.2 + 0.006), nb = n(m, 1.15);
        g.paint([T0, B, T1], [nt0, nb, nt1], [ct[0], cm, ct[1]], [1, 1.5, 1]);
        g.paint([T0, N0, B], [nt0, nn0, nb], [ct[0], ct[0], cm], [1, 1.86, 1.5]); g.paint([T1, B, N1], [nt1, nb, nn1], [ct[1], cm, ct[1]], [1, 1.5, 1.86]);
        g.paint([N0, P, B], [nn0, np, nb], [ct[0], cm, cm], [1.86, 2, 1.5]); g.paint([B, P, N1], [nb, np, nn1], [cm, cm, ct[1]], [1.5, 2, 1.86]);
      } else if (detail < 3) {
        g.paint([T0, P, T1], [nt0, np, nt1], [ct[0], cm, ct[1]], [1, 2, 1]);
        g.paint([T0, N0, P], [nt0, nn0, np], [ct[0], ct[0], cm], [1, 1.86, 2]); g.paint([T1, P, N1], [nt1, np, nn1], [ct[1], cm, ct[1]], [1, 2, 1.86]);
      } else {
        const A = at(a0, rad * (k % 2 ? 1.05 : 0.82), y - 0.02), Z = at(a1, rad * ((k + 1) % boughs % 2 ? 1.05 : 0.82), y - 0.02);
        g.paint([vec(0, crown, 0), A, Z], [np, nt0, nt1], [cm, ct[0], ct[1]], [1, 2, 2]);
      }
      if (detail < 2) { const hub = vec(0, y + 0.03, 0), dn = vec(0, -1, 0), q: [number, number, number] = [1.95, 1.95, 1.95]; g.paint([hub, P, N0], [dn, dn, dn], [cm, cm, cm], q); g.paint([hub, N1, P], [dn, dn, dn], [cm, cm, cm], q); }
    }
  }
  return g.build();
}

/** Unit-height winter birch: a leaning pale trunk and a fan of rimed twigs. */
export function birchGeometry(detail: Detail): BufferGeometry {
  const g = new GeoBuilder(), r = mulberry32(21), near = detail === 0, bend = (y: number) => vec(0.07 * Math.sin(y * 2.6), y, 0.05 * Math.sin(y * 3.7 + 0.6) - 0.028);
  const segs = near ? 5 : 2, sides = near ? 7 : 3;
  for (let i = 0; i < segs; i++) {
    const a = i / segs, b = (i + 1) / segs;
    g.limb(bend(a), bend(b), 0.021 * (1 - a * 0.88), 0.021 * (1 - b * 0.88), sides, BARK, undefined, false);
  }
  const count = near ? 17 : 9;
  for (let i = 0; i < count; i++) {
    const f = i / count, root = bend(0.24 + 0.68 * f), a = i * 2.4 + r(), len = (0.36 - 0.22 * f) * (0.8 + r() * 0.4);
    const elbow = root.clone().add(vec(Math.cos(a) * len * 0.5, len * 0.40, Math.sin(a) * len * 0.5));
    const tip = elbow.clone().add(vec(Math.cos(a + 0.3) * len * 0.34, len * 0.55, Math.sin(a + 0.3) * len * 0.34));
    if (!near) { g.limb(root, tip, 0.007, 0.002, 3, TWIG, undefined, false); continue; }
    g.limb(root, elbow, 0.0062, 0.0040, 4, TWIG, undefined, false); g.limb(elbow, tip, 0.0040, 0.0010, 3, RIME, undefined, false);
    for (const [q, turn, l] of [[0, -0.95, 0.36], [0, 1.15, 0.28], [0.5, -0.7, 0.24], [0.35, 0.8, 0.22]] as const) {
      const from = elbow.clone().lerp(tip, q), to = from.clone().add(vec(Math.cos(a + turn) * len * l, len * l * 0.85, Math.sin(a + turn) * len * l));
      g.limb(from, to, 0.0024, 0.0007, 3, RIME, undefined, false);
    }
  }
  return g.build();
}

/**
 * Unit-radius boulder standing on its own patch of drifted snow, local +y along the slope normal. The stone is a sphere
 * with fracture planes sliced off; above the shoulder the planes give way to a rounded pillow of snow that swells past
 * the rock. aCol.a is the share of snow, which the shader breaks up with the same grain as the ground.
 */
export function boulderGeometry(detail: Detail): BufferGeometry {
  const src = new IcosahedronGeometry(1, detail === 0 ? 9 : detail === 1 ? 3 : 1), p = src.getAttribute('position'), g = new GeoBuilder(), r = mulberry32(5);
  const cuts = Array.from({ length: 13 }, () => ({ n: new Vector3(r() * 2 - 1, r() * 1.4 - 0.75, r() * 2 - 1).normalize(), d: 0.62 + 0.26 * r() }));
  const snowy = (v: Vector3) => smooth(0.24, 0.66, v.y + 0.16 * Math.sin(v.x * 4.1 + 1.3) * Math.cos(v.z * 3.7) + 0.07 * Math.sin(v.x * 9 + v.z * 11));
  const shape = (d: Vector3) => {
    const v = d.clone().normalize();
    let k = 1.0 + 0.05 * Math.sin(v.x * 5.1 + v.y * 3.3) * Math.cos(v.z * 4.3 + v.x);
    for (const c of cuts) { const q = v.dot(c.n); if (q > 0.05) k = Math.min(k, c.d / q); }
    k += 0.022 * Math.sin(v.x * 17 + v.z * 13) * Math.cos(v.y * 15);
    const s = snowy(v), pillow = 0.90 + 0.05 * Math.sin(v.x * 2.7 + 0.6) + 0.04 * Math.cos(v.z * 3.1);
    k += (Math.max(k, pillow) + 0.035 - k) * s;
    return vec(v.x * k * 1.04, v.y * k * 0.74, v.z * k * 1.12);
  };
  const e = 0.045, U = new Vector3(), W = new Vector3();
  const normal = (d: Vector3) => {
    const v = d.clone().normalize(); U.set(0, 1, 0); if (Math.abs(v.y) > 0.8) U.set(1, 0, 0);
    U.cross(v).normalize(); W.crossVectors(v, U);
    const a = shape(v.clone().addScaledVector(U, e)).sub(shape(v.clone().addScaledVector(U, -e))), b = shape(v.clone().addScaledVector(W, e)).sub(shape(v.clone().addScaledVector(W, -e)));
    return a.cross(b).normalize();
  };
  for (let i = 0; i < p.count; i += 3) {
    const d = [0, 1, 2].map(q => new Vector3().fromBufferAttribute(p, i + q)), P = d.map(shape);
    if (Math.max(P[0].y, P[1].y, P[2].y) < -0.30) continue;                                      // buried
    g.paint([P[0], P[1], P[2]], [normal(d[0]), normal(d[1]), normal(d[2])], [STONE, STONE, STONE], [snowy(d[0]), snowy(d[1]), snowy(d[2])]);
  }
  src.dispose();
  // The drift: banked against the stone, longest downwind, feathering out below the surface of the slope.
  const around = [28, 16, 9][detail] ?? 9, rows: [number, number][] = detail < 2 ? [[0.70, 0.17], [1.02, 0.07], [1.30, -0.02], [1.75, -0.09], [2.2, -0.24]] : [[0.70, 0.22], [1.25, 0.0], [2.1, -0.24]];
  const drift = (a: number, i: number) => { const lee = 0.5 + 0.5 * Math.cos(a - 0.6), [q, y] = rows[i], w = q * (1 + 0.28 * lee * (q - 0.7) + 0.05 * Math.sin(a * 5)); return vec(Math.cos(a) * w * 1.02, y + 0.13 * lee * smooth(2.0, 0.8, q) + 0.025 * Math.sin(a * 3 + 1), -Math.sin(a) * w * 1.08); };
  const dn = (a: number, i: number) => { const u = drift(a, Math.min(i + 1, rows.length - 1)).sub(drift(a, Math.max(i - 1, 0))), t = drift(a + 0.1, i).sub(drift(a - 0.1, i)); return u.cross(t).normalize().lerp(vec(0, 1, 0), 0.25 + 0.75 * (i / (rows.length - 1))).normalize(); };
  for (let k = 0; k < around; k++) for (let i = 0; i < rows.length - 1; i++) {
    const a = (k / around) * 6.28318, b = ((k + 1) / around) * 6.28318, A = drift(a, i), B = drift(a, i + 1), C = drift(b, i + 1), D = drift(b, i), col = [STONE, STONE, STONE] as const, full = [1.6, 1.6, 1.6] as const;
    g.paint([A, B, C], [dn(a, i), dn(a, i + 1), dn(b, i + 1)], col, full); g.paint([A, C, D], [dn(a, i), dn(b, i + 1), dn(b, i)], col, full);
  }
  return g.build();
}
