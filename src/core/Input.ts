import type { Action } from '../player/PlayerSim.ts';
import type { Disposer } from './Disposer.ts';
import type { ZoneId } from '../world/CourseSpec.ts';
import { KEY_ACTIONS, ZONE_KEYS } from './keys.ts';

export type Command = 'start' | 'restart' | 'pause' | 'mute' | 'mountain';

const COMMANDS: Readonly<Record<string, Command>> = {
  Enter: 'start', NumpadEnter: 'start', KeyR: 'restart', KeyP: 'pause', Escape: 'pause', KeyM: 'mute', KeyN: 'mountain',
};

export interface Edge { action: Action; down: boolean; time: number }

/** Timestamped key-edge queue. A zero-length tap is two edges, so it is never lost. */
export class Input {
  readonly edges: Edge[] = [];
  readonly held = new Set<Action>();
  private readonly codes = new Set<string>();

  constructor(target: HTMLElement, disposer: Disposer, onCommand: (c: Command) => void, onZone: (z: ZoneId) => void, onGesture: () => void) {
    disposer.listen(window, 'keydown', e => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      onGesture();
      const action = KEY_ACTIONS[e.code];
      const command = COMMANDS[e.code];
      if (action || command) e.preventDefault();
      if (e.repeat) return;
      if (command) onCommand(command);
      else if (ZONE_KEYS[e.code]) onZone(ZONE_KEYS[e.code]);
      if (action && !this.codes.has(e.code)) {
        this.codes.add(e.code);
        this.push(action, true, e.timeStamp);
      }
    });
    disposer.listen(window, 'keyup', e => {
      const action = KEY_ACTIONS[e.code];
      if (!action || !this.codes.delete(e.code)) return;
      const stillHeld = [...this.codes].some(c => KEY_ACTIONS[c] === action);
      if (!stillHeld) this.push(action, false, e.timeStamp);
    });
    disposer.listen(window, 'blur', () => this.releaseAll());
    const click = (): void => {
      onGesture();
      onCommand('start');
    };
    target.addEventListener('pointerdown', click);
    disposer.defer(() => target.removeEventListener('pointerdown', click));
  }

  private push(action: Action, down: boolean, time: number): void {
    if (down) this.held.add(action);
    else this.held.delete(action);
    this.edges.push({ action, down, time });
  }

  releaseAll(): void {
    this.codes.clear();
    const now = performance.now();
    for (const action of [...this.held]) this.push(action, false, now);
  }
}
