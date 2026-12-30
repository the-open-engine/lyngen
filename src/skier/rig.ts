import { Bone, Group, Matrix4, Skeleton, SkinnedMesh, Vector3, type ShaderMaterial } from 'three';
import type { ResourceScope } from '../core/scope';
import { GeoBuilder, vec, type Rgb, type Skin } from '../world/geoBuilder';

export const B = { pelvis: 0, spine: 1, chest: 2, head: 3, uarm: 4, farm: 5, pole: 6, thigh: 7, shin: 8, foot: 9 } as const;
/** Left limbs start at bone 4, right limbs at bone 10. */
export const SIDE = 6;
export const LEN = { thigh: 0.43, shin: 0.41, uarm: 0.29, farm: 0.27, ankle: 0.13, pole: 1.13 } as const;

const SHELL: Rgb = [0.640, 0.062, 0.022], SHELL_DEEP: Rgb = [0.300, 0.026, 0.018], YOKE: Rgb = [0.020, 0.034, 0.066], PANTS: Rgb = [0.165, 0.030, 0.030], PATCH: Rgb = [0.014, 0.023, 0.045];
const BONE: Rgb = [0.50, 0.54, 0.58], PACK: Rgb = [0.045, 0.066, 0.094], STRAP: Rgb = [0.30, 0.34, 0.38], BLACK: Rgb = [0.006, 0.008, 0.014], KNIT: Rgb = [0.60, 0.250, 0.036];
const LENS: Rgb = [0.010, 0.040, 0.050], SKI: Rgb = [0.024, 0.040, 0.080], METAL: Rgb = [0.16, 0.19, 0.24];

const HIP_Y = LEN.ankle + LEN.shin + LEN.thigh, SHO_Y = HIP_Y + 0.52, HX = 0.105, SX = 0.205;

/** Rest positions of every bone. All rest rotations are identity. */
function restPositions(): Vector3[] {
  const p: Vector3[] = [vec(0, HIP_Y, 0), vec(0, HIP_Y + 0.16, 0), vec(0, HIP_Y + 0.34, 0), vec(0, HIP_Y + 0.6, 0)];
  for (const s of [-1, 1]) p.push(
    vec(s * SX, SHO_Y, 0), vec(s * SX, SHO_Y - LEN.uarm, 0), vec(s * SX, SHO_Y - LEN.uarm - LEN.farm, 0),
    vec(s * HX, HIP_Y, 0), vec(s * HX, HIP_Y - LEN.thigh, 0), vec(s * HX, LEN.ankle, 0));
  return p;
}

/** Rounded-square ring. `soft` 1 is an ellipse, lower is boxier; `fold` ruffles cloth. */
const ellipse = (cx: number, y: number, cz: number, rx: number, rz: number, n: number, fold = 0, soft = 1) =>
  Array.from({ length: n }, (_, k) => {
    const a = (k / n) * 6.28319, c = Math.cos(a), s = Math.sin(a), r = 1 + fold * (Math.sin(a * 5 + y * 41) * 0.6 + Math.sin(a * 3 - y * 63) * 0.4);
    const sq = (v: number) => Math.sign(v) * Math.pow(Math.abs(v), soft);
    return vec(cx + sq(c) * rx * r, y, cz - sq(s) * rz * r);
  });

type Row = [y: number, rx: number, rz: number, z: number, c: Rgb, skin: Skin, fold?: number];
function column(g: GeoBuilder, x: number, rows: Row[], n: number, soft = 1): void {
  g.loft(rows.map(r => ellipse(x, r[0], r[3], r[1], r[2], n, r[6] ?? 0, soft)), i => rows[i][4], i => rows[i][5]);
}

