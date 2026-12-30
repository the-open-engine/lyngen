import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Mesh, Vector3 } from 'three';
import type { ResourceScope } from '../core/scope';
import type { Materials } from '../shaders/materials';

const N = 13, STEP = 1 / 90;
/** Two tails of the same knot: length in metres, half width, sideways offset at the nape. */
const TAILS = [{ len: 0.98, half: 0.060, side: 0.030 }, { len: 0.66, half: 0.052, side: -0.035 }];

/** Verlet ribbon pinned at the nape. It streams with airspeed, so it reads speed, turns and airtime for free. */
export class Scarf {
  readonly mesh: Mesh;
  private p = new Float32Array(TAILS.length * N * 3); private o = new Float32Array(TAILS.length * N * 3);
  private pos = new BufferAttribute(new Float32Array(TAILS.length * N * 6), 3); private nor = new BufferAttribute(new Float32Array(TAILS.length * N * 6), 3);
  private t = 0; private acc = 0;

  constructor(mat: Materials, scope: ResourceScope) {
    const g = scope.add(new BufferGeometry()), col = new Float32Array(TAILS.length * N * 8), idx: number[] = [];
    TAILS.forEach((_, k) => {
      for (let i = 0; i < N; i++) for (let e = 0; e < 2; e++) {
        const stripe = i === N - 3 || i === N - 5;                                        // two dark bands before the fringe
        col.set(stripe ? [0.50, 0.050, 0.024, 0] : [0.60, 0.250, 0.036, 0], (k * N + i) * 8 + e * 4);
        if (i < N - 1 && e === 0) { const a = (k * N + i) * 2; idx.push(a, a + 1, a + 3, a, a + 3, a + 2); }
      }
    });
    g.setAttribute('position', this.pos.setUsage(DynamicDrawUsage)); g.setAttribute('normal', this.nor.setUsage(DynamicDrawUsage)); g.setAttribute('aCol', new BufferAttribute(col, 4)); g.setIndex(idx);
    this.mesh = new Mesh(g, mat.scarf);
    this.mesh.frustumCulled = false; this.mesh.matrixAutoUpdate = false;
  }

  /** Lays the cloth straight downwind, then lets it settle. */
  snap(neck: Vector3, right: Vector3, back: Vector3, vel: { x: number; y: number; z: number }): void {
    TAILS.forEach((T, k) => { for (let i = 0; i < N; i++) { const q = (k * N + i) * 3, s = (T.len * i) / (N - 1); for (const a of [this.p, this.o]) { a[q] = neck.x + back.x * s; a[q + 1] = neck.y + back.y * s - s * 0.2; a[q + 2] = neck.z + back.z * s; } } });
    this.acc = 0;
    for (let i = 0; i < 70; i++) this.step(neck, right, back, vel);
    this.write(right);
  }

  update(neck: Vector3, right: Vector3, back: Vector3, vel: { x: number; y: number; z: number }, dt: number): void {
    // The knot travels with the skier; carrying the cloth along keeps long frames from stretching it.
    const q0 = TAILS[0].side, dx = neck.x + right.x * q0 - this.p[0], dy = neck.y + right.y * q0 - this.p[1], dz = neck.z + right.z * q0 - this.p[2];
    if (dx * dx + dy * dy + dz * dz > 36) { this.snap(neck, right, back, vel); return; }
    for (let i = 0; i < this.p.length; i += 3) for (const a of [this.p, this.o]) { a[i] += dx; a[i + 1] += dy; a[i + 2] += dz; }
    this.acc = Math.min(this.acc + dt, 0.2);
    while (this.acc >= STEP) { this.acc -= STEP; this.step(neck, right, back, vel); }
    this.write(right);
  }

