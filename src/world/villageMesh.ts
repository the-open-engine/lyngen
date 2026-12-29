import { Group, Mesh, PlaneGeometry } from 'three';
import type { ResourceScope } from '../core/scope';
import type { Materials } from '../shaders/materials';
import type { Heightfield } from '../terrain/heightfield';
import { GeoBuilder, vec, type Rgb } from './geoBuilder';
import type { Cabin, VillageLayout } from './villageLayout';

const WALLS: Rgb[] = [[0.1022, 0.013, 0.0103], [0.1946, 0.0232, 0.016], [0.0423, 0.007, 0.006]];
const TRIM: Rgb = [0.42, 0.42, 0.42], ROOF: Rgb = [0.03, 0.033, 0.045], SNOW: Rgb = [0.62, 0.7, 0.8], WOOD: Rgb = [0.05, 0.042, 0.042];
const LAMP: Rgb = [1.35, 0.72, 0.2], DARK: Rgb = [0.012, 0.014, 0.022];

interface WindowSpec { x: number; y: number; z: number; axis: 0 | 1; s: 1 | -1; lit: boolean }
interface PanePart { du: number; dy: number; out: number; w: number; h: number; c: Rgb; t?: number }

/** Lit or dark four-pane window on a wall facing +-z (axis 0) or +-x (axis 1). */
function window4(g: GeoBuilder, spec: WindowSpec): void {
  const { x, y, z, axis, s, lit } = spec, W = 1.05, H = 1.15;
  const place = (p: PanePart) => {
    const t = p.t ?? 0.06;
    if (axis === 0) g.box({ cx: x + p.du, cy: y + p.dy, cz: z + s * p.out, sx: p.w, sy: p.h, sz: t, col: p.c });
    else g.box({ cx: x + s * p.out, cy: y + p.dy, cz: z + p.du, sx: t, sy: p.h, sz: p.w, col: p.c });
  };
  place({ du: 0, dy: 0, out: 0.03, w: W + 0.26, h: H + 0.26, c: TRIM });
  g.alpha = lit ? 1 : -0.8;
  place({ du: 0, dy: 0, out: 0.07, w: W, h: H, c: lit ? LAMP : DARK });
  g.alpha = 0;
  place({ du: 0, dy: 0, out: 0.115, w: 0.07, h: H, c: TRIM, t: 0.03 });
  place({ du: 0, dy: 0.08, out: 0.115, w: W, h: 0.07, c: TRIM, t: 0.03 });
}

interface CabinDims { W: number; D: number; H: number; rise: number; x: number; z: number; top: number }

function addCabinRoof(g: GeoBuilder, d: CabinDims): void {
  const { x, z, H, rise, top } = d, ov = 0.5, zz = z + 0.35, eave = H - ov * (rise / x);
  for (const e of [1, -1]) {
    const lo = (h: number, k = 0) => [vec(e * (x + ov + k), eave + h, zz + k), vec(e * (x + ov + k), eave + h, -zz - k)] as const;
    const hi = (h: number, k = 0) => [vec(0, top + h, zz + k), vec(0, top + h, -zz - k)] as const;
    const face = (l: readonly [ReturnType<typeof vec>, ReturnType<typeof vec>], h: typeof l, col: Rgb) =>
      e > 0 ? g.quad(l[0], l[1], h[1], h[0], col) : g.quad(l[1], l[0], h[0], h[1], col);
    face(lo(-0.02), hi(-0.02), ROOF);
    const under = lo(-0.05), uTop = hi(-0.05);
    if (e > 0) g.quad(under[1], under[0], uTop[0], uTop[1], ROOF);
    else g.quad(under[0], under[1], uTop[1], uTop[0], ROOF);
    const L = lo(0.34, 0.08), T = hi(0.42, 0.08), B = lo(0, 0.08), U = hi(0.02, 0.08);
    face(L, T, SNOW); face(B, L, SNOW);
    if (e > 0) { g.quad(B[0], L[0], T[0], U[0], SNOW); g.quad(L[1], B[1], U[1], T[1], SNOW); }
    else { g.quad(L[0], B[0], U[0], T[0], SNOW); g.quad(B[1], L[1], T[1], U[1], SNOW); }
  }
}

