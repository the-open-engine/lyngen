import { FINISH_D, profile, START_D, SUMMIT_H } from '../world/layout.ts';
import { sat } from '../core/math.ts';

export interface Summary {
  title: string; sub: string; time: number; top: number; air: number; best: string; wisps: string; falls: number; score: number; record: boolean; bestScore: number;
}
export interface HudEvents { start(): void; resume(): void; restart(): void; pause(): void; mute(): boolean; motion(): boolean; quality(): string }

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', html = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  return e;
};
export const clock = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;

export class Hud {
  private root = el('div', 'ui');
  private load = el('div', 'load');
  private title = el('div', 'title');
  private hud = el('div', 'hud');
  private pausePanel = el('div', 'panel pause');
  private end = el('div', 'panel end');
  private speed: HTMLElement; private scoreEl: HTMLElement; private flow: HTMLElement; private mult: HTMLElement;
  private alt: HTMLElement; private timeEl: HTMLElement; private dot: SVGCircleElement; private done: SVGPathElement;
  private callA: HTMLElement; private callB: HTMLElement; private zone = el('div', 'zone'); private tip = el('div', 'tip');
  private zoneTimer = 0; private shown = 0; private pathLen = 0; private lastTip = '';
  private anims: Animation[] = [];

  constructor(app: HTMLElement, ev: HudEvents) {
    // Loading: the ridge line draws itself as the mountain is generated.
    this.load.innerHTML = `<svg viewBox="0 0 440 120"><path pathLength="1" d="M0 112 L38 92 L62 98 L104 48 L122 62 L150 22 L171 44 L186 36 L226 86 L252 70 L286 18 L304 40 L320 32 L356 80 L380 72 L440 112"/></svg><p>Raising the Lyngen Alps</p>`;

    const lede = 'One line from the ridge to the fjord. Twelve hundred metres of cold snow under the northern lights.';
    this.title.append(el('div', '', `<h1>LYNGEN</h1><p class="lede">${lede}</p>`));
    const foot = el('div', 'foot');
    const go = el('button', 'go', 'Drop in');
    go.onclick = () => { go.blur(); ev.start(); };
    foot.append(go, el('dl', 'keys', `<dt>← →</dt><dd>carve, spin in the air</dd><dt>↑</dt><dd>tuck, front flip</dd><dt>↓</dt><dd>slash and brake, back flip</dd><dt>Space</dt><dd>hold and release to jump, hold in the air to grab</dd><dt>C&ensp;L&ensp;M&ensp;R</dt><dd>camera, headlamp, mute, restart</dd>`));
    this.title.append(foot);

    // HUD.
    const sp = el('div', 'speed', '<b>0</b><span>km/h</span>');
    this.speed = sp.firstElementChild as HTMLElement;
    const sc = el('div', 'score', '<b>0</b><div class="flow"><i></i></div><span>flow <em>×1</em></span>');
    this.scoreEl = sc.querySelector('b')!;
    this.flow = sc.querySelector('i')!;
    this.mult = sc.querySelector('em')!;
    let p = '';
    for (let k = 0; k <= 60; k++) {
      const d = START_D + ((FINISH_D - START_D) * k) / 60;
      p += `${k ? 'L' : 'M'}${((k / 60) * 56 + 1).toFixed(1)} ${(4 + (1 - profile(d) / SUMMIT_H) * 192).toFixed(1)}`;
    }
    const de = el('div', 'descent', `<svg viewBox="0 0 58 200" preserveAspectRatio="none"><path class="ln" vector-effect="non-scaling-stroke" d="${p}"/><path class="done" vector-effect="non-scaling-stroke" d="${p}"/></svg><div><b></b><br><span></span></div>`);
    this.done = de.querySelector('.done')!;
    this.alt = de.querySelector('b')!;
    this.timeEl = de.querySelector('span')!;
    this.dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    this.dot.setAttribute('r', '3.6');
    de.querySelector('svg')!.append(this.dot);
    const call = el('div', 'call', '<div class="a"></div><div class="b"></div>');
    call.setAttribute('aria-live', 'polite');
    this.callA = call.firstElementChild as HTMLElement;
    this.callB = call.lastElementChild as HTMLElement;
    const corner = el('div', 'corner');
    const pb = el('button', 'btn', 'Pause');
    pb.onclick = () => { pb.blur(); ev.pause(); };
    corner.append(pb);
    this.hud.append(de, sp, sc, call, this.zone, this.tip, corner);

    // Pause.
    this.pausePanel.append(el('h2', '', 'Paused'));
    const add = (label: string, fn: (b: HTMLButtonElement) => void, cls = 'btn') => {
      const b = el('button', cls, label);
      b.onclick = () => fn(b);
      this.pausePanel.append(b);
    };
    add('Keep skiing', (b) => { b.blur(); ev.resume(); }, 'go');
    add('Start from the ridge', (b) => { b.blur(); ev.restart(); });
    add('Sound: on', () => this.sound(ev.mute()), 'btn sound');
    add('Camera motion: full', (b) => { b.textContent = ev.motion() ? 'Camera motion: reduced' : 'Camera motion: full'; });
    add('Resolution: auto', (b) => { b.textContent = `Resolution: ${ev.quality()}`; });

    this.root.append(this.title, this.hud, this.pausePanel, this.end);
    app.append(this.root, this.load);
    this.end.addEventListener('click', (e) => {
      if (e.target instanceof HTMLButtonElement) { e.target.blur(); ev.restart(); }
    });
  }

