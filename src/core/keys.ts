import type { Action } from '../player/PlayerSim.ts';
import type { ZoneId } from '../world/CourseSpec.ts';

/** KeyboardEvent.code -> simulation action. Shared by live input and headless scripts. */
export const KEY_ACTIONS: Readonly<Record<string, Action>> = {
  KeyA: 'left', ArrowLeft: 'left',
  KeyD: 'right', ArrowRight: 'right',
  KeyW: 'tuck', ArrowUp: 'tuck',
  KeyS: 'brake', ArrowDown: 'brake',
  Space: 'pop',
};

/** Number keys drop straight into a zone for practice. */
export const ZONE_KEYS: Readonly<Record<string, ZoneId>> = {
  Digit1: 'ridge', Digit2: 'bowl', Digit3: 'shelves', Digit4: 'birch', Digit5: 'couloir', Digit6: 'shore',
};
export const PRACTICE_SPEED = 18;
