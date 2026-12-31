import { AIR, COURSE, HIT, LAND, PHYS } from '../core/config.ts';
import { clamp, damp, lerp, smoothstep, wrapAngle } from '../core/rng.ts';
import type { ContactKind, FailureReason, SimEvent, SimInput, SnowType } from '../core/types.ts';
import type { GroundSample, HeightField } from '../world/heightfield.ts';
import { lipOffset, type Lip } from '../world/lips.ts';
import type { Spine } from '../world/profile.ts';
import type { Lantern, ObstacleGrid } from '../world/scatter.ts';
import { classifyHit, sweep, type Contact } from './collision.ts';
import { PitchMemory, classifyLanding, predictAir } from './contact.ts';

export interface SimWorld {
  field: HeightField;
  spine: Spine;
  lips: readonly Lip[];
  grid: ObstacleGrid;
  lanterns: readonly Lantern[];
}

export interface SkierState {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  /** Speed along the snow (grounded) or through the air. */
  speed: number;
  /** Ski heading and travel heading. 0 is straight down -Z, positive toward +X. */
  yaw: number;
  velYaw: number;
  yawRate: number;
  edge: number;
  brake: number;
  tuck: number;
  poling: number;
  lean: number;
  grounded: boolean;
  airTime: number;
  airLeft: number;
  airTotal: number;
  popped: boolean;
  nx: number; ny: number; nz: number;
  wobble: number;
  stiff: number;
  tumble: number;
  immune: number;
  spin: number;
  spinRate: number;
  shifty: number;
  grab: number;
  lastImpact: number;
  sinceLanding: number;
  snowMask: number;
  snowType: SnowType;
  progress: number;
  elapsed: number;
  finished: boolean;
  failureCount: number;
  failureReason: FailureReason | null;
  lastContact: ContactKind | null;
  longestAir: number;
  topSpeed: number;
}

const freshState = (): SkierState => ({
  x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, speed: 0, yaw: 0, velYaw: 0, yawRate: 0, edge: 0, brake: 0, tuck: 0,
  poling: 0, lean: 0, grounded: true, airTime: 0, airLeft: 0, airTotal: 0, popped: false, nx: 0, ny: 1, nz: 0,
  wobble: 0, stiff: 0, tumble: 0, immune: 0, spin: 0, spinRate: 0, shifty: 0, grab: 0, lastImpact: 0,
  sinceLanding: 9, snowMask: 0, snowType: 'powder', progress: 0, elapsed: 0, finished: false, failureCount: 0,
  failureReason: null, lastContact: null, longestAir: 0, topSpeed: 0,
});

/** Fixed-step skier. Pure: no renderer, DOM, clock or global randomness. */
export class SkierSim {
  state: SkierState = freshState();
  readonly events: SimEvent[] = [];
  lanternLit: Uint8Array = new Uint8Array(0);
  /** Test-only trunk, so the debug collision check runs the real classification path. */
  virtualTrunk: { x: number; z: number; radius: number } | null = null;
  private world: SimWorld;
  private readonly ground: GroundSample = { h: 0, hx: 0, hz: 0 };
  private readonly pitch = new PitchMemory();
  private readonly contact: Contact = { kind: 'none', index: -1, nx: 0, nz: 0, closing: 0, depth: 0, rock: false };
  private popBuffer = 0;
  private lastBrush = -1;
  private glanceCooldown = 0;
  private wallCooldown = 0;
  private heldInAir = 0;
  private fall = 0;
  /** Whether air steering keeps the flight inside the airtime ceiling. */
  private driftFits = true;
  private spinDone = false;

  constructor(world: SimWorld) {
    this.world = world;
    this.reset(COURSE.startS, 0);
  }

  setWorld(world: SimWorld): void {
    this.world = world;
    this.reset(COURSE.startS, 0);
  }

