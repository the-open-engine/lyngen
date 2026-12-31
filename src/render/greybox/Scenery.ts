import {
  BoxGeometry, BufferAttribute, BufferGeometry, Color, ConeGeometry, CylinderGeometry, Group, IcosahedronGeometry, InstancedMesh, Matrix4,
  Mesh, MeshBasicMaterial, MeshLambertMaterial, PlaneGeometry, Quaternion, SphereGeometry, BackSide, Vector3, type Material,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Disposer } from '../../core/Disposer.ts';
import { makeNoise, stream } from '../../core/Rng.ts';
import { COURSE_LENGTH, SHORE_Y } from '../../world/CourseSpec.ts';
import type { WorldData } from '../../world/World.ts';

const BUCKET = 128;
const Y = new Vector3(0, 1, 0);

/** Flat-coloured copy of a geometry, non-indexed, ready to merge. */
function tint(g: BufferGeometry, color: string): BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g;
  const c = new Color(color);
  const n = out.attributes.position.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.toArray(col, i * 3);
  out.setAttribute('color', new BufferAttribute(col, 3));
  out.deleteAttribute('uv');
  if (out !== g) g.dispose();
  return out;
}

function merge(parts: BufferGeometry[]): BufferGeometry {
  const g = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  return g;
}

interface Item { x: number; y: number; z: number; yaw: number; sx: number; sy: number; sz: number }