function addCabinWindowsAndDeck(g: GeoBuilder, c: Cabin, d: CabinDims): void {
  const { W, D, x, z } = d, lit = (k: number) => k < c.lit;
  const wins: WindowSpec[] = [
    { x: -1.7, y: 1.65, z: -z, axis: 0, s: -1, lit: lit(0) },
    { x: 1.7, y: 1.65, z: -z, axis: 0, s: -1, lit: lit(1) },
    { x: 0, y: 4.1, z: -z, axis: 0, s: -1, lit: lit(3) },
    { x: 1.8, y: 1.65, z, axis: 0, s: 1, lit: lit(1) },
    { x: -x, y: 1.65, z: -1.6, axis: 1, s: -1, lit: lit(2) },
    { x, y: 1.65, z: -1.6, axis: 1, s: 1, lit: lit(0) },
    { x, y: 1.65, z: 1.9, axis: 1, s: 1, lit: lit(3) },
    { x: -x, y: 1.65, z: 1.9, axis: 1, s: -1, lit: lit(1) },
  ];
  for (const w of wins) window4(g, w);
  g.box({ cx: -1.2, cy: 1.05, cz: z + 0.04, sx: 1, sy: 2.1, sz: 0.08, col: TRIM });
  g.box({ cx: -1.2, cy: 1.02, cz: z + 0.07, sx: 0.84, sy: 1.96, sz: 0.08, col: WALLS[2] });
  g.box({ cx: 0, cy: -0.14, cz: 0, sx: W + 1.2, sy: 0.22, sz: D + 1.6, col: WOOD });
  const depth = c.stilts ? c.floor + 3 : 2.4;
  for (const px of [-x, 0, x]) for (const pz of [-z, 0, z]) g.box({ cx: px, cy: -depth / 2 - 0.2, cz: pz, sx: 0.26, sy: depth, sz: 0.26, col: WOOD });
  if (!c.stilts) return;
  for (const px of [-x - 0.55, x + 0.55]) {
    g.box({ cx: px, cy: 0.9, cz: -z - 0.7, sx: 0.09, sy: 0.09, sz: 0.09, col: WOOD });
    g.box({ cx: px, cy: 0.45, cz: -z - 0.7, sx: 0.1, sy: 1, sz: 0.1, col: WOOD });
  }
  g.box({ cx: 0, cy: 0.95, cz: -z - 0.7, sx: W + 1.2, sy: 0.09, sz: 0.09, col: WOOD });
}

function cabin(g: GeoBuilder, c: Cabin): void {
  const W = 7, D = 9, H = 3, rise = (W / 2) * Math.tan(42 * Math.PI / 180), wall = WALLS[c.wall], x = W / 2, z = D / 2, top = H + rise;
  const dims: CabinDims = { W, D, H, rise, x, z, top };
  g.m.makeRotationY(c.yaw).setPosition(c.x, c.floor, c.z);
  g.box({ cx: 0, cy: H / 2, cz: 0, sx: W, sy: H, sz: D, col: wall });
  for (const s of [1, -1] as const) {
    const a = vec(-x, H, s * z), b = vec(x, H, s * z), t = vec(0, top, s * z);
    if (s > 0) g.tri(a, b, t, wall); else g.tri(b, a, t, wall);
    for (const e of [-1, 1]) g.box({ cx: e * x, cy: H / 2, cz: s * z, sx: 0.2, sy: H, sz: 0.2, col: TRIM });
    for (const e of [1, -1]) {
      const p = vec(e * (x + 0.45), H - 0.42, s * (z + 0.36)), q = vec(0, top, s * (z + 0.36)), u = vec(0, 0.3, 0);
      if (e * s > 0) g.quad(p, p.clone().add(u), q.clone().add(u), q, TRIM); else g.quad(p, q, q.clone().add(u), p.clone().add(u), TRIM);
    }
  }
  addCabinRoof(g, dims);
  g.box({ cx: c.chimney * 1.5, cy: top - 0.1, cz: 1.6, sx: 0.6, sy: 1.9, sz: 0.6, col: ROOF });
  g.box({ cx: c.chimney * 1.5, cy: top + 0.92, cz: 1.6, sx: 0.75, sy: 0.16, sz: 0.75, col: SNOW });
  addCabinWindowsAndDeck(g, c, dims);
}

