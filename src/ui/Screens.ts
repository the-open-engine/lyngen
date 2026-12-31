import type { PlayerSim } from '../player/PlayerSim.ts';
import { ZONES } from '../world/CourseSpec.ts';
import { el } from './Hud.ts';

const MEDALS: readonly [number, string][] = [[88, 'Aurora'], [98, 'Gold'], [115, 'Silver'], [150, 'Bronze']];
const KEY = 'lyngen.best.v1';

export interface Best { time: number; splits: number[] }

/** Local bests, tolerant of blocked storage. */
export function loadBest(seed: string): Best | null {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, Best>;
    return all[seed] ?? null;
  } catch {
    return null;
  }
}

export function saveBest(seed: string, best: Best): void {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, Best>;
    all[seed] = best;
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // Private mode: bests last for the session only.
  }
}

export const formatTime = (t: number): string => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
export const formatDelta = (d: number): string => `${d < 0 ? '−' : '+'}${Math.abs(d).toFixed(1)}`;

export type ScreenName = 'title' | 'paused' | 'finished' | null;

export class Screens {
  private readonly title: HTMLElement;
  private readonly pause: HTMLElement;
  private readonly results: HTMLElement;

  constructor(parent: HTMLElement) {
    this.title = el('div', 'screen title', parent);
    el('h1', '', this.title, 'LYNGEN');
    const foot = el('div', '', this.title);
    el('p', 'go', foot, 'Press Enter or click to drop in');
    const keys = el('p', 'keys', foot);
    keys.innerHTML = '<kbd>A</kbd> <kbd>D</kbd> carve, hold in the air to spin &nbsp; <kbd>W</kbd> tuck &nbsp; <kbd>S</kbd> brake, press in the air to backflip<br><kbd>Space</kbd> pop, hold for more &nbsp; <kbd>R</kbd> restart &nbsp; <kbd>P</kbd> pause &nbsp; <kbd>M</kbd> mute';
    this.pause = el('div', 'screen', parent);
    el('h2', '', this.pause, 'Paused');
    const p = el('p', '', this.pause);
    p.innerHTML = '<kbd>P</kbd> resume &nbsp; <kbd>R</kbd> restart from the summit &nbsp; <kbd>1</kbd>–<kbd>6</kbd> practise a zone &nbsp; <kbd>M</kbd> mute';
    this.results = el('div', 'screen results', parent);
    this.show(null);
  }

  show(name: ScreenName): void {
    this.title.hidden = name !== 'title';
    this.pause.hidden = name !== 'paused';
    this.results.hidden = name !== 'finished';
  }

  fillResults(sim: PlayerSim, best: Best | null, practice: boolean): void {
    const t = sim.time;
    const medal = practice ? 'Practice' : MEDALS.find(([limit]) => t <= limit)?.[1];
    this.results.replaceChildren();
    el('h2', '', this.results, `${formatTime(t)}${medal ? `  ${medal}` : ''}`);
    const style = sim.cur.style.toLocaleString('en-US');
    const top = sim.bestTrick.label ? `  Best trick: ${sim.bestTrick.label} (${sim.bestTrick.points.toLocaleString('en-US')})` : '';
    el('p', '', this.results, `Style ${style}.${top}`);
    const table = el('table', '', this.results);
    let prev = 0;
    let prevBest = 0;
    ZONES.forEach((z, i) => {
      const at = sim.splits[i];
      if (at === undefined) return;
      const row = el('tr', '', table);
      el('td', '', row, z.name);
      el('td', '', row, (at - prev).toFixed(1));
      if (best?.splits[i] !== undefined) {
        const d = at - prev - (best.splits[i] - prevBest);
        el('td', d <= 0 ? 'up' : 'down', row, formatDelta(d));
        prevBest = best.splits[i];
      }
      prev = at;
    });
    const p = el('p', 'go', this.results);
    p.innerHTML = '<kbd>R</kbd> ski it again';
  }
}
