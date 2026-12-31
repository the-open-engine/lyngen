import * as THREE from 'three';
import type { Disposer } from '../core/Disposer.ts';
import { COLOR } from '../core/config.ts';
import { Rng, smoothstep } from '../core/rng.ts';
import { MeshBuilder, at } from '../render/MeshBuilder.ts';
import { worldMaterial, type GlobalUniforms } from '../render/globals.ts';
import { DEPTH_FRAG, DEPTH_INSTANCED_VERT, GLOW_FRAG, GLOW_VERT, PROP_FRAG, PROP_VERT, ROCK_FRAG, ROCK_VERT, SMOKE_FRAG, SMOKE_VERT } from '../shaders/objects.glsl.ts';
import type { HeightField } from './heightfield.ts';
import type { Spine } from './profile.ts';
import type { Lantern, Rock } from './scatter.ts';

const MAX_ROCKS = 220;
const MAX_LANTERNS = 14;
/** Boulders swap to a coarse block past the first distance and vanish past the second. */
const ROCK_LOD = [70, 900] as const;
const ROCK_NEAR = 40;

/**
 * Frost-split boulder: a ball cut by a dozen flat planes, with a cushion of snow lying on whatever faces up.
 * uv.x marks the cushion. Unit radius, resting at y = 0.
 */
function boulder(detail: number, cap: boolean): THREE.BufferGeometry {
  const rng = new Rng('boulder');
  const planes: number[][] = [];
  for (let i = 0; i < 13; i++) {
    const a = i * 2.4 + rng.range(-0.4, 0.4);
    const y = 1 - (2 * (i + 0.5)) / 13;
    const r = Math.sqrt(1 - y * y);
    planes.push([Math.cos(a) * r, y, Math.sin(a) * r, rng.range(0.70, 0.93)]);
  }
  const reach = (x: number, y: number, z: number): number => {
    let k = 1.06;
    for (const [px, py, pz, d] of planes) {
      const c = px * x + py * y + pz * z;
      if (c > 1e-3) k = Math.min(k, d / c);
    }
    return k;
  };
  const pos: number[] = [];
  const tag: number[] = [];
  const g = new THREE.IcosahedronGeometry(1, detail);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    // Coarse chips along every face keep the big planes from reading as cardboard.
    const k = reach(x, y, z) * (1 + 0.045 * Math.sin(x * 9.1 + y * 5.3) * Math.sin(z * 8.3 - y * 6.7 + 1));
    if (y < 0) {
      // Below the waist the walls run straight down into the drift, never undercut.
      const l = Math.hypot(x, z);
      const f = Math.min(1, l / 0.55);
      const wide = l > 1e-4 ? (reach(x / l, 0, z / l) * (1 - 0.14 * y) * f) / l : 0;
      pos.push(x * wide, Math.max(-0.35, y * 0.9 + 0.42), z * wide);
    } else pos.push(x * k, y * k * 0.62 + 0.42, z * k);
    tag.push(0, 0);
  }
  if (cap) {
    const crown = (x: number, z: number): number => {
      let y = 1.06;
      for (const [px, py, pz, d] of planes) if (py > 0.12) y = Math.min(y, (d - px * x - pz * z) / py);
      return Math.min(y, Math.sqrt(Math.max(0, 1.12 - x * x - z * z)));
    };
    const peak = crown(0, 0);
    const n = detail > 2 ? 18 : 10;
    // Snow stops where the crown rolls over into a wall.
    const rim: number[] = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.28319;
      let r = 0.30;
      while (r < 0.86 && crown(Math.cos(a) * (r + 0.03), Math.sin(a) * (r + 0.03)) > peak - 0.34) r += 0.02;
      rim.push(r);
    }
    const edge = rim.map((r, i) => (r * 2 + rim[(i + 1) % n] + rim[(i + n - 1) % n]) / 4);
    const top = (f: number, i: number): number[] => {
      const a = ((i % n) / n) * 6.28319;
      const r = edge[i % n] * f;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      return [x, crown(x, z) * 0.62 + 0.42 + 0.17 * Math.sqrt(Math.max(0, 1 - f ** 4)) - 0.03, z];
    };
    const rings = [0, 0.35, 0.65, 0.88, 1];
    for (let k = 0; k + 1 < rings.length; k++) {
      for (let i = 0; i < n; i++) {
        const A = top(rings[k], i), B = top(rings[k], i + 1), C = top(rings[k + 1], i + 1), D = top(rings[k + 1], i);
        pos.push(...A, ...B, ...C, ...A, ...C, ...D);
        for (let q = 0; q < 6; q++) tag.push(1, 0);
      }
    }
  }
  g.dispose();
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(tag, 2));
  return out;
}

