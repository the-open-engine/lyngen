import type { SimEvent } from '../core/Events.ts';
import type { SimSnapshot } from '../player/PlayerSim.ts';
import { SUMMIT_Y } from '../world/CourseSpec.ts';

export function el(tag: string, cls = '', parent?: HTMLElement, text = ''): HTMLElement {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  parent?.append(e);
  return e;
}

/** Speed, flow, altitude and one callout line. Writes to the DOM only when a value changes. */
export class Hud {
  readonly root: HTMLElement;
  private readonly speed: HTMLElement;
  private readonly mult: HTMLElement;
  private readonly flow: HTMLElement;
  private readonly tick: HTMLElement;
  private readonly alt: HTMLElement;
  private readonly call: HTMLElement;
  private shownSpeed = -1;
  private shownMult = 0;
  private shownAlt = -1;
  private shownFlow = -1;
  private priority = 0;
  private callAge = 9;

  constructor(parent: HTMLElement) {
    this.root = el('div', 'hud', parent);
    const s = el('div', 'speed', this.root);
    this.speed = el('b', '', s, '0');
    el('small', '', s, 'km/h');
    const f = el('div', 'flow', s);
    this.mult = el('span', '', f, '×1');
    this.flow = el('i', '', el('div', 'bar', f));
    const a = el('div', 'alt', this.root);
    this.tick = el('i', '', a);
    this.alt = el('em', '', a);
    this.call = el('div', 'call', this.root);
  }

  update(s: SimSnapshot, dt: number): void {
    this.callAge += dt;
    const v = Math.round(s.speed * 3.6);
    if (v !== this.shownSpeed) this.speed.textContent = String((this.shownSpeed = v));
    if (s.multiplier !== this.shownMult) {
      this.shownMult = s.multiplier;
      this.mult.textContent = `×${s.multiplier}`;
    }
    const f = Math.round(s.flow * 200) / 200;
    if (f !== this.shownFlow) {
      this.shownFlow = f;
      this.flow.style.transform = `scaleX(${f})`;
    }
    const y = Math.max(0, Math.round(s.y));
    if (y !== this.shownAlt) {
      this.shownAlt = y;
      const top = `${((1 - Math.min(1, y / SUMMIT_Y)) * 100).toFixed(1)}%`;
      this.tick.style.top = top;
      this.alt.style.top = top;
      this.alt.textContent = `${y} m`;
    }
  }

  /** One line at a time; a bigger moment replaces a smaller one, never the reverse. */
  react(events: readonly SimEvent[], split: (e: SimEvent) => string): void {
    for (const e of events) {
      if (e.type === 'line') this.say(e.label, 4);
      else if (e.type === 'thread') this.say(e.label, 3);
      else if (e.type === 'landing' && e.label) this.say(e.label, 3, e.side < 0);
      else if (e.type === 'nearMiss') this.say(e.label, 2);
      else if (e.type === 'pop' && e.label) this.say(e.label, 2);
      else if (e.type === 'rebound') this.say(e.label, 1);
      else if (e.type === 'split') this.say(split(e), 2);
      else if (e.type === 'crash') this.say(CRASH_TEXT[e.label] ?? 'WIPEOUT', 5, true);
    }
  }

  private say(text: string, priority: number, rough = false): void {
    if (this.callAge < 0.7 && priority < this.priority) return;
    this.priority = priority;
    this.callAge = 0;
    this.call.textContent = text;
    this.call.className = rough ? 'call rough' : 'call';
    void this.call.offsetWidth;
    this.call.classList.add('on');
  }

  clear(): void {
    this.call.className = 'call';
    this.callAge = 9;
  }
}

/** Every crash says what caused it. */
const CRASH_TEXT: Readonly<Record<string, string>> = {
  tree: 'HIT A TREE', rock: 'HIT A ROCK', structure: 'HIT A FENCE OR CABIN', overrotation: 'FLIP NOT FINISHED', impact: 'LANDED TOO HARD', out_of_bounds: 'OFF THE MOUNTAIN', debug: 'WIPEOUT',
};
