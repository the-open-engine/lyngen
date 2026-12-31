import * as THREE from 'three';
import { fbm, lerp, makeRng, sat, smooth, TAU } from '../core/math.ts';
import type { Prop } from '../world/scatter.ts';
import { merge, paint, tube } from './geo.ts';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** Snow-laden spruce: drooping whorls of boughs, dark beneath and white on top. */
function spruce(seed: number, layers: number, spokes: number, closed = true): THREE.BufferGeometry {
  const rng = makeRng(seed);
  const H = 8.6;
  const pos: number[] = [], col: number[] = [];
  const tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, ca: number[], cb: number[], cc: number[]) => {
    pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    col.push(...ca, ...cb, ...cc);
  };
  const dark = [0.012, 0.026, 0.026], needle = [0.030, 0.060, 0.054], snow = [0.74, 0.82, 0.93];
  for (let l = 0; l < layers; l++) {
    const t = l / (layers - 1);
    const y = lerp(0.9, H - 0.75, Math.pow(t, 0.92));
    const R = lerp(1.75, 0.22, Math.pow(t, 0.86)) * lerp(0.9, 1.1, rng());
    const n = Math.max(5, Math.round(lerp(spokes, spokes * 0.55, t)));
    const off = rng() * TAU;
    const apex = V(0, y + R * 0.42 + 0.28, 0);
    for (let k = 0; k < n; k++) {
      const a = off + ((k + (rng() - 0.5) * 0.35) / n) * TAU;
      const w = (TAU / n) * 0.62;
      const r = R * lerp(0.68, 1.22, rng());
      const droop = r * lerp(0.34, 0.6, rng());
      const tip = V(Math.cos(a) * r, y - droop, Math.sin(a) * r);
      const mid = V(Math.cos(a) * r * 0.58, y - droop * 0.22 + 0.1, Math.sin(a) * r * 0.58);
      const L = V(Math.cos(a - w) * r * 0.62, y - droop * 0.62, Math.sin(a - w) * r * 0.62);
      const Q = V(Math.cos(a + w) * r * 0.62, y - droop * 0.62, Math.sin(a + w) * r * 0.62);
      const load = lerp(0.45, 1, rng());
      const top = snow.map((s, i) => lerp(needle[i], s, load));
      const edge = snow.map((s, i) => lerp(needle[i], s, load * 0.5));
      tri(apex, L, mid, dark, edge, top);
      tri(apex, mid, Q, dark, top, edge);
      tri(mid, L, tip, top, edge, needle);
      tri(mid, tip, Q, top, needle, edge);
      if (!closed) continue;
      // Underside closes the bough so it never looks like paper.
      const under = V(Math.cos(a) * r * 0.3, y - droop * 0.75, Math.sin(a) * r * 0.3);
      tri(under, tip, L, dark, needle, dark);
      tri(under, Q, tip, dark, dark, needle);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  // Bend normals outward: reads as a soft volume under moonlight rather than facets.
  const p = g.attributes.position, n = g.attributes.normal;
  const vn = new THREE.Vector3(), out = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    vn.fromBufferAttribute(n, i);
    out.set(p.getX(i), 0.75, p.getZ(i)).normalize();
    vn.lerp(out, 0.6).normalize();
    n.setXYZ(i, vn.x, vn.y, vn.z);
  }
  const trunk = paint(tube(V(0, -0.5, 0), V(0, H + 0.35, 0), 0.2, 0.012, 6), () => [0.045, 0.040, 0.040]);
  return merge([g, trunk]);
}

