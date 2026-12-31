export type GameMode = 'opening' | 'riding' | 'recovering' | 'finished' | 'showcase';
export type SectionId = 'toppen' | 'storskala' | 'leppene' | 'renna' | 'skogen' | 'fjaera';
export type SnowType = 'powder' | 'windpack' | 'ice';
export type FailureReason = 'tree_direct' | 'rock_direct' | 'landing_overload' | 'debug_test';
export type ContactKind = 'brush' | 'glance' | 'direct';

export interface SimInput {
  steer: number;
  tuck: boolean;
  brake: boolean;
  popHeld: boolean;
  popPressed: boolean;
}

export type SimEvent =
  | { type: 'takeoff'; popped: boolean; clean: boolean }
  | { type: 'land'; impact: number; airTime: number; quality: 'clean' | 'heavy' | 'veryHeavy'; spun: boolean }
  | { type: 'brush'; side: number }
  | { type: 'glance'; side: number; strength: number }
  | { type: 'tumble'; reason: FailureReason }
  | { type: 'recovered' }
  | { type: 'lantern'; index: number }
  | { type: 'finish' };

export interface ReactiveMetrics {
  windGain: number;
  windCutoffHz: number;
  glideGain: number;
  carveGain: number;
  carveCutoffHz: number;
  fjordGain: number;
  padGain: number;
}

export interface DebugState {
  mode: GameMode;
  seed: string;
  elapsedSec: number;
  scoreOrProgress: number;
  primaryMetric: number;
  position: { x: number; y: number; z: number };
  velocity: { x: number; y: number; z: number };
  groundedOrActive: boolean;
  failureCount: number;
  failureReason: FailureReason | null;
  inFailureOrRecovery: boolean;
  paused: boolean;
  finished: boolean;
  audio: { initialized: boolean; muted: boolean; running: boolean; reactiveMetrics: ReactiveMetrics };
  render: { calls: number; triangles: number; geometries: number; textures: number };
  tickMs: { last: number; avg: number; p95: number };
  section: SectionId;
  airTimeSec: number;
  longestAirSec: number;
  edge: number;
  flow: number;
  lanternsLit: number;
  snowType: SnowType;
  lastContact: ContactKind | null;
}

export interface WorldSignature {
  seed: string;
  heights: number[];
  spine: number[];
  lips: number[][];
  trees: number[][];
  rocks: number[][];
  lanterns: number[][];
  counts: { trees: number; rocks: number; lanterns: number; lips: number };
}

export interface CollisionTestResult {
  hitRegistered: boolean;
  failureReason: FailureReason | null;
  lockedSec: number;
  speedAfterKmh: number;
  secondFailureDuringImmunity: boolean;
}
