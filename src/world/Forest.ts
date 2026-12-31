import * as THREE from 'three';
import { COLOR } from '../core/config.ts';
import { Rng } from '../core/rng.ts';
import { worldMaterial, type GlobalUniforms } from '../render/globals.ts';
import {
  DEPTH_FRAG, DEPTH_INSTANCED_VERT, FAR_TREE_FRAG, FAR_TREE_VERT, TREE_BAKE_FRAG, TREE_BAKE_VERT, TREE_CARD, TREE_FRAG, TREE_SWAP, TREE_VERT,
} from '../shaders/objects.glsl.ts';
import type { Tree } from './scatter.ts';

/** Full model, light model, painted card: each reaches a little past its hand-over, because buckets refresh every 8 m. */
const LOD = [40, TREE_SWAP[1] + 8] as const;
const CAP = [90, 320] as const;
const FAR = { from: TREE_SWAP[0] - 8, to: 1750, cap: 3200, bins: 256 } as const;
/** Far atlas: four turns of the spruce, then four of the birch. */
const VIEWS = 8;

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

/** Atlas cells, [u0, v0, u1, v1] with v up: twig spray, spruce bough (root at the bottom). */
const CELL = {
  spray: [0.008, 0.504, 0.492, 0.996],
  bough: [0.508, 0.004, 0.992, 0.996],
} as const;

const SPRUCE_H = 6.6;
const spruceReach = (u: number): number => (1 - u) ** 0.82 * 1.62 + 0.12;

/**
 * Whorls of drooping boughs around a dark core. Each bough is a folded card with needles and snow painted on it;
 * from below only the needles show. `detail` 2 folds and bends every card, 1 keeps flat ones.
 */
function spruceGeometry(detail: number): THREE.BufferGeometry {
  const s = new Soup();
  const white = new THREE.Color(1, 1, 1);
  const rng = new Rng('spruce/boughs');
  const core = new THREE.Color(COLOR.spruce).multiplyScalar(0.42);
  const bark = new THREE.Color(0x2a2430);
  if (detail === 2) s.tube([[0, -0.4, 0, 0.17], [0, 1.3, 0, 0.13]], 5, bark);
  s.tube([[0, 0.55, 0, 0.50], [0, 2.4, 0, 0.30], [0, SPRUCE_H - 0.9, 0, 0]], detail === 2 ? 6 : 4, core);
  const tiers = detail === 2 ? 15 : 9;
  const [u0, v0, u1, v1] = CELL.bough;
  for (let t = 0; t < tiers; t++) {
    const u = t / tiers;
    const reach = spruceReach(u);
    const y = 0.98 + u ** 0.92 * (SPRUCE_H - 1.15);
    const n = Math.max(4, Math.round((detail === 2 ? 6.4 : 5) - u * 2.2));
    const spin = rng.range(0, 6.28);
    for (let i = 0; i < n; i++) {
      const a = spin + ((i + rng.range(-0.22, 0.22)) / n) * Math.PI * 2;
      const len = reach * rng.range(0.86, 1.16);
      const wide = Math.max(0.24, len * (detail === 2 ? 0.50 : 0.68));
      const dx = Math.cos(a);
      const dz = Math.sin(a);
      // Young boughs reach up, old ones sag under their load and lift again at the tip.
      const sag = (1 - u) * 0.62 + 0.26 + rng.range(-0.10, 0.12);
      const at = (f: number, side: number): number[] => {
        const r = 0.04 + len * f;
        const drop = 0.10 - sag * len * (0.72 * f + 0.62 * f * f - 0.40 * f * f * f) - Math.abs(side) * wide * 0.42;
        return [dx * r - dz * side * wide, y + drop, dz * r + dx * side * wide];
      };
      const nor = (side: number, f: number): number[] => {
        const v = [dx * (0.34 + 0.30 * f) - dz * side * 0.55, 0.80, dz * (0.34 + 0.30 * f) + dx * side * 0.55];
        const l = Math.hypot(v[0], v[1], v[2]);
        return v.map(q => q / l);
      };
      const rows = detail === 2 && t < 6 ? [0, 0.55, 1] : [0, 1];
      const cols = detail === 2 ? [-1, 0, 1] : [-1, 1];
      for (let r = 0; r + 1 < rows.length; r++) {
        for (let c = 0; c + 1 < cols.length; c++) {
          const q = (ri: number, ci: number): [number[], number[], number[]] => [
            at(rows[ri], cols[ci]), nor(cols[ci], rows[ri]), [u0 + (u1 - u0) * (cols[ci] * 0.5 + 0.5), v0 + (v1 - v0) * rows[ri]],
          ];
          const A = q(r, c), B = q(r, c + 1), C = q(r + 1, c + 1), D = q(r + 1, c);
          s.tri(A[0], B[0], C[0], white, white, white, [A[1], B[1], C[1]], [A[2], B[2], C[2]]);
          s.tri(A[0], C[0], D[0], white, white, white, [A[1], C[1], D[1]], [A[2], C[2], D[2]]);
        }
      }
    }
  }
  // Leader shoot.
  for (let k = 0; k < 2; k++) {
    const a = k * 1.57 + 0.3;
    const c = Math.cos(a) * 0.17, d = Math.sin(a) * 0.17;
    s.quad([-c, SPRUCE_H - 0.95, -d], [c, SPRUCE_H - 0.95, d], [c, SPRUCE_H + 0.1, d], [-c, SPRUCE_H + 0.1, -d], white, [...CELL.bough]);
  }
  return s.build();
}

