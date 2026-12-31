import {
  BoxGeometry, CapsuleGeometry, Group, Matrix4, Mesh, MeshLambertMaterial, Quaternion, SphereGeometry, Vector3, type BufferGeometry, type Material,
} from 'three';
import type { Disposer } from '../core/Disposer.ts';
import { lerp } from '../core/math.ts';
import type { SimSnapshot } from './PlayerSim.ts';
import type { SkierPose } from './SkierPose.ts';

export type SkierPart = 'fabric' | 'shell' | 'lens';
export type SkierMaterial = (color: string, part: SkierPart) => Material;

const UP = new Vector3(0, 1, 0);
const COM = 0.85;

/** Greybox skier: capsule limbs placed by two-bone IK so both skis always reach the snow. */
export class SkierRig {
  readonly root = new Group();
  private readonly flip = new Group();
  private readonly skis: Mesh[] = [];
  private readonly boots: Mesh[] = [];
  private readonly shins: Mesh[] = [];
  private readonly thighs: Mesh[] = [];
  private readonly upper: Mesh[] = [];
  private readonly fore: Mesh[] = [];
  private readonly poles: Mesh[] = [];
  private readonly torso: Mesh;
  private readonly head: Mesh;
  private readonly visor: Mesh;
  private readonly up = new Vector3(0, 1, 0);
  private readonly m = new Matrix4();
  private readonly v = Array.from({ length: 10 }, () => new Vector3());
  private readonly q = new Quaternion();

  /** The flagship view passes its own lit materials; the greybox view uses flat ones. */
  constructor(d: Disposer, make: SkierMaterial = color => new MeshLambertMaterial({ color })) {
    const mat = (color: string, part: SkierPart): Material => d.add(make(color, part));
    const jacket = mat('#1c7bd6', 'fabric');
    const trousers = mat('#f0502a', 'fabric');
    const helmet = mat('#f6c82e', 'shell');
    const dark = mat('#1a2230', 'lens');
    const ski = mat('#e8452c', 'shell');
    const limb = d.add(new CapsuleGeometry(1, 1, 3, 8));
    const box = d.add(new BoxGeometry(1, 1, 1));
    const ball = d.add(new SphereGeometry(1, 12, 8));
    const add = (g: BufferGeometry, m: Material, parent: Group = this.flip): Mesh => {
      const mesh = new Mesh(g, m);
      mesh.castShadow = true;
      parent.add(mesh);
      return mesh;
    };
    for (let i = 0; i < 2; i++) {
      this.skis.push(add(box, ski));
      this.boots.push(add(box, dark));
      this.shins.push(add(limb, trousers));
      this.thighs.push(add(limb, trousers));
      this.upper.push(add(limb, jacket));
      this.fore.push(add(limb, jacket));
      this.poles.push(add(box, dark));
      this.skis[i].scale.set(0.11, 0.035, 1.75);
      this.boots[i].scale.set(0.12, 0.2, 0.3);
    }
    this.torso = add(limb, jacket);
    this.head = add(ball, helmet);
    this.head.scale.setScalar(0.155);
    this.visor = add(box, dark);
    this.visor.scale.set(0.24, 0.1, 0.1);
    this.root.add(this.flip);
  }

  /** Stretches a unit capsule or box between two points. */
  private bone(mesh: Mesh, a: Vector3, b: Vector3, r: number): void {
    const dir = this.v[9].subVectors(b, a);
    const len = Math.max(0.001, dir.length());
    mesh.position.addVectors(a, b).multiplyScalar(0.5);
    mesh.quaternion.setFromUnitVectors(UP, dir.multiplyScalar(1 / len));
    mesh.scale.set(r, len / 3 + r * 0.4, r);
  }

