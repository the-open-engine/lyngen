import { clamp, damp, lerp, smoothstep, wrapPi } from '../core/math.ts';
import type { SimSnapshot } from '../player/PlayerSim.ts';
import { COURSE_LENGTH } from '../world/CourseSpec.ts';
import { RACKS, shingle } from '../world/Harbour.ts';
import { PIER_DECK, PIER_LAMPS } from '../world/LightBake.ts';
import type { GroundSample } from '../world/Heightfield.ts';
import type { WorldData } from '../world/World.ts';
import type { CameraState } from './ChaseCamera.ts';

/** The results are set on the left, so the skier stands right of centre. */
const AIM = -2.6;
const YAWS = [0.4, -0.4, 0.15, -0.15, 0.7, -0.7, 1, -1, 1.3, -1.3, 1.6, -1.6];
const RANGES = [[8.6, 2.9], [7, 2.7], [8.2, 4.4], [5.6, 2.4], [6.4, 5]] as const;
/** What must be visible on the skier: both ends of the skis' stance, hips and helmet, metres up. */
const MARKS = [0.12, 0.85, 1.65];
const NEAR = 26;
/** Metres from the pier's centreline: clear of the timber edge on the deck, the edge itself, and clear of it on the beach. */
const DECK_IN = 2.5;
const EDGE = 4.2;
const DECK_OUT = 5.8;

/** An upright solid: a disc when `hz` is 0, otherwise a yawed box. */
interface Solid { x: number; z: number; hx: number; hz: number; cos: number; sin: number; top: number }

/**
 * The view that settles on the skier after the line. It tests real sight lines against terrain, cabins, fences, racks, rocks,
 * shingle and the pier, keeps the whole figure clear, and glides between choices instead of cutting.
 */
export class FinishCamera {
  private readonly from: CameraState;
  private solids: Solid[] = [];
  private world: WorldData | null = null;
  private yaw = 0;
  private range = 8;
  private up = 3;
  private goal = { yaw: 0, range: 8, up: 3 };
  private atX = Infinity;
  private atZ = Infinity;
  private shift = 0;
  private side = 0;
  private readonly ground: GroundSample = { h: 0, nx: 0, ny: 1, nz: 0, surface: 0 };

  constructor(from: CameraState) {
    this.from = { ...from };
  }

  /** Called on the frame the line is crossed, with the chase view it leaves from. */
  begin(snap: SimSnapshot, world: WorldData, from: CameraState): void {
    Object.assign(this.from, from);
    this.world = world;
    this.solids = collect(world);
    this.atX = this.atZ = Infinity;
    this.shift = this.side = 0;
    this.goal = { yaw: 0.4, range: 8.6, up: 2.9 };
    this.choose(snap);
    this.yaw = this.goal.yaw;
    this.range = this.goal.range;
    this.up = this.goal.up;
  }

  /**
   * The pier's timber edge has no collider, so a skier can coast to rest inside it. Presentation only: the drawn figure is
   * eased onto the deck or down onto the beach, whichever is nearer. The simulation is untouched.
   */
  berth(snap: SimSnapshot, dt: number): void {
    const w = this.world!;
    const off = snap.x - w.centreX(COURSE_LENGTH);
    const a = Math.abs(off);
    let to = 0;
    if (a > DECK_IN && a < DECK_OUT) {
      if (this.side === 0) this.side = a < EDGE ? DECK_IN : DECK_OUT;
      to = Math.sign(off) * (this.side - a) * smoothstep(COURSE_LENGTH, COURSE_LENGTH + 6, -snap.z);
    } else this.side = 0;
    this.shift = lerp(this.shift, to, damp(dt, 0.2));
    if (Math.abs(this.shift) < 0.005) return;
    const above = snap.y - w.hf.heightAt(snap.x, snap.z);
    snap.x += this.shift;
    const g = w.hf.sample(snap.x, snap.z, this.ground);
    snap.y = g.h + above;
    snap.nx = g.nx;
    snap.ny = g.ny;
    snap.nz = g.nz;
  }

  update(snap: SimSnapshot, time: number, dt: number, out: CameraState): CameraState {
    if (Math.hypot(snap.x - this.atX, snap.z - this.atZ) > 0.35) this.choose(snap);
    const k = damp(dt, 0.55);
    this.yaw += wrapPi(this.goal.yaw - this.yaw) * k;
    this.range = lerp(this.range, this.goal.range, k);
    this.up = lerp(this.up, this.goal.up, k);
    const hf = this.world!.hf;
    const t = smoothstep(0, 2.6, time);
    const yaw = this.yaw + Math.sin(time * 0.16) * 0.045;
    const x = snap.x + Math.sin(yaw) * this.range;
    const z = snap.z + Math.cos(yaw) * this.range;
    const y = Math.max(snap.y + this.up, hf.heightAt(x, z) + 1.4);
    const f = this.from;
    // The aim turns with the view, so the skier keeps the same place in frame whichever side was clear.
    const ax = Math.cos(yaw) * AIM - Math.sin(yaw) * 3;
    const az = -Math.sin(yaw) * AIM - Math.cos(yaw) * 3;
    out.x = lerp(f.x, x, t);
    out.y = Math.max(lerp(f.y, y, t), hf.heightAt(lerp(f.x, x, t), lerp(f.z, z, t)) + 0.9);
    out.z = lerp(f.z, z, t);
    out.tx = lerp(f.tx, snap.x + ax, t);
    out.ty = lerp(f.ty, snap.y + 1.25, t);
    out.tz = lerp(f.tz, snap.z + az, t);
    out.fov = lerp(f.fov, 50, t);
    out.roll = f.roll * (1 - t);
    return out;
  }

