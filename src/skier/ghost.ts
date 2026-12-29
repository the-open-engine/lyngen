import { BufferAttribute, BufferGeometry, Mesh } from 'three';
import type { ResourceScope } from '../core/scope';
import type { Materials } from '../shaders/materials';
import type { Heightfield } from '../terrain/heightfield';

const KEY = 'lyngen.pb.v1.', HZ = 5, MAX_SAMPLES = 1500;

export interface BestRun { time: number; line: [x: number, z: number, heading: number][] }

function valid(v: unknown): v is BestRun {
  const b = v as BestRun;
  return typeof b === 'object' && b !== null && Number.isFinite(b.time) && b.time > 5 && Array.isArray(b.line) && b.line.length > 5 && b.line.length <= MAX_SAMPLES
    && b.line.every(p => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite) && Math.abs(p[0]) <= 600 && p[1] <= 300 && p[1] >= -1700);
}

export function loadBest(seed: string): BestRun | null {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY + seed) ?? 'null');
    return valid(raw) ? raw : null;
  } catch { return null; }
}

function saveBest(seed: string, run: BestRun): void {
  try { localStorage.setItem(KEY + seed, JSON.stringify(run)); } catch { /* storage full or blocked: the run still counts on screen */ }
}

/** Records the current line at 5 Hz and shows the best one as a faint ribbon on the snow. */
export class Ghost {
  mesh: Mesh | null = null;
  best: BestRun | null;
  private line: BestRun['line'] = [];
  private cursor = 0;

  constructor(private seed: string, private hf: Heightfield, private mat: Materials, private scope: ResourceScope, private attach: (m: Mesh) => void) {
    this.best = loadBest(seed);
    this.buildRibbon();
  }

  reset(): void { this.line.length = 0; this.cursor = 0; if (this.mesh) this.mesh.visible = true; }

  record(t: number, x: number, z: number, heading: number): void {
    const r2 = (v: number) => Math.round(v * 100) / 100;
    while (this.line.length <= t * HZ && this.line.length < MAX_SAMPLES) this.line.push([r2(x), r2(z), r2(heading)]);
  }

  /** Returns true when the run is a new best. A new line is drawn from the next restart. */
  finish(time: number): boolean {
    if (this.best && time >= this.best.time) return false;
    this.best = { time, line: this.line.slice() };
    if (valid(this.best)) saveBest(this.seed, this.best);
    this.buildRibbon();
    if (this.mesh) this.mesh.visible = false;
    return true;
  }

  /** Seconds ahead (negative) or behind the best run at this distance down the hill. */
  delta(t: number, z: number): number | null {
    const b = this.best;
    if (!b) return null;
    while (this.cursor < b.line.length - 1 && b.line[this.cursor + 1][1] > z) this.cursor++;
    const a = b.line[this.cursor], n = b.line[Math.min(this.cursor + 1, b.line.length - 1)], span = a[1] - n[1];
    const f = span > 1e-3 ? Math.max(0, Math.min(1, (a[1] - z) / span)) : 0;
    return t - (this.cursor + f) / HZ;
  }

  private buildRibbon(): void {
    const line = this.best?.line;
    if (!line) return;
    const pos: number[] = [], aT: number[] = [], idx: number[] = [], SUB = 6;
    let v = 0, broken = true;
    for (let i = 0; i < line.length - 1; i++) {
      const p0 = line[Math.max(0, i - 1)], p1 = line[i], p2 = line[i + 1], p3 = line[Math.min(line.length - 1, i + 2)];
      // Recovery jumps leave a gap instead of a straight slash across the hill.
      if (Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) > 11) { broken = true; continue; }
      for (let q = 0; q < SUB; q++) {
        const t = q / SUB, cr = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
        const x = cr(p0[0], p1[0], p2[0], p3[0]), z = cr(p0[1], p1[1], p2[1], p3[1]);
        let dx = p2[0] - p1[0], dz = p2[1] - p1[1];
        const l = Math.hypot(dx, dz) || 1;
        dx /= l; dz /= l;
        for (const k of [-1, 1]) {
          const px = x - dz * 0.24 * k, pz = z + dx * 0.24 * k;
          pos.push(px, this.hf.height(px, pz) + 0.06, pz); aT.push(k, (i + t) / HZ);
        }
        if (!broken) idx.push(v - 2, v - 1, v + 1, v - 2, v + 1, v);
        broken = false; v += 2;
      }
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute('aT', new BufferAttribute(new Float32Array(aT), 2));
    g.setIndex(idx);
    if (this.mesh) { this.mesh.geometry.dispose(); this.mesh.geometry = g; return; }
    const mesh = this.mesh = new Mesh(g, this.mat.ghost);
    mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; mesh.renderOrder = 2;
    this.scope.onDispose(() => mesh.geometry.dispose());
    this.attach(mesh);
  }
}
