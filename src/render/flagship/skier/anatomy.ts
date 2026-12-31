import { Matrix4, Vector3, type BufferGeometry } from 'three';
import { clamp, lerp, smoothstep } from '../../../core/math.ts';
import { hinge, Loft, ring, Sculptor, type Influence, type Skin, type Style } from './sculpt.ts';

/** Bone indices. Paired bones are [left, right]; left is -x. */
export const B = {
  pelvis: 0, spine: 1, chest: 2, head: 3,
  thigh: [4, 5], knee: [6, 7], shin: [8, 9], boot: [10, 11],
  ski: [12, 13], tip: [14, 15], tail: [16, 17],
  upper: [18, 19], elbow: [20, 21], fore: [22, 23], hand: [24, 25], pole: [26, 27],
  hem: 28, pack: 29, scarf: [30, 31, 32],
} as const;
export const BONES = 33;

/** Bind-pose landmarks in metres: skis at y = 0, facing -z, arms straight down. */
export const D = {
  ankle: 0.17, knee: 0.58, hip: 1.01, hipX: 0.1, spine: 1.17, chest: 1.35, neck: 1.545, head: 1.6,
  shoulder: 1.45, shoulderX: 0.205, elbow: 1.17, wrist: 0.91, grip: 0.845,
  thigh: 0.43, shin: 0.41, upper: 0.28, fore: 0.26, palm: 0.065,
  skiTip: -0.96, skiTail: 0.84, tipHinge: -0.34, tailHinge: 0.32, scarfZ: 0.1, scarfStep: 0.14,
} as const;

/** Bind position of every bone; all bind rotations are identity. */
export function bindPositions(): Vector3[] {
  const v: Vector3[] = [];
  const pair = (ids: readonly number[], x: number, y: number, z: number): void => {
    v[ids[0]] = new Vector3(-x, y, z);
    v[ids[1]] = new Vector3(x, y, z);
  };
  v[B.pelvis] = new Vector3(0, D.hip, 0);
  v[B.spine] = new Vector3(0, D.spine, 0);
  v[B.chest] = new Vector3(0, D.chest, 0);
  v[B.head] = new Vector3(0, D.head, 0);
  pair(B.thigh, D.hipX, D.hip, 0);
  pair(B.knee, D.hipX, D.knee, 0);
  pair(B.shin, D.hipX, D.knee, 0);
  pair(B.boot, D.hipX, D.ankle, 0);
  pair(B.ski, D.hipX, 0, 0);
  pair(B.tip, D.hipX, 0, D.tipHinge);
  pair(B.tail, D.hipX, 0, D.tailHinge);
  pair(B.upper, D.shoulderX, D.shoulder, 0);
  pair(B.elbow, D.shoulderX, D.elbow, 0);
  pair(B.fore, D.shoulderX, D.elbow, 0);
  pair(B.hand, D.shoulderX, D.wrist, 0);
  pair(B.pole, D.shoulderX, D.grip, 0);
  v[B.hem] = new Vector3(0, 1.04, 0.1);
  v[B.pack] = new Vector3(0, 1.3, 0.12);
  B.scarf.forEach((b, i) => { v[b] = new Vector3(-0.045, 1.525, D.scarfZ + i * D.scarfStep); });
  return v;
}

/** Shader part ids. */
export const P = {
  jacket: 0, sleeve: 1, trousers: 2, glove: 3, helmet: 4, lens: 5, pack: 6, webbing: 7, boot: 8, ski: 9, base: 10, metal: 11, scarf: 12, lamp: 13, beacon: 14, rubber: 15, lid: 16,
} as const;

const JACKET = '#1f86e8';
const TROUSERS = '#f4532a';
const HELMET = '#ffb21c';
const INK = '#1b2333';

