import { el, fmtTime, Live } from './dom';

export interface HudData { speedKmh: number; altitude: number; progress: number; elapsed: number; delta: number | null; hasBest: boolean }

/** Edge-aligned readouts. Nothing here takes pointer events except the seed button. */
export class Hud {
  private root = el('div', 'hud');
  private speed; private alt; private time; private delta; private deltaNode; private fill; private tick; private seed; private style;
  private styleTimer = 0;

  constructor(parent: HTMLElement, onSeed: () => void) {
    const speed = el('b'), alt = el('b'), time = el('b'), seed = el('button', 'hud-seed');
    this.deltaNode = el('i', 'hud-delta'); this.fill = el('i', 'hud-fill'); this.tick = el('i', 'hud-tick'); this.style = el('div', 'hud-style');
    this.style.setAttribute('role', 'status');
    seed.type = 'button'; seed.setAttribute('aria-label', 'Choose a peak'); seed.addEventListener('click', onSeed);
    this.speed = new Live(speed); this.alt = new Live(alt); this.time = new Live(time); this.delta = new Live(this.deltaNode); this.seed = new Live(seed);
    this.root.append(
      el('div', 'hud-speed live', '', speed, el('span', '', 'km/h')),
      el('div', 'hud-alt live', '', el('div', '', '', alt, el('span', '', 'm to fjord')), el('div', 'hud-line', '', this.fill, this.tick)),
      el('div', 'hud-time live', '', this.deltaNode, time), seed, this.style);
    parent.append(this.root);
  }

  setSeed(s: string): void { this.seed.set(s); }
  setLive(on: boolean): void { this.root.classList.toggle('on', on); }

  update(d: HudData): void {
    this.speed.set(String(Math.round(d.speedKmh)));
    this.alt.set(String(Math.round(d.altitude)));
    this.time.set(fmtTime(d.elapsed));
    this.fill.style.transform = `scaleX(${d.progress.toFixed(3)})`;
    // The hairline tick shows where the best run was at this moment.
    this.tick.style.display = d.hasBest && d.delta !== null ? '' : 'none';
    if (d.delta !== null) this.tick.style.left = `${Math.max(0, Math.min(100, (d.progress + d.delta / 75) * 100)).toFixed(1)}%`;
    this.delta.set(d.delta === null ? '' : `${d.delta < 0 ? '−' : '+'}${Math.abs(d.delta).toFixed(1)}`);
    this.deltaNode.classList.toggle('ahead', d.delta !== null && d.delta < 0);
  }

  flash(text: string): void {
    this.style.textContent = text;
    this.style.classList.add('on');
    window.clearTimeout(this.styleTimer);
    this.styleTimer = window.setTimeout(() => this.style.classList.remove('on'), 1200);
  }

  clearFlash(): void { window.clearTimeout(this.styleTimer); this.style.classList.remove('on'); }
}
