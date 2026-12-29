import { FINISH_D } from '../physics/skierSim';
import type { Game, Mode } from './game';
import { clamp } from './math';
import { SHOWCASE_PRESETS, type ShowcasePreset } from './showcase';

export interface LyngenDebugState {
  mode: Mode; seed: string; elapsedSec: number; speedKmh: number;
  /** Metres left to the fjord. */
  altitudeM: number;
  progress01: number;
  position: [number, number, number]; headingRad: number;
  /** Signed lean in radians, positive to the right. */
  carveAngle: number;
  grounded: boolean; airtimeSec: number;
  crashed: boolean; paused: boolean; finished: boolean; crashCount: number; trackPoints: number;
  audio: { initialized: boolean; muted: boolean; running: boolean; carveGain: number; windGain: number };
  /** Every pass of the last frame. */
  render: { calls: number; triangles: number; geometries: number; textures: number };
  /** CPU time of the last 240 ticks. */
  tickMs: { last: number; avg: number; p95: number };
}

export interface LyngenDebugApi {
  getState(): LyngenDebugState;
  getTerrainHeight(x: number, z: number): number;
  startRun(): void;
  setSeed(seed: string): void;
  setShowcaseView(preset: ShowcasePreset): void;
  triggerCrashTest(): void;
  restart(): void;
}

declare global { interface Window { readonly __LYNGEN_DEBUG__: LyngenDebugApi } }

export function installDebugApi(game: Game): void {
  const api: LyngenDebugApi = {
    getState() {
      const { s, finished } = game.sim;
      return {
        mode: game.mode, seed: game.world.seed, elapsedSec: s.elapsed, speedKmh: s.speed * 3.6, altitudeM: Math.max(0, s.pos.y), progress01: clamp(-s.pos.z / FINISH_D, 0, 1),
        position: [s.pos.x, s.pos.y, s.pos.z], headingRad: s.heading, carveAngle: s.lean, grounded: s.grounded, airtimeSec: s.airtime,
        crashed: s.crashT > 0, paused: game.paused, finished, crashCount: s.crashCount, trackPoints: game.tracks.count,
        audio: game.audio.debug(), render: { ...game.perf.render }, tickMs: game.perf.summary(),
      };
    },
    getTerrainHeight: (x, z) => game.world.hf.height(x, z),
    startRun: () => game.startRun(),
    setSeed: seed => game.setSeed(seed),
    setShowcaseView(preset) {
      if (!SHOWCASE_PRESETS.includes(preset)) throw new RangeError(`Unknown showcase preset: ${String(preset)}`);
      game.showcase(preset);
    },
    triggerCrashTest: () => game.crashTest(),
    restart: () => game.restart(),
  };
  Object.defineProperty(window, '__LYNGEN_DEBUG__', { value: Object.freeze(api), writable: false, configurable: true });
}