function birchGeometry(detail: number): THREE.BufferGeometry {
  const s = new Soup();
  const bark = new THREE.Color(COLOR.birch);
  const scar = new THREE.Color(0x2b2732);
  const white = new THREE.Color(1, 1, 1);
  const marks = (y: number, a: number): THREE.Color => ((Math.round(y * 7) * 3 + a * 5) % 7 < 2 ? scar.clone().lerp(bark, 0.35) : bark);
  const stems = detail === 2 ? 2 : 1;
  for (let k = 0; k < stems; k++) {
    const lean = k === 0 ? 0.16 : -0.34;
    const h = k === 0 ? 5.5 : 4.2;
    const path: number[][] = [];
    const segs = detail === 2 ? 6 : 3;
    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      path.push([lean * u * u * 4 + Math.sin(u * 5 + k) * 0.08, -0.4 + u * (h + 0.4), Math.sin(u * 4 + k * 2) * 0.12, 0.13 * (1 - u) ** 0.8 * (k ? 0.75 : 1)]);
    }
    s.tube(path, detail === 2 ? 6 : 4, bark, marks);
    const boughs = detail === 2 ? 11 : 6;
    for (let i = 0; i < boughs; i++) {
      const u = 0.26 + (i / boughs) * 0.70;
      const j = u * segs;
      const j0 = Math.min(segs - 1, Math.floor(j));
      const f = j - j0;
      const x = path[j0][0] + (path[j0 + 1][0] - path[j0][0]) * f;
      const y = path[j0][1] + (path[j0 + 1][1] - path[j0][1]) * f;
      const z = path[j0][2] + (path[j0 + 1][2] - path[j0][2]) * f;
      const a = i * 2.4 + k;
      const len = (1 - u) * 1.75 + 0.6;
      if (detail === 2) s.tube([[x, y, z, 0.035], [x + Math.cos(a) * len * 0.75, y + len * 0.75, z + Math.sin(a) * len * 0.75, 0]], 3, new THREE.Color(COLOR.twig));
      const w = len * 0.72;
      const px = -Math.sin(a) * w;
      const pz = Math.cos(a) * w;
      const tx = Math.cos(a) * len * 1.2;
      const tz = Math.sin(a) * len * 1.2;
      s.quad([x - px, y - 0.05, z - pz], [x + px, y - 0.05, z + pz], [x + px + tx, y + len * 1.35, z + pz + tz], [x - px + tx, y + len * 1.35, z - pz + tz], white, [...CELL.spray]);
    }
  }
  return s.build();
}

/**
 * Tree atlas, painted once. Red is how light the bark or needle is, green how much snow or frost lies there.
 */
