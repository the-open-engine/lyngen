import { el, fmtTime } from './dom';

/** Quiet result card at the shoreline. */
export class ArrivalCard {
  private root = el('div', 'arrival');
  private time = el('b'); private best = el('p');

  constructor(parent: HTMLElement, onRestart: () => void, onSeed: () => void) {
    const again = el('button', '', '', el('kbd', '', 'R'), document.createTextNode(' ski again')), peak = el('button', '', '', el('kbd', '', 'P'), document.createTextNode(' new peak'));
    again.type = peak.type = 'button';
    again.addEventListener('click', onRestart); peak.addEventListener('click', onSeed);
    this.root.append(this.time, this.best, el('div', '', '', again, peak));
    this.root.inert = true;
    parent.append(this.root);
  }

  show(time: number, best: number, isBest: boolean): void {
    this.time.textContent = fmtTime(time);
    this.best.textContent = isBest ? 'Your best on this peak' : `Best ${fmtTime(best)}`;
    this.reveal();
  }

  reveal(): void { this.root.inert = false; this.root.classList.add('on'); }

  hide(): void { this.root.classList.remove('on'); this.root.inert = true; }
}
