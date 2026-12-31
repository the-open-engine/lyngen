import { clamp, damp, lerp, sat, smooth, TAU, wrapPi } from '../core/math.ts';
import { makeSurface } from '../world/heightfield.ts';
import type { HeightField, Surface } from '../world/heightfield.ts';
import type { Obstacle, ObstacleGrid } from '../world/scatter.ts';
import { centerX, START_D } from '../world/layout.ts';

export interface Controls {
  /** -1 left .. 1 right */
  steer: number;
  /** forward: tuck on snow, front flip in the air */
  tuck: number;
  /** back: skid/brake on snow, back flip in the air */
  brake: number;
  /** hold to load the legs, release to pop; press again in the air to grab */
  jump: boolean;
}

export type SimEvent =
  | { type: 'jump'; power: number }
  | { type: 'takeoff'; speed: number }
  | { type: 'land'; impact: number; air: number; spin: number; flips: number; grab: number; clean: number; speed: number }
  | { type: 'brush'; kind: Obstacle['kind']; force: number; x: number; z: number }
  | { type: 'tumble'; force: number }
  | { type: 'recover' }
  | { type: 'near'; speed: number }
  | { type: 'carve'; energy: number };

export const G = 9.81;
const V_EPS = 1e-4;

/**
 * The skier. A point mass on two edged skis: gravity feeds speed, the edges can redirect momentum up to a
 * grip limit almost without loss (a carve), and anything beyond that limit scrubs energy (a skid).
 */
export class SkierSim {
  x = 0; y = 0; z = 0;
  vx = 0; vy = 0; vz = 0;
  /** Ski heading, 0 = straight down the run, positive = right. */
  heading = 0;
  yawRate = 0;
  steer = 0;
  grounded = true;
  /** Smoothed surface normal used for posing. */
  nx = 0; ny = 1; nz = 0;
  readonly surf: Surface = makeSurface();

  speed = 0;
  /** Edge pressure 0..1 and sideways slip in radians. */
  edge = 0;
  slip = 0;
  /** Signed lateral acceleration in g, drives lean. */
  latG = 0;
  /** Vertical load through the legs in g. */
  load = 1;
  crouch = 0;
  tuck = 0;
  brake = 0;
  skidSide = 1;
  contact = 1;

  airTime = 0;
  spin = 0; spinRate = 0;
  flip = 0; flipRate = 0;
  grabTime = 0; grabbing = false;
  /** Seconds until predicted touchdown while airborne. */
  landIn = 0;
  landX = 0; landY = 0; landZ = 0;
  gap = 0;

  tumble = 0;
  tumbleSpin = 0;
  wobble = 0;
  invuln = 0;
  carveEnergy = 0;
  time = 0;
  /** Set after the finish: the skier brings it to a graceful stop on their own. */
  autoStop = false;
  events: SimEvent[] = [];

  private field: HeightField;
  private obstacles: ObstacleGrid;
  private jumpHeld = false;
  private jumpBuffer = 0;
  private coyote = 0;
  private lightTime = 0;
  private flipArmed = 0;
  private grabArmed = false;
  private carveSign = 0;
  private predictClock = 0;
  private nearBuf: Obstacle[] = [];
  private tracked = new Map<number, number>();
  private s2: Surface = makeSurface();

  constructor(field: HeightField, obstacles: ObstacleGrid) {
    this.field = field;
    this.obstacles = obstacles;
  }

  reset(x: number, d: number, heading = 0, speed = 0) {
    this.x = x; this.z = -d;
    this.field.sample(x, -d, this.surf);
    this.y = this.surf.h;
    this.heading = heading;
    const s = this.surf;
    this.nx = s.nx; this.ny = s.ny; this.nz = s.nz;
    const f = this.forward(s);
    this.vx = f[0] * speed; this.vy = f[1] * speed; this.vz = f[2] * speed;
    this.speed = speed;
    this.yawRate = this.steer = this.edge = this.slip = this.latG = this.crouch = this.tuck = this.brake = 0;
    this.load = 1; this.contact = 1;
    this.grounded = true;
    this.airTime = this.spin = this.spinRate = this.flip = this.flipRate = this.grabTime = 0;
    this.grabbing = false;
    this.tumble = this.wobble = this.invuln = this.carveEnergy = this.tumbleSpin = 0;
    this.jumpHeld = false; this.jumpBuffer = this.coyote = this.lightTime = 0;
    this.autoStop = false;
    this.gap = 0;
    this.events.length = 0;
    this.tracked.clear();
  }

