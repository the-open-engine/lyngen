import { FLOW } from '../core/config.ts';
import { clamp } from '../core/rng.ts';
import type { SimEvent } from '../core/types.ts';
import type { SkierState } from '../physics/SkierSim.ts';

/** How well the run is going, 0 to 1. Lights the aurora and opens the music. */
export class Flow {
  value: number = FLOW.start;
  lanterns = 0;
  private lastSign = 0;
  private sinceSwitch = 99;

  reset(): void {
    this.value = FLOW.start;
    this.lanterns = 0;
    this.lastSign = 0;
    this.sinceSwitch = 99;
  }

  private add(v: number): void {
    this.value = clamp(this.value + v, 0, 1);
  }

  on(e: SimEvent): void {
    if (e.type === 'land') this.add((e.quality === 'clean' && e.airTime > 0.4 ? FLOW.landing : 0) + (e.spun ? FLOW.spin : 0));
    else if (e.type === 'brush') this.add(FLOW.nearMiss);
    else if (e.type === 'glance') this.add(-FLOW.glance);
    else if (e.type === 'tumble') this.add(-FLOW.tumble);
    else if (e.type === 'lantern') {
      this.lanterns++;
      this.add(FLOW.lantern);
    }
  }

  update(st: SkierState, dt: number): void {
    if (st.finished) return;
    this.sinceSwitch += dt;
    if (Math.abs(st.edge) > FLOW.carveEdge) {
      const sign = Math.sign(st.edge);
      if (sign !== this.lastSign) {
        if (this.lastSign !== 0) this.sinceSwitch = 0;
        this.lastSign = sign;
      }
      if (st.grounded && st.speed > FLOW.carveSpeed && this.sinceSwitch < FLOW.carveWindow) this.add(FLOW.carve * dt);
    }
    this.add(-FLOW.decay * dt);
  }
}

export interface RunResult {
  time: number;
  lanterns: number;
  longestAir: number;
  topSpeed: number;
}

export type Bests = Record<keyof RunResult, boolean>;

const KEY = 'lyngen.bests.v1';

/** Personal bests per seed, kept locally. Storage may be unavailable, which simply means no history. */
export function recordRun(seed: string, run: RunResult): Bests {
  let all: Record<string, RunResult> = {};
  try {
    all = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, RunResult>;
  } catch {
    all = {};
  }
  const old = all[seed];
  const better: Bests = {
    time: !!old && run.time < old.time,
    lanterns: !!old && run.lanterns > old.lanterns,
    longestAir: !!old && run.longestAir > old.longestAir,
    topSpeed: !!old && run.topSpeed > old.topSpeed,
  };
  all[seed] = {
    time: old ? Math.min(old.time, run.time) : run.time,
    lanterns: old ? Math.max(old.lanterns, run.lanterns) : run.lanterns,
    longestAir: old ? Math.max(old.longestAir, run.longestAir) : run.longestAir,
    topSpeed: old ? Math.max(old.topSpeed, run.topSpeed) : run.topSpeed,
  };
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // Private browsing: play on without history.
  }
  return better;
}