  /** Elbow/knee position for two bones, bent toward `hint`. */
  private joint(a: Vector3, b: Vector3, la: number, lb: number, hint: Vector3, out: Vector3): Vector3 {
    const d = Math.min(a.distanceTo(b), la + lb - 0.002);
    const x = (la * la - lb * lb + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, la * la - x * x));
    const dir = this.v[8].subVectors(b, a).normalize();
    out.copy(hint).addScaledVector(dir, -hint.dot(dir)).normalize().multiplyScalar(h);
    return out.add(a).addScaledVector(dir, x);
  }

  apply(s: SimSnapshot, p: SkierPose, dt: number, instant = false): void {
    // Stand between the slope normal and vertical; in the air hold the last attitude.
    const target = this.v[0];
    if (s.grounded || s.crashed || instant) target.set(s.nx, s.ny + 0.45, s.nz).normalize();
    else target.set(this.up.x * 0.6, 1, this.up.z * 0.6).normalize();
    this.up.lerp(target, instant ? 1 : 1 - Math.exp(-dt / (s.grounded ? 0.06 : 0.35))).normalize();

    const yaw = s.heading + s.yawOffset;
    const fwd = this.v[1].set(Math.sin(yaw), 0, -Math.cos(yaw));
    fwd.addScaledVector(this.up, -fwd.dot(this.up)).normalize();
    const right = this.v[2].crossVectors(fwd, this.up);
    this.m.makeBasis(right, this.up, fwd.negate());
    this.root.quaternion.setFromRotationMatrix(this.m);
    this.root.position.set(s.x, s.y, s.z);

    // Backflip / tumble rotate about the centre of mass.
    const spin = s.flipAngle > 0 ? s.flipAngle : -p.tumble;
    const com = lerp(COM, 0.55, p.tumble > 0.05 && p.tumble < 6.2 ? 1 : 0);
    this.flip.rotation.set(spin, 0, 0);
    this.flip.position.set(0, com - Math.cos(spin) * com, -Math.sin(spin) * com);
    this.limbs(p);
  }

  private limbs(p: SkierPose): void {
    const [hip, chest, neck, foot, knee, shoulder, hand, hint] = this.v;
    const lean = p.lean + p.wobble * 0.12;
    const sl = Math.sin(lean);
    const cl = Math.cos(lean);
    hip.set(sl * p.hipHeight, cl * p.hipHeight, p.hipBack);
    const roll = lean + p.angulate;
    const tp = p.pitch;
    const tw = p.twist;
    const fx = Math.sin(tw) * Math.sin(tp);
    const fz = -Math.cos(tw) * Math.sin(tp);
    const uy = Math.cos(tp);
    const dirX = fx + Math.sin(roll) * uy;
    const dirY = Math.cos(roll) * uy;
    chest.set(hip.x + dirX * 0.5, hip.y + dirY * 0.5, hip.z + fz * 0.5);
    neck.set(hip.x + dirX * 0.7, hip.y + dirY * 0.7 + 0.04, hip.z + fz * 0.68);
    this.bone(this.torso, hip, chest, 0.17);
    this.head.position.copy(neck);
    this.visor.position.set(neck.x + Math.sin(tw) * 0.11, neck.y + 0.01, neck.z - 0.11);
    this.visor.rotation.set(0, -tw, -roll * 0.4);

    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      const inside = Math.max(0, side * p.stagger);
      const stance = 0.17 + Math.abs(p.lean) * 0.08;
      foot.set(side * stance, 0.1, -0.02 - inside * 0.16);
      const skiZ = foot.z - 0.08;
      this.skis[i].position.set(foot.x, 0.03, skiZ);
      this.skis[i].rotation.set(p.skiPitch, 0, -lean * 0.9);
      this.boots[i].position.set(foot.x + sl * 0.08, 0.14, foot.z);
      this.boots[i].rotation.set(p.skiPitch, 0, -lean * 0.7);
      foot.set(foot.x + sl * 0.18, 0.24, foot.z);
      const hipSide = this.v[0].clone();
      hipSide.x += side * 0.1 * cl;
      hipSide.y -= side * 0.1 * sl;
      hint.set(sl * 0.5 + side * 0.1, 0.1, -1).normalize();
      this.joint(hipSide, foot, 0.42, 0.42, hint, knee);
      this.bone(this.thighs[i], hipSide, knee, 0.095);
      this.bone(this.shins[i], knee, foot, 0.075);

      const cs = Math.cos(tw);
      const sn = Math.sin(tw);
      const px = side * 0.22;
      shoulder.set(chest.x + px * cs * Math.cos(roll), chest.y - px * Math.sin(roll), chest.z + px * sn);
      const wide = 0.3 + p.spread * 0.34 - p.tuck * 0.16;
      hand.set(shoulder.x + side * (wide - 0.12), shoulder.y - 0.3 + p.spread * 0.2 + p.tuck * 0.12, shoulder.z - 0.36 - p.tuck * 0.12);
      if (i === 1 && p.grab > 0) hand.lerp(hint.set(0.3, 0.18, 0.1), p.grab * 0.85);
      hint.set(side * 0.9, -0.6, 0.35).normalize();
      this.joint(shoulder, hand, 0.29, 0.28, hint, knee);
      this.bone(this.upper[i], shoulder, knee, 0.065);
      this.bone(this.fore[i], knee, hand, 0.055);

      // Poles trail back from the hands.
      const tail = knee.set(hand.x + side * 0.08, hand.y - 0.42 + p.tuck * 0.36, hand.z + 0.95);
      const pole = this.poles[i];
      this.q.setFromUnitVectors(UP, hint.subVectors(tail, hand).normalize());
      pole.quaternion.copy(this.q);
      pole.position.addVectors(hand, tail).multiplyScalar(0.5);
      pole.scale.set(0.022, 1.08, 0.022);
    }
  }
}
