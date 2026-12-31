import {
  DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, type BufferGeometry, type Frustum, type Scene, type ShaderMaterial, Sphere, Vector3,
} from 'three';
import type { Disposer } from '../../core/Disposer.ts';

export interface Prop { x: number; y: number; z: number; sx: number; sy: number; yaw: number; seed: number; kind: number; hide: number; far: number }

interface Batch { mesh: Mesh; pos: InstancedBufferAttribute; misc: InstancedBufferAttribute; count: number; geometry: InstancedBufferGeometry }

/** One draw call per level of detail, refilled on the CPU with whatever is visible. */
class Lod {
  readonly batch: Batch;
  /** Indices of solid wood at the front of the buffer; everything after them is twig cards. */
  readonly wood: number;

  constructor(source: BufferGeometry, material: ShaderMaterial, capacity: number, d: Disposer) {
    this.wood = (source.userData.wood as number | undefined) ?? Infinity;
    const g = d.add(new InstancedBufferGeometry());
    for (const [k, a] of Object.entries(source.attributes)) g.setAttribute(k, a);
    g.setIndex(source.index);
    const pos = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    const misc = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    pos.setUsage(DynamicDrawUsage);
    misc.setUsage(DynamicDrawUsage);
    g.setAttribute('iPos', pos);
    g.setAttribute('iMisc', misc);
    g.instanceCount = 0;
    const mesh = new Mesh(g, material);
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    this.batch = { mesh, pos, misc, count: 0, geometry: g };
  }

  begin(): void {
    this.batch.count = 0;
  }

  push(p: Prop, fade: number): void {
    const b = this.batch;
    const o = b.count * 4;
    if (o >= b.pos.array.length) return;
    const a = b.pos.array as Float32Array;
    const m = b.misc.array as Float32Array;
    a[o] = p.x; a[o + 1] = p.y; a[o + 2] = p.z; a[o + 3] = p.sy;
    m[o] = p.yaw; m[o + 1] = p.seed; m[o + 2] = fade; m[o + 3] = p.sx;
    b.count++;
  }

  end(): void {
    const b = this.batch;
    b.geometry.instanceCount = b.count;
    b.mesh.visible = b.count > 0;
    if (!b.count) return;
    for (const a of [b.pos, b.misc]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, b.count * 4);
      a.needsUpdate = true;
    }
  }
}

export interface LodSpec { geometry: BufferGeometry; until: number; softUntil: number }

/**
 * How a kind is drawn without multisampling. `main` draws solid shapes with depth. `twigs`, when given, draws the
 * see-through cards afterwards, sorted and without depth, so they can never erase the wood or the trees behind them.
 * `ghost` draws the few props that dissolve in front of the skier.
 */
export interface SoftKit { main: ShaderMaterial; twigs?: ShaderMaterial; ghost: ShaderMaterial }

/**
 * A kind of prop with cross-faded detail levels and matching low-cost shadow casters.
 * `fade` is signed: positive levels dissolve out, negative ones in.
 */
export class PropField {
  readonly lods: Lod[];
  private readonly casters: Lod[];
  private readonly specs: LodSpec[];
  private readonly props: Prop[];
  private readonly sphere = new Sphere(new Vector3(), 1);
  private readonly reach: number;
  private readonly material: ShaderMaterial;
  private readonly soft?: SoftKit;
  private readonly twigs: Lod[] = [];
  private readonly ghost?: Lod;

  constructor(props: Prop[], specs: LodSpec[], material: ShaderMaterial, depth: ShaderMaterial, casterGeometry: BufferGeometry[], scene: { add(m: Mesh): unknown; remove(m: Mesh): unknown }, casters: Scene, d: Disposer, reach: number, soft?: SoftKit) {
    this.props = props;
    this.material = material;
    this.specs = specs;
    this.reach = reach;
    this.lods = specs.map((s, i) => {
      const l = new Lod(s.geometry, material, i === specs.length - 1 ? props.length : Math.min(props.length, 420), d);
      l.batch.mesh.renderOrder = i * 0.1;
      scene.add(l.batch.mesh);
      d.defer(() => scene.remove(l.batch.mesh));
      return l;
    });
    this.soft = soft;
    if (soft) {
      const extra = (g: BufferGeometry, m: ShaderMaterial, capacity: number, order: number): Lod => {
        const l = new Lod(g, m, capacity, d);
        l.batch.mesh.renderOrder = order;
        scene.add(l.batch.mesh);
        d.defer(() => scene.remove(l.batch.mesh));
        return l;
      };
      const twig = soft.twigs;
      // After the ski tracks, which lie on the snow and would otherwise show through.
      if (twig) specs.forEach((s, i) => {
        const l = extra(s.geometry, twig, props.length, 14 + (specs.length - i) * 0.1);
        l.batch.geometry.setDrawRange(l.wood, Infinity);
        this.twigs.push(l);
      });
      this.ghost = extra(specs[1].geometry, soft.ghost, 48, 15);
    }
    this.casters = casterGeometry.map(g => {
      const l = new Lod(g, depth, props.length, d);
      casters.add(l.batch.mesh);
      d.defer(() => casters.remove(l.batch.mesh));
      return l;
    });
  }

