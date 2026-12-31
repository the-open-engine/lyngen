/**
 * The game's own lettering: the wordmark's single strokes, extended to a small alphabet.
 * Each glyph is [advance width, path] on a 16-unit cap height, corners cut like the facets of a ski edge.
 */
const GLYPHS: Record<string, readonly [number, string]> = {
  '0': [10, 'M3 0H7L10 3V13L7 16H3L0 13V3Z'],
  '1': [10, 'M2.5 3.2L6 0V16'],
  '2': [10, 'M0 3L3 0H7L10 3V6L0 16H10'],
  '3': [10, 'M0 0H10L5 6H7L10 9V13L7 16H3L0 13'],
  '4': [10, 'M7.4 16V0L0 11.4H10'],
  '5': [10, 'M9.4 0H1V6.4H7L10 9.4V13L7 16H3L0 13'],
  '6': [10, 'M8 0L0 9V13L3 16H7L10 13V10L7 7H1.8'],
  '7': [10, 'M0 0H10L3.6 16'],
  '8': [10, 'M3 0H7L9.4 2.4V5L7 7.4H3L.6 5V2.4ZM3 7.4H7L10 10.4V13L7 16H3L0 13V10.4Z'],
  '9': [10, 'M2 16L10 7V3L7 0H3L0 3V6L3 9H8.2'],
  '.': [1, 'M.5 15.6V16'],
  ':': [1, 'M.5 5V5.4M.5 12V12.4'],
  ' ': [5, ''],
  A: [11, 'M0 16L5.5 0L11 16M2 10.4H9'],
  B: [9.4, 'M0 0V16H6.4L9.4 13V10L6.8 7.4H0M0 0H6L8.6 2.6V5L6.6 7.4'],
  C: [10, 'M10 3L7 0H3L0 3V13L3 16H7L10 13'],
  D: [10, 'M0 0V16H6L10 12V4L6 0Z'],
  E: [8.4, 'M8.4 0H0V16H8.4M0 7.6H7'],
  F: [8.4, 'M8.4 0H0V16M0 7.6H7'],
  G: [10.4, 'M10 3L7 0H3L0 3V13L3 16H7.4L10.4 13V8.6H6'],
  H: [10, 'M0 0V16M10 0V16M0 7.8H10'],
  I: [0.6, 'M.3 0V16'],
  J: [7.6, 'M7.6 0V13L4.8 16H2.6L0 13.4'],
  K: [10, 'M0 0V16M9.6 0L0 9.4M3.6 6.2L10 16'],
  L: [8, 'M0 0V16H8'],
  M: [12.4, 'M0 16V0L6.2 9L12.4 0V16'],
  N: [10, 'M0 16V0L10 16V0'],
  O: [10.6, 'M3 0H7.6L10.6 3V13L7.6 16H3L0 13V3Z'],
  P: [9.4, 'M0 16V0H6.6L9.4 2.8V6.2L6.6 9H0'],
  R: [9.8, 'M0 16V0H6.6L9.4 2.8V6L6.6 8.8H0M5.4 8.8L9.8 16'],
  S: [9.4, 'M9.4 2.6L6.8 0H2.6L0 2.6V5L2.6 7.4H6.8L9.4 10V13.4L6.8 16H2.6L0 13.4'],
  T: [10, 'M0 0H10M5 0V16'],
  U: [10, 'M0 0V13L3 16H7L10 13V0'],
  V: [11, 'M0 0L5.5 16L11 0'],
  W: [15, 'M0 0L4 16L7.5 4L11 16L15 0'],
  Y: [11, 'M0 0L4.8 8.6L6.4 5.4L7.4 6.6L11 0M4.8 8.6V16'],
  Å: [11, 'M0 16L5.5 2.6L11 16M2 11.4H9M5.5 -4.6L7.1 -3L5.5 -1.4L3.9 -3Z'],
  Æ: [14.4, 'M14.4 0H7L0 16M7.4 0V16H14.4M7.4 7.8H13M2.8 10.6H7.4'],
  Ø: [10.6, 'M3 0H7.6L10.6 3V13L7.6 16H3L0 13V3ZM-.4 16.8L11 -.8'],
};

const GAP = 4.2;
const box = (width: number): string => `-1.5 -6 ${(width + 3).toFixed(1)} 24`;

/** Text as inline SVG. `animate` gives every letter a delay, so it can be drawn on stroke by stroke; `night` sets a
 * dark copy of the letters behind them, for text that has to read over snow. */
export function strokes(text: string, cls = '', night = false): string {
  let x = 0;
  let paths = '';
  [...text.toUpperCase()].forEach((ch, i) => {
    const g = GLYPHS[ch];
    if (!g) return;
    if (g[1]) paths += `<path pathLength="1" style="--i:${i}" transform="translate(${x.toFixed(1)} 0)" d="${g[1]}"/>`;
    x += g[0] + GAP;
  });
  const w = Math.max(1, x - GAP);
  const behind = night ? `<g class="night">${paths}</g>` : '';
  return `<svg class="strokes ${cls}" viewBox="${box(w)}" style="--w:${((w + 3) / 24).toFixed(3)}" role="img" aria-label="${text}">${behind}${paths}</svg>`;
}

/** Fixed-width digits for the speed: three slots whose paths change only when their digit does. */
export class Digits {
  readonly svg: SVGSVGElement;
  private readonly slots: SVGPathElement[] = [];
  private readonly shown = ['', '', ''];
  private count = 0;

  constructor(host: HTMLElement) {
    const row = [0, 1, 2].map(k => `<path transform="translate(${k * 14.2} 0)"/>`).join('');
    host.innerHTML = `<svg class="strokes" viewBox="${box(38.4)}" style="--w:${(41.4 / 24).toFixed(3)}" role="img"><g class="night">${row}</g>${row}</svg>`;
    this.svg = host.firstElementChild as SVGSVGElement;
    this.slots = [...this.svg.querySelectorAll('path')];
  }

  set(value: number): void {
    const text = String(value).slice(-3).padEnd(3, ' ');
    for (let k = 0; k < 3; k++) {
      if (this.shown[k] === text[k]) continue;
      this.shown[k] = text[k];
      this.slots[k].setAttribute('d', GLYPHS[text[k]][1]);
      this.slots[k + 3].setAttribute('d', GLYPHS[text[k]][1]);
    }
    const n = text.trim().length;
    if (n !== this.count) {
      this.count = n;
      const w = n * 14.2 - 4.2;
      this.svg.setAttribute('viewBox', box(w));
      this.svg.style.setProperty('--w', ((w + 3) / 24).toFixed(3));
    }
    this.svg.setAttribute('aria-label', text.trim());
  }
}