  get d() { return -this.z; }

  private forward(s: Surface): [number, number, number] {
    const dx = Math.sin(this.heading), dz = -Math.cos(this.heading);
    const k = dx * s.nx + dz * s.nz;
    const fx = dx - s.nx * k, fy = -s.ny * k, fz = dz - s.nz * k;
    const l = 1 / Math.hypot(fx, fy, fz);
    return [fx * l, fy * l, fz * l];
  }

  step(dt: number, input: Controls) {
    this.time += dt;
    this.invuln = Math.max(0, this.invuln - dt);
    this.wobble = damp(this.wobble, 0, 2.6, dt);
    const c = this.autoStop ? { steer: this.finishSteer(), tuck: 0, brake: 1, jump: false } : input;

    // Fast onto the edge, faster off it, so linking turns never feels like waiting.
    const releasing = c.steer * this.steer <= 0 || Math.abs(c.steer) < Math.abs(this.steer);
    this.steer = damp(this.steer, c.steer, releasing ? 17 : 13, dt);

    if (this.tumble > 0) this.stepTumble(dt);
    else if (this.grounded) this.stepSnow(dt, c);
    else this.stepAir(dt, c);

    this.jumpHeld = c.jump;
    this.collide(dt);
    this.speed = Math.hypot(this.vx, this.vy, this.vz);
    // Never let a stray number ruin a run.
    if (!Number.isFinite(this.x + this.y + this.z + this.speed + this.heading)) this.reset(0, START_D);
  }

  private finishSteer() {
    return clamp(-this.heading * 1.5 - this.vx * 0.04, -0.6, 0.6);
  }

