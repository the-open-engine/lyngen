import { Bone, Group, Matrix4, Skeleton, SkinnedMesh, Vector3, type ShaderMaterial } from 'three';
import type { ResourceScope } from '../core/scope';
import { GeoBuilder, vec, type Rgb, type Skin } from '../world/geoBuilder';

export const B = { pelvis: 0, spine: 1, chest: 2, head: 3, uarm: 4, farm: 5, pole: 6, thigh: 7, shin: 8, foot: 9 } as const;
/** Left limbs start at bone 4, right limbs at bone 10. */
export const SIDE = 6;
export const LEN = { thigh: 0.43, shin: 0.41, uarm: 0.29, farm: 0.27, ankle: 0.13, pole: 1.13 } as const;

const NAVY: Rgb = [0.007, 0.0116, 0.0242], SLATE: Rgb = [0.013, 0.0203, 0.0369], BERRY: Rgb = [0.5776, 0.0648, 0.0252];
const HELMET: Rgb = [0.0242, 0.0343, 0.0648], PACK: Rgb = [0.02, 0.031, 0.052], BLACK: Rgb = [0.005, 0.007, 0.013];
const LENS: Rgb = [0.012, 0.05, 0.055], SKI: Rgb = [0.03, 0.045, 0.085], METAL: Rgb = [0.12, 0.15, 0.2];

const HIP_Y = LEN.ankle + LEN.shin + LEN.thigh, SHO_Y = HIP_Y + 0.52, HX = 0.105, SX = 0.205;

/** Rest positions of every bone. All rest rotations are identity. */
function restPositions(): Vector3[] {
  const p: Vector3[] = [vec(0, HIP_Y, 0), vec(0, HIP_Y + 0.16, 0), vec(0, HIP_Y + 0.34, 0), vec(0, HIP_Y + 0.6, 0)];
  for (const s of [-1, 1]) p.push(
    vec(s * SX, SHO_Y, 0), vec(s * SX, SHO_Y - LEN.uarm, 0), vec(s * SX, SHO_Y - LEN.uarm - LEN.farm, 0),
    vec(s * HX, HIP_Y, 0), vec(s * HX, HIP_Y - LEN.thigh, 0), vec(s * HX, LEN.ankle, 0));
  return p;
}

interface EllipseSpec { cx: number; y: number; cz: number; rx: number; rz: number; n: number }
const ellipse = ({ cx, y, cz, rx, rz, n }: EllipseSpec) =>
  Array.from({ length: n }, (_, k) => vec(cx + Math.cos((k / n) * 6.28319) * rx, y, cz - Math.sin((k / n) * 6.28319) * rz));

type Row = [y: number, rx: number, rz: number, z: number, c: Rgb, skin: Skin];
function column(g: GeoBuilder, x: number, rows: Row[], n: number): void {
  g.loft(rows.map(r => ellipse({ cx: x, y: r[0], cz: r[3], rx: r[1], rz: r[2], n })), i => rows[i][4], i => rows[i][5]);
}

