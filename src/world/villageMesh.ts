import { Group, Mesh, PlaneGeometry } from 'three';
import { mulberry32 } from '../core/rng';
import type { ResourceScope } from '../core/scope';
import type { Materials } from '../shaders/materials';
import type { Heightfield } from '../terrain/heightfield';
import { GeoBuilder, vec, type Rgb } from './geoBuilder';
import type { Cabin, VillageLayout } from './villageLayout';

const WALLS: Rgb[] = [[0.150, 0.0165, 0.0115], [0.215, 0.0250, 0.0160], [0.085, 0.0115, 0.0090]];
const TRIM: Rgb = [0.46, 0.46, 0.45], ROOF: Rgb = [0.03, 0.033, 0.045], SNOW: Rgb = [0.60, 0.69, 0.82], WOOD: Rgb = [0.060, 0.048, 0.044], WET: Rgb = [0.020, 0.018, 0.020];
const PANE: Rgb = [3.10, 1.28, 0.30], PANE_LOW: Rgb = [1.75, 0.62, 0.120], LAMP: Rgb = [5.2, 2.35, 0.62], DARK: Rgb = [0.012, 0.018, 0.034], ICE: Rgb = [0.34, 0.45, 0.58];

/** Lit or dark six-pane window on a wall facing +-z (axis 0) or +-x (axis 1), with a snow-laden sill. */
function window6(g: GeoBuilder, x: number, y: number, z: number, axis: 0 | 1, s: 1 | -1, lit: boolean, W = 1.05, H = 1.2): void {
  const place = (du: number, dy: number, out: number, w: number, h: number, c: Rgb, t = 0.06) =>
    axis === 0 ? g.box(x + du, y + dy, z + s * out, w, h, t, c) : g.box(x + s * out, y + dy, z + du, t, h, w, c);
  place(0, 0, 0.03, W + 0.24, H + 0.24, TRIM);
  g.alpha = lit ? 1 : -0.8;
  // Warmer and dimmer toward the sill, where the room is; one curtain drawn.
  place(0, H * 0.20, 0.065, W, H * 0.60, lit ? PANE : DARK); place(0, -H * 0.30, 0.065, W, H * 0.40, lit ? PANE_LOW : DARK);
  if (lit) { place(-W * 0.41, 0, 0.075, W * 0.16, H, PANE_LOW); place(W * 0.41, 0, 0.075, W * 0.16, H, PANE_LOW); }
  g.alpha = 0;
  place(0, 0, 0.115, 0.055, H, TRIM, 0.03);
  for (const f of [-1, 1]) place(0, H * f * 0.167, 0.115, W, 0.045, TRIM, 0.03);
  place(0, -H / 2 - 0.13, 0.10, W + 0.34, 0.06, TRIM, 0.16); place(0, -H / 2 - 0.075, 0.11, W + 0.26, 0.05, SNOW, 0.13);
}

function lantern(g: GeoBuilder, x: number, y: number, z: number): void {
  g.alpha = 1; g.box(x, y, z, 0.18, 0.26, 0.18, LAMP); g.alpha = 0;
  g.box(x, y + 0.17, z, 0.28, 0.06, 0.28, WET); g.box(x, y + 0.215, z, 0.26, 0.05, 0.26, SNOW); g.box(x, y - 0.15, z, 0.22, 0.04, 0.22, WET);
  for (const a of [-0.1, 0.1]) for (const b of [-0.1, 0.1]) g.box(x + a, y, z + b, 0.02, 0.3, 0.02, WET);
}

