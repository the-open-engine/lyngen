import type { SimEvent, SimEventType } from '../core/Events.ts';
import { clamp, damp, wrapPi } from '../core/math.ts';
import { Colliders, type Hit } from '../physics/Colliders.ts';
import {
  airForces, groundForces, makeBody, moveBody, predictAir, travelAngle, type Body, type SkiInput,
} from '../physics/SkiPhysics.ts';
import { T } from '../physics/tuning.ts';
import { COURSE_LENGTH, S_MAX, ZONES, zoneIndexAt } from '../world/CourseSpec.ts';
import type { WorldData } from '../world/World.ts';

export type Action = 'left' | 'right' | 'tuck' | 'brake' | 'pop';
export type FailureReason = 'tree' | 'rock' | 'structure' | 'overrotation' | 'impact' | 'out_of_bounds' | 'debug';
export type LandingGrade = 'stomp' | 'clean' | 'sketchy' | 'washout';

/** Everything presentation needs, copied once per substep. Presentation never writes it. */
export interface SimSnapshot {
  time: number;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  speed: number;
  heading: number;
  /** Body yaw relative to heading: spins, skids, switch reverts. */
  yawOffset: number;
  flipAngle: number;
  edge: number;
  preload: number;
  grounded: boolean;
  tuck: boolean;
  brake: boolean;
  grab: boolean;
  crashed: boolean;
  crashTime: number;
  finished: boolean;
  airtime: number;
  predictedAir: number;
  height: number;
  nx: number; ny: number; nz: number;
  surface: number;
  load: number;
  slip: number;
  flow: number;
  multiplier: number;
  style: number;
  surge: number;
  wobble: number;
  immune: boolean;
  zone: number;
  progress: number;
}

export interface RunCounts { linkedCarves: number; pops: number; tricks: number; nearMisses: number; glances: number }

export function makeSnapshot(): SimSnapshot {
  return {
    time: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, speed: 0, heading: 0, yawOffset: 0, flipAngle: 0, edge: 0,
    preload: 0, grounded: true, tuck: false, brake: false, grab: false, crashed: false, crashTime: 0, finished: false,
    airtime: 0, predictedAir: 0, height: 0, nx: 0, ny: 1, nz: 0, surface: 0, load: 1, slip: 0, flow: 0, multiplier: 1,
    style: 0, surge: 0, wobble: 0, immune: false, zone: 0, progress: 0,
  };
}

const LINE_BONUS = 600;

/** Skimming along a wall, the skis point this far downhill of travel, radians. */
const WALL_TURN = 0.8;

export class PlayerSim {
  readonly world: WorldData;
  readonly body: Body = makeBody();
  readonly colliders: Colliders;
  prev = makeSnapshot();
  cur = makeSnapshot();
  events: SimEvent[] = [];

  time = 0;
  failures = 0;
  failureReason: FailureReason | null = null;
  lastLanding: string | null = null;
  finished = false;
  counts: RunCounts = { linkedCarves: 0, pops: 0, tricks: 0, nearMisses: 0, glances: 0 };
  splits: number[] = [];
  bestTrick = { label: '', points: 0 };

  private readonly held: Record<Action, boolean> = { left: false, right: false, tuck: false, brake: false, pop: false };
  /** Most recent steer key wins when both are held. */
  private lastSteer: -1 | 1 = 1;
  private readonly input: SkiInput = { steer: 0, tuck: false, brake: false, brakeTime: 0, flow: 0, thrust: 0 };
  private readonly impact = { impact: 0 };

  private flow = 0;
  private flowHold = 0;
  private style = 0;
  private surgeLeft = 0;
  private surgeRate = 0;
  private preload = 0;
  private charging = false;
  private popQueued = 0;
  private popStrength = 0;
  private coyote = 0;
  private lipEdge = -1;

  private airtime = 0;
  private predicted = 0;
  private sincePredict = 0;
  private steerHold = 0;
  /** Hold time that turns steering into a spin: longer for a carve carried off a lip. */
  private spinAfter: number = T.spinHold;
  private sinceSteer = 0;
  private yaw = 0;
  private yawRate = 0;
  private spun = 0;
  private flipLeft = 0;
  private flipAngle = 0;
  private flipQueued = 0;
  /** Air a pop would find on flat snow; 0 for launches the terrain gave. */
  private flatAir = 0;
  private lipLaunch = false;
  /** Trick -> repeats still remembered, and when that was last updated. */
  private readonly stale = new Map<string, { count: number; time: number }>();
  private grabTime = 0;
  private grabS = false;

  private carveSign = 0;
  private carveTime = 0;
  private carveSweep = 0;
  private readySign = 0;
  private readyTime = 0;
  private chain = 0;
  private chainLeft = 0;

  private lastContact = 9;
  private lastNear = 9;
  private lastBranch = 9;
  private immune = 0;
  private wobble = 0;
  private crashed = false;
  private crashTime = 0;
  private crashSpeed = 0;
  /** The crash was into a cabin front, so the tumble runs along it. */
  private crashWall = false;
  private crashHeading = 0;
  private finishTime = 0;
  private zone = 0;
  private progress = 0;
  private gateAt: number[] = [];

  constructor(world: WorldData) {
    this.world = world;
    this.colliders = new Colliders(world.colliders);
    this.reset();
  }

