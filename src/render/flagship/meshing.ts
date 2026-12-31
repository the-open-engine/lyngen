import { BufferAttribute, BufferGeometry, Matrix4, Vector3 } from 'three';

/** Material ids understood by the prop shader. */
export const MAT = { plank: 0, snow: 1, glow: 2, timber: 3, metal: 4, bark: 5 } as const;

export type V3 = [number, number, number];

/** Collects quads and tubes into one buffer: position, normal, uv, colour + material, occlusion. */
export class Mesher {
  private readonly p: number[] = [];
  private readonly n: number[] = [];
  private readonly t: number[] = [];
  private readonly c: number[] = [];
  private readonly m = new Matrix4();
  private readonly v = new Vector3();
  color: V3 = [1, 1, 1];
  mat: number = MAT.timber;
  /** Occlusion at the bottom and top of whatever is added next. */
  ao: [number, number] = [1, 1];

  /** Vertices so far. */
  get count(): number {
    return this.p.length / 3;
  }

  setTransform(x: number, y: number, z: number, yaw = 0): this {
    this.m.makeRotationY(yaw).setPosition(x, y, z);
    return this;
  }

  paint(color: V3, mat: number, ao: [number, number] = [1, 1]): this {
    this.color = color;
    this.mat = mat;
    this.ao = ao;
    return this;
  }

  private vert(x: V3, n: V3, u: number, v: number, ao: number): void {
    this.v.set(...x).applyMatrix4(this.m);
    this.p.push(this.v.x, this.v.y, this.v.z);
    this.v.set(...n).transformDirection(this.m);
    this.n.push(this.v.x, this.v.y, this.v.z);
    this.t.push(u, v);
    this.c.push(this.color[0], this.color[1], this.color[2], this.mat + Math.min(0.99, ao) * 0.98);
  }

  /** Corners counter-clockwise seen from outside. uv is in metres so boards keep a real width. */
  quad(a: V3, b: V3, c: V3, d: V3, normals?: [V3, V3, V3, V3]): this {
    const e1: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const e2: V3 = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    const x = e1[1] * e2[2] - e1[2] * e2[1];
    const y = e1[2] * e2[0] - e1[0] * e2[2];
    const z = e1[0] * e2[1] - e1[1] * e2[0];
    const l = Math.hypot(x, y, z) || 1;
    const n: V3 = [x / l, y / l, z / l];
    const w = Math.hypot(...e1);
    const h = Math.hypot(...e2);
    const N = normals ?? [n, n, n, n];
    const [lo, hi] = this.ao;
    this.vert(a, N[0], 0, 0, lo); this.vert(b, N[1], w, 0, lo); this.vert(c, N[2], w, h, hi);
    this.vert(a, N[0], 0, 0, lo); this.vert(c, N[2], w, h, hi); this.vert(d, N[3], 0, h, hi);
    return this;
  }

  box(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number): this {
    const x0 = cx - sx / 2, x1 = cx + sx / 2, y0 = cy - sy / 2, y1 = cy + sy / 2, z0 = cz - sz / 2, z1 = cz + sz / 2;
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]);
    this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]);
    this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]);
    this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]);
    const [lo, hi] = this.ao;
    this.ao = [hi, hi];
    this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]);
    this.ao = [lo, lo];
    this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]);
    this.ao = [lo, hi];
    return this;
  }

  /** Tapered tube between two points with smooth normals. */
  tube(a: V3, b: V3, ra: number, rb: number, sides = 6, vScale = 1): this {
    const d = new Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const len = d.length() || 1;
    d.multiplyScalar(1 / len);
    const s = new Vector3(Math.abs(d.y) > 0.9 ? 1 : 0, Math.abs(d.y) > 0.9 ? 0 : 1, 0).cross(d).normalize();
    const t = new Vector3().crossVectors(d, s);
    const [lo, hi] = this.ao;
    for (let i = 0; i < sides; i++) {
      const u0 = (i / sides) * Math.PI * 2;
      const u1 = ((i + 1) / sides) * Math.PI * 2;
      const n0: V3 = [s.x * Math.cos(u0) + t.x * Math.sin(u0), s.y * Math.cos(u0) + t.y * Math.sin(u0), s.z * Math.cos(u0) + t.z * Math.sin(u0)];
      const n1: V3 = [s.x * Math.cos(u1) + t.x * Math.sin(u1), s.y * Math.cos(u1) + t.y * Math.sin(u1), s.z * Math.cos(u1) + t.z * Math.sin(u1)];
      const at = (o: V3, n: V3, r: number): V3 => [o[0] + n[0] * r, o[1] + n[1] * r, o[2] + n[2] * r];
      const A = at(a, n0, ra), B = at(a, n1, ra), C = at(b, n1, rb), D = at(b, n0, rb);
      const v = len * vScale;
      this.vert(A, n0, i / sides, 0, lo); this.vert(B, n1, (i + 1) / sides, 0, lo); this.vert(C, n1, (i + 1) / sides, v, hi);
      this.vert(A, n0, i / sides, 0, lo); this.vert(C, n1, (i + 1) / sides, v, hi); this.vert(D, n0, i / sides, v, hi);
    }
    return this;
  }

  /** Raw triangle strip row used by foliage: explicit normals and atlas uv. */
  tri(a: V3, b: V3, c: V3, na: V3, nb: V3, nc: V3, ta: [number, number], tb: [number, number], tc: [number, number], aa: number, ab: number, ac: number): void {
    this.vert(a, na, ta[0], ta[1], aa);
    this.vert(b, nb, tb[0], tb[1], ab);
    this.vert(c, nc, tc[0], tc[1], ac);
  }

  get triangles(): number {
    return this.p.length / 9;
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.p), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.n), 3));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(this.t), 2));
    g.setAttribute('aTint', new BufferAttribute(new Float32Array(this.c), 4));
    return g;
  }
}