function pier(g: GeoBuilder, v: VillageLayout, hf: Heightfield): void {
  const { x, z0, z1, y, w } = v.pier, n = 26;
  g.m.identity();
  for (let i = 0; i < n; i++) {
    const z = z0 + ((z1 - z0) * (i + 0.5)) / n;
    g.box({ cx: x, cy: y, cz: z, sx: w + ((i * 7) % 3) * 0.05, sy: 0.12, sz: ((z0 - z1) / n) * 0.9, col: WOOD });
  }
  for (const e of [-1, 1]) g.box({ cx: x + e * (w / 2 - 0.1), cy: y - 0.16, cz: (z0 + z1) / 2, sx: 0.16, sy: 0.2, sz: z0 - z1, col: WOOD });
  for (let z = z0 - 2; z >= z1; z -= 5.4) for (const e of [-1, 1]) {
    const foot = Math.min(-3, hf.height(x, z) - 1), h = y + 0.75 - foot;
    g.box({ cx: x + e * (w / 2 + 0.06), cy: foot + h / 2, cz: z, sx: 0.24, sy: h, sz: 0.24, col: WOOD });
    g.box({ cx: x + e * (w / 2 + 0.06), cy: y + 0.8, cz: z, sx: 0.32, sy: 0.12, sz: 0.32, col: SNOW });
  }
  for (const l of v.lamps.slice(7, 10)) {
    g.box({ cx: l[0], cy: y + 1.2, cz: l[2], sx: 0.1, sy: 2.4, sz: 0.1, col: WOOD });
    g.box({ cx: l[0] - v.side * 0.2, cy: y + 2.4, cz: l[2], sx: 0.5, sy: 0.07, sz: 0.07, col: WOOD });
    g.alpha = 1; g.box({ cx: l[0] - v.side * 0.4, cy: y + 2.14, cz: l[2], sx: 0.24, sy: 0.36, sz: 0.24, col: LAMP });
    g.alpha = 0; g.box({ cx: l[0] - v.side * 0.4, cy: y + 2.36, cz: l[2], sx: 0.32, sy: 0.07, sz: 0.32, col: WOOD });
  }
  const rx = v.centre.x + v.side * 28, rz = v.shoreZ + 8, ry = hf.height(rx, rz);
  for (const k of [-3, 0, 3]) {
    g.m.makeTranslation(rx + k, ry, rz);
    g.limb({ a: vec(0, -0.4, -1.2), b: vec(0, 3.1, 0.1), ra: 0.07, rb: 0.05, sides: 4, col: WOOD });
    g.limb({ a: vec(0, -0.4, 1.2), b: vec(0, 3.1, -0.1), ra: 0.07, rb: 0.05, sides: 4, col: WOOD });
  }
  g.m.makeTranslation(rx, ry, rz);
  for (const [dy, dz] of [[2.9, 0], [1.9, 0.44], [1.9, -0.44]]) g.box({ cx: 0, cy: dy, cz: dz, sx: 7.4, sy: 0.08, sz: 0.08, col: WOOD });
  for (const [dx, dz] of [[-4.6, 0.3], [-5.4, 0.7], [-4.9, 1.2]]) g.limb({ a: vec(dx, -0.2, dz), b: vec(dx, 0.85, dz), ra: 0.3, rb: 0.27, sides: 8, col: WALLS[2] });
}

