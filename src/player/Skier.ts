import * as THREE from 'three';
import { clamp, smoothstep } from '../core/rng.ts';
import { worldMaterial, type GlobalUniforms } from '../render/globals.ts';
import { blend, carve, ellipsoid, roundBox, sculpt, solidOf, taper, type Sdf, type Solid } from '../render/sculpt.ts';
import { DEPTH_FRAG } from '../shaders/objects.glsl.ts';
import { DEPTH_SKIER_VERT, SKIER_FRAG, SKIER_VERT } from '../shaders/skier.glsl.ts';

/** Bone slots. Index matches the shader's matrix array. */
export const PART = {
  pelvis: 0, torso: 1, head: 2, armL: 3, foreL: 4, armR: 5, foreR: 6,
  thighL: 7, shinL: 8, thighR: 9, shinR: 10, skiL: 11, skiR: 12, poleL: 13, poleR: 14, scarf: 15,
} as const;
export const SCARF_LINKS = 5;
export const PART_COUNT = 24;

/** Body proportions in metres, shared with the pose solver. */
export const BODY = {
  thigh: 0.45, shin: 0.42, ankle: 0.17, upperArm: 0.29, foreArm: 0.27, torso: 0.5, pole: 1.14, scarf: 0.105,
  shoulderX: 0.185, shoulderY: 0.405, hipX: 0.098,
} as const;

/** Materials understood by the skier shader. */
const MAT = { jacket: 0, trousers: 1, helmet: 2, lens: 3, rubber: 4, lamp: 5, pack: 6, ski: 7, boot: 8, metal: 9, knit: 10, skin: 11 } as const;

const vy = new THREE.Vector3();
const vz = new THREE.Vector3();
const vx = new THREE.Vector3();

/** Bone frame from joint `a` to `b`: the limb hangs along -Y with -Z turned toward `front`. */
export function bone(out: THREE.Matrix4, a: THREE.Vector3, b: THREE.Vector3, front: THREE.Vector3): void {
  vy.subVectors(a, b).normalize();
  vz.copy(front).multiplyScalar(-1).addScaledVector(vy, front.dot(vy));
  if (vz.lengthSq() < 1e-6) vz.set(0, 0, 1).addScaledVector(vy, -vy.z);
  vz.normalize();
  vx.crossVectors(vy, vz);
  out.makeBasis(vx, vy, vz).setPosition(a);
}

const V = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);
const TORSO_Y = 0.07;
const HEAD_AT = [0, TORSO_Y + 0.485, -0.015] as const;
const FRONT = V(0, 0, -1);

interface Limb { root: THREE.Vector3; mid: THREE.Vector3; end: THREE.Vector3; dir: THREE.Vector3 }

/** Rest stance the clothes are cut in: arms held away from the body, legs slightly apart. */
function limbs(s: number): { arm: Limb; leg: Limb } {
  const chain = (root: THREE.Vector3, dir: THREE.Vector3, l1: number, l2: number): Limb => {
    dir.normalize();
    return { root, dir, mid: root.clone().addScaledVector(dir, l1), end: root.clone().addScaledVector(dir, l1 + l2) };
  };
  return {
    arm: chain(V(s * BODY.shoulderX, TORSO_Y + BODY.shoulderY, 0), V(s * 0.62, -0.78, 0), BODY.upperArm, BODY.foreArm),
    leg: chain(V(s * BODY.hipX, -0.03, 0), V(s * 0.09, -1, 0), BODY.thigh, BODY.shin),
  };
}

const REST = { L: limbs(-1), R: limbs(1) };

/** Inverse rest frames: skinning matrix = posed bone × this. */
function restInverse(): THREE.Matrix4[] {
  const m = Array.from({ length: PART_COUNT }, () => new THREE.Matrix4());
  m[PART.torso].makeTranslation(0, TORSO_Y, 0);
  m[PART.head].makeTranslation(...HEAD_AT);
  for (const [side, up, low, th, sh] of [['L', PART.armL, PART.foreL, PART.thighL, PART.shinL], ['R', PART.armR, PART.foreR, PART.thighR, PART.shinR]] as const) {
    const { arm, leg } = REST[side];
    bone(m[up], arm.root, arm.mid, FRONT);
    bone(m[low], arm.mid, arm.end, FRONT);
    bone(m[th], leg.root, leg.mid, FRONT);
    bone(m[sh], leg.mid, leg.end, FRONT);
  }
  return m.map(x => x.invert());
}