function treeAtlas(): THREE.CanvasTexture {
  const rng = new Rng('trees/atlas');
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const g = canvas.getContext('2d')!;
  g.lineCap = 'round';
  const ink = (shade: number, snow: number): string => `rgb(${Math.round(shade * 255)},${Math.round(snow * 255)},0)`;
  const inside = (x: number, y: number, w: number, h: number, draw: () => void): void => {
    g.save();
    g.beginPath();
    g.rect(x + 2, y + 2, w - 4, h - 4);
    g.clip();
    g.translate(x, y);
    draw();
    g.restore();
  };
  const line = (x0: number, y0: number, x1: number, y1: number, w: number, style: string): void => {
    g.strokeStyle = style;
    g.lineWidth = w;
    g.beginPath();
    g.moveTo(x0, y0);
    g.lineTo(x1, y1);
    g.stroke();
  };

  // Birch: fine twigs, their upper edges furred with rime.
  const branch = (x: number, y: number, a: number, len: number, w: number, depth: number): void => {
    const bend = rng.range(-0.18, 0.18);
    const mx = x + Math.cos(a) * len * 0.5;
    const my = y - Math.sin(a) * len * 0.5;
    const nx = mx + Math.cos(a + bend) * len * 0.5;
    const ny = my - Math.sin(a + bend) * len * 0.5;
    const shade = rng.range(0.30, 0.62);
    line(x, y, mx, my, w, ink(shade, 0.05));
    line(mx, my, nx, ny, w * 0.8, ink(shade, 0.12));
    if (rng.next() < 0.75) {
      line(x, y - w * 0.45, mx, my - w * 0.45, w * 0.55, ink(0.9, 0.75));
      line(mx, my - w * 0.4, nx, ny - w * 0.4, w * 0.5, ink(0.9, 0.85));
    }
    if (depth <= 0) return;
    const kids = depth > 2 ? 5 : 4;
    for (let i = 0; i < kids; i++) {
      const f = 0.30 + (i / kids) * 0.68;
      branch(x + (nx - x) * f, y + (ny - y) * f, a + (i % 2 ? 1 : -1) * rng.range(0.30, 0.72), len * rng.range(0.40, 0.60), Math.max(1.0, w * 0.60), depth - 1);
    }
  };
  inside(0, 0, 256, 256, () => {
    for (let i = 0; i < 5; i++) branch(128 + (i - 2) * 9, 254, Math.PI / 2 + (i - 2) * 0.24, rng.range(105, 132), 3.4, 3);
  });

  // Spruce bough, root at the bottom: side shoots of needles, then snow packed along the spine and fingers.
  inside(256, 0, 256, 512, () => {
    const spine = (f: number): number => 128 + Math.sin(f * 5) * 5;
    const shoots: number[][] = [];
    for (let i = 0; i < 54; i++) {
      const f = i / 54;
      const side = i % 2 ? 1 : -1;
      const wide = Math.sin(Math.min(1, f * 1.5 + 0.16) * Math.PI * 0.5) * (1 - f) ** 0.62 * 142 * rng.range(0.78, 1.12) + 12;
      shoots.push([spine(f), 506 - f * 478, side, wide]);
    }
    for (const [x, y, side, wide] of shoots) {
      const ex = x + side * wide * 0.86;
      const ey = y - wide * 0.52;
      const n = Math.ceil(wide / 3.2);
      for (let k = 0; k <= n; k++) {
        const f = k / n;
        const px = x + (ex - x) * f;
        const py = y + (ey - y) * f;
        for (const turn of [-0.85, 0.85]) {
          const a = Math.atan2(ey - y, ex - x) + turn + rng.range(-0.25, 0.25);
          const l = rng.range(8, 14) * (1 - f * 0.35);
          line(px, py, px + Math.cos(a) * l, py + Math.sin(a) * l, 2.3, ink(rng.range(0.20, 0.95) * (0.55 + 0.45 * f), 0));
        }
      }
    }
    for (let i = 0; i < 90; i++) line(spine(1) + rng.range(-9, 9), 36 + rng.range(-6, 26), spine(1) + rng.range(-12, 12), 14 + rng.range(-4, 20), 2.2, ink(rng.range(0.3, 0.9), 0));
    const pad = (x: number, y: number, r: number): void => {
      g.fillStyle = ink(0.9, rng.range(0.80, 1));
      g.beginPath();
      g.ellipse(x, y, r, r * rng.range(0.62, 0.9), rng.range(0, 3), 0, 6.3);
      g.fill();
    };
    for (const [x, y, side, wide] of shoots) {
      if (rng.next() < 0.13) continue;
      const load = rng.range(0.62, 0.90);
      for (let k = 0; k < 9; k++) {
        const f = (k / 9) * load;
        pad(x + side * wide * 0.86 * f + rng.range(-2, 2), y - wide * 0.52 * f + rng.range(-3, 1), (8.5 - 5 * f) * rng.range(0.7, 1.15));
      }
    }
    for (let i = 0; i < 60; i++) {
      const f = i / 60;
      if (f < 0.93) pad(spine(f) + rng.range(-3, 3), 500 - f * 470, 11 * (1 - f * 0.6) * rng.range(0.7, 1.1));
    }
  });

  const tex = new THREE.CanvasTexture(canvas);
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.anisotropy = 4;
  return tex;
}

