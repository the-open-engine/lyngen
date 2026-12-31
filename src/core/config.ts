/** All gameplay tunables. Values are canonical in DESIGN_BIBLE.md section 2; change only for feel. */
const DEG = Math.PI / 180;

export const PHYS = {
  step: 1 / 120,
  maxCatchUp: 0.25,
  gravity: 9.81,
  mu: 0.06,
  dragUpright: 0.0079,
  dragTuck: 0.0047,
  dragAir: 0.0045,
  softCapSpeed: 27,
  softCapGain: 0.1,
  aLat: 14,
  aLatBrake: 18,
  maxYawRate: 1.65,
  edgeOn: 0.09,
  edgeOff: 0.12,
  carveCost: 0.9,
  headingFadeStart: 50 * DEG,
  headingMax: 72 * DEG,
  selfCentre: 0.35,
  tuckSteer: 0.85,
  brake: 8.5,
  gripPowder: 7,
  gripPack: 9,
  gripIce: 3.5,
  leanFactor: 0.85,
  assistSpeed: 22 / 3.6,
  assistRate: 1.6,
  poleSpeed: 16 / 3.6,
  polePush: 2.5,
  bankSteer: 0.8,
} as const;

export const AIR = {
  pop: 3.4,
  cleanPop: 1.35,
  popBuffer: 0.15,
  lipBefore: 0.18,
  lipAfter: 0.12,
  pitchMemory: 0.1,
  minSeparation: 0.9,
  minSpeed: 6,
  brakeAbsorb: 4.5,
  ignoreLanding: 0.08,
  minPredicted: 0.24,
  maxAirtime: 2.6,
  /** Predicted ceiling at take-off. The margin covers sideways drift in flight. */
  maxPlanned: 2.3,
  drift: 2.5,
  grabDelay: 0.2,
  grabRelease: 0.25,
  spinMinAir: 1.0,
  spinFinish: 0.15,
  alignTime: 0.3,
} as const;

export const LAND = {
  clean: 9,
  heavy: 13,
  overload: 16,
  keepClean: 0.965,
  heavyLossMin: 0.08,
  heavyLossMax: 0.18,
  stiffTime: 0.4,
  stiffSteer: 0.6,
} as const;

export const HIT = {
  brushRadius: 0.9,
  trunkScale: 0.8,
  /** Largest contact correction in one step, metres. */
  maxPush: 0.2,
  skier: 0.25,
  directSpeed: 9,
  directAngle: 40 * DEG,
  brushLoss: 0.04,
  glanceLossMin: 0.25,
  glanceLossMax: 0.35,
  wobble: 0.4,
  tumbleLock: 0.9,
  tumbleRoll: 0.6,
  recoverSpeed: 22 / 3.6,
  immunity: 1.5,
} as const;

export const FLOW = {
  start: 0.35,
  carve: 0.1,
  carveEdge: 0.45,
  carveSpeed: 30 / 3.6,
  carveWindow: 3.5,
  landing: 0.12,
  nearMiss: 0.1,
  lantern: 0.1,
  spin: 0.15,
  decay: 0.03,
  glance: 0.15,
  tumble: 0.5,
} as const;

export const COURSE = {
  finish: 1880,
  shore: 1925,
  startS: 2,
  lanterns: 14,
  lanternRadius: 6,
} as const;

export const CAM = {
  distSlow: 6.0,
  distFast: 8.2,
  heightSlow: 2.3,
  heightFast: 2.9,
  fovSlow: 60,
  fovFast: 73,
  fovReduced: 64,
  posRate: 5,
  yawRate: 4,
  maxRoll: 5 * DEG,
  introTime: 1.4,
} as const;

export const FX = { particles: 1800, snowfall: 900 } as const;

export const COLOR = {
  jacket: 0xe2542b,
  yoke: 0xf1e3cc,
  trousers: 0x16344a,
  helmet: 0xe8b53a,
  ski: 0x1e8c93,
  rock: 0x28303f,
  spruce: 0x14282b,
  spruceSnow: 0xa9c3e4,
  birch: 0xb9bcc6,
  twig: 0x3a3440,
  rorbu: 0x9e2b25,
  trim: 0xe9e4da,
  amber: 0xffb45e,
} as const;

export const DEFAULT_SEED = 'lyngen-blue-hour';