/** Mountain birch: crooked, multi-stemmed, pale bark, frost on every twig. */
function birch(seed: number, detail: number): { wood: THREE.BufferGeometry; twigs: THREE.BufferGeometry } {
  const rng = makeRng(seed);
  const parts: THREE.BufferGeometry[] = [];
  const cards: number[] = [], uv: number[] = [];
  const bark = (p: THREE.Vector3, n: THREE.Vector3): [number, number, number] => {
    const scar = Math.sin(p.y * 13 + Math.sin(p.x * 9) * 3) > 0.72 ? 0.25 : 1;
    const thick = smooth(0.0, 2.6, 4.4 - p.y);
    const s = Math.max(0, n.y) * 0.5;
    const b = lerp(0.10, 0.52, thick) * scar + s;
    return [b * 0.98, b * 0.98, b];
  };
  const card = (a: THREE.Vector3, dir: THREE.Vector3, size: number) => {
    const side = V(rng() - 0.5, rng() - 0.5, rng() - 0.5).cross(dir).normalize().multiplyScalar(size * 0.5);
    const e = a.clone().addScaledVector(dir, size);
    const q = [a.clone().sub(side), a.clone().add(side), e.clone().add(side), e.clone().sub(side)];
    for (const i of [0, 1, 2, 0, 2, 3]) {
      cards.push(q[i].x, q[i].y, q[i].z);
      uv.push(i === 1 || i === 2 ? 1 : 0, i >= 2 ? 1 : 0);
    }
  };
  const grow = (a: THREE.Vector3, dir: THREE.Vector3, len: number, r: number, depth: number) => {
    let p = a.clone();
    const d = dir.clone();
    const segs = depth === 0 ? 4 : 2;
    for (let s = 0; s < segs; s++) {
      d.x += (rng() - 0.5) * 0.34; d.z += (rng() - 0.5) * 0.34; d.y += depth ? 0.10 : 0.05;
      d.normalize();
      const q = p.clone().addScaledVector(d, len / segs);
      const r0 = r * (1 - (s / segs) * 0.55), r1 = r * (1 - ((s + 1) / segs) * 0.55);
      parts.push(paint(tube(p, q, r0, r1, depth === 0 ? 6 : 3), bark));
      if (depth < detail && (depth > 0 || s > 0)) {
        const kids = depth === 0 ? 3 : 2;
        for (let k = 0; k < kids; k++) {
          const ang = rng() * TAU;
          const out = V(Math.cos(ang), lerp(0.35, 0.9, rng()), Math.sin(ang)).normalize();
          grow(p.clone().lerp(q, rng()), d.clone().lerp(out, 0.72).normalize(), len * lerp(0.36, 0.52, rng()), r1 * 0.55, depth + 1);
        }
      }
      if (depth >= 1) card(q, d, lerp(0.75, 1.3, rng()));
      p = q;
    }
    card(p, d, lerp(0.8, 1.3, rng()));
  };
  const stems = 1 + Math.floor(rng() * 2.4);
  for (let k = 0; k < stems; k++) {
    const a = rng() * TAU;
    grow(V(Math.cos(a) * 0.13 * k, -0.3, Math.sin(a) * 0.13 * k), V(Math.cos(a) * 0.32, 1, Math.sin(a) * 0.32).normalize(), lerp(3.9, 5.2, rng()) * (k ? 0.8 : 1), 0.11, 0);
  }
  const tw = new THREE.BufferGeometry();
  tw.setAttribute('position', new THREE.Float32BufferAttribute(cards, 3));
  tw.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  const n = new Float32Array(cards.length);
  for (let i = 0; i < n.length; i += 3) {
    const v = V(cards[i], cards[i + 1] * 0.25 + 0.8, cards[i + 2]).normalize();
    n[i] = v.x; n[i + 1] = v.y; n[i + 2] = v.z;
  }
  tw.setAttribute('normal', new THREE.BufferAttribute(n, 3));
  return { wood: merge(parts), twigs: tw };
}

/** Frosted twig fan drawn once to a canvas. */
function twigTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  const rng = makeRng(5);
  g.lineCap = 'round';
  const draw = (x: number, y: number, a: number, len: number, w: number, depth: number) => {
    const x1 = x + Math.cos(a) * len, y1 = y + Math.sin(a) * len;
    g.strokeStyle = depth < 1 ? 'rgb(120,112,122)' : 'rgb(196,206,226)';
    g.lineWidth = w;
    g.beginPath();
    g.moveTo(x, y);
    g.quadraticCurveTo(x + Math.cos(a + 0.2) * len * 0.5, y + Math.sin(a + 0.2) * len * 0.5, x1, y1);
    g.stroke();
    if (depth > 3) return;
    const kids = depth === 0 ? 5 : 3;
    for (let k = 0; k < kids; k++) {
      const t = lerp(0.35, 1, (k + rng() * 0.6) / kids);
      draw(x + (x1 - x) * t, y + (y1 - y) * t, a + (rng() - 0.5) * 1.35, len * lerp(0.42, 0.66, rng()), Math.max(2.1, w * 0.72), depth + 1);
    }
  };
  draw(128, 4, Math.PI / 2, 120, 6, 0);
  draw(128, 4, Math.PI / 2 - 0.35, 90, 4, 1);
  draw(128, 4, Math.PI / 2 + 0.35, 90, 4, 1);
  const t = new THREE.CanvasTexture(c);
  t.flipY = false;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function rock(seed: number, detail: number): THREE.BufferGeometry {
  let g: THREE.BufferGeometry = new THREE.IcosahedronGeometry(1, detail);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n = fbm(x * 1.3 + seed * 7.1 + z * 0.7, y * 1.3 - seed * 3.3 + z * 1.1, 3);
    const chop = Math.round((x * 0.6 + z * 0.8 + n * 0.4) * 2.2) / 2.2;
    const r = 0.86 + n * 0.55 + (chop - x * 0.6 - z * 0.8) * 0.12;
    p.setXYZ(i, x * r * 1.08, y * r * 0.82, z * r * 0.95);
  }
  g = g.index ? g.toNonIndexed() : g;
  g.computeVertexNormals();
  return paint(g, (q, n) => {
    const s = smooth(0.42, 0.72, n.y + fbm(q.x * 2 + seed, q.z * 2, 2) * 0.4 + q.y * 0.18);
    const b = 0.055 + 0.06 * (fbm(q.x * 3 + seed, q.y * 5, 3) + 0.4);
    return [lerp(b, 0.80, s), lerp(b * 1.02, 0.87, s), lerp(b * 1.18, 0.96, s)];
  });
}