/** Nearest first in, farthest first out: a counting sort on distance, so cards always blend back to front. */
class FarOrder {
  readonly index = new Int32Array(FAR.cap);
  private readonly bin = new Uint8Array(FAR.cap);
  private readonly raw = new Int32Array(FAR.cap);
  private readonly start = new Int32Array(FAR.bins + 1);
  count = 0;

  add(i: number, d: number): void {
    if (this.count >= FAR.cap) return;
    this.raw[this.count] = i;
    this.bin[this.count++] = Math.min(FAR.bins - 1, Math.floor((1 - d / FAR.to) * FAR.bins));
  }

  sort(): void {
    this.start.fill(0);
    for (let k = 0; k < this.count; k++) this.start[this.bin[k] + 1]++;
    for (let b = 0; b < FAR.bins; b++) this.start[b + 1] += this.start[b];
    for (let k = 0; k < this.count; k++) this.index[this.start[this.bin[k]]++] = this.raw[k];
  }
}

/** Instanced birch and spruce: two modelled levels beside the track, and cards painted from those models beyond. */
export class Forest {
  readonly group = new THREE.Group();
  readonly shadowGroup = new THREE.Group();
  private readonly meshes: THREE.InstancedMesh[] = [];
  private readonly info: THREE.InstancedBufferAttribute[] = [];
  private readonly shadows: THREE.InstancedMesh[] = [];
  private readonly far: THREE.Mesh;
  private readonly farGeometry = new THREE.InstancedBufferGeometry();
  private readonly farPlace = new THREE.InstancedBufferAttribute(new Float32Array(FAR.cap * 4), 4);
  private readonly farInfo = new THREE.InstancedBufferAttribute(new Float32Array(FAR.cap * 4), 4);
  private readonly farMap: { value: THREE.Texture | null } = { value: null };
  private readonly atlas = treeAtlas();
  private readonly order = new FarOrder();
  private trees: readonly Tree[] = [];
  private matrices = new Float32Array(0);
  private readonly last = new THREE.Vector4(1e9, 0, 0, 0);
  private readonly counts = new Int32Array(4);

  constructor(globals: GlobalUniforms) {
    const mat = worldMaterial(globals, TREE_VERT, TREE_FRAG, { uTrees: { value: this.atlas } }, { side: THREE.DoubleSide });
    const depth = new THREE.ShaderMaterial({ vertexShader: DEPTH_INSTANCED_VERT, fragmentShader: DEPTH_FRAG, side: THREE.DoubleSide });
    const geos = [spruceGeometry(2), spruceGeometry(1), birchGeometry(2), birchGeometry(1)];
    geos.forEach((g, i) => {
      const cap = CAP[i % 2];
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
      if (i % 2 === 0) {
        const sh = new THREE.InstancedMesh(g, depth, cap);
        sh.instanceMatrix = m.instanceMatrix;
        sh.frustumCulled = false;
        this.shadows.push(sh);
        this.shadowGroup.add(sh);
      }
    });

    const g = this.farGeometry;
    g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.farPlace.setUsage(THREE.DynamicDrawUsage);
    this.farInfo.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iPlace', this.farPlace);
    g.setAttribute('iInfo', this.farInfo);
    g.instanceCount = 0;
    this.far = new THREE.Mesh(g, worldMaterial(globals, FAR_TREE_VERT, FAR_TREE_FRAG, { uFar: this.farMap }, {
      transparent: true, premultipliedAlpha: true, depthWrite: false, side: THREE.DoubleSide,
    }));
    this.far.frustumCulled = false;
    this.far.renderOrder = 7;
    this.group.add(this.far);
  }

