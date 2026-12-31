import * as THREE from 'three';
import { clamp, damp, lerp, sat, smooth } from '../core/math.ts';
import type { SkierSim } from '../game/physics.ts';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);

/** Limb segment along +Y, unit length, with a soft bulge so it reads as fabric over muscle. */
function limbGeo(r0: number, r1: number, bulge: number): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [new THREE.Vector2(0, -0.02)];
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    pts.push(new THREE.Vector2(lerp(r0, r1, t) + Math.sin(t * Math.PI) * bulge, t));
  }
  return new THREE.LatheGeometry(pts, 12);
}

function skiGeo(): THREE.BufferGeometry {
  const L = 1.82, n = 22, pos: number[] = [], idx: number[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n; // 0 = tip (forward, -z)
    const z = -L * 0.54 + t * L;
    const tip = Math.pow(sat((0.17 - t) / 0.17), 2) * 0.17 + Math.pow(sat((t - 0.94) / 0.06), 2) * 0.03;
    const round = Math.sqrt(sat(t / 0.075)) * Math.sqrt(sat((1.012 - t) / 0.03));
    const w = (0.056 + 0.016 * Math.pow(Math.abs(t - 0.52) * 2, 2)) * Math.min(1, round);
    pos.push(-w, tip, z, w, tip, z, -w, tip + 0.022, z, w, tip + 0.022, z);
    if (i < n) {
      const a = i * 4, b = a + 4;
      idx.push(a + 2, b + 2, a + 3, a + 3, b + 2, b + 3, a, a + 1, b, a + 1, b + 1, b, a, b, a + 2, a + 2, b, b + 2, a + 1, a + 3, b + 1, a + 3, b + 3, b + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  const flat = g.toNonIndexed();
  flat.computeVertexNormals();
  return flat;
}

interface Limb { a: THREE.Mesh; b: THREE.Mesh; joint: THREE.Mesh; la: number; lb: number }

/**
 * Fully procedural rider. Every pose comes from the physics state through IK: lean from lateral g,
 * flexion from load, counter-rotation from skids. Nothing is keyframed, so it always matches the feel.
 */
export class SkierRig {
  readonly root = new THREE.Group();
  private body = new THREE.Group();
  private skiL: THREE.Mesh; private skiR: THREE.Mesh;
  private bootL: THREE.Group; private bootR: THREE.Group;
  private legL: Limb; private legR: Limb; private armL: Limb; private armR: Limb;
  private hips: THREE.Mesh; private torso: THREE.Group; private head: THREE.Group;
  private poleL: THREE.Group; private poleR: THREE.Group;
  private gloveL: THREE.Mesh; private gloveR: THREE.Mesh;
  readonly lampPos = V(); readonly lampDir = V(0, 0, -1);
  readonly chest = V();
  readonly bootWorld = [V(), V()];

  // Smoothed pose parameters.
  private lean = 0; private hip = 0.86; private hipV = 0; private skid = 0; private tuck = 0; private air = 0;
  private look = 0; private wob = 0; private plant = [0, 0]; private lastSign = 0; private split = 0; private brace = 0; private grab = 0; private fore = 0;

  constructor() {
    const std = (c: number, r = 0.82, o: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: 0, ...o });
    const jacket = std(0xe2391a, 0.78, { emissive: 0x330804 });
    const accent = std(0xf3b23c, 0.8, { emissive: 0x2a1a04 });
    const pants = std(0x1b2438, 0.86);
    const dark = std(0x10141d, 0.6);
    const shell = std(0xe9edf2, 0.38);
    const goggle = std(0x1b6f66, 0.12, { emissive: 0x0b5a45, emissiveIntensity: 0.9 });
    const ski = std(0x16b3a2, 0.4, { emissive: 0x02221e });
    const metal = std(0x9aa7b8, 0.35);
    const mesh = (g: THREE.BufferGeometry, m: THREE.Material, parent: THREE.Object3D) => {
      const o = new THREE.Mesh(g, m);
      o.castShadow = true;
      o.receiveShadow = true;
      parent.add(o);
      return o;
    };
    const B = this.body;
    this.root.add(B);
    const sg = skiGeo();
    this.skiL = mesh(sg, ski, B); this.skiR = mesh(sg, ski, B);
    const boot = () => {
      const g = new THREE.Group();
      const foot = mesh(new THREE.CapsuleGeometry(0.062, 0.2, 4, 10).rotateX(Math.PI / 2), dark, g);
      foot.position.set(0, 0.085, -0.03);
      foot.scale.set(0.92, 1, 1);
      const cuff = mesh(new THREE.CylinderGeometry(0.075, 0.066, 0.25, 12), shell, g);
      cuff.position.set(0, 0.215, 0.005);
      cuff.rotation.x = -0.24;
      const bind = mesh(new THREE.BoxGeometry(0.09, 0.03, 0.4), metal, g);
      bind.position.set(0, 0.035, -0.02);
      B.add(g);
      return g;
    };
    this.bootL = boot(); this.bootR = boot();
    const limb = (ra: number, rb: number, rc: number, la: number, lb: number, ma: THREE.Material, mb: THREE.Material, bulge: number): Limb => ({
      a: mesh(limbGeo(ra, rb, bulge), ma, B), b: mesh(limbGeo(rb, rc, bulge), mb, B), joint: mesh(new THREE.SphereGeometry(rb * 1.06, 12, 10), ma, B), la, lb,
    });
    this.legL = limb(0.105, 0.082, 0.085, 0.45, 0.44, pants, pants, 0.012);
    this.legR = limb(0.105, 0.082, 0.085, 0.45, 0.44, pants, pants, 0.012);
    this.armL = limb(0.07, 0.056, 0.05, 0.3, 0.29, jacket, jacket, 0.008);
    this.armR = limb(0.07, 0.056, 0.05, 0.3, 0.29, jacket, jacket, 0.008);
    this.hips = mesh(new THREE.SphereGeometry(0.19, 18, 14), pants, B);
    this.hips.scale.set(1.04, 0.9, 0.9);

    // Torso: lathe silhouette squashed front-to-back.
    this.torso = new THREE.Group();
    B.add(this.torso);
    const prof = [[0.0, -0.06], [0.168, -0.05], [0.176, 0.02], [0.166, 0.12], [0.176, 0.25], [0.196, 0.36], [0.186, 0.45], [0.13, 0.515], [0.075, 0.55], [0.07, 0.6]].map(([x, y]) => new THREE.Vector2(x, y));
    const t = mesh(new THREE.LatheGeometry(prof, 20), jacket, this.torso);
    t.scale.set(1.08, 1, 0.76);
    const hem = mesh(new THREE.TorusGeometry(0.17, 0.017, 8, 22).rotateX(Math.PI / 2), accent, this.torso);
    hem.scale.set(1.08, 1, 0.78);
    hem.position.y = -0.03;
    for (const s of [-1, 1]) {
      const sh = mesh(new THREE.SphereGeometry(0.083, 14, 10), jacket, this.torso);
      sh.position.set(s * 0.178, 0.425, 0);
    }
    const pack = mesh(new THREE.CapsuleGeometry(0.115, 0.2, 5, 14), accent, this.torso);
    pack.position.set(0, 0.25, 0.185);
    pack.scale.set(1.1, 1, 0.72);
    const lid = mesh(new THREE.CapsuleGeometry(0.07, 0.12, 4, 10).rotateZ(Math.PI / 2), dark, this.torso);
    lid.position.set(0, 0.42, 0.18);
    const shovel = mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.42, 6), metal, this.torso);
    shovel.position.set(0.09, 0.3, 0.27);
    for (const s of [-1, 1]) {
      const strap = mesh(new THREE.TorusGeometry(0.155, 0.014, 6, 16, Math.PI * 1.1).rotateY(Math.PI / 2), dark, this.torso);
      strap.position.set(s * 0.1, 0.32, 0.01);
      strap.rotation.x = -0.45;
    }

    this.head = new THREE.Group();
    B.add(this.head);
    const skull = mesh(new THREE.SphereGeometry(0.128, 20, 16), shell, this.head);
    skull.scale.set(0.93, 1.02, 1.08);
    const chin = mesh(new THREE.SphereGeometry(0.085, 14, 10), dark, this.head);
    chin.position.set(0, -0.078, -0.03);
    const g1 = mesh(new THREE.SphereGeometry(0.118, 18, 10, 0, Math.PI, Math.PI * 0.36, Math.PI * 0.27).rotateY(Math.PI), goggle, this.head);
    g1.position.set(0, -0.012, -0.03);
    g1.scale.set(0.96, 1, 1);
    const strapH = mesh(new THREE.TorusGeometry(0.128, 0.013, 6, 24).rotateX(Math.PI / 2), dark, this.head);
    strapH.scale.set(0.94, 1, 1.07);
    const lamp = mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.03, 10).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(3.4, 2.6, 1.6) }), this.head);
    lamp.position.set(0, 0.07, -0.128);
    lamp.castShadow = false;

    const pole = () => {
      const g = new THREE.Group();
      const s = mesh(new THREE.CylinderGeometry(0.009, 0.0065, 1.08, 6), metal, g);
      s.position.y = -0.48;
      const b = mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.012, 10), accent, g);
      b.position.y = -0.94;
      const h = mesh(new THREE.CylinderGeometry(0.017, 0.015, 0.13, 8), dark, g);
      h.position.y = 0.02;
      B.add(g);
      return g;
    };
    this.poleL = pole(); this.poleR = pole();
    this.gloveL = mesh(new THREE.SphereGeometry(0.057, 12, 10), dark, B);
    this.gloveR = mesh(new THREE.SphereGeometry(0.057, 12, 10), dark, B);
  }

  /** From inside the helmet you still see your own hands and skis. */
  setFirstPerson(on: boolean) { this.head.visible = this.torso.visible = this.hips.visible = !on; }

  reset() { this.lean = this.skid = this.tuck = this.air = this.wob = this.grab = this.split = this.fore = 0; this.hip = 0.86; this.hipV = 0; }

  private static seg(m: THREE.Mesh, a: THREE.Vector3, b: THREE.Vector3) {
    const d = V().subVectors(b, a);
    const l = d.length() || 1e-3;
    m.position.copy(a);
    m.quaternion.setFromUnitVectors(UP, d.multiplyScalar(1 / l));
    m.scale.set(1, l, 1);
  }

  /** Two-bone IK with a pole direction. Overreach straightens the limb instead of popping. */
  private static ik(l: Limb, a: THREE.Vector3, c: THREE.Vector3, pole: THREE.Vector3) {
    const d = V().subVectors(c, a);
    const len = clamp(d.length(), 0.12, (l.la + l.lb) * 0.999);
    d.normalize();
    const x = (l.la * l.la - l.lb * l.lb + len * len) / (2 * len);
    const h = Math.sqrt(Math.max(0, l.la * l.la - x * x));
    const p = pole.clone().addScaledVector(d, -pole.dot(d)).normalize();
    const j = a.clone().addScaledVector(d, x).addScaledVector(p, h);
    const e = a.clone().addScaledVector(d, len);
    SkierRig.seg(l.a, a, j);
    SkierRig.seg(l.b, j, e);
    l.joint.position.copy(j);
    return e;
  }

  update(s: SkierSim, px: number, py: number, pz: number, dt: number, time: number) {
    const fast = sat(s.speed / 20);
    const airborne = !s.grounded && s.airTime > 0.05 && !s.tumble;
    const tumbling = s.tumble > 0;
    // --- Pose targets.
    this.air = damp(this.air, airborne ? 1 : 0, airborne ? 7 : 14, dt);
    this.lean = damp(this.lean, clamp(Math.atan(s.latG * 0.9) * 0.92, -1.05, 1.05), 13, dt);
    this.tuck = damp(this.tuck, s.tuck, 7, dt);
    this.wob = damp(this.wob, s.wobble, 9, dt);
    this.grab = damp(this.grab, s.grabbing ? 1 : 0, 10, dt);
    this.fore = damp(this.fore, clamp((s.load - 1) * 0.16, -0.12, 0.3), 9, dt);
    const skidT = s.brake * s.skidSide * smooth(0.5, 6, s.speed) * lerp(1.05, 0.55, Math.abs(s.steer));
    this.skid = damp(this.skid, skidT, 9, dt);
    this.look = damp(this.look, clamp(s.steer * 0.55 + (airborne ? s.spinRate * 0.12 : 0), -0.8, 0.8), 8, dt);
    this.brace = damp(this.brace, airborne ? 1 - sat(s.landIn / 0.4) : 0, 10, dt);

    // Legs are a damped spring driven by load: compressions sink, releases rebound.
    let target = 0.855 - 0.07 * fast - 0.24 * this.tuck - 0.27 * s.crouch - clamp((s.load - 1) * 0.13, -0.05, 0.34) - 0.05 * Math.abs(this.lean) - 0.16 * s.brake;
    if (airborne) target = lerp(0.68, 0.84, this.brace) - 0.22 * this.grab - (Math.abs(s.flipRate) > 2 ? 0.14 : 0);
    if (tumbling) target = 0.6;
    this.hipV += ((target - this.hip) * 190 - this.hipV * 20) * dt;
    this.hip = clamp(this.hip + this.hipV * dt, 0.42, 0.93);

    // --- Root frame: heading on the smoothed surface plane, plus tricks around the body centre.
    const n = V(s.nx, s.ny, s.nz);
    const yaw = s.heading + (airborne ? s.spin : 0) + this.skid;
    const f = V(Math.sin(yaw), 0, -Math.cos(yaw));
    f.addScaledVector(n, -f.dot(n)).normalize();
    const right = V().crossVectors(f, n);
    const m = new THREE.Matrix4().makeBasis(right, n, f.clone().negate());
    this.root.position.set(px, py, pz);
    this.root.quaternion.setFromRotationMatrix(m);
    const B = this.body;
    B.position.set(0, 0, 0);
    B.quaternion.identity();
    const pivot = 0.78;
    if (airborne || tumbling) {
      const q = new THREE.Quaternion();
      if (tumbling) q.setFromEuler(new THREE.Euler(-s.tumbleSpin * 1.0, s.tumbleSpin * 0.33, s.tumbleSpin * 0.21));
      else q.setFromAxisAngle(V(1, 0, 0), -s.flip);
      const c = V(0, pivot, 0);
      B.quaternion.copy(q);
      B.position.copy(c).sub(c.clone().applyQuaternion(q));
      if (tumbling) B.position.y -= 0.32 * smooth(0, 0.25, s.tumble);
    }

    // --- Local skeleton. Facing -z, up +y, right +x; lean right is positive.
    const w1 = Math.sin(time * 15) * this.wob, w2 = Math.cos(time * 11.3) * this.wob;
    const phi = this.lean + w1 * 0.16;
    const Lx = Math.sin(phi), Ly = Math.cos(phi);
    const al = Math.abs(phi);
    const stance = lerp(0.135, 0.2, sat(al * 1.2)) + 0.05 * this.air + 0.04 * s.brake;
    const inside = phi > 0 ? 1 : -1;
    const lead = 0.13 * sat(al * 1.6);
    const chatter = s.grounded && !tumbling ? (Math.sin(time * 57) * 0.006 + Math.sin(time * 91) * 0.004) * fast * (1 - s.surf.powder * 0.7) : 0;

    // Deep snow swallows the skis a little; edges dig in under load.
    const sink = s.grounded ? -0.05 * s.surf.powder - 0.02 * s.edge : 0;
    const roll = -phi * 1.02;
    this.split = damp(this.split, airborne && !s.grabbing ? 0.12 * Math.sin(time * 2.1) : 0, 4, dt);
    const feet = [-1, 1].map((side) => {
      const p = V(side * stance + Lx * 0.03, sink + chatter + 0.012, side === inside ? -lead * 0.6 : lead * 0.4);
      if (this.air > 0.01) {
        p.y += this.air * (0.05 + 0.11 * this.grab) * (1 - this.brace);
        p.z += side * this.split * this.air;
      }
      return p;
    });
    const pitchAir = this.air * (1 - this.brace) * (0.12 + 0.12 * Math.sin(time * 1.7));
    [this.skiL, this.skiR].forEach((k, i) => {
      const side = i ? 1 : -1;
      k.position.copy(feet[i]);
      k.rotation.set(pitchAir + this.grab * 0.2, side * (-0.03 - 0.05 * this.wob) + this.wob * w2 * 0.05, roll, 'YXZ');
    });
    [this.bootL, this.bootR].forEach((k, i) => {
      const src = i ? this.skiR : this.skiL;
      k.position.copy(src.position).add(V(0, 0.02, 0).applyQuaternion(src.quaternion));
      k.quaternion.copy(src.quaternion);
    });

    const back = 0.10 + 0.16 * this.tuck + 0.12 * s.crouch - this.fore * 0.2;
    const hip = V(Lx * this.hip * 0.98, Ly * this.hip + 0.02, back);
    this.hips.position.copy(hip);
    this.hips.rotation.set(0, -this.skid * 0.4, -phi * 0.7);
    const ankle = (i: number) => V(0, 0.29, 0.015).applyQuaternion((i ? this.bootR : this.bootL).quaternion).add((i ? this.bootR : this.bootL).position);
    [this.legL, this.legR].forEach((leg, i) => {
      const side = i ? 1 : -1;
      const h = hip.clone().add(V(side * 0.095 * Ly, -0.05 - side * 0.095 * Lx * 0.7, 0));
      SkierRig.ik(leg, h, ankle(i), V(Lx * 0.55 + side * 0.10, 0.12, -1));
    });

    // Upper body stays quieter than the legs and keeps facing the fall line.
    const phiT = phi * 0.42 + w2 * 0.12;
    const fold = 0.42 + 0.12 * fast + 0.62 * this.tuck + 0.34 * s.crouch + this.fore + 0.12 * this.air + 0.3 * this.grab - (tumbling ? -0.4 : 0);
    const twist = -this.skid * 0.72 - phi * 0.24 - this.look * 0.1;
    this.torso.position.copy(hip).add(V(0, 0.07, 0));
    this.torso.quaternion.setFromEuler(new THREE.Euler(-fold, twist, -phiT, 'ZYX'));
    const T = (x: number, y: number, z: number) => V(x, y, z).applyQuaternion(this.torso.quaternion).add(this.torso.position);
    const neck = T(0, 0.6, -0.015);
    this.head.position.copy(neck).add(V(0, 0.09, -0.045 - 0.03 * this.tuck));
    this.head.rotation.set(-0.06 + 0.04 * this.tuck - (airborne ? 0.2 * this.brace : 0), twist * 0.35 - this.look, -phi * 0.24, 'YXZ');

    // --- Arms: hands forward and low; outside pole plants as edges change.
    const sg = s.steer > 0.35 ? 1 : s.steer < -0.35 ? -1 : 0;
    if (sg && sg !== this.lastSign && s.grounded && s.speed > 5) this.plant[sg > 0 ? 1 : 0] = 1;
    if (sg) this.lastSign = sg;
    [this.armL, this.armR].forEach((arm, i) => {
      const side = i ? 1 : -1;
      const pl = (this.plant[i] = Math.max(0, this.plant[i] - dt * 3.2));
      const plant = Math.sin(pl * Math.PI);
      const sh = T(side * 0.19, 0.425, 0);
      const flap = Math.sin(time * 5.2 + i * 2.2) * 0.04 * this.air;
      let hand = T(side * (0.38 - 0.16 * this.tuck + 0.2 * this.air), 0.13 + 0.10 * this.air + flap, -0.40 - 0.1 * this.tuck);
      hand.add(V(side * al * 0.09, (side === inside ? 0.07 : -0.05) * al * 1.4 + Math.abs(w1) * 0.2, side === inside ? -0.05 * al : 0.04 * al));
      hand.add(V(side * 0.03, -0.08 * plant, -0.2 * plant));
      if (this.wob > 0.02) hand.add(V(side * 0.16 * this.wob, 0.28 * this.wob * (i ? w1 + 0.6 : 0.6 - w1), 0));
      if (this.grab > 0.01 && i === 1) {
        // Safety: right hand reaches the outside edge behind the boot.
        const g = this.skiR.position.clone().add(V(0.05, 0.05, 0.12));
        hand.lerp(g, this.grab);
      }
      if (this.grab > 0.01 && i === 0) hand.lerp(T(-0.62, 0.5, 0.05), this.grab * 0.8);
      hand = SkierRig.ik(arm, sh, hand, V(side * 0.75, -0.55, 0.62));
      const glove = i ? this.gloveR : this.gloveL;
      glove.position.copy(hand);
      const pole = i ? this.poleR : this.poleL;
      pole.position.copy(hand);
      const tail = V(side * (0.16 + 0.22 * this.air), lerp(-0.72, -0.12, this.tuck), lerp(0.72, 1.0, this.tuck));
      tail.lerp(V(side * 0.12, -1, -0.28), plant * 0.95).normalize();
      pole.quaternion.setFromUnitVectors(V(0, -1, 0), tail);
    });

    this.root.updateMatrixWorld(true);
    this.lampPos.set(0, 0.08, -0.2).applyMatrix4(this.head.matrixWorld);
    this.lampDir.set(0, -0.16, -1).transformDirection(this.head.matrixWorld);
    this.chest.set(0, 0.35, 0).applyMatrix4(this.torso.matrixWorld);
    this.bootWorld[0].setFromMatrixPosition(this.skiL.matrixWorld);
    this.bootWorld[1].setFromMatrixPosition(this.skiR.matrixWorld);
  }
}