function cabin(g: GeoBuilder, c: Cabin, k: number): void {
  const W = 7, D = 9, H = 3, rise = (W / 2) * Math.tan(42 * Math.PI / 180), wall = WALLS[c.wall], x = W / 2, z = D / 2, top = H + rise, r = mulberry32(400 + k);
  g.m.makeRotationY(c.yaw).setPosition(c.x, c.floor, c.z);
  g.box(0, H / 2, 0, W, H, D, wall);
  for (const s of [1, -1] as const) {
    const a = vec(-x, H, s * z), b = vec(x, H, s * z), t = vec(0, top, s * z);
    if (s > 0) g.tri(a, b, t, wall); else g.tri(b, a, t, wall);
    for (const e of [-1, 1]) g.box(e * x, H / 2, s * z, 0.2, H, 0.2, TRIM);
    // Barge boards read as a white gable outline from far away.
    for (const e of [1, -1]) {
      const p = vec(e * (x + 0.45), H - 0.42, s * (z + 0.36)), q = vec(0, top, s * (z + 0.36)), u = vec(0, 0.3, 0);
      if (e * s > 0) g.quad(p, p.clone().add(u), q.clone().add(u), q, TRIM); else g.quad(p, q, q.clone().add(u), p.clone().add(u), TRIM);
    }
  }
  g.box(0, 0.10, 0, W + 0.12, 0.2, D + 0.12, WET);
  // Roof: boards, then a pillow of snow that sags over the eaves and thins at the ridge.
  const ov = 0.5, zz = z + 0.35, slope = rise / x, N = 9, M = 7;
  for (const e of [1, -1]) {
    const lo = [vec(e * (x + ov), H - ov * slope - 0.04, zz), vec(e * (x + ov), H - ov * slope - 0.04, -zz)], hi = [vec(0, top - 0.04, zz), vec(0, top - 0.04, -zz)];
    if (e > 0) { g.quad(lo[0], lo[1], hi[1], hi[0], ROOF); g.quad(lo[1], lo[0], hi[0], hi[1], ROOF); } else { g.quad(lo[1], lo[0], hi[0], hi[1], ROOF); g.quad(lo[0], lo[1], hi[1], hi[0], ROOF); }
    const at = (i: number, j: number) => {
      const f = i / N, q = j / M, over = 0.14, X = (x + ov + over) * f, edge = Math.min(1, Math.min(f < 0.5 ? 1 : (1 - f) * 7, Math.min(q, 1 - q) * 9)), lump = 0.055 * Math.sin(i * 1.7 + j * 2.3 + k) * Math.sin(j * 1.1 + k * 2);
      return vec(e * X, top - X * slope + (0.40 + lump) * Math.sqrt(Math.max(0, edge)) - (f > 0.99 ? 0.12 : 0), (zz + over) * (1 - 2 * q));
    };
    for (let i = 0; i < N; i++) for (let j = 0; j < M; j++) {
      const a = at(i, j), b = at(i + 1, j), c2 = at(i + 1, j + 1), d = at(i, j + 1);
      if (e > 0) g.quad(a, b, c2, d, SNOW); else g.quad(d, c2, b, a, SNOW);
    }
    // Icicles along the eave.
    for (let q = 0; q < 13; q++) { const zc = -zz + (q + 0.2 + 0.6 * r()) * (2 * zz / 13), l = 0.10 + 0.34 * r() * r(), xc = e * (x + ov + 0.06), yc = H - ov * slope - 0.02; g.limb(vec(xc, yc, zc), vec(xc, yc - l, zc), 0.028, 0.004, 4, ICE, undefined, false); }
  }
  g.box(c.chimney * 1.5, top - 0.1, 1.6, 0.6, 1.9, 0.6, ROOF); g.box(c.chimney * 1.5, top + 0.90, 1.6, 0.72, 0.10, 0.72, WET); g.box(c.chimney * 1.5, top + 1.02, 1.6, 0.66, 0.16, 0.66, SNOW);
  const lit = (q: number) => q < c.lit;
  window6(g, -1.7, 1.65, -z, 0, -1, lit(0)); window6(g, 1.7, 1.65, -z, 0, -1, lit(1)); window6(g, 0, 4.05, -z, 0, -1, lit(2), 0.9, 1.0);
  window6(g, 1.8, 1.65, z, 0, 1, lit(1)); window6(g, -x, 1.65, -1.6, 1, -1, lit(2)); window6(g, x, 1.65, -1.6, 1, 1, lit(0));
  window6(g, x, 1.65, 1.9, 1, 1, lit(3)); window6(g, -x, 1.65, 1.9, 1, -1, lit(1)); window6(g, 0, 4.05, z, 0, 1, lit(0), 0.9, 1.0);
  // Door with a lit fanlight and a porch lantern.
  g.box(-1.2, 1.05, z + 0.04, 1.06, 2.16, 0.08, TRIM); g.box(-1.2, 1.00, z + 0.07, 0.86, 1.94, 0.08, WALLS[2]);
  g.alpha = 1; g.box(-1.2, 1.72, z + 0.115, 0.52, 0.30, 0.02, PANE); g.alpha = 0;
  lantern(g, -0.42, 2.05, z + 0.22);
  // Deck, rail and driven piles with cross-braces.
  g.box(0, -0.14, 0, W + 1.2, 0.22, D + 1.6, WOOD); g.box(0, -0.01, z + 0.42, W + 1.1, 0.06, 0.62, SNOW); g.box(0, -0.01, -z - 0.42, W + 1.1, 0.06, 0.62, SNOW);
  const depth = c.stilts ? c.floor + 3 : 2.4;
  for (const px of [-x, 0, x]) for (const pz of [-z, 0, z]) g.box(px, -depth / 2 - 0.2, pz, 0.26, depth, 0.26, pz > 0 ? WOOD : WET);
  if (!c.stilts) return;
  for (const px of [-x, 0]) for (const s of [1, -1]) {
    const a = vec(px + (s > 0 ? 0 : x), -0.3, -z), b = vec(px + (s > 0 ? x : 0), -c.floor + 0.15, -z);
    g.limb(a, b, 0.055, 0.055, 4, WET);
  }
  for (let q = 0; q <= 8; q++) g.box(-x - 0.55 + q * (W + 1.1) / 8, 0.42, -z - 0.7, 0.075, 0.95, 0.075, WOOD);
  g.box(0, 0.90, -z - 0.7, W + 1.2, 0.08, 0.10, WOOD); g.box(0, 0.955, -z - 0.7, W + 1.15, 0.05, 0.12, SNOW); g.box(0, 0.48, -z - 0.7, W + 1.2, 0.06, 0.06, WOOD);
}

