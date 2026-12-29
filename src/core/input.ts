import type { Controls } from '../physics/types';

export type Command = 'restart' | 'pause' | 'mute';

const MOVE = new Set(['KeyA', 'KeyD', 'KeyW', 'KeyS', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']);
const COMMANDS: Record<string, Command> = { KeyR: 'restart', KeyP: 'pause', Escape: 'pause', KeyM: 'mute' };
const inField = (t: EventTarget | null) => t instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName);
const onButton = (t: EventTarget | null) => t instanceof HTMLElement && t.closest('button') !== null;

/**
 * Keyboard state. Commands act at once. Steering and jump presses are latched on keydown and consumed by
 * the frame loop, so a key that goes down and up inside one slow frame still counts.
 */
export class Input {
  private held = new Set<string>();
  private tapped = new Set<string>();
  private jump = false;
  private off: (() => void)[] = [];
  onGesture: () => void = () => {};
  onCommand: (c: Command) => void = () => {};
  /** Any key that can drop in. Returns true when it started the run, which uses up the press. */
  onPlayKey: () => boolean = () => false;
  onFocusChange: (blurred: boolean) => void = () => {};
  onHidden: (hidden: boolean) => void = () => {};

  constructor() {
    const on = (target: EventTarget, type: string, fn: (e: never) => void) => {
      target.addEventListener(type, fn as EventListener);
      this.off.push(() => target.removeEventListener(type, fn as EventListener));
    };
    on(window, 'keydown', (e: KeyboardEvent) => this.down(e));
    on(window, 'keyup', (e: KeyboardEvent) => this.held.delete(e.code));
    on(window, 'pointerdown', () => this.onGesture());
    on(window, 'blur', () => { this.clear(); this.onFocusChange(true); });
    on(window, 'focus', () => this.onFocusChange(false));
    on(document, 'visibilitychange', () => { if (document.hidden) this.clear(); this.onHidden(document.hidden); });
  }

  private shouldIgnore(e: KeyboardEvent): boolean {
    if (e.ctrlKey || e.metaKey || e.altKey) return true;
    if (inField(e.target)) { if (e.code === 'Escape') this.onCommand('pause'); return true; }
    return onButton(e.target) && (e.code === 'Enter' || e.code === 'Space');
  }

  private down(e: KeyboardEvent): void {
    this.onGesture();
    if (this.shouldIgnore(e)) return;
    if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
    if (e.repeat) return;
    this.dispatchCode(e.code);
  }

  private dispatchCode(code: string): void {
    if (MOVE.has(code)) { this.onPlayKey(); this.held.add(code); this.tapped.add(code); return; }
    if (code === 'Space') { if (!this.onPlayKey()) this.jump = true; return; }
    if (code === 'Enter') { this.onPlayKey(); return; }
    if (COMMANDS[code]) this.onCommand(COMMANDS[code]);
  }

  sample(out: Controls): void {
    const on = (a: string, b: string) => this.held.has(a) || this.held.has(b) || this.tapped.has(a) || this.tapped.has(b);
    out.steer = (on('KeyD', 'ArrowRight') ? 1 : 0) - (on('KeyA', 'ArrowLeft') ? 1 : 0);
    out.tuck = on('KeyW', 'ArrowUp') ? 1 : 0;
    out.brake = on('KeyS', 'ArrowDown') ? 1 : 0;
    out.jump = this.jump;
    this.jump = false;
    this.tapped.clear();
  }

  clear(): void { this.held.clear(); this.tapped.clear(); this.jump = false; }
  /** Drops latched presses but keeps keys that are physically down. */
  dropLatches(): void { this.tapped.clear(); this.jump = false; }
  dispose(): void { for (const f of this.off.splice(0)) f(); }
}
