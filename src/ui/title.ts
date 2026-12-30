import { el } from './dom';
import { wordmark } from './glyphs';

const KEYS: [string, string][] = [['A D', 'carve'], ['W', 'tuck'], ['S', 'brake'], ['Space', 'drop in']];

/** Floating title and one-line key hint. Both melt away on the first input. */
export class Title {
  private root = el('div', 'title');

  constructor(parent: HTMLElement) {
    const hint = el('p', 'title-hint');
    for (const [k, what] of KEYS) hint.append(el('span', '', '', el('kbd', '', k), document.createTextNode(` ${what}`)));
    this.root.append(wordmark('LYNGEN'), el('p', 'title-sub', 'Summit to fjord'), hint);
    parent.append(this.root);
  }

  show(): void { this.root.classList.remove('melt', 'gone'); }
  melt(): void { this.root.classList.add('melt'); }
  hide(): void { this.root.classList.add('gone'); }
}
