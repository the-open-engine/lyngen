import * as THREE from 'three';

const nm = new THREE.Matrix3();
const v = new THREE.Vector3();

/** Merges transformed primitives into one buffer with vertex colours and a 2-float material tag. */
export class MeshBuilder {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly col: number[] = [];
  private readonly tex: number[] = [];
  private readonly tags: number[] = [];
  private readonly idx: number[] = [];
  private readonly tagName: string;

  constructor(tagName: string) {
    this.tagName = tagName;
  }

  get triangles(): number {
    return this.idx.length / 3;
  }

  /** `shade` can recolour per vertex from the untransformed local position. */
  add(
    geo: THREE.BufferGeometry, matrix: THREE.Matrix4, color: THREE.Color, tagA: number, tagB: number,
    shade?: (p: THREE.Vector3, c: THREE.Color) => void,
  ): this {
    const base = this.pos.length / 3;
    const p = geo.getAttribute('position');
    const n = geo.getAttribute('normal');
    const uv = geo.getAttribute('uv');
    nm.getNormalMatrix(matrix);
    const c = new THREE.Color();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      c.copy(color);
      shade?.(v, c);
      v.applyMatrix4(matrix);
      this.pos.push(v.x, v.y, v.z);
      v.fromBufferAttribute(n, i).applyMatrix3(nm).normalize();
      this.nor.push(v.x, v.y, v.z);
      this.col.push(c.r, c.g, c.b);
      this.tex.push(uv ? uv.getX(i) : 0, uv ? uv.getY(i) : 0);
      this.tags.push(tagA, tagB);
    }
    const index = geo.getIndex();
    const flip = matrix.determinant() < 0;
    const count = index ? index.count : p.count;
    for (let i = 0; i < count; i += 3) {
      const a = base + (index ? index.getX(i) : i);
      const b = base + (index ? index.getX(i + 1) : i + 1);
      const d = base + (index ? index.getX(i + 2) : i + 2);
      if (flip) this.idx.push(a, d, b);
      else this.idx.push(a, b, d);
    }
    geo.dispose();
    return this;
  }

  /** Axis-aligned box whose uv.x runs in metres, for board patterns. */
  box(w: number, h: number, d: number, matrix: THREE.Matrix4, color: THREE.Color, tagA = 0, tagB = 0): this {
    const g = new THREE.BoxGeometry(w, h, d);
    const uv = g.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) {
      const face = Math.floor(i / 4);
      uv.setXY(i, uv.getX(i) * (face < 2 ? d : w), uv.getY(i) * h);
    }
    return this.add(g, matrix, color, tagA, tagB);
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.tex, 2));
    g.setAttribute(this.tagName, new THREE.Float32BufferAttribute(this.tags, 2));
    g.setIndex(this.idx);
    return g;
  }
}

export const at = (x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1): THREE.Matrix4 =>
  new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')),
    new THREE.Vector3(sx, sy, sz),
  );
