import type { PlayerSim } from '../player/PlayerSim.ts';
import { ZONES } from '../world/CourseSpec.ts';
import { el, sentence } from './Hud.ts';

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

/** 'storfjorden-aurora' -> 'Storfjorden aurora' */
const mountainName = (seed: string): string => {
  const s = seed.replace(/[-_]+/g, ' ').trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
};

const keys = (parent: HTMLElement, tall: boolean, rows: readonly [string, string][]): HTMLElement => {
  const k = el('div', tall ? 'keys tall' : 'keys', parent);
  for (const [key, what] of rows) {
    const row = el('span', '', k);
    el('kbd', '', row, key);
    row.append(what);
  }
  return k;
};

export class Screens {
  private readonly title: HTMLElement;
  private readonly pause: HTMLElement;
  private readonly results: HTMLElement;
  private readonly where: HTMLElement;
  private readonly pausedOn: HTMLElement;
  private seed = '';

  constructor(parent: HTMLElement) {
    this.title = el('div', 'screen title first', parent);
    const h = el('h1', '', this.title);
    h.setAttribute('aria-label', 'LYNGEN');
    [...'LYNGEN'].forEach((c, i) => el('span', '', h, c).style.setProperty('--i', String(i)));
    el('p', 'tag', this.title, 'Summit to fjord, 926 metres down');
    const foot = el('div', 'foot', this.title);
    const left = el('div', '', foot);
    el('p', 'go', left, 'Press Enter to drop in');
    keys(left, false, [
      ['A D', 'Carve'], ['W', 'Tuck'], ['S', 'Brake'], ['Space', 'Pop, hold for more'],
      ['A D', 'Spin in the air'], ['W', 'Grab'], ['S', 'Backflip'], ['P', 'Pause'],
    ]);
    this.where = el('div', 'where', foot);

    this.pause = el('div', 'screen paused', parent);
    const p = el('h2', '', this.pause);
    this.pausedOn = el('small', '', p);
    p.append('Paused');
    keys(this.pause, true, [
      ['P', 'Resume'], ['R', 'Restart from the summit'], ['1 – 6', 'Practise a zone'], ['N', 'Another mountain'], ['M', 'Mute or unmute'],
    ]);
    this.results = el('div', 'screen results', parent);
    this.show(null);
  }

  show(name: ScreenName): void {
    this.title.hidden = name !== 'title';
    // The wordmark makes its entrance once; later returns are immediate.
    if (name !== 'title' && name !== null) this.title.classList.remove('first');
    this.pause.hidden = name !== 'paused';
    this.results.hidden = name !== 'finished';
  }

  setMountain(seed: string, best: Best | null): void {
    if (this.seed) this.title.classList.remove('first');
    this.seed = seed;
    this.where.replaceChildren();
    el('b', '', this.where, mountainName(seed));
    if (best) el('div', '', this.where, `Your best ${formatTime(best.time)}`);
    keys(this.where, true, [['N', 'Another mountain']]).className = '';
    this.pausedOn.textContent = mountainName(seed);
  }

  fillResults(sim: PlayerSim, best: Best | null, practice: boolean): void {
    const t = sim.time;
    const medal = practice ? 'Practice run' : MEDALS.find(([limit]) => t <= limit)?.[1];
    this.results.replaceChildren();
    const h = el('h2', '', this.results);
    el('small', `medal ${medal?.toLowerCase() ?? ''}`, h, medal ? (practice ? medal : `${medal} medal`) : mountainName(this.seed));
    h.append(formatTime(t));
    const stats = el('p', 'stats', this.results, 'Style ');
    el('b', '', stats, sim.cur.style.toLocaleString('en-US'));
    if (sim.bestTrick.label) {
      stats.append(' · Best trick ');
      el('b', '', stats, sentence(sim.bestTrick.label));
    }
    if (!practice && best) el('p', t < best.time ? 'up' : '', this.results, t < best.time ? `New best, ${(best.time - t).toFixed(1)} s faster` : `Your best ${formatTime(best.time)}`);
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
    keys(this.results, true, [['R', 'Ski it again'], ['N', 'Another mountain']]).style.marginTop = '0';
  }
}
