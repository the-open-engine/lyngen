import { Group, InstancedMesh, Matrix4, Quaternion, Vector3, type BufferGeometry, type PerspectiveCamera } from 'three';
import type { ResourceScope } from '../core/scope';
import type { Materials } from '../shaders/materials';
import type { Placed, Placement } from './placement';
import { birchGeometry, boulderGeometry, spruceGeometry, type Detail } from './treeGeometry';

const FAR = 900, REFILL = 12;
/** Detail distances shrink through these steps until the trees fit the triangles they are given. */
const SCALES = [1, 0.86, 0.72, 0.6, 0.5, 0.4, 0.3, 0.2, 0.1, 0];

interface Set { items: Placed[]; mats: Matrix4[]; lods: { mesh: InstancedMesh; to: number; tris: number }[]; dist: Float32Array }

/** Instanced trees and boulders. Instances are re-sorted into detail levels as the camera travels. */
export class Props {
  readonly group = new Group();
  private sets: Set[] = [];
  private last = new Vector3(1e9, 0, 0);
  private lastDir = new Vector3();
  private dir = new Vector3();
  private n = [0, 0, 0, 0]; private scale = 1; private spare = 0; private mirrored = false;
  /** Triangles in the current instance lists, counting the mirror pass while it runs. */
  triangles = 0;
  /** Detail levels too close to the camera to appear in the fjord; the mirror pass skips them. */
  readonly close: InstancedMesh[] = [];

  constructor(p: Placement, mat: Materials, scope: ResourceScope) {
    const q = new Quaternion(), up = new Vector3(0, 1, 0), lean = new Quaternion(), axis = new Vector3();
    const place = (list: Placed[], wide: (t: Placed) => number, tilt: number) => list.map(t => {
      axis.set(Math.cos(t.yaw * 3), 0, Math.sin(t.yaw * 3));
      q.setFromAxisAngle(up, t.yaw).premultiply(lean.setFromAxisAngle(axis, (t.tilt - 0.5) * tilt));
      if (t.nx !== undefined && t.nz !== undefined) q.setFromAxisAngle(up, t.yaw).premultiply(lean.setFromUnitVectors(up, axis.set(t.nx, Math.sqrt(1 - t.nx * t.nx - t.nz * t.nz), t.nz)));
      const w = wide(t);
      return new Matrix4().compose(new Vector3(t.x, t.y, t.z), q, new Vector3(w, t.s, w));
    });
    const lod = (geo: (d: Detail) => BufferGeometry, m: Materials['tree'], count: number, to: number[]) => to.map((d, i) => {
      const g = scope.add(geo(i as Detail)), mesh = scope.add(new InstancedMesh(g, m, Math.max(1, count)));
      mesh.frustumCulled = false; mesh.count = 0; mesh.visible = false;
      this.group.add(mesh);
      return { mesh, to: d, tris: (g.index ? g.index.count : g.getAttribute('position').count) / 3 };
    });
    this.sets.push(
      { items: p.spruce, mats: place(p.spruce, t => t.s * (0.95 + 0.45 * t.vary), 0.09), lods: lod(spruceGeometry, mat.tree, p.spruce.length, [55, 135, 260, FAR]), dist: new Float32Array(p.spruce.length) },
      { items: p.birch, mats: place(p.birch, t => t.s * (0.95 + 0.4 * t.vary), 0.3), lods: lod(birchGeometry, mat.birch, p.birch.length, [70, FAR * 0.42]), dist: new Float32Array(p.birch.length) },
      { items: p.boulders, mats: place(p.boulders, t => t.s * (0.95 + 0.3 * t.vary), 0.5), lods: lod(boulderGeometry, mat.stone, p.boulders.length, [40, 160, 600]), dist: new Float32Array(p.boulders.length) },
    );
    for (const { lods } of this.sets) this.close.push(...lods.slice(0, -2).map(l => l.mesh));
  }

  /** Re-sorts instances once the camera has moved or turned enough. `spare` is the triangle allowance for all props. */
  update(cam: PerspectiveCamera, spare = 80000, mirrored = false): void {
    cam.getWorldDirection(this.dir);
    if (cam.position.distanceToSquared(this.last) < REFILL * REFILL && this.dir.dot(this.lastDir) > 0.985 && this.triangles <= spare && mirrored === this.mirrored && (this.scale === 1 || spare < this.spare * 1.2)) return;
    this.spare = spare; this.mirrored = mirrored;
    this.last.copy(cam.position); this.lastDir.copy(this.dir);
    const { n, dir } = this, { x: cx, y: cy, z: cz } = cam.position;
    for (const { items, dist } of this.sets) for (let i = 0; i < items.length; i++) {
      const t = items[i], dx = t.x - cx, dy = t.y - cy, dz = t.z - cz, d2 = dx * dx + dy * dy + dz * dz, along = dx * dir.x + dy * dir.y + dz * dir.z;
      // Behind the eye, or well outside a generous view cone.
      dist[i] = along < -25 || (d2 > 1600 && along * along < d2 * 0.16) ? Infinity : Math.sqrt(d2);
    }
    let scale = 1;
    for (const k of SCALES) { scale = k; if (this.count(k, mirrored) <= spare) break; }
    this.scale = scale; this.triangles = 0;
    for (const s of this.sets) {
      n.fill(0);
      for (let i = 0; i < s.items.length; i++) { const k = level(s, s.dist[i], scale); if (k >= 0) s.lods[k].mesh.setMatrixAt(n[k]++, s.mats[i]); }
      s.lods.forEach(({ mesh, tris }, k) => { mesh.count = n[k]; mesh.visible = n[k] > 0; mesh.instanceMatrix.needsUpdate = true; this.triangles += n[k] * cost(s, k, tris, mirrored); });
    }
  }

  private count(scale: number, mirrored: boolean): number {
    let sum = 0;
    for (const s of this.sets) for (let i = 0; i < s.dist.length; i++) { const k = level(s, s.dist[i], scale); if (k >= 0) sum += cost(s, k, s.lods[k].tris, mirrored); }
    return sum;
  }
}

/** The coarsest two levels are drawn again in the mirror. */
const cost = (s: Set, k: number, tris: number, mirrored: boolean) => (mirrored && k >= s.lods.length - 2 ? 2 : 1) * tris;

/** Detail level at distance `d`, or -1 when out of sight. The outer limit barely moves: a bare hillside shows more than a coarse tree. */
function level(s: Set, d: number, scale: number): number {
  const last = s.lods.length - 1;
  if (d > s.lods[last].to * (0.85 + 0.15 * scale)) return -1;
  for (let k = 0; k < last; k++) if (d <= s.lods[k].to * scale) return k;
  return last;
}