export class Rocks {
  readonly group = new THREE.Group();
  readonly shadow: THREE.InstancedMesh;
  private readonly near: THREE.InstancedMesh;
  private readonly far: THREE.InstancedMesh;
  private list: { m: THREE.Matrix4; x: number; z: number }[] = [];
  private readonly last = new THREE.Vector4(1e9, 0, 0, 0);

  constructor(globals: GlobalUniforms) {
    const mat = worldMaterial(globals, ROCK_VERT, ROCK_FRAG, {}, { side: THREE.DoubleSide });
    const make = (g: THREE.BufferGeometry, cap: number): THREE.InstancedMesh => {
      const m = new THREE.InstancedMesh(g, mat, cap);
      m.frustumCulled = false;
      m.renderOrder = 2;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.group.add(m);
      return m;
    };
    this.near = make(boulder(3, true), ROCK_NEAR);
    this.far = make(boulder(1, false), MAX_ROCKS);
    const depth = new THREE.ShaderMaterial({ vertexShader: DEPTH_INSTANCED_VERT, fragmentShader: DEPTH_FRAG, side: THREE.DoubleSide });
    this.shadow = new THREE.InstancedMesh(boulder(2, false), depth, ROCK_NEAR);
    this.shadow.instanceMatrix = this.near.instanceMatrix;
    this.shadow.frustumCulled = false;
  }

  set(rocks: readonly Rock[]): void {
    this.list = rocks.slice(0, MAX_ROCKS).map(r => {
      const wide = 0.95 + r.shape * 0.2;
      return { x: r.x, z: r.z, m: at(r.x, r.y, r.z, 0, r.yaw, (r.shape - 0.5) * 0.3, r.radius * wide, r.height * 1.02, r.radius * (2 - wide)) };
    });
    this.last.x = 1e9;
  }

  update(camera: THREE.Camera, force = false): void {
    const e = camera.matrixWorld.elements;
    const l = Math.hypot(e[8], e[10]) || 1;
    const fx = -e[8] / l;
    const fz = -e[10] / l;
    if (!force && Math.hypot(e[12] - this.last.x, e[14] - this.last.y) < 6 && fx * this.last.z + fz * this.last.w > 0.985) return;
    this.last.set(e[12], e[14], fx, fz);
    let n = 0;
    let f = 0;
    for (const r of this.list) {
      const dx = r.x - e[12];
      const dz = r.z - e[14];
      const d = Math.hypot(dx, dz);
      if (d > ROCK_LOD[1] || (d > 26 && (dx * fx + dz * fz) / d < 0.36)) continue;
      if (d < ROCK_LOD[0] && n < ROCK_NEAR) this.near.setMatrixAt(n++, r.m);
      else this.far.setMatrixAt(f++, r.m);
    }
    this.near.count = this.shadow.count = n;
    this.far.count = f;
    this.near.visible = this.shadow.visible = n > 0;
    this.far.visible = f > 0;
    this.near.instanceMatrix.needsUpdate = this.far.instanceMatrix.needsUpdate = true;
  }
}

/** Storm lanterns hung from bamboo poles set in stone cairns. */
export class Lanterns {
  readonly mesh: THREE.InstancedMesh;
  private readonly lit: THREE.InstancedBufferAttribute;
  private list: readonly Lantern[] = [];
  private readonly level = new Float32Array(MAX_LANTERNS);
  /** Lamps by the cabin doors: always lit, competing for the same four snow lights. */
  doors: readonly THREE.Vector4[] = [];