  private stepSnow(dt: number, c: Controls) {
    const s = this.field.sample(this.x, this.z, this.surf);
    let n = this.vx * s.nx + this.vy * s.ny + this.vz * s.nz;
    if (n < 0) { this.vx -= s.nx * n; this.vy -= s.ny * n; this.vz -= s.nz * n; }

    let speed = Math.hypot(this.vx, this.vy, this.vz);
    this.tuck = damp(this.tuck, c.tuck * (1 - 0.6 * c.brake), 7, dt);
    this.brake = damp(this.brake, c.brake, c.brake > this.brake ? 9 : 12, dt);
    // Edges hold on snow; on steep bare rock they skate, and gravity brings the line back down.
    const light = this.contact * (1 - 0.72 * s.rock * smooth(0.82, 0.62, s.ny));

    // --- Steering: edge angle sets a turn radius that grows with speed, like a real sidecut.
    const turnAcc = 27 * (1 - 0.36 * this.tuck) * (1 + 0.42 * this.brake) * lerp(0.55, 1, light);
    let maxRate = Math.min(2.75, turnAcc / Math.max(speed, 4));
    // Holding a turn settles into a hard traverse instead of looping uphill to a stall.
    const pitch = Math.hypot(s.nx, s.nz);
    if (pitch > 0.1) {
      const across = wrapPi(this.heading - Math.atan2(s.nx, -s.nz)) * Math.sign(this.steer);
      maxRate *= 1 - smooth(1.15, 1.75, across) * smooth(0.1, 0.24, pitch) * 0.97;
    }
    this.yawRate = damp(this.yawRate, this.steer * maxRate, 22, dt);
    this.heading += this.yawRate * dt;

    let f = this.forward(s);
    let rx = f[1] * s.nz - f[2] * s.ny, ry = f[2] * s.nx - f[0] * s.nz, rz = f[0] * s.ny - f[1] * s.nx;
    let vf = this.vx * f[0] + this.vy * f[1] + this.vz * f[2];
    let vl = this.vx * rx + this.vy * ry + this.vz * rz;
    if (speed > 0.8) {
      // Skis want to run where the body is going; stronger when the rider is not asking for anything.
      const beta = Math.atan2(vl, vf);
      const align = lerp(5.5, 0.35, sat(Math.abs(this.steer) * 1.4)) * smooth(0.8, 4, speed);
      this.heading += beta * (1 - Math.exp(-align * dt));
      f = this.forward(s);
      rx = f[1] * s.nz - f[2] * s.ny; ry = f[2] * s.nx - f[0] * s.nz; rz = f[0] * s.ny - f[1] * s.nx;
    }
    this.heading = wrapPi(this.heading);

    // --- Gravity along the surface, then a semi-implicit velocity update.
    const gn = G * s.ny;
    this.vx += s.nx * gn * dt; this.vy += (s.ny * gn - G) * dt; this.vz += s.nz * gn * dt;
    vf = this.vx * f[0] + this.vy * f[1] + this.vz * f[2];
    vl = this.vx * rx + this.vy * ry + this.vz * rz;

    // --- Edge grip: redirect sideways momentum forward while the edge holds, scrub what it cannot.
    const edging = Math.abs(this.steer);
    this.edge = damp(this.edge, edging * light, 14, dt);
    const crust = 1 - s.powder;
    const grip = (12 + 17 * this.edge) * lerp(1, 0.94, crust) * lerp(0.35, 1, light) * (1 - 0.45 * this.brake * (1 - edging));
    const want = vl * (1 - Math.exp(-18 * dt));
    const cut = clamp(want, -grip * dt, grip * dt);
    const vl2 = vl - cut;
    this.slip = Math.atan2(vl, Math.abs(vf) + V_EPS);
    const keep = smooth(1.0, 0.3, Math.abs(this.slip)) * 0.985 * (1 - 0.7 * this.brake);
    const vf2 = Math.sqrt(vf * vf + keep * Math.max(0, vl * vl - vl2 * vl2)) * (vf < 0 ? -1 : 1);
    this.vx += f[0] * (vf2 - vf) - rx * cut;
    this.vy += f[1] * (vf2 - vf) - ry * cut;
    this.vz += f[2] * (vf2 - vf) - rz * cut;
    this.latG = damp(this.latG, (this.yawRate * speed) / G, 12, dt);

    // --- Resistance.
    speed = Math.hypot(this.vx, this.vy, this.vz);
    const mu = 0.03 + 0.03 * s.powder + 0.22 * s.rock;
    const air = lerp(0.0057, 0.0036, this.tuck) + 0.0008 * s.powder;
    let dec = mu * G * s.ny + air * speed * speed + this.edge * this.edge * 0.5;
    dec += this.brake * (3.2 + 6.2 * smooth(0, 7, speed)) * (0.72 + 0.28 * s.powder);
    if (this.autoStop) dec += 1.2 + 0.05 * speed;
    // Comfortable ceiling: the mountain gets fast, never unreadable.
    if (speed > 34) dec += (speed - 34) * 1.4;
    const k = speed > V_EPS ? Math.max(0, speed - dec * dt) / speed : 0;
    this.vx *= k; this.vy *= k; this.vz *= k;

    // --- Poling off the line and across flats so nobody is ever stuck.
    if (speed < 6.5 && c.brake < 0.2 && !this.autoStop) {
      const push = (c.tuck > 0.1 ? 4.6 : 1.5) * (1 - speed / 6.5);
      this.vx += f[0] * push * dt; this.vy += f[1] * push * dt; this.vz += f[2] * push * dt;
    }

    // --- Linked carves return energy: hold a clean edge, then roll to the other.
    const sg = this.steer > 0.3 ? 1 : this.steer < -0.3 ? -1 : 0;
    if (sg && sg === this.carveSign) {
      if (Math.abs(this.slip) < 0.42 && speed > 9 && c.brake < 0.2) this.carveEnergy = Math.min(1, this.carveEnergy + dt * 1.15);
    } else if (sg) {
      if (this.carveEnergy > 0.35) {
        const boost = this.carveEnergy * 1.25;
        this.vx += f[0] * boost; this.vy += f[1] * boost; this.vz += f[2] * boost;
        this.events.push({ type: 'carve', energy: this.carveEnergy });
      }
      this.carveEnergy = 0;
      this.carveSign = sg;
    }
    if (c.steer) this.skidSide = Math.sign(c.steer);

    // --- Loading and popping.
    if (c.jump) this.crouch = Math.min(1, this.crouch + dt * 2.6);
    if (!c.jump && this.jumpHeld) this.jumpBuffer = 0.14;
    this.jumpBuffer -= dt;
    if (this.jumpBuffer > 0) { this.pop(s); this.drift(dt); return; }
    if (!c.jump) this.crouch = damp(this.crouch, 0, 9, dt);

    // --- Move and resolve contact.
    this.x += this.vx * dt; this.y += this.vy * dt; this.z += this.vz * dt;
    const q = this.field.sample(this.x, this.z, this.s2);
    this.gap = this.y - q.h;
    n = this.vx * q.nx + this.vy * q.ny + this.vz * q.nz;
    let press = 0;
    if (this.gap <= 0 || (this.gap < 0.03 && n < 0.55)) {
      // The small tolerance is ski flex: contact should never flicker over texture in the snow.
      this.y = q.h;
      this.gap = 0;
      if (n < 0) {
        press = -n / dt;
        this.vx -= q.nx * n; this.vy -= q.ny * n; this.vz -= q.nz * n;
        // Compressions turn into speed rather than stealing it.
        const now = Math.hypot(this.vx, this.vy, this.vz);
        if (now > V_EPS) {
          const want2 = Math.sqrt(now * now + n * n * 0.9) / now;
          this.vx *= want2; this.vy *= want2; this.vz *= want2;
        }
      }
      this.lightTime = 0;
      this.contact = damp(this.contact, 1, 22, dt);
    } else {
      // Legs extend to follow the snow through small dips before we call it air.
      this.lightTime += dt;
      this.contact = damp(this.contact, 0.25, 14, dt);
      this.vy -= 2.2 * dt;
      if (this.gap > 0.26 || (this.lightTime > 0.3 && this.gap > 0.12)) {
        this.grounded = false;
        this.coyote = 0.16;
        this.beginAir();
        this.events.push({ type: 'takeoff', speed });
      }
    }
    this.load = damp(this.load, clamp(q.ny + press / G, 0, 5), 13, dt);
    this.easeNormal(q, 14, dt);
  }

