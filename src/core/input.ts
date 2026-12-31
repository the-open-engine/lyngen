import type { Controls } from '../game/physics.ts';
import { clamp } from './math.ts';

export type Action = 'start' | 'pause' | 'restart' | 'view' | 'mute' | 'lamp';

/** Keyboard, gamepad and touch folded into one set of ski controls. */
export class Input {
  readonly state: Controls = { steer: 0, tuck: 0, brake: 0, jump: false };
  onAction: (a: Action) => void = () => {};
  touch = false;
  private keys = new Set<string>();
  private padPrev: boolean[] = [];
  private tSteer = { id: -1, x: 0, v: 0 };
  private tAct = { id: -1, y: 0, dy: 0 };

  constructor(target: HTMLElement) {
    addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
        // Let focused menu buttons keep their native Space behaviour.
        if (!(e.code === 'Space' && document.activeElement instanceof HTMLButtonElement)) e.preventDefault();
      }
      if (e.repeat) return;
      this.keys.add(e.code);
      if (e.code === 'Enter' || e.code === 'Space') {
        if (!(document.activeElement instanceof HTMLButtonElement)) this.onAction('start');
      } else if (e.code === 'Escape' || e.code === 'KeyP') this.onAction('pause');
      else if (e.code === 'KeyR') this.onAction('restart');
      else if (e.code === 'KeyC') this.onAction('view');
      else if (e.code === 'KeyM') this.onAction('mute');
      else if (e.code === 'KeyL') this.onAction('lamp');
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => { this.keys.clear(); this.tSteer.id = this.tAct.id = -1; this.tSteer.v = 0; });

    target.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse') return;
      this.touch = true;
      if (e.clientX < innerWidth * 0.55 && this.tSteer.id < 0) { this.tSteer.id = e.pointerId; this.tSteer.x = e.clientX; this.tSteer.v = 0; }
      else if (this.tAct.id < 0) { this.tAct.id = e.pointerId; this.tAct.y = e.clientY; this.tAct.dy = 0; }
    });
    addEventListener('pointermove', (e) => {
      if (e.pointerId === this.tSteer.id) {
        const r = Math.min(90, innerWidth * 0.14);
        const dx = e.clientX - this.tSteer.x;
        // The origin drags along, so reversing a turn responds immediately.
        if (Math.abs(dx) > r) this.tSteer.x = e.clientX - Math.sign(dx) * r;
        this.tSteer.v = clamp(dx / r, -1, 1);
      } else if (e.pointerId === this.tAct.id) this.tAct.dy = e.clientY - this.tAct.y;
    });
    const up = (e: PointerEvent) => {
      if (e.pointerId === this.tSteer.id) { this.tSteer.id = -1; this.tSteer.v = 0; }
      if (e.pointerId === this.tAct.id) { this.tAct.id = -1; this.tAct.dy = 0; }
    };
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);
  }

  poll(): Controls {
    const k = this.keys;
    const has = (...c: string[]) => c.some((x) => k.has(x));
    let steer = (has('ArrowRight', 'KeyD') ? 1 : 0) - (has('ArrowLeft', 'KeyA') ? 1 : 0);
    let tuck = has('ArrowUp', 'KeyW', 'ShiftLeft', 'ShiftRight') ? 1 : 0;
    let brake = has('ArrowDown', 'KeyS') ? 1 : 0;
    let jump = has('Space');

    if (this.tSteer.id >= 0) steer = Math.sign(this.tSteer.v) * Math.pow(Math.abs(this.tSteer.v), 1.3);
    if (this.tAct.id >= 0) {
      if (this.tAct.dy < -42) tuck = 1;
      else if (this.tAct.dy > 42) brake = 1;
      else jump = true;
    }

    const pad = navigator.getGamepads?.().find((p) => p && p.connected);
    if (pad) {
      const ax = pad.axes[0] ?? 0;
      const v = Math.abs(ax) < 0.12 ? 0 : (Math.abs(ax) - 0.12) / 0.88;
      if (v) steer = Math.sign(ax) * Math.pow(v, 1.35);
      const b = pad.buttons.map((x) => x.pressed);
      if (b[14]) steer = -1;
      if (b[15]) steer = 1;
      const ay = pad.axes[1] ?? 0;
      tuck = Math.max(tuck, pad.buttons[7]?.value ?? 0, b[12] ? 1 : 0, ay < -0.6 ? 1 : 0);
      brake = Math.max(brake, pad.buttons[6]?.value ?? 0, b[13] ? 1 : 0, ay > 0.6 ? 1 : 0);
      jump ||= !!b[0];
      const press = (i: number, a: Action) => { if (b[i] && !this.padPrev[i]) this.onAction(a); };
      press(0, 'start'); press(9, 'pause'); press(8, 'restart'); press(3, 'view'); press(2, 'lamp');
      this.padPrev = b;
    }
    const s = this.state;
    s.steer = clamp(steer, -1, 1); s.tuck = tuck; s.brake = brake; s.jump = jump;
    return s;
  }
}
