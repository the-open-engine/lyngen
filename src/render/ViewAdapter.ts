import type { CameraState } from '../camera/ChaseCamera.ts';
import type { ShowcasePreset } from '../camera/ShowcaseCamera.ts';
import type { SimEvent } from '../core/Events.ts';
import type { QualitySettings, Tier } from '../core/Quality.ts';
import type { SimSnapshot } from '../player/PlayerSim.ts';
import type { WorldData } from '../world/World.ts';

export interface RenderStats {
  calls: number;
  triangles: number;
  geometries: number;
  textures: number;
  submitMs: number;
  tier: Tier;
  lastFlagship: { calls: number; triangles: number } | null;
}

/** The stage boundary. Views only read simulation data; Stage 3 adds a second implementation. */
export interface ViewAdapter {
  build(world: WorldData, quality: QualitySettings): void;
  /** Loads a newly built world. Called before frame timing starts, because it is a load, not a tick. */
  prepare?(): void;
  update(snap: SimSnapshot, events: readonly SimEvent[], cam: CameraState, dt: number): void;
  /** `still` asks for a full-quality held frame, whatever the tier. */
  render(still?: boolean): void;
  showcase(preset: ShowcasePreset, world: WorldData): void;
  resize(w: number, h: number, dpr: number): void;
  stats(): RenderStats;
  dispose(): void;
}
