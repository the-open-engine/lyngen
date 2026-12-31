import { Vector3, type Mesh, type Texture } from 'three';
import type { SimEvent } from '../../core/Events.ts';
import type { Disposer } from '../../core/Disposer.ts';
import { clamp, lerp, smoothstep } from '../../core/math.ts';
import type { SimSnapshot } from '../../player/PlayerSim.ts';
import type { WorldData } from '../../world/World.ts';
import type { Uniforms } from './Lighting.ts';
import { K, Spray } from './Spray.ts';
import { Tracks, type SkiMark } from './Tracks.ts';

const POWDER = 1;
const ICE = 2;

/** Turns what the skis are doing into marks in the snow and snow in the air. */
export class SkiEffects {
  readonly spray: Spray;
  readonly tracks: Tracks;
  private readonly density: number;
  private readonly debt = new Float32Array(3);
  private readonly last = new Vector3();
  private fresh = true;
  private breath = 0;
  private side = 0;

  constructor(particles: number, globals: Uniforms, snow: Texture, d: Disposer) {
    this.spray = new Spray(particles, globals, d);
    this.tracks = new Tracks(globals, snow, d);
    this.density = clamp(particles / 5200, 0.34, 1);
  }

  get meshes(): Mesh[] {
    return [this.tracks.mesh, this.spray.mesh];
  }

  setWorld(w: WorldData, heights: Texture): void {
    this.tracks.setWorld(w);
    this.spray.setHeights(heights);
    this.clear();
  }

  clear(): void {
    this.tracks.clear();
    this.spray.clear();
    this.debt.fill(0);
    this.fresh = true;
  }

  private count(slot: number, rate: number, dt: number, cap: number): number {
    this.debt[slot] = Math.min(cap * 1.5, this.debt[slot] + rate * this.density * dt);
    const n = Math.min(cap, Math.floor(this.debt[slot]));
    this.debt[slot] -= n;
    return n;
  }

  /** Continuous marks and spray. `skis` is underfoot, `marks` where the grooves end, `mouth` is where a resting skier's breath leaves. */
  update(s: SimSnapshot, skis: readonly SkiMark[], marks: readonly SkiMark[], mouth: Vector3 | null, dt: number): void {
    const px = s.x - this.last.x;
    const py = s.y - this.last.y;
    const pz = s.z - this.last.z;
    const jump = this.fresh || Math.hypot(px, py, pz) > 14;
    this.last.set(s.x, s.y, s.z);
    this.fresh = false;
    if (dt <= 0) return;
    const path = jump ? {} : { px, py, pz, dt };
    if (s.grounded && !s.crashed && s.speed > 0.7) {
      this.mark(s, marks);
      this.throwSnow(s, skis, dt, path);
    } else if (!s.grounded || s.crashed) {
      this.tracks.lift();
      this.shed(s, skis, dt, path);
    }
    if (mouth && s.speed < 1 && !s.crashed) this.exhale(s, mouth, dt);
  }

  private mark(s: SimSnapshot, skis: readonly SkiMark[]): void {
    const skid = skidOf(s);
    const e = Math.abs(s.edge);
    const powder = s.surface === POWDER ? 1 : 0;
    const width = 0.05 + powder * 0.022 + e * 0.012 + skid * 0.72;
    const depth = (powder ? 0.78 : s.surface === ICE ? 0.22 : 0.5) + e * 0.3 - skid * 0.12;
    this.tracks.add(skis, width, clamp(depth, 0, 1), s.edge, smoothstep(0.12, 0.6, skid));
  }