  /** Places the skier on the clear line at course distance s, already moving at `speed` m/s. */
  reset(s: number, speed: number, lateral = 0): void {
    const st = freshState();
    this.state = st;
    st.x = this.world.spine.x(s) + lateral;
    st.z = -s;
    st.yaw = st.velYaw = this.world.spine.yaw(s);
    st.speed = speed;
    st.progress = clamp(s / COURSE.finish, 0, 1);
    this.events.length = 0;
    this.pitch.clear();
    this.popBuffer = 0;
    this.lastBrush = -1;
    this.glanceCooldown = 0;
    this.wallCooldown = 0;
    this.heldInAir = 0;
    this.fall = 0;
    this.spinDone = false;
    this.virtualTrunk = null;
    this.lanternLit = new Uint8Array(this.world.lanterns.length);
    this.settle();
  }

  private settle(): void {
    const st = this.state;
    const g = this.world.field.sample(st.x, st.z, this.ground);
    st.y = g.h;
    this.setNormal(g);
    this.setGroundVelocity(g);
    st.snowMask = this.world.field.snowMask(st.x, st.z);
    st.snowType = this.world.field.snowType(st.x, st.z);
  }

  private setNormal(g: GroundSample): void {
    const st = this.state;
    const inv = 1 / Math.sqrt(1 + g.hx * g.hx + g.hz * g.hz);
    st.nx = -g.hx * inv;
    st.ny = inv;
    st.nz = -g.hz * inv;
  }

  private setGroundVelocity(g: GroundSample): void {
    const st = this.state;
    const dx = Math.sin(st.velYaw);
    const dz = -Math.cos(st.velYaw);
    const rise = g.hx * dx + g.hz * dz;
    const flat = st.speed / Math.sqrt(1 + rise * rise);
    st.vx = dx * flat;
    st.vz = dz * flat;
    st.vy = rise * flat;
  }

  step(input: SimInput): void {
    const dt = PHYS.step;
    const st = this.state;
    if (input.popPressed) this.popBuffer = AIR.popBuffer;
    else this.popBuffer = Math.max(0, this.popBuffer - dt);
    st.wobble = Math.max(0, st.wobble - dt);
    st.stiff = Math.max(0, st.stiff - dt);
    st.immune = Math.max(0, st.immune - dt);
    st.sinceLanding += dt;
    this.glanceCooldown = Math.max(0, this.glanceCooldown - dt);
    this.wallCooldown = Math.max(0, this.wallCooldown - dt);

    const x0 = st.x;
    const z0 = st.z;
    if (st.tumble > 0) this.stepTumble(dt);
    else if (st.grounded) this.stepGround(input, dt);
    else this.stepAir(input, dt);

    this.collide(x0, z0);
    this.rockWall(dt);
    this.checkLanterns();

    const s = -st.z;
    if (!st.finished) {
      st.elapsed += dt;
      st.progress = Math.max(st.progress, clamp(s / COURSE.finish, 0, 1));
      st.topSpeed = Math.max(st.topSpeed, st.speed);
      if (s >= COURSE.finish && st.grounded && st.tumble <= 0) {
        st.finished = true;
        st.progress = 1;
        this.events.push({ type: 'finish' });
      }
    }
  }