const styles = {
  jacket: { color: JACKET, part: P.jacket, rough: 0.62 },
  sleeve: { color: JACKET, part: P.sleeve, rough: 0.62 },
  trousers: { color: TROUSERS, part: P.trousers, rough: 0.66 },
  glove: { color: '#232b3a', part: P.glove, rough: 0.6 },
  helmet: { color: HELMET, part: P.helmet, rough: 0.34 },
  lens: { color: '#0c1a2c', part: P.lens, rough: 0.06, metal: 0.65 },
  rubber: { color: INK, part: P.rubber, rough: 0.55 },
  pack: { color: '#27344f', part: P.pack, rough: 0.7 },
  lid: { color: HELMET, part: P.lid, rough: 0.6 },
  webbing: { color: '#141b29', part: P.webbing, rough: 0.7 },
  boot: { color: '#26314a', part: P.boot, rough: 0.36 },
  accent: { color: HELMET, part: P.boot, rough: 0.4 },
  metal: { color: '#aab6c6', part: P.metal, rough: 0.3, metal: 0.9 },
  scarf: { color: '#ffc02e', part: P.scarf, rough: 0.85 },
} satisfies Record<string, Style>;

/** Repeatable fold relief: ridges that run round a limb and crowd toward its joints. */
const folds = (u: number, y: number, seed: number): number => {
  const a = u * Math.PI * 2;
  return Math.sin(y * 47 + Math.sin(a + seed) * 2.1 + seed * 3) * 0.55 + Math.sin(y * 83 - Math.cos(a * 2 + seed) * 1.7 + seed) * 0.3 + Math.sin(a * 3 + y * 21 + seed * 5) * 0.35;
};

const near = (v: number, at: number, w: number): number => Math.exp(-(((v - at) / w) ** 2));

export const TORSO = new Loft([
  ring(0.875, 0.206, 0.158, 0.168, 0.004, 2.4), ring(0.93, 0.202, 0.15, 0.16, 0.002, 2.4), ring(1.0, 0.189, 0.137, 0.146, 0, 2.3), ring(1.07, 0.175, 0.126, 0.13, 0, 2.3),
  ring(1.16, 0.18, 0.13, 0.127, -0.002, 2.3), ring(1.27, 0.198, 0.146, 0.13, -0.004, 2.35), ring(1.37, 0.211, 0.154, 0.133, -0.004, 2.4), ring(1.435, 0.21, 0.146, 0.132, -0.002, 2.4),
  ring(1.485, 0.185, 0.122, 0.12, 0, 2.3), ring(1.52, 0.135, 0.098, 0.106, 0.002, 2.1), ring(1.545, 0.1, 0.086, 0.094, 0, 2),
]);

/** Vertical blend up the spine; the back of the hem follows its own bone so it can flap. */
const torsoSkin: Skin = (p, u) => {
  const y = p.y;
  const back = 0.5 + 0.5 * Math.cos(u * Math.PI * 2);
  const flap = smoothstep(1.03, 0.89, y) * smoothstep(0.15, 0.8, back);
  const a = smoothstep(1.02, 1.14, y);
  const b = smoothstep(1.17, 1.33, y);
  return [B.pelvis, (1 - a) * (1 - flap), B.spine, a * (1 - b), B.chest, b, B.hem, flap * (1 - a)];
};
const solid = (bone: number): Skin => () => [bone, 1];

/** Points and normals on the jacket for webbing. Path entries are [turn, height]. */
function onTorso(path: [number, number][], per: number, lift: number): { p: Vector3; n: Vector3 }[] {
  const out: { p: Vector3; n: Vector3 }[] = [];
  const e = 0.004;
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  const N = (path.length - 1) * per;
  for (let i = 0; i <= N; i++) {
    const k = Math.min(path.length - 1.0001, i / per);
    const j = Math.floor(k);
    const t = k - j;
    const s = t * t * (3 - 2 * t) * 0.5 + t * 0.5;
    const u = lerp(path[j][0], path[j + 1][0], s);
    const y = lerp(path[j][1], path[j + 1][1], s);
    const idx = TORSO.indexAt(y);
    TORSO.at(u, idx, a);
    TORSO.at(u + e, idx, b);
    TORSO.at(u, Math.min(TORSO.rings.length - 1.001, idx + 0.04), c);
    const n = b.sub(a).cross(c.sub(a)).normalize();
    if (n.dot(new Vector3(a.x, 0, a.z)) < 0) n.negate();
    out.push({ p: a.clone().addScaledVector(n, lift), n: n.clone() });
  }
  return out;
}