  private easeNormal(s: Surface, k: number, dt: number) {
    this.nx = damp(this.nx, s.nx, k, dt); this.ny = damp(this.ny, s.ny, k, dt); this.nz = damp(this.nz, s.nz, k, dt);
    const l = 1 / Math.hypot(this.nx, this.ny, this.nz);
    this.nx *= l; this.ny *= l; this.nz *= l;
  }

  private pop(s: Surface) {
    const p = 2.7 + 2.9 * this.crouch;
    this.vx += s.nx * p * 0.55; this.vy += (s.ny * 0.55 + 0.5) * p; this.vz += s.nz * p * 0.55;
    this.events.push({ type: 'jump', power: this.crouch });
    if (this.grounded) this.beginAir();
    this.grounded = false;
    this.crouch = 0; this.jumpBuffer = 0; this.coyote = 0;
    this.y += 0.02;
  }

  private drift(dt: number) { this.x += this.vx * dt; this.y += this.vy * dt; this.z += this.vz * dt; }

  private beginAir() {
    this.airTime = 0; this.spin = 0; this.flip = 0; this.flipRate = 0;
    this.spinRate = this.yawRate * 0.25;
    this.grabTime = 0; this.grabbing = false; this.grabArmed = false;
    this.flipArmed = 0;
    this.predictClock = 0;
    this.landIn = 1;
    this.contact = 0;
  }