type Skin = (x: number, y: number, z: number) => readonly [number, number, number];
const rigid = (part: number): Skin => () => [part, part, 0];

class Assembly {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly col: number[] = [];
  private readonly skin: number[] = [];
  private readonly look: number[] = [];
  private readonly idx: number[] = [];

  add(s: Solid, color: THREE.ColorRepresentation, material: number, skin: Skin, place?: THREE.Matrix4, shade?: (x: number, y: number, z: number, c: THREE.Color) => void): this {
    const base = this.pos.length / 3;
    const p = V(0, 0, 0);
    const n = V(0, 0, 0);
    const base0 = new THREE.Color(color);
    const c = new THREE.Color();
    for (let i = 0; i < s.position.length; i += 3) {
      p.fromArray(s.position, i);
      c.copy(base0);
      shade?.(p.x, p.y, p.z, c);
      n.fromArray(s.normal, i);
      if (place) {
        p.applyMatrix4(place);
        n.transformDirection(place);
      }
      this.pos.push(p.x, p.y, p.z);
      this.nor.push(n.x, n.y, n.z);
      this.col.push(c.r, c.g, c.b);
      this.skin.push(...skin(p.x, p.y, p.z));
      this.look.push(material, s.air[i / 3]);
    }
    for (const i of s.index) this.idx.push(base + i);
    return this;
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('skin', new THREE.Float32BufferAttribute(this.skin, 3));
    g.setAttribute('look', new THREE.Float32BufferAttribute(this.look, 2));
    g.setIndex(this.idx);
    return g;
  }
}

const arr = (v: THREE.Vector3): number[] => [v.x, v.y, v.z];
const along = (l: Limb, x: number, y: number, z: number): number => (x - l.root.x) * l.dir.x + (y - l.root.y) * l.dir.y + (z - l.root.z) * l.dir.z;

/** Freeride shell: roomy body, set-in sleeves, high collar with the hood bunched behind it. */
function jacketSdf(): Sdf {
  const parts: Sdf[] = [
    ellipsoid(0, 0.385, 0.004, 0.176, 0.165, 0.122),
    ellipsoid(0, 0.20, 0.0, 0.158, 0.20, 0.118),
    ellipsoid(0, 0.0, 0.004, 0.186, 0.135, 0.152),
    taper([-0.15, 0.480, 0.004], [0.15, 0.480, 0.004], 0.070, 0.070),
    taper([0, 0.48, 0.004], [0, 0.592, -0.018], 0.092, 0.080),
    ellipsoid(0, 0.548, 0.088, 0.122, 0.058, 0.066),
  ];
  const sleeves = [REST.L.arm, REST.R.arm].map(l => {
    const cuff = l.end.clone().addScaledVector(l.dir, -0.045);
    const upper = taper(arr(l.root), arr(l.mid), 0.078, 0.066);
    const lower = taper(arr(l.mid), arr(cuff), 0.066, 0.052);
    const tube = blend(0.03, upper, lower);
    // Cloth stacks up in soft rings either side of the elbow.
    return ((x, y, z) => {
      const t = along(l, x, y, z);
      const near = Math.exp(-(((t - BODY.upperArm) / 0.09) ** 2));
      return tube(x, y, z) - 0.0045 * near * Math.sin(t * 118 + z * 26);
    }) as Sdf;
  });
  const body = blend(0.05, ...parts);
  const whole = blend(0.045, body, ...sleeves);
  const hem = carve(whole, (_x, y, z) => y + 0.062 + z * 0.30, 0.02);
  const neck = carve(hem, (_x, y, z) => 0.590 - y + z * 0.25, 0.012);
  // Slack above the hem, pulled in by the pack's belt.
  return (x, y, z) => neck(x, y, z) - 0.006 * Math.exp(-(((y - 0.02) / 0.05) ** 2)) + 0.007 * Math.exp(-(((y - 0.085) / 0.022) ** 2));
}

