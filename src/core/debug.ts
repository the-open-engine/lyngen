import type { Game } from './Game.ts';
import type { CollisionTestResult, DebugState, SectionId, WorldSignature } from './types.ts';

export interface GameDebug {
  getState(): DebugState;
  sampleWorldSignature(): WorldSignature;
  setSeed(seed: string): void;
  startRun(section?: SectionId): void;
  restart(): void;
  setShowcaseView(presetName: string): void;
  triggerCollisionTest(): CollisionTestResult;
}

declare global {
  interface Window {
    __GAME_DEBUG__?: GameDebug;
  }
}

export function installDebug(game: Game): void {
  window.__GAME_DEBUG__ = {
    getState: () => game.getState(),
    sampleWorldSignature: () => game.signature(),
    setSeed: seed => game.setSeed(seed),
    startRun: section => game.startRun(section),
    restart: () => game.restart(),
    setShowcaseView: name => game.setShowcaseView(name),
    triggerCollisionTest: () => game.collisionTest(),
  };
}