  private stepAir(dt: number, c: Controls) {
    this.airTime += dt;
    this.coyote -= dt;
    this.load = damp(this.load, 0, 9, dt);
    this.latG = damp(this.latG, 0, 5, dt);
    this.edge = damp(this.edge, 0, 9, dt);
    this.tuck = damp(this.tuck, 0, 6, dt);
    this.brake = damp(this.brake, 0, 6, dt);
    this.slip = 0;

    // Late pops still count: forgiving at the lip.
    if (c.jump && this.coyote > 0) this.crouch = Math.min(1, this.crouch + dt * 2.6);
    if (!c.jump && this.jumpHeld && this.coyote > 0) {
      const t = this.airTime;
      this.pop(this.surf);
      this.airTime = t;
      this.drift(dt);
      return;
    }

    if ((this.predictClock -= dt) <= 0) { this.predict(); this.predictClock = 0.05; }

    // --- Spin. Small hops ignore the stick so a carve across a roller lands straight.
    const authority = smooth(0.12, 0.38, this.airTime) * smooth(0.12, 0.4, this.landIn + this.airTime * 0.2);
    const wantSpin = c.steer * 6.0 * authority;
    if (Math.abs(c.steer) > 0.1) this.spinRate = damp(this.spinRate, wantSpin, 7, dt);
    else {
      // Hands off: settle on whichever half-turn is closest.
      const goal = Math.round((this.spin + this.spinRate * 0.12) / Math.PI) * Math.PI;
      this.spinRate = damp(this.spinRate, clamp((goal - this.spin) * 7, -6.5, 6.5), 10, dt);
    }
    this.spin += this.spinRate * dt;

    // --- Flips need a fresh press in the air, so holding a tuck off a lip never surprises anyone.
    const ask = c.tuck > 0.5 ? 1 : c.brake > 0.5 ? -1 : 0;
    if (ask === 0) this.flipArmed = 1;
    const flipping = this.flipArmed === 1 && ask !== 0 && this.airTime > 0.1;
    const turns = this.flip / TAU;
    if (flipping && (this.landIn > 0.34 || Math.abs(turns - Math.round(turns)) > 0.2)) {
      this.flipRate = damp(this.flipRate, ask * 6.4, 8, dt);
    } else {
      // Assist: finish the rotation if past halfway, unwind it if not.
      const goal = Math.round((this.flip + this.flipRate * 0.22) / TAU) * TAU;
      this.flipRate = damp(this.flipRate, clamp((goal - this.flip) * 6.5, -8, 8), 12, dt);
    }
    this.flip += this.flipRate * dt;

    if (!c.jump) this.grabArmed = true;
    this.grabbing = this.grabArmed && c.jump && this.landIn > 0.16;
    if (this.grabbing) this.grabTime += dt;
    if (this.coyote <= 0) this.crouch = damp(this.crouch, this.grabbing ? 1 : 0, 8, dt);

    // --- Ballistics with a touch of hang and a little body-English to line up landings.
    const rx = Math.cos(this.heading), rz = Math.sin(this.heading);
    const nudge = c.steer * 1.8 * dt;
    this.vx += rx * nudge; this.vz += rz * nudge;
    this.vy -= G * 0.93 * dt;
    const sp = Math.hypot(this.vx, this.vy, this.vz);
    const k = 1 - 0.0019 * sp * dt;
    this.vx *= k; this.vy *= k; this.vz *= k;
    this.x += this.vx * dt; this.y += this.vy * dt; this.z += this.vz * dt;

    const s = this.field.sample(this.x, this.z, this.s2);
    this.gap = this.y - s.h;
    // Match the skis to the landing as it approaches.
    const L = this.field.sample(this.landX, this.landZ, this.surf);
    this.easeNormal(L, lerp(6, 1.6, sat(this.landIn / 1.2)), dt);
    if (this.gap <= 0) this.land(s);
  }

  private predict() {
    let x = this.x, y = this.y, z = this.z, vy = this.vy;
    const h = 0.04;
    let t = 0;
    for (; t < 6; t += h) {
      vy -= G * 0.93 * h;
      x += this.vx * h; y += vy * h; z += this.vz * h;
      if (y <= this.field.heightAt(x, z)) break;
    }
    this.landIn = t;
    this.landX = x; this.landY = y; this.landZ = z;
  }

