/** Tiny element helper: tag, class, text, children. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '', ...kids: Node[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  e.append(...kids);
  return e;
}

export const fmtTime = (t: number): string => {
  const tenths = Math.floor(t * 10 + 1e-6), m = Math.floor(tenths / 600), s = tenths - m * 600;
  return `${m}:${String(Math.floor(s / 10)).padStart(2, '0')}.${s % 10}`;
};

/** Writes text only when it changed, so the HUD costs nothing on quiet frames. */
export class Live {
  private last = '';
  constructor(private node: HTMLElement) {}
  set(s: string): void { if (s !== this.last) { this.last = s; this.node.textContent = s; } }
}