function torso(s: Sculptor): void {
  s.loft(TORSO, 28, 3, {
    ...styles.jacket,
    // Shade under the arms, beneath the pack and up inside the hem.
    ao: (p, u) => 1 - 0.45 * near(p.y, 1.4, 0.12) * near(Math.abs(Math.sin(u * Math.PI * 2)), 1, 0.35) - 0.4 * smoothstep(1.02, 1.1, p.y) * smoothstep(0.75, 1, Math.cos(u * Math.PI * 2)),
  }, torsoSkin, {
    shape: (p, u) => {
      const low = smoothstep(1.2, 1.0, p.y);
      const r = 1 + folds(u, p.y, 1.3) * (0.012 + 0.014 * near(p.y, 1.09, 0.06));
      p.x *= r;
      p.z *= r;
      // Longer at the back, open over the thighs at the front.
      p.y += low * -Math.cos(u * Math.PI * 2) * 0.034;
    },
  });
  // Stand-up collar and the buff inside it.
  s.loft(new Loft([ring(1.525, 0.108, 0.094, 0.102), ring(1.56, 0.1, 0.1, 0.096), ring(1.6, 0.102, 0.108, 0.094, -0.004), ring(1.622, 0.1, 0.11, 0.09, -0.006), ring(1.615, 0.09, 0.098, 0.08, -0.006), ring(1.57, 0.086, 0.09, 0.08)]), 20, 2, styles.jacket, solid(B.chest));
  s.loft(new Loft([ring(1.54, 0.07), ring(1.6, 0.076, 0.088, 0.076), ring(1.65, 0.084, 0.112, 0.08), ring(1.69, 0.092, 0.124, 0.08), ring(1.72, 0.09, 0.11, 0.08)]), 16, 2, { ...styles.scarf, color: '#17404e' }, p => {
    const k = smoothstep(1.56, 1.64, p.y);
    return [B.chest, 1 - k, B.head, k];
  });
  // Stowed hood, rolled between collar and pack.
  s.loft(new Loft([ring(-0.135, 0.004), ring(-0.125, 0.03, 0.03, 0.03), ring(-0.07, 0.044, 0.044, 0.04), ring(0, 0.05, 0.048, 0.046), ring(0.07, 0.044, 0.044, 0.04), ring(0.125, 0.03, 0.03, 0.03), ring(0.135, 0.004)]), 10, 2, styles.sleeve, solid(B.chest), {
    xf: new Matrix4().makeRotationZ(-Math.PI / 2).setPosition(0, 1.535, 0.1),
    shape: p => { p.z -= (p.y * p.y) * 3.4; },
  });
}

function pelvisAndLegs(s: Sculptor): void {
  s.loft(new Loft([ring(0.86, 0.06, 0.07), ring(0.885, 0.13, 0.1, 0.12), ring(0.94, 0.16, 0.108, 0.124), ring(1.02, 0.158, 0.106, 0.112), ring(1.09, 0.13, 0.09, 0.09)]), 18, 2, { ...styles.trousers, ao: 0.7 }, solid(B.pelvis));
  for (const i of [0, 1]) {
    const side = i ? 1 : -1;
    const leg = new Loft([
      ring(1.075, 0.006), ring(1.065, 0.055, 0.055, 0.06), ring(1.03, 0.092, 0.09, 0.1), ring(0.95, 0.108, 0.108, 0.116, 0.004), ring(0.84, 0.104, 0.106, 0.11, 0.002), ring(0.72, 0.095, 0.1, 0.096),
      ring(0.63, 0.09, 0.098, 0.086, -0.002), ring(0.56, 0.088, 0.096, 0.086, -0.002), ring(0.47, 0.084, 0.084, 0.096, 0.004), ring(0.37, 0.083, 0.08, 0.098, 0.008), ring(0.27, 0.089, 0.088, 0.098, 0.004),
      ring(0.2, 0.097, 0.1, 0.1, 0), ring(0.172, 0.099, 0.104, 0.102, 0),
    ].map(r => ({ ...r, x: side * D.hipX })));
    s.loft(leg, 18, 3, { ...styles.trousers, ao: p => 1 - 0.42 * smoothstep(0.9, 1.02, p.y) - 0.3 * near((p.x - side * D.hipX) * side, -0.1, 0.05) * smoothstep(0.55, 0.95, p.y) }, hinge(D.knee, 0.115, B.thigh[i], B.knee[i], B.shin[i]), {
      shape: (p, u) => {
        const a = folds(u, p.y, i * 2.7 + 0.4) * (0.0035 + 0.007 * near(p.y, 0.52, 0.07) + 0.008 * near(p.y, 0.26, 0.06) + 0.004 * near(p.y, 0.9, 0.08));
        const dx = p.x - side * D.hipX;
        const l = Math.hypot(dx, p.z) || 1;
        p.x += (dx / l) * a;
        p.z += (p.z / l) * a;
      },
    });
  }
}