  private stepGround(input: SimInput, dt: number): void {
    const st = this.state;
    const { field, spine } = this.world;
    const s = -st.z;
    const g = field.sample(st.x, st.z, this.ground);
    this.setNormal(g);
    st.airTime = 0;
    st.snowMask = field.snowMask(st.x, st.z);
    st.snowType = field.snowType(st.x, st.z);

    if (this.popBuffer > 0 && !st.finished) {
      this.pop(g);
      return;
    }

    const steer = st.finished ? 0 : input.steer;
    const braking = input.brake || st.finished;
    const tucking = input.tuck && !braking && !st.finished;
    st.brake += ((braking ? 1 : 0) - st.brake) * damp(braking ? 14 : 9, dt);
    st.tuck += ((tucking ? 1 : 0) - st.tuck) * damp(9, dt);

    const tau = steer !== 0 ? PHYS.edgeOn : PHYS.edgeOff;
    st.edge += (steer - st.edge) * damp(1 / tau, dt);
    if (Math.abs(st.edge) < 0.002) st.edge = 0;

    let authority = lerp(1, PHYS.tuckSteer, st.tuck);
    if (st.wobble > 0) authority *= 0.8;
    if (st.stiff > 0) authority *= LAND.stiffSteer;

    const v = st.speed;
    const course = spine.yaw(s);
    const rel = wrapAngle(st.yaw - course);
    const aLat = lerp(PHYS.aLat, PHYS.aLatBrake, st.brake);
    let rate = st.edge * authority * Math.min(PHYS.maxYawRate, aLat / Math.max(v, 1));
    if (rate * rel > 0) rate *= 1 - smoothstep(PHYS.headingFadeStart, PHYS.headingMax, Math.abs(rel));

    // Banks lead the skis back toward the line, like the wall of a natural quarter-pipe.
    const d = st.x - spine.x(s);
    const side = Math.sign(d);
    const past = Math.abs(d) - spine.bankStart(s);
    const tight = spine.confinement(s);
    if (past > 0) {
      // Holding the turn into the bank fades out with height, so the wall always wins gently.
      if (rate * side > 0) rate *= 1 - smoothstep(lerp(6, 0, tight), lerp(34, 5, tight), past);
      const strength = PHYS.bankSteer * (smoothstep(0, lerp(22, 4, tight), past) + smoothstep(lerp(34, 4, tight), lerp(70, 12, tight), past));
      const outward = rel * side + 0.3 + spine.convergence(s);
      if (outward > 0) rate -= side * strength * clamp(outward * 2, 0, 1);
    }

    // Releasing the keys gently squares up; crawling eases to the fall line so nobody ever stalls.
    if (steer === 0 && !braking) rate -= rel * PHYS.selfCentre;
    const fall = course + clamp(wrapAngle(Math.atan2(-g.hx, g.hz) - course), -1.1, 1.1);
    if (v < PHYS.assistSpeed && !braking) {
      rate += wrapAngle(fall - st.yaw) * PHYS.assistRate * (1 - 0.5 * Math.abs(steer));
    }
    // Climbing a bank on fading momentum: let the tips drop back down the hill before the skis stop.
    const climb = g.hx * Math.sin(st.yaw) - g.hz * Math.cos(st.yaw) + 0.12;
    if (climb > 0 && !braking) {
      const urge = smoothstep(0, 0.22, climb) * (1 - smoothstep(6, 13, v));
      rate = lerp(rate, wrapAngle(fall - st.yaw) * 2.6, urge);
    }
    st.yawRate = rate;
    st.yaw = course + clamp(wrapAngle(st.yaw + rate * dt - course), -PHYS.headingMax, PHYS.headingMax);

    const grip = st.snowMask > 0.72 ? PHYS.gripIce : lerp(PHYS.gripPowder, PHYS.gripPack, smoothstep(0.15, 0.5, st.snowMask));
    const slip = wrapAngle(st.yaw - st.velYaw);
    st.velYaw += slip * damp(v < 3 ? 14 : grip, dt);

    const dirX = Math.sin(st.velYaw);
    const dirZ = -Math.cos(st.velYaw);
    const rise = g.hx * dirX + g.hz * dirZ;
    const cos = 1 / Math.sqrt(1 + rise * rise);
    const drag = lerp(PHYS.dragUpright, PHYS.dragTuck, st.tuck);
    const pushing = !braking && v < PHYS.poleSpeed;
    st.poling += ((pushing ? 1 : 0) - st.poling) * damp(10, dt);
    let a = -PHYS.gravity * rise * cos + (pushing ? PHYS.polePush : 0);
    let resist = PHYS.mu * PHYS.gravity * st.ny + drag * v * v + PHYS.carveCost * st.edge * st.edge * (v / 20);
    if (v > PHYS.softCapSpeed) resist += PHYS.softCapGain * (v - PHYS.softCapSpeed) ** 2;
    resist += PHYS.brake * st.brake;
    // The shore apron ends well before the water, whatever speed the player brings.
    if (st.finished) resist += 1.5 + smoothstep(COURSE.finish + 18, COURSE.shore - 6, s) * 14;
    if (v < 0.4 && braking && resist > Math.abs(a)) a = 0;
    st.speed = Math.max(0, v + (a - (v > 0 || a > resist ? resist : a)) * dt);
    if (st.speed === 0 && !braking && a > 0) st.speed = a * dt;

    const lean = Math.atan((st.speed * st.yawRate) / PHYS.gravity) * PHYS.leanFactor;
    st.lean += (lean - st.lean) * damp(22, dt);

    this.pitch.push(g);
    const recent = this.pitch.steepest(dirX, dirZ);
    if (st.speed > AIR.minSpeed && recent > rise) {
      const launch = Math.atan(recent);
      const separation = st.speed * Math.sin(launch - Math.atan(rise));
      // Skis across the hill soak up a lip, so braking always keeps contact and keeps slowing.
      if (separation > AIR.minSeparation + st.brake * AIR.brakeAbsorb) {
        let vh = st.speed * Math.cos(launch);
        let vy = st.speed * Math.sin(launch);
        let air = predictAir(field, st.x, st.y, st.z, dirX * vh, vy, dirZ * vh);
        // Off the very biggest edges the legs absorb part of the kick, so the flight stays landable.
        for (let i = 1; i <= 8 && air > AIR.maxPlanned; i++) {
          const angle = lerp(launch, Math.atan(rise), i / 8);
          vh = st.speed * Math.cos(angle);
          vy = st.speed * Math.sin(angle);
          air = predictAir(field, st.x, st.y, st.z, dirX * vh, vy, dirZ * vh);
        }
        if (air >= AIR.minPredicted) {
          st.vx = dirX * vh;
          st.vy = vy;
          st.vz = dirZ * vh;
          this.leave(false, false, air);
          return;
        }
      }
    }

    const flat = st.speed * cos * dt;
    st.x += dirX * flat;
    st.z += dirZ * flat;
    field.sample(st.x, st.z, g);
    st.y = g.h;
    this.setGroundVelocity(g);
  }

