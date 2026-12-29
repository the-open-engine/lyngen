import { el } from './dom';

export const PRESETS = ['lyngen-001', 'lyngen-002', 'lyngen-003'];
const KEYS: [string, string][] = [['A D', 'carve'], ['W', 'tuck'], ['S', 'brake'], ['Space', 'jump'], ['R', 'restart'], ['P', 'pause'], ['M', 'sound']];

export interface DrawerActions { resume(): void; restart(): void; seed(s: string): void; mute(): void }

/** Pause and seed panel. The mountain stays visible beside it. */
export class Drawer {
  private root = el('aside', 'drawer');
  private field = el('input'); private sound = el('button', 'row'); private resume = el('button', 'row primary', 'Resume');
  private presets: HTMLButtonElement[] = [];
  isOpen = false;

  constructor(parent: HTMLElement, act: DrawerActions) {
    const button = (b: HTMLButtonElement, fn: () => void) => { b.type = 'button'; b.addEventListener('click', fn); return b; };
    const peaks = el('div', 'peaks');
    for (const s of PRESETS) { const b = button(el('button', '', s), () => act.seed(s)); this.presets.push(b); peaks.append(b); }
    const form = el('form'), label = el('label', '', 'Any name makes a mountain');
    this.field.id = 'seed-field'; label.htmlFor = this.field.id;
    this.field.maxLength = 32; this.field.spellcheck = false; this.field.autocomplete = 'off'; this.field.placeholder = 'e.g. storfjord';
    const go = el('button', 'row', 'Ski this peak'); go.type = 'submit';
    form.append(label, this.field, go);
    form.addEventListener('submit', e => { e.preventDefault(); if (this.field.value.trim()) act.seed(this.field.value); else this.field.focus(); });
    const keys = el('p', 'keys');
    for (const [k, w] of KEYS) keys.append(el('span', '', '', el('kbd', '', k), document.createTextNode(` ${w}`)));
    this.root.setAttribute('aria-label', 'Paused'); this.root.inert = true;
    this.root.append(el('h2', '', 'Paused'), button(this.resume, act.resume), button(el('button', 'row', 'Restart'), act.restart),
      button(this.sound, act.mute), el('h3', '', 'Peak'), peaks, form, keys);
    parent.append(this.root);
    this.setMuted(false);
  }

  setMuted(m: boolean): void { this.sound.textContent = m ? 'Sound off' : 'Sound on'; this.sound.setAttribute('aria-pressed', String(!m)); }

  open(seed: string): void {
    this.isOpen = true; this.root.inert = false; this.root.classList.add('on');
    this.field.value = PRESETS.includes(seed) ? '' : seed;
    this.presets.forEach(b => b.setAttribute('aria-pressed', String(b.textContent === seed)));
  }

  close(): void {
    if (!this.isOpen) return;
    this.isOpen = false; this.root.classList.remove('on');
    if (this.root.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    this.root.inert = true;
  }
}