  /** Back to the summit. Never rebuilds the world. Held keys survive so a restart keeps your input. */
  reset(): void {
    this.time = 0;
    this.failures = 0;
    this.failureReason = null;
    this.lastLanding = null;
    this.finished = false;
    this.finishTime = 0;
    this.counts = { linkedCarves: 0, pops: 0, tricks: 0, nearMisses: 0, glances: 0 };
    this.splits = [];
    this.bestTrick = { label: '', points: 0 };
    this.stale.clear();
    this.events = [];
    this.flow = 0;
    this.style = 0;
    this.progress = 0;
    this.zone = 0;
    this.immune = 0;
    this.gateAt = this.world.lines.map(() => 0);
    this.colliders.reset();
    this.place(this.world.anchors.ridge.x, 0, 0);
    this.emit('start', 0, 0);
  }

  /** Practice and tests: drop in at a course position, facing down the safe line unless told otherwise. */
  place(x: number, s: number, speed: number, heading = Math.atan2(this.world.safeX(s + 14) - x, 14)): void {
    const b = this.body;
    b.x = x;
    b.z = -s;
    const g = this.world.hf.sample(b.x, b.z, b.ground);
    b.y = g.h;
    b.heading = heading;
    const dx = Math.sin(heading);
    const dz = -Math.cos(heading);
    const dy = -(dx * g.nx + dz * g.nz) / g.ny;
    const k = speed / Math.hypot(dx, dy, dz);
    b.vx = dx * k;
    b.vy = dy * k;
    b.vz = dz * k;
    b.speed = speed;
    b.edge = 0;
    b.grounded = true;
    b.load = 1;
    b.slip = 0;
    this.crashed = false;
    this.crashTime = 0;
    this.surgeLeft = 0;
    this.preload = 0;
    this.charging = this.held.pop;
    this.popQueued = 0;
    this.coyote = 0;
    this.flipQueued = 0;
    this.wobble = 0;
    this.lastContact = 9;
    this.lastNear = 9;
    this.lastBranch = 9;
    this.clearAir();
    this.yaw = 0;
    this.carveSign = 0;
    this.carveTime = 0;
    this.readyTime = 0;
    this.chainLeft = 0;
    this.zone = zoneIndexAt(s);
    this.progress = Math.max(this.progress, clamp(s / COURSE_LENGTH, 0, 1));
    this.capture(this.cur);
    this.capture(this.prev);
  }

  releaseAll(): void {
    this.held.left = this.held.right = this.held.tuck = this.held.brake = this.held.pop = false;
    this.charging = false;
    this.preload = 0;
  }

  /** Applies one timestamped key edge. Down + up within one step still counts as a tap. */
  key(action: Action, down: boolean): void {
    if (this.held[action] === down) return;
    this.held[action] = down;
    if (this.finished) return;
    if (action === 'left' || action === 'right') {
      const dir = action === 'left' ? -1 : 1;
      if (down) {
        this.lastSteer = dir;
        if (!this.body.grounded) {
          this.steerHold = 0;
          this.spinAfter = T.spinHold;
          if (this.flipLeft <= 0) this.yaw += dir * T.trimYaw * 0.3;
        }
      }
      return;
    }
    if (this.crashed && action !== 'pop') return;
    if (action === 'brake' && down) {
      if (this.body.grounded) this.flipQueued = T.flipBuffer;
      else this.tryFlip();
    } else if (action === 'pop') {
      if (down) {
        this.charging = true;
        this.preload = 0;
      } else if (this.charging) {
        this.charging = false;
        this.popStrength = T.popTap + (T.popFull - T.popTap) * this.preload;
        this.preload = 0;
        if (this.crashed) return;
        if (this.body.grounded || this.coyote > 0) this.pop();
        else this.popQueued = T.popBuffer;
      }
    }
  }

  step(dt: number): void {
    const swap = this.prev;
    this.prev = this.cur;
    this.cur = swap;
    if (!this.finished) this.time += dt;
    this.tickTimers(dt);
    if (this.crashed) this.stepCrash(dt);
    else this.stepSki(dt);
    this.trackCourse();
    this.capture(this.cur);
  }

  private tickTimers(dt: number): void {
    this.lastContact += dt;
    this.lastNear += dt;
    this.lastBranch += dt;
    this.immune = Math.max(0, this.immune - dt);
    this.wobble = Math.max(0, this.wobble - dt);
    this.popQueued = Math.max(0, this.popQueued - dt);
    this.flipQueued = Math.max(0, this.flipQueued - dt);
    this.coyote = Math.max(0, this.coyote - dt);
    this.readyTime = Math.max(0, this.readyTime - dt);
    this.chainLeft = Math.max(0, this.chainLeft - dt);
    if (this.flowHold > 0) this.flowHold -= dt;
    else this.flow = Math.max(0, this.flow - T.flowDecay * dt);
    if (this.charging && this.body.grounded) this.preload = Math.min(1, this.preload + dt / T.preloadTime);
  }

