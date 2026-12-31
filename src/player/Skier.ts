import * as THREE from 'three';
import { COLOR } from '../core/config.ts';
import { MeshBuilder, at } from '../render/MeshBuilder.ts';
import { worldMaterial, type GlobalUniforms } from '../render/globals.ts';
import { DEPTH_FRAG, DEPTH_SKIER_VERT, SKIER_FRAG, SKIER_VERT } from '../shaders/objects.glsl.ts';

/** Rigid part slots. Index matches the shader's matrix array. */
export const PART = {
  pelvis: 0, torso: 1, head: 2, armL: 3, foreL: 4, armR: 5, foreR: 6,
  thighL: 7, shinL: 8, thighR: 9, shinR: 10, skiL: 11, skiR: 12, poleL: 13, poleR: 14, scarf: 15,
} as const;
export const SCARF_LINKS = 5;
export const PART_COUNT = 24;

/** Body proportions in metres, shared with the pose solver. */
export const BODY = {
  thigh: 0.44, shin: 0.41, ankle: 0.17, upperArm: 0.29, foreArm: 0.27, torso: 0.5, pole: 1.14, scarf: 0.105,
  shoulderX: 0.2, shoulderY: 0.41, hipX: 0.1,
} as const;

/** Tapered limb hanging from its joint along -Y. */
function limb(length: number, r0: number, r1: number, bulge = 0): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= 3; i++) {
    const a = (i / 3) * (Math.PI / 2);
    pts.push(new THREE.Vector2(Math.max(0.0005, Math.sin(a) * r1), -length - Math.cos(a) * r1));
  }
  for (let i = 1; i < 4; i++) {
    const u = i / 4;
    pts.push(new THREE.Vector2(r1 + (r0 - r1) * u + Math.sin(u * Math.PI) * bulge, -length * (1 - u)));
  }
  for (let i = 0; i <= 3; i++) {
    const a = (i / 3) * (Math.PI / 2);
    pts.push(new THREE.Vector2(Math.max(0.0005, Math.cos(a) * r0), Math.sin(a) * r0));
  }
  return new THREE.LatheGeometry(pts, 12);
}

function lathe(profile: readonly (readonly [number, number])[], seg = 18): THREE.BufferGeometry {
  const curve = new THREE.SplineCurve(profile.map(([r, y]) => new THREE.Vector2(r, y)));
  return new THREE.LatheGeometry(curve.getPoints(profile.length * 3).map(p => new THREE.Vector2(Math.max(0.0005, p.x), p.y)), seg);
}

function roundBox(w: number, h: number, d: number, r: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d, 4, 4, 4);
  const p = g.getAttribute('position');
  const v = new THREE.Vector3();
  const c = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    c.set(
      Math.max(-w / 2 + r, Math.min(w / 2 - r, v.x)),
      Math.max(-h / 2 + r, Math.min(h / 2 - r, v.y)),
      Math.max(-d / 2 + r, Math.min(d / 2 - r, v.z)),
    );
    v.sub(c);
    if (v.lengthSq() > 1e-9) v.setLength(r);
    v.add(c);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

function ski(): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(0.12, 0.022, 1.85, 4, 1, 26);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const z = p.getZ(i);
    const u = z / 0.925;
    const cut = 0.86 + 0.30 * u * u;
    const nose = Math.abs(u) > 0.86 ? Math.sqrt(Math.max(0, 1 - ((Math.abs(u) - 0.86) / 0.145) ** 2)) : 1;
    const tip = u < -0.62 ? ((-u - 0.62) / 0.38) ** 2 * 0.15 : 0;
    const tail = u > 0.8 ? ((u - 0.8) / 0.2) ** 2 * 0.045 : 0;
    p.setX(i, p.getX(i) * cut * nose);
    p.setY(i, p.getY(i) * (0.6 + 0.6 * (1 - Math.abs(u))) + tip + tail + 0.012);
  }
  g.computeVertexNormals();
  return g;
}