/** Seven-metre sjark: dark hull, white wheelhouse, one lamp. Bow points along -z. */
function boat(g: GeoBuilder): void {
  const HULL: Rgb = [0.014, 0.026, 0.05], n = 7, L: ReturnType<typeof vec>[][] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, z = 3.5 - 7 * t, beam = 1.2 * Math.pow(Math.sin((0.32 + 0.68 * t) * Math.PI), 0.55) * (t > 0.97 ? 0.12 : 1), sheer = 0.75 + 0.65 * t * t;
    const s = sheer - 0.16, b = beam * 0.97;
    L.push([vec(beam, sheer, z), vec(b, s, z), vec(b, s - 0.01, z), vec(beam * 0.72, -0.15, z), vec(0, -0.42, z), vec(-beam * 0.72, -0.15, z), vec(-b, s - 0.01, z), vec(-b, s, z), vec(-beam, sheer, z)]);
  }
  g.loft(L, (_, k) => (k < 2 || k > 6 ? TRIM : HULL));
  g.box({ cx: 0, cy: 1.42, cz: 0.9, sx: 1.35, sy: 1.5, sz: 1.7, col: TRIM });
  g.box({ cx: 0, cy: 2.24, cz: 0.85, sx: 1.6, sy: 0.12, sz: 2, col: ROOF });
  g.box({ cx: 0, cy: 2.34, cz: 0.85, sx: 1.5, sy: 0.1, sz: 1.9, col: SNOW });
  g.alpha = 1;
  g.box({ cx: 0, cy: 1.72, cz: 0.04, sx: 1, sy: 0.42, sz: 0.06, col: LAMP });
  g.box({ cx: 0.69, cy: 1.72, cz: 0.8, sx: 0.04, sy: 0.42, sz: 0.8, col: LAMP });
  g.box({ cx: -0.69, cy: 1.72, cz: 0.8, sx: 0.04, sy: 0.42, sz: 0.8, col: LAMP });
  g.box({ cx: 0, cy: 3.35, cz: 0.7, sx: 0.16, sy: 0.2, sz: 0.16, col: LAMP });
  g.alpha = 0;
  g.limb({ a: vec(0, 2.3, 0.7), b: vec(0, 4.1, 0.7), ra: 0.05, rb: 0.03, sides: 5, col: WOOD });
  g.limb({ a: vec(0, 1.1, -2.2), b: vec(0, 2.6, -2.5), ra: 0.05, rb: 0.03, sides: 5, col: WOOD });
}

/** Cabins, pier, racks in one mesh; boat and ember glow separate because they move or blend. */
export class Village {
  readonly group = new Group();
  private boat: Mesh;

  constructor(v: VillageLayout, hf: Heightfield, mat: Materials, scope: ResourceScope) {
    const g = new GeoBuilder();
    for (const c of v.cabins) cabin(g, c);
    pier(g, v, hf);
    const solids = new Mesh(scope.add(g.build()), mat.village);
    const b = new GeoBuilder();
    boat(b);
    this.boat = new Mesh(scope.add(b.build()), mat.village);
    this.boat.position.set(v.boat.x, 0, v.boat.z); this.boat.rotation.y = v.boat.yaw;
    const glow = new Mesh(scope.add(new PlaneGeometry(2, 2)), mat.glow);
    glow.position.set(v.centre.x, 6, v.shoreZ + 2); glow.frustumCulled = false; glow.renderOrder = 4;
    this.group.add(solids, this.boat, glow);
  }

  update(t: number): void {
    this.boat.position.y = 0.06 * Math.sin(t * 0.9) + 0.02 * Math.sin(t * 1.7);
    this.boat.rotation.z = 0.035 * Math.sin(t * 0.75 + 1); this.boat.rotation.x = 0.014 * Math.sin(t * 0.62);
  }
}