  private stepSki(dt: number): void {
    const b = this.body;
    const inp = this.input;
    const steer = this.steer();
    inp.steer = steer;
    inp.tuck = this.held.tuck && !this.finished;
    inp.brake = b.grounded && (this.held.brake || this.finished);
    inp.brakeTime = inp.brake ? inp.brakeTime + dt : 0;
    inp.flow = this.flow;
    inp.thrust = this.thrust(dt);

    const fromX = b.x;
    const fromZ = b.z;
    if (b.grounded) {
      const h0 = b.heading;
      groundForces(b, inp, dt);
      this.trackCarve(wrapPi(b.heading - h0), dt);
      this.settleYaw(inp, dt);
    } else {
      airForces(b, inp, dt);
      this.stepAir(steer, dt);
    }
    this.trackLip(fromZ, b.z);

    const contact = moveBody(b, this.world.hf, dt, this.impact);
    if (contact === 'left') this.takeOff(false);
    else if (contact === 'touch') this.land(this.impact.impact);
    if (!this.crashed) this.collide(fromX, fromZ);
  }

  private steer(): number {
    if (this.finished) return 0;
    const { left, right } = this.held;
    return left && right ? this.lastSteer : right ? 1 : left ? -1 : 0;
  }

  /** Surges (faded out near the soft cap), start push and a stuck-proof skate. */
  private thrust(dt: number): number {
    const b = this.body;
    let a = 0;
    if (this.surgeLeft > 0) {
      const take = Math.min(this.surgeLeft, this.surgeRate * dt);
      this.surgeLeft -= take;
      const fade = clamp((T.surgeCap - b.speed) / (T.surgeCap - T.surgeFadeStart), 0, 1);
      if (b.grounded) a += (take / dt) * fade;
      else this.addAlongVelocity(take * fade);
    }
    if (this.finished || !b.grounded || this.held.brake) return a;
    if (this.time < T.pushTime + 0.1 && b.speed < T.pushSpeed) a += T.pushSpeed / T.pushTime;
    else if (b.speed < T.skateSpeed) a += (this.held.tuck ? T.skateHard : T.skateEasy) * (1 - 0.4 * (b.speed / T.skateSpeed));
    return a;
  }

  private addAlongVelocity(dv: number): void {
    const b = this.body;
    const v = Math.hypot(b.vx, b.vy, b.vz);
    if (v < 1) return;
    const k = 1 + dv / v;
    b.vx *= k;
    b.vy *= k;
    b.vz *= k;
  }

  // ── Carving ──────────────────────────────────────────────────────────────

  private trackCarve(turn: number, dt: number): void {
    const e = this.body.edge;
    const sign = Math.abs(e) >= T.carveEdge ? Math.sign(e) : 0;
    if (sign !== 0 && sign !== this.carveSign) {
      if (this.readyTime > 0 && this.readySign === -sign) this.rebound(sign);
      else this.emit('edgeSet', this.body.speed, sign);
      this.readyTime = 0;
      this.carveSign = sign;
      this.carveTime = 0;
      this.carveSweep = 0;
    }
    if (sign !== 0) {
      this.carveTime += dt;
      this.carveSweep += Math.abs(turn);
      if (this.carveTime >= T.carveTime && this.carveSweep >= T.carveSweep && !this.input.brake) {
        this.readySign = sign;
        this.readyTime = T.carveLink;
      }
    } else if (Math.abs(e) < 0.2 && this.readyTime <= 0) {
      this.carveSign = 0;
    }
  }

  private rebound(sign: number): void {
    this.counts.linkedCarves++;
    this.chain = this.chainLeft > 0 ? Math.min(T.reboundChain, this.chain + 1) : 0;
    this.chainLeft = T.chainTime;
    const dv = T.reboundBase + T.reboundStep * this.chain;
    this.surge(dv);
    this.addFlow(0.06);
    this.addStyle(45 + 10 * this.chain);
    this.emit('rebound', dv, sign, this.chain > 0 ? `LINKED CARVE  ${this.chain + 1}${this.chain === T.reboundChain ? '+' : ''}` : 'LINKED CARVE');
  }

  // ── Air ──────────────────────────────────────────────────────────────────

  private pop(): void {
    const b = this.body;
    const dt = this.timeToLip();
    const perfect = this.coyote > 0 ? this.lipEdge >= 0 : dt <= T.perfectEarly;
    let impulse = this.popStrength * (perfect ? T.perfectScale : 1);
    const g = b.ground;
    // Push off halfway between the snow normal and straight up.
    const ux = g.nx * 0.5;
    const uy = g.ny * 0.5 + 0.5;
    const uz = g.nz * 0.5;
    const ul = Math.hypot(ux, uy, uz);
    const push = (k: number): void => {
      b.vx += (ux / ul) * k;
      b.vy += (uy / ul) * k;
      b.vz += (uz / ul) * k;
    };
    push(impulse);
    // Lips cap total hang time; the legs absorb the surplus.
    for (let i = 0; i < 6 && impulse > 1 && predictAir(b, this.world.hf) > T.maxAir; i++) {
      push(-impulse * 0.2);
      impulse *= 0.8;
    }
    b.y += 0.02;
    const flatAir = (2 * impulse) / (T.gravity * Math.max(0.5, g.ny));
    const offLip = dt <= T.lipWindow || (this.coyote > 0 && this.lipEdge >= 0);
    this.counts.pops++;
    this.coyote = 0;
    this.popQueued = 0;
    if (b.grounded) {
      b.grounded = false;
      this.takeOff(true);
    } else {
      this.predicted = this.airtime + predictAir(b, this.world.hf);
    }
    this.flatAir = flatAir;
    this.lipLaunch = offLip;
    this.emit('pop', impulse, 0, perfect ? 'PERFECT POP' : '');
    if (perfect) this.addStyle(60);
  }