function buildGeometry(): THREE.BufferGeometry {
  const b = new MeshBuilder('tag');
  const jacket = new THREE.Color(COLOR.jacket);
  const jacketDark = jacket.clone().multiplyScalar(0.62);
  const yoke = new THREE.Color(COLOR.yoke);
  const trousers = new THREE.Color(COLOR.trousers).multiplyScalar(1.35);
  const helmet = new THREE.Color(COLOR.helmet);
  const glove = new THREE.Color(0x1b1e28);
  const boot = new THREE.Color(0xdfe3e8);
  const bootDark = new THREE.Color(0x2b303c);
  const skiCol = new THREE.Color(COLOR.ski);
  const skin = new THREE.Color(0xd79a7a);
  const lens = new THREE.Color(0x0a1420);
  const metal = new THREE.Color(0x9aa5b5);

  b.add(roundBox(0.31, 0.24, 0.23, 0.1), at(0, 0.0, 0), trousers, PART.pelvis, 0.02);
  b.add(lathe([[0.168, -0.02], [0.176, 0.05], [0.17, 0.1]]), at(0, 0.02, 0, 0, 0, 0, 1, 1, 0.8), jacketDark, PART.pelvis, 0.02);

  // Jacket: cream yoke over ember body, with a hem that overlaps the trousers.
  b.add(
    lathe([[0.172, -0.09], [0.168, 0.0], [0.178, 0.13], [0.203, 0.27], [0.200, 0.38], [0.150, 0.46], [0.085, 0.50], [0.06, 0.52]], 22),
    at(0, 0, 0, 0, 0, 0, 1.06, 1, 0.76), jacket, PART.torso, 0.04,
    (p, c) => {
      if (p.y > 0.325 + Math.abs(p.x) * 0.12) c.copy(yoke);
      else if (p.y > 0.300 + Math.abs(p.x) * 0.12) c.copy(jacketDark);
    },
  );
  b.add(roundBox(0.02, 0.34, 0.02, 0.008), at(0, 0.16, -0.147), jacketDark, PART.torso, 0.1);
  b.add(lathe([[0.082, 0], [0.088, 0.045], [0.078, 0.085]], 14), at(0, 0.47, -0.012), jacketDark, PART.torso, 0.03);
  b.add(roundBox(0.27, 0.38, 0.15, 0.06), at(0, 0.22, 0.205), yoke, PART.torso, 0.03, (p, c) => { if (p.y > 0.09) c.multiplyScalar(0.78); });
  b.add(roundBox(0.20, 0.13, 0.06, 0.028), at(0, 0.12, 0.29), jacketDark, PART.torso, 0.03);
  for (const s of [-1, 1]) b.add(roundBox(0.045, 0.38, 0.03, 0.012), at(s * 0.115, 0.25, -0.135, 0.12, 0, s * 0.05), glove, PART.torso, 0.05);

  // Head: warm face, big mirrored goggles, mustard shell, headlamp.
  b.add(new THREE.SphereGeometry(0.098, 16, 12), at(0, 0.10, -0.012, 0, 0, 0, 0.94, 1.12, 1), skin, PART.head, 0.02);
  b.add(new THREE.SphereGeometry(0.102, 16, 8, 0, 6.2832, 1.95, 1.2), at(0, 0.10, -0.014, 0, 0, 0, 0.98, 1.12, 1.02), jacketDark, PART.head, 0.02);
  b.add(new THREE.SphereGeometry(0.134, 22, 14, 0, 6.2832, 0, 1.72), at(0, 0.135, 0.012, 0.12, 0, 0, 0.94, 1.0, 1.08), helmet, PART.head, 0.32);
  b.add(new THREE.TorusGeometry(0.126, 0.012, 6, 24), at(0, 0.112, 0.012, Math.PI / 2 + 0.12, 0, 0, 0.94, 1.08, 1), glove, PART.head, 0.1);
  b.add(new THREE.SphereGeometry(0.118, 18, 10, Math.PI * 1.5 - 1.0, 2.0, 1.22, 0.62), at(0, 0.108, -0.020, 0, 0, 0, 1.0, 1.0, 1.10), lens, PART.head, 1);
  b.add(new THREE.SphereGeometry(0.113, 18, 10, Math.PI * 1.5 - 1.12, 2.24, 1.14, 0.78), at(0, 0.108, -0.018, 0, 0, 0, 1.0, 1.0, 1.10), yoke, PART.head, 0.05);
  b.add(roundBox(0.055, 0.036, 0.03, 0.012), at(0, 0.215, -0.127, -0.35, 0, 0), glove, PART.head, 0.1);
  b.add(new THREE.SphereGeometry(0.017, 8, 6), at(0, 0.215, -0.142), yoke, PART.head, -1);

  for (const s of [-1, 1]) {
    const upper = s < 0 ? PART.armL : PART.armR;
    const fore = s < 0 ? PART.foreL : PART.foreR;
    const thigh = s < 0 ? PART.thighL : PART.thighR;
    const shin = s < 0 ? PART.shinL : PART.shinR;
    const plank = s < 0 ? PART.skiL : PART.skiR;
    const pole = s < 0 ? PART.poleL : PART.poleR;
    b.add(limb(BODY.upperArm, 0.082, 0.062, 0.004), at(0, 0, 0), jacket, upper, 0.04);
    b.add(limb(0.055, 0.0855, 0.083), at(0, 0.004, 0), yoke, upper, 0.04);
    b.add(limb(BODY.foreArm - 0.05, 0.063, 0.050, 0.004), at(0, 0, 0), jacket, fore, 0.04, (p, c) => { if (p.y < -0.19) c.copy(jacketDark); });
    b.add(roundBox(0.088, 0.13, 0.082, 0.036), at(0, -BODY.foreArm, -0.008), glove, fore, 0.08);
    b.add(limb(BODY.thigh, 0.108, 0.076, 0.012), at(0, 0, 0), trousers, thigh, 0.03);
    b.add(limb(BODY.shin - 0.10, 0.079, 0.086, 0.004), at(0, 0, 0), trousers, shin, 0.03);
    // Boot cuff flexes with the shin, shell stays on the ski.
    b.add(roundBox(0.118, 0.19, 0.15, 0.042), at(0, -BODY.shin + 0.05, -0.006), boot, shin, 0.35);
    b.add(roundBox(0.108, 0.13, 0.32, 0.045), at(0, 0.115, -0.03), boot, plank, 0.35, (p, c) => { if (p.y < -0.03) c.copy(bootDark); });
    b.add(roundBox(0.092, 0.05, 0.11, 0.016), at(0, 0.052, -0.19), bootDark, plank, 0.3);
    b.add(roundBox(0.092, 0.065, 0.12, 0.016), at(0, 0.058, 0.145), bootDark, plank, 0.3);
    b.add(ski(), at(0, 0, 0), skiCol, plank, 0.4, (p, c) => {
      if (p.z < -0.62 || p.z > 0.80) c.copy(jacket);
    });
    b.add(new THREE.CylinderGeometry(0.0085, 0.006, BODY.pole, 6), at(0, -BODY.pole / 2 + 0.06, 0), metal, pole, 0.5);
    b.add(new THREE.CylinderGeometry(0.017, 0.015, 0.13, 8), at(0, 0.0, 0), glove, pole, 0.1);
    b.add(new THREE.CylinderGeometry(0.05, 0.035, 0.014, 10), at(0, -BODY.pole + 0.13, 0), jacketDark, pole, 0.1);
  }
  for (let i = 0; i < SCARF_LINKS; i++) {
    const w = 0.085 + i * 0.006;
    b.add(roundBox(w, BODY.scarf + 0.03, 0.022, 0.01), at(0, -BODY.scarf / 2, 0), i === SCARF_LINKS - 1 ? helmet : yoke, PART.scarf + i, 0.02);
  }
  return b.build();
}

/** The skier as one draw call: a single mesh whose vertices each follow one of 24 rigid matrices. */
export class Skier {
  readonly mesh: THREE.Mesh;
  readonly shadow: THREE.Mesh;
  readonly parts: THREE.Matrix4[] = Array.from({ length: PART_COUNT }, () => new THREE.Matrix4());
  private readonly pulse = { value: 0 };

  constructor(globals: GlobalUniforms) {
    const g = buildGeometry();
    const uParts = { value: this.parts };
    this.mesh = new THREE.Mesh(g, worldMaterial(globals, SKIER_VERT, SKIER_FRAG, { uParts, uPulse: this.pulse }));
    this.mesh.frustumCulled = false;
    const depth = new THREE.ShaderMaterial({ vertexShader: DEPTH_SKIER_VERT, fragmentShader: DEPTH_FRAG });
    depth.uniforms = { uParts };
    this.shadow = new THREE.Mesh(g, depth);
    this.shadow.frustumCulled = false;
  }

  setPulse(v: number): void {
    this.pulse.value = v;
  }
}
