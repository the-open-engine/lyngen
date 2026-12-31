import type { AudioState } from '../audio/AudioEngine.ts';
import { PlayerSim, type FailureReason, type RunCounts } from '../player/PlayerSim.ts';
import type { RenderStats } from '../render/ViewAdapter.ts';
import { ZONES, type ZoneId } from '../world/CourseSpec.ts';
import { worldSignature, type WorldSignature } from '../world/World.ts';
import { STEP } from './Clock.ts';
import type { Game, Mode } from './Game.ts';
import { KEY_ACTIONS } from './keys.ts';

interface Vec { x: number; y: number; z: number }

export interface GameState {
  mode: Mode | 'crashed';
  seed: string;
  elapsedSec: number;
  scoreOrProgress: number;
  primaryMetric: number;
  position: Vec;
  velocity: Vec;
  groundedOrActive: boolean;
  failureCount: number;
  failureReason: FailureReason | null;
  inFailureOrRecovery: boolean;
  paused: boolean;
  finished: boolean;
  audio: AudioState;
  render: RenderStats;
  tickMs: { last: number; avg: number; p95: number };
  styleScore: number;
  flow: number;
  multiplier: number;
  zone: string;
  edge: number;
  preload: number;
  airtimeSec: number;
  lastLanding: string | null;
  counts: RunCounts;
}

export interface GameDebug {
  getState(): GameState;
  sampleWorldSignature(): WorldSignature;
  setSeed(seed: string): void;
  startRun(): void;
  restart(): void;
  setShowcaseView(presetName: string): boolean;
  triggerCollisionTest(): { triggered: boolean; failureCount: number; failureReason: string };
  warpTo(anchor: ZoneId, speed?: number): void;
  simulate(script: { keys: string[]; seconds: number }[]): { state: GameState; trajectoryHash: string };
}

declare global {
  interface Window { __GAME_DEBUG__?: GameDebug }
}

const r3 = (v: number): number => Math.round(v * 1000) / 1000;

function readState(game: Game, sim: PlayerSim): GameState {
  const c = sim.cur;
  const live = sim === game.sim;
  return {
    mode: live ? (game.mode === 'running' && c.crashed ? 'crashed' : game.mode) : c.crashed ? 'crashed' : sim.finished ? 'finished' : 'running',
    seed: game.world.seed,
    elapsedSec: r3(sim.time),
    scoreOrProgress: Math.round(c.progress * 1e5) / 1e5,
    primaryMetric: Math.round(c.speed * 36) / 10,
    position: { x: r3(c.x), y: r3(c.y), z: r3(c.z) },
    velocity: { x: r3(c.vx), y: r3(c.vy), z: r3(c.vz) },
    groundedOrActive: c.grounded,
    failureCount: live ? game.failures : sim.failures,
    failureReason: sim.failureReason,
    inFailureOrRecovery: c.crashed,
    paused: live && game.mode === 'paused',
    finished: sim.finished,
    audio: game.audio.state(),
    render: game.view.stats(),
    tickMs: game.clock.stats(),
    styleScore: c.style,
    flow: r3(c.flow),
    multiplier: c.multiplier,
    zone: ZONES[c.zone].id,
    edge: r3(c.edge),
    preload: r3(c.preload),
    airtimeSec: r3(c.airtime),
    lastLanding: sim.lastLanding,
    counts: { ...sim.counts },
  };
}

export function installDebugApi(game: Game): void {
  window.__GAME_DEBUG__ = {
    getState: () => readState(game, game.sim),
    sampleWorldSignature: () => worldSignature(game.world),
    setSeed: seed => game.setSeed(seed),
    startRun: () => game.startRun(),
    restart: () => game.restart(),
    setShowcaseView: name => game.setShowcaseView(name),
    triggerCollisionTest: () => {
      if (game.mode === 'paused') game.setPaused(false);
      if (game.mode !== 'running') game.restart();
      const before = game.failures;
      game.sim.forceCrash();
      return { triggered: game.failures > before, failureCount: game.failures, failureReason: game.sim.failureReason ?? '' };
    },
    warpTo: (anchor, speed) => game.practiseZone(anchor, speed),
    simulate: script => {
      const sim = new PlayerSim(game.world);
      let hash = 2166136261;
      const mix = (v: number): void => {
        hash = Math.imul(hash ^ Math.round(v * 1000), 16777619);
      };
      for (const part of script) {
        const actions = part.keys.map(k => KEY_ACTIONS[k]).filter(Boolean);
        for (const a of actions) sim.key(a, true);
        for (let i = Math.round(part.seconds / STEP); i > 0; i--) {
          sim.step(STEP);
          sim.events.length = 0;
          mix(sim.cur.x);
          mix(sim.cur.y);
          mix(sim.cur.z);
        }
        for (const a of actions) sim.key(a, false);
      }
      return { state: readState(game, sim), trajectoryHash: (hash >>> 0).toString(16).padStart(8, '0') };
    },
  };
}
