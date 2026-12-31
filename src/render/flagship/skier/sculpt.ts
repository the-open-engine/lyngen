import { BufferAttribute, BufferGeometry, Color, Matrix4, Vector3 } from 'three';
import { clamp, smoothstep } from '../../../core/math.ts';

/** Up to three bone influences: [bone, weight, bone, weight, ...]. */
export type Influence = readonly number[];
export type Skin = (p: Vector3, u: number) => Influence;

export interface Style {
  color: string;
  /** Material id understood by the skier shader. */
  part: number;
  rough: number;
  metal?: number;
  ao?: number | ((p: Vector3, u: number) => number);
}

/** One cross-section of a loft. Front is -z, back is +z. `n` is the superellipse exponent: 2 round, 5 boxy. */
export interface Ring { y: number; rx: number; rf: number; rb: number; x?: number; z?: number; n?: number }

export const ring = (y: number, rx: number, rf = rx, rb = rf, z = 0, n = 2, x = 0): Ring => ({ y, rx, rf, rb, z, n, x });

const cr = (a: number, b: number, c: number, d: number, t: number): number =>
  0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);

/** Smooth surface through a stack of rings. `at(u, k)`: u turns from the back through +x, k is a ring index. */
export class Loft {
  readonly rings: readonly Ring[];

  constructor(rings: readonly Ring[]) {
    this.rings = rings;
  }

  at(u: number, k: number, out: Vector3, offset = 0): Vector3 {
    const R = this.rings;
    const i = clamp(Math.floor(k), 0, R.length - 2);
    const t = k - i;
    const [a, b, c, d] = [R[Math.max(0, i - 1)], R[i], R[i + 1], R[Math.min(R.length - 1, i + 2)]];
    const g = (f: (r: Ring) => number): number => cr(f(a), f(b), f(c), f(d), t);
    const th = u * Math.PI * 2;
    const s = Math.sin(th);
    const co = Math.cos(th);
    const n = b.n! + (c.n! - b.n!) * t;
    const rx = Math.max(0.001, g(r => r.rx) + offset);
    const rz = Math.max(0.001, g(r => (co < 0 ? r.rf : r.rb)) + offset);
    const rad = Math.pow(Math.pow(Math.abs(s) / rx, n) + Math.pow(Math.abs(co) / rz, n), -1 / n);
    return out.set(g(r => r.x!) + s * rad, b.y + (c.y - b.y) * t, g(r => r.z!) + co * rad);
  }

  /** Ring index at a height, for lofts that rise monotonically. */
  indexAt(y: number): number {
    const R = this.rings;
    for (let i = 0; i < R.length - 1; i++) if (y <= R[i + 1].y) return i + clamp((y - R[i].y) / (R[i + 1].y - R[i].y || 1), 0, 1);
    return R.length - 1;
  }
}

/** Accumulates skinned, coloured grids into one buffer. */
export class Sculptor {
  private readonly p: number[] = [];
  private readonly n: number[] = [];
  private readonly t: number[] = [];
  private readonly c: number[] = [];
  private readonly m: number[] = [];
  private readonly si: number[] = [];
  private readonly sw: number[] = [];
  private readonly idx: number[] = [];
  private readonly tint = new Color();

  get triangles(): number {
    return this.idx.length / 3;
  }

