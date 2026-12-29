import { BufferAttribute, BufferGeometry, Matrix4, Vector3 } from 'three';

export type Rgb = readonly [number, number, number];
/** Up to two bones per vertex: [bone, weight, bone, weight]. */
export type Skin = readonly [number, number, number, number];

export interface BoxSpec { cx: number; cy: number; cz: number; sx: number; sy: number; sz: number; col: Rgb }
export interface LimbSpec { a: Vector3; b: Vector3; ra: number; rb: number; sides: number; col: Rgb; skin?: Skin; cap?: boolean }
export interface LoftTriSpec { a: Vector3; b: Vector3; c: Vector3; col: Rgb; skin: Skin; centre: Vector3 }

const X = new Vector3(), Y = new Vector3(), Z = new Vector3();

/** Small triangle-soup builder for the `aCol` prop shader. Positions go through the current matrix. */
export class GeoBuilder {
  private pos: number[] = []; private nor: number[] = []; private col: number[] = [];
  private si: number[] = []; private sw: number[] = [];
  readonly m = new Matrix4();
  /** Emissive amount when positive, gloss override when negative. */
  alpha = 0;

  get triangles(): number { return this.pos.length / 9; }

  private vert(p: Vector3, n: Vector3, c: Rgb, s?: Skin): void {
    this.pos.push(p.x, p.y, p.z); this.nor.push(n.x, n.y, n.z); this.col.push(c[0], c[1], c[2], this.alpha);
    if (s) { this.si.push(s[0], s[2], 0, 0); this.sw.push(s[1], s[3], 0, 0); }
  }

  /** Flat triangle, counter-clockwise from outside. */
  tri(a: Vector3, b: Vector3, c: Vector3, col: Rgb): void {
    X.copy(a).applyMatrix4(this.m); Y.copy(b).applyMatrix4(this.m); Z.copy(c).applyMatrix4(this.m);
    const n = new Vector3().subVectors(Y, X).cross(new Vector3().subVectors(Z, X)).normalize();
    this.vert(X, n, col); this.vert(Y, n, col); this.vert(Z, n, col);
  }

  /** Triangle whose normals blend from flat toward radial about the origin. */
  softTri(a: Vector3, b: Vector3, c: Vector3, col: Rgb, soft: number): void {
    const n = new Vector3().subVectors(b, a).cross(new Vector3().subVectors(c, a)).normalize();
    for (const p of [a, b, c]) this.vert(p, p.clone().normalize().lerp(n, 1 - soft).normalize(), col);
  }

  /** Skinned triangle with normals pointing away from `centre`, for shells such as a goggle lens. */
  loftTri(spec: LoftTriSpec): void {
    for (const p of [spec.a, spec.b, spec.c]) this.vert(p, new Vector3().subVectors(p, spec.centre).normalize(), spec.col, spec.skin);
  }

  quad(a: Vector3, b: Vector3, c: Vector3, d: Vector3, col: Rgb): void { this.tri(a, b, c, col); this.tri(a, c, d, col); }

  /** Axis-aligned box from centre and full size. */
  box(spec: BoxSpec): void {
    const { cx, cy, cz, sx, sy, sz, col } = spec;
    const x = sx / 2, y = sy / 2, z = sz / 2, p = (a: number, b: number, c: number) => new Vector3(cx + a * x, cy + b * y, cz + c * z);
    this.quad(p(-1, -1, 1), p(1, -1, 1), p(1, 1, 1), p(-1, 1, 1), col);
    this.quad(p(1, -1, -1), p(-1, -1, -1), p(-1, 1, -1), p(1, 1, -1), col);
    this.quad(p(1, -1, 1), p(1, -1, -1), p(1, 1, -1), p(1, 1, 1), col);
    this.quad(p(-1, -1, -1), p(-1, -1, 1), p(-1, 1, 1), p(-1, 1, -1), col);
    this.quad(p(-1, 1, 1), p(1, 1, 1), p(1, 1, -1), p(-1, 1, -1), col);
    this.quad(p(-1, -1, -1), p(1, -1, -1), p(1, -1, 1), p(-1, -1, 1), col);
  }