  private timeToLip(): number {
    const b = this.body;
    const s = -b.z;
    const vs = Math.max(1, -b.vz);
    for (const l of this.world.lips) {
      const t = (l.s - s) / vs;
      if (t >= 0 && t < 0.5 && Math.abs(b.x - l.x) < l.width / 2 + 1) return t;
    }
    return 9;
  }

  /** Remembers which lip was just crossed, so coyote-time pops know they are on one. */
  private trackLip(z0: number, z1: number): void {
    if (this.airtime > T.coyote) this.lipEdge = -1;
    for (const l of this.world.lips) {
      if (-z0 <= l.s && -z1 > l.s && Math.abs(this.body.x - l.x) < l.width / 2 + 1) this.lipEdge = l.id;
    }
  }

  private takeOff(popped: boolean): void {
    this.clearAir();
    this.lipLaunch = !popped && this.lipEdge >= 0;
    this.spinAfter = this.steer() !== 0 ? T.spinCarried : T.spinHold;
    this.coyote = popped ? 0 : T.coyote;
    this.predicted = predictAir(this.body, this.world.hf);
    this.carveSign = 0;
    if (!popped && this.predicted > T.maxAir) {
      // Terrain-only launches above the cap are absorbed by the legs, not by a hidden force in flight.
      for (let i = 0; i < 8 && this.predicted > T.maxAir; i++) {
        this.body.vy -= 0.6;
        this.predicted = predictAir(this.body, this.world.hf);
      }
    }
    if (this.predicted > 0.3) this.emit('takeoff', this.predicted, 0);
    if (this.flipQueued > 0) this.tryFlip();
  }

  private clearAir(): void {
    this.airtime = 0;
    this.flatAir = 0;
    this.lipLaunch = false;
    this.predicted = 0;
    this.sincePredict = 0;
    this.steerHold = 0;
    this.sinceSteer = 0;
    this.yawRate = 0;
    this.spun = 0;
    this.flipLeft = 0;
    this.flipAngle = 0;
    this.grabTime = 0;
    this.grabS = false;
  }

  private tryFlip(): void {
    if (this.flipLeft > 0 || this.flipAngle > 0) return;
    this.flipQueued = 0;
    if (this.predicted - this.airtime >= T.flipMinAir) {
      this.flipLeft = Math.PI * 2;
      this.yawRate = 0;
      this.emit('trickStart', 0, 0, 'BACKFLIP');
    } else {
      this.grabS = true;
    }
  }

  private stepAir(steer: number, dt: number): void {
    this.airtime += dt;
    this.sincePredict += dt;
    if (this.sincePredict >= 0.1) {
      this.sincePredict = 0;
      this.predicted = this.airtime + predictAir(this.body, this.world.hf);
    }
    const remaining = Math.max(0.02, this.predicted - this.airtime);
    if (this.held.tuck || (this.grabS && this.held.brake)) this.grabTime += dt;

    if (this.flipLeft > 0) {
      // One committed rotation, retimed as the predicted landing is refined.
      const window = Math.max(0.03, remaining - (1 - T.flipShare) * this.predicted);
      const turn = Math.min(this.flipLeft, Math.min(T.flipMaxRate, this.flipLeft / window) * dt);
      this.flipLeft -= turn;
      this.flipAngle += turn;
      this.alignYaw(remaining, dt);
      return;
    }
    if (steer !== 0) {
      this.steerHold += dt;
      this.sinceSteer = 0;
      const canSpin = Math.abs(this.spun) > 0.8 || this.predicted > 0.62;
      if (this.steerHold > this.spinAfter && canSpin && remaining > 0.12) {
        this.yawRate += clamp(steer * T.spinRate - this.yawRate, -T.spinAccel * dt, T.spinAccel * dt);
      }
    } else {
      this.sinceSteer += dt;
      this.steerHold = 0;
    }
    const turn = this.yawRate * dt;
    this.yaw += turn;
    this.spun += turn;
    // Last-moment help even while held: turns a near-aligned touchdown into a clean one.
    if (steer !== 0 && remaining < 0.24 && Math.abs(this.landingError()) < 1.05) {
      const k = damp(dt, 0.2);
      const err = this.landingError();
      this.yaw -= err * k + turn * 0.7;
      this.spun -= err * k + turn * 0.7;
    }
    if (steer === 0 && (this.sinceSteer > T.alignAfter || remaining < T.alignAfter)) this.alignYaw(remaining, dt);
  }

  /** Eases the skis to the nearest forward or switch alignment before touchdown. */
  private alignYaw(remaining: number, dt: number): void {
    const err = this.landingError();
    const k = damp(dt, clamp(remaining * 0.35, 0.03, 0.2));
    this.yaw -= err * k;
    this.spun -= err * k;
    this.yawRate -= this.yawRate * damp(dt, 0.08);
  }

  /** Signed angle from the skis to the nearest travel-aligned direction. */
  private landingError(): number {
    const rel = wrapPi(this.body.heading + this.yaw - travelAngle(this.body));
    return Math.abs(rel) > Math.PI / 2 ? wrapPi(rel - Math.PI) : rel;
  }

