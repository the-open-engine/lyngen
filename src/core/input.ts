import type { SimInput } from './types.ts';

type Action = 'start' | 'pause' | 'mute' | 'restart' | 'newSeed';
type Verb = 'left' | 'right' | 'tuck' | 'brake' | 'pop';

const VERBS: Record<string, Verb> = {
  KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right',
  KeyW: 'tuck', ArrowUp: 'tuck', KeyS: 'brake', ArrowDown: 'brake', Space: 'pop',
};

/**
 * Keys are queued with their event time and replayed against simulation time, so a tap lasts exactly as
 * long as the finger did even when frames are slow.
 */
export class Input {
  onAction: (action: Action) => boolean = () => false;
  onUnlock: () => void = () => {};
  readonly sim: SimInput = { steer: 0, tuck: false, brake: false, popHeld: false, popPressed: false };
  private readonly queue: { t: number; code: string; down: boolean }[] = [];
  private readonly held = new Set<string>();
  private lastSteer: 'left' | 'right' | null = null;
  private readonly off = new AbortController();

  constructor(surface: HTMLElement) {
    const opt = { signal: this.off.signal };
    window.addEventListener('keydown', e => this.key(e, true), opt);
    window.addEventListener('keyup', e => this.key(e, false), opt);
    window.addEventListener('blur', () => this.clear(), opt);
    document.addEventListener('visibilitychange', () => this.clear(), opt);
    surface.addEventListener('pointerdown', () => {
      this.onUnlock();
      this.onAction('start');
    }, opt);
  }

  private key(e: KeyboardEvent, down: boolean): void {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const verb = VERBS[e.code];
    const onButton = e.target instanceof HTMLButtonElement;
    if (onButton && (e.code === 'Space' || e.code === 'Enter')) return;
    if (verb) e.preventDefault();
    if (down && e.repeat) return;
    if (down) {
      this.onUnlock();
      if (e.code === 'KeyP' || e.code === 'Escape') return void this.onAction('pause');
      if (e.code === 'KeyM') return void this.onAction('mute');
      if (e.code === 'KeyR') return void this.onAction('restart');
      if (e.code === 'KeyN') return void this.onAction('newSeed');
      if (e.code === 'Enter' || verb) {
        const started = this.onAction('start');
        // The press that starts a run must not also jump.
        if (started && verb === 'pop') return;
      }
    }
    if (verb) this.queue.push({ t: e.timeStamp, code: e.code, down });
  }

  clear(): void {
    this.queue.length = 0;
    this.held.clear();
    this.sim.popPressed = false;
    this.refresh();
  }

  /** Applies every key change up to `time` (ms, performance clock). */
  advance(time: number): SimInput {
    this.sim.popPressed = false;
    while (this.queue.length && this.queue[0].t <= time) {
      const ev = this.queue.shift()!;
      const verb = VERBS[ev.code];
      if (ev.down) {
        this.held.add(ev.code);
        if (verb === 'left' || verb === 'right') this.lastSteer = verb;
        if (verb === 'pop') this.sim.popPressed = true;
      } else this.held.delete(ev.code);
      this.refresh();
      // One press per step, so a tap shorter than a step is still seen as held once.
      if (ev.down) break;
    }
    return this.sim;
  }

  private refresh(): void {
    let left = false;
    let right = false;
    let tuck = false;
    let brake = false;
    let pop = false;
    for (const code of this.held) {
      const v = VERBS[code];
      if (v === 'left') left = true;
      else if (v === 'right') right = true;
      else if (v === 'tuck') tuck = true;
      else if (v === 'brake') brake = true;
      else pop = true;
    }
    // Rolling from one key to the other obeys the newest, so reversals have no dead zone.
    this.sim.steer = left && right ? (this.lastSteer === 'left' ? -1 : 1) : left ? -1 : right ? 1 : 0;
    this.sim.tuck = tuck;
    this.sim.brake = brake;
    this.sim.popHeld = pop;
  }

  dispose(): void {
    this.off.abort();
  }
}
