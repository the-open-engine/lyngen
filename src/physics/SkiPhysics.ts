import { clamp, damp, smoothstep, wrapPi } from '../core/math.ts';
import type { GroundSample, Heightfield } from '../world/Heightfield.ts';
import { T } from './tuning.ts';

/** Rigid point-mass body plus the ski state that steers it. Heading 0 = downhill (-Z), + = right. */
export interface Body {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  heading: number;
  edge: number;
  grounded: boolean;
  speed: number;
  /** Leg load in g, side-slip speed in m/s, true while grip is saturated. */
  load: number;
  slip: number;
  skidding: boolean;
  turnRate: number;
  ground: GroundSample;
}

export interface SkiInput {
  steer: number;
  tuck: boolean;
  brake: boolean;
  brakeTime: number;
  flow: number;
  /** Forward acceleration from surges and the start push. */
  thrust: number;
}

export function makeBody(): Body {
  return {
    x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, heading: 0, edge: 0, grounded: true, speed: 0,
    load: 1, slip: 0, skidding: false, turnRate: 0, ground: { h: 0, nx: 0, ny: 1, nz: 0, surface: 0 },
  };
}

export const travelAngle = (b: Body): number => Math.atan2(b.vx, -b.vz);

function updateEdge(b: Body, steer: number, dt: number): void {
  const tau = steer !== 0 && steer * b.edge < -0.05 ? T.edgeReverse : T.edgeEngage;
  b.edge += (steer - b.edge) * damp(dt, tau);
}

/** Edge, turn, grip, gravity, drag: everything that acts while skis touch snow. */
export function groundForces(b: Body, inp: SkiInput, dt: number): void {
  const g = b.ground;
  updateEdge(b, inp.steer, dt);
  let speed = Math.hypot(b.vx, b.vy, b.vz);

  let omega = b.edge * Math.min(T.turnMax, T.turnLateral / Math.max(speed, 1));
  if (inp.brake) omega *= T.brakeTurn;
  else if (inp.tuck) omega *= T.tuckTurn;
  const slope = Math.hypot(g.nx, g.nz);
  let scrub = 0;
  if (slope > 0.03) {
    const off = wrapPi(b.heading - Math.atan2(g.nx, -g.nz));
    // Past a steep traverse the edge runs out of hill: an over-held carve keeps gliding, not climbing.
    if (omega * off > 0) omega *= 1 - smoothstep(T.traverseStart, T.traverseEnd, Math.abs(off));
    // The reference is the slope underfoot, never the course: a side wall bends the traverse back down itself.
    if (inp.steer * off > 0) scrub = T.traverseScrub * smoothstep(0.85, 1.1, Math.abs(off)) * Math.abs(b.edge);
    const over = Math.abs(off) - T.traverseHold;
    if (over > 0 && inp.steer * off > 0 && !inp.brake) omega -= Math.sign(off) * Math.min(T.traversePullMax, over * T.traversePull);
    if (inp.steer === 0 && !inp.brake) {
      const rate = speed < 3 ? 1.8 : T.fallLineDrift;
      omega += clamp(-off * 1.5, -rate, rate) * (1 - Math.min(1, Math.abs(b.edge) * 2));
    }
  }
  b.turnRate = omega;
  b.heading = wrapPi(b.heading + omega * dt);

  b.vy -= T.gravity * dt;

  // Ski axes in the slope plane.
  let fx = Math.sin(b.heading);
  let fz = -Math.cos(b.heading);
  let fy = -(fx * g.nx + fz * g.nz) / Math.max(0.2, g.ny);
  const fl = 1 / Math.hypot(fx, fy, fz);
  fx *= fl; fy *= fl; fz *= fl;
  const rx = fy * g.nz - fz * g.ny;
  const ry = fz * g.nx - fx * g.nz;
  const rz = fx * g.ny - fy * g.nx;

  const side = b.vx * rx + b.vy * ry + b.vz * rz;
  const before = Math.hypot(b.vx, b.vy, b.vz);
  const limit = T.gripMax * T.gripScale[g.surface] * (inp.brake ? 0.55 : 1) * dt;
  const want = side * damp(dt, T.gripTau);
  const dv = clamp(want, -limit, limit);
  b.vx -= rx * dv; b.vy -= ry * dv; b.vz -= rz * dv;
  b.slip = Math.abs(side);
  b.skidding = Math.abs(want) > limit * 1.02;
  if (!b.skidding && !inp.brake && before > 2) {
    const after = Math.hypot(b.vx, b.vy, b.vz);
    const k = 1 + (before / after - 1) * T.carveReturn;
    b.vx *= k; b.vy *= k; b.vz *= k;
  }

  speed = Math.hypot(b.vx, b.vy, b.vz);
  const drag = (inp.tuck && !inp.brake ? T.dragTuck : T.dragUpright) * (1 - T.dragFlow * inp.flow);
  let dec = (drag + scrub) * speed * speed + T.friction[g.surface] * T.gravity * g.ny;
  if (b.skidding) dec += 2.5;
  if (inp.brake) dec += T.brakeMin + (T.brakeMax - T.brakeMin) * clamp(inp.brakeTime / T.brakeRamp, 0, 1);
  const scale = speed > 0.01 ? Math.max(0, speed - dec * dt) / speed : 0;
  b.vx = b.vx * scale + fx * inp.thrust * dt;
  b.vy = b.vy * scale + fy * inp.thrust * dt;
  b.vz = b.vz * scale + fz * inp.thrust * dt;

  const lateral = (speed * Math.abs(omega)) / T.gravity;
  b.load += (Math.hypot(1, lateral) - b.load) * damp(dt, 0.06);
}

