import { angleDiff, clamp, DEG, lerp, smooth, Spring } from '../core/math';
import { collide } from './collision';
import { findRecovery } from './recovery';
import type { Controls, SimEvent, SimState, SimWorld, Vec3 } from './types';

export const STEP = 1 / 120;
export const MAX_LEAN = 52 * DEG;
export const FINISH_D = 1560;
export const CRASH_TIME = 1.15;
export const START = { x: 0, z: -4 };

const G = 9.81;
const DRAG_UP = 0.0046, DRAG_TUCK = 0.0034;
const v3 = (): Vec3 => ({ x: 0, y: 0, z: 0 });

export const makeSimState = (): SimState => ({
  pos: v3(), vel: v3(), normal: { x: 0, y: 1, z: 0 }, speed: 0, heading: 0, lean: 0, tuck: 0, brake: 0,
  grounded: true, airtime: 0, lastImpact: 0, elapsed: 0, crashCount: 0, crashT: 0, invulnT: 0,
});

/** Fixed-step freeride model. Owns no rendering objects and allocates nothing while stepping. */
export class SkierSim {
  readonly s: SimState = makeSimState();
  finished = false;
  /** Length of the most recent flight, seconds. */
  lastAir = 0;
  private world!: SimWorld;
  private leanS = new Spring(0, 5.5);
  private f = v3(); private r = v3(); private next = v3(); private stall = { x: 1e6, z: 0 };
  private events: SimEvent[] = [];
  private jumpBuf = 0; private coyote = 0; private stuck = 0; private rock = 0; private airLock = 0;

  setWorld(w: SimWorld): void { this.world = w; this.reset(); }

  reset(): void { this.place(START.x, START.z, 0, 0); this.s.elapsed = 0; this.s.crashCount = 0; this.finished = false; this.stall.x = 1e6; }

  /** Puts the skier on the snow facing `heading` at `speed`. */
  place(x: number, z: number, heading: number, speed: number, lean = 0): void {
    const s = this.s;
    s.pos.x = x; s.pos.z = z; s.pos.y = this.world.hf.height(x, z);
    s.heading = heading; s.lean = lean; this.leanS.reset(lean);
    s.grounded = true; s.airtime = 0; s.lastImpact = 0; s.crashT = 0; s.invulnT = 0; s.tuck = 0; s.brake = 0;
    this.jumpBuf = this.coyote = this.stuck = this.rock = this.airLock = 0;
    this.frame();
    s.vel.x = this.f.x * speed; s.vel.y = this.f.y * speed; s.vel.z = this.f.z * speed;
    s.speed = speed;
  }

  pushOff(): void {
    const s = this.s;
    s.vel.x = this.f.x * 2; s.vel.y = this.f.y * 2; s.vel.z = this.f.z * 2; s.speed = 2;
  }

  /** Surface normal, and the ski direction and its right-hand side projected on the slope. */
  private frame(): void {
    const { hf } = this.world, { pos, normal: n, heading } = this.s, e = 1.2, f = this.f, r = this.r;
    const nx = hf.height(pos.x - e, pos.z) - hf.height(pos.x + e, pos.z), nz = hf.height(pos.x, pos.z - e) - hf.height(pos.x, pos.z + e);
    const l = Math.hypot(nx, 2 * e, nz);
    n.x = nx / l; n.y = 2 * e / l; n.z = nz / l;
    const hx = Math.sin(heading), hz = -Math.cos(heading), k = hx * n.x + hz * n.z;
    f.x = hx - n.x * k; f.y = -n.y * k; f.z = hz - n.z * k;
    const fl = Math.hypot(f.x, f.y, f.z);
    f.x /= fl; f.y /= fl; f.z /= fl;
    r.x = f.y * n.z - f.z * n.y; r.y = f.z * n.x - f.x * n.z; r.z = f.x * n.y - f.y * n.x;
  }

  /** Advances one fixed step. The returned array is reused; read it before the next call. */
  step(c: Controls): SimEvent[] {
    const s = this.s, dt = STEP;
    this.events.length = 0;
    if (!this.finished) s.elapsed += dt;
    s.invulnT = Math.max(0, s.invulnT - dt);
    if (s.crashT > 0) { this.stepCrash(); return this.events; }
    s.tuck += clamp(c.tuck * (1 - c.brake) - s.tuck, -dt * 4, dt * 4);
    s.brake += clamp(c.brake - s.brake, -dt * 6, dt * 5);
    if (c.jump) this.jumpBuf = 0.12;
    this.jumpBuf -= dt; this.airLock -= dt;
    if (s.grounded) this.stepGround(c); else this.stepAir(c);
    s.speed = Math.hypot(s.vel.x, s.vel.y, s.vel.z);
    this.guard(c);
    if (!this.finished && -s.pos.z >= FINISH_D) { this.finished = true; this.emit('finish', s.elapsed); }
    return this.events;
  }