function boots(s: Sculptor): void {
  for (const i of [0, 1]) {
    const side = i ? 1 : -1;
    const x = side * D.hipX;
    const boot = B.boot[i];
    // Lower shell runs heel to toe; loft height maps to -z.
    const xf = new Matrix4().makeRotationX(-Math.PI / 2).setPosition(x, 0, 0);
    const sole = 0.034;
    const shell = (z: number, w: number, h: number, n = 3): ReturnType<typeof ring> => ({ y: z, rx: w, rf: h / 2, rb: h / 2, x: 0, z: sole + h / 2, n });
    s.loft(new Loft([shell(-0.118, 0.01, 0.05), shell(-0.112, 0.036, 0.085), shell(-0.08, 0.047, 0.13), shell(-0.02, 0.05, 0.15), shell(0.05, 0.049, 0.125), shell(0.11, 0.05, 0.098), shell(0.165, 0.045, 0.08), shell(0.19, 0.032, 0.064), shell(0.196, 0.008, 0.04)]), 14, 2, styles.boot, solid(boot), { xf });
    s.loft(new Loft([ring(0.1, 0.052, 0.062, 0.07), ring(0.17, 0.058, 0.066, 0.074), ring(0.26, 0.064, 0.068, 0.08, 0.002), ring(0.34, 0.066, 0.066, 0.08, 0.004)].map(r => ({ ...r, x }))), 12, 2, styles.boot, p => {
      const k = smoothstep(0.14, 0.24, p.y);
      return [boot, 1 - k, B.shin[i], k];
    });
    // Walking sole, buckles and a bright spoiler.
    s.block(x, 0.027, -0.04, 0.088, 0.03, 0.3, styles.rubber, boot, undefined, 10, 4);
    for (const [y, z, w] of [[0.115, -0.105, 0.05], [0.142, -0.05, 0.055], [0.2, -0.03, 0.05]]) s.block(x + side * 0.052, y, z, 0.014, 0.014, w, styles.accent, boot);
    s.block(x, 0.19, 0.074, 0.052, 0.1, 0.014, styles.accent, boot);
  }
}

/** Half-width and rise of the ski along its length, tail to tip. */
export function skiShape(z: number): { w: number; y: number } {
  const L = D.skiTail - D.skiTip;
  const t = (D.skiTail - z) / L;
  const side = 0.049 + 0.0165 * smoothstep(0.42, 0.9, t) + 0.0125 * smoothstep(0.42, 0.08, t);
  const tipCut = Math.sqrt(Math.max(0, 1 - clamp((t - 0.9) / 0.1, 0, 1) ** 2.4));
  const tailCut = Math.sqrt(Math.max(0, 1 - clamp((0.055 - t) / 0.055, 0, 1) ** 2.6));
  return { w: Math.max(0.003, side * tipCut * tailCut), y: 0.15 * smoothstep(0.78, 1.04, t) ** 1.25 + 0.085 * smoothstep(0.13, -0.04, t) ** 1.2 };
}