function buildSkier(): GeoBuilder {
  const g = new GeoBuilder(), P: Skin = [0, 1, 0, 0], C: Skin = [2, 1, 0, 0], H: Skin = [3, 1, 0, 0];
  const mix = (a: number, b: number, t: number): Skin => [a, 1 - t, b, t];
  // Shell jacket: loose hem, cinched waist, full chest, dark yoke over sloped shoulders.
  const y = HIP_Y;
  column(g, 0, [
    [y - 0.130, 0.140, 0.108, 0.004, PANTS, P], [y - 0.085, 0.166, 0.132, 0.004, PANTS, P], [y - 0.045, 0.176, 0.140, 0.004, PANTS, P], [y - 0.040, 0.181, 0.145, 0.004, YOKE, P], [y - 0.012, 0.179, 0.143, 0.003, YOKE, P], [y - 0.008, 0.178, 0.142, 0.002, SHELL, P, 0.03], [y + 0.02, 0.170, 0.135, 0.002, SHELL, P, 0.03],
    [y + 0.055, 0.161, 0.129, 0.002, SHELL_DEEP, mix(0, 1, 0.4)], [y + 0.085, 0.161, 0.129, 0.002, SHELL, mix(0, 1, 0.55), 0.02], [y + 0.16, 0.172, 0.136, -0.002, SHELL, mix(1, 2, 0.15), 0.04],
    [y + 0.25, 0.190, 0.145, -0.004, SHELL, mix(1, 2, 0.45), 0.03], [y + 0.335, 0.206, 0.150, -0.004, SHELL, mix(1, 2, 0.8), 0.01], [y + 0.385, 0.212, 0.149, -0.002, SHELL, C],
    [y + 0.39, 0.214, 0.150, 0, STRAP, C], [y + 0.40, 0.214, 0.150, 0, STRAP, C], [y + 0.405, 0.214, 0.150, 0, YOKE, C], [y + 0.46, 0.212, 0.144, 0, YOKE, C], [y + 0.51, 0.190, 0.130, 0.002, YOKE, C],
    [y + 0.55, 0.140, 0.112, 0.004, YOKE, C], [y + 0.585, 0.098, 0.096, 0.002, YOKE, C], [y + 0.62, 0.080, 0.084, -0.004, BLACK, mix(2, 3, 0.4)],
  ], 22, 0.86);
  // Storm flap and pocket zips catch the light on the front.
  g.box(0.0, y + 0.16, -0.142, 0.020, 0.40, 0.012, SHELL_DEEP, mix(1, 2, 0.4));
  for (const s of [-1, 1]) g.box(s * 0.105, y + 0.29, -0.132, 0.010, 0.13, 0.016, STRAP, mix(1, 2, 0.7));
  // Folded hood resting above the pack.
  g.loft([[-0.055, 0.050, 0.026], [-0.03, 0.100, 0.052], [0.01, 0.112, 0.060], [0.045, 0.092, 0.046], [0.06, 0.04, 0.02]].map(([dy, rx, rz]) => ellipse(0, y + 0.545 + dy, 0.105, rx, rz, 14, 0.03)), () => SHELL, () => C);
  // Knitted scarf wound twice.
  const ring = (dy: number, r: number, t: number) => g.loft([[-1, 0.72], [-0.6, 1], [0, 1.09], [0.6, 1], [1, 0.72]].map(([q, k]) => ellipse(0, y + 0.605 + dy + q * t, -0.006, r * k, r * k * 0.98, 16, 0.035)), () => KNIT, () => mix(2, 3, 0.35));
  ring(-0.012, 0.118, 0.030); ring(0.034, 0.108, 0.026);
  // Pack: tapered body, lid, side pockets, two bright straps, belt.
  const py = y + 0.27, slab = (rows: number[][], n: number, cz: number, c: Rgb, cx = 0) => g.loft(rows.map(([dy, rx, rz]) => ellipse(cx, py + dy, cz, rx, rz, n, 0.012, 0.62)), () => c, () => C);
  slab([[-0.215, 0.080, 0.040], [-0.19, 0.115, 0.066], [-0.05, 0.128, 0.082], [0.12, 0.132, 0.086], [0.185, 0.126, 0.080], [0.20, 0.110, 0.066]], 16, 0.196, PACK);
  slab([[0.188, 0.128, 0.084], [0.205, 0.138, 0.094], [0.245, 0.130, 0.088], [0.272, 0.090, 0.056]], 16, 0.196, PATCH);
  slab([[-0.15, 0.070, 0.018], [-0.12, 0.086, 0.030], [0.05, 0.088, 0.032], [0.08, 0.074, 0.020]], 12, 0.272, PATCH);
  for (const s of [-1, 1]) {
    slab([[-0.17, 0.018, 0.034], [-0.14, 0.030, 0.050], [0.0, 0.032, 0.052], [0.03, 0.020, 0.036]], 8, 0.190, PATCH, s * 0.132);
    g.box(s * 0.070, py + 0.035, 0.288, 0.016, 0.33, 0.014, STRAP, C);                                   // ski-carry straps
    for (const [a, b, c, d] of [[0.10, 0.515, 0.10, 0.045], [0.115, 0.47, -0.108, 0.06], [0.118, 0.40, -0.146, 0.10], [0.112, 0.30, -0.146, 0.11], [0.128, 0.215, -0.128, 0.08]])
      g.box(s * a, y + b, c, 0.036, d, 0.014, PATCH, C);                                                 // shoulder straps
  }
  g.box(0, y + 0.345, -0.158, 0.21, 0.014, 0.010, STRAP, C);
  // Head: balaclava, sculpted shell with brim and vents, strap, one-piece lens.
  const hy = y + 0.728;
  column(g, 0, [[hy - 0.135, 0.052, 0.058, -0.008, BLACK, H], [hy - 0.10, 0.074, 0.088, -0.016, BLACK, H], [hy - 0.05, 0.082, 0.102, -0.016, BLACK, H], [hy + 0.03, 0.086, 0.104, -0.010, BLACK, H]], 16);
  column(g, 0, [
    [hy - 0.082, 0.092, 0.080, 0.040, PATCH, H], [hy - 0.066, 0.106, 0.096, 0.034, PATCH, H], [hy - 0.030, 0.113, 0.112, 0.022, BONE, H], [hy + 0.018, 0.117, 0.127, 0.010, BONE, H], [hy + 0.046, 0.119, 0.137, 0.003, BONE, H],
    [hy + 0.050, 0.122, 0.143, 0.000, BONE, H], [hy + 0.058, 0.121, 0.142, 0.001, BONE, H], [hy + 0.095, 0.112, 0.131, 0.005, BONE, H], [hy + 0.128, 0.093, 0.110, 0.010, BONE, H], [hy + 0.150, 0.064, 0.078, 0.014, BONE, H], [hy + 0.161, 0.026, 0.034, 0.017, BONE, H],
  ], 22);
  for (const s of [-1, 1]) for (const [dx, dy, dz, l] of [[0.040, 0.150, -0.012, 0.075], [0.078, 0.122, 0.004, 0.070]]) g.box(s * dx, hy + dy, dz, 0.014, 0.022, l, BLACK, H);   // vents
  g.box(0, hy + 0.140, 0.030, 0.020, 0.036, 0.150, SHELL, H);                                             // centre stripe
  const lens = (r: number, dy: number) => Array.from({ length: 13 }, (_, k) => { const a = (-69 + k * 11.5) * Math.PI / 180; return vec(Math.sin(a) * r * 0.88, hy + dy, -Math.cos(a) * r * 1.08 + 0.002); });
  const rows: [number, number, Rgb, number][] = [[0.106, -0.056, BLACK, 0], [0.126, -0.048, BLACK, 0], [0.130, -0.038, LENS, -0.95], [0.135, -0.004, LENS, -0.95], [0.133, 0.028, LENS, -0.95], [0.130, 0.036, BLACK, 0], [0.110, 0.046, BLACK, 0]];
  for (let i = 0; i < rows.length - 1; i++) {
    const a = lens(rows[i][0], rows[i][1]), b = lens(rows[i + 1][0], rows[i + 1][1]), isLens = i >= 2 && i < 4;
    g.alpha = isLens ? -0.95 : 0;
    for (let k = 0; k < 12; k++) for (const t of [[a[k], a[k + 1], b[k + 1]], [a[k], b[k + 1], b[k]]]) g.loftTri(t[1], t[0], t[2], isLens ? LENS : BLACK, H, vec(0, hy, 0));
  }
  g.alpha = 0;
  column(g, 0, [[hy - 0.024, 0.116, 0.126, 0.012, SHELL, H], [hy - 0.020, 0.1195, 0.130, 0.012, SHELL, H], [hy + 0.012, 0.1215, 0.134, 0.010, SHELL, H], [hy + 0.016, 0.117, 0.128, 0.010, SHELL, H]], 22);   // goggle strap
  for (const s of [-1, 1] as const) limbs(g, s, s < 0 ? 0 : SIDE, mix);
  return g;
}