  constructor(globals: GlobalUniforms) {
    const b = new MeshBuilder('aux');
    const stone = new THREE.Color(0x4a5266);
    const snow = new THREE.Color(0xdce9fa);
    const wood = new THREE.Color(0x6e5a44);
    const iron = new THREE.Color(0x1c2028);
    const rng = new Rng('cairn');
    for (let i = 0; i < 7; i++) {
      const y = 0.10 + i * 0.105;
      const r = 0.44 - i * 0.045;
      b.add(new THREE.DodecahedronGeometry(1, 0), at(rng.range(-0.05, 0.05), y, rng.range(-0.05, 0.05), rng.range(-0.12, 0.12), rng.range(0, 6), rng.range(-0.1, 0.1), r, 0.105, r * 0.85), stone, 0, 0);
    }
    b.add(new THREE.SphereGeometry(0.2, 7, 4, 0, 6.3, 0, 1.5), at(0, 0.76, 0, 0, 0, 0, 1, 0.4, 1), snow, 0, 0);
    b.add(new THREE.CylinderGeometry(0.018, 0.024, 2.2, 5), at(0, 1.1, 0), wood, 0, 0);
    b.box(0.46, 0.03, 0.03, at(0.2, 2.14, 0), wood);
    b.add(new THREE.CylinderGeometry(0.07, 0.085, 0.22, 7), at(0.38, 1.84, 0), new THREE.Color(1, 1, 1), 5.5, 0);
    b.add(new THREE.ConeGeometry(0.13, 0.12, 7), at(0.38, 2.01, 0), iron, 0, 0);
    b.add(new THREE.CylinderGeometry(0.1, 0.1, 0.03, 7), at(0.38, 1.72, 0), iron, 0, 0);
    const g = b.build();
    this.lit = new THREE.InstancedBufferAttribute(new Float32Array(MAX_LANTERNS), 1);
    this.lit.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iLit', this.lit);
    this.mesh = new THREE.InstancedMesh(g, worldMaterial(globals, PROP_VERT, PROP_FRAG), MAX_LANTERNS);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }

  set(list: readonly Lantern[]): void {
    this.list = list;
    list.forEach((l, i) => this.mesh.setMatrixAt(i, at(l.x, l.y - 0.06, l.z, 0, l.x < 0 ? 0.3 : 2.8, 0)));
    this.mesh.count = list.length;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.level.fill(0);
  }

  /** Eases each flame toward its state and hands the four nearest to the snow shader. */
  update(lit: Uint8Array, x: number, z: number, dt: number, globals: GlobalUniforms, glow: Glow): void {
    for (let i = 0; i < this.list.length; i++) {
      const target = lit[i] ? 1 : 0;
      this.level[i] += (target - this.level[i]) * Math.min(1, dt * 5);
      (this.lit.array as Float32Array)[i] = this.level[i];
      glow.setPower(i, 0.42 + this.level[i] * 1.5);
    }
    this.lit.needsUpdate = true;
    const slots = globals.uLanterns.value;
    const used = [-1, -1, -1, -1];
    for (let k = 0; k < 4; k++) {
      let best = -1;
      let bestD = 1e9;
      const total = this.list.length + this.doors.length;
      for (let i = 0; i < total; i++) {
        if (used.includes(i)) continue;
        const l = i < this.list.length ? this.list[i] : this.doors[i - this.list.length];
        const d = Math.hypot(l.x - x, l.z - z + 12);
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
      used[k] = best;
      if (best < 0) slots[k].set(0, -999, 0, 0);
      else if (best < this.list.length) {
        const l = this.list[best];
        slots[k].set(l.x, l.y + 1.8, l.z, bestD < 95 ? 0.22 + this.level[best] * 0.75 : 0);
      } else {
        const l = this.doors[best - this.list.length];
        slots[k].set(l.x, l.y, l.z, bestD < 120 ? l.w * smoothstep(120, 80, bestD) : 0);
      }
    }
  }
}

/** All warm halos in one additive draw: lanterns first, then village windows. */
export class Glow {
  points: THREE.Points | null = null;
  private readonly material: THREE.ShaderMaterial;
  private attr: THREE.BufferAttribute | null = null;