function skis(s: Sculptor): void {
  const N = 40;
  for (const i of [0, 1]) {
    const x = (i ? 1 : -1) * D.hipX;
    const skin = (z: number): Influence => {
      const a = smoothstep(D.tipHinge + 0.2, D.tipHinge - 0.22, z);
      const b = smoothstep(D.tailHinge - 0.18, D.tailHinge + 0.22, z);
      return [B.ski[i], 1 - a - b, B.tip[i], a, B.tail[i], b];
    };
    const zAt = (v: number): number => {
      // More rows where the tip and tail curl.
      const t = v + 0.045 * Math.sin(v * Math.PI * 4);
      return lerp(D.skiTail, D.skiTip, clamp(t, 0, 1));
    };
    const thick = (z: number): number => 0.011 + 0.013 * near(z, -0.04, 0.42);
    const put = (style: Style, prof: (h: number) => [number, number][], out: Vector3): void => {
      const cols = prof(0.02).length - 1;
      s.grid(cols, N, false, (u, v, p) => {
        const z = zAt(v);
        const { w, y } = skiShape(z);
        const [px, py] = prof(thick(z))[Math.round(u * cols)];
        p.set(x + px * w, y + py, z);
        return [px, z];
      }, style, q => skin(q.z), () => out);
    };
    put({ color: '#ff7a1f', part: P.ski, rough: 0.24 }, h => [[-0.86, h], [-0.4, h + 0.0016], [0, h + 0.002], [0.4, h + 0.0016], [0.86, h]], new Vector3(0, 1, 0));
    put({ color: '#3df0c0', part: P.base, rough: 0.3 }, () => [[-1, 0], [0, 0], [1, 0]], new Vector3(0, -1, 0));
    for (const e of [-1, 1]) put({ color: '#151d2c', part: P.rubber, rough: 0.4 }, h => [[e, 0.0], [e, 0.003], [e * 0.98, h * 0.7], [e * 0.86, h]], new Vector3(e, 0, 0));
    // Toe and heel pieces.
    const ski = B.ski[i];
    s.block(x, 0.05, -0.215, 0.066, 0.05, 0.075, styles.webbing, ski, undefined, 10, 4);
    s.block(x, 0.078, -0.2, 0.046, 0.018, 0.05, styles.accent, ski);
    s.block(x, 0.055, 0.14, 0.062, 0.062, 0.09, styles.webbing, ski, undefined, 10, 4);
    s.block(x, 0.092, 0.132, 0.034, 0.022, 0.075, styles.accent, ski);
  }
}

function arms(s: Sculptor): void {
  for (const i of [0, 1]) {
    const side = i ? 1 : -1;
    const x = side * D.shoulderX;
    const c = (r: ReturnType<typeof ring>, dx = 0): ReturnType<typeof ring> => ({ ...r, x: x + dx * side });
    const sleeve = new Loft([
      c(ring(1.532, 0.005), -0.02), c(ring(1.526, 0.046, 0.05), -0.018), c(ring(1.495, 0.074, 0.078), -0.008), c(ring(1.44, 0.083, 0.086)), c(ring(1.36, 0.077, 0.08)), c(ring(1.26, 0.069, 0.072)), c(ring(1.17, 0.067, 0.066, 0.07)),
      c(ring(1.1, 0.066, 0.066, 0.068)), c(ring(1.02, 0.059, 0.061)), c(ring(0.955, 0.052, 0.054)), c(ring(0.93, 0.053, 0.055)), c(ring(0.925, 0.044, 0.046)),
    ]);
    s.loft(sleeve, 16, 3, { ...styles.sleeve, ao: p => 1 - 0.4 * near((p.x - x) * side, -0.08, 0.05) * smoothstep(1.2, 1.42, p.y) }, hinge(D.elbow, 0.1, B.upper[i], B.elbow[i], B.fore[i]), {
      shape: (p, u) => {
        const a = folds(u, p.y, i * 1.9 + 2.2) * (0.0025 + 0.0065 * near(p.y, 1.17, 0.07) + 0.005 * near(p.y, 0.98, 0.04) + 0.004 * near(p.y, 1.38, 0.06));
        const dx = p.x - x;
        const l = Math.hypot(dx, p.z) || 1;
        p.x += (dx / l) * a;
        p.z += (p.z / l) * a;
      },
    });
    // Gauntlet, closed fist and thumb around the grip.
    const hand = B.hand[i];
    s.loft(new Loft([c(ring(0.985, 0.054, 0.056)), c(ring(0.975, 0.061, 0.063)), c(ring(0.935, 0.05, 0.052)), c(ring(0.91, 0.043, 0.047)), c(ring(0.885, 0.045, 0.056, 0.05, -0.004, 2.5)), c(ring(0.855, 0.047, 0.066, 0.05, -0.008, 2.8)), c(ring(0.825, 0.046, 0.066, 0.048, -0.01, 2.8)), c(ring(0.803, 0.038, 0.054, 0.04, -0.01, 2.6)), c(ring(0.796, 0.004))]), 14, 2, styles.glove, p => {
      const k = smoothstep(0.96, 0.9, p.y);
      return [B.fore[i], 1 - k, hand, k];
    });
    s.loft(new Loft([ring(0, 0.004), ring(0.004, 0.017), ring(0.035, 0.019), ring(0.062, 0.015), ring(0.068, 0.003)]), 8, 1, styles.glove, solid(hand), { xf: new Matrix4().makeRotationX(-1.25).setPosition(x - side * 0.03, 0.862, -0.032) });
    pole(s, i, x);
  }
}