  private pop(g: GroundSample): void {
    const st = this.state;
    const { field, lips, spine } = this.world;
    this.popBuffer = 0;
    const dirX = Math.sin(st.velYaw);
    const dirZ = -Math.cos(st.velYaw);
    this.pitch.push(g);
    const recent = this.pitch.steepest(dirX, dirZ);
    const rise = Math.max(recent, g.hx * dirX + g.hz * dirZ);
    const cos = 1 / Math.sqrt(1 + rise * rise);
    st.vx = dirX * st.speed * cos;
    st.vz = dirZ * st.speed * cos;
    st.vy = rise * st.speed * cos;
    const alongV = Math.max(1, -st.vz);
    const t = -lipOffset(lips, spine, st.x, -st.z) / alongV;
    const clean = t < AIR.lipBefore && t > -AIR.lipAfter;
    const air = this.impulse(AIR.pop * (clean ? AIR.cleanPop : 1), field);
    this.leave(true, clean, air);
  }

  /** Adds a jump along the snow normal, trimmed so no combination exceeds the airtime ceiling. */
  private impulse(power: number, field: HeightField): number {
    const st = this.state;
    let p = power;
    let air = 0;
    for (let i = 0; i < 6; i++) {
      p = power * (1 - i * 0.19);
      air = predictAir(field, st.x, st.y, st.z, st.vx + st.nx * p, st.vy + st.ny * p, st.vz + st.nz * p);
      if (air <= AIR.maxPlanned) break;
    }
    st.vx += st.nx * p;
    st.vy += st.ny * p;
    st.vz += st.nz * p;
    return air;
  }

