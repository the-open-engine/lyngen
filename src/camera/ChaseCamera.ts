import type { SimEvent } from '../core/Events.ts';
import { clamp, damp, DEG, lerp, lerpAngle, smoothstep, wrapPi } from '../core/math.ts';
import type { SimSnapshot } from '../player/PlayerSim.ts';
import type { WorldData } from '../world/World.ts';

export interface CameraState {
  x: number; y: number; z: number;
  tx: number; ty: number; tz: number;
  fov: number;
  roll: number;
}

export const makeCamera = (): CameraState => ({ x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: -1, fov: 54, roll: 0 });

const FAST = 38;

/** Follows velocity, not heading, so spins and skids read clearly. */
export class ChaseCamera {
  readonly state = makeCamera();
  private yaw = 0;
  private pitch = -0.3;
  private dist = 5.6;
  private lift = 2.3;
  private air = 0;
  private fov = 54;
  private kick = 0;
  private kickTarget = 0;
  private dip = 0;
  private dipVel = 0;
  private trauma = 0;
  private roll = 0;
  private lagY = 0;
  private lastY = 0;
  private time = 0;
  private readonly calm: boolean;

  constructor(reducedMotion: boolean) {
    this.calm = reducedMotion;
  }

  snapTo(snap: SimSnapshot, world: WorldData): void {
    this.yaw = snap.heading;
    this.pitch = -0.3;
    this.dist = 5.6;
    this.lift = 2.3;
    this.fov = 54;
    this.air = this.kick = this.kickTarget = this.dip = this.dipVel = this.trauma = this.roll = this.lagY = 0;
    this.lastY = snap.y;
    this.update(snap, [], world, 0.0001);
  }

  private react(events: readonly SimEvent[]): void {
    for (const e of events) {
      if (e.type === 'landing') {
        this.dipVel -= clamp(e.value * 0.28, 0, 4.4);
        this.trauma = Math.min(1, this.trauma + clamp((e.value - 5) / 16, 0, 0.6));
      } else if (e.type === 'surge') this.kickTarget = Math.min(6, 2 + e.value * 1.1);
      else if (e.type === 'pop') this.dipVel += 1.4;
      else if (e.type === 'crash') this.trauma = 1;
      else if (e.type === 'glance') this.trauma = Math.min(1, this.trauma + 0.4 + e.value * 0.015);
      else if (e.type === 'rebound') this.dipVel -= 0.9;
    }
  }

  update(snap: SimSnapshot, events: readonly SimEvent[], world: WorldData, dt: number): CameraState {
    this.time += dt;
    this.react(events);
    const hs = Math.hypot(snap.vx, snap.vz);
    const fast = smoothstep(4, FAST, snap.speed);
    if (hs > 1.5) this.yaw = lerpAngle(this.yaw, Math.atan2(snap.vx, -snap.vz), damp(dt, snap.crashed ? 0.4 : 0.18));

    // Follow the slope under the skier, not every bump and never the arc of a jump.
    const along = -(Math.sin(this.yaw) * snap.nx - Math.cos(this.yaw) * snap.nz) / Math.max(0.3, snap.ny);
    const slope = snap.height < 1.5 ? clamp(Math.atan(along), -0.75, 0.3) : -0.38;
    this.pitch = lerp(this.pitch, slope, damp(dt, 0.32));

    this.air = lerp(this.air, snap.grounded ? 0 : clamp(snap.height / 2, 0.25, 1), damp(dt, 0.22));
    this.dist = lerp(this.dist, lerp(5.6, 7.8, fast) + this.air * 1.2, damp(dt, 0.2));
    this.lift = lerp(this.lift, lerp(2.3, 1.9, fast) + this.air * 0.9, damp(dt, 0.2));

    // Vertical lag lets the skier rise and drop inside the frame: height you can feel.
    this.lagY = clamp(this.lagY + (snap.y - this.lastY) - Math.tan(this.pitch) * hs * dt, -1.6, 1.6);
    this.lastY = snap.y;
    this.lagY -= this.lagY * damp(dt, 0.12);

    this.dipVel += (-this.dip * 190 - this.dipVel * 22) * dt;
    this.dip = clamp(this.dip + this.dipVel * dt, -0.35, 0.35);

    const s = this.state;
    const fx = Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    const back = this.dist;
    s.x = snap.x - fx * back;
    s.z = snap.z - fz * back;
    s.y = snap.y - Math.tan(this.pitch) * back + this.lift - this.lagY + this.dip;
    s.y = Math.max(s.y, world.hf.heightAt(s.x, s.z) + 0.8);

    const look = lerp(6, 16, fast);
    s.tx = snap.x + fx * look;
    s.tz = snap.z + fz * look;
    s.ty = snap.y + 1.1 + Math.tan(this.pitch) * look * (0.86 + this.air * 0.3) - this.air * 1.2;

    this.updateLens(snap, fast, dt);
    this.shake(s, dt);
    return s;
  }