function trousersSdf(): Sdf {
  const legs = [REST.L.leg, REST.R.leg].map(l => {
    const hem = l.end.clone().addScaledVector(l.dir, -0.115);
    const tube = blend(0.035,
      taper(arr(l.root), arr(l.mid), 0.094, 0.080),
      taper(arr(l.mid), arr(hem), 0.082, 0.090),
      ellipsoid(l.mid.x, l.mid.y + 0.01, -0.022, 0.068, 0.080, 0.070));
    return ((x, y, z) => {
      const t = along(l, x, y, z);
      const knee = Math.exp(-(((t - BODY.thigh - 0.02) / 0.10) ** 2));
      const stack = smoothstep(BODY.thigh + 0.16, BODY.thigh + BODY.shin - 0.12, t);
      const d = tube(x, y, z) - 0.0050 * knee * Math.sin(t * 92 + x * 30) * (z > 0 ? 1 : 0.35) - 0.0055 * stack * Math.sin(t * 84 + z * 22);
      return Math.max(d, t - (BODY.thigh + BODY.shin - 0.088));
    }) as Sdf;
  });
  return blend(0.05, ellipsoid(0, -0.005, 0.006, 0.146, 0.110, 0.108), ellipsoid(0, -0.055, 0.044, 0.132, 0.090, 0.084), ...legs);
}

const jacketSkin: Skin = (x, y, z) => {
  const l = x < 0 ? REST.L.arm : REST.R.arm;
  const t = along(l, x, y, z);
  // Only cloth that wraps the arm follows it; the flank hangs from the ribs however close it lies.
  const off = Math.hypot(x - l.root.x - l.dir.x * t, y - l.root.y - l.dir.y * t, z - l.root.z - l.dir.z * t);
  const w = smoothstep(-0.045, 0.085, t) * smoothstep(0.105, 0.185, Math.abs(x)) * smoothstep(0.150, 0.088, off);
  if (t > BODY.upperArm * 0.6 && w > 0.5) return [x < 0 ? PART.armL : PART.armR, x < 0 ? PART.foreL : PART.foreR, smoothstep(BODY.upperArm - 0.065, BODY.upperArm + 0.065, t)];
  if (w > 0) return [PART.torso, x < 0 ? PART.armL : PART.armR, w];
  return [PART.pelvis, PART.torso, smoothstep(-0.04, 0.19, y)];
};

const trouserSkin: Skin = (x, y, z) => {
  const l = x < 0 ? REST.L.leg : REST.R.leg;
  const t = along(l, x, y, z);
  if (t > BODY.thigh * 0.55) return [x < 0 ? PART.thighL : PART.thighR, x < 0 ? PART.shinL : PART.shinR, smoothstep(BODY.thigh - 0.075, BODY.thigh + 0.075, t)];
  return [PART.pelvis, x < 0 ? PART.thighL : PART.thighR, smoothstep(-0.035, 0.15, t) * smoothstep(0.0, 0.035, Math.abs(x) + 0.012)];
};

/** Wide freeride ski, 1.88 m: rockered tip, sidecut, slim tail. */
function skiSolid(rows: number): Solid {
  const g = new THREE.BoxGeometry(0.128, 0.024, 1.88, 4, 1, rows);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const u = p.getZ(i) / 0.94;
    const cut = 0.80 + 0.30 * u * u;
    const nose = Math.abs(u) > 0.84 ? Math.sqrt(Math.max(0.0004, 1 - ((Math.abs(u) - 0.84) / 0.162) ** 2)) : 1;
    const tip = u < -0.56 ? ((-u - 0.56) / 0.44) ** 2 * 0.17 : 0;
    const tail = u > 0.76 ? ((u - 0.76) / 0.24) ** 2 * 0.055 : 0;
    p.setX(i, p.getX(i) * cut * nose);
    p.setY(i, p.getY(i) * (0.55 + 0.65 * (1 - Math.abs(u))) + tip + tail + 0.013);
  }
  g.computeVertexNormals();
  return solidOf(g);
}

const place = (x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): THREE.Matrix4 =>
  new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)).setPosition(x, y, z);