  progress(p: number, label?: string) {
    this.load.style.setProperty('--p', p.toFixed(3));
    if (label) this.load.querySelector('p')!.textContent = label;
  }
  sound(muted: boolean) { this.pausePanel.querySelector('.sound')!.textContent = muted ? 'Sound: off' : 'Sound: on'; }
  loaded() { this.load.classList.add('off'); }
  mode(m: 'title' | 'ride' | 'pause' | 'end' | 'outro') {
    this.title.classList.toggle('on', m === 'title');
    this.hud.classList.toggle('on', m === 'ride');
    this.pausePanel.classList.toggle('on', m === 'pause');
    this.end.classList.toggle('on', m === 'end');
    if (m === 'title') this.zone.classList.remove('on');
  }

  frame(speed: number, d: number, alt: number, time: number, score: number, flow: number, mult: number, dt: number) {
    this.speed.textContent = String(Math.round(speed * 3.6));
    this.shown += (score - this.shown) * (1 - Math.exp(-9 * dt));
    if (Math.abs(score - this.shown) < 1) this.shown = score;
    this.scoreEl.textContent = Math.round(this.shown).toLocaleString('en');
    this.flow.style.transform = `scaleX(${sat(flow).toFixed(3)})`;
    this.mult.textContent = `×${mult}`;
    this.alt.textContent = `${Math.max(0, Math.round(alt)).toLocaleString('en')} m`;
    this.timeEl.textContent = clock(time);
    const k = sat((d - START_D) / (FINISH_D - START_D));
    this.pathLen ||= this.done.getTotalLength();
    this.done.style.strokeDasharray = `${this.pathLen * 4}`;
    const at = Math.max(START_D, Math.min(FINISH_D, d));
    this.done.setAttribute('d', this.partial(k));
    this.dot.setAttribute('cx', (k * 56 + 1).toFixed(1));
    this.dot.setAttribute('cy', (4 + (1 - profile(at) / SUMMIT_H) * 192).toFixed(1));
    if (this.zoneTimer > 0 && (this.zoneTimer -= dt) <= 0) this.zone.classList.remove('on');
  }

  private partial(k: number): string {
    const n = Math.max(1, Math.ceil(k * 60));
    let p = '';
    for (let i = 0; i <= n; i++) {
      const t = Math.min(k, i / 60);
      p += `${i ? 'L' : 'M'}${(t * 56 + 1).toFixed(1)} ${(4 + (1 - profile(START_D + (FINISH_D - START_D) * t) / SUMMIT_H) * 192).toFixed(1)}`;
    }
    return p;
  }

  resetScore() { this.shown = 0; for (const a of this.anims) a.cancel(); this.anims = []; this.hint(''); }

  callout(a: string, b: string) {
    this.callA.textContent = a;
    this.callB.textContent = b;
    for (const x of this.anims) x.cancel();
    const k = [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none', offset: 0.1 }, { opacity: 1, transform: 'none', offset: 0.72 }, { opacity: 0, transform: 'translateY(-6px)' }];
    this.anims = [this.callA.animate(k, { duration: 1900, easing: 'ease-out' }), this.callB.animate(k, { duration: 1900, delay: 60, easing: 'ease-out' })];
  }

  zoneCard(name: string, sub: string) {
    this.zone.innerHTML = `<b>${name}</b><span>${sub}</span>`;
    this.zone.classList.add('on');
    this.zoneTimer = 2.8;
  }

  hint(html: string) {
    if (html === this.lastTip) return;
    this.lastTip = html;
    if (html) this.tip.innerHTML = html;
    this.tip.classList.toggle('on', !!html);
  }

  summary(s: Summary) {
    const row = (a: string, b: string, c = '') => `<tr class="${c}"><td>${a}</td><td>${b}</td></tr>`;
    this.end.innerHTML = `<h2>${s.title}</h2><p class="sub">${s.sub}</p><table>${
      row('Time', clock(s.time)) + row('Top speed', `${Math.round(s.top * 3.6)} km/h`) + row('Time in the air', `${s.air.toFixed(1)} s`, 'opt') + row('Best moment', s.best) + row('Wisps gathered', s.wisps, 'opt') + row('Falls', String(s.falls), 'opt')
      + row('Score', s.score.toLocaleString('en'), 'total')}${s.record ? `<tr><td colspan="2" class="best" style="text-align:left">Your best run yet</td></tr>` : row('Your best', s.bestScore.toLocaleString('en'))
    }</table><div class="row"><button class="go">Ride again</button></div>`;
  }
}

export function fatal(app: HTMLElement, msg: string) {
  app.append(el('div', 'err', msg));
}