  private land(s: Surface) {
    const n = Math.min(0, this.vx * s.nx + this.vy * s.ny + this.vz * s.nz);
    const impact = -n;
    const speed0 = Math.hypot(this.vx, this.vy, this.vz);
    this.y = s.h;
    this.vx -= s.nx * n; this.vy -= s.ny * n; this.vz -= s.nz * n;
    // Transition assist: a smooth landing keeps most of the fall as speed.
    let now = Math.hypot(this.vx, this.vy, this.vz);
    const want = Math.min(speed0, Math.sqrt(now * now + n * n * 0.35)) * (1 - 0.18 * smooth(8, 18, impact));
    if (now > 0.5) { const k = want / now; this.vx *= k; this.vy *= k; this.vz *= k; now = want; }

    const flipErr = Math.abs(this.flip - Math.round(this.flip / TAU) * TAU);
    const half = Math.round(this.spin / Math.PI);
    const spinErr = Math.abs(this.spin - half * Math.PI);
    const flips = Math.round(this.flip / TAU);
    const spin = half * 180;
    const limit = lerp(15.5, 21, s.powder);
    const bad = flipErr > 1.35 || impact > limit;
    const clean = sat(1 - impact / limit) * sat(1 - spinErr / 1.6) * sat(1 - flipErr / 1.5);
    this.events.push({ type: 'land', impact, air: this.airTime, spin, flips, grab: this.grabTime, clean, speed: now });
    this.grounded = true;
    this.contact = 1;
    this.lightTime = 0;
    this.grabbing = false;
    this.load = clamp(1 + impact * 0.42, 1, 5);
    // Skis come back to the direction of travel; landing switch reverts by itself.
    if (now > 1.5) this.heading = Math.atan2(this.vx, -this.vz);
    this.yawRate = 0;
    this.spinRate = 0;
    if (bad && this.invuln <= 0) this.beginTumble(impact);
    else if (spinErr > 0.7 || flipErr > 0.8 || impact > limit * 0.75) {
      this.wobble = 1;
      this.vx *= 0.9; this.vy *= 0.9; this.vz *= 0.9;
    }
    this.flip = 0;
    this.spin = 0;
  }

  private beginTumble(force: number) {
    this.tumble = 1.15;
    this.tumbleSpin = 0;
    this.carveEnergy = 0;
    this.crouch = 0;
    this.events.push({ type: 'tumble', force });
  }

  /** A fall is a short powder explosion that keeps sliding downhill, then you are back on your feet. */
  private stepTumble(dt: number) {
    this.tumble -= dt;
    const s = this.field.sample(this.x, this.z, this.surf);
    this.gap = this.y - s.h;
    this.steer = 0;
    this.edge = damp(this.edge, 0, 8, dt);
    this.brake = damp(this.brake, 0, 8, dt);
    this.tuck = damp(this.tuck, 0, 8, dt);
    this.latG = damp(this.latG, 0, 8, dt);
    this.vy -= G * dt;
    if (this.gap <= 0.02) {
      const n = this.vx * s.nx + this.vy * s.ny + this.vz * s.nz;
      if (n < 0) { this.vx -= s.nx * n; this.vy -= s.ny * n; this.vz -= s.nz * n; }
      const sp = Math.hypot(this.vx, this.vy, this.vz);
      const dec = sp > 8 ? 13 : 3;
      const k = Math.max(0, sp - dec * dt) / Math.max(sp, V_EPS);
      this.vx *= k; this.vy *= k; this.vz *= k;
    }
    this.x += this.vx * dt; this.y += this.vy * dt; this.z += this.vz * dt;
    const h = this.field.heightAt(this.x, this.z);
    if (this.y < h) this.y = h;
    const sp = Math.hypot(this.vx, this.vz);
    this.tumbleSpin += (3 + sp * 0.42) * dt * sat(this.tumble * 1.6);
    if (sp > 1) this.heading += wrapPi(Math.atan2(this.vx, -this.vz) - this.heading) * (1 - Math.exp(-6 * dt));
    this.easeNormal(s, 9, dt);
    if (this.tumble <= 0) {
      this.tumble = 0;
      this.grounded = true;
      this.contact = 1;
      this.invuln = 1.4;
      // Stand up already moving, pointed down the hill.
      const fall = Math.atan2(s.nx, -s.nz);
      if (sp < 3) this.heading = fall;
      const f = this.forward(s);
      const v = Math.max(5.5, Math.min(sp, 14));
      this.vx = f[0] * v; this.vy = f[1] * v; this.vz = f[2] * v;
      this.events.push({ type: 'recover' });
    }
  }