  private emit(type: SimEvent['type'], value: number): void { this.events.push({ type, value }); }

  private steerGround(c: Controls, dt: number): number {
    const s = this.s, { vel } = s;
    const target = c.steer * MAX_LEAN * (1 - 0.35 * s.tuck) * (1 - 0.5 * s.brake);
    this.steerLean(target, dt);
    const sp = Math.hypot(vel.x, vel.y, vel.z);
    let w = Math.min(1.9, 1.6 * G * Math.tan(Math.abs(s.lean)) / Math.max(sp, 4)) * Math.sign(s.lean) * smooth(0, 3, sp);
    const uphill = angleDiff(s.heading, Math.atan2(s.normal.x, -s.normal.z));
    if (uphill * w > 0) w *= 1 - smooth(75 * DEG, 115 * DEG, Math.abs(uphill));
    if (c.steer === 0 && !this.finished) w -= (sp < 5 ? 1.1 : 0.35) * Math.sin(uphill);
    s.heading = angleDiff(s.heading + w * dt, 0);
    this.frame();
    return sp;
  }

  private applySnowForces(sp: number, dt: number): void {
    const s = this.s, { vel } = s, { f, r } = this, n = s.normal, lean01 = Math.abs(s.lean) / MAX_LEAN;
    let vf = vel.x * f.x + vel.y * f.y + vel.z * f.z, vs = vel.x * r.x + vel.y * r.y + vel.z * r.z;
    const k = lerp(DRAG_UP, DRAG_TUCK, s.tuck), v2 = vf * vf + vs * vs, sinL = Math.sin(s.lean);
    let resist = 0.055 * G * n.y + k * v2 + 1.6 * sinL * sinL;
    if (this.onRock()) { resist += 6; this.rock = sp > 14 ? this.rock + dt : 0; } else this.rock = 0;
    vf += -G * f.y * dt; vs += -G * r.y * dt;
    vf -= Math.sign(vf) * Math.min(Math.abs(vf), resist * dt);
    const lost = vs * (1 - Math.exp(-lerp(3.5, 9, lean01) * dt));
    vs -= lost;
    vf += Math.sign(vf || 1) * Math.abs(lost) * 0.12;
    if (s.brake > 0) {
      const cut = 7.5 * s.brake * dt, m = Math.hypot(vf, vs), keep = m > cut ? (m - cut) / m : 0;
      vf *= keep; vs *= keep;
    }
    vel.x = f.x * vf + r.x * vs; vel.y = f.y * vf + r.y * vs; vel.z = f.z * vf + r.z * vs;
    this.bounds(dt);
  }

  private checkCrestLaunch(vh: number): void {
    if (vh <= 8 || this.airLock > 0) return;
    const { pos, vel } = this.s, { hf } = this.world;
    const ux = vel.x / vh * 3, uz = vel.z / vh * 3, here = hf.height(pos.x, pos.z);
    const curve = (hf.height(pos.x - ux, pos.z - uz) - 2 * here + hf.height(pos.x + ux, pos.z + uz)) / 9;
    if (-vh * vh * curve > 1.25 * G) { this.s.grounded = false; this.s.airtime = 0; this.coyote = 0.1; }
  }

  private stepGround(c: Controls): void {
    const s = this.s, { vel, pos } = s, dt = STEP;
    const sp = this.steerGround(c, dt);
    this.applySnowForces(sp, dt);
    const vh = Math.hypot(vel.x, vel.z);
    if (this.jumpBuf > 0 && !this.finished) { this.jump(vh); return; }
    this.checkCrestLaunch(vh);
    this.next.x = pos.x + vel.x * dt; this.next.z = pos.z + vel.z * dt;
    if (this.move(0)) return;
    if (this.rock > 0.35 && !this.finished) { this.crash(sp); return; }
    if (s.grounded) pos.y = this.world.hf.height(pos.x, pos.z);
    else pos.y += vel.y * dt;
  }