/** Instances grouped by 128 m of course so off-screen forest is culled. */
function instance(
  group: Group, d: Disposer, geometry: BufferGeometry, material: Material, items: Item[], shadow: boolean, onPlace?: (it: Item, mesh: InstancedMesh, i: number) => void,
): void {
  const buckets = new Map<number, Item[]>();
  for (const it of items) {
    const b = Math.floor(-it.z / BUCKET);
    const list = buckets.get(b);
    if (list) list.push(it);
    else buckets.set(b, [it]);
  }
  const m = new Matrix4();
  const q = new Quaternion();
  const p = new Vector3();
  const s = new Vector3();
  for (const list of buckets.values()) {
    const mesh = d.add(new InstancedMesh(geometry, material, list.length));
    list.forEach((it, i) => {
      mesh.setMatrixAt(i, m.compose(p.set(it.x, it.y, it.z), q.setFromAxisAngle(Y, it.yaw), s.set(it.sx, it.sy, it.sz)));
      onPlace?.(it, mesh, i);
    });
    mesh.castShadow = shadow;
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
}

interface Occluder { x: number; z: number; r: number; mesh: InstancedMesh; i: number; saved: Matrix4 | null }

const HIDDEN = new Matrix4().makeScale(0, 0, 0);

/** Hides any tree standing between the camera and the skier, then puts it back. */
export class TreeOccluders {
  private readonly trees: Occluder[] = [];

  add(it: Item, mesh: InstancedMesh, i: number, r: number): void {
    this.trees.push({ x: it.x, z: it.z, r, mesh, i, saved: null });
  }

  update(cx: number, cz: number, sx: number, sz: number): void {
    const dx = sx - cx;
    const dz = sz - cz;
    const len2 = dx * dx + dz * dz || 1;
    for (const t of this.trees) {
      const near = Math.abs(t.z - cz) < 14 && Math.abs(t.x - cx) < 14;
      if (!near && !t.saved) continue;
      const u = Math.min(0.88, Math.max(-0.1, ((t.x - cx) * dx + (t.z - cz) * dz) / len2));
      const hide = near && Math.hypot(t.x - cx - dx * u, t.z - cz - dz * u) < t.r;
      if (hide === (t.saved !== null)) continue;
      if (hide) {
        t.saved = new Matrix4();
        t.mesh.getMatrixAt(t.i, t.saved);
        t.mesh.setMatrixAt(t.i, HIDDEN);
      } else {
        t.mesh.setMatrixAt(t.i, t.saved!);
        t.saved = null;
      }
      t.mesh.instanceMatrix.needsUpdate = true;
    }
  }
}

/** Every static greybox prop. Matte, colour-coded, no textures. */
export function buildScenery(w: WorldData, d: Disposer): { group: Group; occluders: TreeOccluders } {
  const group = new Group();
  const occluders = new TreeOccluders();
  const matte = d.add(new MeshLambertMaterial({ vertexColors: true, flatShading: true }));

  const spruce = d.add(merge([
    tint(new CylinderGeometry(0.02, 0.028, 0.16, 5, 1, true).translate(0, 0.07, 0), '#3b3a3c'),
    tint(new ConeGeometry(0.17, 0.42, 7, 1, true).translate(0, 0.33, 0), '#1d3a33'),
    tint(new ConeGeometry(0.135, 0.4, 7, 1, true).translate(0, 0.56, 0), '#21443b'),
    tint(new ConeGeometry(0.09, 0.34, 7, 1, true).translate(0, 0.83, 0), '#2b5247'),
  ]));
  const birch = d.add(merge([
    tint(new CylinderGeometry(0.016, 0.036, 0.75, 5, 1, true).translate(0, 0.37, 0), '#eceef2'),
    tint(new CylinderGeometry(0.004, 0.014, 0.4, 4, 1, true).rotateZ(0.5).translate(-0.09, 0.68, 0), '#c9ccd4'),
    tint(new CylinderGeometry(0.004, 0.014, 0.42, 4, 1, true).rotateZ(-0.42).translate(0.08, 0.72, 0.01), '#c9ccd4'),
    tint(new IcosahedronGeometry(0.16, 0).scale(1, 1.35, 1).translate(0, 0.84, 0), '#8f86a0'),
  ]));
  const rock = d.add(tint(new IcosahedronGeometry(1, 0), '#3a4557'));
  const tree = (kind: string): Item[] => w.trees.filter(t => t.kind === kind)
    .map(t => ({ x: t.x, y: t.y - 0.1, z: t.z, yaw: t.yaw, sx: t.height * 0.95, sy: t.height, sz: t.height * 0.95 }));
  instance(group, d, spruce, matte, tree('spruce'), true, (it, mesh, i) => occluders.add(it, mesh, i, it.sx * 0.12));
  instance(group, d, birch, matte, tree('birch'), true, (it, mesh, i) => occluders.add(it, mesh, i, 0.75));
  instance(group, d, rock, matte, w.rocks.map(r => ({ x: r.x, y: r.y + r.height * 0.18, z: r.z, yaw: r.yaw, sx: r.r * 1.08, sy: r.height * 0.86, sz: r.r * 1.08 })), true);

  buildShore(w, d, group, matte);
  buildMarkers(w, d, group);
  buildVista(w, d, group);
  return { group, occluders };
}

function buildShore(w: WorldData, d: Disposer, group: Group, matte: Material): void {
  const cabin = d.add(merge([
    tint(new BoxGeometry(1, 0.72, 1).translate(0, 0.36, 0), '#b52c1e'),
    tint(roofGeometry(), '#dbe7f4'),
    tint(new BoxGeometry(1.02, 0.05, 1.02).translate(0, 0.7, 0), '#e9eef4'),
    tint(new BoxGeometry(0.9, 0.6, 0.9).translate(0, -0.3, 0), '#2a2f3a'),
  ]));
  instance(group, d, cabin, matte, w.cabins.map(c => ({ x: c.x, y: c.y, z: c.z, yaw: c.yaw, sx: c.w, sy: c.h, sz: c.d })), true);
  const glow = d.add(new MeshBasicMaterial({ color: '#ffb35c' }));
  const pane = d.add(merge([-0.25, 0.25].flatMap(x => [
    new BoxGeometry(0.17, 0.2, 0.02).translate(x, 0.4, 0.505), new BoxGeometry(0.17, 0.2, 0.02).translate(x, 0.4, -0.505),
    new BoxGeometry(0.02, 0.2, 0.14).translate(0.505, 0.4, x), new BoxGeometry(0.02, 0.2, 0.14).translate(-0.505, 0.4, x),
  ])));
  instance(group, d, pane, glow, w.cabins.map(c => ({ x: c.x, y: c.y, z: c.z, yaw: c.yaw, sx: c.w, sy: c.h, sz: c.d })), false);

  const unit = d.add(tint(new BoxGeometry(1, 1, 1), '#6b4a3a'));
  const rails: Item[] = [];
  for (const f of w.fences) {
    for (const h of [0.45, 0.85]) rails.push({ x: f.x, y: f.y + h, z: f.z, yaw: 0, sx: f.half * 2, sy: 0.12, sz: 0.07 });
    for (const e of [-1, 0]) rails.push({ x: f.x + e * f.half, y: f.y + 0.5, z: f.z, yaw: 0, sx: 0.14, sy: 1.15, sz: 0.14 });
  }
  const barn = w.lips[w.lips.length - 1];
  const by = w.hf.heightAt(barn.x, -(barn.s + 5));
  rails.push({ x: barn.x, y: by + barn.fall * 0.38, z: -(barn.s + 1.6), yaw: 0, sx: barn.width, sy: barn.fall * 0.95, sz: 1.4 });
  const px = w.centreX(COURSE_LENGTH);
  for (let i = 0; i < 7; i++) {
    for (const e of [-1, 1]) rails.push({ x: px + e * 4.1, y: SHORE_Y - 1.6, z: -(COURSE_LENGTH + 14 + i * 6), yaw: 0, sx: 0.35, sy: 4.4, sz: 0.35 });
  }
  instance(group, d, unit, matte, rails, true);
  const lamps = [16, 34, 52].map(o => ({ x: px + 4.1, y: SHORE_Y + 1.2, z: -(COURSE_LENGTH + o), yaw: 0, sx: 0.4, sy: 0.4, sz: 0.4 }));
  instance(group, d, d.add(new BoxGeometry(1, 1, 1)), glow, lamps, false);
}

function roofGeometry(): BufferGeometry {
  const g = new BufferGeometry();
  const e = 0.56;
  const p = [
    [-e, 0.7, e], [e, 0.7, e], [0, 1.12, e], [-e, 0.7, -e], [0, 1.12, -e], [e, 0.7, -e],
    [-e, 0.7, e], [0, 1.12, e], [0, 1.12, -e], [-e, 0.7, e], [0, 1.12, -e], [-e, 0.7, -e],
    [e, 0.7, e], [0, 1.12, -e], [0, 1.12, e], [e, 0.7, e], [e, 0.7, -e], [0, 1.12, -e],
  ];
  g.setAttribute('position', new BufferAttribute(new Float32Array(p.flat()), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(p.length * 2), 2));
  g.computeVertexNormals();
  return g;
}

/** Risk-reward colour code: teal lip edges and teal poles where a daring line begins. */
function buildMarkers(w: WorldData, d: Disposer, group: Group): void {
  const teal = d.add(new MeshBasicMaterial({ color: '#2fd6c3' }));
  const unit = d.add(new BoxGeometry(1, 1, 1));
  const items: Item[] = [];
  const pole = (x: number, s: number, h: number): void => {
    items.push({ x, y: w.hf.heightAt(x, -s) + h / 2, z: -s, yaw: 0, sx: 0.09, sy: h, sz: 0.09 });
  };
  for (const l of w.lips) {
    const n = Math.round(l.width / 2);
    for (let i = 0; i < n; i++) {
      const x = l.x - l.width / 2 + (i + 0.5) * (l.width / n);
      items.push({ x, y: w.hf.heightAt(x, -l.s) + 0.03, z: -l.s, yaw: 0, sx: 1.3, sy: 0.07, sz: 0.22 });
    }
    pole(l.x - l.width / 2 - 0.5, l.s, 1.9);
    pole(l.x + l.width / 2 + 0.5, l.s, 1.9);
  }
  for (const line of w.lines) {
    for (const g of line.gates) {
      if (g.air) continue;
      pole(g.x - g.half, g.s - 3, 2.4);
      pole(g.x + g.half, g.s - 3, 2.4);
    }
  }
  instance(group, d, unit, teal, items, false);
}

/** Fjord plane, three far ranges and a plain two-tone sky dome: readable scale, no art. */
function buildVista(w: WorldData, d: Disposer, group: Group): void {
  const water = new Mesh(
    d.add(new PlaneGeometry(26000, 16000).rotateX(-Math.PI / 2).translate(0, 0, -8000 - 2400)),
    d.add(new MeshLambertMaterial({ color: '#12283f' })),
  );
  water.position.y = -0.05;
  group.add(water);

  const noise = makeNoise(stream(w.seed, 'ranges'));
  const rangeMat = d.add(new MeshLambertMaterial({ vertexColors: true, flatShading: true, fog: true }));
  const specs = [{ z: -5600, h: 760, c: 7 }, { z: -7200, h: 1150, c: 31 }, { z: -9000, h: 1600, c: 77 }];
  const snow = new Color('#a9bfd8');
  const stone = new Color('#3c4a61');
  for (const r of specs) {
    const cols = 110;
    const rows = 7;
    const pos: number[] = [];
    const col: number[] = [];
    const idx: number[] = [];
    for (let j = 0; j <= rows; j++) {
      for (let i = 0; i <= cols; i++) {
        const x = (i / cols - 0.5) * 22000 + (j % 2) * 90;
        const t = j / rows;
        const peak = 0.38 + 0.62 * Math.pow(1 - Math.abs(noise(x / 900 + r.c, r.c)), 1.6) + 0.16 * noise(x / 260, r.c + 5);
        const mouth = 1 - 0.94 * Math.exp(-Math.pow((x - 1500) / 1150, 2));
        const y = -20 + r.h * peak * mouth * Math.pow(t, 1.15) * (1 + 0.22 * noise(x / 330 + j * 3.1, j * 1.7 + r.c) * (1 - t));
        pos.push(x, y, r.z - t * 900);
        const c = noise(x / 240, j * 0.9 + r.c) > 0.12 ? stone : snow;
        col.push(c.r, c.g, c.b);
      }
    }
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const a = j * (cols + 1) + i;
        idx.push(a, a + 1, a + cols + 1, a + 1, a + cols + 2, a + cols + 1);
      }
    }
    const g = d.add(new BufferGeometry());
    g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    group.add(new Mesh(g, rangeMat));
  }

  const dome = d.add(new SphereGeometry(12500, 20, 12));
  const top = new Color('#14264f');
  const mid = new Color('#33587c');
  const low = new Color('#7f9db4');
  const p = dome.attributes.position;
  const c = new Float32Array(p.count * 3);
  const mixed = new Color();
  for (let i = 0; i < p.count; i++) {
    const t = p.getY(i) / 12500;
    if (t < 0.25) mixed.lerpColors(low, mid, Math.max(0, t) / 0.25);
    else mixed.lerpColors(mid, top, Math.min(1, (t - 0.25) / 0.5));
    mixed.toArray(c, i * 3);
  }
  dome.setAttribute('color', new BufferAttribute(c, 3));
  const sky = new Mesh(dome, d.add(new MeshBasicMaterial({ vertexColors: true, side: BackSide, fog: false, depthWrite: false })));
  sky.renderOrder = -10;
  sky.position.set(0, 300, -1200);
  group.add(sky);
}
