import { IcosahedronGeometry, Vector3, type BufferGeometry } from 'three';
import { mulberry32, type Rng } from '../core/rng';
import { GeoBuilder, vec, type Rgb } from './geoBuilder';

const NEEDLE: Rgb = [0.0103, 0.0232, 0.0194], NEEDLE_DEEP: Rgb = [0.005, 0.0115, 0.0115], TRUNK: Rgb = [0.022, 0.019, 0.02];
const BARK: Rgb = [0.16, 0.17, 0.19], TWIG: Rgb = [0.045, 0.045, 0.058], GABBRO: Rgb = [0.045, 0.058, 0.09];

function buildTierRings(r: Rng, sides: number, near: boolean, spec: { hem: number; apexY: number; rad: number }): { mid: Vector3[]; low: Vector3[] } {
  const off = r() * 6.28, mid: Vector3[] = [], low: Vector3[] = [];
  for (let k = 0; k < sides; k++) {
    const a = off + (k / sides) * 6.2832, q = near ? 0.72 + 0.42 * r() : 1, droop = near ? (r() - 0.35) * 0.05 : 0;
    mid.push(vec(Math.cos(a) * spec.rad * 0.5, spec.hem + (spec.apexY - spec.hem) * 0.42, -Math.sin(a) * spec.rad * 0.5));
    low.push(vec(Math.cos(a) * spec.rad * q, spec.hem - droop, -Math.sin(a) * spec.rad * q));
  }
  return { mid, low };
}

function addSpruceTier(g: GeoBuilder, r: Rng, t: number, tiers: number, near: boolean): void {
  const sides = near ? 11 : 6, f = t / tiers;
  const top = near ? 0.36 + 0.16 * t + (t === tiers - 1 ? 0 : 0.03) : 0.62 + 0.38 * t;
  const hem = near ? 0.1 + 0.165 * f * tiers : 0.1 + 0.32 * t;
  const rad = (near ? 0.225 : 0.21) * Math.pow(1 - f, 0.8) + 0.02;
  const apex = vec(0, Math.min(1, top), 0);
  const { mid, low } = buildTierRings(r, sides, near, { hem, apexY: apex.y, rad });
  for (let k = 0; k < sides; k++) {
    const n = (k + 1) % sides;
    if (near) { g.tri(apex, mid[k], mid[n], NEEDLE); g.quad(mid[k], low[k], low[n], mid[n], NEEDLE); }
    else g.tri(apex, low[k], low[n], NEEDLE);
    g.tri(vec(0, hem + 0.05, 0), low[n], low[k], NEEDLE_DEEP);
  }
}

/** Unit-height spruce: stacked drooping skirts with irregular scalloped hems. */
export function spruceGeometry(near: boolean): BufferGeometry {
  const g = new GeoBuilder(), r = mulberry32(near ? 11 : 12), tiers = near ? 5 : 2;
  if (near) g.limb({ a: vec(0, 0, 0), b: vec(0, 0.2, 0), ra: 0.022, rb: 0.016, sides: 4, col: TRUNK, cap: false });
  for (let t = 0; t < tiers; t++) addSpruceTier(g, r, t, tiers, near);
  return g.build();
}

/** Unit-height winter birch: one bent trunk and upswept bare branches. */
export function birchGeometry(near: boolean): BufferGeometry {
  const g = new GeoBuilder(), r = mulberry32(21), bend = (y: number) => vec(0.07 * Math.sin(y * 2.6), y, 0.05 * Math.sin(y * 3.7 + 0.6) - 0.028);
  const segs = near ? 4 : 1, sides = near ? 4 : 3;
  for (let i = 0; i < segs; i++) {
    const a = i / segs, b = (i + 1) / segs;
    g.limb({ a: bend(a), b: bend(b), ra: 0.019 * (1 - a * 0.85), rb: 0.019 * (1 - b * 0.85), sides, col: BARK, cap: false });
  }
  const count = near ? 9 : 4;
  for (let i = 0; i < count; i++) {
    const y = 0.26 + 0.62 * (i / count), root = bend(y), a = i * 2.4 + r(), len = (0.36 - 0.2 * (i / count)) * (0.8 + r() * 0.4);
    const elbow = root.clone().add(vec(Math.cos(a) * len * 0.5, len * 0.42, Math.sin(a) * len * 0.5));
    const tip = elbow.clone().add(vec(Math.cos(a + 0.3) * len * 0.3, len * 0.62, Math.sin(a + 0.3) * len * 0.3));
    if (!near) { g.limb({ a: root, b: tip, ra: 0.008, rb: 0.002, sides: 3, col: TWIG, cap: false }); continue; }
    g.limb({ a: root, b: elbow, ra: 0.0085, rb: 0.0055, sides: 3, col: TWIG, cap: false });
    g.limb({ a: elbow, b: tip, ra: 0.0055, rb: 0.0015, sides: 3, col: TWIG, cap: false });
    const side = elbow.clone().add(vec(Math.cos(a - 0.9) * len * 0.34, len * 0.36, Math.sin(a - 0.9) * len * 0.34));
    g.limb({ a: elbow, b: side, ra: 0.004, rb: 0.001, sides: 3, col: TWIG, cap: false });
  }
  return g.build();
}

/** Unit-radius boulder: a dented icosphere with flat gabbro planes. */
export function boulderGeometry(): BufferGeometry {
  const src = new IcosahedronGeometry(1, 1), p = src.getAttribute('position'), g = new GeoBuilder();
  const dent = (i: number) => {
    const v = new Vector3().fromBufferAttribute(p, i), k = 0.86 + 0.2 * Math.sin(v.x * 5.1 + v.y * 3.3) * Math.cos(v.z * 4.3 + v.x);
    return vec(v.x * k, v.y * k * 0.78, v.z * k * 1.08);
  };
  for (let i = 0; i < p.count; i += 3) g.softTri(dent(i), dent(i + 1), dent(i + 2), GABBRO, 0.75);
  src.dispose();
  return g.build();
}