function buildSkier(): GeoBuilder {
  const g = new GeoBuilder(), P: Skin = [0, 1, 0, 0], C: Skin = [2, 1, 0, 0], H: Skin = [3, 1, 0, 0];
  const mix = (a: number, b: number, t: number): Skin => [a, 1 - t, b, t];
  // Jacket: boxy hem, one berry band across chest and shoulders, raised collar.
  const y = HIP_Y;
  column(g, 0, [
    [y - 0.15, 0.178, 0.150, 0.01, NAVY, P], [y - 0.13, 0.192, 0.162, 0.01, NAVY, P], [y, 0.186, 0.152, 0.005, NAVY, P], [y + 0.1, 0.172, 0.135, 0, NAVY, mix(0, 1, 0.5)],
    [y + 0.2, 0.176, 0.135, 0, NAVY, mix(1, 2, 0.2)], [y + 0.3, 0.196, 0.143, 0, NAVY, mix(1, 2, 0.6)], [y + 0.375, 0.21, 0.146, 0, NAVY, C],
    [y + 0.38, 0.212, 0.148, 0, BERRY, C], [y + 0.45, 0.216, 0.143, 0, BERRY, C], [y + 0.455, 0.215, 0.141, 0, NAVY, C], [y + 0.52, 0.185, 0.122, 0, NAVY, C],
    [y + 0.565, 0.115, 0.098, 0, NAVY, C], [y + 0.63, 0.092, 0.092, -0.005, NAVY, mix(2, 3, 0.4)], [y + 0.635, 0.07, 0.07, -0.005, BLACK, mix(2, 3, 0.4)],
  ], 14);
  // Pack.
  const py = y + 0.33;
  g.loft([[-0.21, 0.09, 0.045], [-0.17, 0.125, 0.07], [0.1, 0.13, 0.078], [0.19, 0.11, 0.06], [0.22, 0.06, 0.03]].map(([dy, rx, rz]) => ellipse({ cx: 0, y: py + dy, cz: 0.185, rx, rz, n: 10 })), () => PACK, () => C);
  g.loft([[-0.1, 0.075, 0.03], [0.02, 0.08, 0.034]].map(([dy, rx, rz]) => ellipse({ cx: 0, y: py + dy, cz: 0.25, rx, rz, n: 8 })), () => BLACK, () => C);
  // Head: chin guard, helmet shell with a small brim, one-piece lens.
  const hy = y + 0.735;
  column(g, 0, [[hy - 0.13, 0.062, 0.07, -0.01, BLACK, H], [hy - 0.06, 0.088, 0.105, -0.015, BLACK, H], [hy + 0.03, 0.09, 0.11, -0.01, BLACK, H]], 12);
  column(g, 0, [
    [hy - 0.075, 0.108, 0.098, 0.035, HELMET, H], [hy - 0.02, 0.122, 0.126, 0.015, HELMET, H], [hy + 0.05, 0.126, 0.142, 0, HELMET, H], [hy + 0.055, 0.128, 0.146, 0, HELMET, H],
    [hy + 0.11, 0.116, 0.134, 0.004, HELMET, H], [hy + 0.155, 0.085, 0.1, 0.008, HELMET, H], [hy + 0.18, 0.04, 0.05, 0.01, HELMET, H],
  ], 14);
  const lens = (r: number, dy: number) => Array.from({ length: 9 }, (_, k) => { const a = (-62 + k * 15.5) * Math.PI / 180; return vec(Math.sin(a) * r * 0.9, hy + dy, -Math.cos(a) * r * 1.1 + 0.005); });
  const rows: [number, number, Rgb, number][] = [[0.118, -0.052, BLACK, 0], [0.136, -0.044, BLACK, 0], [0.139, -0.034, LENS, -0.95], [0.142, 0.0, LENS, -0.95], [0.14, 0.032, LENS, -0.95], [0.138, 0.04, BLACK, 0], [0.12, 0.05, BLACK, 0]];
  for (let i = 0; i < rows.length - 1; i++) {
    const a = lens(rows[i][0], rows[i][1]), b = lens(rows[i + 1][0], rows[i + 1][1]), isLens = i >= 2 && i < 4;
    g.alpha = isLens ? -0.95 : 0;
    for (let k = 0; k < 8; k++) for (const t of [[a[k], a[k + 1], b[k + 1]], [a[k], b[k + 1], b[k]]]) g.loftTri({ a: t[1], b: t[0], c: t[2], col: isLens ? LENS : BLACK, skin: H, centre: vec(0, hy, 0) });
  }
  g.alpha = 0;
  for (const s of [-1, 1] as const) limbs(g, s, s < 0 ? 0 : SIDE, mix);
  return g;
}

