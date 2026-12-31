/** Every feel constant from DESIGN_BIBLE §2. Stage 3 must not change this file. */
export const T = {
  gravity: 13,
  friction: [0.045, 0.058, 0.025, 0.09] as readonly number[],
  gripScale: [1, 0.85, 0.6, 0.35] as readonly number[],
  dragUpright: 0.0076,
  dragTuck: 0.0042,
  dragFlow: 0.16,
  surgeFadeStart: 40,
  surgeCap: 43,

  edgeEngage: 0.1,
  edgeReverse: 0.07,
  turnMax: 1.7,
  turnLateral: 19,
  tuckTurn: 0.9,
  gripTau: 0.045,
  gripMax: 24,
  /** Share of steady-carve slip loss returned: a clean carve keeps its speed. */
  carveReturn: 0.8,
  fallLineDrift: 0.35,
  /** Angle off the local fall line where further outward turning fades out, radians. */
  traverseStart: 0.95,
  traverseEnd: 1.4,
  /** Past this angle gravity swings an over-held carve back down the local slope, rad/s per radian. */
  traverseHold: 1.15,
  traversePull: 4,
  traversePullMax: 1.3,
  /** Extra v² drag while an edge is held hard across the hill: it glides, but it is never the fast line. */
  traverseScrub: 0.004,

  brakeMin: 9,
  brakeMax: 14,
  brakeRamp: 0.25,
  brakeTurn: 1.7,

  pushSpeed: 8,
  pushTime: 0.8,
  /** Skating back up to speed after a stop: brisk with tuck held, gentle without. */
  skateSpeed: 8,
  skateHard: 8.5,
  skateEasy: 5,

  popTap: 3.9,
  popFull: 5.7,
  preloadTime: 0.45,
  perfectEarly: 0.12,
  perfectScale: 1.15,
  coyote: 0.1,
  popBuffer: 0.15,
  maxAir: 2.4,

  spinRate: (330 * Math.PI) / 180,
  spinHold: 0.18,
  /** A carve still held at take-off needs longer to become a spin, so lips never spin you by accident. */
  spinCarried: 0.42,
  spinAccel: 26,
  trimYaw: 0.28,
  alignAfter: 0.35,
  flipMinAir: 0.74,
  flipShare: 0.88,
  flipBuffer: 0.15,
  flipMaxRate: 11,
  flipCrash: (70 * Math.PI) / 180,
  switchRevert: 0.35,

  groundGap: 0.12,
  groundSeparate: 0.6,

  stompAngle: (20 * Math.PI) / 180,
  cleanAngle: (45 * Math.PI) / 180,
  sketchyAngle: (75 * Math.PI) / 180,
  stompAir: 0.7,
  cleanAir: 0.5,
  /** A pop has to find this much more air than flat snow gives before the landing pays. */
  earnedExtra: 0.35,
  /** A pop this close to a lip counts as launching off it. */
  lipWindow: 0.3,
  /** Flat hops bleed the speed that skis on snow would have lost, and a little more: m/s per second of air. */
  flatHopLoss: 1.6,
  /** Each repeat of a trick halves its worth; one repeat is forgotten every `repeatForget` seconds. */
  repeatFade: 0.5,
  repeatForget: 11,
  flatTrick: 0.35,
  impactCrash: 22,

  carveEdge: 0.7,
  carveTime: 0.55,
  carveSweep: (25 * Math.PI) / 180,
  carveLink: 0.35,
  /** Rebound surge, growing while the chain of linked carves is unbroken. */
  reboundBase: 1.2,
  reboundStep: 0.15,
  reboundChain: 4,
  chainTime: 3.2,

  surgeTime: 0.35,
  flowHold: 2.5,
  flowDecay: 0.035,

  skierRadius: 0.35,
  nearGap: 1.1,
  nearSpeed: 12,
  threadWindow: 0.6,
  crashClosing: 9,
  crashCentre: 0.55,

  tumbleTime: 0.4,
  recoverTime: 0.65,
  recoverShare: 0.45,
  recoverMin: 9,
  immunity: 1.2,
} as const;