  private leave(popped: boolean, clean: boolean, air: number): void {
    const st = this.state;
    st.grounded = false;
    st.airTime = 0;
    st.airLeft = air;
    st.airTotal = air;
    st.popped = popped;
    st.spin = 0;
    st.spinRate = 0;
    st.grab = 0;
    st.poling = 0;
    this.heldInAir = 0;
    this.driftFits = true;
    this.spinDone = false;
    this.pitch.clear();
    this.events.push({ type: 'takeoff', popped, clean });
  }

  private stepAir(input: SimInput, dt: number): void {
    const st = this.state;
    const { field, lips, spine } = this.world;
    st.airTime += dt;

    if (this.popBuffer > 0 && !st.popped && st.airTime < AIR.lipAfter) {
      this.popBuffer = 0;
      const clean = Math.abs(lipOffset(lips, spine, st.x, -st.z)) < 6;
      const air = this.impulse(AIR.pop * (clean ? AIR.cleanPop : 1), field);
      st.popped = true;
      st.airLeft = air;
      st.airTotal = air + st.airTime;
      this.events.push({ type: 'takeoff', popped: true, clean });
    }

    const speed = Math.hypot(st.vx, st.vy, st.vz);
    const drag = PHYS.dragAir * speed * dt;
    const flat = Math.hypot(st.vx, st.vz) || 1;
    const rx = -st.vz / flat;
    const rz = st.vx / flat;
    // Steering out over a deep drop must not stretch the flight past the ceiling the take-off respected.
    const drift = st.finished || !this.driftFits ? 0 : input.steer * AIR.drift;
    st.vx += -st.vx * drag + rx * drift * dt;
    st.vy += -st.vy * drag - PHYS.gravity * dt;
    st.vz += -st.vz * drag + rz * drift * dt;
    st.x += st.vx * dt;
    st.y += st.vy * dt;
    st.z += st.vz * dt;
    st.speed = Math.hypot(st.vx, st.vy, st.vz);
    st.velYaw = Math.atan2(st.vx, -st.vz);

    if (Math.round(st.airTime / dt) % 6 === 0) {
      st.airLeft = predictAir(field, st.x, st.y, st.z, st.vx, st.vy, st.vz);
      // Checks the flight as it would be after a few more steps of drift, before allowing them.
      const push = input.steer * AIR.drift * dt * 8;
      const steered = predictAir(field, st.x, st.y, st.z, st.vx + rx * push, st.vy, st.vz + rz * push);
      this.driftFits = st.airTime + steered <= AIR.maxPlanned + 0.1;
    } else st.airLeft = Math.max(0, st.airLeft - dt);

    this.airStyle(input, dt);

    const align = st.airLeft < AIR.alignTime ? 14 : 3;
    st.yaw += wrapAngle(st.velYaw - st.yaw) * damp(align, dt);
    st.yawRate = 0;
    st.edge += (input.steer * 0.25 - st.edge) * damp(6, dt);
    st.brake += (0 - st.brake) * damp(6, dt);
    st.tuck += ((input.tuck ? 0.6 : 0) - st.tuck) * damp(6, dt);
    st.lean += (input.steer * 0.12 - st.lean) * damp(5, dt);

    const g = field.sample(st.x, st.z, this.ground);
    if (st.y <= g.h && st.airTime > AIR.ignoreLanding) this.land(g);
    else if (st.y < g.h) st.y = g.h;
  }

