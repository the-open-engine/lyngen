import { Group, InstancedMesh, Matrix4, Quaternion, Vector3, type BufferGeometry, type PerspectiveCamera } from 'three';
import type { ResourceScope } from '../core/scope';
import type { Materials } from '../shaders/materials';
import type { Placed, Placement } from './placement';
import { birchGeometry, boulderGeometry, spruceGeometry } from './treeGeometry';

const NEAR = 130, FAR = 900, REFILL = 12;

/** Instanced trees and boulders. Instances are re-sorted into near and far sets as the camera travels. */
export class Props {
  readonly group = new Group();
  private sets: { items: Placed[]; mats: Matrix4[]; near: InstancedMesh; far: InstancedMesh | null; range: number }[] = [];
  private last = new Vector3(1e9, 0, 0);
  private lastDir = new Vector3();
  private dir = new Vector3();

  constructor(p: Placement, mat: Materials, scope: ResourceScope) {
    const q = new Quaternion(), up = new Vector3(0, 1, 0), lean = new Quaternion(), axis = new Vector3();
    const place = (list: Placed[], wide: (t: Placed) => number, tilt: number) => list.map(t => {
      axis.set(Math.cos(t.yaw * 3), 0, Math.sin(t.yaw * 3));
      q.setFromAxisAngle(up, t.yaw).premultiply(lean.setFromAxisAngle(axis, (t.tilt - 0.5) * tilt));
      const w = wide(t);
      return new Matrix4().compose(new Vector3(t.x, t.y, t.z), q, new Vector3(w, t.s, w));
    });
    const make = (geo: BufferGeometry, m: Materials['tree'], count: number) => {
      const mesh = scope.add(new InstancedMesh(scope.add(geo), m, Math.max(1, count)));
      mesh.frustumCulled = false; mesh.count = 0;
      this.group.add(mesh);
      return mesh;
    };
    this.sets.push(
      { items: p.spruce, mats: place(p.spruce, t => t.s * (0.85 + 0.45 * t.vary), 0.07), near: make(spruceGeometry(true), mat.tree, p.spruce.length), far: make(spruceGeometry(false), mat.tree, p.spruce.length), range: FAR },
      { items: p.birch, mats: place(p.birch, t => t.s * (0.9 + 0.4 * t.vary), 0.3), near: make(birchGeometry(true), mat.birch, p.birch.length), far: make(birchGeometry(false), mat.birch, p.birch.length), range: FAR * 0.6 },
      { items: p.boulders, mats: place(p.boulders, t => t.s * (0.95 + 0.3 * t.vary), 0.5), near: make(boulderGeometry(), mat.tree, p.boulders.length), far: null, range: 600 },
    );
  }

  update(cam: PerspectiveCamera): void {
    cam.getWorldDirection(this.dir);
    if (cam.position.distanceToSquared(this.last) < REFILL * REFILL && this.dir.dot(this.lastDir) > 0.985) return;
    this.last.copy(cam.position); this.lastDir.copy(this.dir);
    for (const s of this.sets) {
      let a = 0, b = 0;
      for (let i = 0; i < s.items.length; i++) {
        const t = s.items[i], dx = t.x - cam.position.x, dy = t.y - cam.position.y, dz = t.z - cam.position.z, d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > s.range * s.range || (dx * this.dir.x + dy * this.dir.y + dz * this.dir.z < -25)) continue;
        if (!s.far || d2 < NEAR * NEAR) s.near.setMatrixAt(a++, s.mats[i]);
        else s.far.setMatrixAt(b++, s.mats[i]);
      }
      s.near.count = a; s.near.visible = a > 0; s.near.instanceMatrix.needsUpdate = true;
      if (s.far) { s.far.count = b; s.far.visible = b > 0; s.far.instanceMatrix.needsUpdate = true; }
    }
  }
}
