import * as THREE from 'three';
import { COLOR } from '../core/config.ts';
import { Rng } from '../core/rng.ts';
import { worldMaterial, type GlobalUniforms } from '../render/globals.ts';
import { DEPTH_FRAG, DEPTH_INSTANCED_VERT, TREE_FRAG, TREE_VERT } from '../shaders/objects.glsl.ts';
import type { Tree } from './scatter.ts';

const LOD = [40, 110, 1700] as const;
const CAP = [90, 320, 1500] as const;

/** Raw triangle soup with vertex colour, bend weight and uv (uv.x < 0 means solid, no cut-out). */
class Soup {
  private readonly p: number[] = [];
  private readonly n: number[] = [];
  private readonly c: number[] = [];
  private readonly b: number[] = [];
  private readonly t: number[] = [];

  tri(a: number[], b: number[], c: number[], ca: THREE.Color, cb: THREE.Color, cc: THREE.Color, normals?: number[][], uvs?: number[][]): void {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const flat = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const l = Math.hypot(flat[0], flat[1], flat[2]) || 1;
    const face = flat.map(v => v / l);
    [a, b, c].forEach((q, i) => {
      this.p.push(q[0], q[1], q[2]);
      const m = normals ? normals[i] : face;
      this.n.push(m[0], m[1], m[2]);
      const col = i === 0 ? ca : i === 1 ? cb : cc;
      this.c.push(col.r, col.g, col.b);
      this.b.push(Math.max(0, q[1]) / 6 + Math.hypot(q[0], q[2]) * 0.25);
      this.t.push(uvs ? uvs[i][0] : -1, uvs ? uvs[i][1] : 0);
    });
  }

  quad(a: number[], b: number[], c: number[], d: number[], col: THREE.Color, uv: number[]): void {
    const [u0, v0, u1, v1] = uv;
    this.tri(a, b, c, col, col, col, undefined, [[u0, v0], [u1, v0], [u1, v1]]);
    this.tri(a, c, d, col, col, col, undefined, [[u0, v0], [u1, v1], [u0, v1]]);
  }

  /** Tapered tube through points [x, y, z, radius]. */
  tube(path: number[][], sides: number, col: THREE.Color, marks?: (y: number, a: number) => THREE.Color): void {
    for (let k = 0; k < path.length - 1; k++) {
      const [x0, y0, z0, r0] = path[k];
      const [x1, y1, z1, r1] = path[k + 1];
      for (let i = 0; i < sides; i++) {
        const a0 = (i / sides) * Math.PI * 2;
        const a1 = ((i + 1) / sides) * Math.PI * 2;
        const p = (x: number, y: number, z: number, r: number, a: number): number[] => [x + Math.cos(a) * r, y, z + Math.sin(a) * r];
        const n0 = [Math.cos(a0), 0.1, Math.sin(a0)];
        const n1 = [Math.cos(a1), 0.1, Math.sin(a1)];
        const c0 = marks ? marks(y0, i) : col;
        const c1 = marks ? marks(y1, i) : col;
        const A = p(x0, y0, z0, r0, a0), B = p(x0, y0, z0, r0, a1), C = p(x1, y1, z1, r1, a1), D = p(x1, y1, z1, r1, a0);
        this.tri(A, C, B, c0, c1, c0, [n0, n1, n1]);
        if (r1 > 0.001) this.tri(A, D, C, c0, c1, c1, [n0, n0, n1]);
      }
    }
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.t, 2));
    g.setAttribute('bend', new THREE.Float32BufferAttribute(this.b, 1));
    return g;
  }
}