function limbs(g: GeoBuilder, s: -1 | 1, o: number, mix: (a: number, b: number, t: number) => Skin): void {
  const ua = B.uarm + o, fa = B.farm + o, po = B.pole + o, th = B.thigh + o, sh = B.shin + o, fo = B.foot + o;
  const one = (b: number): Skin => [b, 1, 0, 0], x = s * SX, ey = SHO_Y - LEN.uarm, wy = ey - LEN.farm;
  // Sleeve, listed bottom to top so the surface faces out.
  column(g, x, [
    [wy + 0.02, 0.05, 0.05, 0, NAVY, one(fa)], [wy + 0.05, 0.055, 0.056, 0, NAVY, one(fa)], [ey - 0.08, 0.057, 0.06, 0, NAVY, mix(fa, ua, 0.1)], [ey, 0.06, 0.064, 0, NAVY, mix(fa, ua, 0.5)],
    [ey + 0.08, 0.064, 0.068, 0, NAVY, mix(fa, ua, 0.9)], [ey + 0.175, 0.07, 0.076, 0, NAVY, one(ua)], [ey + 0.18, 0.071, 0.078, 0, BERRY, one(ua)], [ey + 0.225, 0.073, 0.08, 0, BERRY, one(ua)],
    [ey + 0.23, 0.073, 0.08, 0, NAVY, one(ua)], [SHO_Y + 0.02, 0.066, 0.078, 0, NAVY, mix(ua, B.chest, 0.4)], [SHO_Y + 0.055, 0.035, 0.05, 0, NAVY, mix(ua, B.chest, 0.6)],
  ], 10);
  // Glove closed around the grip.
  column(g, x, [[wy - 0.065, 0.034, 0.038, -0.01, BLACK, one(po)], [wy - 0.03, 0.05, 0.056, -0.01, BLACK, one(po)], [wy + 0.02, 0.048, 0.054, 0, BLACK, one(po)], [wy + 0.05, 0.042, 0.044, 0, BLACK, mix(po, fa, 0.6)]], 8);
  const pole = one(po);
  g.limb({ a: vec(x, wy - 0.11, -0.03), b: vec(x, wy + 0.075, -0.03), ra: 0.017, rb: 0.02, sides: 6, col: BERRY, skin: pole });
  g.limb({ a: vec(x, wy - LEN.pole, -0.03), b: vec(x, wy - 0.1, -0.03), ra: 0.008, rb: 0.012, sides: 5, col: METAL, skin: pole });
  g.limb({ a: vec(x, wy - LEN.pole + 0.075, -0.03), b: vec(x, wy - LEN.pole + 0.09, -0.03), ra: 0.055, rb: 0.045, sides: 8, col: BLACK, skin: pole });
  // Trousers, loose over the boot.
  const hx = s * HX, ky = LEN.ankle + LEN.shin;
  column(g, hx, [
    [LEN.ankle + 0.035, 0.074, 0.088, 0.008, SLATE, one(sh)], [LEN.ankle + 0.06, 0.088, 0.104, 0.008, SLATE, one(sh)], [LEN.ankle + 0.2, 0.079, 0.09, 0.008, SLATE, one(sh)], [ky - 0.08, 0.074, 0.08, 0, SLATE, mix(sh, th, 0.12)],
    [ky, 0.076, 0.084, -0.006, SLATE, mix(sh, th, 0.5)], [ky + 0.09, 0.082, 0.09, -0.002, SLATE, mix(sh, th, 0.9)], [ky + 0.26, 0.095, 0.108, 0, SLATE, one(th)],
    [HIP_Y - 0.06, 0.1, 0.122, 0.005, SLATE, mix(th, B.pelvis, 0.35)], [HIP_Y + 0.05, 0.085, 0.11, 0.005, SLATE, one(B.pelvis)],
  ], 10);
  // Boot: cuff and shell.
  g.alpha = -0.5;
  const foot = one(fo);
  column(g, hx, [[0.05, 0.05, 0.06, 0.02, BLACK, foot], [0.1, 0.056, 0.074, 0.015, HELMET, foot], [LEN.ankle + 0.07, 0.056, 0.07, 0, HELMET, foot], [LEN.ankle + 0.13, 0.056, 0.066, -0.01, BLACK, foot]], 8);
  const shell = (z: number, w: number, h: number) => [vec(hx + w, 0.03, z), vec(hx + w, 0.03 + h * 0.7, z), vec(hx + w * 0.5, 0.03 + h, z), vec(hx - w * 0.5, 0.03 + h, z), vec(hx - w, 0.03 + h * 0.7, z), vec(hx - w, 0.03, z)].reverse();
  g.loft([shell(0.12, 0.034, 0.07), shell(0.09, 0.046, 0.1), shell(-0.05, 0.05, 0.1), shell(-0.16, 0.044, 0.062), shell(-0.19, 0.03, 0.04)], () => HELMET, () => foot);
  // Ski: rockered tip and tail, berry tip, sidecut slightly exaggerated so it reads at distance.
  g.alpha = -0.9;
  const L0 = 0.84, L1 = -1.06, n = 16, sk: Vector3[][] = [], cols: Rgb[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, z = L0 + (L1 - L0) * t, tip = Math.max(0, (t - 0.76) / 0.24), tail = Math.max(0, (0.16 - t) / 0.16);
    const w = (0.058 + 0.012 * Math.pow(Math.abs(t - 0.45) * 2, 2)) * Math.sqrt(Math.max(0.04, 1 - Math.pow(tip, 4) * 0.97)) * (1 - 0.35 * tail * tail);
    const y = 0.008 + 0.16 * tip * tip + 0.07 * tail * tail, th2 = 0.022 - 0.012 * Math.max(tip, tail);
    sk.push([vec(hx - w, y, z), vec(hx + w, y, z), vec(hx + w, y + th2, z), vec(hx - w, y + th2, z)].reverse());
    cols.push(t > 0.86 ? BERRY : t > 0.3 && t < 0.62 ? BLACK : SKI);
  }
  g.loft(sk, i => cols[i], () => foot);
  g.alpha = 0;
  g.limb({ a: vec(hx, 0.045, 0.15), b: vec(hx, 0.045, -0.2), ra: 0.03, rb: 0.026, sides: 6, col: METAL, skin: foot });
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
