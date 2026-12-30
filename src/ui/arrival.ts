import { el, fmtTime } from './dom';
import { Figures } from './glyphs';

/** Quiet result card at the shoreline. */
export class ArrivalCard {
  private root = el('div', 'arrival');
  private time = new Figures('huge'); private best = el('p');

  constructor(parent: HTMLElement, onRestart: () => void, onSeed: () => void) {
    const again = el('button', '', '', el('kbd', '', 'R'), document.createTextNode(' ski again')), peak = el('button', '', '', el('kbd', '', 'P'), document.createTextNode(' new peak'));
    again.type = peak.type = 'button';
    again.addEventListener('click', () => { again.blur(); onRestart(); }); peak.addEventListener('click', () => { peak.blur(); onSeed(); });
    this.root.append(el('p', 'arrival-place', 'At the fjord'), this.time.node, this.best, el('div', '', '', again, peak));
    this.root.inert = true;
    parent.append(this.root);
  }

  show(time: number, best: number, isBest: boolean): void {
    this.time.set(fmtTime(time));
    this.best.textContent = isBest ? 'Your best on this peak' : `Best ${fmtTime(best)}`;
    this.reveal();
  }

  reveal(): void { this.root.inert = false; this.root.classList.add('on'); }

  hide(): void { this.root.classList.remove('on'); this.root.inert = true; }
}
