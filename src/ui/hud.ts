import { el, fmtTime, Live } from './dom';
import { Figures, line, pathOf } from './glyphs';

export interface HudData { speedKmh: number; altitude: number; progress: number; elapsed: number; delta: number | null; hasBest: boolean }

const PW = 132, PH = 34;

/** Edge-aligned readouts. Nothing here takes pointer events except the seed button. */
export class Hud {
  private root = el('div', 'hud');
  private speed = new Figures('big'); private alt = new Figures('mid'); private time = new Figures('small'); private delta = new Figures('tiny');
  private slope = line([], PW, PH, 'hud-slope'); private done = line([], PW, PH, 'hud-slope done'); private dot = el('i', 'hud-dot'); private tick = el('i', 'hud-tick');
  private seed; private style = el('div', 'hud-style');
  private profile: [number, number][] = [];
  private styleTimer = 0; private drawn = -1;

  constructor(parent: HTMLElement, onSeed: () => void) {
    const seed = el('button', 'hud-seed');
    this.style.setAttribute('role', 'status');
    seed.type = 'button'; seed.setAttribute('aria-label', 'Choose a peak'); seed.addEventListener('click', () => { seed.blur(); onSeed(); });
    this.seed = new Live(seed);
    this.root.append(
      el('div', 'hud-speed live', '', this.speed.node, el('span', '', 'km/h')),
      el('div', 'hud-alt live', '', el('div', 'hud-line', '', this.slope, this.done, el('i', 'hud-home'), this.tick, this.dot), el('div', '', '', this.alt.node, el('span', '', 'm to fjord'))),
      el('div', 'hud-time live', '', this.delta.node, this.time.node), seed, this.style);
    parent.append(this.root);
  }

  setSeed(s: string): void { this.seed.set(s); }
  setLive(on: boolean): void { this.root.classList.toggle('on', on); }

  /** The hill in profile: distance across, elevation up. */
  setProfile(p: [number, number][]): void {
    this.profile = p.map(([x, y]) => [x * PW, PH - 2 - Math.min(1, Math.max(0, y)) * (PH - 4)]); this.drawn = -1;
    this.slope.firstElementChild?.setAttribute('d', pathOf(this.profile));
  }

  private at(f: number): [number, number] {
    const p = this.profile, n = p.length - 1;
    if (n < 1) return [0, 0];
    const u = Math.max(0, Math.min(1, f)) * n, i = Math.min(n - 1, u | 0), t = u - i;
    return [p[i][0] + (p[i + 1][0] - p[i][0]) * t, p[i][1] + (p[i + 1][1] - p[i][1]) * t];
  }

  update(d: HudData): void {
    this.speed.set(String(Math.round(d.speedKmh)));
    this.alt.set(String(Math.round(d.altitude)));
    this.time.set(fmtTime(d.elapsed));
    const step = Math.round(d.progress * 264);
    if (step !== this.drawn) {
      this.drawn = step;
      const [x, y] = this.at(d.progress), n = this.profile.length - 1;
      this.dot.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
      this.done.firstElementChild?.setAttribute('d', pathOf([...this.profile.slice(0, Math.floor(d.progress * n) + 1), [x, y]]));
    }
    // The small tick shows where the best run was at this moment.
    const ghost = d.hasBest && d.delta !== null;
    this.tick.style.display = ghost ? '' : 'none';
    if (ghost && d.delta !== null) { const [x, y] = this.at(d.progress + d.delta / 75); this.tick.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`; }
    this.delta.set(d.delta === null ? '' : `${d.delta < 0 ? '−' : '+'}${Math.abs(d.delta).toFixed(1)}`);
    this.delta.node.classList.toggle('ahead', d.delta !== null && d.delta < 0);
  }

  flash(text: string): void {
    this.style.textContent = text;
    this.style.classList.add('on');
    window.clearTimeout(this.styleTimer);
    this.styleTimer = window.setTimeout(() => this.style.classList.remove('on'), 1400);
  }

  clearFlash(): void { window.clearTimeout(this.styleTimer); this.style.classList.remove('on'); }
}
