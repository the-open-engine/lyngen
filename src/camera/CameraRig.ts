import * as THREE from 'three';
import { CAM } from '../core/config.ts';
import { clamp, damp, lerp, smoothstep, wrapAngle } from '../core/rng.ts';
import type { SkierState } from '../physics/SkierSim.ts';
import type { HeightField } from '../world/heightfield.ts';
import type { Spine } from '../world/profile.ts';

interface Shot {
  x: number; y: number; z: number;
  yaw: number;
  /** Positive looks down. */
  pitch: number;
  roll: number;
  fov: number;
}

const shot = (): Shot => ({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 60 });
const euler = new THREE.Euler(0, 0, 0, 'YXZ');

export type RigMode = 'opening' | 'chase' | 'finish';

/** Three shots (ridge vista, chase, shore) and the glides between them. */
export class CameraRig {
  readonly camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.45, 16000);
  readonly reduced: boolean;
  private mode: RigMode = 'opening';
  private readonly from = shot();
  private readonly now = shot();
  private readonly goal = shot();
  private blend = 1;
  private blendTime: number = CAM.introTime;
  private yaw = 0;
  private slope = 0.45;
  private anchorY = 0;
  private speed01 = 0;
  private roll = 0;
  private lead = 0;
  private airDrop = 0;
  private dip = 0;
  /** Degrees of lens squeeze: in on a landing, out on a pop. */
  private kick = 0;
  private rush = 0;
  private clock = 0;

  constructor() {
    this.reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  }

  setMode(mode: RigMode, cut: boolean): void {
    if (mode === this.mode && !cut) return;
    this.mode = mode;
    Object.assign(this.from, this.now);
    this.blend = cut ? 1 : 0;
    this.blendTime = mode === 'finish' ? 3 : CAM.introTime;
  }

  /** Drops all smoothing state onto the skier. Used by restarts and section starts. */
  snap(st: SkierState, field: HeightField): void {
    this.yaw = st.velYaw;
    this.anchorY = st.y;
    this.speed01 = clamp(st.speed / 27.8, 0, 1);
    this.slope = this.measureSlope(st.x, st.z, this.yaw, field);
    this.roll = this.lead = this.airDrop = this.dip = this.kick = this.rush = 0;
    this.blend = 1;
  }

  land(impact: number): void {
    if (this.reduced) return;
    this.dip = Math.min(0.12, impact * 0.013);
    this.kick = -Math.min(3.2, impact * 0.34);
  }

  pop(): void {
    if (!this.reduced) this.kick = 1.8;
  }

  private measureSlope(x: number, z: number, yaw: number, field: HeightField): number {
    const dx = Math.sin(yaw);
    const dz = -Math.cos(yaw);
    return Math.atan2(field.height(x - dx * 5, z - dz * 5) - field.height(x + dx * 17, z + dz * 17), 22);
  }

  update(st: SkierState, x: number, y: number, z: number, field: HeightField, spine: Spine, aspect: number, dt: number): void {
    this.clock += dt;
    const g = this.goal;
    if (this.mode === 'opening') this.opening(g, x, y, z, spine.yaw(-z));
    else if (this.mode === 'finish') this.shore(g, x, y, z, spine.yaw(-z));
    this.chase(this.mode === 'chase' ? g : null, st, x, y, z, field, spine, dt);

    if (this.blend < 1) {
      this.blend = Math.min(1, this.blend + dt / this.blendTime);
      const k = this.blend * this.blend * this.blend * (this.blend * (this.blend * 6 - 15) + 10);
      const a = this.from;
      const n = this.now;
      // The start point travels with the skier, so the glide never lags a fast drop-in.
      n.x = lerp(a.x + st.vx * dt, g.x, k);
      n.y = lerp(a.y + st.vy * dt, g.y, k);
      n.z = lerp(a.z + st.vz * dt, g.z, k);
      a.x += st.vx * dt;
      a.y += st.vy * dt;
      a.z += st.vz * dt;
      n.yaw = a.yaw + wrapAngle(g.yaw - a.yaw) * k;
      n.pitch = lerp(a.pitch, g.pitch, k);
      n.roll = lerp(a.roll, g.roll, k);
      n.fov = lerp(a.fov, g.fov, k);
    } else Object.assign(this.now, g);

    const n = this.now;
    n.y = Math.max(n.y, field.height(n.x, n.z) + 1.2);
    const cam = this.camera;
    cam.position.set(n.x, n.y, n.z);
    cam.quaternion.setFromEuler(euler.set(-n.pitch, -n.yaw, n.roll));
    if (Math.abs(cam.fov - n.fov) > 0.01 || cam.aspect !== aspect) {
      cam.fov = n.fov;
      cam.aspect = aspect;
      cam.updateProjectionMatrix();
    }
    cam.updateMatrixWorld();
  }

  private opening(g: Shot, x: number, y: number, z: number, yaw: number): void {
    const sway = this.reduced ? 0 : Math.sin(this.clock * 0.16) * 0.35;
    const back = 5.4;
    const right = 2.1 + sway;
    g.x = x - Math.sin(yaw) * back + Math.cos(yaw) * right;
    g.z = z + Math.cos(yaw) * back + Math.sin(yaw) * right;
    g.y = y + 2.15 + sway * 0.12;
    g.yaw = yaw - 0.02;
    g.pitch = 0.20;
    g.roll = 0;
    g.fov = 58;
  }

  private shore(g: Shot, x: number, y: number, z: number, yaw: number): void {
    const drift = this.reduced ? 0 : Math.sin(this.clock * 0.13) * 0.8;
    const back = 8.2;
    const right = 3.4 + drift;
    g.x = x - Math.sin(yaw) * back + Math.cos(yaw) * right;
    g.z = z + Math.cos(yaw) * back + Math.sin(yaw) * right;
    g.y = y + 2.6;
    g.yaw = yaw - 0.03;
    g.pitch = -0.06;
    g.roll = 0;
    g.fov = 58;
  }

  private chase(g: Shot | null, st: SkierState, x: number, y: number, z: number, field: HeightField, spine: Spine, dt: number): void {
    const fast = clamp(st.speed / 27.8, 0, 1);
    this.speed01 += (fast - this.speed01) * damp(1.8, dt);
    const course = spine.yaw(-z);
    const travel = course + wrapAngle(st.velYaw - course) * 0.72;
    this.yaw += wrapAngle(travel - this.yaw) * damp(CAM.yawRate, dt);
    this.slope += (this.measureSlope(x, z, this.yaw, field) - this.slope) * damp(2.6, dt);
    // Feed the fall speed forward, so the spring only has to absorb bumps.
    this.anchorY += st.vy * dt;
    this.anchorY += (y - this.anchorY) * damp(CAM.posRate, dt);
    this.anchorY = clamp(this.anchorY, y - 1.2, y + 1.6);
    this.airDrop += ((st.grounded ? 0 : 0.5) - this.airDrop) * damp(st.grounded ? 3 : 4, dt);
    this.dip *= 1 - damp(7, dt);
    this.kick *= 1 - damp(5.5, dt);
    this.rush += (st.tuck * fast - this.rush) * damp(2.2, dt);
    const leanGoal = this.reduced ? 0 : clamp(-st.lean * 0.11, -CAM.maxRoll, CAM.maxRoll);
    this.roll += (leanGoal - this.roll) * damp(5, dt);
    this.lead += (st.edge * 1.6 - this.lead) * damp(3, dt);
    if (!g) return;

    const s = this.speed01;
    const dist = lerp(CAM.distSlow, CAM.distFast, s);
    const height = lerp(CAM.heightSlow, CAM.heightFast, s) - this.airDrop - this.dip;
    const pitch = clamp(0.62 * this.slope + 0.05, 0.02, 0.5);
    const cp = Math.cos(pitch);
    const sx = Math.sin(this.yaw);
    const cz = Math.cos(this.yaw);
    g.x = x - sx * cp * dist;
    g.z = z + cz * cp * dist;
    g.y = this.anchorY + height + Math.sin(pitch) * dist;
    const floor = field.height(g.x, g.z) + 1.3;
    if (g.y < floor) g.y = floor;
    g.yaw = this.yaw + this.lead / lerp(9, 16, s) * smoothstep(1, 8, st.speed);
    g.pitch = pitch + 0.03;
    g.roll = this.roll;
    g.fov = this.reduced ? CAM.fovReduced : Math.min(CAM.fovFast, lerp(CAM.fovSlow, CAM.fovFast, s * s) + this.rush * 3.5 + this.kick);
  }

  /** Fixed shot for a showcase preset. */
  frame(px: number, py: number, pz: number, tx: number, ty: number, tz: number, fov: number, aspect: number, field: HeightField): void {
    const cam = this.camera;
    cam.position.set(px, Math.max(py, field.height(px, pz) + 0.35), pz);
    cam.up.set(0, 1, 0);
    cam.lookAt(tx, ty, tz);
    cam.fov = fov;
    cam.aspect = aspect;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
  }
}
