import {
  Box3, BufferAttribute, BufferGeometry, ClampToEdgeWrapping, DataTexture, DataUtils, Frustum, Group, HalfFloatType, LinearFilter,
  LinearMipmapLinearFilter, Matrix4, Mesh, RedFormat, RepeatWrapping, RGBAFormat, UnsignedByteType, Vector3, type PerspectiveCamera, type ShaderMaterial,
} from 'three';
import type { ResourceScope } from '../core/scope';
import { smooth } from '../core/math';
import { FAR_FRAME } from '../shaders/terrain.glsl';
import { FAR, type FarRange } from './farRange';
import { GRID, type Heightfield } from './heightfield';
import type { Mountain } from './mountain';

const N = 80, COLS = 6, ROWS = 10, SKIRT = 25;
const STRIDES = [1, 2, 4, 8], RANGES = [36, 200, 700];
/** Slopes further away than this never fill enough of the reflection to earn a draw call. */
const MIRROR_REACH = 640;

/** One index buffer with four LOD ranges, shared by every tile. */
function buildIndex(): { index: BufferAttribute; ranges: { start: number; count: number }[] } {
  const out: number[] = [], ranges: { start: number; count: number }[] = [];
  const v = (i: number, j: number) => j * (N + 1) + i, base = (N + 1) * (N + 1), sk = (edge: number, k: number) => base + edge * (N + 1) + k;
  for (const s of STRIDES) {
    const start = out.length;
    for (let j = 0; j < N; j += s) for (let i = 0; i < N; i += s) {
      const a = v(i, j), b = v(i + s, j), c = v(i, j + s), d = v(i + s, j + s);
      out.push(a, b, c, b, d, c);
    }
    for (let k = 0; k < N; k += s) {
      let a = v(k, 0), b = v(k + s, 0), P = sk(0, k), Q = sk(0, k + s);
      out.push(a, P, b, b, P, Q);
      a = v(k, N); b = v(k + s, N); P = sk(1, k); Q = sk(1, k + s);
      out.push(a, b, P, b, Q, P);
      a = v(0, k); b = v(0, k + s); P = sk(2, k); Q = sk(2, k + s);
      out.push(b, Q, a, a, Q, P);
      a = v(N, k); b = v(N, k + s); P = sk(3, k); Q = sk(3, k + s);
      out.push(b, a, Q, a, P, Q);
    }
    ranges.push({ start, count: out.length - start });
  }
  return { index: new BufferAttribute(new Uint16Array(out), 1), ranges };
}

interface Tile { mesh: Mesh; box: Box3; lod: number }

/** Near mountain in 60 tiles with distance LOD, plus the coarse surrounding massif and the far range. */
export class TerrainMesh {
  readonly group = new Group();
  private tiles: Tile[] = [];
  private range: Mesh[];
  /** Triangles the main view draws from the near tiles and the far range. */
  triangles = 0;
  private ranges;
  private frustum = new Frustum();
  private m = new Matrix4();