function pole(s: Sculptor, i: number, x: number): void {
  const b = B.pole[i];
  const at = (y: number): Vector3 => new Vector3(x, y, 0);
  const g = D.grip;
  s.rod(at(g + 0.085), at(g - 0.07), 0.016, 0.014, styles.rubber, b, 8);
  s.rod(at(g + 0.1), at(g + 0.075), 0.02, 0.018, { ...styles.accent, color: TROUSERS }, b, 8);
  s.rod(at(g - 0.07), at(g - 0.3), 0.0085, 0.0085, { ...styles.metal, color: HELMET }, b);
  s.rod(at(g - 0.3), at(g - 0.99), 0.0075, 0.0055, styles.metal, b);
  s.loft(new Loft([ring(g - 0.94, 0.007), ring(g - 0.936, 0.046), ring(g - 0.928, 0.048), ring(g - 0.918, 0.01)].map(r => ({ ...r, x }))), 10, 1, styles.rubber, solid(b));
  s.rod(at(g - 0.99), at(g - 1.03), 0.005, 0.002, styles.metal, b);
}

/** Head shell as an ellipsoid with a face opening and a short peak. */
function head(s: Sculptor): void {
  const C = new Vector3(0, 1.742, 0.004);
  const R = { x: 0.128, y: 0.137, f: 0.147, b: 0.156 };
  const shell = (az: number, y: number, lift: number, out: Vector3): Vector3 => {
    const k = clamp((y - C.y) / R.y, -1, 1);
    const w = Math.pow(1 - Math.pow(Math.abs(k), 2.25), 0.5);
    const sn = Math.sin(az);
    const co = Math.cos(az);
    const rz = co < 0 ? R.f : R.b;
    const r = 1 / Math.sqrt((sn / R.x) ** 2 + (co / rz) ** 2);
    return out.set(sn * (r * w + lift), y, C.z + co * (r * w + lift));
  };
  const front = (az: number): number => smoothstep(1.28, 0.95, Math.abs(Math.abs(((az + Math.PI * 2) % (Math.PI * 2)) - Math.PI)));
  const lower = (az: number): number => lerp(1.648 + 0.02 * near(Math.cos(az), 1, 0.5), 1.79, front(az));
  const c = new Vector3();
  s.grid(32, 15, true, (u, v, p) => {
    const az = u * Math.PI * 2;
    const f = front(az);
    const lo = lower(az);
    // First rows roll the shell edge inwards so it reads as a thick lip.
    const k = Math.max(0, (v - 0.13) / 0.87);
    const y = lerp(lo, C.y + R.y * 0.9999, 1 - (1 - k) ** 1.7);
    const lip = v < 0.13 ? -0.016 + 0.016 * (v / 0.13) : 0;
    const peak = f * 0.02 * Math.exp(-k * 9);
    const crown = 0.006 * near(Math.sin(az), 0, 0.28) * smoothstep(0.25, 0.7, k) * (1 - k);
    shell(az, y + (v < 0.13 ? 0.004 * (1 - v / 0.13) : 0), lip + peak + crown, p);
    return [u, p.y];
  }, { ...styles.helmet, ao: (p, u) => (p.y < lower(u * Math.PI * 2) + 0.006 ? 0.55 : 1) }, solid(B.head), p => c.subVectors(p, C));
  // Goggles: lens, foam-backed frame and strap.
  const A = 1.02;
  const span = (a: number): [number, number] => {
    const k = Math.abs(a) / A;
    return [1.672 + 0.014 * near(a, 0, 0.2) + 0.022 * k ** 4, 1.782 - 0.026 * k ** 4];
  };
  const lens = (a: number, y: number, lift: number, out: Vector3): Vector3 => {
    const [lo, hi] = span(a);
    const t = (y - lo) / (hi - lo) - 0.5;
    const dome = 0.02 * (1 - (2 * t) ** 2) * (1 - 0.5 * (a / A) ** 4);
    return shell(Math.PI + a, y, 0.016 + dome + lift, out).setY(y);
  };
  s.grid(18, 8, false, (u, v, p) => {
    const a = (u - 0.5) * 2 * A;
    const [lo, hi] = span(a);
    lens(a, lerp(lo, hi, v), 0, p);
    return [u, v];
  }, styles.lens, solid(B.head), p => c.subVectors(p, C));
  const loop: { p: Vector3; n: Vector3 }[] = [];
  const M = 44;
  for (let i = 0; i <= M; i++) {
    const q = (i % M) / M;
    const top = q < 0.5;
    const k = top ? q * 2 : 2 - q * 2;
    // Squared-off corners, so the frame hugs the lens outline.
    const a = clamp(Math.cos(k * Math.PI) * -1.12, -1, 1) * A;
    const [lo, hi] = span(a);
    const e = smoothstep(0, 0.13, Math.min(k, 1 - k));
    const y = lerp((lo + hi) / 2, top ? hi : lo, Math.pow(e, 0.5));
    const p = lens(a, y, 0.002, new Vector3());
    loop.push({ p, n: new Vector3().subVectors(p, C).setY(0).normalize() });
  }
  s.strap(loop, 0.017, 0.007, { ...styles.rubber, color: '#eef4fb' }, solid(B.head), true);
  const band: { p: Vector3; n: Vector3 }[] = [];
  for (let i = 0; i <= 26; i++) {
    const az = Math.PI + A * 0.98 + (i / 26) * (Math.PI * 2 - A * 1.96);
    const p = shell(az, 1.729 + 0.012 * Math.cos(az), 0.005, new Vector3());
    band.push({ p, n: new Vector3(p.x, 0, p.z - C.z).normalize() });
  }
  s.strap(band, 0.034, 0.004, { ...styles.scarf, color: TROUSERS, part: P.webbing }, solid(B.head));
  // Lamp on the brow, battery and red beacon at the back.
  s.block(0, 1.836, -0.147, 0.06, 0.038, 0.03, styles.rubber, B.head);
  s.loft(new Loft([ring(0, 0.001), ring(0.001, 0.0145), ring(0.006, 0.012), ring(0.008, 0.001)]), 12, 1, { color: '#fff1d8', part: P.lamp, rough: 0.2 }, solid(B.head), { xf: new Matrix4().makeRotationX(-Math.PI / 2 - 0.12).setPosition(0, 1.836, -0.162) });
  s.block(0, 1.735, 0.17, 0.052, 0.034, 0.02, styles.rubber, B.head);
  s.block(0, 1.735, 0.181, 0.03, 0.012, 0.008, { color: '#ff3a22', part: P.beacon, rough: 0.3 }, B.head);
}