  private choose(snap: SimSnapshot): void {
    this.atX = snap.x;
    this.atZ = snap.z;
    const near = this.solids.filter(o => Math.hypot(o.x - snap.x, o.z - snap.z) < NEAR + Math.max(o.hx, o.hz));
    let least = Infinity;
    const now = this.goal;
    const best = { ...now };
    for (const [range, up] of RANGES) {
      for (const yaw of YAWS) {
        // Prefer the classic three-quarter view over the fjord, and staying put over moving.
        let cost = Math.abs(Math.abs(yaw) - 0.3) * 1.6 + Math.abs(range - 8.6) * 0.35 + Math.abs(up - 2.9) * 0.4;
        cost += Math.min(1.5, Math.abs(yaw - now.yaw) * 0.8 + Math.abs(range - now.range) * 0.15);
        cost += this.blocked(snap, near, yaw, range, up);
        if (cost < least) {
          least = cost;
          Object.assign(best, { yaw, range, up });
        }
      }
    }
    this.goal = best;
  }

  /** Cost of everything in the way: hidden parts of the skier first, then bulk crowding the lens. */
  private blocked(snap: SimSnapshot, near: readonly Solid[], yaw: number, range: number, up: number): number {
    const hf = this.world!.hf;
    const cx = snap.x + Math.sin(yaw) * range;
    const cz = snap.z + Math.cos(yaw) * range;
    const cy = Math.max(snap.y + up, hf.heightAt(cx, cz) + 1.4);
    let cost = 0;
    for (const o of near) {
      const d = gap(o, cx, cz);
      if (d < 1.1 && cy < o.top + 0.8) cost += 40;
      else if (o.top > snap.y + 1) {
        // Tall and close in frame crowds the shot even when it hides nothing.
        const dx = o.x - cx;
        const dz = o.z - cz;
        const ahead = (-dx * Math.sin(yaw) - dz * Math.cos(yaw)) / (Math.hypot(dx, dz) || 1);
        if (ahead > 0.6) cost += clamp(1 - d / 11, 0, 1) * (1 + Math.min(4, Math.max(o.hx, o.hz)) * 1.5);
      }
    }
    for (const mark of MARKS) {
      const ty = snap.y + mark;
      let hidden = false;
      for (let i = 1; i <= 26 && !hidden; i++) {
        const t = i / 27;
        const x = lerp(cx, snap.x, t);
        const z = lerp(cz, snap.z, t);
        const y = lerp(cy, ty, t);
        hidden = hf.heightAt(x, z) > y;
        for (let j = 0; j < near.length && !hidden; j++) hidden = y < near[j].top + 0.1 && gap(near[j], x, z) < 0.45;
      }
      if (hidden) cost += 30;
    }
    return cost;
  }
}

/** Horizontal distance from a solid's face, negative inside. */
function gap(o: Solid, x: number, z: number): number {
  const dx = x - o.x;
  const dz = z - o.z;
  if (o.hz === 0) return Math.hypot(dx, dz) - o.hx;
  const u = Math.abs(dx * o.cos - dz * o.sin) - o.hx;
  const v = Math.abs(dx * o.sin + dz * o.cos) - o.hz;
  return u > 0 && v > 0 ? Math.hypot(u, v) : Math.max(u, v);
}

function collect(w: WorldData): Solid[] {
  const far = -(COURSE_LENGTH - 60);
  const out: Solid[] = [];
  const disc = (x: number, z: number, r: number, top: number): void => {
    out.push({ x, z, hx: r, hz: 0, cos: 1, sin: 0, top });
  };
  for (const c of w.colliders) {
    if (c.z > far) continue;
    // Eaves, decks and boughs reach past the collision shape.
    if (c.hz > 0) out.push({ x: c.x, z: c.z, hx: c.hx + (c.hx > 2.6 ? 0.8 : 0), hz: c.hz + (c.hz > 1 ? 1.6 : 0), cos: c.cos, sin: c.sin, top: c.top + 0.4 });
    else disc(c.x, c.z, Math.max(c.r, c.soft) + 0.15, c.top + 0.2);
  }
  for (const r of w.rocks) if (r.z < far) disc(r.x, r.z, r.r * 1.3, r.y + r.height + 0.2);
  for (const s of shingle(w)) disc(s.x, s.z, s.size * 1.1, s.y + s.sy);
  const px = w.centreX(COURSE_LENGTH);
  for (const [dx, s] of RACKS) for (const o of [-3, 0, 3]) disc(px + dx + o, -s, 1.9, w.hf.heightAt(px + dx, -s) + 3.2);
  for (const e of [-1, 1]) {
    out.push({ x: px + e * 4.25, z: -(COURSE_LENGTH + 27), hx: 0.35, hz: 26, cos: 1, sin: 0, top: PIER_DECK + 0.05 });
    for (let i = 0; i < 12; i++) disc(px + e * 4.55, -(COURSE_LENGTH + 2.4 + i * 4.6), 0.26, PIER_DECK + (i % 3 === 0 ? 1.2 : 0.5));
  }
  for (const o of PIER_LAMPS) disc(px + 4.5, -(COURSE_LENGTH + o), 0.12, PIER_DECK + 3.7);
  return out;
}