  private land(impact: number): void {
    const b = this.body;
    const air = this.airtime;
    const travel = travelAngle(b);
    const rel = wrapPi(b.heading + this.yaw - travel);
    const delta = Math.abs(this.landingError());
    const pitchError = this.flipAngle > 0 ? Math.min(this.flipLeft, this.flipAngle) : 0;
    const flipped = this.flipAngle > 0 && pitchError <= T.flipCrash;
    if (b.speed > 2) b.heading = travel;
    this.yaw = rel;

    if (pitchError > T.flipCrash) return this.crash('overrotation', 0, 0, impact);
    if (impact > T.impactCrash) return this.crash('impact', 0, 0, impact);

    if (air > 0.25) this.gradeLanding(air, impact, delta, flipped);
    this.clearAir();
    if (this.popQueued > 0) this.pop();
    else if (this.charging) this.preload = 0;
  }

  private gradeLanding(air: number, impact: number, delta: number, flipped: boolean): void {
    let grade: LandingGrade;
    if (delta <= T.cleanAngle) grade = delta <= T.stompAngle && air >= T.stompAir ? 'stomp' : 'clean';
    else grade = delta <= T.sketchyAngle ? 'sketchy' : 'washout';
    this.lastLanding = grade;
    const good = grade === 'stomp' || grade === 'clean';
    let label = '';
    if (grade === 'sketchy') {
      this.scaleSpeed(0.88);
      this.wobble = 0.3;
      label = 'SKETCHY';
    } else if (grade === 'washout') {
      this.scaleSpeed(0.65);
      this.wobble = 0.5;
      label = 'WASHOUT';
    } else {
      // Speed and flow come from air the mountain gave: a lip, a drop, a roll. Hopping on the flat is only a hop.
      const gift = this.lipLaunch || this.flatAir === 0 ? 1 : clamp((air - this.flatAir) / T.earnedExtra, 0, 1);
      const earned = gift >= 1;
      if (!earned) this.scaleSpeed(1 - ((1 - gift) * T.flatHopLoss * air) / Math.max(this.body.speed, 12));
      else if (grade === 'stomp') {
        this.surge(2.5);
        this.addFlow(0.1 + 0.05 * air);
      } else if (air >= T.cleanAir) {
        this.surge(1.5);
        this.addFlow(0.06 + 0.05 * air);
      }
      label = this.scoreTrick(air, flipped, grade, earned);
    }
    this.emit('landing', impact, good ? 1 : -1, label);
  }

  private scoreTrick(air: number, flipped: boolean, grade: LandingGrade, earned: boolean): string {
    const half = Math.floor((Math.abs(this.spun) + 0.7) / Math.PI);
    const place = earned ? 1 : T.flatTrick;
    const parts: string[] = [];
    let points = air * 120;
    let hopWorth = 1;
    if (!earned) {
      // One clean hop is a small pleasure; the tenth in a row is worth nothing.
      hopWorth = this.freshness('hop');
      points = air * 80 * hopWorth;
      if (hopWorth > 0.2) this.addFlow(0.06 * hopWorth);
    }
    if (half > 0) {
      const worth = this.freshness(`spin${half}`) * place;
      parts.push(String(half * 180));
      points += half * 160 * worth;
      if (half >= 2) this.addFlow(0.12 * Math.floor(half / 2) * worth);
    }
    if (flipped) {
      const worth = this.freshness('flip') * place;
      parts.push('BACKFLIP');
      points += 500 * worth;
      this.addFlow(0.16 * worth);
    }
    if (this.grabTime > 0.35 && air > T.stompAir) {
      parts.push('GRAB');
      points += 150 * this.freshness('grab') * place;
    }
    if (grade === 'stomp') points *= 1.25;
    if (parts.length > 0) this.counts.tricks++;
    if (air < T.cleanAir) return '';
    const label = parts.length > 0 ? parts.join(' ') : hopWorth < 0.5 ? '' : air > 1.1 ? 'BIG AIR' : grade === 'stomp' ? 'STOMP' : '';
    const gained = this.addStyle(points);
    if (label && gained > this.bestTrick.points) this.bestTrick = { label, points: gained };
    return label ? `${label}  ${air.toFixed(1)}s` : '';
  }

  /** 1 for a new trick, halved for each recent repeat. Variety keeps style and flow climbing. */
  private freshness(trick: string): number {
    const seen = this.stale.get(trick);
    const count = seen ? Math.max(0, seen.count - (this.time - seen.time) / T.repeatForget) : 0;
    this.stale.set(trick, { count: Math.min(8, count + 1), time: this.time });
    return Math.pow(T.repeatFade, count);
  }

  /** On snow the body unwinds spin leftovers and pivots across travel while braking. */
  private settleYaw(inp: SkiInput, dt: number): void {
    let target = 0;
    if (inp.brake && this.body.speed > 1.5) {
      const dir = inp.steer !== 0 ? inp.steer : this.yaw !== 0 ? Math.sign(this.yaw) : this.lastSteer;
      target = dir * 1.25;
    }
    this.yaw = wrapPi(this.yaw);
    this.yaw += (target - this.yaw) * damp(dt, inp.brake ? 0.07 : T.switchRevert / 3.2);
  }

  // ── Contacts, near misses, crashes ───────────────────────────────────────