/** `detail` 2 has separate snow load, boughs and undersides; 1 drops the undersides; 0 is a plain shaded cone stack. */
function spruceGeometry(tiers: number, points: number, detail: number): THREE.BufferGeometry {
  const rng = new Rng(`spruce/${tiers}`);
  const s = new Soup();
  const dark = new THREE.Color(COLOR.spruce);
  const inner = dark.clone().multiplyScalar(0.8);
  const snow = new THREE.Color(COLOR.spruceSnow);
  const bark = new THREE.Color(0x2a2430);
  if (detail === 2) s.tube([[0, -0.4, 0, 0.17], [0, 1.6, 0, 0.12]], 5, bark);
  const height = 6.6;
  for (let t = 0; t < tiers; t++) {
    const u = t / tiers;
    const y0 = 0.75 + u * (height - 1.5);
    const span = (height / tiers) * 1.75;
    const apex = Math.min(height, y0 + span);
    const radius = (1 - u) ** 0.85 * 1.55 + 0.22;
    const spin = rng.range(0, 6.28);
    const rim: number[][] = [];
    const n = points * 2;
    for (let i = 0; i < n; i++) {
      const a = spin + (i / n) * Math.PI * 2;
      const tip = i % 2 === 0;
      const r = radius * (tip ? rng.range(0.88, 1.14) : 0.74);
      rim.push([Math.cos(a) * r, y0 - (tip ? 0.30 : -0.12) * (0.6 + radius * 0.4), Math.sin(a) * r]);
    }
    const top = [0, apex, 0];
    for (let i = 0; i < n; i++) {
      const a = rim[i];
      const b = rim[(i + 1) % n];
      // Snow lies on the upper two thirds of each bough and thins toward the drooping tips.
      const mid = (q: number[], f: number): number[] => [q[0] * f, apex + (q[1] - apex) * f + 0.05, q[2] * f];
      const f = 0.66;
      const am = mid(a, f), bm = mid(b, f);
      const lift = (q: number[]): number[] => {
        const l = Math.hypot(q[0], q[2]) || 1;
        return [(q[0] / l) * 0.72, 0.70, (q[2] / l) * 0.72];
      };
      if (detail === 0) {
        s.tri(top, b, a, snow, dark, dark, [[0, 1, 0], lift(b), lift(a)]);
        continue;
      }
      const load = rng.next() < 0.78 ? snow : dark;
      s.tri(top, bm, am, snow, load, load, [[0, 1, 0], lift(b), lift(a)]);
      s.tri(am, bm, b, load, load, dark, [lift(a), lift(b), lift(b)]);
      s.tri(am, b, a, load, dark, dark, [lift(a), lift(b), lift(a)]);
      if (detail === 2) s.tri([0, y0 + span * 0.25, 0], a, b, inner, inner, inner, [[0, -1, 0], [0, -1, 0], [0, -1, 0]]);
    }
  }
  return s.build();
}

function birchGeometry(detail: number): THREE.BufferGeometry {
  const s = new Soup();
  const bark = new THREE.Color(COLOR.birch);
  const scar = new THREE.Color(0x2b2732);
  const twig = new THREE.Color(0x7d7a86);
  const marks = (y: number, a: number): THREE.Color => ((Math.round(y * 7) * 3 + a * 5) % 7 < 2 ? scar.clone().lerp(bark, 0.35) : bark);
  if (detail === 0) {
    s.tube([[0, -0.4, 0, 0.13], [0.15, 2.2, 0, 0.08], [0.35, 4.4, 0, 0.0]], 3, bark);
    for (let k = 0; k < 2; k++) {
      const a = (k * Math.PI) / 2 + 0.4;
      const c = Math.cos(a) * 1.7;
      const d = Math.sin(a) * 1.7;
      s.quad([-c + 0.2, 1.1, -d], [c + 0.2, 1.1, d], [c + 0.2, 5.6, d], [-c + 0.2, 5.6, -d], twig, [0.5, 0, 1, 1]);
    }
    return s.build();
  }
  const stems = detail === 2 ? 2 : 1;
  for (let k = 0; k < stems; k++) {
    const lean = k === 0 ? 0.16 : -0.34;
    const h = k === 0 ? 5.5 : 4.2;
    const path: number[][] = [];
    const segs = detail === 2 ? 5 : 3;
    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      path.push([lean * u * u * 4 + Math.sin(u * 5 + k) * 0.08, -0.4 + u * (h + 0.4), Math.sin(u * 4 + k * 2) * 0.12, 0.13 * (1 - u) ** 0.8 * (k ? 0.75 : 1)]);
    }
    s.tube(path, detail === 2 ? 6 : 4, bark, marks);
    const boughs = detail === 2 ? 8 : 4;
    for (let i = 0; i < boughs; i++) {
      const u = 0.3 + (i / boughs) * 0.66;
      const j = u * segs;
      const j0 = Math.min(segs - 1, Math.floor(j));
      const f = j - j0;
      const x = path[j0][0] + (path[j0 + 1][0] - path[j0][0]) * f;
      const y = path[j0][1] + (path[j0 + 1][1] - path[j0][1]) * f;
      const z = path[j0][2] + (path[j0 + 1][2] - path[j0][2]) * f;
      const a = i * 2.4 + k;
      const len = (1 - u) * 1.9 + 0.55;
      const ex = x + Math.cos(a) * len * 0.75;
      const ez = z + Math.sin(a) * len * 0.75;
      const ey = y + len * 0.75;
      if (detail === 2) s.tube([[x, y, z, 0.035], [ex, ey, ez, 0]], 3, new THREE.Color(COLOR.twig));
      const w = len * 0.8;
      const px = -Math.sin(a) * w;
      const pz = Math.cos(a) * w;
      const tx = Math.cos(a) * len * 1.25;
      const tz = Math.sin(a) * len * 1.25;
      s.quad([x - px, y - 0.1, z - pz], [x + px, y - 0.1, z + pz], [x + px + tx, y + len * 1.3, z + pz + tz], [x - px + tx, y + len * 1.3, z - pz + tz], twig, [0, 0, 0.5, 1]);
    }
  }
  return s.build();
}