  private collide(dt: number) {
    const speed = Math.hypot(this.vx, this.vz);
    const list = this.obstacles.near(this.x, this.z, 9, this.nearBuf);
    const ux = speed > 1 ? this.vx / speed : 0, uz = speed > 1 ? this.vz / speed : -1;
    let nudge = 0;
    for (const o of list) {
      if (this.y > o.top) continue;
      const dx = o.x - this.x, dz = o.z - this.z;
      const along = dx * ux + dz * uz;
      const side = dx * -uz + dz * ux; // + = obstacle on the right
      const R = o.r + 0.28;
      const dist = Math.hypot(dx, dz);

      // Barely perceptible help threading gaps the rider was already aiming for.
      if (this.grounded && !this.tumble && along > 0 && along < speed * 0.5 && Math.abs(side) < R + 0.55 && o.kind !== 'cabin') {
        nudge -= (side >= 0 ? 1 : -1) * (1 - Math.abs(side) / (R + 0.55)) * (1 - along / (speed * 0.5 + 0.01));
      }
      if (o.kind !== 'cabin' && !this.tumble && speed > 11) {
        const prev = this.tracked.get(o.id);
        if (dist < R + 1.25) {
          if (prev !== undefined && prev > 0 && along <= 0 && this.invuln <= 0) this.events.push({ type: 'near', speed });
          this.tracked.set(o.id, along);
        } else if (prev !== undefined) this.tracked.delete(o.id);
      }
      if (dist >= R) continue;

      const nx = dist > 1e-3 ? -dx / dist : -uz, nz = dist > 1e-3 ? -dz / dist : ux;
      this.x += nx * (R - dist); this.z += nz * (R - dist);
      if (this.grounded || this.tumble) {
        const h = this.field.heightAt(this.x, this.z);
        if (this.grounded || this.y < h) this.y = h;
      }
      const closing = -(this.vx * nx + this.vz * nz);
      this.tracked.delete(o.id);
      if (closing <= 0) continue;
      const head = closing / Math.max(speed, 0.1);
      this.vx += nx * closing * 1.12; this.vz += nz * closing * 1.12;
      // Always slide around, never dead-stop: flow survives a mistake.
      const tx = -nz, tz = nx;
      const way = (this.vx * tx + this.vz * tz) >= 0 ? 1 : -1;
      const slide = closing * 0.42 * way;
      this.vx += tx * slide; this.vz += tz * slide;
      if (this.tumble || this.invuln > 0) continue;
      if (head > 0.74 && speed > 9.5) {
        this.vx *= 0.62; this.vz *= 0.62;
        this.events.push({ type: 'brush', kind: o.kind, force: 1, x: o.x, z: o.z });
        this.grounded = true;
        this.flip = this.spin = 0;
        this.beginTumble(closing);
      } else {
        const lose = 1 - 0.2 * head;
        this.vx *= lose; this.vz *= lose;
        this.wobble = Math.min(1, 0.35 + head);
        this.invuln = 0.35;
        if (this.grounded) this.heading = Math.atan2(this.vx, -this.vz);
        this.carveEnergy = 0;
        this.events.push({ type: 'brush', kind: o.kind, force: head * sat(speed / 18), x: o.x, z: o.z });
      }
    }
    if (nudge && Math.abs(this.steer) < 0.95) this.heading += clamp(nudge, -1, 1) * 0.55 * dt;

    // --- Soft edges of the world: the arêtes do most of the work, this only finishes the sentence.
    const u = this.x - centerX(this.d);
    const over = Math.abs(u) - 400;
    if (over > 0) this.vx -= Math.sign(u) * Math.min(14, over * 0.35) * dt;
    if (this.d < -24) this.vz -= Math.min(16, (-24 - this.d) * 1.2) * dt;
    if (this.y < 0.5 && this.d > 2600) {
      const k = Math.exp(-5 * dt);
      this.vx *= k; this.vy *= k; this.vz *= k;
      this.vz += (0.5 - this.y) * 30 * dt;
    }
  }
}
