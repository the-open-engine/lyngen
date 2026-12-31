import { COURSE } from '../core/config.ts';
import type { Bests, RunResult } from '../player/Flow.ts';
import type { SimEvent } from '../core/types.ts';
import type { SkierState } from '../physics/SkierSim.ts';
import type { Lantern } from '../world/scatter.ts';
import { CSS } from './styles.ts';
import { Digits, strokes } from './strokes.ts';
import { SECTIONS } from '../world/profile.ts';
import { FINISH, KEYS, PAUSE, WORDMARK } from './screens.ts';

export interface HudActions {
  resume(): void;
  restart(): void;
  newMountain(): void;
}

function el(parent: HTMLElement, cls: string, html = '', tag = 'div'): HTMLElement {
  const e = document.createElement(tag);
  e.className = cls;
  e.innerHTML = html;
  parent.appendChild(e);
  return e;
}

export const clockText = (sec: number): string => {
  const m = Math.floor(sec / 60);
  return `${m}:${(sec - m * 60).toFixed(1).padStart(4, '0')}`;
};

/** A few words over the mountain. DOM only changes when a displayed value changes. */
export class Hud {
  private readonly root: HTMLElement;
  private readonly title: HTMLElement;
  private readonly begin: HTMLElement;
  private readonly keys: HTMLElement;
  private readonly speed: HTMLElement;
  private readonly digits: Digits;
  private readonly place: HTMLElement;
  private placeLeft = 0;
  private section = -1;
  private readonly alt: HTMLElement;
  private readonly dot: HTMLElement;
  private readonly altText: HTMLElement;
  private readonly moment: HTMLElement;
  private readonly pause: HTMLElement;
  private readonly finish: HTMLElement;
  private ticks: HTMLElement[] = [];
  private lastSpeed = -1;
  private lastAlt = -1;
  private momentLeft = 0;
  private top = 813;

  constructor(host: HTMLElement, actions: HudActions) {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    this.root = el(host, 'ui');
    this.title = el(this.root, 'title', `<h1 style="margin:0">${WORDMARK}</h1><p>Summit to fjord</p>`);
    this.begin = el(this.root, 'begin', 'Press Enter or click to drop in');
    this.keys = el(this.root, 'keys', KEYS);
    this.speed = el(this.root, 'speed off', '<b></b><span>km/h</span>');
    this.digits = new Digits(this.speed.firstElementChild as HTMLElement);
    this.place = el(this.root, 'place off');
    this.alt = el(this.root, 'alt off');
    this.dot = el(this.alt, '', '', 'em');
    this.altText = el(this.alt, '', '', 'span');
    this.moment = el(this.root, 'moment off');
    this.moment.setAttribute('role', 'status');
    this.pause = el(this.root, 'screen off', PAUSE);
    this.finish = el(this.root, 'screen finish off', FINISH);
    const wire = (node: HTMLElement, name: string, fn: () => void): void => {
      node.querySelector<HTMLButtonElement>(`[data-do="${name}"]`)?.addEventListener('click', ev => {
        (ev.currentTarget as HTMLElement).blur();
        fn();
      });
    };
    wire(this.pause, 'resume', actions.resume);
    wire(this.pause, 'restart', actions.restart);
    wire(this.pause, 'new', actions.newMountain);
    wire(this.finish, 'restart', actions.restart);
    wire(this.finish, 'new', actions.newMountain);
  }

  setCourse(lanterns: readonly Lantern[], seed: string, topY: number): void {
    this.top = topY;
    for (const t of this.ticks) t.remove();
    this.ticks = lanterns.map(l => {
      const t = el(this.alt, '', '', 'i');
      t.style.top = `${((1 - l.y / topY) * 100).toFixed(1)}%`;
      return t;
    });
    const name = this.pause.querySelector('[data-seed]');
    if (name) name.textContent = seed;
  }

  mode(kind: 'opening' | 'riding' | 'finished' | 'hidden'): void {
    const show = (e: HTMLElement, on: boolean): void => void e.classList.toggle('off', !on);
    show(this.title, kind === 'opening');
    show(this.begin, kind === 'opening');
    show(this.keys, kind === 'opening');
    show(this.speed, kind === 'riding');
    show(this.alt, kind === 'riding');
    show(this.finish, kind === 'finished');
    if (kind !== 'riding') {
      this.hideMoment();
      this.hidePlace();
    }
  }

  setPaused(on: boolean): void {
    this.pause.classList.toggle('off', !on);
    this.speed.style.opacity = on ? '0' : '';
    this.alt.style.opacity = on ? '0' : '';
    if (on) {
      this.hideMoment();
      this.hidePlace();
    }
  }

  resetRun(): void {
    for (const t of this.ticks) t.className = '';
    this.section = -1;
    this.hideMoment();
    this.hidePlace();
  }

  private hideMoment(): void {
    this.momentLeft = 0;
    this.moment.classList.add('off');
  }

  private hidePlace(): void {
    this.placeLeft = 0;
    this.place.classList.add('off');
  }

  /** The mountain's own names, written across the sky once as you ride into each. */
  private arrive(s: number): void {
    let k = 0;
    SECTIONS.forEach((x, i) => {
      if (s >= x.from) k = i;
    });
    if (k === this.section) return;
    this.section = k;
    this.place.innerHTML = strokes(SECTIONS[k].name, 'draw', true);
    this.place.classList.remove('off');
    this.placeLeft = 2.6;
  }

  private say(text: string): void {
    this.moment.innerHTML = `<span>${text}</span>`;
    this.moment.classList.remove('off');
    this.momentLeft = 1.2;
  }

  on(e: SimEvent, lit: number): void {
    if (e.type === 'lantern') {
      if (this.ticks[e.index]) this.ticks[e.index].className = 'lit';
      this.say(`Lantern ${lit} of ${COURSE.lanterns}`);
    } else if (e.type === 'land') {
      if (e.spun) this.say('Clean 360');
      else if (e.airTime >= 0.95) this.say(`${e.airTime.toFixed(1)} s air`);
    }
  }

  update(st: SkierState, dt: number, riding: boolean): void {
    const v = Math.round(st.speed * 3.6);
    if (v !== this.lastSpeed) {
      this.lastSpeed = v;
      this.digits.set(v);
    }
    const a = Math.max(0, Math.round(st.y));
    if (a !== this.lastAlt) {
      this.lastAlt = a;
      const pct = `${(Math.min(1, Math.max(0, 1 - a / this.top)) * 100).toFixed(1)}%`;
      this.dot.style.top = pct;
      this.altText.style.top = pct;
      this.altText.textContent = `${a} m`;
    }
    if (riding && !st.finished) this.arrive(-st.z);
    if (this.placeLeft > 0) {
      this.placeLeft -= dt;
      if (this.placeLeft <= 0) this.place.classList.add('off');
    }
    if (this.momentLeft > 0) {
      this.momentLeft -= dt;
      if (this.momentLeft <= 0) this.moment.classList.add('off');
    }
  }

  showResult(run: RunResult, best: Bests): void {
    const set = (name: keyof RunResult, text: string): void => {
      const d = this.finish.querySelector<HTMLElement>(`[data-r="${name}"]`);
      if (!d) return;
      if (name === 'time') d.innerHTML = strokes(text);
      else d.textContent = text;
      d.classList.toggle('best', best[name]);
    };
    set('time', clockText(run.time));
    set('lanterns', `${run.lanterns} of ${COURSE.lanterns}`);
    set('longestAir', `${run.longestAir.toFixed(1)} s`);
    set('topSpeed', `${Math.round(run.topSpeed * 3.6)} km/h`);
  }
}
