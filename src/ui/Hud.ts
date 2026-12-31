import type { SimEvent } from '../core/Events.ts';
import type { SimSnapshot } from '../player/PlayerSim.ts';
import { COURSE_LENGTH, SUMMIT_Y, ZONES } from '../world/CourseSpec.ts';
import type { WorldData } from '../world/World.ts';

export function el(tag: string, cls = '', parent?: HTMLElement, text = ''): HTMLElement {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  parent?.append(e);
  return e;
}

function svg(tag: string, attrs: Record<string, string>, parent: Element): SVGElement {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  parent.append(e);
  return e;
}

const W = 176;
const H = 74;
const clock = (t: number): string => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;

/** Speed and flow on the left, the mountain's own profile on the right, one callout line. Touches the DOM only on change. */
export class Hud {
  readonly root: HTMLElement;
  private readonly speed: HTMLElement;
  private readonly mult: HTMLElement;
  private readonly cells: HTMLElement[] = [];
  private readonly alt: HTMLElement;
  private readonly time: HTMLElement;
  private readonly lines: SVGElement[] = [];
  private readonly gates: SVGElement;
  private readonly dot: SVGElement;
  private readonly call: HTMLElement;
  private readonly profile = new Float32Array(65);
  private readonly shown = { speed: -1, mult: 1, flow: -1, alt: -1, time: '', at: -1 };
  private style = 0;
  private priority = 0;
  private callAge = 9;

  constructor(parent: HTMLElement) {
    this.root = el('div', 'hud', parent);
    const s = el('div', 'speed', this.root);
    const f = el('div', 'flow', s);
    this.speed = el('b', '', s, '0');
    el('small', '', s, 'km/h');
    this.mult = el('span', '', f, '×1');
    const bar = el('div', '', f);
    for (let i = 0; i < 5; i++) this.cells.push(el('i', '', bar));
    const d = el('div', 'descent', this.root);
    const p = el('p', '', d);
    this.time = el('b', '', p, '0:00.0');
    this.alt = el('span', '', p);
    const g = svg('svg', { width: String(W), height: String(H), viewBox: `0 0 ${W} ${H}` }, d);
    for (const c of ['under', 'way', 'done']) this.lines.push(svg('path', { class: c, pathLength: '1' }, g));
    this.gates = svg('path', { class: 'gate' }, g);
    this.dot = svg('circle', { r: '4.6' }, g);
    this.lines[2].setAttribute('stroke-dasharray', '0 2');
    this.call = el('div', 'call', this.root);
  }

  /** Traces the course the player is about to ski. */
  setWorld(w: WorldData): void {
    const n = this.profile.length - 1;
    for (let i = 0; i <= n; i++) {
      const s = (i / n) * COURSE_LENGTH;
      this.profile[i] = (1 - w.hf.heightAt(w.centreX(s), -s) / SUMMIT_Y) * H;
    }
    const d = Array.from(this.profile, (y, i) => `${i ? 'L' : 'M'}${((i / n) * W).toFixed(1)} ${y.toFixed(1)}`).join('');
    for (const l of this.lines) l.setAttribute('d', d);
    this.gates.setAttribute('d', ZONES.slice(1).map(z => {
      const x = (z.s0 / COURSE_LENGTH) * W;
      const y = this.profileY(z.s0 / COURSE_LENGTH);
      return `M${x.toFixed(1)} ${(y - 5).toFixed(1)}v10`;
    }).join(''));
    this.shown.at = -1;
  }

  private profileY(t: number): number {
    const n = this.profile.length - 1;
    const k = Math.min(n - 0.001, Math.max(0, t * n));
    const i = Math.floor(k);
    return this.profile[i] + (this.profile[i + 1] - this.profile[i]) * (k - i);
  }

  update(s: SimSnapshot, dt: number): void {
    const o = this.shown;
    this.callAge += dt;
    const v = Math.round(s.speed * 3.6);
    if (v !== o.speed) this.speed.textContent = String((o.speed = v));
    if (s.multiplier !== o.mult) {
      if (s.multiplier > o.mult) {
        this.mult.className = '';
        void this.mult.offsetWidth;
        this.mult.className = 'up';
      }
      o.mult = s.multiplier;
      this.mult.textContent = `×${s.multiplier}`;
    }
    const f = Math.round(s.flow * 100) / 100;
    if (f !== o.flow) {
      o.flow = f;
      this.cells.forEach((c, i) => c.style.setProperty('--f', String(Math.min(1, Math.max(0, f * 5 - i)))));
    }
    const y = Math.max(0, Math.round(s.y));
    if (y !== o.alt) this.alt.textContent = `${(o.alt = y)} m`;
    const t = clock(s.time);
    if (t !== o.time) this.time.textContent = o.time = t;
    const at = Math.round(Math.min(1, Math.max(0, -s.z / COURSE_LENGTH)) * 500) / 500;
    if (at !== o.at) {
      o.at = at;
      this.dot.setAttribute('cx', (at * W).toFixed(1));
      this.dot.setAttribute('cy', this.profileY(at).toFixed(1));
      this.lines[2].setAttribute('stroke-dasharray', `${at} 2`);
    }
  }

  /** One line at a time; a bigger moment replaces a smaller one, never the reverse. */
  react(events: readonly SimEvent[], style: number, split: (e: SimEvent) => string): void {
    const gain = style - this.style;
    this.style = style;
    for (const e of events) {
      if (e.type === 'line') this.say(e.label, 4, 'big warm', gain);
      else if (e.type === 'thread') this.say(e.label, 3, 'big', gain);
      else if (e.type === 'landing' && e.label) this.say(e.label, 3, e.side < 0 ? 'rough' : gain > 300 ? 'big' : '', gain);
      else if (e.type === 'nearMiss') this.say(e.label, 2, '', gain);
      else if (e.type === 'pop' && e.label) this.say(e.label, 2, '', gain);
      else if (e.type === 'rebound') this.say(e.label, 1, '', gain);
      else if (e.type === 'split') this.say(split(e), 2, 'warm', 0);
      else if (e.type === 'crash') this.say(CRASH_TEXT[e.label] ?? 'Wipeout', 5, 'rough', 0);
    }
  }

  private say(text: string, priority: number, tone: string, gain: number): void {
    if (this.callAge < 0.7 && priority < this.priority) return;
    this.priority = priority;
    this.callAge = 0;
    this.call.textContent = sentence(text);
    if (gain > 0) el('em', '', this.call, `+${Math.round(gain)}`);
    this.call.className = `call ${tone}`;
    void this.call.offsetWidth;
    this.call.classList.add('on');
  }

  clear(): void {
    this.call.className = 'call';
    this.callAge = 9;
    this.style = 0;
    this.shown.mult = 1;
    this.mult.textContent = '×1';
  }
}

/** The simulation shouts its labels; the type sets them in small caps. */
export const sentence = (s: string): string => s.charAt(0) + s.slice(1).toLowerCase().replace(/(\d) +(?=\d)/, '$1 · ');

/** Every crash says what caused it. */
const CRASH_TEXT: Readonly<Record<string, string>> = {
  tree: 'Hit a tree', rock: 'Hit a rock', structure: 'Hit a fence or cabin', overrotation: 'Flip not finished', impact: 'Landed too hard', out_of_bounds: 'Off the mountain', debug: 'Wipeout',
};