  /**
   * Smooth surface through stacked rings. Rings must run so that (ring order) x (point order) faces outward:
   * points counter-clockwise when seen from the last ring. `cap` closes both ends.
   */
  loft(rings: Vector3[][], col: (ring: number, k: number) => Rgb, skin?: (ring: number) => Skin, cap = true): void {
    const n = rings[0].length, P = rings.map(r => r.map(p => p.clone().applyMatrix4(this.m)));
    const mid = P.map(r => r.reduce((s, p) => s.add(p), new Vector3()).multiplyScalar(1 / n));
    const N = P.map((r, i) => r.map((_, k) => {
      const around = new Vector3().subVectors(r[(k + 1) % n], r[(k + n - 1) % n]);
      const along = new Vector3().subVectors(P[Math.min(i + 1, P.length - 1)][k], P[Math.max(i - 1, 0)][k]);
      const v = around.cross(along);
      if (v.lengthSq() < 1e-14) v.subVectors(r[k], mid[i]);
      if (v.lengthSq() < 1e-14) v.set(0, 1, 0);
      return v.normalize();
    }));
    const put = (i: number, k: number) => this.vert(P[i][k % n], N[i][k % n], col(i, k % n), skin?.(i));
    for (let i = 0; i < P.length - 1; i++) for (let k = 0; k < n; k++) {
      put(i, k); put(i, k + 1); put(i + 1, k + 1);
      put(i, k); put(i + 1, k + 1); put(i + 1, k);
    }
    if (!cap) return;
    for (const [i, flip] of [[0, true], [P.length - 1, false]] as const) {
      const other = P[i === 0 ? 1 : i - 1], nn = new Vector3();
      nn.subVectors(mid[i], other.reduce((s, p) => s.add(p), new Vector3()).multiplyScalar(1 / n)).normalize();
      for (let k = 0; k < n; k++) {
        const a = P[i][k], b = P[i][(k + 1) % n], c = col(i, k), s = skin?.(i);
        this.vert(mid[i], nn, c, s); this.vert(flip ? b : a, nn, c, s); this.vert(flip ? a : b, nn, c, s);
      }
    }
  }

  /** Tapered round limb between two points. */
  limb(spec: LimbSpec): void {
    const { a, b, ra, rb, sides, col, skin, cap = true } = spec;
    this.loft([ring(a, b, ra, sides), ring(a, b, rb, sides, true)], () => col, skin && (() => skin), cap);
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.nor), 3));
    g.setAttribute('aCol', new BufferAttribute(new Float32Array(this.col), 4));
    if (this.si.length) {
      g.setAttribute('skinIndex', new BufferAttribute(new Uint16Array(this.si), 4));
      g.setAttribute('skinWeight', new BufferAttribute(new Float32Array(this.sw), 4));
    }
    g.computeBoundingSphere();
    return g;
  }
}

/** Circle around the axis a -> b, counter-clockwise seen from b. */
export function ring(a: Vector3, b: Vector3, r: number, sides: number, atB = false): Vector3[] {
  const axis = new Vector3().subVectors(b, a).normalize(), ref = Math.abs(axis.y) > 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0);
  const u = new Vector3().crossVectors(ref, axis).normalize(), v = new Vector3().crossVectors(axis, u), o = atB ? b : a;
  return Array.from({ length: sides }, (_, k) => {
    const t = (k / sides) * Math.PI * 2;
    return new Vector3().copy(o).addScaledVector(u, Math.cos(t) * r).addScaledVector(v, Math.sin(t) * r);
  });
}

export const vec = (x: number, y: number, z: number) => new Vector3(x, y, z);
