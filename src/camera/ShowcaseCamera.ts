import { makeSnapshot, type SimSnapshot } from '../player/PlayerSim.ts';
import { COURSE_LENGTH } from '../world/CourseSpec.ts';
import type { WorldData } from '../world/World.ts';
import { makeCamera, type CameraState } from './ChaseCamera.ts';

export const SHOWCASE_PRESETS = [
  'summit_establishing', 'bowl_carve_hero', 'skier_closeup', 'birch_couloir_shafts', 'fjord_rorbuer_arrival', 'lip_launch_motion',
] as const;
export type ShowcasePreset = (typeof SHOWCASE_PRESETS)[number];
export const isPreset = (n: string): n is ShowcasePreset => (SHOWCASE_PRESETS as readonly string[]).includes(n);

export interface Composition {
  snap: SimSnapshot;
  cam: CameraState;
  /** Pre-stamped track, oldest first. */
  trail: { x: number; z: number }[];
  spray: boolean;
  /** Fixed shader clock, chosen for the shape of the aurora. */
  time: number;
}

/** Where the safe line passes between the most birches without one standing in front of the lens. */
function birchGate(w: WorldData): number {
  let best = 1712;
  let top = -1;
  for (let s = 1230; s <= 1900; s += 6) {
    let score = 0;
    const x = w.safeX(s);
    for (const t of w.trees) {
      const ahead = -t.z - s;
      if (ahead < -10 || ahead > 60) continue;
      const side = Math.abs(t.x - x - ahead * 0.02);
      if (ahead < 5 && side < 4.5) score -= 6;
      if (side > 24 || side < 3.5) continue;
      score += (t.kind === 'birch' ? 1 : 0.35) * (1 - Math.abs(ahead - 16) / 70) * (1 - Math.abs(side - 8) / 26);
    }
    if (score > top) {
      top = score;
      best = s;
    }
  }
  return best;
}

/** Pure function of (seed, preset). */
export function composeShowcase(preset: ShowcasePreset, w: WorldData): Composition {
  const snap = makeSnapshot();
  const cam = makeCamera();
  const trail: Composition['trail'] = [];
  const g = w.hf.sample(0, 0, { h: 0, nx: 0, ny: 1, nz: 0, surface: 0 });

  const put = (x: number, s: number, heading: number, speed: number): void => {
    w.hf.sample(x, -s, g);
    Object.assign(snap, { x, z: -s, y: g.h, nx: g.nx, ny: g.ny, nz: g.nz, heading, speed, surface: g.surface });
    snap.vx = Math.sin(heading) * speed;
    snap.vz = -Math.cos(heading) * speed;
    snap.vy = -(snap.vx * g.nx + snap.vz * g.nz) / g.ny;
  };
  /** Camera placed right / up / ahead of the skier, height measured from the snow there. */
  const eye = (right: number, up: number, ahead: number, fov: number, minClear = 0.6): void => {
    cam.x = snap.x + right;
    cam.z = snap.z - ahead;
    cam.y = Math.max(snap.y + up, w.hf.heightAt(cam.x, cam.z) + minClear);
    cam.fov = fov;
  };
  const aim = (right: number, up: number, ahead: number): void => {
    cam.tx = snap.x + right;
    cam.ty = snap.y + up;
    cam.tz = snap.z - ahead;
  };
  /** Linked turns traced back from the skier. The last arc has the curvature the skier's edge would really cut. */
  const weave = (from: number, len: number): void => {
    const step = 0.55;
    const k0 = snap.edge / Math.max(9, (snap.speed * snap.speed) / 19);
    let { x, z } = snap;
    let h = snap.heading;
    for (let d = 0; d <= from; d += step) {
      trail.push({ x, z });
      x -= Math.sin(h) * step;
      z += Math.cos(h) * step;
      h -= k0 * Math.cos((d / len) * Math.PI * 2) * step;
    }
    trail.reverse();
  };

  switch (preset) {
    case 'summit_establishing': {
      put(w.anchors.ridge.x - 1, 6, 0.1, 0);
      // Wide and low: one small figure between two walls, moon, aurora and the whole fjord ahead.
      cam.x = snap.x + 0.4;
      cam.z = snap.z + 7.4;
      cam.y = snap.y + 3.1;
      aim(0.7, 2.9, 8);
      cam.fov = 66;
      break;
    }
    case 'bowl_carve_hero': {
      const s = w.lips[2].s + 128;
      put(w.centreX(s), s, 0.55, 26);
      Object.assign(snap, { edge: 1, load: 1.9, slip: 1.6, flow: 0.7 });
      weave(120, 58);
      // Low, outside the turn and looking into the moon, so edge spray and rim light burn against the range.
      eye(5.0, 0.35, -2.9, 58, 0.45);
      aim(-0.5, 2.1, 0.8);
      break;
    }
    case 'skier_closeup': {
      const s = w.lips[2].s + 110;
      put(w.centreX(s), s, 0.2, 14);
      Object.assign(snap, { edge: 0.45, load: 1.3, slip: 0.5, flow: 0.5 });
      weave(40, 46);
      // Head to ski tips: the edge pressing snow is half the picture.
      eye(2.75, 0.62, 1.55, 44, 0.5);
      aim(-0.12, 0.72, 0.1);
      break;
    }
    case 'birch_couloir_shafts': {
      const s = birchGate(w);
      put(w.safeX(s), s, 0, 20);
      Object.assign(snap, { edge: -0.6, load: 1.4, slip: 0.8, flow: 0.4 });
      weave(60, 44);
      cam.x = w.safeX(s - 11) + 1.6;
      cam.z = snap.z + 11;
      cam.y = w.hf.heightAt(cam.x, cam.z) + 2.6;
      aim(0.5, 0.2, 16);
      cam.fov = 58;
      break;
    }
    case 'fjord_rorbuer_arrival': {
      const s = COURSE_LENGTH - 26;
      put(w.centreX(s), s, 0.25, 9);
      Object.assign(snap, { brake: true, yawOffset: 1.15, slip: 5, flow: 0.9 });
      weave(60, 60);
      cam.x = snap.x - 5;
      cam.z = snap.z + 11;
      cam.y = w.hf.heightAt(cam.x, cam.z) + 3.6;
      aim(-4, 2.6, 24);
      cam.fov = 58;
      break;
    }
    case 'lip_launch_motion': {
      const l = w.lips[7];
      put(l.x, l.s + 9, Math.atan(l.exit), 31);
      snap.y = w.hf.heightAt(l.x, -l.s) + 2.2;
      snap.vy = -1;
      Object.assign(snap, { grounded: false, grab: true, tuck: true, airtime: 0.45, predictedAir: 1.9, yawOffset: 0.5, flow: 0.8 });
      snap.height = snap.y - g.h;
      eye(-3.0, -1.25, -3.9, 66, 0.7);
      aim(1.9, 0.35, 6);
      break;
    }
  }
  return { snap, cam, trail, spray: snap.grounded && snap.speed > 5, time: preset === 'summit_establishing' || preset === 'fjord_rorbuer_arrival' ? 20 : 60 };
}