  private airStyle(input: SimInput, dt: number): void {
    const st = this.state;
    this.heldInAir = input.popHeld ? this.heldInAir + dt : 0;
    const holding = this.heldInAir >= AIR.grabDelay && st.airLeft > AIR.grabRelease;
    st.grab += ((holding ? 1 : 0) - st.grab) * damp(holding ? 9 : 12, dt);

    const time = st.airLeft - AIR.spinFinish;
    if (holding && input.steer !== 0 && st.spinRate === 0 && !this.spinDone && st.airTotal >= AIR.spinMinAir && time > 0.55) {
      st.spinRate = (Math.sign(input.steer) * Math.PI * 2) / time;
    }
    if (st.spinRate !== 0) {
      // Re-solved every step, so the rotation always completes before the skis touch.
      const left = Math.PI * 2 - Math.abs(st.spin);
      const rate = left / Math.max(dt, time);
      st.spin += Math.sign(st.spinRate) * Math.min(left, Math.max(rate, 1.2) * dt);
      if (Math.abs(st.spin) >= Math.PI * 2 - 1e-4) {
        st.spin = 0;
        st.spinRate = 0;
        this.spinDone = true;
      }
    }
    const shift = holding && st.spinRate === 0 && !this.spinDone ? input.steer * 0.68 : 0;
    st.shifty += (shift - st.shifty) * damp(st.airLeft < AIR.alignTime ? 14 : 7, dt);
  }

  private land(g: GroundSample): void {
    const st = this.state;
    this.setNormal(g);
    const vn = st.vx * st.nx + st.vy * st.ny + st.vz * st.nz;
    const course = this.world.spine.yaw(-st.z);
    const side = Math.sign(st.x - this.world.spine.x(-st.z)) || 1;
    const face = (g.hx * Math.cos(course) + g.hz * Math.sin(course)) * side;
    const across = (st.vx * Math.cos(course) + st.vz * Math.sin(course)) * side;
    // Flying sideways into a rising bank is carried round by the bank. Only the fall itself loads the legs.
    const carried = face > 0.3 && across > 0 ? across * face * st.ny : 0;
    const impact = Math.max(0, -vn - carried);
    const { quality, keep } = classifyLanding(impact);
    const tx = st.vx - vn * st.nx;
    const ty = st.vy - vn * st.ny;
    const tz = st.vz - vn * st.nz;
    const airTime = st.airTime;
    st.y = g.h;
    st.grounded = true;
    st.speed = Math.hypot(tx, ty, tz) * keep;
    st.velYaw = Math.atan2(tx, -tz);
    st.velYaw = course + clamp(wrapAngle(st.velYaw - course), -PHYS.headingMax, PHYS.headingMax);
    st.yaw = st.velYaw;
    st.longestAir = Math.max(st.longestAir, airTime);
    st.lastImpact = impact;
    st.sinceLanding = 0;
    st.airTime = 0;
    st.airLeft = 0;
    st.grab = 0;
    st.spin = 0;
    st.spinRate = 0;
    st.shifty = 0;
    const spun = this.spinDone;
    this.spinDone = false;
    this.pitch.clear();
    this.setGroundVelocity(g);
    if (quality === 'overload') {
      if (st.immune <= 0) this.crash('landing_overload', 0, 0);
      return;
    }
    if (quality === 'veryHeavy') st.stiff = LAND.stiffTime;
    this.events.push({ type: 'land', impact, airTime, quality, spun });
    if (carried > 4 && this.wallCooldown <= 0) this.scrape(side, clamp(carried / 14, 0, 1));
  }

  private collide(x0: number, z0: number): void {
    const st = this.state;
    const c = sweep(this.world.grid, x0, z0, st.x, st.z, st.y, st.vx, st.vz, this.contact);
    if (this.virtualTrunk) this.sweepVirtual(c);
    if (c.kind === 'glance' || c.kind === 'direct') {
      // Dropping onto a boulder can start deep inside its radius, so it is left over a few steps.
      const out = Math.min(HIT.maxPush, c.depth + 0.01);
      st.x += c.nx * out;
      st.z += c.nz * out;
      if (c.kind === 'direct' && st.immune <= 0 && st.tumble <= 0) {
        this.crash(this.virtualTrunk ? 'debug_test' : c.rock ? 'rock_direct' : 'tree_direct', c.nx, c.nz);
      } else {
        this.deflect(c.nx, c.nz, c.closing);
      }
    } else if (c.kind === 'brush' && c.index !== this.lastBrush && st.tumble <= 0) {
      this.lastBrush = c.index;
      if (st.speed > 5) {
        if (!c.rock) this.scrub(1 - HIT.brushLoss);
        if (st.lastContact !== 'direct' || st.immune <= 0) st.lastContact = 'brush';
        this.events.push({ type: 'brush', side: -Math.sign(c.nx) || 1 });
      }
    }
  }