  private step(neck: Vector3, right: Vector3, back: Vector3, vel: { x: number; y: number; z: number }): void {
    const { p, o } = this, h2 = STEP * STEP, t = this.t += STEP;
    // Air relative to the skier: headwind plus the mountain's own breeze.
    const wx = 2.6 - vel.x, wy = 0.5 - vel.y * 0.8, wz = -1.7 - vel.z, sp = Math.hypot(wx, wy, wz);
    TAILS.forEach((T, k) => {
      const seg = T.len / (N - 1), b = k * N * 3;
      p[b] = neck.x + right.x * T.side; p[b + 1] = neck.y + right.y * T.side; p[b + 2] = neck.z + right.z * T.side;
      for (let i = 1; i < N; i++) {
        const q = b + i * 3, f = i / (N - 1), drag = 4.2, w = sp * (0.10 + 0.34 * f), ph = t * (9 + sp * 0.55) - i * 0.95 + k * 2.1;
        const flap = Math.sin(ph) * w * 5.2, lift = Math.cos(ph * 0.83 + 1) * w * 6.4;
        const ax = wx * drag + right.x * flap, ay = -9.8 + wy * drag + lift + sp * 0.10, az = wz * drag + right.z * flap;
        const nx = p[q] + (p[q] - o[q]) * 0.93 + ax * h2, ny = p[q + 1] + (p[q + 1] - o[q + 1]) * 0.93 + ay * h2, nz = p[q + 2] + (p[q + 2] - o[q + 2]) * 0.93 + az * h2;
        o[q] = p[q]; o[q + 1] = p[q + 1]; o[q + 2] = p[q + 2]; p[q] = nx; p[q + 1] = ny; p[q + 2] = nz;
      }
      for (let r = 0; r < 5; r++) for (let i = 1; i < N; i++) {
        const q = b + i * 3, a = q - 3, dx = p[q] - p[a], dy = p[q + 1] - p[a + 1], dz = p[q + 2] - p[a + 2], l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-4, m = (l - seg) / l, s = i === 1 ? 1 : 0.5;
        p[q] -= dx * m * s; p[q + 1] -= dy * m * s; p[q + 2] -= dz * m * s;
        if (i > 1) { p[a] += dx * m * 0.5; p[a + 1] += dy * m * 0.5; p[a + 2] += dz * m * 0.5; }
      }
      // Never through the pack: stay on the outer side of a plane just behind it.
      for (let i = 2; i < N; i++) { const q = b + i * 3, d = (p[q] - neck.x) * back.x + (p[q + 1] - neck.y) * back.y + (p[q + 2] - neck.z) * back.z, need = Math.min(0.26, i * 0.075); if (d < need && p[q + 1] < neck.y + 0.02) { const m = need - d; p[q] += back.x * m; p[q + 1] += back.y * m; p[q + 2] += back.z * m; } }
    });
  }

  private write(right: Vector3): void {
    const { p } = this, a = _a, b = _b, n = _n;
    TAILS.forEach((T, k) => {
      for (let i = 0; i < N; i++) {
        const q = (k * N + i) * 3, u = (k * N + Math.max(0, i - 1)) * 3, d = (k * N + Math.min(N - 1, i + 1)) * 3, v = (k * N + i) * 2;
        a.set(p[d] - p[u], p[d + 1] - p[u + 1], p[d + 2] - p[u + 2]).normalize();
        // The ribbon twists gently along its length so it never vanishes edge-on.
        b.copy(right).addScaledVector(a, -right.dot(a)).normalize(); n.crossVectors(a, b).normalize();
        const tw = 0.35 + 0.30 * Math.sin(i * 0.42 - this.t * 5 + k), c = Math.cos(tw), s = Math.sin(tw), w = T.half * (0.62 + 0.38 * Math.min(1, i / 4));
        const ex = b.x * c + n.x * s, ey = b.y * c + n.y * s, ez = b.z * c + n.z * s, nx = n.x * c - b.x * s, ny = n.y * c - b.y * s, nz = n.z * c - b.z * s;
        this.pos.setXYZ(v, p[q] - ex * w, p[q + 1] - ey * w, p[q + 2] - ez * w); this.pos.setXYZ(v + 1, p[q] + ex * w, p[q + 1] + ey * w, p[q + 2] + ez * w);
        this.nor.setXYZ(v, nx, ny, nz); this.nor.setXYZ(v + 1, nx, ny, nz);
      }
    });
    this.pos.needsUpdate = this.nor.needsUpdate = true;
  }
}

const _a = new Vector3(), _b = new Vector3(), _n = new Vector3();