/** Left half: one twig spray. Right half: a whole birch crown for distant cards. */
function twigTexture(): THREE.CanvasTexture {
  const rng = new Rng('twigs');
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const g = canvas.getContext('2d')!;
  g.lineCap = 'round';
  const branch = (x: number, y: number, a: number, len: number, w: number, depth: number): void => {
    const nx = x + Math.cos(a) * len;
    const ny = y - Math.sin(a) * len;
    const shade = Math.round(120 + rng.next() * 110);
    g.strokeStyle = `rgb(${shade},${shade},${shade})`;
    g.lineWidth = w;
    g.beginPath();
    g.moveTo(x, y);
    g.quadraticCurveTo((x + nx) / 2 + rng.range(-4, 4), (y + ny) / 2 + rng.range(-4, 4), nx, ny);
    g.stroke();
    if (depth <= 0) return;
    const kids = depth > 2 ? 4 : 3;
    for (let i = 0; i < kids; i++) {
      const f = 0.35 + (i / kids) * 0.65;
      branch(x + (nx - x) * f, y + (ny - y) * f, a + rng.sign() * rng.range(0.3, 0.75), len * rng.range(0.42, 0.62), Math.max(1.3, w * 0.62), depth - 1);
    }
  };
  g.save();
  g.beginPath();
  g.rect(0, 0, 254, 256);
  g.clip();
  for (let i = 0; i < 5; i++) branch(128 + (i - 2) * 10, 254, Math.PI / 2 + (i - 2) * 0.24, rng.range(105, 135), 4, 3);
  g.restore();
  g.save();
  g.beginPath();
  g.rect(258, 0, 254, 256);
  g.clip();
  for (let i = 0; i < 9; i++) branch(384 + (i - 4) * 5, 252 - Math.abs(i - 4) * 4, Math.PI / 2 + (i - 4) * 0.21, rng.range(90, 130), 5, 3);
  g.restore();
  const tex = new THREE.CanvasTexture(canvas);
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.anisotropy = 4;
  return tex;
}

/** Instanced birch and spruce with three detail levels, re-bucketed as the camera travels. */
export class Forest {
  readonly group = new THREE.Group();
  readonly shadowGroup = new THREE.Group();
  private readonly meshes: THREE.InstancedMesh[] = [];
  private readonly info: THREE.InstancedBufferAttribute[] = [];
  private readonly shadows: THREE.InstancedMesh[] = [];
  private trees: readonly Tree[] = [];
  private matrices = new Float32Array(0);
  private readonly last = new THREE.Vector4(1e9, 0, 0, 0);
  private readonly counts = new Int32Array(6);