function limbs(g: GeoBuilder, s: -1 | 1, o: number, mix: (a: number, b: number, t: number) => Skin): void {
  const ua = B.uarm + o, fa = B.farm + o, po = B.pole + o, th = B.thigh + o, sh = B.shin + o, fo = B.foot + o;
  const one = (b: number): Skin => [b, 1, 0, 0], x = s * SX, ey = SHO_Y - LEN.uarm, wy = ey - LEN.farm;
  // Sleeve, listed bottom to top so the surface faces out: dark cuff, loose elbow, padded shoulder.
  column(g, x, [
    [wy + 0.03, 0.046, 0.047, 0, YOKE, one(fa)], [wy + 0.045, 0.055, 0.056, 0, YOKE, one(fa)], [wy + 0.075, 0.055, 0.057, 0, YOKE, one(fa)], [wy + 0.08, 0.057, 0.060, 0, SHELL, one(fa), 0.03], [ey - 0.10, 0.062, 0.066, 0.002, SHELL, one(fa), 0.05],
    [ey - 0.05, 0.063, 0.069, 0.004, SHELL, mix(fa, ua, 0.2), 0.07], [ey, 0.064, 0.071, 0.006, SHELL, mix(fa, ua, 0.5), 0.05], [ey + 0.05, 0.065, 0.071, 0.004, SHELL, mix(fa, ua, 0.8), 0.07], [ey + 0.12, 0.070, 0.077, 0, SHELL, one(ua), 0.03],
    [ey + 0.195, 0.076, 0.083, 0, SHELL, one(ua), 0.01], [ey + 0.20, 0.077, 0.084, 0, STRAP, one(ua)], [ey + 0.21, 0.077, 0.084, 0, STRAP, one(ua)], [ey + 0.215, 0.077, 0.084, 0, YOKE, one(ua)],
    [SHO_Y - 0.01, 0.074, 0.083, 0, YOKE, mix(ua, B.chest, 0.25)], [SHO_Y + 0.028, 0.060, 0.070, 0, YOKE, mix(ua, B.chest, 0.5)], [SHO_Y + 0.05, 0.030, 0.042, 0, YOKE, mix(ua, B.chest, 0.6)],
  ], 14);
  // Gauntlet closed around the grip, thumb across it.
  column(g, x, [[wy - 0.078, 0.026, 0.030, -0.014, BLACK, one(po)], [wy - 0.058, 0.043, 0.048, -0.014, PATCH, one(po)], [wy - 0.02, 0.049, 0.055, -0.012, PATCH, one(po)], [wy + 0.015, 0.045, 0.050, -0.004, PATCH, one(po)], [wy + 0.03, 0.050, 0.052, 0, BLACK, mix(po, fa, 0.5)], [wy + 0.062, 0.057, 0.059, 0, BLACK, mix(po, fa, 0.75)]], 12);
  const pole = one(po);
  g.limb(vec(x - s * 0.046, wy + 0.005, -0.014), vec(x - s * 0.022, wy - 0.022, -0.066), 0.017, 0.013, 6, PATCH, pole);
  g.limb(vec(x, wy - 0.115, -0.032), vec(x, wy + 0.072, -0.032), 0.016, 0.021, 8, BLACK, pole);
  g.limb(vec(x, wy - 0.26, -0.032), vec(x, wy - 0.112, -0.032), 0.0115, 0.0125, 6, SHELL, pole);
  g.limb(vec(x, wy - LEN.pole, -0.032), vec(x, wy - 0.25, -0.032), 0.006, 0.0115, 6, METAL, pole);
  g.limb(vec(x, wy - LEN.pole + 0.070, -0.032), vec(x, wy - LEN.pole + 0.086, -0.032), 0.056, 0.030, 10, BLACK, pole);
  // Trousers: full thigh, reinforced knee, flared cuff over the boot.
  const hx = s * HX, ky = LEN.ankle + LEN.shin;
  column(g, hx, [
    [LEN.ankle + 0.02, 0.070, 0.084, 0.010, PATCH, one(sh)], [LEN.ankle + 0.035, 0.088, 0.106, 0.012, PATCH, one(sh)], [LEN.ankle + 0.085, 0.088, 0.105, 0.012, PATCH, one(sh), 0.03], [LEN.ankle + 0.09, 0.087, 0.103, 0.012, PANTS, one(sh), 0.05], [LEN.ankle + 0.19, 0.080, 0.094, 0.014, PANTS, one(sh), 0.05],
    [ky - 0.12, 0.076, 0.086, 0.006, PANTS, one(sh), 0.03], [ky - 0.07, 0.077, 0.086, -0.004, PATCH, mix(sh, th, 0.15)], [ky - 0.01, 0.079, 0.089, -0.010, PATCH, mix(sh, th, 0.45)], [ky + 0.06, 0.082, 0.092, -0.008, PATCH, mix(sh, th, 0.8), 0.02],
    [ky + 0.065, 0.083, 0.093, -0.006, PANTS, mix(sh, th, 0.85), 0.03], [ky + 0.16, 0.092, 0.104, 0, PANTS, one(th), 0.03], [ky + 0.27, 0.101, 0.119, 0.004, PANTS, one(th), 0.015], [HIP_Y - 0.06, 0.104, 0.130, 0.008, PANTS, mix(th, B.pelvis, 0.35)], [HIP_Y + 0.05, 0.085, 0.115, 0.008, PANTS, one(B.pelvis)],
  ], 14);
  // Boot: tall cuff, shell, three buckles.
  g.alpha = -0.55;
  const foot = one(fo);
  column(g, hx, [[0.05, 0.048, 0.060, 0.02, BONE, foot], [0.10, 0.054, 0.074, 0.016, BONE, foot], [LEN.ankle + 0.02, 0.056, 0.074, 0.006, PATCH, foot], [LEN.ankle + 0.10, 0.060, 0.074, -0.004, PATCH, foot], [LEN.ankle + 0.155, 0.058, 0.070, -0.016, BLACK, foot]], 12);
  const shell = (z: number, w: number, h: number) => [vec(hx + w, 0.032, z), vec(hx + w * 1.04, 0.032 + h * 0.55, z), vec(hx + w * 0.8, 0.032 + h * 0.86, z), vec(hx + w * 0.35, 0.032 + h, z), vec(hx - w * 0.35, 0.032 + h, z), vec(hx - w * 0.8, 0.032 + h * 0.86, z), vec(hx - w * 1.04, 0.032 + h * 0.55, z), vec(hx - w, 0.032, z)].reverse();
  g.loft([shell(0.125, 0.032, 0.07), shell(0.10, 0.045, 0.105), shell(-0.02, 0.050, 0.108), shell(-0.10, 0.050, 0.084), shell(-0.165, 0.044, 0.062), shell(-0.192, 0.030, 0.044)], i => (i > 3 ? PATCH : BONE), () => foot);
  for (const [by, bz] of [[0.105, -0.105], [0.135, -0.066], [LEN.ankle + 0.075, -0.078]]) g.box(hx + s * 0.030, by, bz, 0.052, 0.012, 0.018, SHELL, foot);
  // Ski: 1.98 m, rockered tip and tail, sidecut slightly exaggerated so it reads at distance, steel edge, painted tip.
  g.alpha = -0.86;
  const L0 = 0.86, L1 = -1.12, n = 26, sk: Vector3[][] = [], cols: Rgb[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, z = L0 + (L1 - L0) * t, tip = Math.max(0, (t - 0.74) / 0.26), tail = Math.max(0, (0.15 - t) / 0.15);
    const w = (0.055 + 0.015 * Math.pow(Math.abs(t - 0.45) * 2, 2)) * Math.sqrt(Math.max(0.03, 1 - Math.pow(tip, 5) * 0.98)) * (1 - 0.30 * tail * tail);
    const h = 0.008 + 0.175 * tip * tip + 0.055 * tail * tail, th2 = 0.021 - 0.012 * Math.max(tip, tail);
    sk.push([vec(hx - w, h, z), vec(hx + w, h, z), vec(hx + w * 0.93, h + th2, z), vec(hx + w * 0.3, h + th2 + 0.003, z), vec(hx - w * 0.3, h + th2 + 0.003, z), vec(hx - w * 0.93, h + th2, z)].reverse());
    cols.push(t > 0.80 ? SHELL : t > 0.755 ? BONE : t < 0.06 ? SHELL : t < 0.09 ? BONE : SKI);
  }
  g.loft(sk, i => cols[i], () => foot);
  g.alpha = -0.4;
  g.box(hx, 0.040, -0.215, 0.070, 0.034, 0.070, BLACK, foot); g.box(hx, 0.046, 0.150, 0.064, 0.046, 0.085, BLACK, foot);
  g.alpha = 0;
}