  private collide(px: number, pz: number): void {
    const b = this.body;
    const c = this.colliders;
    if (c.test(b, px, pz)) {
      const h = c.hit;
      const kind = c.list[h.index].kind;
      if (c.list[h.index].fence >= 0) return this.breakFence(h);
      b.x += h.nx * (h.depth + 0.01);
      b.z += h.nz * (h.depth + 0.01);
      if (h.solid && this.immune <= 0 && !this.finished) this.crash(kind, h.nx, h.nz, h.closing, c.list[h.index].hx > 1 ? h : null);
      else if (c.list[h.index].hx > 1) this.shed(h);
      else this.glance(kind, h.nx, h.nz, h.closing);
      return;
    }
    if (c.near.count > 0 && this.lastContact > 0.3 && this.immune <= 0 && !this.finished) this.nearMiss();
    if (c.branch >= 0 && this.lastBranch > 0.45) {
      this.lastBranch = 0;
      this.scaleSpeed(0.97);
      this.emit('branch', b.speed, 0);
    }
    if (Math.abs(b.x) > 250) {
      this.crash('out_of_bounds', -Math.sign(b.x), 0, 10);
      b.x = Math.sign(b.x) * 244;
    }
  }

  /**
   * Old rails give way. A hard square hit is still a crash, but it tumbles through and stands up on the downhill side; anything
   * less bursts through on the same line for some speed. Nobody slides along a fence or gets penned in above it.
   */
  private breakFence(h: Hit): void {
    this.colliders.smash(h.index);
    this.emit('smash', this.colliders.list[h.index].fence, this.sideOf(h.nx, h.nz), 'structure');
    if (this.crashed) return;
    if (h.solid && this.immune <= 0 && !this.finished) return this.crash('structure', 0, 0, h.closing);
    // Neighbouring panels in one pass count as one hit.
    if (this.lastContact < 0.6) return;
    this.scaleSpeed(0.9 - 0.12 * clamp(h.closing / 14, 0, 1));
    this.stumble(h.closing, h.nx, h.nz, 'structure');
  }

  /**
   * A cabin wall is wide enough to pen a skier in, so it sheds them: they skim along it to the way they were going, or to the
   * nearer corner, without bleeding speed on every touch.
   */
  private shed(h: Hit): void {
    const b = this.body;
    if (h.closing <= 0) return;
    const first = this.lastContact > 0.6;
    const { tx, tz } = this.wayRound(h);
    const along = b.vx * tx + b.vz * tz;
    const keep = first ? 0.92 - 0.12 * clamp(h.closing / 14, 0, 1) : 1;
    const v = Math.max(along * keep, this.finished || this.input.brake ? 0 : 5.5);
    b.vx = tx * v + h.nx * 0.6;
    b.vz = tz * v + h.nz * 0.6;
    b.speed = Math.hypot(b.vx, b.vy, b.vz);
    // The tips stay part-way down the hill, so the skis bite and turn for the fjord as soon as the corner is clear.
    if (b.grounded) {
      const travel = travelAngle(b);
      b.heading = travel - clamp(travel, -WALL_TURN, WALL_TURN);
    }
    if (first) this.stumble(h.closing, h.nx, h.nz, 'structure');
    else this.lastContact = 0.1;
  }

  /** Unit direction along a wall to the best corner, and how far that is. Down the side of a cabin it is always downhill. */
  private wayRound(h: Hit): { tx: number; tz: number; left: number } {
    const b = this.body;
    const c = this.colliders.list[h.index];
    let tx = -h.nz;
    let tz = h.nx;
    const at = (b.x - c.x) * tx + (b.z - c.z) * tz;
    const front = Math.abs(tz) <= 0.7;
    const half = front ? c.hx : c.hz;
    const along = clamp(b.vx * tx + b.vz * tz, -6, 6);
    if (front ? at + along * 0.5 < 0 : tz > 0) {
      tx = -tx;
      tz = -tz;
      return { tx, tz, left: half + at };
    }
    return { tx, tz, left: half - at };
  }

  private nearMiss(): void {
    const near = this.colliders.near;
    const thread = this.lastNear < T.threadWindow || near.count > 1;
    this.counts.nearMisses += near.count;
    this.lastNear = 0;
    this.addFlow(thread ? 0.2 : 0.1);
    this.surge(thread ? 2 : 1);
    this.addStyle(thread ? 220 : 90);
    this.emit(thread ? 'thread' : 'nearMiss', thread ? 2 : 1, near.side, thread ? 'THREADED' : near.cleared ? 'CLEARED' : 'CLOSE');
  }

  /** Deflect along the tangent: keep control, lose 8-20 % speed. */
  private glance(kind: string, nx: number, nz: number, closing: number): void {
    const b = this.body;
    if (closing > 0) {
      const speed = Math.hypot(b.vx, b.vz);
      b.vx += nx * closing * 1.18;
      b.vz += nz * closing * 1.18;
      const after = Math.hypot(b.vx, b.vz) || 1;
      const keep = 0.92 - 0.12 * clamp(closing / 14, 0, 1);
      const k = Math.max(speed * keep, 2) / after;
      b.vx *= k;
      b.vz *= k;
      b.speed = Math.hypot(b.vx, b.vy, b.vz);
      if (b.grounded) b.heading = travelAngle(b);
    }
    if (this.lastContact < 0.25) {
      this.lastContact = Math.min(this.lastContact, 0.1);
      return;
    }
    this.stumble(closing, nx, nz, kind);
  }