  constructor(hf: Heightfield, mountain: Mountain, range: FarRange, mat: { terrain: ShaderMaterial; outer: ShaderMaterial; far: ShaderMaterial }, scope: ResourceScope) {
    const { index, ranges } = buildIndex(), { nx, step, x0, z0 } = GRID, g = hf.data;
    this.ranges = ranges;
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      const pos = new Float32Array(((N + 1) * (N + 1) + 4 * (N + 1)) * 3), box = new Box3();
      let k = 0;
      const put = (i: number, j: number, drop: number) => {
        const gi = c * N + i, gj = r * N + j, y = g[gj * nx + gi];
        pos[k++] = x0 + gi * step; pos[k++] = y - drop; pos[k++] = z0 - gj * step;
        if (!drop) { box.min.y = Math.min(box.min.y, y); box.max.y = Math.max(box.max.y, y); }
      };
      for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) put(i, j, 0);
      for (let q = 0; q <= N; q++) put(q, 0, SKIRT);
      for (let q = 0; q <= N; q++) put(q, N, SKIRT);
      for (let q = 0; q <= N; q++) put(0, q, SKIRT);
      for (let q = 0; q <= N; q++) put(N, q, SKIRT);
      box.min.x = x0 + c * N * step; box.max.x = box.min.x + N * step;
      box.max.z = z0 - r * N * step; box.min.z = box.max.z - N * step;
      const geo = scope.add(new BufferGeometry());
      geo.setAttribute('position', new BufferAttribute(pos, 3));
      geo.setIndex(index);
      const mesh = new Mesh(geo, mat.terrain);
      mesh.frustumCulled = false; mesh.matrixAutoUpdate = false;
      this.group.add(mesh);
      this.tiles.push({ mesh, box, lod: 3 });
    }
    this.range = buildFar(range, mat.far, scope);
    this.group.add(buildOuter(mountain, mat.outer, scope), ...this.range);
  }

  /** Coarse index ranges for the mirror pass, which is half resolution and rippled. */
  mirror(cam: PerspectiveCamera): void {
    this.frustum.setFromProjectionMatrix(this.m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    for (const t of this.tiles) {
      const d = t.box.distanceToPoint(cam.position), r = this.ranges[d < 160 ? 2 : 3];
      t.mesh.visible = d < MIRROR_REACH && this.frustum.intersectsBox(t.box); t.mesh.geometry.setDrawRange(r.start, r.count);
    }
    for (const m of this.range) m.geometry.setDrawRange(FAR_FULL, FAR_LITE);
  }

  update(cam: PerspectiveCamera): void {
    this.frustum.setFromProjectionMatrix(this.m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    this.triangles = 0;
    for (const m of this.range) { m.geometry.setDrawRange(0, FAR_FULL); if (this.frustum.intersectsObject(m)) this.triangles += FAR_FULL / 3; }
    for (const t of this.tiles) {
      t.mesh.visible = this.frustum.intersectsBox(t.box);
      const d = t.box.distanceToPoint(cam.position);
      let want = d < RANGES[0] ? 0 : d < RANGES[1] ? 1 : d < RANGES[2] ? 2 : 3;
      if (want > t.lod && d < RANGES[want - 1] * 1.1) want = Math.max(t.lod, want - 1);   // hysteresis on the way out
      t.lod = want;
      const r = this.ranges[want];
      t.mesh.geometry.setDrawRange(r.start, r.count);
      if (t.mesh.visible) this.triangles += r.count / 3;
    }
  }
}

function gridGeometry(pos: Float32Array, w: number, h: number, keep: (i: number, j: number) => boolean): BufferGeometry {
  const idx: number[] = [];
  for (let j = 0; j < h - 1; j++) for (let i = 0; i < w - 1; i++) {
    if (!keep(i, j)) continue;
    const a = j * w + i, b = a + 1, c = a + w, d = c + 1;
    idx.push(a, b, c, b, d, c);
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

function buildOuter(m: Mountain, mat: ShaderMaterial, scope: ResourceScope): Mesh {
  const S = 60, W = 101, H = 50, pos = new Float32Array(W * H * 3);
  for (let j = 0, k = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const x = -3000 + i * S, z = 1200 - j * S, d = -z, ax = Math.abs(x);
    let y = m.height(x, z);
    if (ax > 600) y -= 0.35 * (ax - 600) * (1 - smooth(1200, 1500, d));
    if (d < -300) y -= 0.3 * (-300 - d);
    if (ax < 600 && z < 300 && z > -1700) y -= 4;
    pos[k++] = x; pos[k++] = Math.max(-14, y); pos[k++] = z;
  }
  const inside = (i: number, j: number) => {
    const x = -3000 + i * S, z = 1200 - j * S;
    return x >= -600 && x + S <= 600 && z <= 300 && z - S >= -1700;
  };
  const mesh = new Mesh(scope.add(gridGeometry(pos, W, H, (i, j) => !inside(i, j))), mat);
  mesh.matrixAutoUpdate = false;
  return mesh;
}

/** Index counts of a far sector: every quad, then every other row and column. */
const FAR_FULL = 64 * 40 * 6, FAR_LITE = 32 * 20 * 6;

/** Eight azimuth sectors, so the half of the range behind the camera is never drawn. */
function buildFar(range: FarRange, mat: ShaderMaterial, scope: ResourceScope): Mesh[] {
  const SECTORS = 8, SI = 3, SJ = 8, cols = (FAR.w - 1) / SI / SECTORS + 1, rows = (FAR.h - 1) / SJ + 1, out: Mesh[] = [], idx: number[] = [];
  for (const q of [1, 2]) for (let j = 0; j < rows - 1; j += q) for (let i = 0; i < cols - 1; i += q) { const a = j * cols + i, b = a + q, c = a + q * cols, d = c + q; idx.push(a, b, c, b, d, c); }
  const index = new BufferAttribute(new Uint16Array(idx), 1);
  // The third row of every column sits on dry land's edge and the rows above fan out from there, so the waterline is a clean curve.
  const D1 = FAR_FRAME.r1, shore = Array.from({ length: SECTORS * (cols - 1) + 1 }, (_, i) => range.shoreline(-FAR_FRAME.span + (2 * FAR_FRAME.span * i * SI) / (FAR.w - 1)));
  for (let s = 0; s < SECTORS; s++) {
    const pos = new Float32Array(cols * rows * 3);
    for (let j = 0, k = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const c = s * (cols - 1) + i, az = -FAR_FRAME.span + (2 * FAR_FRAME.span * c * SI) / (FAR.w - 1), S = shore[c];
      const D = j === 0 ? S - 160 : j === 1 ? S - 14 : S + (D1 - S) * Math.pow((j - 2) / (rows - 3), 1.22), x = Math.sin(az) * D, z = FAR_FRAME.z - Math.cos(az) * D;
      pos[k++] = x; pos[k++] = j < 2 ? -22 + 16 * j : range.height(x, z); pos[k++] = z;
    }
    const geo = scope.add(new BufferGeometry());
    geo.setAttribute('position', new BufferAttribute(pos, 3)); geo.setIndex(index); geo.computeBoundingSphere();
    const mesh = new Mesh(geo, mat);
    mesh.matrixAutoUpdate = false;
    out.push(mesh);
  }
  return out;
}

/** Baked normal, moon visibility and occlusion, addressed in grid space. */
export function lightingTexture(map: Uint8Array, w: number, h: number, scope: ResourceScope): DataTexture {
  const t = scope.add(new DataTexture(map, w, h, RGBAFormat, UnsignedByteType));
  t.magFilter = LinearFilter; t.minFilter = LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4;
  t.wrapS = t.wrapT = ClampToEdgeWrapping;
  t.needsUpdate = true;
  return t;
}

/** Sine of the far range's elevation by azimuth, seen from the shore; the water reflects this silhouette. */
export function horizonTexture(range: FarRange, eye: Vector3, scope: ResourceScope): DataTexture {
  const W = 2048, data = new Uint16Array(W);
  for (let i = 0; i < W; i++) {
    const az = ((i + 0.5) / W - 0.5) * 6.2832, sx = Math.sin(az), sz = -Math.cos(az);
    let best = 0;
    if (Math.abs(az) < 2.3) for (let D = 2800; D <= 9600; D += 80) {
      const x = sx * D, z = -800 + sz * D, dx = x - eye.x, dz = z - eye.z;
      best = Math.max(best, (range.height(x, z) - eye.y) / Math.hypot(dx, dz));
    }
    data[i] = DataUtils.toHalfFloat(best / Math.sqrt(1 + best * best));
  }
  const t = scope.add(new DataTexture(data, W, 1, RedFormat, HalfFloatType));
  t.magFilter = t.minFilter = LinearFilter;
  t.wrapS = RepeatWrapping;
  t.needsUpdate = true;
  return t;
}