  private jump(vh: number): void {
    const s = this.s, { vel, normal: n, pos } = s;
    let pop = 4.2;
    for (const L of this.world.mountain.lips) {
      const e = -pos.z - L.d;
      if (e > -8 && e < 1.5 && Math.abs(pos.x - L.x) < L.w * 1.2) pop += 1.6 * smooth(-8, -1, e) * Math.min(1, vh / 12);
    }
    vel.x += n.x * pop; vel.y += n.y * pop; vel.z += n.z * pop;
    s.grounded = false; s.airtime = Math.max(STEP, s.airtime); this.jumpBuf = 0; this.coyote = 0; this.airLock = 0.15;
    pos.y += 0.02;
    this.emit('jump', pop);
  }

  private stepAir(c: Controls): void {
    const s = this.s, { vel, pos } = s, dt = STEP, { hf } = this.world;
    s.airtime += dt; this.coyote -= dt;
    if (this.jumpBuf > 0 && this.coyote > 0) { this.frame(); this.jump(Math.hypot(vel.x, vel.z)); }
    this.steerLean(c.steer * MAX_LEAN * 0.45, dt);
    const travel = Math.atan2(vel.x, -vel.z), off = angleDiff(s.heading, travel);
    // Steering turns the skis, up to about 45 degrees across the flight path; letting go brings them back in line.
    const spin = c.steer * 1.1 * (off * c.steer > 0 ? 1 - smooth(18 * DEG, 46 * DEG, Math.abs(off)) : 1);
    s.heading = angleDiff(s.heading + (c.steer !== 0 ? spin : -off * 2.2) * dt, 0);
    const v = Math.hypot(vel.x, vel.y, vel.z), drag = 0.7 * lerp(DRAG_UP, DRAG_TUCK, s.tuck) * v;
    vel.x -= vel.x * drag * dt; vel.z -= vel.z * drag * dt; 
    // Big airs get heavier with time, which keeps the fastest lips landable.
    vel.y -= (vel.y * drag + G * (1 + 0.7 * smooth(0.8, 1.9, s.airtime))) * dt;
    this.bounds(dt);
    this.next.x = pos.x + vel.x * dt; this.next.z = pos.z + vel.z * dt;
    const above = Math.max(0, pos.y - hf.height(pos.x, pos.z)), y0 = pos.y, x0 = pos.x, z0 = pos.z;
    if (this.move(above)) return;
    const y1 = y0 + vel.y * dt;
    for (let i = 1; i <= 3; i++) {
      const t = i / 3, px = lerp(x0, pos.x, t), pz = lerp(z0, pos.z, t), ground = hf.height(px, pz);
      if (lerp(y0, y1, t) <= ground) { pos.x = px; pos.z = pz; pos.y = ground; this.land(); return; }
    }
    pos.y = y1;
  }

  private land(): void {
    const s = this.s, { vel } = s;
    this.frame();
    const n = s.normal, vn = -(vel.x * n.x + vel.y * n.y + vel.z * n.z), sp = Math.hypot(vel.x, vel.y, vel.z);
    if (vn > 0) { vel.x += n.x * vn; vel.y += n.y * vn; vel.z += n.z * vn; }
    const air = this.lastAir = s.airtime;
    s.grounded = true; s.airtime = 0; s.lastImpact = Math.max(0, vn);
    const off = Math.abs(angleDiff(s.heading, Math.atan2(vel.x, -vel.z)));
    if (!this.finished && (vn > 11.5 || (air > 0.25 && off > 55 * DEG && sp > 10)) && s.invulnT <= 0) { this.crash(sp); return; }
    const keep = clamp(1 - 0.03 * Math.max(0, vn) / Math.max(sp, 1), 0.5, 1);
    vel.x *= keep; vel.y *= keep; vel.z *= keep;
    this.airLock = 0.06;
    if (air > 0.12) this.emit('land', Math.max(0, vn));
  }

  /** Moves to `next`, resolving obstacles. Returns true when the contact became a crash. */
  private move(above: number): boolean {
    const s = this.s, canCrash = s.invulnT <= 0 && !this.finished;
    const hit = collide(this.world.obstacles, { from: s.pos, next: this.next, vel: s.vel, heightAboveSnow: above, canCrash });
    s.pos.x = this.next.x; s.pos.z = this.next.z;
    if (hit > 0) { this.crash(hit); return true; }
    return false;
  }

