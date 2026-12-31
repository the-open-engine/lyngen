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
  /** Linked S-turns that arrive exactly at the skier's position and heading. */
  const weave = (from: number, len: number): void => {
    const s1 = -snap.z;
    const amp = (Math.tan(snap.heading || 0.2) * len) / (Math.PI * 2);
    for (let s = s1 - from; s <= s1; s += 0.7) trail.push({ x: snap.x - Math.sin(((s1 - s) / len) * Math.PI * 2) * amp, z: -s });
  };

  switch (preset) {
    case 'summit_establishing': {
      put(w.anchors.ridge.x - 1, 6, 0.1, 0);
      cam.x = snap.x + 9;
      cam.z = snap.z + 25;
      cam.y = snap.y + 17;
      aim(8, -9, 45);
      cam.fov = 52;
      break;
    }
    case 'bowl_carve_hero': {
      const s = w.lips[2].s + 128;
      put(w.centreX(s), s, 0.55, 26);
      Object.assign(snap, { edge: 1, load: 1.9, slip: 1.6, flow: 0.7 });
      weave(120, 58);
      eye(4.8, 0.5, 6.4, 50);
      aim(-0.6, 0.9, 0);
      break;
    }
    case 'skier_closeup': {
      const s = w.lips[2].s + 110;
      put(w.centreX(s), s, 0.2, 14);
      Object.assign(snap, { edge: 0.45, load: 1.3, slip: 0.5, flow: 0.5 });
      weave(40, 46);
      eye(1.5, 1.25, 2.1, 38, 0.8);
      aim(0, 0.95, 0);
      break;
    }
    case 'birch_couloir_shafts': {
      const s = 1712;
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
      cam.x = snap.x - 9;
      cam.z = snap.z + 19;
      cam.y = w.hf.heightAt(cam.x, cam.z) + 6.5;
      aim(3, 0.5, 24);
      cam.fov = 56;
      break;
    }
    case 'lip_launch_motion': {
      const l = w.lips[7];
      put(l.x, l.s + 9, Math.atan(l.exit), 31);
      snap.y = w.hf.heightAt(l.x, -l.s) + 2.2;
      snap.vy = -1;
      Object.assign(snap, { grounded: false, grab: true, tuck: true, airtime: 0.45, predictedAir: 1.9, yawOffset: 0.5, flow: 0.8 });
      snap.height = snap.y - g.h;
      eye(-6.4, -0.2, -5.6, 64, 1.2);
      aim(3, -1.4, 9);
      break;
    }
  }
  return { snap, cam, trail, spray: snap.grounded && snap.speed > 5 };
}
