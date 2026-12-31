import type { SimEvent } from '../core/Events.ts';
import { clamp, damp, DEG, lerp, lerpAngle, smoothstep } from '../core/math.ts';
import type { SimSnapshot } from '../player/PlayerSim.ts';
import type { WorldData } from '../world/World.ts';

export interface CameraState {
  x: number; y: number; z: number;
  tx: number; ty: number; tz: number;
  fov: number;
  roll: number;
}

export const makeCamera = (): CameraState => ({ x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: -1, fov: 54, roll: 0 });

const FAST = 36;

/** A damped spring driven by impulses; `x` rests at zero. */
class Spring {
  x = 0;
  v = 0;
  private readonly k: number;
  private readonly c: number;

  constructor(stiffness: number, damping: number) {
    this.k = stiffness;
    this.c = damping;
  }

  step(dt: number, target = 0): number {
    // Substeps keep the spring stable when a slow host hands over a long frame.
    const n = Math.max(1, Math.ceil(dt / 0.012));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      this.v += ((target - this.x) * this.k - this.v * this.c) * h;
      this.x += this.v * h;
    }
    return this.x;
  }

  reset(): void {
    this.x = this.v = 0;
  }
}

/**
 * Follows velocity, not heading, so spins and skids read clearly. Crouches with a preload, rises to look over a drop, banks
 * through turns, compresses on impact, and always keeps the skier in clear sight.
 */
export class ChaseCamera {
  readonly state = makeCamera();
  private yaw = 0;
  private pitch = -0.3;
  private dist = 4.7;
  private lift = 2.05;
  private air = 0;
  private fov = 54;
  private kick = 0;
  private kickTarget = 0;
  private crest = 0;
  private load = 0;
  private lead = 0;
  private clear = 0;
  private trauma = 0;
  private lagY = 0;
  private lastY = 0;
  private time = 0;
  /** Vertical bounce, zoom punch, bank and sideways shove. */
  private readonly dip = new Spring(170, 17);
  private readonly punch = new Spring(150, 19);
  private readonly bank = new Spring(95, 14);
  private readonly shove = new Spring(70, 13);
  private readonly calm: boolean;

  constructor(reducedMotion: boolean) {
    this.calm = reducedMotion;
  }

  snapTo(snap: SimSnapshot, world: WorldData): void {
    this.yaw = snap.heading;
    this.pitch = -0.3;
    this.dist = 4.7;
    this.lift = 2.05;
    this.fov = 54;
    this.air = this.kick = this.kickTarget = this.crest = this.load = this.lead = this.clear = this.trauma = this.lagY = 0;
    for (const s of [this.dip, this.punch, this.bank, this.shove]) s.reset();
    this.lastY = snap.y;
    this.update(snap, [], world, 0.0001);
  }

  private react(events: readonly SimEvent[], snap: SimSnapshot): void {
    const jolt = (t: number): void => { this.trauma = Math.min(1, this.trauma + t); };
    for (const e of events) {
      switch (e.type) {
        case 'landing': {
          // Heavy landings sink the camera and pull it in, then let it breathe back out.
          const p = clamp((e.value - 2) / 13, 0, 1.2);
          this.dip.v -= 1 + p * 5.4;
          this.punch.v += 1.5 + p * 9;
          jolt(clamp((e.value - 5) / 15, 0, 0.65));
          break;
        }
        case 'surge': this.kickTarget = Math.min(8, Math.max(this.kickTarget, 2.6 + e.value * 1.7)); break;
        case 'pop':
          this.dip.v += 0.6 + e.value * 0.34;
          this.kickTarget = Math.max(this.kickTarget, e.value * 0.55);
          break;
        case 'crash':
          this.trauma = 1;
          this.punch.v += 9;
          break;
        case 'glance':
          jolt(0.42 + e.value * 0.016);
          this.shove.v -= e.side * 4;
          break;
        case 'nearMiss':
        case 'thread':
          // Flinch away from the obstacle: a shove, a dab of bank and a tremor.
          this.shove.v -= e.side * (e.type === 'thread' ? 1.6 : 3.4);
          this.bank.v -= e.side * 1.1;
          jolt(e.type === 'thread' ? 0.4 : 0.3);
          break;
        case 'rebound':
          this.dip.v -= 1.3;
          this.bank.v += e.side * 0.85;
          break;
        case 'line': this.kickTarget = 9; break;
        default: break;
      }
    }
    if (snap.crashed) this.kickTarget = 0;
  }

