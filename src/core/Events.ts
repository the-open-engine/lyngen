/** Typed events emitted by the simulation; camera, view, audio and UI only read them. */
export type SimEventType =
  | 'start' | 'pop' | 'takeoff' | 'landing' | 'rebound' | 'edgeSet' | 'nearMiss' | 'thread'
  | 'line' | 'surge' | 'glance' | 'smash' | 'branch' | 'crash' | 'recovered' | 'split' | 'finish' | 'trickStart';

export interface SimEvent {
  type: SimEventType;
  x: number;
  y: number;
  z: number;
  /** Primary magnitude: impact speed, surge m/s, impulse, split seconds, or the fence panel that gave way. */
  value: number;
  /** -1 left .. +1 right, relative to travel. */
  side: number;
  label: string;
}