  private stumble(closing: number, nx: number, nz: number, kind: string): void {
    this.lastContact = 0;
    this.counts.glances++;
    this.wobble = 0.22;
    this.flow = Math.max(0, this.flow - 0.25);
    this.emit('glance', closing, this.sideOf(nx, nz), kind);
  }

  private sideOf(nx: number, nz: number): number {
    const h = this.body.heading;
    return -Math.sign(nx * Math.cos(h) + nz * Math.sin(h)) || 1;
  }

  /** Forced failure through the normal recovery path, for debug contracts. */
  forceCrash(): void {
    if (this.crashed || this.finished) return;
    this.crash('debug', 0, 0, 12);
  }

  private crash(reason: FailureReason, nx: number, nz: number, force: number, wall: Hit | null = null): void {
    const b = this.body;
    this.failures++;
    this.failureReason = reason;
    this.crashed = true;
    this.crashTime = 0;
    this.crashSpeed = Math.max(b.speed, Math.hypot(b.vx, b.vz));
    const into = b.vx * nx + b.vz * nz;
    if (into < 0) {
      // Slide off along the tangent with a little bounce.
      b.vx -= nx * into * 1.35;
      b.vz -= nz * into * 1.35;
    }
    const hs = Math.hypot(b.vx, b.vz) || 1;
    const k = clamp(this.crashSpeed * 0.5, 5, 13) / hs;
    b.vx *= k;
    b.vz *= k;
    b.vy = Math.max(b.vy, 0) + 2.4;
    this.crashWall = Boolean(wall && Math.abs(nz) > 0.7);
    if (wall && this.crashWall) {
      // Thrown along a cabin front as far as its corner, to stand up facing the gap instead of the boards.
      const { tx, tz, left } = this.wayRound(wall);
      const v = clamp((left + 1.6) / T.tumbleTime, 4, 18);
      b.vx = tx * v + nx * 1.5;
      b.vz = tz * v + nz * 1.5;
    }
    this.flow *= 0.4;
    this.flowHold = 0;
    this.surgeLeft = 0;
    this.charging = false;
    this.preload = 0;
    this.carveSign = 0;
    this.readyTime = 0;
    this.chainLeft = 0;
    this.emit('crash', force, this.sideOf(nx, nz), reason);
  }

  private stepCrash(dt: number): void {
    const b = this.body;
    const before = this.crashTime;
    this.crashTime += dt;
    if (before < T.tumbleTime && this.crashTime >= T.tumbleTime) this.crashHeading = this.pickRecoveryHeading();
    if (this.crashTime >= T.tumbleTime) {
      const t = (this.crashTime - T.tumbleTime) / (T.recoverTime - T.tumbleTime);
      const v = Math.max(this.crashSpeed * T.recoverShare, T.recoverMin) * clamp(0.4 + 0.6 * t, 0, 1);
      b.vx += (Math.sin(this.crashHeading) * v - b.vx) * damp(dt, 0.06);
      b.vz += (-Math.cos(this.crashHeading) * v - b.vz) * damp(dt, 0.06);
      b.heading = this.crashHeading;
      this.yaw -= this.yaw * damp(dt, 0.06);
    } else {
      this.yaw += dt * 7;
    }
    b.vy -= T.gravity * 1.6 * dt;
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    b.z += b.vz * dt;
    const g = this.world.hf.sample(b.x, b.z, b.ground);
    if (b.y <= g.h) {
      b.y = g.h;
      b.vy = -(b.vx * g.nx + b.vz * g.nz) / g.ny;
    }
    if (this.colliders.test(b, b.x, b.z)) {
      const h = this.colliders.hit;
      const fence = this.colliders.list[h.index].fence >= 0;
      if (fence) this.breakFence(h);
      else {
        b.x += h.nx * (h.depth + 0.02);
        b.z += h.nz * (h.depth + 0.02);
      }
      if (h.closing > 0 && !fence) {
        b.vx += h.nx * h.closing;
        b.vz += h.nz * h.closing;
      }
    }
    b.speed = Math.hypot(b.vx, b.vy, b.vz);
    b.edge *= 1 - damp(dt, 0.1);
    if (this.crashTime >= T.recoverTime) this.recover();
  }

  private recover(): void {
    const b = this.body;
    const v = Math.max(this.crashSpeed * T.recoverShare, T.recoverMin);
    const g = this.world.hf.sample(b.x, b.z, b.ground);
    b.y = g.h;
    b.heading = this.crashHeading;
    const dx = Math.sin(b.heading);
    const dz = -Math.cos(b.heading);
    const dy = -(dx * g.nx + dz * g.nz) / g.ny;
    const k = v / Math.hypot(dx, dy, dz);
    b.vx = dx * k;
    b.vy = dy * k;
    b.vz = dz * k;
    b.speed = v;
    b.grounded = true;
    this.crashed = false;
    this.immune = T.immunity;
    this.yaw = 0;
    this.clearAir();
    this.charging = this.held.pop;
    this.emit('recovered', v, 0);
  }