  private throwSnow(s: SimSnapshot, skis: readonly SkiMark[], dt: number, path: object): void {
    const h = s.heading;
    const yaw = h + s.yawOffset;
    const rx = Math.cos(h);
    const rz = Math.sin(h);
    const fx = Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const v = s.speed;
    const pace = clamp(v / 22, 0, 1.4);
    const e = Math.abs(s.edge);
    const powder = s.surface === POWDER ? 1 : 0;
    const dry = s.surface === ICE ? 0.35 : 1;
    const bite = e * pace * (0.6 + 0.24 * clamp(s.load, 0.5, 2.4));
    const slide = clamp((s.slip - 0.8) / 6, 0, 1) * pace;
    const y = s.y;

    if (s.brake && v > 1.5) {
      // Hockey stop: a wall of snow pushed off the full length of both skis, ahead and downhill.
      const p = clamp(v / 16, 0.15, 1.3);
      const src = { x: s.x + rx * 0.1, y, z: s.z + rz * 0.1, ax: fx * 0.85, az: fz * 0.85, ...path };
      const f = 1.02;
      this.spray.emit({ kind: K.sheet, count: this.count(0, 620 * p, dt, 90), ...src, vx: s.vx * f, vy: 1.7 + p * 1.9, vz: s.vz * f, spread: 1.7, life: 0.72, size: 0.26 + p * 0.15 });
      this.spray.emit({ kind: K.crystal, count: this.count(1, 1150 * p, dt, 190), ...src, vx: s.vx * 1.12, vy: 2.6 + p * 2.7, vz: s.vz * 1.12, spread: 2.3, life: 0.8, size: 0.019 });
      this.spray.emit({ kind: K.mist, count: this.count(2, 150 * p, dt, 30), ...src, vx: s.vx * 0.72, vy: 1.6 + p * 1.6, vz: s.vz * 0.72, spread: 1.3, life: 1.4, size: 0.5 });
      return;
    }
    // Carve fan: leaves the loaded outside ski, away from the turn, and is left behind by the skier.
    // Running flat there is no fan: both skis take turns trailing a little smoke straight behind.
    const fan = smoothstep(0.04, 0.3, e + slide);
    this.side ^= 1;
    const outside = fan < 0.5 ? this.side : s.edge > 0 ? 0 : 1;
    const ski = skis[outside];
    const dir = -Math.sign(s.edge) || 1;
    const power = (bite + slide * 0.6) * dry;
    const src = { x: ski.x - fx * 0.3 + rx * dir * 0.05, y, z: ski.z - fz * 0.3 + rz * dir * 0.05, ax: fx * 0.55, az: fz * 0.55, ...path };
    const out = dir * (1.8 + v * 0.11 + power * 1.7) * fan;
    const keep = 0.62;
    this.spray.emit({ kind: K.sheet, count: this.count(0, power * (640 + 200 * powder) * fan, dt, 120), ...src, vx: rx * out + s.vx * keep, vy: 1.2 + power * 2.7, vz: rz * out + s.vz * keep, spread: 0.55 + power * 0.32, life: 0.62 + 0.2 * powder, size: 0.18 + power * 0.10 });
    this.spray.emit({ kind: K.crystal, count: this.count(1, power * 1000 + v * 3 * dry, dt, 180), ...src, vx: rx * out * 1.35 + s.vx * 0.5, vy: 1.5 + power * 4.4, vz: rz * out * 1.35 + s.vz * 0.5, spread: 1.1 + power * 0.8, life: 0.72, size: 0.016 });
    this.spray.emit({ kind: K.mist, count: this.count(2, power * 210 + (powder * 2.4 + 0.8 * dry) * v, dt, 48), ...src, x: s.x - fx * 0.7 + rx * dir * e * 0.3, z: s.z - fz * 0.7 + rz * dir * e * 0.3, vx: rx * out * 0.55 + s.vx * 0.45, vy: 0.5 + power * 1.5 + powder * 0.5, vz: rz * out * 0.55 + s.vz * 0.45, spread: 0.55, life: 1.15 + 0.35 * powder, size: 0.32 + power * 0.2 + powder * 0.1 });
  }

  /** Loose snow streams off the skis just after take-off, and off a tumbling body. */
  private shed(s: SimSnapshot, skis: readonly SkiMark[], dt: number, path: object): void {
    if (s.crashed) {
      const src = { x: s.x, y: s.y + 0.35, z: s.z, ax: 0.4, az: 0.4, ...path };
      this.spray.emit({ kind: K.sheet, count: this.count(0, 200, dt, 40), ...src, vx: s.vx * 0.6, vy: 2.6, vz: s.vz * 0.6, spread: 2.2, life: 0.8, size: 0.2 });
      this.spray.emit({ kind: K.crystal, count: this.count(1, 340, dt, 70), ...src, vx: s.vx * 0.8, vy: 3.4, vz: s.vz * 0.8, spread: 3, life: 0.8, size: 0.018 });
      this.spray.emit({ kind: K.mist, count: this.count(2, 80, dt, 20), ...src, vx: s.vx * 0.35, vy: 1.1, vz: s.vz * 0.35, spread: 1.2, life: 1.5, size: 0.4 });
      return;
    }
    const k = 1 - smoothstep(0.1, 0.8, s.airtime);
    if (k <= 0) return;
    const f = skis[Math.floor(s.airtime * 40) % 2];
    const src = { x: f.x, y: s.y + 0.1, z: f.z, ax: -Math.sin(s.heading) * 0.7, az: Math.cos(s.heading) * 0.7, ...path };
    this.spray.emit({ kind: K.crystal, count: this.count(1, 300 * k, dt, 60), ...src, vx: s.vx * 0.72, vy: s.vy * 0.6, vz: s.vz * 0.72, spread: 0.6, life: 0.7, size: 0.015 });
    this.spray.emit({ kind: K.mist, count: this.count(2, 42 * k, dt, 12), ...src, vx: s.vx * 0.6, vy: s.vy * 0.5, vz: s.vz * 0.6, spread: 0.35, life: 0.9, size: 0.13 });
  }