export function airForces(b: Body, inp: SkiInput, dt: number): void {
  b.vy -= T.gravity * dt;
  const speed = Math.hypot(b.vx, b.vy, b.vz);
  const drag = 0.0022 * speed * dt;
  b.vx -= b.vx * drag;
  b.vy -= b.vy * drag;
  b.vz -= b.vz * drag;
  // Small body-English trim: enough to miss a trunk, never enough to fly.
  const h = travelAngle(b);
  b.vx += Math.cos(h) * inp.steer * 2.2 * dt;
  b.vz += Math.sin(h) * inp.steer * 2.2 * dt;
  updateEdge(b, inp.steer * 0.4, dt);
  b.load += (0.15 - b.load) * damp(dt, 0.08);
  b.slip = 0;
  b.skidding = false;
  b.turnRate = 0;
}

export type Contact = 'none' | 'left' | 'touch';

/**
 * Integrates position and resolves the snow contact. Returns 'left' on take-off and 'touch' on
 * landing, with the impact speed along the surface normal in `out.impact`.
 */
export function moveBody(b: Body, hf: Heightfield, dt: number, out: { impact: number }): Contact {
  b.x += b.vx * dt;
  b.y += b.vy * dt;
  b.z += b.vz * dt;
  const g = hf.sample(b.x, b.z, b.ground);
  const gap = b.y - g.h;
  const vn = b.vx * g.nx + b.vy * g.ny + b.vz * g.nz;
  let result: Contact = 'none';
  if (gap <= 0) {
    b.y = g.h;
    if (vn < 0) {
      b.vx -= g.nx * vn;
      b.vy -= g.ny * vn;
      b.vz -= g.nz * vn;
    }
    if (!b.grounded) {
      b.grounded = true;
      out.impact = -vn;
      result = 'touch';
    } else if (vn < -0.05) {
      b.load = Math.min(3.5, b.load + -vn * 0.5);
    }
  } else if (b.grounded && (gap > T.groundGap || vn > T.groundSeparate)) {
    b.grounded = false;
    result = 'left';
  }
  b.speed = Math.hypot(b.vx, b.vy, b.vz);
  return result;
}

/** Seconds until the ballistic arc meets the snow, stepped at 30 Hz. */
export function predictAir(b: Body, hf: Heightfield): number {
  const h = 1 / 30;
  let { x, y, z, vy } = b;
  for (let t = h; t < 5; t += h) {
    vy -= T.gravity * h;
    x += b.vx * h;
    y += vy * h;
    z += b.vz * h;
    if (y <= hf.heightAt(x, z)) return t;
  }
  return 5;
}