function pier(g: GeoBuilder, v: VillageLayout, hf: Heightfield): void {
  const { x, z0, z1, y, w } = v.pier, n = 58, r = mulberry32(77);
  g.m.identity();
  for (let i = 0; i < n; i++) {
    const z = z0 + ((z1 - z0) * (i + 0.5)) / n, t = 0.75 + 0.5 * r(), c: Rgb = [WOOD[0] * t, WOOD[1] * t, WOOD[2] * t];
    g.box(x + (r() - 0.5) * 0.06, y + (r() - 0.5) * 0.015, z, w + r() * 0.14, 0.09, ((z0 - z1) / n) * 0.86, c);
  }
  // Trodden snow: banked along both edges, scuffed through in the middle.
  for (const e of [-1, 1]) for (let i = 0; i < 24; i++) { const z = z0 + ((z1 - z0) * (i + 0.5)) / 24, q = 0.26 + 0.34 * r(); g.box(x + e * (w / 2 - q / 2 + 0.02), y + 0.075, z, q, 0.06 + 0.05 * r(), (z0 - z1) / 24 + 0.02, SNOW); }
  for (const e of [-1, 1]) g.box(x + e * (w / 2 - 0.1), y - 0.16, (z0 + z1) / 2, 0.16, 0.2, z0 - z1, WOOD);
  let last: ReturnType<typeof vec>[] = [];
  for (let z = z0 - 2; z >= z1; z -= 5.4) {
    const now = [-1, 1].map(e => {
      const foot = Math.min(-3, hf.height(x, z) - 1), h = y + 0.75 - foot, px = x + e * (w / 2 + 0.06);
      g.limb(vec(px, foot, z), vec(px, foot + h, z), 0.15, 0.13, 7, WOOD); g.limb(vec(px, y + 0.74, z), vec(px, y + 0.90, z), 0.17, 0.10, 7, SNOW);
      return vec(px, y + 0.55, z);
    });
    // Rope sagging from post to post.
    last.forEach((a, k) => { const b = now[k]; let p = a; for (let q = 1; q <= 5; q++) { const f = q / 5, m = a.clone().lerp(b, f); m.y -= 0.34 * Math.sin(f * Math.PI); g.limb(p, m, 0.022, 0.022, 4, TRIM, undefined, false); p = m; } });
    last = now;
  }
  for (const l of v.lamps.slice(7, 10)) {
    g.limb(vec(l[0], y, l[2]), vec(l[0], y + 2.62, l[2]), 0.062, 0.045, 6, WET); g.box(l[0] - v.side * 0.22, y + 2.58, l[2], 0.56, 0.05, 0.05, WET);
    lantern(g, l[0] - v.side * 0.44, y + 2.26, l[2]);
  }
  // Fish-drying racks hung with stockfish, barrels, stacked crates.
  const rx = v.centre.x + v.side * 28, rz = v.shoreZ + 8, ry = hf.height(rx, rz);
  for (const k of [-3, 0, 3]) {
    g.m.makeTranslation(rx + k, ry, rz);
    g.limb(vec(0, -0.4, -1.2), vec(0, 3.1, 0.1), 0.07, 0.05, 5, WOOD); g.limb(vec(0, -0.4, 1.2), vec(0, 3.1, -0.1), 0.07, 0.05, 5, WOOD);
  }
  g.m.makeTranslation(rx, ry, rz);
  for (const [dy, dz] of [[2.9, 0], [1.9, 0.44], [1.9, -0.44]]) {
    g.box(0, dy, dz, 7.4, 0.08, 0.08, WOOD); g.box(0, dy + 0.055, dz, 7.3, 0.04, 0.09, SNOW);
    for (let q = 0; q < 15; q++) if (r() > 0.2) { const px = -3.4 + q * 0.48 + r() * 0.1, l = 0.45 + 0.25 * r(); g.limb(vec(px, dy - 0.04, dz), vec(px, dy - l, dz), 0.030, 0.062, 4, [0.13, 0.115, 0.10]); }
  }
  for (const [dx, dz] of [[-4.6, 0.3], [-5.4, 0.7], [-4.9, 1.2]]) { g.limb(vec(dx, -0.2, dz), vec(dx, 0.85, dz), 0.30, 0.27, 10, WALLS[2]); g.limb(vec(dx, 0.85, dz), vec(dx, 0.96, dz), 0.27, 0.18, 10, SNOW); }
  for (const [dx, dy, dz, s] of [[4.9, 0.32, 0.2, 0.7], [5.6, 0.32, 0.5, 0.7], [5.2, 0.98, 0.35, 0.62]]) { g.box(dx, dy, dz, s, s * 0.9, s, WOOD); if (dy > 0.5) g.box(dx, dy + 0.34, dz, s * 0.95, 0.1, s * 0.95, SNOW); }
}