  constructor(pixels: { value: number }) {
    this.material = new THREE.ShaderMaterial({
      vertexShader: GLOW_VERT, fragmentShader: GLOW_FRAG, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true,
    });
    this.material.uniforms = { uPixels: pixels };
  }

  build(lanterns: readonly Lantern[], windows: readonly THREE.Vector4[], disposer: Disposer): THREE.Points {
    const n = lanterns.length + windows.length;
    const pos = new Float32Array(n * 3);
    const glow = new Float32Array(n * 4);
    lanterns.forEach((l, i) => {
      pos.set([l.x + (l.x < 0 ? 0.36 : -0.36), l.y + 1.78, l.z], i * 3);
      glow.set([2.6, 0.4, 5.5, 0], i * 4);
    });
    windows.forEach((w, k) => {
      const i = lanterns.length + k;
      pos.set([w.x, w.y, w.z], i * 3);
      glow.set([w.w < 0.3 ? 9 : 4.6, w.w, w.w < 0.3 ? 2.4 : 5.0, 0], i * 4);
    });
    const g = disposer.track(new THREE.BufferGeometry());
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.attr = new THREE.BufferAttribute(glow, 4);
    this.attr.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('glow', this.attr);
    this.points = new THREE.Points(g, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 14;
    return this.points;
  }

  setPower(i: number, v: number): void {
    if (!this.attr) return;
    (this.attr.array as Float32Array)[i * 4 + 1] = v;
    this.attr.needsUpdate = true;
  }
}

/** Red rorbuer on stilts, a pier and a moored sjark, laid out along the shore each seed. */
export class Village {
  readonly material: THREE.ShaderMaterial;
  readonly windows: THREE.Vector4[] = [];
  /** Lamps beside the uphill doors, (x, y, z, power). */
  readonly doors: THREE.Vector4[] = [];
  /** Chimney tops, for the smoke. */
  readonly chimneys: THREE.Vector3[] = [];
  /** (x, z, unused, strength) for the water streaks. */
  readonly streaks: THREE.Vector4[] = Array.from({ length: 12 }, () => new THREE.Vector4());

  constructor(globals: GlobalUniforms) {
    this.material = worldMaterial(globals, PROP_VERT, PROP_FRAG);
  }

