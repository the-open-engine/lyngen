/**
 * Monoline lettering drawn as strokes, so the title and every figure look the same on every machine.
 * Digits share one 60 x 100 cell, which makes them tabular by construction.
 */
const NS = 'http://www.w3.org/2000/svg';

const DIGITS: Record<string, [path: string, width: number]> = {
  0: ['M2 30A28 28 0 0 1 58 30V70A28 28 0 0 1 2 70Z', 60],
  1: ['M12 17L34 2V98', 60],
  2: ['M3 29A27 27 0 0 1 57 29C57 45 47 53 36 64L3 98H58', 60],
  3: ['M5 20A26 23.500 0 1 1 30 48H25M30 48A28 25 0 1 1 2 76', 60],
  4: ['M45 98V2L2 70H59', 60],
  5: ['M54 2H12L8 45C14 39 21 36 30 36A28 31 0 1 1 3 78', 60],
  6: ['M45 2C24 25 2 46 2 70A28 28 0 1 0 58 70A28 28 0 0 0 4 60', 60],
  7: ['M2 2H57L21 98', 60],
  8: ['M30 2A23 23 0 1 1 29.900 2ZM30 48A25 25 0 1 1 29.900 48Z', 60],
  9: ['M15 98C36 75 58 54 58 30A28 28 0 1 0 2 30A28 28 0 0 0 56 40', 60],
  ':': ['M12 31V36M12 71V76', 24],
  '.': ['M10 93V98', 20],
  '+': ['M30 28V76M6 52H54', 60],
  '−': ['M6 52H54', 60],
};

const LETTERS: Record<string, [path: string, width: number]> = {
  L: ['M2 0V98H54', 54], Y: ['M0 0L37 52L74 0M37 52V100', 74], N: ['M2 100V2L70 98V0', 72],
  G: ['M88 18A49 49 0 1 0 98 52H60', 98], E: ['M56 2H2V98H56M2 49H48', 56],
};

function svg(path: string, width: number, cls = ''): SVGSVGElement {
  const s = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
  s.setAttribute('viewBox', `0 0 ${width} 100`); s.setAttribute('aria-hidden', 'true');
  if (cls) s.setAttribute('class', cls);
  s.style.aspectRatio = `${width} / 100`;
  p.setAttribute('d', path);
  s.append(p);
  return s;
}

/** The word mark. */
export function wordmark(text: string): HTMLElement {
  const h = document.createElement('h1');
  h.setAttribute('aria-label', text);
  for (const c of text) h.append(svg(...LETTERS[c]));
  return h;
}

/** A line of figures. Only the characters that changed touch the DOM. */
export class Figures {
  readonly node = document.createElement('b');
  private last = '';
  private cells: SVGSVGElement[] = [];

  constructor(cls = '') { this.node.className = `fig ${cls}`.trim(); this.node.setAttribute('role', 'text'); }

  set(s: string): void {
    if (s === this.last) return;
    while (this.cells.length > s.length) this.cells.pop()?.remove();
    for (let i = 0; i < s.length; i++) {
      const [path, width] = DIGITS[s[i]] ?? DIGITS['−'], cell = this.cells[i];
      if (!cell) { const n = svg(path, width); this.cells.push(n); this.node.append(n); continue; }
      if (s[i] === this.last[i]) continue;
      cell.setAttribute('viewBox', `0 0 ${width} 100`); cell.style.aspectRatio = `${width} / 100`;
      cell.firstElementChild?.setAttribute('d', path);
    }
    this.last = s;
    this.node.setAttribute('aria-label', s);
  }
}

/** Polyline through points already in viewBox units. */
export function line(points: [number, number][], w: number, h: number, cls: string): SVGSVGElement {
  const s = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
  s.setAttribute('viewBox', `0 0 ${w} ${h}`); s.setAttribute('class', cls); s.setAttribute('aria-hidden', 'true'); s.setAttribute('preserveAspectRatio', 'none');
  p.setAttribute('d', pathOf(points));
  s.append(p);
  return s;
}

export const pathOf = (points: [number, number][]): string => points.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('');