  private sweepVirtual(c: Contact): void {
    const st = this.state;
    const trunk = this.virtualTrunk!;
    const px = st.x - trunk.x;
    const pz = st.z - trunk.z;
    const dist = Math.hypot(px, pz) || 1;
    const r = trunk.radius * HIT.trunkScale + HIT.skier;
    if (dist >= r) return;
    const speed = Math.hypot(st.vx, st.vz) || 1;
    // Square strike: normal opposes travel.
    c.nx = -st.vx / speed;
    c.nz = -st.vz / speed;
    const hit = classifyHit(st.vx, st.vz, c.nx, c.nz);
    c.kind = hit.direct ? 'direct' : 'glance';
    c.closing = hit.closing;
    c.depth = r - dist;
    c.rock = false;
  }

  private scrub(keep: number): void {
    const st = this.state;
    st.speed *= keep;
    st.vx *= keep;
    st.vz *= keep;
    if (st.grounded) st.vy *= keep;
  }

  /** Slide along whatever was touched. Costs speed once, never control. */
  private deflect(nx: number, nz: number, closing: number): void {
    const st = this.state;
    const speed = Math.hypot(st.vx, st.vz);
    let tx = -nz;
    let tz = nx;
    let along = st.vx * tx + st.vz * tz;
    if (Math.abs(along) < speed * 0.2) {
      // Nearly square but slow: pick the side that leads back to the clear line.
      along = tx * (this.world.spine.x(-st.z + 25) - st.x) - tz * 25 >= 0 ? 1 : -1;
    }
    if (along < 0) {
      tx = -tx;
      tz = -tz;
    }
    const yaw = Math.atan2(tx + nx * 0.18, -(tz + nz * 0.18));
    const course = this.world.spine.yaw(-st.z);
    const safe = course + clamp(wrapAngle(yaw - course), -PHYS.headingMax, PHYS.headingMax);
    st.velYaw = safe;
    if (st.grounded) st.yaw += wrapAngle(safe - st.yaw) * 0.6;
    if (this.glanceCooldown <= 0 && st.immune <= 0 && st.tumble <= 0 && closing > 0.6) {
      const strength = clamp(closing / HIT.directSpeed, 0, 1);
      this.scrub(1 - lerp(HIT.glanceLossMin, HIT.glanceLossMax, strength));
      st.wobble = HIT.wobble;
      st.lastContact = 'glance';
      this.glanceCooldown = 0.6;
      this.events.push({ type: 'glance', side: -Math.sign(nx) || 1, strength });
    }
    const flat = Math.hypot(st.vx, st.vz);
    st.vx = Math.sin(st.velYaw) * flat;
    st.vz = -Math.cos(st.velYaw) * flat;
  }

  /**
   * Visible rock sides of Renna. Contact only turns the velocity along the face over a few frames; it
   * never moves the skier, so entering wide is a scrape down the wall and not a correction.
   */
  private rockWall(dt: number): void {
    const st = this.state;
    const { spine, field } = this.world;
    const s = -st.z;
    const tight = spine.confinement(s);
    if (tight <= 0 || !st.grounded || st.tumble > 0) return;
    const course = spine.yaw(s);
    const side = Math.sign(st.x - spine.x(s)) || 1;
    const g = field.sample(st.x, st.z, this.ground);
    const face = (g.hx * Math.cos(course) + g.hz * Math.sin(course)) * side;
    const grip = tight * smoothstep(0.75, 1.15, face);
    const out = wrapAngle(st.velYaw - course) * side;
    if (grip <= 0 || out <= 0) return;
    const closing = Math.sin(out) * st.speed;
    const turn = wrapAngle(course - side * 0.12 - st.velYaw) * damp(9 * grip, dt);
    st.velYaw += turn;
    st.yaw += wrapAngle(st.velYaw - st.yaw) * damp(12 * grip, dt);
    this.setGroundVelocity(g);
    if (closing > 3 && this.wallCooldown <= 0) this.scrape(side, clamp(closing / 14, 0, 1));
  }