  constructor(globals: GlobalUniforms) {
    const mat = worldMaterial(globals, TREE_VERT, TREE_FRAG, { uTwigs: { value: twigTexture() } }, { side: THREE.DoubleSide });
    const depth = new THREE.ShaderMaterial({ vertexShader: DEPTH_INSTANCED_VERT, fragmentShader: DEPTH_FRAG, side: THREE.DoubleSide });
    const geos = [
      spruceGeometry(9, 6, 2), spruceGeometry(6, 3, 1), spruceGeometry(4, 2, 0),
      birchGeometry(2), birchGeometry(1), birchGeometry(0),
    ];
    geos.forEach((g, i) => {
      const cap = CAP[i % 3];
      const info = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
      info.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute('iInfo', info);
      const m = new THREE.InstancedMesh(g, mat, cap);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      m.count = 0;
      m.renderOrder = 2;
      this.meshes.push(m);
      this.info.push(info);
      this.group.add(m);
      if (i === 0 || i === 3) {
        const sh = new THREE.InstancedMesh(g, depth, cap);
        sh.instanceMatrix = m.instanceMatrix;
        sh.frustumCulled = false;
        this.shadows.push(sh);
        this.shadowGroup.add(sh);
      }
    });
  }

  setTrees(trees: readonly Tree[]): void {
    this.trees = trees;
    this.matrices = new Float32Array(trees.length * 16);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    trees.forEach((t, i) => {
      e.set(-t.lean, t.yaw, t.lean * 0.3, 'XZY');
      m.compose(p.set(t.x, t.y, t.z), q.setFromEuler(e), s.set(t.scale, t.scale * (0.92 + t.tint * 0.2), t.scale));
      m.toArray(this.matrices, i * 16);
    });
    this.last.x = 1e9;
  }

  update(camera: THREE.Camera, force = false): void {
    const e = camera.matrixWorld.elements;
    const x = e[12];
    const z = e[14];
    let fx = -e[8];
    let fz = -e[10];
    const l = Math.hypot(fx, fz) || 1;
    fx /= l;
    fz /= l;
    const moved = Math.hypot(x - this.last.x, z - this.last.y);
    if (!force && moved < 8 && fx * this.last.z + fz * this.last.w > 0.985) return;
    this.last.set(x, z, fx, fz);
    const counts = this.counts.fill(0);
    for (let i = 0; i < this.trees.length; i++) {
      const t = this.trees[i];
      const dx = t.x - x;
      const dz = t.z - z;
      const d = Math.hypot(dx, dz);
      if (d > LOD[2]) continue;
      if (d > 26 && (dx * fx + dz * fz) / d < 0.36) continue;
      let lod = d < LOD[0] ? 0 : d < LOD[1] ? 1 : 2;
      const kind = t.spruce ? 0 : 3;
      while (lod < 2 && counts[kind + lod] >= CAP[lod]) lod++;
      const b = kind + lod;
      const n = counts[b];
      if (n >= CAP[lod]) continue;
      counts[b]++;
      const arr = this.meshes[b].instanceMatrix.array as Float32Array;
      const o = i * 16;
      for (let k = 0; k < 16; k++) arr[n * 16 + k] = this.matrices[o + k];
      (this.info[b].array as Float32Array)[n * 4] = t.tint;
    }
    this.meshes.forEach((m, i) => {
      m.count = counts[i];
      m.visible = counts[i] > 0;
      m.instanceMatrix.clearUpdateRanges();
      m.instanceMatrix.addUpdateRange(0, counts[i] * 16);
      m.instanceMatrix.needsUpdate = true;
      this.info[i].clearUpdateRanges();
      this.info[i].addUpdateRange(0, counts[i] * 4);
      this.info[i].needsUpdate = true;
    });
    this.shadows.forEach((m, i) => {
      m.count = counts[i * 3];
      m.visible = m.count > 0;
    });
  }
}