  /** Every visible prop. `full` cross-fades levels through sample coverage; otherwise shapes stay solid and switch outright. */
  update(eye: Vector3, frustum: Frustum, full: boolean): void {
    const last = this.specs.length - 1;
    const kit = full ? undefined : this.soft;
    this.lods.forEach((l, i) => {
      l.begin();
      l.batch.mesh.renderOrder = kit ? (last - i) * 0.1 : i * 0.1;
      l.batch.mesh.material = kit ? kit.main : this.material;
      l.batch.geometry.setDrawRange(0, kit?.twigs ? l.wood : Infinity);
    });
    for (const l of this.twigs) l.begin();
    this.ghost?.begin();
    if (kit) {
      for (const p of this.props) p.far = (p.x - eye.x) ** 2 + (p.z - eye.z) ** 2;
      this.props.sort((a, b) => b.far - a.far);
    }
    for (const p of this.props) {
      const h = p.sy * this.reach;
      this.sphere.center.set(p.x, p.y + h * 0.5, p.z);
      this.sphere.radius = h * 0.75 + p.sx * 0.3;
      if (!frustum.intersectsSphere(this.sphere)) continue;
      const dist = this.sphere.center.distanceTo(eye);
      // Anything smaller than about two pixels is not worth a vertex.
      if (p.sy < dist * (full ? 0.0028 : 0.007)) continue;
      const show = 1 - p.hide;
      if (show <= 0.01) continue;
      if (kit && p.hide > 0) {
        this.ghost?.push(p, show);
        continue;
      }
      // Without multisampling, a prop a few pixels tall pales toward the snow by the share of a pixel it covers.
      const small = kit ? Math.min(1, 0.5 + (p.sy / dist - 0.007) / 0.024) : 1;
      for (let i = 0; i <= last; i++) {
        const s = this.specs[i];
        const end = full ? s.until : s.softUntil;
        if (i < last && dist > end) continue;
        const out = i === last ? 1 : Math.min(1, (end - dist) / (end * 0.14));
        if (full) {
          this.lods[i].push(p, out * show);
          if (out < 1 && i < last) this.lods[i + 1].push(p, -(1 - out) * show);
        } else {
          this.lods[i].push(p, small);
          if (kit?.twigs) {
            this.twigs[i].push(p, out * small);
            if (out < 1 && i < last) this.twigs[i + 1].push(p, -(1 - out) * small);
          }
        }
        break;
      }
    }
    for (const l of this.lods) l.end();
    for (const l of this.twigs) l.end();
    this.ghost?.end();
  }

  /** Fills the caster batch for one cascade. */
  cast(center: Vector3, radius: number, level: number): void {
    this.casters.forEach((l, i) => {
      l.begin();
      if (i === Math.min(level, this.casters.length - 1)) {
        for (const p of this.props) {
          // Only the widest cascade is too coarse for shrubs.
          if (level > 1 && p.sy < radius * 0.008) continue;
          const h = p.sy * this.reach;
          const r = radius * 1.45 + h * 2.6;
          const dx = p.x - center.x;
          const dz = p.z - center.z;
          if (dx * dx + dz * dz < r * r) l.push(p, 1);
        }
      }
      l.end();
    });
  }
}

export const INSTANCE_VERT = /* glsl */ `
attribute vec4 iPos;
attribute vec4 iMisc;
vec3 place(vec3 p) {
  float c = cos(iMisc.x);
  float s = sin(iMisc.x);
  p *= vec3(iMisc.w, iPos.w, iMisc.w);
  return vec3(p.x * c + p.z * s, p.y, p.z * c - p.x * s) + iPos.xyz;
}
vec3 turn(vec3 n) {
  float c = cos(iMisc.x);
  float s = sin(iMisc.x);
  n /= vec3(iMisc.w, iPos.w, iMisc.w);
  return normalize(vec3(n.x * c + n.z * s, n.y, n.z * c - n.x * s));
}
/** Trunk stays planted; crowns lean and boughs flutter with travelling gusts. */
vec3 sway(vec3 w, float h, float flutter, float time) {
  float g = sin(time * 0.62 + iPos.x * 0.035 + iPos.z * 0.021) * 0.5 + 0.5;
  float k = h * h * iPos.w;
  w.x += (0.010 + 0.022 * g) * k * sin(time * 1.35 + iMisc.y * 40.0);
  w.z += 0.010 * k * sin(time * 1.1 + iMisc.y * 63.0);
  w.y += flutter * 0.05 * g * sin(time * 5.2 + w.x * 3.1 + w.z * 2.7);
  return w;
}
`;

export const FADE_FRAG = /* glsl */ `
/** Cross-fade weight. The new level is solid before the old one leaves, so nothing turns see-through. */
float cover(float fade) { return clamp(abs(fade) * 2.0, 0.0, 1.0); }
/** With MSAA, alpha becomes sample coverage; a little dither hides its five steps. Without, it is a dithered discard. */
float resolveAlpha(float a) {
  float d = ign(gl_FragCoord.xy);
  if (uFull < 0.5) {
    if (a < 0.98 && a <= d) discard;
    return 1.0;
  }
  a = a > 0.98 ? 1.0 : a + (d - 0.5) * 0.24;
  if (a < 0.125) discard;
  return a;
}
`;