/** `detail` 1 for the lens, 0 for the shadow map, which only needs the outline. */
function buildGeometry(detail: 0 | 1): THREE.BufferGeometry {
  const a = new Assembly();
  const fine = detail === 1;
  const res = (c: number): number => (fine ? c : c * 2.1);
  const ink = 0x171b26;

  a.add(sculpt(jacketSdf(), [-0.62, -0.13, -0.17], [0.62, 0.64, 0.19], res(0.0205)), 0xe2542b, MAT.jacket, jacketSkin);
  a.add(sculpt(trousersSdf(), [-0.29, -0.86, -0.17], [0.29, 0.14, 0.19], res(0.0225)), 0x1b3f58, MAT.trousers, trouserSkin);

  // Head. Built around the skull centre, then carried to the neck.
  const head = place(...HEAD_AT);
  const onHead = rigid(PART.head);
  const face = blend(0.03, ellipsoid(0, 0.088, -0.008, 0.080, 0.106, 0.092), ellipsoid(0, 0.012, -0.052, 0.046, 0.036, 0.044), taper([0, -0.06, 0.012], [0, 0.03, 0.006], 0.066, 0.062), ellipsoid(0, 0.050, -0.100, 0.016, 0.022, 0.020));
  a.add(sculpt(face, [-0.1, -0.12, -0.13], [0.1, 0.2, 0.1], res(0.0135)), 0x232a3a, MAT.knit, onHead, head);
  const shell = blend(0.03, ellipsoid(0, 0.120, 0.014, 0.121, 0.124, 0.142), ellipsoid(0, 0.070, 0.040, 0.112, 0.080, 0.112));
  const cut: Sdf = roundBox(0, 0.022, -0.150, 0.20, 0.092, 0.118, 0.05);
  const helmet = blend(0.022, carve(carve(shell, cut, 0.02), (_x, y, z) => y - 0.012 - z * 0.10, 0.02), ellipsoid(0, 0.128, -0.118, 0.078, 0.014, 0.034));
  a.add(sculpt(helmet, [-0.14, -0.02, -0.17], [0.14, 0.26, 0.18], res(0.0125)), 0xe8b53a, MAT.helmet, onHead, head);
  const frame = carve(ellipsoid(0, 0.079, -0.046, 0.100, 0.055, 0.086), (_x, _y, z) => z + 0.112, 0.012);
  a.add(sculpt(frame, [-0.11, 0.02, -0.14], [0.11, 0.14, 0.04], res(0.0125)), 0x20242f, MAT.rubber, onHead, head);
  if (fine) a.add(sculpt(ellipsoid(0, 0.080, -0.054, 0.0925, 0.0475, 0.0860), [-0.11, 0.02, -0.16], [0.11, 0.14, 0.04], 0.0115), 0x0a1420, MAT.lens, onHead, head);
  a.add(sculpt(roundBox(0, 0.198, -0.112, 0.029, 0.018, 0.017, 0.008), [-0.04, 0.17, -0.14], [0.04, 0.23, -0.08], res(0.0105)), ink, MAT.rubber, onHead, head);
  if (fine) a.add(solidOf(new THREE.SphereGeometry(0.0155, 10, 8)), 0xffffff, MAT.lamp, onHead, head.clone().multiply(place(0, 0.198, -0.126)));

  // Touring pack with a lid, a front pocket and a rolled shell under the lid straps.
  const pack = blend(0.022,
    roundBox(0, 0.272, 0.196, 0.128, 0.185, 0.066, 0.052),
    ellipsoid(0, 0.462, 0.178, 0.122, 0.042, 0.078),
    roundBox(0, 0.215, 0.262, 0.092, 0.092, 0.026, 0.024),
    ellipsoid(-0.128, 0.19, 0.19, 0.026, 0.095, 0.045), ellipsoid(0.128, 0.19, 0.19, 0.026, 0.095, 0.045));
  a.add(sculpt(pack, [-0.17, 0.06, 0.10], [0.17, 0.52, 0.31], res(0.020)), 0xeee2cc, MAT.pack, rigid(PART.torso));
  if (fine) {
    // Shovel shaft and probe strapped down one side.
    a.add(solidOf(new THREE.CylinderGeometry(0.011, 0.011, 0.40, 8)), 0xc9d2de, MAT.metal, rigid(PART.torso), place(0.148, 0.32, 0.215, 0, 0, -0.03));
    a.add(sculpt(roundBox(0, 0.0, 0, 0.032, 0.016, 0.016, 0.012), [-0.05, -0.03, -0.03], [0.05, 0.03, 0.03], 0.012), 0xe2542b, MAT.rubber, rigid(PART.torso), place(0.150, 0.525, 0.215));
  }

  for (const s of [-1, 1]) {
    const L = s < 0;
    const { arm, leg } = REST[L ? 'L' : 'R'];
    const frameOf = (from: THREE.Vector3, to: THREE.Vector3): THREE.Matrix4 => {
      const m = new THREE.Matrix4();
      bone(m, from, to, FRONT);
      return m;
    };
    const fore = frameOf(arm.mid, arm.end);
    const shin = frameOf(leg.mid, leg.end);
    // Gauntlet glove closed round the grip.
    const glove = blend(0.018,
      taper([0, -0.185, 0], [0, -0.232, 0], 0.056, 0.045),
      roundBox(0, -0.272, -0.006, 0.040, 0.046, 0.030, 0.024),
      ellipsoid(0, -0.300, -0.032, 0.042, 0.032, 0.030),
      taper([-s * 0.032, -0.258, -0.020], [-s * 0.016, -0.292, -0.052], 0.018, 0.015));
    a.add(sculpt(glove, [-0.08, -0.36, -0.09], [0.08, -0.14, 0.07], res(0.0135)), ink, MAT.rubber, rigid(L ? PART.foreL : PART.foreR), fore);

    // Boot: the cuff flexes with the shin, the shell stays clamped to the ski.
    const cuff = blend(0.02, taper([0, -0.250, 0.004], [0, -0.40, 0.000], 0.075, 0.060), ellipsoid(0, -0.300, -0.044, 0.046, 0.085, 0.034));
    a.add(sculpt(cuff, [-0.09, -0.48, -0.1], [0.09, -0.16, 0.1], res(0.0165)), 0xdfe3e8, MAT.boot, rigid(L ? PART.shinL : PART.shinR), shin);
    const shoe = blend(0.022,
      roundBox(0, 0.052, -0.022, 0.044, 0.018, 0.158, 0.014),
      ellipsoid(0, 0.084, -0.066, 0.051, 0.046, 0.112),
      ellipsoid(0, 0.112, 0.062, 0.048, 0.076, 0.070),
      ellipsoid(0, 0.156, 0.026, 0.057, 0.056, 0.064));
    const ski = rigid(L ? PART.skiL : PART.skiR);
    a.add(sculpt(shoe, [-0.07, 0.02, -0.2], [0.07, 0.23, 0.15], res(0.0155)), 0xdfe3e8, MAT.boot, ski);
    a.add(skiSolid(fine ? 34 : 14), 0x1e8c93, MAT.ski, ski, undefined, (_x, y, _z, c) => { if (y < 0.0135) c.setScalar(0.02); });
    const pole = rigid(L ? PART.poleL : PART.poleR);
    a.add(solidOf(new THREE.CylinderGeometry(0.0088, 0.0058, BODY.pole, 7)), 0xb6c0ce, MAT.metal, pole, place(0, -BODY.pole / 2 + 0.06, 0));
    if (!fine) continue;
    for (const [w, h, d, y, z] of [[0.082, 0.038, 0.066, 0.046, -0.205], [0.060, 0.030, 0.090, 0.042, -0.265], [0.082, 0.056, 0.070, 0.055, 0.166], [0.052, 0.024, 0.150, 0.036, 0.245]] as const) {
      a.add(sculpt(roundBox(0, 0, 0, w / 2, h / 2, d / 2, 0.009), [-w / 2 - 0.01, -h / 2 - 0.01, -d / 2 - 0.01], [w / 2 + 0.01, h / 2 + 0.01, d / 2 + 0.01], 0.0165), ink, MAT.rubber, ski, place(0, y, z));
    }
    for (const [y, z, r] of [[0.098, -0.118, -0.55], [0.128, -0.052, -0.5]] as const) {
      a.add(solidOf(new THREE.BoxGeometry(0.110, 0.012, 0.024)), 0x9aa5b5, MAT.metal, ski, place(0, y, z, r));
    }
    for (const y of [-0.285, -0.345]) a.add(solidOf(new THREE.BoxGeometry(0.092, 0.020, 0.010)), 0x9aa5b5, MAT.metal, rigid(L ? PART.shinL : PART.shinR), shin.clone().multiply(place(0, y, -0.079 + (y + 0.345) * -0.05, 0.05)));
    a.add(solidOf(new THREE.CylinderGeometry(0.0165, 0.0145, 0.135, 9)), ink, MAT.rubber, pole, place(0, 0, 0));
    a.add(solidOf(new THREE.CylinderGeometry(0.0125, 0.0125, 0.10, 8)), 0xe2542b, MAT.rubber, pole, place(0, -0.16, 0));
    a.add(solidOf(new THREE.CylinderGeometry(0.052, 0.030, 0.012, 12)), 0xe2542b, MAT.rubber, pole, place(0, -BODY.pole + 0.135, 0));
  }

  // Scarf: one ribbon of cloth, each row shared between neighbouring links.
  const rows = fine ? 20 : 10;
  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  const across = 4;
  for (let i = 0; i <= rows; i++) {
    for (const face of [0, 1]) {
      for (let j = 0; j <= across; j++) {
        const w = 0.074 + 0.030 * (i / rows);
        const u = j / across - 0.5;
        pos.push(u * w, -(i / rows) * SCARF_LINKS * BODY.scarf, (face ? -1 : 1) * 0.007 * (1 - 4 * u * u) + 0.0001 * face);
        nor.push(u * 0.8, 0, face ? -1 : 1);
      }
    }
  }
  const ring = (across + 1) * 2;
  for (let i = 0; i < rows; i++) {
    for (const face of [0, 1]) {
      for (let j = 0; j < across; j++) {
        const p = i * ring + face * (across + 1) + j;
        const q = p + ring;
        if (face) idx.push(p, p + 1, q, p + 1, q + 1, q);
        else idx.push(p, q, p + 1, p + 1, q, q + 1);
      }
    }
  }
  const scarf: Solid = { position: new Float32Array(pos), normal: new Float32Array(nor), air: new Float32Array(pos.length / 3).fill(1), index: idx };
  a.add(scarf, 0xf1e3cc, MAT.knit, (_x, y) => {
    const t = clamp(-y / BODY.scarf, 0, SCARF_LINKS - 1e-4);
    const k = Math.floor(t);
    const f = t - k;
    if (f < 0.5) return k === 0 ? [PART.scarf, PART.scarf, 0] : [PART.scarf + k - 1, PART.scarf + k, 0.5 + f];
    return k === SCARF_LINKS - 1 ? [PART.scarf + k, PART.scarf + k, 0] : [PART.scarf + k, PART.scarf + k + 1, f - 0.5];
  });
  return a.build();
}