  /** Clearest heading near the fall line, preferring where the skier was already going. */
  private pickRecoveryHeading(): number {
    const b = this.body;
    const g = this.world.hf.sample(b.x, b.z, b.ground);
    const fall = Math.hypot(g.nx, g.nz) > 0.05 ? Math.atan2(g.nx, -g.nz) : 0;
    const going = travelAngle(b);
    let best = fall;
    let bestScore = -1e9;
    let bestClear = 0;
    const consider = (i: number): void => {
      const h = fall + i * 0.2;
      const clear = this.colliders.clearance(b.x, b.z, h, 36);
      const score = clear - Math.abs(i) * 1.1 - (this.crashWall ? 0 : Math.abs(wrapPi(h - going)) * 2);
      if (score > bestScore) {
        bestScore = score;
        best = h;
        bestClear = clear;
      }
    };
    for (let i = -5; i <= 5; i++) consider(i);
    // Penned in by a wall: stand up facing round its corner instead.
    if (bestClear < 12) for (const i of [-6, 6, -7, 7, -8, 8]) consider(i);
    return wrapPi(best);
  }

  // ── Course, flow, score ──────────────────────────────────────────────────

  private trackCourse(): void {
    const b = this.body;
    const s = -b.z;
    this.trackGates(-this.prev.z, s);
    this.progress = Math.max(this.progress, clamp(s / COURSE_LENGTH, 0, 1));
    const zone = zoneIndexAt(s);
    if (zone > this.zone) {
      this.zone = zone;
      this.splits[zone - 1] = this.time;
      this.emit('split', this.time, 0, ZONES[zone].name);
    }
    if (!this.finished && !this.crashed && s >= COURSE_LENGTH) {
      this.finished = true;
      this.splits[ZONES.length - 1] = this.time;
      this.charging = false;
      this.preload = 0;
      this.finishTime = 0;
      this.input.brakeTime = 0;
      this.emit('finish', this.time, 0);
    }
    if (this.finished) this.finishTime += 1 / 120;
    if (s > S_MAX - 20) b.vz = 0;
  }

  /** True once the finish slash has come to rest. */
  get settled(): boolean {
    return this.finished && (this.body.speed < 0.4 || this.finishTime > 5);
  }

  private trackGates(s0: number, s1: number): void {
    if (s1 <= s0) return;
    for (const line of this.world.lines) {
      const at = this.gateAt[line.id];
      const gate = line.gates[at];
      if (!gate || s0 > gate.s || s1 <= gate.s) continue;
      const ok = Math.abs(this.body.x - gate.x) <= gate.half && (!gate.air || !this.body.grounded) && !this.crashed;
      if (!ok) {
        this.gateAt[line.id] = line.gates.length;
        continue;
      }
      this.gateAt[line.id] = at + 1;
      if (at + 1 === line.gates.length) {
        this.surge(3);
        this.addFlow(0.15);
        this.addStyle(LINE_BONUS);
        this.emit('line', 3, 0, line.name);
      }
    }
  }

  private surge(dv: number): void {
    this.surgeLeft = Math.min(6, this.surgeLeft + dv);
    this.surgeRate = Math.max(this.surgeLeft / T.surgeTime, 1);
    this.emit('surge', dv, 0);
  }

  private addFlow(v: number): void {
    this.flow = Math.min(1, this.flow + v);
    this.flowHold = T.flowHold;
  }

  private get multiplier(): number {
    return 1 + Math.min(4, Math.floor(this.flow * 4 + 1e-6));
  }

  private addStyle(points: number): number {
    const gained = Math.round(points * this.multiplier);
    this.style += gained;
    return gained;
  }

  private scaleSpeed(k: number): void {
    const b = this.body;
    b.vx *= k;
    b.vy *= k;
    b.vz *= k;
    b.speed *= k;
  }

  private emit(type: SimEventType, value: number, side: number, label = ''): void {
    const b = this.body;
    this.events.push({ type, x: b.x, y: b.y, z: b.z, value, side, label });
  }

  private capture(o: SimSnapshot): void {
    const b = this.body;
    o.time = this.time;
    o.x = b.x; o.y = b.y; o.z = b.z;
    o.vx = b.vx; o.vy = b.vy; o.vz = b.vz;
    o.speed = b.speed;
    o.heading = b.heading;
    o.yawOffset = this.yaw;
    o.flipAngle = this.flipAngle;
    o.edge = b.edge;
    o.preload = this.preload;
    o.grounded = b.grounded && !this.crashed;
    o.tuck = this.held.tuck && !this.crashed && !this.finished;
    o.brake = this.input.brake && b.grounded && b.speed > 0.8;
    o.grab = !b.grounded && (this.held.tuck || this.grabS) && this.flipLeft <= 0;
    o.crashed = this.crashed;
    o.crashTime = this.crashTime;
    o.finished = this.finished;
    o.airtime = this.airtime;
    o.predictedAir = this.predicted;
    o.height = b.y - b.ground.h;
    o.nx = b.ground.nx; o.ny = b.ground.ny; o.nz = b.ground.nz;
    o.surface = b.ground.surface;
    o.load = b.load;
    o.slip = b.slip;
    o.flow = this.flow;
    o.multiplier = this.multiplier;
    o.style = this.style;
    o.surge = clamp(this.surgeLeft / 2.5, 0, 1);
    o.wobble = this.wobble;
    o.immune = this.immune > 0;
    o.zone = this.zone;
    o.progress = this.progress;
  }
}