  private steerLean(target: number, dt: number): void {
    const s = this.s, inward = Math.abs(target) > Math.abs(s.lean) || target * s.lean < 0;
    this.leanS.setRate(inward ? 5.5 : 7.5);
    s.lean = clamp(this.leanS.step(target, dt), -MAX_LEAN, MAX_LEAN);
  }

  private onRock(): boolean {
    const { normal: n, pos } = this.s;
    if (n.y > 0.643 || -pos.z < 45) return false;                   // cos 50 deg; the drop-in itself is steep snow
    for (const L of this.world.mountain.lips) {
      const e = -pos.z - L.d;
      if (e > -28 && e < 12 && Math.abs(pos.x - L.x) < L.w * 1.6) return false;
    }
    return true;
  }

  private bounds(dt: number): void {
    const { pos, vel } = this.s, ax = Math.abs(pos.x);
    if (ax > 430) vel.x -= Math.sign(pos.x) * 3 * (1 + (ax - 430) / 50) * dt;
    if (ax > 560) { pos.x = Math.sign(pos.x) * 560; if (vel.x * pos.x > 0) vel.x = 0; }
    if (pos.z > -2) { vel.z -= 9 * dt; if (pos.z > 5) { pos.z = 5; vel.z = Math.min(vel.z, 0); } }
  }

  /** Raises a crash through the same path as a real collision. */
  crash(value: number): void {
    const s = this.s;
    s.crashCount++; s.crashT = CRASH_TIME; s.lastImpact = value;
    s.tuck = s.brake = 0; s.airtime = 0; this.leanS.reset(0); s.lean = 0;
    s.vel.x *= 0.55; s.vel.y *= 0.2; s.vel.z *= 0.55;
    this.jumpBuf = 0; this.rock = 0;
    this.emit('crash', value);
  }

  /** Tumble: slide to a stop on the surface, then recover. */
  private stepCrash(): void {
    const s = this.s, { pos, vel } = s, dt = STEP, { hf } = this.world, k = Math.exp(-2.6 * dt);
    vel.x *= k; vel.z *= k;
    this.next.x = pos.x + vel.x * dt; this.next.z = pos.z + vel.z * dt;
    collide(this.world.obstacles, { from: pos, next: this.next, vel, heightAboveSnow: 0, canCrash: false });
    pos.x = clamp(this.next.x, -560, 560); pos.z = this.next.z;
    const ground = hf.height(pos.x, pos.z);
    vel.y -= G * dt; pos.y += vel.y * dt;
    if (pos.y <= ground) { pos.y = ground; vel.y = 0; s.grounded = true; } else s.grounded = false;
    s.speed = Math.hypot(vel.x, vel.z);
    s.crashT -= dt;
    if (s.crashT <= 0) this.recover();
  }

  private recover(): void {
    const p = findRecovery(this.world, this.s.pos.x, this.s.pos.z), { lineX } = this.world.mountain, d = -p.z;
    const toward = Math.atan2(lineX(d + 60) - p.x, 60);
    this.place(p.x, p.z, clamp(toward, -0.6, 0.6), 5);
    this.s.invulnT = 1.2;
    this.emit('recover', 0);
  }

  /** Last line of defence: whatever happens, the skier ends up on the snow and moving. */
  private guard(c: Controls): void {
    const s = this.s, { pos, vel } = s;
    if (!Number.isFinite(pos.x + pos.y + pos.z + vel.x + vel.y + vel.z + s.heading)) {
      pos.x = START.x; pos.z = START.z; s.heading = 0; this.recover(); return;
    }
    const ground = this.world.hf.height(pos.x, pos.z);
    if (pos.y < ground - 0.5) { this.recover(); return; }
    if (pos.y < ground) pos.y = ground;
    if (s.speed < 0.6 && c.brake === 0 && s.grounded && !this.finished) {
      this.stuck += STEP;
      if (this.stuck > 1.5) {
        this.stuck = 0;
        // A second stall in the same place means a nudge is not enough: move to open snow.
        if (Math.hypot(pos.x - this.stall.x, pos.z - this.stall.z) < 15) { this.stall.x = 1e6; this.recover(); return; }
        this.stall.x = pos.x; this.stall.z = pos.z;
        const d = -pos.z, h = Math.atan2(this.world.mountain.lineX(d + 30) - pos.x, 30);
        s.heading = h; this.leanS.reset(0); this.frame(); this.pushOff();
      }
    } else this.stuck = 0;
  }
}