  /** Photographs the modelled trees from four sides each. Once, at boot. */
  paintCards(gl: THREE.WebGLRenderer): void {
    const cell = 256;
    const target = new THREE.WebGLRenderTarget(cell * VIEWS, cell * 2, {
      generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, anisotropy: 2,
    });
    const mat = new THREE.ShaderMaterial({ vertexShader: TREE_BAKE_VERT, fragmentShader: TREE_BAKE_FRAG, side: THREE.DoubleSide });
    mat.uniforms = { uTrees: { value: this.atlas }, uSpruce: { value: 1 } };
    const scene = new THREE.Scene();
    const clear = gl.getClearColor(new THREE.Color());
    const clearAlpha = gl.getClearAlpha();
    gl.setClearColor(0x000000, 0);
    gl.setRenderTarget(target);
    gl.clear(true, true, false);
    for (let k = 0; k < VIEWS; k++) {
      const spruce = k < 4;
      const span = spruce ? TREE_CARD.spruce : TREE_CARD.birch;
      const model = new THREE.Mesh(this.meshes[spruce ? 0 : 2].geometry, mat);
      model.frustumCulled = false;
      model.rotation.y = k * 1.7;
      scene.add(model);
      // Skiers look down on the woods, so the portrait is taken from a little above.
      const tilt = 0.21;
      const cam = new THREE.OrthographicCamera(-span / 4, span / 4, span * (1 - TREE_CARD.sink), -span * TREE_CARD.sink, 0.1, 60);
      cam.position.set(0, Math.sin(tilt) * 20, Math.cos(tilt) * 20);
      cam.rotation.x = -tilt;
      cam.updateMatrixWorld();
      mat.uniforms.uSpruce.value = spruce ? 1 : 0;
      target.viewport.set(k * cell, 0, cell, cell * 2);
      target.scissor.set(k * cell, 0, cell, cell * 2);
      target.scissorTest = true;
      gl.setRenderTarget(target);
      gl.render(scene, cam);
      scene.remove(model);
    }
    gl.setRenderTarget(null);
    gl.setClearColor(clear, clearAlpha);
    mat.dispose();
    this.farMap.value = target.texture;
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
    const order = this.order;
    order.count = 0;
    for (let i = 0; i < this.trees.length; i++) {
      const t = this.trees[i];
      const dx = t.x - x;
      const dz = t.z - z;
      const d = Math.hypot(dx, dz);
      if (d > FAR.to) continue;
      if (d > 26 && (dx * fx + dz * fz) / d < 0.36) continue;
      if (d > FAR.from) order.add(i, d);
      if (d > LOD[1]) continue;
      const kind = t.spruce ? 0 : 2;
      const lod = d < LOD[0] && counts[kind] < CAP[0] ? 0 : 1;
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
      m.count = counts[i * 2];
      m.visible = m.count > 0;
    });
    this.drawFar();
  }

  private drawFar(): void {
    const { order } = this;
    order.sort();
    const place = this.farPlace.array as Float32Array;
    const info = this.farInfo.array as Float32Array;
    for (let k = 0; k < order.count; k++) {
      const t = this.trees[order.index[k]];
      const o = k * 4;
      place[o] = t.x;
      place[o + 1] = t.y;
      place[o + 2] = t.z;
      place[o + 3] = t.scale;
      info[o] = t.tint;
      info[o + 1] = (t.spruce ? 0 : 4) + (Math.floor(t.yaw * 7) & 3);
      info[o + 2] = 0.92 + t.tint * 0.2;
      info[o + 3] = Math.floor(t.yaw * 53) & 1 ? 1 : -1;
    }
    this.farGeometry.instanceCount = order.count;
    this.far.visible = order.count > 0;
    for (const a of [this.farPlace, this.farInfo]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, order.count * 4);
      a.needsUpdate = true;
    }
  }
}