  /**
   * Adds a (cols x rows) grid. `f` places a vertex and may set its uv. Normals come from the finished grid, so any shape
   * shades smoothly; `wrap` joins the first and last column.
   */
  grid(cols: number, rows: number, wrap: boolean, f: (u: number, v: number, out: Vector3) => [number, number], style: Style, skin: Skin, outward: (p: Vector3, i: number, j: number) => Vector3): this {
    const base = this.p.length / 3;
    const W = cols + 1;
    const pts: Vector3[] = [];
    const uvs: [number, number][] = [];
    for (let j = 0; j <= rows; j++) {
      for (let i = 0; i <= cols; i++) {
        const v = new Vector3();
        uvs.push(f(i / cols, j / rows, v));
        pts.push(v);
      }
    }
    const at = (i: number, j: number): Vector3 => {
      const c = wrap ? (i + cols) % cols : clamp(i, 0, cols);
      return pts[clamp(j, 0, rows) * W + c];
    };
    const du = new Vector3();
    const dv = new Vector3();
    const nn = new Vector3();
    const normals: Vector3[] = [];
    let facing = 0;
    for (let j = 0; j <= rows; j++) {
      for (let i = 0; i <= cols; i++) {
        du.subVectors(at(i + 1, j), at(i - 1, j));
        dv.subVectors(at(i, j + 1), at(i, j - 1));
        // Pinched rows (caps) have no width; borrow the direction from the neighbour row.
        if (du.lengthSq() < 1e-8) du.subVectors(at(i + 1, j === 0 ? 1 : j - 1), at(i - 1, j === 0 ? 1 : j - 1));
        nn.crossVectors(du, dv);
        if (nn.lengthSq() < 1e-14) nn.copy(outward(pts[j * W + i], i, j));
        nn.normalize();
        facing += nn.dot(outward(pts[j * W + i], i, j));
        normals.push(nn.clone());
      }
    }
    const flip = facing < 0;
    this.tint.set(style.color);
    pts.forEach((v, k) => {
      const nrm = normals[k];
      if (flip) nrm.negate();
      this.p.push(v.x, v.y, v.z);
      this.n.push(nrm.x, nrm.y, nrm.z);
      this.t.push(...uvs[k]);
      this.c.push(this.tint.r, this.tint.g, this.tint.b);
      const u = (k % W) / cols;
      const ao = typeof style.ao === 'function' ? style.ao(v, u) : style.ao ?? 1;
      this.m.push(style.part, style.rough, style.metal ?? 0, clamp(ao, 0, 1));
      const inf = skin(v, u);
      let sum = 0;
      for (let q = 1; q < inf.length; q += 2) sum += inf[q];
      for (let q = 0; q < 4; q++) {
        this.si.push(inf[q * 2] ?? 0);
        this.sw.push((inf[q * 2 + 1] ?? 0) / sum);
      }
    });
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const a = base + j * W + i;
        const b = a + 1;
        const c = a + W;
        const d = c + 1;
        if (flip) this.idx.push(a, c, b, b, c, d);
        else this.idx.push(a, b, c, b, d, c);
      }
    }
    return this;
  }

  /** Closed tube of rings. uv.x is the turn (0 = back, 0.5 = front), uv.y the bind height in metres. */
  loft(l: Loft, sides: number, perRing: number, style: Style, skin: Skin, o: { xf?: Matrix4; shape?: (p: Vector3, u: number, k: number) => void } = {}): this {
    const last = l.rings.length - 1;
    const c = new Vector3();
    return this.grid(sides, last * perRing, true, (u, v, out) => {
      const k = v * last;
      l.at(u % 1, k, out);
      o.shape?.(out, u, k);
      const uv: [number, number] = [u, out.y];
      if (o.xf) out.applyMatrix4(o.xf);
      return uv;
    }, style, skin, (p, _i, j) => {
      const k = (j / (last * perRing)) * last;
      const r = l.rings[Math.round(k)];
      c.set(r.x!, l.rings[Math.round(k)].y, r.z!);
      // Away from the spine of the loft, biased outwards at the two ends.
      if (o.xf) c.applyMatrix4(o.xf);
      return c.subVectors(p, c);
    });
  }

  /** Rounded box, for buckles, bindings, lamps and pack parts. */
  block(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, style: Style, bone: number, xf?: Matrix4, sides = 8, n = 5): this {
    const hx = sx / 2;
    const hz = sz / 2;
    const b = Math.min(hx, hz, sy / 2) * 0.35;
    const y0 = cy - sy / 2;
    const y1 = cy + sy / 2;
    const r = (y: number, k: number): Ring => ring(y, hx * k, hz * k, hz * k, cz, n, cx);
    const off = 1 - b / Math.max(hx, hz);
    return this.loft(new Loft([r(y0, 0.02), r(y0 + 1e-4, off), r(y0 + b, 1), r(y1 - b, 1), r(y1 - 1e-4, off), r(y1, 0.02)]), sides, 1, style, () => [bone, 1], { xf });
  }

  /** Straight rod between two bind-space points. */
  rod(a: Vector3, b: Vector3, ra: number, rb: number, style: Style, bone: number, sides = 6): this {
    const len = a.distanceTo(b);
    const y = new Vector3().subVectors(b, a).normalize();
    const x = new Vector3(Math.abs(y.x) > 0.8 ? 0 : 1, 0, Math.abs(y.x) > 0.8 ? 1 : 0).cross(y).normalize();
    const z = new Vector3().crossVectors(x, y);
    const xf = new Matrix4().makeBasis(x, y, z).setPosition(a);
    return this.loft(new Loft([ring(0, 0.0005), ring(0.0005, ra), ring(len - 0.0005, rb), ring(len, 0.0005)]), sides, 1, style, () => [bone, 1], { xf });
  }

  /** Webbing: a flat strip with rounded edges that follows points on a surface. uv.y runs along it in metres. */
  strap(path: { p: Vector3; n: Vector3 }[], width: number, thick: number, style: Style, skin: Skin, closed = false): this {
    const across = new Vector3();
    const dir = new Vector3();
    const prof: [number, number][] = [[-0.5, -0.2], [-0.44, 1], [0.44, 1], [0.5, -0.2]];
    const N = path.length;
    let run = 0;
    const dist = path.map((q, i) => (i === 0 ? 0 : (run += q.p.distanceTo(path[i - 1].p))));
    return this.grid(3, N - 1, false, (u, v, out) => {
      const i = Math.round(v * (N - 1));
      const q = path[i];
      const a = path[closed ? (i - 1 + N - 1) % (N - 1) : Math.max(0, i - 1)].p;
      const b = path[closed ? (i + 1) % (N - 1) : Math.min(N - 1, i + 1)].p;
      dir.subVectors(b, a).normalize();
      across.crossVectors(dir, q.n).normalize();
      const [w, h] = prof[Math.round(u * 3)];
      out.copy(q.p).addScaledVector(across, w * width).addScaledVector(q.n, h * thick);
      return [w, dist[i]];
    }, style, skin, (_, _i, j) => path[j].n);
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    const f = (a: number[], n: number): BufferAttribute => new BufferAttribute(new Float32Array(a), n);
    g.setAttribute('position', f(this.p, 3));
    g.setAttribute('normal', f(this.n, 3));
    g.setAttribute('uv', f(this.t, 2));
    g.setAttribute('color', f(this.c, 3));
    g.setAttribute('aMat', f(this.m, 4));
    g.setAttribute('skinIndex', new BufferAttribute(new Uint16Array(this.si), 4));
    g.setAttribute('skinWeight', f(this.sw, 4));
    g.setIndex(this.idx);
    return g;
  }
}

/** Blends bone `a` above `y + h` into `b` below `y - h`, through `mid` at the joint. */
export function hinge(y: number, h: number, a: number, mid: number, b: number): Skin {
  return p => {
    const t = (p.y - y) / h;
    if (t >= 1) return [a, 1];
    if (t <= -1) return [b, 1];
    const k = smoothstep(0, 1, Math.abs(t));
    return t > 0 ? [a, k, mid, 1 - k] : [b, k, mid, 1 - k];
  };
}
