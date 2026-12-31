import { Bone, Matrix4, Quaternion, Skeleton, SkinnedMesh, Vector3 } from 'three';
import type { Disposer } from '../../../core/Disposer.ts';
import { clamp, damp, lerp, smoothstep } from '../../../core/math.ts';
import type { SimSnapshot } from '../../../player/PlayerSim.ts';
import type { SkierPose } from '../../../player/SkierPose.ts';
import type { Heightfield } from '../../../world/Heightfield.ts';
import type { Uniforms } from '../Lighting.ts';
import { B, bindPositions, BONES, buildSkierGeometry, D } from './anatomy.ts';
import { skierMaterial, type SkierUniforms } from './material.ts';

const UP = new Vector3(0, 1, 0);
const FWD = new Vector3(0, 0, -1);
const X = new Vector3(1, 0, 0);
/** Height of the point the body turns around in a flip. */
const COM = 0.92;
/** Points along a ski, metres ahead of the boot, that must all rest on the snow. */
const SOLE = [-0.74, -0.4, 0, 0.42, 0.78];

/**
 * The hero: a sculpted, skinned skier posed by inverse kinematics every frame. Hips and torso follow the pose; legs reach
 * whatever the skis stand on; hands, poles, jacket hem, pack and scarf carry their own inertia.
 */
export class Skier {
  /** Headlamp brightness 0..1; the view turns it on as the forest closes in. */
  lamp = 0;
  /** The snow the skis are laid on. */
  ground: Heightfield | null = null;
  readonly mesh: SkinnedMesh;
  readonly uniforms: SkierUniforms;
  /** World-space ski midpoints, where spray leaves. */
  readonly feet = [new Vector3(), new Vector3()];
  /** Where each ski lets go of its groove: the tail when it runs straight, underfoot when it is sideways. */
  readonly marks = [new Vector3(), new Vector3()];
  readonly hands = [new Vector3(), new Vector3()];
  readonly mouth = new Vector3();
  private readonly bones: Bone[] = [];
  private readonly root = new Matrix4();
  private readonly up = new Vector3(0, 1, 0);
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly q2 = new Quaternion();
  private readonly v = Array.from({ length: 24 }, () => new Vector3());
  private readonly tails = [new Vector3(0, -0.4, 1), new Vector3(0, -0.4, 1), new Vector3(0, -0.4, 1)];
  private readonly rootInv = new Matrix4();
  private readonly rootQ = new Quaternion();
  private readonly flat = new Quaternion();
  private readonly spot = new Vector3();
  private readonly g = { h: 0, nx: 0, ny: 1, nz: 0, surface: 0 };
  /** 0 in the air, 1 with both skis laid on the slope. */
  private contact = 1;
  private heading = 0;
  private depth = 0;
  private hem = 0;
  private hemVel = 0;
  private pack = 0;
  private packVel = 0;
  private lastVy = 0;
  private time = 0;
  private snow = 0.12;

  constructor(globals: Uniforms, d: Disposer) {
    const g = d.add(buildSkierGeometry());
    const { material, uniforms } = skierMaterial(globals);
    this.uniforms = uniforms;
    this.mesh = new SkinnedMesh(g, d.add(material));
    const at = bindPositions();
    const inverse: Matrix4[] = [];
    for (let i = 0; i < BONES; i++) {
      const b = new Bone();
      b.matrixAutoUpdate = false;
      this.bones.push(b);
      inverse.push(new Matrix4().makeTranslation(-at[i].x, -at[i].y, -at[i].z));
    }
    // Bones hold matrices in skier space and stay out of the scene graph; the mesh matrix places the figure.
    const skeleton = d.add(new Skeleton(this.bones, inverse));
    this.mesh.bindMode = 'detached';
    this.mesh.bind(skeleton, new Matrix4());
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.castShadow = true;
    this.mesh.renderOrder = -1;
  }

  /** Snow thrown over the skier: landings, crashes, deep powder. */
  dust(amount: number): void {
    this.snow = Math.min(0.85, this.snow + amount);
  }

  /** Places a bone: its -y axis runs along `down`, its -z axis leans toward `front`. */
  private set(bone: number, at: Vector3, down: Vector3, front: Vector3, stretch = 1): void {
    const y = this.v[20].copy(down).negate().normalize();
    const z = this.v[21].copy(front).negate();
    z.addScaledVector(y, -z.dot(y));
    if (z.lengthSq() < 1e-6) z.set(0, 0, 1).addScaledVector(y, -y.z);
    z.normalize();
    const x = this.v[22].crossVectors(y, z);
    this.bones[bone].matrixWorld.makeBasis(x, y, z.multiplyScalar(stretch)).setPosition(at);
  }