function packAndWebbing(s: Sculptor): void {
  const r = (y: number, x: number, d: number, n = 3.4): ReturnType<typeof ring> => ring(y, x, 0.045, d, 0.165, n);
  s.loft(new Loft([r(1.045, 0.02, 0.01), r(1.05, 0.09, 0.05), r(1.075, 0.122, 0.082), r(1.15, 0.136, 0.108), r(1.26, 0.138, 0.112), r(1.36, 0.136, 0.098), r(1.43, 0.13, 0.082), r(1.455, 0.11, 0.06)]), 20, 2, { ...styles.pack, ao: p => 0.65 + 0.35 * smoothstep(0.15, 0.2, p.z) }, solid(B.pack));
  // Bright lid: the first thing the chase camera reads in a tuck.
  s.loft(new Loft([r(1.405, 0.12, 0.092), r(1.415, 0.142, 0.108), r(1.45, 0.144, 0.106), r(1.49, 0.13, 0.086), r(1.508, 0.09, 0.05), r(1.512, 0.004, 0.004)]), 20, 2, styles.lid, solid(B.pack));
  s.block(0, 1.2, 0.283, 0.17, 0.15, 0.03, styles.pack, B.pack, undefined, 12, 4);
  for (const x of [-0.07, 0.07]) s.block(x, 1.395, 0.268, 0.02, 0.09, 0.012, styles.webbing, B.pack);
  s.block(0, 1.095, 0.287, 0.05, 0.016, 0.012, { color: '#ff3a22', part: P.beacon, rough: 0.3 }, B.pack);
  for (const side of [-1, 1]) {
    const u = (v: number): number => (side > 0 ? v : 1 - v);
    s.strap(onTorso([[u(0.1), 1.44], [u(0.135), 1.482], [u(0.2), 1.5], [u(0.31), 1.5], [u(0.385), 1.47], [u(0.4), 1.4], [u(0.395), 1.31], [u(0.36), 1.21], [u(0.3), 1.13], [u(0.22), 1.1]], 3, 0.008), 0.044, 0.012, { ...styles.webbing, color: '#2b3856' }, torsoSkin);
    // Elbow of the shovel shaft, strapped to the side of the pack.
    s.rod(new Vector3(side * 0.142, 1.1, 0.2), new Vector3(side * 0.142, 1.42, 0.19), 0.011, 0.011, side > 0 ? { ...styles.metal, color: TROUSERS, metal: 0.1 } : styles.metal, B.pack);
  }
  s.strap(onTorso([[0.4, 1.37], [0.5, 1.365], [0.6, 1.37]], 6, 0.018), 0.022, 0.006, styles.webbing, torsoSkin);
  const belt = onTorso([[0, 1.075], [0.25, 1.068], [0.5, 1.055], [0.75, 1.068], [1, 1.075]], 7, 0.012);
  s.strap(belt, 0.042, 0.009, styles.webbing, torsoSkin, true);
  const f = TORSO.at(0.5, TORSO.indexAt(1.055), new Vector3());
  s.block(0, 1.055, f.z - 0.018, 0.06, 0.04, 0.018, styles.accent, B.spine);
}