  build(rng: Rng, field: HeightField, spine: Spine, disposer: Disposer, globals: GlobalUniforms): THREE.Mesh {
    this.windows.length = this.doors.length = this.chimneys.length = 0;
    const b = new MeshBuilder('aux');
    const cx = spine.x(1900);
    const count = 11;
    const side = rng.sign();
    for (let i = 0; i < count; i++) {
      // Six on the near side, five on the other, leaving open water straight ahead of the finish.
      const s = i % 2 === 0 ? side : -side;
      const k = Math.floor(i / 2);
      const x = cx + s * (19 + k * 14.5 + rng.range(-1.5, 1.5));
      const front = k % 2 === 0;
      const along = front ? rng.range(1921, 1926) : rng.range(1904, 1910);
      this.cabin(b, rng, x, along, field, front, rng.range(-0.16, 0.16) - s * 0.10, i);
    }
    this.pier(b, cx + side * 11, 1921);
    this.boat(b, cx + side * 17.5, 1951, side * 0.35);
    for (const k of [-1, 1]) this.rack(b, rng, cx + k * rng.range(33, 40), rng.range(1876, 1884), field, k * 0.3);
    this.skiffs(b, cx - side * 13.5, 1917, field);
    const g = disposer.track(b.build());
    const mesh = new THREE.Mesh(g, this.material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 3;
    globals.uVillage.value.set(cx, 3, -1916, 1);
    return mesh;
  }

  private cabin(b: MeshBuilder, rng: Rng, x: number, s: number, field: HeightField, stilts: boolean, yaw: number, index: number): void {
    const red = new THREE.Color(COLOR.rorbu).multiplyScalar(rng.range(0.82, 1.12));
    const trim = new THREE.Color(COLOR.trim);
    const snow = new THREE.Color(0xdce9fa);
    const dark = new THREE.Color(0x1a1d26);
    const amber = new THREE.Color(1, 1, 1);
    const w = rng.range(5.4, 6.8);
    const d = rng.range(7.2, 9.2);
    const h = rng.range(2.7, 3.2);
    const ground = field.height(x, -s);
    const base = stilts ? Math.max(1.35, ground + 0.8) : ground + 0.5;
    const root = at(x, base, -s, 0, yaw, 0);
    const put = (m: THREE.Matrix4): THREE.Matrix4 => m.premultiply(root);
    for (const sx of [-1, 0, 1]) {
      for (const sz of [-1, 0, 1]) {
        b.add(new THREE.CylinderGeometry(0.13, 0.15, base + 3, 5), put(at(sx * (w / 2 - 0.3), -(base + 3) / 2, sz * (d / 2 - 0.3))), dark, 0, 0);
      }
    }
    b.box(w + 0.7, 0.18, d + 1.5, put(at(0, -0.05, 0)), new THREE.Color(0x4a4038));
    b.box(w, h, d, put(at(0, h / 2, 0)), red, 0, 0.32);
    const pitch = 0.80;
    const rise = (w / 2) * Math.tan(pitch);
    const gable = new THREE.BufferGeometry();
    const gp: number[] = [];
    for (const z of [d / 2, -d / 2]) {
      const f = Math.sign(z);
      const tri = [[-w / 2, h, z], [w / 2, h, z], [0, h + rise, z]];
      if (f < 0) tri.reverse();
      for (const p of tri) gp.push(...p);
    }
    gable.setAttribute('position', new THREE.Float32BufferAttribute(gp, 3));
    gable.computeVertexNormals();
    gable.setAttribute('uv', new THREE.Float32BufferAttribute(gp.filter((_, i) => i % 3 !== 2), 2));
    b.add(gable, put(at(0, 0, 0)), red, 0, 0.32);
    const slant = w / 2 / Math.cos(pitch) + 0.55;
    for (const sx of [-1, 1]) {
      const mx = (sx * (w / 2 + 0.2)) / 2;
      const my = h + rise / 2 - 0.02;
      b.box(slant, 0.12, d + 0.9, put(at(mx, my, 0, 0, 0, -sx * pitch)), dark);
      for (const sz of [-1, 1]) {
        b.box(slant, 0.2, 0.07, put(at(mx, my - 0.08, sz * (d / 2 + 0.44), 0, 0, -sx * pitch)), trim);
        b.box(0.16, h, 0.16, put(at(sx * (w / 2 + 0.01), h / 2, sz * (d / 2 + 0.01))), trim);
      }
    }
    b.add(this.snowRoof(w + 1.12, d + 1.0, h, rise, rng), put(at(0, 0, 0)), snow, 0, -1);
    b.box(0.6, 1.3, 0.6, put(at(w * 0.16, h + rise + 0.25, -d * 0.18)), new THREE.Color(0x5b4a48));
    b.add(new THREE.SphereGeometry(0.44, 8, 4, 0, 6.3, 0, 1.6), put(at(w * 0.16, h + rise + 0.88, -d * 0.18, 0, 0, 0, 1, 0.5, 1)), snow, 0, -1);
    this.chimneys.push(new THREE.Vector3(w * 0.16, h + rise + 1.15, -d * 0.18).applyMatrix4(root));
    const world = new THREE.Vector3();
    const window = (px: number, py: number, pz: number, ry: number, ww: number, wh: number, power: number): void => {
      b.box(ww + 0.24, wh + 0.24, 0.05, put(at(px, py, pz, 0, ry, 0)), trim);
      const nx = Math.sin(ry) * 0.04;
      const nz = Math.cos(ry) * 0.04;
      b.box(ww, wh, 0.05, put(at(px + nx, py, pz + nz, 0, ry, 0)), amber, power, 0);
      b.box(0.05, wh, 0.03, put(at(px + nx * 1.9, py, pz + nz * 1.9, 0, ry, 0)), trim);
      b.box(ww, 0.05, 0.03, put(at(px + nx * 1.9, py + wh * 0.12, pz + nz * 1.9, 0, ry, 0)), trim);
      world.set(px + nx * 9, py, pz + nz * 9).applyMatrix4(root);
      this.windows.push(new THREE.Vector4(world.x, world.y, world.z, 0.55));
    };
    // Uphill face looks at the skier, the far face at the water.
    window(-w * 0.24, 1.62, d / 2 + 0.03, 0, 1.0, 1.05, rng.range(2.4, 3.6));
    window(w * 0.24, 1.62, d / 2 + 0.03, 0, 1.0, 1.05, rng.range(2.0, 3.4));
    window(0, h + rise * 0.36, d / 2 + 0.03, 0, 0.72, 0.72, rng.range(1.6, 3.2));
    window(w * 0.2, 1.62, -d / 2 - 0.03, Math.PI, 1.1, 1.05, 3.2);
    const facing = Math.sign(-x) || 1;
    window((facing * w) / 2 + facing * 0.03, 1.62, d * 0.18, (facing * Math.PI) / 2, 1.0, 1.05, 3.0);
    b.box(1.13, 2.14, 0.05, put(at(-w * 0.02, 1.05, d / 2 + 0.03)), trim);
    b.box(0.95, 2.0, 0.08, put(at(-w * 0.02, 1.0, d / 2 + 0.04)), new THREE.Color(0x24464c), 0, 0.24);
    b.box(0.34, 0.34, 0.04, put(at(-w * 0.02, 1.62, d / 2 + 0.08)), amber, 1.8, 0);
    // Steps down to the snow, a lamp by the door, firewood under the eave.
    for (let k = 0; k < 3; k++) b.box(1.5, 0.12, 0.34, put(at(-w * 0.02, -0.16 - k * 0.24, d / 2 + 0.92 + k * 0.32)), new THREE.Color(0x4a4038));
    b.box(1.5, 0.07, 0.30, put(at(-w * 0.02, -0.08, d / 2 + 0.92)), snow, 0, -1);
    b.add(new THREE.SphereGeometry(0.10, 8, 6), put(at(-w * 0.02 + 0.78, 2.02, d / 2 + 0.20)), amber, 5.5, 0);
    b.box(0.26, 0.05, 0.26, put(at(-w * 0.02 + 0.78, 2.17, d / 2 + 0.18)), dark);
    const lamp = new THREE.Vector3(-w * 0.02 + 0.78, 2.0, d / 2 + 0.75).applyMatrix4(root);
    this.doors.push(new THREE.Vector4(lamp.x, lamp.y, lamp.z, 2.4));
    this.windows.push(new THREE.Vector4(lamp.x, lamp.y, lamp.z, 0.5));
    for (let r = 0; r < 4; r++) for (let k = 0; k < 6 - (r > 2 ? 2 : 0); k++) b.add(new THREE.CylinderGeometry(0.10, 0.10, 0.5, 6), put(at(w * 0.30 + (k - 2.5) * 0.2, 0.14 + r * 0.18, d / 2 + 0.36, Math.PI / 2)), new THREE.Color(k * r % 3 ? 0x8a6a48 : 0x6b5138), 0, 0);
    b.box(1.3, 0.09, 0.56, put(at(w * 0.30, 0.86, d / 2 + 0.36)), snow, 0, -1);
    this.streaks[index].set(x, -s - d / 2, 0, stilts ? 1 : 0.55);
  }

  /** Winter's worth of snow draped over both slopes: thick at the eaves, thin at the ridge, rolled at the edge. */
  private snowRoof(w: number, d: number, h: number, rise: number, rng: Rng): THREE.BufferGeometry {
    const cols = 14;
    const rows = 6;
    const slope = rise / ((w - 1.12) / 2);
    const phase = rng.range(0, 6);
    const pos: number[] = [];
    const idx: number[] = [];
    const deep = rng.range(0.34, 0.50);
    for (let j = 0; j <= rows + 2; j++) {
      const edge = j === 0 || j === rows + 2;
      const v = edge ? (j === 0 ? 0 : 1) : (j - 1) / rows;
      for (let i = 0; i <= cols + 2; i++) {
        const lip = i === 0 || i === cols + 2;
        const u = lip ? (i === 0 ? -1 : 1) : ((i - 1) / cols) * 2 - 1;
        const x = (u * w) / 2;
        const roof = h + rise + 0.10 - Math.abs(x) * slope;
        const soft = Math.sqrt(Math.max(0, 1 - Math.abs(u) ** 10)) * Math.sqrt(Math.max(0, 1 - Math.abs(v * 2 - 1) ** 14));
        const load = deep * (0.72 + 0.36 * Math.abs(u) + 0.10 * Math.sin(v * 7 + phase + u * 2)) - 0.12 * Math.exp(-u * u * 40);
        const over = 1 + (lip ? 0 : 0.025);
        pos.push(x * over, roof + (edge || lip ? -0.02 : 0.10 + load * (0.35 + 0.65 * soft)), (v - 0.5) * d * (edge ? 1 : 1.012));
      }
    }
    const n = cols + 3;
    for (let j = 0; j < rows + 2; j++) for (let i = 0; i < n - 1; i++) {
      const a = j * n + i;
      idx.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }

  /** Hjell: the A-framed racks where cod hangs to dry, all along this coast. */
  private rack(b: MeshBuilder, rng: Rng, x: number, s: number, field: HeightField, yaw: number): void {
    const wood = new THREE.Color(0x4b3f38);
    const snow = new THREE.Color(0xdce9fa);
    const root = at(x, field.height(x, -s) - 0.1, -s, 0, yaw, 0);
    const put = (m: THREE.Matrix4): THREE.Matrix4 => m.premultiply(root);
    for (let k = 0; k < 5; k++) {
      const z = (k - 2) * 2.6;
      for (const sx of [-1, 1]) b.box(0.13, 5.6, 0.13, put(at(sx * 1.45, 2.4, z, 0, 0, sx * 0.55)), wood);
    }
    for (const [px, py] of [[0, 4.72], [-0.75, 3.55], [0.75, 3.55], [-1.5, 2.3], [1.5, 2.3]] as const) {
      b.box(0.10, 0.10, 11.6, put(at(px, py, 0)), wood);
      b.box(0.13, 0.06, 11.4, put(at(px, py + 0.08, 0)), snow, 0, -1);
      for (let k = 0; k < 15; k++) {
        if (rng.next() < 0.22) continue;
        b.box(0.05, rng.range(0.42, 0.62), 0.17, put(at(px + 0.02, py - 0.34, -5.2 + k * 0.74 + rng.range(-0.1, 0.1), rng.range(-0.12, 0.12))), new THREE.Color(0x8f8a88).multiplyScalar(rng.range(0.6, 1)));
      }
    }
  }

  /** Two rowing boats turned over for the winter. */
  private skiffs(b: MeshBuilder, x: number, s: number, field: HeightField): void {
    for (const [dx, yaw, tone] of [[0, 0.5, 0x2c5b6e], [2.6, 0.75, 0x8f8f94]] as const) {
      const hull = new THREE.SphereGeometry(1, 12, 6, 0, 6.2832, 0, Math.PI / 2);
      const root = at(x + dx, field.height(x + dx, -s) + 0.02, -s, 0, yaw, 0, 0.78, 0.62, 2.3);
      b.add(hull, root, new THREE.Color(tone), 0, 0);
      b.add(new THREE.SphereGeometry(1, 12, 4, 0, 6.2832, 0, 1.05), at(x + dx, field.height(x + dx, -s) + 0.10, -s, 0, yaw, 0, 0.80, 0.64, 2.2), new THREE.Color(0xdce9fa), 0, -1);
    }
  }

  private pier(b: MeshBuilder, x: number, s: number): void {
    const wood = new THREE.Color(0x574a40);
    const snow = new THREE.Color(0xc4d6ee);
    b.box(2.6, 0.16, 34, at(x, 1.05, -(s + 15)), wood, 0, 0.4);
    b.box(2.3, 0.10, 33.6, at(x, 1.17, -(s + 15)), snow, 0, -1);
    b.box(9, 0.16, 3, at(x, 1.05, -(s + 32)), wood, 0, 0.4);
    b.box(8.7, 0.1, 2.7, at(x, 1.17, -(s + 32)), snow, 0, -1);
    for (let i = 0; i < 9; i++) for (const sx of [-1.15, 1.15]) b.add(new THREE.CylinderGeometry(0.12, 0.14, 5, 5), at(x + sx, -1.1, -(s + 1 + i * 3.9)), new THREE.Color(0x2c2826), 0, 0);
    for (const k of [6, 22]) {
      b.add(new THREE.CylinderGeometry(0.05, 0.06, 2.6, 5), at(x + 1.15, 2.3, -(s + k)), wood, 0, 0);
      b.add(new THREE.SphereGeometry(0.16, 8, 6), at(x + 1.15, 3.65, -(s + k)), new THREE.Color(1, 1, 1), 5, 0);
      this.windows.push(new THREE.Vector4(x + 1.15, 3.65, -(s + k), 0.6));
    }
    this.streaks[11].set(x + 1.15, -(s + 22), 0, 0.8);
  }

  /** Small coastal fishing boat, white hull with a wheelhouse aft. */
  private boat(b: MeshBuilder, x: number, s: number, yaw: number): void {
    const root = at(x, 0.35, -s, 0, yaw, 0);
    const put = (m: THREE.Matrix4): THREE.Matrix4 => m.premultiply(root);
    const hull = new THREE.CylinderGeometry(1.75, 1.1, 1.7, 14, 1);
    const p = hull.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const z = p.getZ(i);
      const bow = z < 0 ? 1 + 0.35 * Math.min(1, (z / 1.7) ** 2) : 1;
      p.setX(i, p.getX(i) * (z < 0 ? 1 - 0.45 * (z / 1.75) ** 2 : 1));
      p.setZ(i, z * 2.6 * bow);
      if (z < 0) p.setY(i, p.getY(i) + (p.getY(i) > 0 ? 0.65 * (z / 1.75) ** 2 : 0));
    }
    hull.computeVertexNormals();
    b.add(hull, put(at(0, 0.2, 0)), new THREE.Color(0xd9dee6), 0, 0, (q, c) => { if (q.y < -0.2) c.setHex(0x1b4a68); });
    b.box(1.9, 1.75, 2.0, put(at(0, 1.95, 1.7)), new THREE.Color(0xe9e4da));
    b.box(2.2, 0.14, 2.4, put(at(0, 2.88, 1.7)), new THREE.Color(0xdce9fa));
    b.box(1.5, 0.55, 0.06, put(at(0, 2.3, 0.68)), new THREE.Color(1, 1, 1), 2.4, 0);
    b.add(new THREE.CylinderGeometry(0.05, 0.07, 4.4, 5), put(at(0, 3.0, -1.4)), new THREE.Color(0x6e5a44), 0, 0);
    b.add(new THREE.CylinderGeometry(0.035, 0.05, 3.6, 4), put(at(0, 2.9, 0, -1.05)), new THREE.Color(0x6e5a44), 0, 0);
    b.add(new THREE.SphereGeometry(0.12, 7, 5), put(at(0, 5.25, -1.4)), new THREE.Color(1, 1, 1), 5, 0);
    const top = new THREE.Vector3(0, 5.25, -1.4).applyMatrix4(root);
    this.windows.push(new THREE.Vector4(top.x, top.y, top.z, 0.6));
  }
}

const PUFFS = 24;

/** Wood smoke from every chimney: each puff is a function of time, so nothing is simulated or uploaded. */
export class Smoke {
  private readonly material: THREE.ShaderMaterial;

  constructor(globals: GlobalUniforms, pixels: { value: number }) {
    this.material = worldMaterial(globals, SMOKE_VERT, SMOKE_FRAG, { uPixels: pixels }, { transparent: true, depthWrite: false });
  }

  build(from: readonly THREE.Vector3[], disposer: Disposer): THREE.Points {
    const pos: number[] = [];
    const seed: number[] = [];
    from.forEach((p, i) => {
      for (let k = 0; k < PUFFS; k++) {
        pos.push(p.x, p.y, p.z);
        seed.push(k / PUFFS, (i * 0.618) % 1);
      }
    });
    const g = disposer.track(new THREE.BufferGeometry());
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('seed', new THREE.Float32BufferAttribute(seed, 2));
    const m = new THREE.Points(g, this.material);
    m.frustumCulled = false;
    m.renderOrder = 9;
    return m;
  }
}