  private exhale(s: SimSnapshot, m: Vector3, dt: number): void {
    this.breath += dt;
    const t = this.breath % 3.3;
    if (t > 0.9) return;
    const h = s.heading;
    this.spray.emit({ kind: K.mist, count: this.count(2, 15, dt, 3), x: m.x, y: m.y, z: m.z, vx: Math.sin(h) * 0.55, vy: 0.12, vz: -Math.cos(h) * 0.55, spread: 0.07, life: 1.5, size: 0.05 });
  }

  /** One-off moments. Returns how much snow lands on the skier. */
  react(e: SimEvent, s: SimSnapshot): number {
    const h = s.heading;
    const rx = Math.cos(h);
    const rz = Math.sin(h);
    const n = (k: number): number => Math.round(k * this.density);
    const at = { x: e.x, y: e.y, z: e.z };
    switch (e.type) {
      case 'landing': {
        const p = clamp((e.value - 1.5) / 13, 0.08, 1.15);
        this.tracks.crater(e.x, e.z, h, p);
        // Two wings and a low ring. All of it goes out and back, never up in front of the skier.
        for (const side of [-1, 1]) {
          const out = side * (2.4 + p * 6.4);
          const src = { ...at, x: e.x + rx * side * 0.25, z: e.z + rz * side * 0.25, ax: Math.sin(h) * 0.7, az: -Math.cos(h) * 0.7 };
          this.spray.emit({ kind: K.sheet, count: n(20 + 80 * p), ...src, vx: rx * out + s.vx * 0.42, vy: 1.4 + p * 3.6, vz: rz * out + s.vz * 0.42, spread: 1 + p, life: 0.85, size: 0.26 + p * 0.2 });
          this.spray.emit({ kind: K.crystal, count: n(30 + 170 * p), ...src, vx: rx * out * 1.4 + s.vx * 0.5, vy: 2.2 + p * 4.6, vz: rz * out * 1.4 + s.vz * 0.5, spread: 1.5 + p * 1.2, life: 0.9, size: 0.018 });
        }
        for (let i = 0, c = n(8 + 24 * p); i < c; i++) {
          const a = (i / c) * Math.PI * 2;
          const v = 2.2 + p * 5;
          this.spray.emit({ kind: K.mist, count: 1, ...at, vx: Math.cos(a) * v + s.vx * 0.22, vy: 0.5 + p * 0.9, vz: Math.sin(a) * v + s.vz * 0.22, spread: 0.6, life: 1.5, size: 0.42 + p * 0.38 });
        }
        return p * 0.3;
      }
      case 'crash':
        this.tracks.crater(e.x, e.z, h, 1.1);
        this.spray.emit({ kind: K.sheet, count: n(130), ...at, y: e.y + 0.3, vx: s.vx * 0.5, vy: 4.4, vz: s.vz * 0.5, spread: 4.2, life: 0.9, size: 0.26 });
        this.spray.emit({ kind: K.crystal, count: n(260), ...at, y: e.y + 0.4, vx: s.vx * 0.7, vy: 5.2, vz: s.vz * 0.7, spread: 5.5, life: 0.95, size: 0.02 });
        this.spray.emit({ kind: K.mist, count: n(40), ...at, y: e.y + 0.3, vx: s.vx * 0.25, vy: 1.6, vz: s.vz * 0.25, spread: 2.8, life: 1.9, size: 0.6 });
        if (e.label === 'rock' || e.label === 'tree') this.chips(e, s, 34);
        return 0.6;
      case 'smash':
        // Old rails burst: splinters ahead of the skier and the snow that lay along them.
        this.chips(e, s, 70);
        this.spray.emit({ kind: K.bark, count: n(40), ...at, y: e.y + 0.6, vx: s.vx * 0.8, vy: 3.4, vz: s.vz * 0.8, spread: 3.4, life: 1, size: 0.034 });
        this.spray.emit({ kind: K.crystal, count: n(110), ...at, y: e.y + 0.9, ax: rx * 1.6, az: rz * 1.6, vx: s.vx * 0.6, vy: 2.2, vz: s.vz * 0.6, spread: 2.6, life: 0.9, size: 0.02 });
        this.spray.emit({ kind: K.sheet, count: n(22), ...at, y: e.y + 0.8, ax: rx * 1.4, az: rz * 1.4, vx: s.vx * 0.4, vy: 1.2, vz: s.vz * 0.4, spread: 1.6, life: 0.8, size: 0.16 });
        return 0.2;
      case 'glance':
        this.chips(e, s, 26);
        this.spray.emit({ kind: K.crystal, count: n(40), ...at, y: e.y + 0.5, vx: s.vx * 0.6 - rx * e.side * 2, vy: 2.4, vz: s.vz * 0.6 - rz * e.side * 2, spread: 2, life: 0.7, size: 0.018 });
        this.spray.emit({ kind: K.mist, count: n(9), ...at, y: e.y + 0.8, vx: s.vx * 0.3, vy: 0.6, vz: s.vz * 0.3, spread: 1, life: 1.1, size: 0.3 });
        return 0.12;
      case 'branch':
        // A bough lets go of its load.
        this.spray.emit({ kind: K.sheet, count: n(24), ...at, y: e.y + 2.3, vx: s.vx * 0.4, vy: 0.2, vz: s.vz * 0.4, spread: 1.4, life: 1.1, size: 0.17 });
        this.spray.emit({ kind: K.crystal, count: n(80), ...at, y: e.y + 2.4, vx: s.vx * 0.45, vy: 0.4, vz: s.vz * 0.45, spread: 1.8, life: 1.1, size: 0.017 });
        this.spray.emit({ kind: K.mist, count: n(16), ...at, y: e.y + 2.2, vx: s.vx * 0.3, vy: -0.2, vz: s.vz * 0.3, spread: 1, life: 1.6, size: 0.4 });
        return 0.3;
      case 'rebound': {
        // The old edge lets go: a full fan off the outside of the finished turn.
        const out = e.side * 6.2;
        const src = { ...at, ax: Math.sin(h) * 0.7, az: -Math.cos(h) * 0.7 };
        this.spray.emit({ kind: K.sheet, count: n(64), ...src, vx: rx * out + s.vx * 0.5, vy: 3.9, vz: rz * out + s.vz * 0.5, spread: 1.4, life: 0.8, size: 0.17 });
        this.spray.emit({ kind: K.crystal, count: n(200), ...src, vx: rx * out * 1.3 + s.vx * 0.55, vy: 5, vz: rz * out * 1.3 + s.vz * 0.55, spread: 2, life: 0.95, size: 0.019 });
        return 0;
      }
      case 'pop':
        this.spray.emit({ kind: K.crystal, count: n(14 * e.value), ...at, ax: Math.sin(h) * 0.7, az: -Math.cos(h) * 0.7, vx: s.vx * 0.62, vy: 1.6, vz: s.vz * 0.62, spread: 1.5, life: 0.7, size: 0.017 });
        this.spray.emit({ kind: K.mist, count: n(2.4 * e.value), ...at, vx: s.vx * 0.45, vy: 0.4, vz: s.vz * 0.45, spread: 0.7, life: 1, size: 0.2 });
        return 0;
      case 'nearMiss':
      case 'thread':
        // Air dragged off the obstacle whips past the shoulder.
        for (const side of e.type === 'thread' ? [-1, 1] : [e.side]) {
          this.spray.emit({ kind: K.crystal, count: n(46), x: e.x + rx * side * 0.95 + s.vx * 0.05, y: e.y + 0.9, z: e.z + rz * side * 0.95 + s.vz * 0.05, ax: Math.sin(h) * 1.5, az: -Math.cos(h) * 1.5, vx: s.vx * 0.3 - rx * side * 1.4, vy: 0.5, vz: s.vz * 0.3 - rz * side * 1.4, spread: 0.9, life: 0.7, size: 0.019 });
        }
        return 0;
      default: return 0;
    }
  }

  /** Sparks off stone, bark off timber. */
  private chips(e: SimEvent, s: SimSnapshot, count: number): void {
    const rock = e.label === 'rock';
    const rx = Math.cos(s.heading) * e.side;
    const rz = Math.sin(s.heading) * e.side;
    this.spray.emit({
      kind: rock ? K.spark : K.bark, count: Math.round(count * lerp(0.7, 1, this.density)), x: e.x + rx * 0.4, y: e.y + (rock ? 0.25 : 0.9), z: e.z + rz * 0.4,
      vx: s.vx * 0.55 - rx * 2.5, vy: rock ? 3 : 2.2, vz: s.vz * 0.55 - rz * 2.5, spread: rock ? 3.2 : 2.4, life: rock ? 0.42 : 0.7, size: rock ? 0.014 : 0.022,
    });
  }
}

/** 0 = skis run straight, 1 = fully sideways. */
export function skidOf(s: SimSnapshot): number {
  return clamp(Math.max(Math.abs(Math.sin(s.yawOffset)), Math.max(0, s.slip - 0.9) / Math.max(7, s.speed)), 0, 1);
}