  private setQ(bone: number, at: Vector3, q: Quaternion): void {
    this.bones[bone].matrixWorld.makeRotationFromQuaternion(q).setPosition(at);
  }

  /** Middle joint of a two-bone limb, bent toward `hint`. Pulls `end` in when it is out of reach. */
  private joint(a: Vector3, end: Vector3, la: number, lb: number, hint: Vector3, out: Vector3): Vector3 {
    const dir = this.v[23].subVectors(end, a);
    const len = dir.length();
    const d = clamp(len, Math.abs(la - lb) + 0.05, la + lb - 0.004);
    dir.multiplyScalar(1 / Math.max(1e-4, len));
    if (d !== len) end.copy(a).addScaledVector(dir, d);
    const x = (la * la - lb * lb + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, la * la - x * x));
    out.copy(hint).addScaledVector(dir, -hint.dot(dir)).normalize().multiplyScalar(h);
    return out.add(a).addScaledVector(dir, x);
  }

  /** Hinge pair: both long bones plus the blended joint bone between them. */
  private limb(ids: readonly [number, number, number], a: Vector3, mid: Vector3, end: Vector3, front: Vector3): void {
    const d1 = this.v[17].subVectors(mid, a).normalize();
    const d2 = this.v[18].subVectors(end, mid).normalize();
    this.set(ids[0], a, d1, front);
    this.set(ids[2], mid, d2, front);
    const half = this.v[19].addVectors(d1, d2);
    // Keep volume at a deep bend: the joint grows as the limbs fold.
    const fold = clamp(1 - half.length() / 2, 0, 0.5);
    this.set(ids[1], mid, half.normalize(), front, 1 + fold * 0.75);
  }

  apply(s: SimSnapshot, p: SkierPose, dt: number, instant = false): void {
    this.time += dt;
    this.place(s, p, dt, instant);
    const down = s.grounded && !s.crashed ? 1 : 0;
    this.contact = instant ? down : lerp(this.contact, down, damp(dt, down ? 0.025 : 0.04));
    // Powder takes the ski to its edges, never over its top sheet.
    this.depth = lerp(this.depth, s.surface === 1 ? -0.012 : 0.004, instant ? 1 : damp(dt, 0.15));
    this.solve(s, p);
    this.cloth(s, p, dt, instant);
    this.snow = lerp(this.snow, s.surface === 1 && s.grounded ? 0.2 : 0.06, damp(dt, 5));
    const u = this.uniforms.uSkier.value;
    u.x = this.snow;
    const beat = (this.time * 0.8) % 1;
    u.y = 0.7 + 3.4 * Math.exp(-beat * 7) + 1.6 * Math.exp(-Math.abs(beat - 0.18) * 22);
    u.z = this.lamp;
    u.w = smoothstep(0.35, 1, s.flow);
  }

  private place(s: SimSnapshot, p: SkierPose, dt: number, instant: boolean): void {
    // Stand between the slope normal and vertical; in the air stay level, then meet the landing slope.
    const target = this.v[0];
    const meet = s.grounded || s.crashed ? 1 : smoothstep(0.42, 0.1, s.predictedAir - s.airtime) * smoothstep(0.1, 0.3, s.airtime);
    target.set(s.nx * meet + this.up.x * 0.5 * (1 - meet), s.ny + 0.42 + 0.3 * (1 - meet), s.nz * meet + this.up.z * 0.5 * (1 - meet)).normalize();
    if (instant) this.up.copy(target);
    else this.up.lerp(target, damp(dt, s.grounded ? 0.055 : 0.2)).normalize();
    const yaw = s.heading + s.yawOffset;
    const fwd = this.v[1].set(Math.sin(yaw), 0, -Math.cos(yaw));
    this.heading = yaw;
    fwd.addScaledVector(this.up, -fwd.dot(this.up)).normalize();
    const right = this.v[2].crossVectors(fwd, this.up);
    this.root.makeBasis(right, this.up, fwd.negate());
    this.root.setPosition(s.x, s.y, s.z);
    const spin = s.flipAngle > 0 ? s.flipAngle : -p.tumble;
    if (Math.abs(spin) > 0.001) {
      const com = s.flipAngle > 0 ? COM : lerp(0.75, 0.5, Math.sin(clamp(p.tumble / 6.28, 0, 1) * Math.PI));
      this.root.multiply(this.m.makeTranslation(0, com, 0)).multiply(this.m.makeRotationX(spin)).multiply(this.m.makeTranslation(0, -com, 0));
    }
    this.rootInv.copy(this.root).invert();
    this.rootQ.setFromRotationMatrix(this.root).invert();
    this.mesh.matrix.copy(this.root);
    this.mesh.matrixWorldNeedsUpdate = true;
  }

  private solve(s: SimSnapshot, p: SkierPose): void {
    const [hip, chest, foot, knee, shoulder, hand, hint, front, tmp, sideV] = this.v;
    const lean = p.lean + p.wobble * 0.12;
    const sl = Math.sin(lean);
    const cl = Math.cos(lean);
    const breathe = p.breath * 0.007;
    // In the air the body stays put and the feet come up.
    hip.set(sl * p.hipHeight, cl * p.hipHeight + p.lift * 0.75 + breathe, p.hipBack);
    const roll = lean + p.angulate;

    const turn = (yaw: number, pitch: number, tilt: number, out: Quaternion): Quaternion => {
      // Tilt with the body, twist over the hips, then fold forward.
      out.setFromAxisAngle(FWD, tilt);
      out.multiply(this.q2.setFromAxisAngle(UP, -yaw));
      return out.multiply(this.q2.setFromAxisAngle(X, -pitch));
    };
    // Hips square to the skis, shoulders to the fall line, the fold shared along the spine.
    const at = chest.copy(hip);
    this.setQ(B.pelvis, at, turn(p.twist * 0.25, p.pitch * 0.42, lerp(lean, roll, 0.2), this.q));
    sideV.set(D.hipX, 0, 0).applyQuaternion(this.q);
    at.add(tmp.set(0, D.spine - D.hip, 0).applyQuaternion(this.q));
    this.setQ(B.spine, at, turn(p.twist * 0.6, p.pitch * 0.8, lerp(lean, roll, 0.7), this.q));
    at.add(tmp.set(0, D.chest - D.spine, 0).applyQuaternion(this.q));
    const chestQ = turn(p.twist, p.pitch * 1.06, roll, this.q);
    this.setQ(B.chest, at, chestQ);
    this.setQ(B.pack, tmp.set(0, -0.05, 0.12).applyQuaternion(chestQ).add(at), this.q2.setFromAxisAngle(X, this.pack).premultiply(chestQ));

    // Head: level against the lean, eyes on the line.
    const neck = tmp.set(0, D.head - D.chest, 0).applyQuaternion(chestQ).add(at);
    const headQ = this.q2.setFromAxisAngle(FWD, roll * 0.35);
    headQ.multiply(new Quaternion().setFromAxisAngle(UP, -(p.twist * 0.3 + p.look)));
    headQ.multiply(new Quaternion().setFromAxisAngle(X, -(p.pitch * 0.2 + 0.05) + p.nod - (p.tuck > 0 ? 0.02 : 0)));
    this.setQ(B.head, neck, headQ);
    this.mouth.set(0, 0.08, -0.16).applyQuaternion(headQ).add(neck).applyMatrix4(this.root);

    this.legs(s, p, hip, sideV.clone(), lean, foot, knee, hint, front);
    this.arms(s, p, at.clone(), chestQ.clone(), lean, shoulder, hand, hint, front, knee);
  }

  /**
   * Lays one ski on the real slope: pitch from the snow under tip and tail, roll from the surface normal, then the edge angle.
   * The body stands nearer vertical than the slope, so the skis cannot simply share its frame. In and out in skier space.
   */
  private lay(at: Vector3, q: Quaternion, splay: number, edge: number, rise: number): void {
    const hf = this.ground;
    const k = this.contact;
    if (!hf || k < 0.01) return;
    const p = this.spot.copy(at).applyMatrix4(this.root);
    const hx = Math.sin(this.heading + splay);
    const hz = -Math.cos(this.heading + splay);
    hf.sample(p.x, p.z, this.g);
    const slope = (hf.heightAt(p.x + hx * 0.75, p.z + hz * 0.75) - hf.heightAt(p.x - hx * 0.75, p.z - hz * 0.75)) / 1.5;
    let high = -Infinity;
    let mean = 0;
    for (const t of SOLE) {
      const h = hf.heightAt(p.x + hx * t, p.z + hz * t) - slope * t;
      high = Math.max(high, h);
      mean += h / SOLE.length;
    }
    const y = lerp(mean, high, 0.75) + rise + this.depth;
    const f = this.v[14].set(hx, slope, hz).normalize();
    const n = this.v[13].set(this.g.nx, this.g.ny, this.g.nz);
    n.addScaledVector(f, -n.dot(f)).normalize();
    const r = this.v[12].crossVectors(f, n);
    const flat = this.flat.setFromRotationMatrix(this.m.makeBasis(r, n, f.negate()));
    flat.multiply(this.q2.setFromAxisAngle(FWD, -edge)).premultiply(this.rootQ);
    q.slerp(flat, k);
    // Only a foot that is near the snow reaches for it; a jumping skier takes the skis along.
    p.y += clamp(y - p.y, -0.3, 0.3);
    at.lerp(p.applyMatrix4(this.rootInv), k);
  }

  private legs(s: SimSnapshot, p: SkierPose, hip: Vector3, side: Vector3, lean: number, foot: Vector3, knee: Vector3, hint: Vector3, front: Vector3): void {
    const sl = Math.sin(lean);
    const edge = -lean * 1.04;
    for (const i of [0, 1]) {
      const d = i === 0 ? -1 : 1;
      const inside = Math.max(0, d * p.stagger);
      const stance = 0.175 + Math.abs(lean) * 0.06 + p.lift * 0.1;
      const sx = d * stance - sl * 0.02;
      const sz = 0.02 - inside * 0.15 + (p.grab > 0 ? d * -0.05 * p.grab : 0);
      // Roll about the loaded edge, not the middle, so the ski never sinks into the snow.
      const rise = Math.abs(Math.sin(edge)) * 0.052;
      const sy = p.lift + rise - 0.012 * Math.abs(p.stagger) + (p.grab > 0 && i === 1 ? 0.05 * p.grab : 0);
      const yaw = -d * p.splay + (p.grab > 0 ? d * -0.16 * p.grab : 0);
      const pitch = p.skiPitch * (0.7 + 0.5 * (i === 0 ? 1 : 0.55));
      const q = this.q.setFromAxisAngle(UP, yaw);
      q.multiply(this.q2.setFromAxisAngle(X, pitch));
      q.multiply(this.q2.setFromAxisAngle(FWD, -edge));
      const at = foot.set(sx, sy, sz);
      this.lay(at, q, d * p.splay, edge, rise);
      this.setQ(B.ski[i], at, q);
      const flexed = (bone: number, z: number, angle: number): void => {
        const o = this.v[15].set(0, 0, z).applyQuaternion(q).add(at);
        this.setQ(bone, o, this.q2.setFromAxisAngle(X, angle).premultiply(q));
      };
      flexed(B.tip[i], D.tipHinge, p.flex * 1.25);
      flexed(B.tail[i], D.tailHinge, -p.flex * 0.8);
      this.feet[i].set(0, 0, 0.1).applyQuaternion(q).add(at).applyMatrix4(this.root);
      this.marks[i].set(0, 0, lerp(0.71, 0.1, smoothstep(0.1, 0.6, Math.abs(Math.sin(s.yawOffset))))).applyQuaternion(q).add(at).applyMatrix4(this.root);

      // Boot follows the ski; the cuff leans with the shin.
      const ankle = this.v[14].set(0, D.ankle, 0).applyQuaternion(q).add(at);
      this.setQ(B.boot[i], ankle, q);
      const socket = this.v[13].copy(side).multiplyScalar(d).add(hip);
      hint.set(sl * 0.35 + d * (0.26 + 0.2 * p.lift) * (1 - Math.min(1, Math.abs(sl) * 1.4)), 0.12, -1).normalize();
      const end = this.v[12].copy(ankle);
      this.joint(socket, end, D.thigh, D.shin, hint, knee);
      front.copy(hint);
      this.limb([B.thigh[i], B.knee[i], B.shin[i]], socket, knee, ankle, front);
    }
  }

  private arms(s: SimSnapshot, p: SkierPose, chest: Vector3, q: Quaternion, lean: number, shoulder: Vector3, hand: Vector3, hint: Vector3, front: Vector3, elbow: Vector3): void {
    const t = this.time;
    const air = s.grounded || s.crashed ? 0 : 1;
    for (const i of [0, 1]) {
      const d = i === 0 ? -1 : 1;
      const inner = Math.max(0, d * Math.sign(lean)) * Math.min(1, Math.abs(lean) / 0.7);
      const outer = Math.max(0, -d * Math.sign(lean)) * Math.min(1, Math.abs(lean) / 0.7);
      shoulder.set(d * D.shoulderX, D.shoulder - D.chest, 0).applyQuaternion(q).add(chest);
      // Neutral: hands ahead and apart. Everything else is an offset from there, in skier space.
      const open = p.spread;
      hand.set(d * (0.15 + open * 0.2), -0.31 + open * 0.17, -0.34 + open * 0.05);
      hand.lerp(hint.set(d * -0.035, -0.1, -0.44), p.tuck);
      // Inside hand drives down and forward past the knee; outside hand rides high.
      hand.x += inner * d * 0.06 + outer * d * 0.1;
      hand.y += outer * 0.1 - inner * 0.1;
      hand.z -= inner * 0.05;
      if (!air) {
        // Hands ride the terrain a beat apart, never as a mirrored pair.
        const quiet = smoothstep(4, 22, s.speed) * (1 - p.tuck);
        hand.y += (Math.sin(t * 2.3 + i * 2.6) * 0.028 + Math.sin(t * 7.7 + i * 1.9) * 0.008) * quiet;
        hand.z += Math.sin(t * 2.3 + i * 2.6 + 1.1) * 0.035 * quiet - 0.05 * quiet;
      }
      const plant = p.plant[i];
      hand.y += plant * 0.1;
      hand.z -= plant * 0.12;
      if (p.push !== 0) {
        const back = p.push * 0.5 + 0.5;
        const on = Math.min(1, Math.abs(p.push) * 2 + 0.2);
        hand.lerp(hint.set(d * 0.12, lerp(-0.12, -0.42, back), lerp(-0.42, 0.26, back)), on * 0.9);
      }
      if (air) {
        // Small windmilling keeps balance readable in long airs.
        const w = clamp(s.airtime - 0.15, 0, 1) * (1 - p.grab) * (1 - p.tuck);
        hand.y += Math.sin(t * 6.3 + i * 2.4) * 0.06 * w + 0.06 * w;
        hand.z += Math.cos(t * 6.3 + i * 2.4) * 0.07 * w;
        hand.x += d * 0.05 * w;
      }
      if (p.flail > 0.01) {
        hand.x += d * 0.12 * p.flail;
        hand.y += (0.2 + Math.sin(t * 19 + i * 3.1) * 0.12) * p.flail;
        hand.z += Math.cos(t * 16 + i * 2) * 0.12 * p.flail;
      }
      hand.add(shoulder);
      if (i === 1 && p.grab > 0.001) {
        // Reaches down outside the boot and takes the edge just behind the binding.
        const g = this.v[11].set(0.075, 0.03, 0.17).applyMatrix4(this.bones[B.ski[1]].matrixWorld);
        hand.lerp(g, p.grab);
      } else if (i === 0 && p.grab > 0.001) hand.add(this.v[11].set(-0.24, 0.3, 0.12).multiplyScalar(p.grab));

      hint.set(d * (0.52 + open * 0.5), -0.62 + open * 0.25, 0.55 - p.tuck * 0.35).normalize();
      if (p.tuck > 0.2) hint.set(d * 0.55, -0.85, 0.1).normalize();
      this.joint(shoulder, hand, D.upper, D.fore, hint, elbow);
      front.copy(FWD).applyQuaternion(q).addScaledVector(UP, 0.35).normalize();
      this.limb([B.upper[i], B.elbow[i], B.fore[i]], shoulder, elbow, hand, front);
      const along = this.v[10].subVectors(hand, elbow).normalize();
      this.set(B.hand[i], hand, along, front);
      const grip = this.v[9].copy(hand).addScaledVector(along, D.palm);
      this.hands[i].copy(grip).applyMatrix4(this.root);
      this.pole(p, i, d, grip, inner);
    }
  }

  /** Poles trail in the airflow, swing forward to plant and tuck under the arms. */
  private pole(p: SkierPose, i: number, d: number, grip: Vector3, inner: number): void {
    const dir = this.v[8].set(d * (0.16 + p.spread * 0.16), -0.52, 0.84);
    dir.lerp(this.v[7].set(d * 0.05, -0.02, 1), p.tuck);
    dir.lerp(this.v[7].set(d * 0.12, -0.96, 0.18), clamp(p.plant[i] * 1.1, 0, 1));
    if (p.push !== 0) dir.lerp(this.v[7].set(d * 0.06, -0.8, 0.62 - 0.1 * p.push), 0.9);
    if (inner > 0) dir.y += inner * 0.2;
    dir.y += p.lift * 0.6 + p.flail * 0.35;
    if (p.idle > 0) dir.lerp(this.v[7].set(d * 0.16, -1, 0.05), p.idle * (1 - Math.min(1, Math.abs(p.push) * 3)));
    dir.normalize();
    // Never below the snow the skis are standing on.
    const floor = (grip.y - 0.02) / (D.grip + 0.18);
    if (-dir.y > floor && p.lift < 0.05) {
      dir.y = -Math.max(0.02, floor);
      const h = Math.sqrt(Math.max(0.01, 1 - dir.y * dir.y));
      const l = Math.hypot(dir.x, dir.z) || 1;
      dir.x *= h / l;
      dir.z *= h / l;
    }
    this.set(B.pole[i], grip, dir, this.v[7].set(0, 0.3, -1));
  }

  /** Jacket hem, pack and scarf lag behind the body. */
  private cloth(s: SimSnapshot, p: SkierPose, dt: number, instant: boolean): void {
    const step = Math.min(dt, 1 / 30);
    const wind = smoothstep(2, 34, s.speed);
    const accel = clamp((s.vy - this.lastVy) / Math.max(dt, 0.004), -60, 60);
    this.lastVy = s.vy;
    const flutter = Math.sin(this.time * 23) * 0.5 + Math.sin(this.time * 37 + 1) * 0.3;
    const hemTo = 0.02 + wind * (0.15 + flutter * 0.09) - (s.grounded ? 0 : clamp(s.vy * 0.035, -0.4, 0.2)) - p.tuck * 0.1;
    if (instant) {
      this.hem = hemTo;
      this.pack = 0;
    } else {
      this.hemVel += ((hemTo - this.hem) * 260 - this.hemVel * 15) * step;
      this.hem = clamp(this.hem + this.hemVel * step, -0.1, 0.95);
      this.packVel += (-this.pack * 420 - this.packVel * 16 - accel * 0.35) * step;
      this.pack = clamp(this.pack + this.packVel * step, -0.09, 0.09);
    }
    const pelvis = this.bones[B.pelvis].matrixWorld;
    const q = this.q.setFromRotationMatrix(pelvis);
    this.setQ(B.hem, this.v[0].set(0, 0.03, 0.1).applyMatrix4(pelvis), this.q2.setFromAxisAngle(X, -this.hem).premultiply(q));

    // Scarf: a chain steered by apparent wind in skier space.
    const chest = this.bones[B.chest].matrixWorld;
    const inv = this.m.copy(this.root).invert();
    const flow = this.v[1].set(-s.vx, -s.vy, -s.vz).transformDirection(inv).multiplyScalar(clamp(s.speed / 9, 0, 2.6));
    flow.y -= 0.85;
    flow.x += Math.sin(this.time * 1.3) * 0.25;
    flow.z += 0.18;
    const at = this.v[2].set(-0.045, D.neck - 0.02 - D.chest, D.scarfZ).applyMatrix4(chest);
    const toChest = this.m.copy(chest).invert();
    B.scarf.forEach((bone, i) => {
      const w = this.v[3].copy(flow).normalize();
      const amp = (0.1 + 0.2 * wind) * (0.5 + i * 0.5);
      // It streams off the left shoulder, so from the chase view it never covers the helmet.
      w.x += Math.sin(this.time * (9 + wind * 9) - i * 1.7) * amp - 0.5;
      w.y += Math.sin(this.time * (11 + wind * 11) - i * 1.9 + 1) * amp * 0.7;
      const dir = this.tails[i];
      dir.lerp(w.normalize(), instant ? 1 : damp(dt, 0.045 + i * 0.035)).normalize();
      // Cloth slides over the lid of the pack, never through it.
      const end = this.v[7].copy(at).addScaledVector(dir, D.scarfStep).applyMatrix4(toChest);
      if (Math.abs(end.x) < 0.19 && end.z > 0.02 && end.z < 0.38 && end.y < 0.215) {
        end.y = 0.215;
        dir.copy(end.applyMatrix4(chest)).sub(at).normalize();
      }
      // The cloth runs along +z in the bind pose.
      const z = this.v[4].copy(dir);
      const x = this.v[5].crossVectors(UP, z);
      if (x.lengthSq() < 0.02) x.set(1, 0, 0);
      x.normalize();
      const y = this.v[6].crossVectors(z, x);
      this.bones[bone].matrixWorld.makeBasis(x, y, z).setPosition(at);
      at.addScaledVector(z, D.scarfStep);
    });
  }
}