/** Seven-metre sjark: dark hull, white wheelhouse, one masthead lamp. Bow points along -z. */
function boat(g: GeoBuilder): void {
  const HULL: Rgb = [0.020, 0.050, 0.085], n = 12, L: ReturnType<typeof vec>[][] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, z = 3.6 - 7.4 * t, beam = 1.28 * Math.pow(Math.sin((0.32 + 0.68 * t) * Math.PI), 0.55) * (t > 0.99 ? 0.10 : 1), sheer = 0.78 + 0.80 * t * t * t + 0.10 * (1 - t) * (1 - t);
    const s = sheer - 0.16, b = beam * 0.97;
    L.push([vec(beam, sheer, z), vec(b, s, z), vec(b, s - 0.01, z), vec(beam * 0.74, -0.15, z), vec(0, -0.42, z), vec(-beam * 0.74, -0.15, z), vec(-b, s - 0.01, z), vec(-b, s, z), vec(-beam, sheer, z)]);
  }
  g.loft(L, (_, k) => (k < 2 || k > 6 ? TRIM : HULL));
  g.box(0, 1.46, 0.9, 1.40, 1.60, 1.8, TRIM); g.box(0, 2.31, 0.85, 1.66, 0.10, 2.15, WALLS[1]); g.box(0, 2.42, 0.85, 1.54, 0.14, 2.0, SNOW);
  g.alpha = 1; for (const k of [-0.36, 0.36]) g.box(k, 1.80, -0.01, 0.56, 0.46, 0.05, PANE); g.box(0.71, 1.80, 0.75, 0.05, 0.46, 0.95, PANE); g.box(-0.71, 1.80, 0.75, 0.05, 0.46, 0.95, PANE);
  g.box(0, 3.42, 0.7, 0.13, 0.16, 0.13, LAMP); g.alpha = 0;
  g.box(0, 1.02, -1.3, 1.25, 0.07, 1.9, SNOW); g.box(0, 0.95, 2.6, 1.5, 0.07, 1.3, SNOW); g.limb(vec(0.35, 1.0, 2.5), vec(0.35, 1.35, 2.5), 0.24, 0.24, 9, WALLS[2]);
  g.limb(vec(0, 2.4, 0.7), vec(0, 4.5, 0.7), 0.045, 0.025, 6, WOOD); g.limb(vec(0, 1.0, -2.3), vec(0, 2.7, -2.6), 0.045, 0.025, 6, WOOD);
  g.limb(vec(0, 4.4, 0.7), vec(0, 2.62, -2.58), 0.010, 0.010, 3, TRIM); g.limb(vec(0, 4.4, 0.7), vec(0, 1.25, 3.4), 0.010, 0.010, 3, TRIM); g.limb(vec(0, 2.6, 0.9), vec(0.1, 3.1, 3.0), 0.035, 0.022, 5, WOOD);
  for (const z of [-1.2, 0.8, 2.2]) g.limb(vec(-1.36, 0.62, z), vec(-1.36, 0.18, z), 0.13, 0.13, 8, [0.42, 0.16, 0.03]);           // fenders
}

/** Cabins, pier, racks in one mesh; boat and ember glow separate because they move or blend. */
export class Village {
  readonly group = new Group();
  private boat: Mesh;

  constructor(v: VillageLayout, hf: Heightfield, mat: Materials, scope: ResourceScope) {
    const g = new GeoBuilder();
    v.cabins.forEach((c, i) => cabin(g, c, i));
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