  private scrape(side: number, strength: number): void {
    const st = this.state;
    this.scrub(1 - 0.22 * strength);
    st.wobble = HIT.wobble;
    st.lastContact = 'glance';
    this.wallCooldown = 0.8;
    this.events.push({ type: 'glance', side, strength });
  }

  private crash(reason: FailureReason, nx: number, nz: number): void {
    const st = this.state;
    this.fall = st.grounded ? 0 : Math.max(0, -st.vy);
    st.failureCount++;
    st.failureReason = reason;
    st.lastContact = 'direct';
    st.tumble = HIT.tumbleLock;
    st.immune = HIT.tumbleLock + HIT.immunity;
    st.grounded = true;
    st.speed = Math.max(HIT.recoverSpeed, st.speed * 0.45);
    st.edge = 0;
    st.tuck = 0;
    st.brake = 0;
    st.grab = 0;
    st.spin = 0;
    st.spinRate = 0;
    st.shifty = 0;
    st.lean = 0;
    st.yawRate = 0;
    this.popBuffer = 0;
    if (nx !== 0 || nz !== 0) this.deflect(nx, nz, 0);
    this.events.push({ type: 'tumble', reason });
  }

  private stepTumble(dt: number): void {
    const st = this.state;
    const { field, spine } = this.world;
    st.tumble = Math.max(0, st.tumble - dt);
    // Slide toward the clear line while rolling, so control returns on open snow.
    const s = -st.z;
    const aim = Math.atan2(spine.x(s + 32) - st.x, 32);
    const course = spine.yaw(s);
    const want = course + clamp(wrapAngle(aim - course), -0.9, 0.9);
    st.velYaw += wrapAngle(want - st.velYaw) * damp(3.2, dt);
    st.yaw += wrapAngle(st.velYaw - st.yaw) * damp(8, dt);
    st.speed += (HIT.recoverSpeed - st.speed) * damp(4.5, dt);
    const g = field.sample(st.x, st.z, this.ground);
    this.setGroundVelocity(g);
    st.x += st.vx * dt;
    st.z += st.vz * dt;
    field.sample(st.x, st.z, g);
    this.fall += PHYS.gravity * dt;
    st.y = Math.max(g.h, st.y - this.fall * dt);
    this.setNormal(g);
    if (st.tumble <= 0) {
      st.speed = Math.max(st.speed, HIT.recoverSpeed);
      st.yaw = st.velYaw;
      this.setGroundVelocity(g);
      this.pitch.clear();
      this.events.push({ type: 'recovered' });
      if (st.y > g.h + 0.1) {
        // Struck something high in the air: finish the fall on open snow instead of snapping down.
        st.vy = -this.fall;
        this.leave(false, false, predictAir(field, st.x, st.y, st.z, st.vx, st.vy, st.vz));
      }
    }
  }

  private checkLanterns(): void {
    const st = this.state;
    const { lanterns } = this.world;
    for (let i = 0; i < lanterns.length; i++) {
      if (this.lanternLit[i]) continue;
      const dx = lanterns[i].x - st.x;
      const dz = lanterns[i].z - st.z;
      if (dx * dx + dz * dz < COURSE.lanternRadius * COURSE.lanternRadius) {
        this.lanternLit[i] = 1;
        this.events.push({ type: 'lantern', index: i });
      }
    }
  }
}