  private updateLens(snap: SimSnapshot, fast: number, dt: number): void {
    const wide = this.calm ? 63 : 72;
    const base = lerp(54, wide, fast) + (this.calm ? 0 : this.air * 3);
    this.fov = lerp(this.fov, base, damp(dt, 0.25));
    this.kick = lerp(this.kick, this.kickTarget, damp(dt, this.kickTarget > this.kick ? 0.05 : 0.2));
    this.kickTarget -= this.kickTarget * damp(dt, 0.22);
    this.state.fov = this.fov + this.kick * (this.calm ? 0.3 : 1);

    const lean = snap.grounded ? snap.edge * Math.min(1, snap.speed / 16) * 5 * DEG : 0;
    this.roll = lerp(this.roll, lean * (this.calm ? 0.3 : 1), damp(dt, 0.12));
    this.state.roll = this.roll;
  }

  private shake(s: CameraState, dt: number): void {
    this.trauma = Math.max(0, this.trauma - dt * 1.7);
    if (this.calm || this.trauma <= 0) return;
    const k = this.trauma * this.trauma * 1.2 * DEG;
    const d = Math.hypot(s.tx - s.x, s.tz - s.z);
    const t = this.time;
    s.ty += Math.sin(t * 61) * k * d;
    s.tx += Math.sin(t * 47 + 2) * k * d;
    s.roll += Math.sin(t * 53 + 4) * k;
  }
}

/** Slow establishing frame for the title and a gentle orbit after the finish. */
export function titleCamera(world: WorldData, time: number, out: CameraState): CameraState {
  const a = world.anchors.ridge;
  const y = world.hf.heightAt(a.x, -a.s);
  out.x = a.x + 3.2 + Math.sin(time * 0.13) * 0.8;
  out.z = -a.s + 17;
  out.y = y + 11.5 + Math.sin(time * 0.19) * 0.25;
  out.tx = a.x - 2;
  out.tz = -a.s - 40;
  out.ty = y - 6.5;
  out.fov = 50;
  out.roll = 0;
  return out;
}

export function finishCamera(snap: SimSnapshot, world: WorldData, time: number, from: CameraState, out: CameraState): CameraState {
  const t = smoothstep(0, 2.6, time);
  const yaw = wrapPi(-0.55 - time * 0.03);
  const x = snap.x + Math.sin(yaw) * 9;
  const z = snap.z + Math.cos(yaw) * 9;
  const y = Math.max(snap.y + 3, world.hf.heightAt(x, z) + 1.5);
  out.x = lerp(from.x, x, t);
  out.y = lerp(from.y, y, t);
  out.z = lerp(from.z, z, t);
  out.tx = lerp(from.tx, snap.x + 2.5, t);
  out.ty = lerp(from.ty, snap.y + 1.4, t);
  out.tz = lerp(from.tz, snap.z - 4, t);
  out.fov = lerp(from.fov, 52, t);
  out.roll = from.roll * (1 - t);
  return out;
}

export function blendCamera(a: CameraState, b: CameraState, t: number, out: CameraState): CameraState {
  out.x = lerp(a.x, b.x, t); out.y = lerp(a.y, b.y, t); out.z = lerp(a.z, b.z, t);
  out.tx = lerp(a.tx, b.tx, t); out.ty = lerp(a.ty, b.ty, t); out.tz = lerp(a.tz, b.tz, t);
  out.fov = lerp(a.fov, b.fov, t);
  out.roll = lerp(a.roll, b.roll, t);
  return out;
}
