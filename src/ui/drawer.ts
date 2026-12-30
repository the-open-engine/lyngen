import { el } from './dom';
import { line, pathOf } from './glyphs';
import { ridgeLine } from './ridge';

export const PRESETS = ['lyngen-001', 'lyngen-002', 'lyngen-003'];
const KEYS: [string, string][] = [['A D', 'carve'], ['W', 'tuck'], ['S', 'brake'], ['Space', 'jump'], ['R', 'restart'], ['P', 'pause'], ['M', 'sound']];
const RW = 260, RH = 34;

export interface DrawerActions { resume(): void; restart(): void; seed(s: string): void; mute(): void }

/** Pause and seed panel. It has no box: the night simply deepens on that side and the mountain stays visible. */
export class Drawer {
  private root = el('aside', 'drawer');
  private field = el('input'); private sound = el('button', 'row'); private resume = el('button', 'row primary', 'Resume');
  private peaks: { seed: string; node: HTMLButtonElement; ridge: SVGSVGElement }[] = [];
  private preview = line([], RW, RH, 'ridge'); private previewTimer = 0;
  isOpen = false;

  constructor(parent: HTMLElement, act: DrawerActions) {
    const button = (b: HTMLButtonElement, fn: () => void) => { b.type = 'button'; b.addEventListener('click', fn); return b; };
    const peaks = el('div', 'peaks');
    for (const seed of PRESETS) {
      const ridge = line([], RW, RH, 'ridge'), node = button(el('button', 'peak', '', el('span', '', seed), ridge), () => act.seed(seed));
      this.peaks.push({ seed, node, ridge }); peaks.append(node);
    }
    const form = el('form'), label = el('label', '', 'Any name makes a mountain');
    this.field.id = 'seed-field'; label.htmlFor = this.field.id;
    this.field.maxLength = 32; this.field.spellcheck = false; this.field.autocomplete = 'off'; this.field.placeholder = 'storfjord';
    this.field.addEventListener('input', () => { window.clearTimeout(this.previewTimer); this.previewTimer = window.setTimeout(() => this.drawPreview(), 90); });
    const go = el('button', 'row go', 'Ski this peak'); go.type = 'submit';
    form.append(label, this.preview, this.field, go);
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

  private drawPreview(): void {
    const name = this.field.value.trim() || this.field.placeholder;
    this.preview.firstElementChild?.setAttribute('d', pathOf(ridgeLine(name, RW, RH)));
  }

  open(seed: string): void {
    this.isOpen = true; this.root.inert = false; this.root.classList.add('on');
    this.field.value = PRESETS.includes(seed) ? '' : seed;
    for (const p of this.peaks) { p.node.setAttribute('aria-pressed', String(p.seed === seed)); p.ridge.firstElementChild?.setAttribute('d', pathOf(ridgeLine(p.seed, RW, RH))); }
    this.drawPreview();
  }

  close(): void {
    if (!this.isOpen) return;
    this.isOpen = false; this.root.classList.remove('on'); window.clearTimeout(this.previewTimer);
    // Focus goes back to the mountain, wherever the drawer was opened from: Space must drop in or jump, not press a button.
    const at = document.activeElement;
    if (at instanceof HTMLElement && at !== document.body) at.blur();
    this.root.inert = true;
  }
}