  update(snap: SimSnapshot, events: readonly SimEvent[], world: WorldData, dt: number): CameraState {
    this.time += dt;
    this.react(events, snap);
    const hs = Math.hypot(snap.vx, snap.vz);
    const fast = smoothstep(4, FAST, snap.speed);
    const soft = this.calm ? 0.3 : 1;
    if (hs > 1.5) this.yaw = lerpAngle(this.yaw, Math.atan2(snap.vx, -snap.vz), damp(dt, snap.crashed ? 0.4 : 0.17));

    // Follow the slope under the skier, not every bump and never the arc of a jump.
    const along = -(Math.sin(this.yaw) * snap.nx - Math.cos(this.yaw) * snap.nz) / Math.max(0.3, snap.ny);
    const slope = snap.height < 1.5 ? clamp(Math.atan(along), -0.75, 0.3) : -0.4;
    this.pitch = lerp(this.pitch, slope, damp(dt, 0.3));
    this.foresee(snap, world, hs, dt);

    this.air = lerp(this.air, snap.grounded ? 0 : clamp(snap.height / 2, 0.25, 1), damp(dt, 0.2));
    this.load = lerp(this.load, snap.preload, damp(dt, 0.09));
    this.dist = lerp(this.dist, lerp(4.7, 5.3, fast) + this.air * 1.35, damp(dt, 0.2));
    this.lift = lerp(this.lift, lerp(2.05, 1.7, fast) + this.air * 0.95, damp(dt, 0.2));

    // Vertical lag lets the skier rise and drop inside the frame: height you can feel.
    this.lagY = clamp(this.lagY + (snap.y - this.lastY) - Math.tan(this.pitch) * hs * dt, -1.7, 1.7);
    this.lastY = snap.y;
    this.lagY -= this.lagY * damp(dt, 0.13);

    const dip = clamp(this.dip.step(dt), -0.42, 0.4) * soft;
    const punch = clamp(this.punch.step(dt), -0.35, 0.75) * soft;
    const shove = clamp(this.shove.step(dt), -0.6, 0.6) * soft;
    this.lead = lerp(this.lead, snap.grounded ? snap.edge * fast : 0, damp(dt, 0.28));

    const s = this.state;
    const fx = Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    const back = this.dist - punch - this.load * 0.6;
    // Swing a little to the outside of a turn, so the line ahead opens up.
    const out = shove - this.lead * 0.55;
    s.x = snap.x - fx * back - fz * out;
    s.z = snap.z - fz * back + fx * out;
    s.y = snap.y - Math.tan(this.pitch) * back + this.lift + this.crest * 0.75 - this.load * 0.34 - this.lagY + dip;
    this.keepSight(s, snap, world, dt);

    const look = lerp(6, 16, fast);
    s.tx = snap.x + fx * look - fz * this.lead * 1.5;
    s.tz = snap.z + fz * look + fx * this.lead * 1.5;
    s.ty = snap.y + 1.05 + Math.tan(this.pitch) * look * (0.86 + this.air * 0.3) - this.air * 1.3 - this.crest * 1.1 + dip * 0.4;

    this.updateLens(snap, fast, punch, dt);
    this.shake(s, snap, dt);
    return s;
  }

  /** Reads the ground ahead: where it falls away, rise and tip over the edge before the skier gets there. */
  private foresee(snap: SimSnapshot, world: WorldData, hs: number, dt: number): void {
    let want = 0;
    if (snap.grounded && hs > 6) {
      const reach = clamp(hs * 0.55, 8, 20);
      const x = snap.x + (snap.vx / hs) * reach;
      const z = snap.z + (snap.vz / hs) * reach;
      const plane = snap.y - ((x - snap.x) * snap.nx + (z - snap.z) * snap.nz) / Math.max(0.3, snap.ny);
      want = smoothstep(1.2, 5.5, plane - world.hf.heightAt(x, z));
    }
    this.crest = lerp(this.crest, want, damp(dt, want > this.crest ? 0.16 : 0.4));
  }