const _x = new Vector3(), _y = new Vector3(), _z = new Vector3(), _m = new Matrix4();

/** Skinned figure driven by explicit bone transforms in root space. */
export class SkierRig {
  readonly root = new Group();
  readonly mesh: SkinnedMesh;
  readonly triangles: number;
  private bones: Bone[];

  constructor(mat: ShaderMaterial, scope: ResourceScope) {
    const rest = restPositions(), builder = buildSkier();
    this.bones = rest.map(p => { const b = new Bone(); b.position.copy(p); return b; });
    this.triangles = builder.triangles;
    this.mesh = new SkinnedMesh(scope.add(builder.build()), mat);
    this.mesh.frustumCulled = false;
    this.mesh.add(...this.bones);
    this.mesh.updateMatrixWorld(true);
    const skeleton = new Skeleton(this.bones);
    this.mesh.bind(skeleton);
    scope.onDispose(() => skeleton.dispose());
    this.root.add(this.mesh);
  }

  /** Places a bone at `p` with its +Y along `up` and its +Z as close as possible to `back`. */
  set(i: number, p: Vector3, up: Vector3, back: Vector3): void {
    const b = this.bones[i];
    _y.copy(up).normalize();
    _x.crossVectors(_y, back);
    if (_x.lengthSq() < 1e-8) _x.set(1, 0, 0);
    _x.normalize(); _z.crossVectors(_x, _y);
    b.position.copy(p);
    b.quaternion.setFromRotationMatrix(_m.makeBasis(_x, _y, _z));
  }
}
