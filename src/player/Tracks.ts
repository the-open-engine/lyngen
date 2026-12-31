import * as THREE from 'three';
import { clamp, smoothstep } from '../core/rng.ts';
import { worldMaterial, type GlobalUniforms } from '../render/globals.ts';
import { CRATER_FRAG, CRATER_VERT, TRACK_FRAG, TRACK_VERT } from '../shaders/particles.glsl.ts';
import type { SkierState } from '../physics/SkierSim.ts';
import type { HeightField } from '../world/heightfield.ts';

const ROWS = 480;
/** Metres between rows. */
const STEP = 0.4;
/** The grooves deepen out of a landing and shallow into a take-off over this many metres. */
const TAPER = 1.7;

const softness = (st: SkierState): number => (st.snowType === 'ice' ? 0.35 : st.snowType === 'windpack' ? 0.78 : 1);

/**
 * The line you leave: twin troughs with thrown shoulders when carving, one broad scrape when braking, and a crater
 * wherever you come down. Rows are laid by the fixed simulation step, so an arc is as smooth at 10 fps as at 120.
 */
export class Tracks {
  readonly group = new THREE.Group();
  readonly mesh: THREE.Mesh;
  /** Half the distance between the skis, from the pose. */
  stance = 0.17;
  private readonly craters: Craters;
  private readonly pos: THREE.BufferAttribute;
  private readonly info: THREE.BufferAttribute;
  private readonly side: THREE.BufferAttribute;
  private head = 0;
  private lastX = 0;
  private lastZ = 0;
  /** Metres and rows since this line began. */
  private run = 0;
  private laid = 0;
  private broken = true;
  /** Set by reset(): the next draw must send whole buffers, whatever rows were written since. */
  private whole = true;

  constructor(globals: GlobalUniforms) {
    const g = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(ROWS * 2 * 3), 3);
    this.info = new THREE.BufferAttribute(new Float32Array(ROWS * 2 * 4), 4);
    this.side = new THREE.BufferAttribute(new Float32Array(ROWS * 2 * 3), 3);
    for (const [name, a] of [['position', this.pos], ['info', this.info], ['side', this.side]] as const) {
      a.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(name, a);
    }
    const idx: number[] = [];
    for (let r = 0; r < ROWS; r++) {
      const n = (r + 1) % ROWS;
      idx.push(r * 2, r * 2 + 1, n * 2, n * 2, r * 2 + 1, n * 2 + 1);
    }
    g.setIndex(idx);
    const mat = worldMaterial(globals, TRACK_VERT, TRACK_FRAG, {}, { transparent: true, depthWrite: false, side: THREE.DoubleSide });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10;
    this.craters = new Craters(globals);
    this.group.add(this.craters.mesh, this.mesh);
  }

  reset(): void {
    (this.info.array as Float32Array).fill(0);
    (this.pos.array as Float32Array).fill(0);
    this.head = 0;
    this.broken = true;
    this.whole = true;
    this.touch();
    this.craters.reset();
  }

  private touch(): void {
    this.pos.needsUpdate = this.info.needsUpdate = this.side.needsUpdate = true;
  }

  private row(index: number, st: SkierState, field: HeightField, alpha: number): void {
    const p = this.pos.array as Float32Array;
    const q = this.info.array as Float32Array;
    const o = this.side.array as Float32Array;
    const rx = Math.cos(st.velYaw);
    const rz = Math.sin(st.velYaw);
    const stance = Math.max(0.10, this.stance);
    const half = stance + 0.36 + st.brake * 0.42;
    const strength = alpha * softness(st);
    for (let e = 0; e < 2; e++) {
      const s = e === 0 ? -half : half;
      const x = st.x + rx * s;
      const z = st.z + rz * s;
      const v = index * 2 + e;
      p[v * 3] = x;
      p[v * 3 + 1] = field.height(x, z) + 0.02;
      p[v * 3 + 2] = z;
      q[v * 4] = s;
      q[v * 4 + 1] = strength;
      q[v * 4 + 2] = stance;
      q[v * 4 + 3] = st.brake;
      o[v * 3] = rx;
      o[v * 3 + 1] = rz;
      o[v * 3 + 2] = clamp(st.edge, -1, 1);
    }
    this.pos.addUpdateRange(index * 6, 6);
    this.info.addUpdateRange(index * 8, 8);
    this.side.addUpdateRange(index * 6, 6);
  }

  private scale(index: number, k: number): void {
    const q = this.info.array as Float32Array;
    q[index * 8 + 1] *= k;
    q[index * 8 + 5] *= k;
    this.info.addUpdateRange(index * 8, 8);
  }

  /**
   * Call right before drawing. Rows may have been written over many steps since the last draw; three.js clears the
   * ranges itself once it has uploaded them.
   */
  upload(): void {
    if (!this.whole) return;
    this.pos.clearUpdateRanges();
    this.info.clearUpdateRanges();
    this.side.clearUpdateRanges();
    this.whole = false;
  }

  /** Skis down after a flight: `impact` is the speed into the snow, m/s. */
  land(st: SkierState, field: HeightField, impact: number): void {
    this.lift(st, field);
    this.craters.stamp(st, field, impact);
  }

  /** Once per simulation step. */
  step(st: SkierState, field: HeightField): void {
    if (!st.grounded || st.tumble > 0.05) {
      this.lift(st, field);
      return;
    }
    if (this.broken) {
      if (st.speed < 0.3) return;
      this.row(this.head, st, field, 0);
      this.head = (this.head + 1) % ROWS;
      this.broken = false;
      this.run = 0;
      this.laid = 0;
    } else {
      const d = Math.hypot(st.x - this.lastX, st.z - this.lastZ);
      if (d < STEP) return;
      this.run += d;
      this.laid++;
      this.row(this.head, st, field, smoothstep(0, TAPER, this.run));
      this.head = (this.head + 1) % ROWS;
      // The slot after the newest row is blank and so is the oldest row behind it, which hides the seam of the ring.
      this.row(this.head, st, field, 0);
      this.scale((this.head + 1) % ROWS, 0);
    }
    this.lastX = st.x;
    this.lastZ = st.z;
    this.touch();
  }

  /** Ends the line here, easing the last metres of groove back up to the surface. */
  private lift(st: SkierState, field: HeightField): void {
    if (this.broken) return;
    this.broken = true;
    const n = Math.min(this.laid, Math.ceil(TAPER / STEP));
    for (let k = 1; k <= n; k++) this.scale((this.head - k + ROWS) % ROWS, smoothstep(0, n + 1, k));
    this.row(this.head, st, field, 0);
    this.head = (this.head + 1) % ROWS;
    this.scale(this.head, 0);
    this.touch();
  }
}

