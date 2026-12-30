import { Vector3 } from 'three';
import type { Controls, SimState } from '../physics/types';
import { DEG } from './math';
import type { World } from '../world/world';

export type ShowcasePreset = 'summit' | 'midslope_carve' | 'airtime' | 'trees_couloir' | 'fjord_rorbuer' | 'close_skier';
export const SHOWCASE_PRESETS: readonly ShowcasePreset[] = ['summit', 'midslope_carve', 'airtime', 'trees_couloir', 'fjord_rorbuer', 'close_skier'];

type Cam = { kind: 'title' } | { kind: 'arrival' } | { kind: 'chase' } | { kind: 'fixed'; place(s: SimState, w: World, eye: Vector3, look: Vector3): number };

export interface Shot {
  start: { x: number; d: number; heading: number; speed: number };
  /** Scripted seconds before the freeze; leaves real tracks and powder behind the skier. */
  time: number;
  controls(t: number, out: Controls): void;
  /** Ends the script early. */
  until?(s: SimState): boolean;
  /** Pins the exact pose of the frozen moment. */
  pin?(s: SimState, w: World): void;
  camera: Cam;
}

const still = (x: number, d: number, heading: number, camera: Cam): Shot => ({ start: { x, d, heading, speed: 0 }, time: 0, controls: () => {}, camera });
/** Nearest stretch at or below `d` that is clear of every lip's ramp and landing. */
const openStretch = (w: World, d: number) => {
  while (w.mountain.lips.some(l => d > l.d - 24 && d < l.d + 62)) d += 4;
  return d;
};
const lineHeading = (w: World, d: number) => Math.atan2(w.mountain.lineX(d + 20) - w.mountain.lineX(d - 20), 40);

/** Deterministic representative moments; the same seed and preset always give the same frame. */
export function makeShot(p: ShowcasePreset, w: World): Shot {
  const { mountain: m, layout, hf } = w;
  switch (p) {
    case 'summit': return still(0, 4, 0, { kind: 'title' });
    case 'fjord_rorbuer': return still(layout.apron.x, -layout.apron.z, 0.5 * layout.side, { kind: 'arrival' });
    case 'midslope_carve': {
      const at = openStretch(w, 560), d = at - 34, h = lineHeading(w, at);
      return {
        start: { x: m.lineX(d), d, heading: h - 0.42, speed: 22.5 }, time: 1.5, camera: { kind: 'chase' },
        controls: (t, c) => { c.steer = t < 0.35 ? -1 : 1; },
        pin: s => { s.lean = 44 * DEG; },
      };
    }
    case 'trees_couloir': {
      const at = openStretch(w, 1120), d = at - 32, h = lineHeading(w, at);
      return {
        start: { x: m.lineX(d), d, heading: h + 0.3, speed: 21.5 }, time: 1.5, camera: { kind: 'chase' },
        controls: (t, c) => { c.steer = t < 0.45 ? 1 : -1; },
        pin: s => { s.lean = -30 * DEG; },
      };
    }
    case 'airtime': {
      const lip = m.lips.find(l => l.d > 480) ?? m.lips[m.lips.length - 1], h = lineHeading(w, lip.d);
      return {
        start: { x: lip.x - Math.sin(h) * 30, d: lip.d - 30, heading: h, speed: 20 }, time: 2.6,
        controls: (_, c) => { c.steer = 0; },
        until: s => -s.pos.z >= lip.d + 8,
        pin: s => { s.pos.y = Math.max(s.pos.y, hf.height(s.pos.x, s.pos.z) + 3.0); s.grounded = false; s.airtime = 0.8; s.vel.y = Math.max(s.vel.y, 0.5); s.lean = 0; },
        camera: {
          kind: 'fixed', place: (s, _w, eye, look) => {
            const yaw = Math.atan2(s.vel.x, -s.vel.z), dx = Math.sin(yaw), dz = -Math.cos(yaw);
            // Crouched in the snow beside the take-off, so the figure flies against the far range and the lights.
            eye.set(s.pos.x - dx * 4.4 - dz * 2.7, 0, s.pos.z - dz * 4.4 + dx * 2.7);
            eye.y = hf.height(eye.x, eye.z) + 0.75;
            const rise = Math.atan2(s.pos.y + 0.9 - eye.y, 5.2), pitch = Math.min(12, Math.max(-7, rise / DEG + 9)) * DEG;
            look.set(s.pos.x + dx * 6, eye.y + 10.7 * Math.tan(pitch), s.pos.z + dz * 6);
            return 62;
          },
        },
      };
    }
    case 'close_skier': return {
      start: { x: m.lineX(openStretch(w, 300) - 28) - 12, d: openStretch(w, 300) - 26, heading: -8 * DEG, speed: 17 }, time: 1.5,
      controls: (t, c) => { c.steer = t < 0.3 ? 0 : 1; },
      until: s => s.heading >= 40 * DEG,
      pin: s => { s.lean = 38 * DEG; },
      camera: {
        kind: 'fixed', place: (s, _w, eye, look) => {
          eye.set(s.pos.x + 2.9, s.pos.y + 0.62, s.pos.z + 2.0);
          eye.y = Math.max(eye.y, hf.height(eye.x, eye.z) + 0.55);
          look.set(s.pos.x + 0.25, s.pos.y + 1.18, s.pos.z);
          return 52;
        },
      },
    };
  }
}
