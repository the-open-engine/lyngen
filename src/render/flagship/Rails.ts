import type { BufferAttribute, BufferGeometry } from 'three';
import type { Rand } from '../../core/Rng.ts';
import type { Fence } from '../../world/Placement.ts';
import type { WorldData } from '../../world/World.ts';
import { MAT, Mesher, type V3 } from './meshing.ts';

const GREY: V3 = [0.165, 0.150, 0.142];
const SPLIT: V3 = [0.42, 0.29, 0.17];
const SNOW: V3 = [1, 1, 1];

type Span = [from: number, to: number];
/** Vertex spans of one panel: whole, smashed, and the smashed parts that hang off each end post. */
interface Panel { whole: Span; smashed: Span; ends: [Span, Span]; x: number; half: number }
/** A post this close to where the skier went through goes down with the rails, metres. */
const POST_CLEAR = 1.1;

/**
 * The shore fence. Every panel is modelled twice, whole and smashed, in one mesh; the hidden one is folded to a point.
 * Breaking a panel costs one small upload and no draw call.
 */
export class Rails {
  readonly mesher = new Mesher();
  readonly geometry: BufferGeometry;
  private readonly panels: Panel[] = [];
  private readonly rest: Float32Array;
  private readonly at: BufferAttribute;
  private readonly down = new Set<number>();

  constructor(w: WorldData, r: Rand) {
    const m = this.mesher;
    m.setTransform(0, 0, 0);
    for (const f of w.fences) {
      const a = m.count;
      whole(m, w, f, r);
      const b = m.count;
      const ends = smashed(m, w, f, r);
      this.panels.push({ whole: [a, b], smashed: [b, m.count], ends, x: f.x, half: f.half });
    }
    this.geometry = m.build();
    this.at = this.geometry.getAttribute('position') as BufferAttribute;
    this.rest = (this.at.array as Float32Array).slice();
    this.panels.forEach(p => this.show(p.smashed, false));
  }

  smash(i: number, x: number): void {
    const p = this.panels[i];
    if (!p || this.down.has(i)) return;
    this.down.add(i);
    this.show(p.whole, false);
    this.show(p.smashed, true);
    p.ends.forEach((end, k) => {
      if (Math.abs(x - p.x - (k ? p.half : -p.half)) < POST_CLEAR) this.show(end, false);
    });
  }

  /** A new run finds the fence standing. */
  mend(): void {
    for (const i of this.down) {
      this.show(this.panels[i].whole, true);
      this.show(this.panels[i].smashed, false);
    }
    this.down.clear();
  }

  private show([from, to]: Readonly<Span>, on: boolean): void {
    const out = this.at.array as Float32Array;
    if (on) out.set(this.rest.subarray(from * 3, to * 3), from * 3);
    else for (let i = from; i < to; i++) out.set(this.rest.subarray(from * 3, from * 3 + 3), i * 3);
    this.at.needsUpdate = true;
  }
}

function post(m: Mesher, x: number, y: number, z: number, h: number, dx: number, dz: number): void {
  m.paint(GREY, MAT.timber, [0.4, 0.9]).tube([x, y - 0.4, z], [x + dx, y + h, z + dz], 0.075, 0.06, 6);
}

function whole(m: Mesher, w: WorldData, f: Fence, r: Rand): void {
  for (const h of [0.42, 0.84]) {
    const a = w.hf.heightAt(f.x - f.half, f.z);
    const b = w.hf.heightAt(f.x + f.half, f.z);
    m.paint(GREY, MAT.timber, [0.6, 0.9]).tube([f.x - f.half - 0.1, a + h + (r() - 0.5) * 0.06, f.z], [f.x + f.half + 0.1, b + h + (r() - 0.5) * 0.06, f.z], 0.055, 0.045, 5);
    m.paint(SNOW, MAT.snow, [0.9, 1]).tube([f.x - f.half, a + h + 0.055, f.z], [f.x + f.half, b + h + 0.055, f.z], 0.045, 0.04, 4);
  }
  for (const e of [-1, 0, 1]) {
    const x = f.x + e * f.half;
    const y = w.hf.heightAt(x, f.z);
    post(m, x, y, f.z, 1.08, (r() - 0.5) * 0.08, 0);
    m.paint(SNOW, MAT.snow, [0.9, 1]).tube([x, y + 1.05, f.z], [x, y + 1.17, f.z], 0.085, 0.03, 6);
  }
}

/** End posts leaning, the middle one snapped, rails hanging into the snow and pieces thrown down the hill. */
function smashed(m: Mesher, w: WorldData, f: Fence, r: Rand): [Span, Span] {
  const ends: Span[] = [];
  const ground = (x: number, z: number): number => w.hf.heightAt(x, z);
  const pale = (x: number, y: number, z: number, dx: number, dy: number, dz: number): void => {
    // Fresh wood shows at every break.
    m.paint(SPLIT, MAT.timber, [0.9, 1]).tube([x, y, z], [x + dx, y + dy, z + dz], 0.05, 0.006, 4);
  };
  for (const e of [-1, 1]) {
    const from = m.count;
    const x = f.x + e * f.half;
    const y = ground(x, f.z);
    post(m, x, y, f.z, 1.02, -e * 0.1, -0.12 - r() * 0.12);
    for (const h of [0.42, 0.84]) {
      const reach = f.half * (0.34 + r() * 0.2);
      const tx = x - e * reach;
      const tz = f.z - 0.35 - r() * 0.5;
      const ty = ground(tx, tz) + 0.05 + h * 0.3 * r();
      m.paint(GREY, MAT.timber, [0.6, 0.9]).tube([x, y + h, f.z - 0.05], [tx, ty, tz], 0.055, 0.05, 5);
      pale(tx, ty, tz, -e * 0.2, 0.02, -0.06);
    }
    ends.push([from, m.count]);
  }
  const y = ground(f.x, f.z);
  post(m, f.x, y, f.z, 0.24, 0.05, -0.16);
  pale(f.x + 0.05, y + 0.23, f.z - 0.16, 0.03, 0.14, -0.06);
  for (let i = 0; i < 5; i++) {
    const x = f.x + (r() - 0.5) * f.half * 1.5;
    const z = f.z - 1 - r() * 3.4;
    const a = r() * Math.PI;
    const l = 0.35 + r() * 0.55;
    const dx = Math.cos(a) * l;
    const dz = Math.sin(a) * l;
    m.paint(GREY, MAT.timber, [0.6, 0.9]).tube([x - dx, ground(x - dx, z - dz) + 0.03, z - dz], [x + dx, ground(x + dx, z + dz) + 0.05 + r() * 0.12, z + dz], 0.05, 0.045, 5);
    pale(x + dx, ground(x + dx, z + dz) + 0.08, z + dz, dx * 0.25, 0.03, dz * 0.25);
  }
  return [ends[0], ends[1]];
}