/** Two cloth tails tied behind the collar. */
function scarf(s: Sculptor): void {
  for (const [dx, len, dy] of [[-0.012, 1, 0], [0.032, 0.8, -0.012]]) {
    const L = D.scarfStep * 3 * len;
    s.grid(4, 15, false, (u, v, p) => {
      const w = (0.026 + 0.018 * v) * (1 - 0.35 * smoothstep(0.9, 1, v));
      const x = (u - 0.5) * 2;
      p.set(-0.045 + dx + x * w, 1.527 + dy + 0.007 * Math.sin(v * 9 + dx * 60) * (0.3 + v) + 0.006 * x * x, D.scarfZ - 0.02 + v * L);
      return [x, v * L];
    }, styles.scarf, p => {
      const k = clamp((p.z - D.scarfZ) / D.scarfStep, 0, 2.6);
      const i = Math.min(2, Math.floor(k));
      const t = smoothstep(0.55, 1, k - i);
      return i < 2 ? [B.scarf[i], 1 - t, B.scarf[i + 1], t] : [B.scarf[2], 1];
    }, () => new Vector3(0, 1, 0));
  }
  s.block(-0.04, 1.545, 0.096, 0.05, 0.036, 0.034, styles.scarf, B.chest, undefined, 10, 2.4);
}

/** The whole skier in the bind pose: one geometry, one draw. */
export function buildSkierGeometry(): BufferGeometry {
  const s = new Sculptor();
  torso(s);
  pelvisAndLegs(s);
  boots(s);
  skis(s);
  arms(s);
  head(s);
  packAndWebbing(s);
  scarf(s);
  return s.build();
}