/** The skier as one skinned draw call: sculpted once at boot, garment detail added per pixel. */
export class Skier {
  readonly mesh: THREE.Mesh;
  readonly shadow: THREE.Mesh;
  /** Bone frames in world space, written by the pose solver. */
  readonly parts: THREE.Matrix4[] = Array.from({ length: PART_COUNT }, () => new THREE.Matrix4());
  private readonly skin: THREE.Matrix4[] = Array.from({ length: PART_COUNT }, () => new THREE.Matrix4());
  private readonly rest = restInverse();
  private readonly pulse = { value: 0 };
  private readonly frost = { value: 0.3 };

  constructor(globals: GlobalUniforms) {
    const uSkin = { value: this.skin };
    // Scarf links hang from their own origin, so each row must be measured from its link.
    for (let i = 0; i < SCARF_LINKS; i++) this.rest[PART.scarf + i].makeTranslation(0, i * BODY.scarf, 0);
    this.mesh = new THREE.Mesh(buildGeometry(1), worldMaterial(globals, SKIER_VERT, SKIER_FRAG, { uSkin, uPulse: this.pulse, uFrost: this.frost }, { transparent: true }));
    this.mesh.frustumCulled = false;
    // Opaque, but drawn after the tracks so the ribbon never paints over a bedded ski.
    this.mesh.renderOrder = 11;
    const depth = new THREE.ShaderMaterial({ vertexShader: DEPTH_SKIER_VERT, fragmentShader: DEPTH_FRAG, side: THREE.DoubleSide });
    depth.uniforms = { uSkin };
    this.shadow = new THREE.Mesh(buildGeometry(0), depth);
    this.shadow.frustumCulled = false;
  }

  /** Call after the pose has written the bones. */
  sync(): void {
    for (let i = 0; i < PART_COUNT; i++) this.skin[i].multiplyMatrices(this.parts[i], this.rest[i]);
  }

  setPulse(v: number): void {
    this.pulse.value = v;
  }

  /** Snow caught in the cloth, 0 clean to 1 plastered. */
  setFrost(v: number): void {
    this.frost.value = v;
  }
}