interface Cell { x: number; z: number; r: number; hi: THREE.Object3D[]; lo: THREE.Object3D[]; far: THREE.Object3D[] }

/** Mid-distance birch: stems plus solid slivers for the crown. One opaque draw per cell. */
function birchLow(seed: number, slivers: number): THREE.BufferGeometry {
  const rng = makeRng(seed);
  const pos: number[] = [], col: number[] = [];
  for (let k = 0; k < slivers; k++) {
    const a = rng() * TAU, y = lerp(1.5, 4.4, rng()), r = lerp(0.6, 1.5, rng()) * (1.25 - Math.abs(y - 2.9) * 0.3);
    const c = V(Math.cos(a), 0, Math.sin(a));
    const q = [V(0, y - 0.8, 0), c.clone().multiplyScalar(r).setY(y + 0.75), V(-c.z * 0.42, y + 0.2, c.x * 0.42).addScaledVector(c, r * 0.55)];
    for (const v of q) { pos.push(v.x, v.y, v.z); const s = lerp(0.15, 0.36, rng()); col.push(s * 0.88, s * 0.94, s * 1.12); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const n = new Float32Array(pos.length).map((_, i) => (i % 3 === 1 ? 0.8 : pos[i] * 0.3));
  g.setAttribute('normal', new THREE.BufferAttribute(n, 3));
  const trunk = paint(tube(V(0, -0.3, 0), V(0.15, 4.2, 0.1), 0.11, 0.03, 3), () => [0.34, 0.34, 0.37]);
  return merge([g, trunk]);
}

/** Far spruce: a few snowy cones, pre-averaged in colour so minified trees do not turn to pepper. */
function spruceFar(): THREE.BufferGeometry {
  const parts = [[1.75, 3.6, 2.6], [1.25, 3.2, 4.8], [0.7, 2.7, 7.0]].map(([r, h, y]) =>
    paint(new THREE.ConeGeometry(r, h, 5, 1, true).translate(0, y, 0), (p) => { const t = sat((p.y - y + h / 2) / h); return [lerp(0.035, 0.24, t), lerp(0.055, 0.29, t), lerp(0.068, 0.36, t)]; }));
  return merge(parts);
}

/** Instanced props in spatial cells with three detail levels, culled by frustum and distance. */
export class Vegetation {
  readonly group = new THREE.Group();
  private cells: Cell[] = [];
  readonly time = { value: 0 };

  constructor(props: Prop[]) {
    const sway = (m: THREE.MeshLambertMaterial, amt: number) => {
      m.onBeforeCompile = (sh) => {
        sh.uniforms.uSway = this.time;
        sh.vertexShader = sh.vertexShader
          .replace('void main() {', 'uniform float uSway;\nvoid main() {')
          .replace('#include <begin_vertex>', `#include <begin_vertex>
          #ifdef USE_INSTANCING
            float sw = transformed.y * transformed.y * ${amt.toFixed(5)};
            float ph = instanceMatrix[3].x * 0.13 + instanceMatrix[3].z * 0.17;
            transformed.x += sw * (sin(uSway * 1.3 + ph) + 0.5 * sin(uSway * 2.9 + ph * 2.0));
            transformed.z += sw * 0.6 * cos(uSway * 1.1 + ph);
          #endif`);
      };
      m.customProgramCacheKey = () => 'sway' + amt;
      return m;
    };
    const lam = (o: THREE.MeshLambertMaterialParameters = {}) => new THREE.MeshLambertMaterial({ vertexColors: true, ...o });
    const spruceMat = sway(lam({ side: THREE.DoubleSide }), 0.0008);
    const barkMat = sway(lam(), 0.0022);
    const twigMat = sway(new THREE.MeshLambertMaterial({ map: twigTexture(), alphaTest: 0.42, side: THREE.DoubleSide }), 0.0022);
    const plain = lam({ side: THREE.DoubleSide });
    const rockMat = lam();

    const spruceHi = [1, 2, 3].map((s) => spruce(s * 31, 19, 17));
    const spruceLo = spruce(31, 8, 7, false);
    const spruceDot = spruceFar();
    const birchHi = [1, 2, 3].map((s) => birch(s * 17, 2));
    const birchLo = birchLow(5, 46);
    const birchDot = birchLow(9, 12);
    const rockHi = [1, 2, 3, 4].map((s) => rock(s, 3));
    const rockLo = rock(2, 1);

    const buckets = new Map<string, Prop[]>();
    const size = 110;
    for (const p of props) {
      const k = `${Math.floor(p.x / size)},${Math.floor(p.z / size)}`;
      const b = buckets.get(k);
      if (b) b.push(p);
      else buckets.set(k, [p]);
    }
    const M = new THREE.Matrix4(), q = new THREE.Quaternion(), q2 = new THREE.Quaternion(), col = new THREE.Color();
    for (const list of buckets.values()) {
      const cell: Cell = { x: 0, z: 0, r: 0, hi: [], lo: [], far: [] };
      let y0 = Infinity, y1 = -Infinity;
      for (const p of list) { cell.x += p.x / list.length; cell.z += p.z / list.length; y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
      const sphere = new THREE.Sphere(V(cell.x, (y0 + y1) / 2 + 4, cell.z), 0);
      for (const p of list) {
        sphere.radius = Math.max(sphere.radius, sphere.center.distanceTo(V(p.x, p.y + 4, p.z)) + 8);
        cell.r = Math.max(cell.r, Math.hypot(p.x - cell.x, p.z - cell.z));
      }
      const make = (sel: Prop[], geo: THREE.BufferGeometry, mat: THREE.Material, out: THREE.Object3D[], shadow: boolean) => {
        if (!sel.length) return;
        const m = new THREE.InstancedMesh(geo, mat, sel.length);
        sel.forEach((p, i) => {
          q.setFromAxisAngle(V(0, 1, 0), p.rot);
          if (p.kind === 'rock') q.premultiply(q2.setFromUnitVectors(V(0, 1, 0), V(p.nx, Math.sqrt(Math.max(0.1, 1 - p.nx * p.nx - p.nz * p.nz)), p.nz)));
          const w = p.kind === 'spruce' ? lerp(0.88, 1.12, (p.rot * 7) % 1) : 1;
          M.compose(V(p.x, p.y, p.z), q, V(p.s * w, p.s, p.s * w));
          m.setMatrixAt(i, M);
          m.setColorAt(i, col.setScalar(lerp(0.62, 1.0, p.moon)));
        });
        m.boundingSphere = sphere.clone();
        m.castShadow = shadow;
        m.receiveShadow = shadow;
        m.matrixAutoUpdate = false;
        m.visible = false;
        out.push(m);
        this.group.add(m);
      };
      const of = (kind: string, v = -1) => list.filter((p) => p.kind === kind && (v < 0 || p.variant === v));
      for (let v = 0; v < 4; v++) {
        make(of('spruce', v), spruceHi[v], spruceMat, cell.hi, true);
        make(of('birch', v), birchHi[v]?.wood, barkMat, cell.hi, true);
        make(of('birch', v), birchHi[v]?.twigs, twigMat, cell.hi, true);
        make(of('rock', v), rockHi[v], rockMat, cell.hi, true);
      }
      make(of('spruce'), spruceLo, plain, cell.lo, false);
      make(of('birch'), birchLo, plain, cell.lo, false);
      make(of('rock'), rockLo, rockMat, cell.lo, false);
      make(of('spruce'), spruceDot, plain, cell.far, false);
      make(of('birch'), birchDot, plain, cell.far, false);
      make(of('rock').filter((p) => p.s > 1.6), rockLo, rockMat, cell.far, false);
      this.cells.push(cell);
    }
  }

  update(cam: THREE.Vector3, time: number, detail: number) {
    this.time.value = time;
    for (const c of this.cells) {
      const d = Math.hypot(cam.x - c.x, cam.z - c.z) - c.r;
      const t = d < detail ? 0 : d < 430 ? 1 : 2;
      for (const m of c.hi) m.visible = t === 0;
      for (const m of c.lo) m.visible = t === 1;
      for (const m of c.far) m.visible = t === 2;
    }
  }
}