  /** Terrain and rocks may never come between the lens and the skier. */
  private keepSight(s: CameraState, snap: SimSnapshot, world: WorldData, dt: number): void {
    let need = world.hf.heightAt(s.x, s.z) + 0.85 - s.y;
    const hy = snap.y + 0.7;
    for (let i = 1; i <= 4; i++) {
      const t = i / 5;
      const ground = world.hf.heightAt(lerp(s.x, snap.x, t), lerp(s.z, snap.z, t)) + 0.3;
      const ray = lerp(s.y, hy, t);
      if (ground > ray) need = Math.max(need, (ground - ray) / (1 - t));
    }
    const dx = snap.x - s.x;
    const dz = snap.z - s.z;
    const len2 = dx * dx + dz * dz || 1;
    for (const r of world.rocks) {
      if (Math.abs(r.z - s.z) > 10 || Math.abs(r.x - s.x) > 10) continue;
      const t = clamp(((r.x - s.x) * dx + (r.z - s.z) * dz) / len2, 0, 0.8);
      if (Math.hypot(r.x - s.x - dx * t, r.z - s.z - dz * t) > r.r * 1.15 + 0.35) continue;
      const top = r.y + r.height + 0.45;
      const ray = lerp(s.y, hy, t);
      if (top > ray) need = Math.max(need, Math.min(4.5, (top - ray) / (1 - t)));
    }
    // Rise fast, settle slowly; the hard floor is never negotiable.
    this.clear = lerp(this.clear, Math.max(0, need), damp(dt, need > this.clear ? 0.07 : 0.35));
    s.y = Math.max(s.y + this.clear, world.hf.heightAt(s.x, s.z) + 0.85);
  }

  private updateLens(snap: SimSnapshot, fast: number, punch: number, dt: number): void {
    const wide = this.calm ? 63 : 74;
    // Falling fast opens the lens further; a preload squeezes it before the release.
    const plunge = snap.grounded ? 0 : clamp(-snap.vy / 22, 0, 1) * 4;
    const base = lerp(54, wide, fast) + (this.calm ? 0 : this.air * 3 + plunge - this.load * 4.5);
    this.fov = lerp(this.fov, base, damp(dt, 0.22));
    this.kick = lerp(this.kick, this.kickTarget, damp(dt, this.kickTarget > this.kick ? 0.045 : 0.2));
    this.kickTarget -= this.kickTarget * damp(dt, 0.2);
    this.state.fov = Math.min(86, this.fov + this.kick * (this.calm ? 0.3 : 1) - punch * 4);

    const lean = snap.grounded ? snap.edge * Math.min(1, snap.speed / 16) * lerp(4.5, 7.5, fast) * DEG : 0;
    this.state.roll = clamp(this.bank.step(dt, lean), -0.2, 0.2) * (this.calm ? 0.3 : 1);
  }

  private shake(s: CameraState, snap: SimSnapshot, dt: number): void {
    this.trauma = Math.max(0, this.trauma - dt * 1.8);
    if (this.calm) return;
    // A fine tremor at the top end keeps speed physical; hits ride on top of it.
    const rumble = snap.grounded && !snap.crashed ? smoothstep(24, 42, snap.speed) * (0.16 + Math.abs(snap.edge) * 0.1) : 0;
    const k = (this.trauma * this.trauma * 1.3 + rumble * rumble * 1.5) * DEG;
    if (k <= 0) return;
    const d = Math.hypot(s.tx - s.x, s.tz - s.z);
    const t = this.time;
    s.ty += (Math.sin(t * 61) + 0.5 * Math.sin(t * 97 + 1)) * k * d * 0.7;
    s.tx += (Math.sin(t * 47 + 2) + 0.5 * Math.sin(t * 83)) * k * d * 0.7;
    s.roll += Math.sin(t * 53 + 4) * k;
  }
}

/** Slow establishing frame for the title. */
export function titleCamera(world: WorldData, time: number, out: CameraState): CameraState {
  const a = world.anchors.ridge;
  const y = world.hf.heightAt(a.x, -a.s);
  out.x = a.x + 2.7 + Math.sin(time * 0.13) * 0.7;
  out.z = -a.s + 12.5;
  out.y = y + 5.7 + Math.sin(time * 0.19) * 0.2;
  out.tx = a.x - 2;
  out.tz = -a.s - 40;
  out.ty = y - 0.9;
  out.fov = 50;
  out.roll = 0;
  return out;
}

export function blendCamera(a: CameraState, b: CameraState, t: number, out: CameraState): CameraState {
  out.x = lerp(a.x, b.x, t); out.y = lerp(a.y, b.y, t); out.z = lerp(a.z, b.z, t);
  out.tx = lerp(a.tx, b.tx, t); out.ty = lerp(a.ty, b.ty, t); out.tz = lerp(a.tz, b.tz, t);
  out.fov = lerp(a.fov, b.fov, t);
  out.roll = lerp(a.roll, b.roll, t);
  return out;
}