const HOLES = 12;
const ACROSS = 8;
const ALONG = 10;

/** Where the skis came down: a pressed hollow with a rim thrown ahead and to the sides, deeper for a harder landing. */
class Craters {
  readonly mesh: THREE.Mesh;
  private readonly pos: THREE.BufferAttribute;
  private readonly spot: THREE.BufferAttribute;
  private readonly look: THREE.BufferAttribute;
  private next = 0;

  constructor(globals: GlobalUniforms) {
    const per = (ACROSS + 1) * (ALONG + 1);
    const g = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(HOLES * per * 3), 3);
    this.spot = new THREE.BufferAttribute(new Float32Array(HOLES * per * 4), 4);
    this.look = new THREE.BufferAttribute(new Float32Array(HOLES * per * 4), 4);
    g.setAttribute('position', this.pos);
    g.setAttribute('spot', this.spot);
    g.setAttribute('look', this.look);
    const idx: number[] = [];
    for (let h = 0; h < HOLES; h++) {
      for (let j = 0; j < ALONG; j++) {
        for (let i = 0; i < ACROSS; i++) {
          const a = h * per + j * (ACROSS + 1) + i;
          const c = a + ACROSS + 1;
          idx.push(a, a + 1, c, c, a + 1, c + 1);
        }
      }
    }
    g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, worldMaterial(globals, CRATER_VERT, CRATER_FRAG, {}, { transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 9.5;
    this.mesh.visible = false;
  }

  reset(): void {
    (this.pos.array as Float32Array).fill(0);
    (this.look.array as Float32Array).fill(0);
    this.next = 0;
    this.mesh.visible = false;
    this.pos.needsUpdate = this.look.needsUpdate = true;
  }

  stamp(st: SkierState, field: HeightField, impact: number): void {
    const k = smoothstep(1.2, 10, impact);
    if (k < 0.02) return;
    const fast = Math.min(1, st.speed / 26);
    // Half width and half length of the hollow: speed draws it out into a long scoop.
    const a = 0.44 + 0.34 * k;
    const b = 0.85 + 0.75 * k + 1.0 * fast;
    const depth = (0.09 + 0.24 * k) * softness(st);
    const fx = Math.sin(st.velYaw);
    const fz = -Math.cos(st.velYaw);
    const cx = st.x + fx * b * 0.35;
    const cz = st.z + fz * b * 0.35;
    const p = this.pos.array as Float32Array;
    const q = this.spot.array as Float32Array;
    const o = this.look.array as Float32Array;
    let v = this.next * (ACROSS + 1) * (ALONG + 1);
    for (let j = 0; j <= ALONG; j++) {
      for (let i = 0; i <= ACROSS; i++, v++) {
        const across = ((i / ACROSS) * 2 - 1) * a * 2.3;
        const ahead = ((j / ALONG) * 2 - 1) * b * 1.75;
        const x = cx - fz * across + fx * ahead;
        const z = cz + fx * across + fz * ahead;
        p[v * 3] = x;
        p[v * 3 + 1] = field.height(x, z) + 0.012;
        p[v * 3 + 2] = z;
        q[v * 4] = across;
        q[v * 4 + 1] = ahead;
        q[v * 4 + 2] = -fz;
        q[v * 4 + 3] = fx;
        o[v * 4] = a;
        o[v * 4 + 1] = b;
        o[v * 4 + 2] = depth;
        o[v * 4 + 3] = this.stance(k);
      }
    }
    this.next = (this.next + 1) % HOLES;
    this.mesh.visible = true;
    this.pos.needsUpdate = this.spot.needsUpdate = this.look.needsUpdate = true;
  }

  /** A soft touch leaves two ski prints side by side; a hard one crushes them into a single bowl. */
  private stance(k: number): number {
    return 0.20 * (1 - 0.75 * k);
  }
}
