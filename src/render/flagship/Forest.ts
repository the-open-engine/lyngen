import { DoubleSide, type BufferGeometry, type Frustum, type Object3D, type Scene, type ShaderMaterial, type ShaderMaterialParameters, type Texture, type Vector3 } from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Disposer } from '../../core/Disposer.ts';
import { clamp } from '../../core/math.ts';
import { stream, type Rand } from '../../core/Rng.ts';
import { WORLD } from '../../shaders/common.ts';
import type { WorldData } from '../../world/World.ts';
import { FADE_FRAG, INSTANCE_VERT, PropField, type Prop, type SoftKit } from './Instances.ts';
import { worldMaterial, type Uniforms } from './Lighting.ts';
import { Mesher, MAT } from './meshing.ts';
import { ATLAS } from './textures.ts';

type V3 = [number, number, number];
const LEAF = 6;

const VERT = /* glsl */ `
${INSTANCE_VERT}
uniform float uTime;
uniform vec3 uCam;
uniform float uFull;
uniform float uBirch;
attribute vec4 aTint;
varying vec3 vWp;
varying vec3 vN;
varying vec2 vUv;
varying vec4 vTint;
varying vec3 vInst;
void main() {
  float mat = floor(aTint.w);
  float leaf = step(5.5, mat);
  vec3 w = place(position);
  w = sway(w, position.y, leaf * length(position.xz) * 4.0, uTime);
  vN = turn(normal);
  // A distant trunk never gets thinner than a pixel, so it cannot break into dashes.
  float eye = length(uCam - w);
  float wide = clamp(eye * mix(0.0027, 0.0006, uFull) - 0.006 * iMisc.w, 0.0, mix(0.5, 0.22, uFull));
  // Inside a spruce the stem is hidden, and widening it there would blunt the spire.
  wide *= 1.0 - (1.0 - uBirch) * smoothstep(0.12, 0.30, position.y);
  w += vN * (1.0 - leaf) * wide;
  // A spire keeps about a pixel of width right up to its tip, so it cannot break into loose dots.
  if (leaf > 0.5 && uBirch < 0.5 && uFull < 0.5) {
    vec3 o = place(vec3(0.0, position.y, 0.0));
    vec2 out2 = place(position).xz - o.xz;
    w.xz += out2 / max(length(out2), 1e-4) * eye * 0.0017;
  }
  vWp = w;
  vUv = uv;
  vec3 dir = leaf > 0.5 ? turn(vec3(aTint.x, 0.0, aTint.z) + 1e-4) : aTint.rgb;
  vTint = vec4(dir.x, aTint.y, dir.z, aTint.w);
  // What the widening adds in size it gives back in opacity.
  float slim = mix(0.024, 0.008, smoothstep(0.2, 0.8, position.y)) * iMisc.w;
  if (leaf < 0.5) vTint.y = mix(max(slim / (slim + wide), 0.6), 1.0, uFull);
  vInst = vec3(iMisc.yz, position.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}
`;

const FRAG = /* glsl */ `
${WORLD}
${FADE_FRAG}
uniform sampler2D tLeaf;
uniform float uBirch;
varying vec3 vWp;
varying vec3 vN;
varying vec2 vUv;
varying vec4 vTint;
varying vec3 vInst;
void main() {
  float mat = floor(vTint.w);
  float ao = fract(vTint.w) / 0.98;
  vec3 toCam = uCam - vWp;
  float dist = length(toCam);
  vec3 v = toCam / dist;
  vec3 n = normalize(vN);
  vec2 xs = vec2(vWp.x, -vWp.z);
  vec4 A = texture(tNearA, gridUv(xs));
  float ground = smoothstep(0.02, 0.98, A.z);
  float alpha = 1.0;
  vec3 col;
  if (mat > 5.5) {
    vec4 t = texture(tLeaf, vUv);
    // The atlas is black between needles. Dividing that out keeps every fringe the colour of the leaf, not a dark rim.
    t.gb = min(t.gb / max(t.r, 0.12), 1.0);
    float lod = max(0.0, log2(max(fwidth(vUv.y) * 512.0, 1.0)));
    // Close up the texture is an edge; far away its average coverage is the honest opacity.
    float cut = mix(0.42, 0.34, uBirch);
    float crisp = clamp((t.r - cut) / max(fwidth(t.r), 0.06) + 0.5, 0.0, 1.0);
    float airy = clamp(t.r * mix(1.75, 1.15, uBirch), 0.0, 1.0);
    alpha = mix(crisp, airy, smoothstep(0.8, 3.0, lod));
    // Past the point where needles resolve, a spruce is a solid tiered cone with a soft hem.
    alpha = mix(alpha, smoothstep(0.16, 0.50, t.r), (1.0 - uBirch) * smoothstep(1.6, 3.2, lod));
#ifdef SOLID
    // One sample per pixel: a spruce is a cut-out with depth, never see-through, so nothing can knock holes in it.
    if (t.r < mix(0.40, 0.20, smoothstep(0.6, 2.6, lod))) discard;
    alpha = 1.0;
#endif
    // Coarse maps bleed to the border of a twig card; feather it so no crown ends in a ruled corner.
    if (uFull < 0.5 && uBirch > 0.5) {
      float u = (vUv.x - ${ATLAS.twig[0].toFixed(4)}) / ${(ATLAS.twig[1] - ATLAS.twig[0]).toFixed(4)};
      alpha *= smoothstep(0.0, 0.16, min(u, 1.0 - u)) * smoothstep(1.0, 0.80, vUv.y);
    }
    // Foliage brushing the lens melts away rather than filling the frame with flat cards.
    alpha *= smoothstep(0.7, 2.6, dist);
    if (alpha < 0.06) discard;
    if (!gl_FrontFacing) n = -n;
    // Blend card normals toward the crown's own volume so trees light as solid forms.
    vec3 round = normalize(vec3(vTint.x, 0.42, vTint.z) + 1e-3);
    vec3 nn = normalize(mix(n, round, 0.58));
    float seed = vInst.x;
    float moon = min(ground, castShadow(vWp + round * 0.25, nn, 1.0));
    float load = clamp(vTint.y, 0.0, 1.0);
    float snow = smoothstep(0.42, 0.72, t.g * (0.65 + 0.7 * seed) + load * 0.40 + max(nn.y, 0.0) * 0.12);
    vec3 alb;
    float through;
    if (uBirch > 0.5) {
      alb = mix(vec3(0.150, 0.118, 0.142), vec3(0.215, 0.158, 0.160), seed) * (0.6 + 0.6 * t.b);
      snow = max(snow * 0.6, 0.18 + t.g * 0.42);
      through = 0.85;
    } else {
      alb = mix(vec3(0.012, 0.031, 0.027), vec3(0.022, 0.046, 0.028), seed) * (0.45 + 1.0 * t.b);
      snow *= 0.94;
#ifdef SOLID
      // A white bough one pixel high reads as a gap against the slope behind, so far trees keep a dark figure.
      snow *= 1.0 - 0.6 * smoothstep(25.0, 80.0, dist);
#endif
      through = 0.35;
    }
    vec3 white = vec3(0.74, 0.83, 0.94);
    alb = mix(alb, white, snow);
    float ndl = dot(nn, uMoon);
    float d = clamp((ndl + 0.42) / 1.42, 0.0, 1.0);
    // Moonlight glows through needles, frost and thin snow when seen against it.
    float back = pow(max(dot(-v, uMoon), 0.0), 4.0) * through;
    col = alb * (uMoonCol * moon * d + ambient(nn) * ao * (0.62 + 0.38 * nn.y));
    col += uMoonCol * moon * back * (mix(vec3(0.05, 0.09, 0.07), vec3(0.34, 0.46, 0.60), snow)) * ao * 0.6;
    float rim = pow(sat(1.0 - abs(dot(n, v))), 3.0);
    col += uAurora * rim * ao * mix(0.10, 0.5, snow);
    vec3 warmN = nn;
    col += alb * headlamp(vWp, warmN) * 1.1;
  } else {
    alpha = vTint.y;
    vec4 bn = texture(tNoise, vec2(vUv.x * 0.5 + vInst.x, vUv.y * 0.33 + vInst.x * 7.0));
    vec3 alb;
    if (uBirch > 0.5) {
      // Paper bark with dark lenticels, black where branches tore away.
      float bands = smoothstep(0.60, 0.72, texture(tNoise, vec2(vUv.x * 0.18 + vInst.x, vUv.y * 2.3)).a) * smoothstep(0.42, 0.60, bn.r);
      // Bark marks finer than a pixel would only pepper the limb.
      bands *= 1.0 - (1.0 - uFull) * smoothstep(0.03, 0.10, fwidth(vUv.y));
      float scar = smoothstep(0.62, 0.80, bn.g) * (1.0 - smoothstep(0.05, 0.6, vInst.z));
      alb = mix(vec3(0.52, 0.53, 0.545), vec3(0.40, 0.37, 0.36), bn.r * 0.6);
      alb = mix(alb, vec3(0.045, 0.043, 0.050), clamp(bands * 0.85 + scar, 0.0, 0.94));
      alb = mix(alb, vec3(0.16, 0.115, 0.115), smoothstep(0.52, 0.95, vInst.z) * 0.8);
    } else alb = mix(vec3(0.055, 0.045, 0.042), vec3(0.11, 0.088, 0.078), bn.g);
    n = normalize(n + vec3(bn.r - 0.5, 0.0, bn.b - 0.5) * 0.35);
    // Wind-plastered snow on the weather side.
    float cake = smoothstep(0.42, 0.72, dot(n, normalize(vec3(0.72, 0.42, 0.5))) + (bn.r - 0.5) * 0.9);
    // Far limbs carry rime too fine to resolve; without it they turn to black specks against the snow.
    cake = max(cake, uBirch * 0.45 * smoothstep(25.0, 90.0, dist));
    alb = mix(alb, vec3(0.74, 0.83, 0.94), cake * 0.82);
    float moon = min(ground, castShadow(vWp, n, 1.0));
    col = shadeMatte(alb, n, v, moon, ao, 0.18, 18.0, 0.22);
    col += alb * headlamp(vWp, n);
  }
  float warm = texture(tNearB, gridUv(xs)).b;
  col += WARM * warm * warm * 0.16 * (1.0 - smoothstep(0.0, 0.7, vInst.z));
#ifdef SOLID
  // Trees a few pixels tall take on some of the snowlight around them instead of standing as black specks.
  col = mix(vec3(0.74, 0.83, 0.94) * (ambient(vec3(0.0, 1.0, 0.0)) + uMoonCol * ground * 0.45), col, clamp(vInst.y, 0.0, 1.0));
  alpha = 1.0;
#else
  alpha *= cover(vInst.y);
#endif
  // Samples resolve the flagship's edges. The single-sampled tier blends twigs over solid wood instead.
  if (uFull > 0.5) alpha = resolveAlpha(alpha);
  gl_FragColor = vec4(applyFog(col, vWp), alpha);
}
`;

const DEPTH_VERT = /* glsl */ `
${INSTANCE_VERT}
uniform float uTime;
uniform float uFull;
attribute vec4 aTint;
varying vec2 vUv;
varying float vMat;
void main() {
  vec3 w = place(position);
  float leaf = step(5.5, floor(aTint.w));
  w = sway(w, position.y, leaf * length(position.xz) * 4.0, uTime);
  // Thin trunks keep at least a texel of shadow, so their shadows stay joined up in the wide cascades.
  float texel = 2.0 / (projectionMatrix[0][0] * mix(1024.0, 2048.0, uFull));
  w += turn(normal) * (1.0 - leaf) * max(texel * 0.62 - 0.008 * iMisc.w, 0.0);
  vUv = uv;
  vMat = leaf;
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}
`;
const DEPTH_FRAG = /* glsl */ `
uniform sampler2D tLeaf;
uniform float uFull;
varying vec2 vUv;
varying float vMat;
void main() {
  if (vMat > 0.5) {
    // Coarse maps average the twigs away. Easing the cut with them keeps a crown's shade in patches, not specks.
    float lod = log2(max(fwidth(vUv.y) * 512.0, 1.0)) + 2.5 * (1.0 - uFull);
    if (texture(tLeaf, vUv, mix(2.5, -0.5, uFull)).r < mix(0.36, 0.19, smoothstep(1.5, 4.5, lod))) discard;
  }
  gl_FragColor = vec4(1.0);
}
`;

/** Drooping, up-tipped bough: a folded strip that carries the needle texture. `tint` stores the crown direction. */
function bough(m: Mesher, y: number, yaw: number, len: number, width: number, droop: number, segs: number, region: readonly [number, number], load: number, inner: number): void {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const at = (t: number, side: number): V3 => {
    const out = inner + len * t;
    const w = side * width * (1 - 0.35 * t) * (0.55 + 0.45 * Math.min(1, t * 4));
    const drop = -droop * len * (t * 1.05 - 0.55 * t * t * t) - Math.abs(side) * width * 0.34;
    return [c * out - s * w, y + drop, s * out + c * w];
  };
  const [u0, u1] = region;
  const um = (u0 + u1) / 2;
  m.paint([c, load, s], LEAF);
  for (let i = 0; i < segs; i++) {
    const t0 = i / segs;
    const t1 = (i + 1) / segs;
    for (const side of [-1, 1]) {
      const a = at(t0, 0);
      const b = at(t0, side);
      const d = at(t1, 0);
      const e = at(t1, side);
      const n: V3 = [c * 0.3 - s * side * 0.42, 0.86, s * 0.3 + c * side * 0.42];
      const us = side < 0 ? u0 : u1;
      const k0 = 0.34 + 0.66 * t0;
      const k1 = 0.34 + 0.66 * t1;
      m.tri(a, side > 0 ? d : b, side > 0 ? b : d, n, n, n, [um, t0], side > 0 ? [um, t1] : [us, t0], side > 0 ? [us, t0] : [um, t1], k0, side > 0 ? k1 : k0, side > 0 ? k0 : k1);
      m.tri(b, side > 0 ? d : e, side > 0 ? e : d, n, n, n, [us, t0], side > 0 ? [um, t1] : [us, t1], side > 0 ? [us, t1] : [um, t1], k0, k1, k1);
    }
  }
}

/** Ragged hanging skirt: one tier of the crown at mid and long range. */
function tier(m: Mesher, y0: number, y1: number, r0: number, r1: number, sides: number, turn: number, r: Rand, load: number, shade: number): void {
  const [u0, u1] = ATLAS.skirt;
  const rim = Array.from({ length: sides }, () => 0.84 + r() * 0.32);
  for (let i = 0; i < sides; i++) {
    const a0 = turn + (i / sides) * Math.PI * 2;
    const a1 = turn + ((i + 1) / sides) * Math.PI * 2;
    const p = (a: number, rad: number, y: number): V3 => [Math.cos(a) * rad, y, Math.sin(a) * rad];
    const n = (a: number): V3 => [Math.cos(a) * 0.8, 0.6, Math.sin(a) * 0.8];
    const k0 = rim[i];
    const k1 = rim[(i + 1) % sides];
    const A = p(a0, r1 * k0, y1 - (k0 - 1) * 0.05);
    const B = p(a1, r1 * k1, y1 - (k1 - 1) * 0.05);
    const C = p(a1, r0, y0);
    const D = p(a0, r0, y0);
    const f = turn * 0.37 - Math.floor(turn * 0.37);
    const ua = u0 + (u1 - u0) * (0.5 * f + (0.5 * i) / sides);
    const ub = u0 + (u1 - u0) * (0.5 * f + (0.5 * (i + 1)) / sides);
    m.paint([Math.cos((a0 + a1) / 2), load, Math.sin((a0 + a1) / 2)], LEAF);
    m.tri(A, D, B, n(a0), n(a0), n(a1), [ua, 0.0], [ua, 0.97], [ub, 0.0], 0.95, shade, 0.95);
    m.tri(B, D, C, n(a1), n(a0), n(a1), [ub, 0.0], [ua, 0.97], [ub, 0.97], 0.95, shade, shade);
  }
}

const crown = (t: number): number => 0.175 * Math.pow(1 - t, 0.86) + 0.004;

/** Puts wood triangles ahead of leaf cards in the index, so each can be drawn on its own. */
function woodFirst(g: BufferGeometry): BufferGeometry {
  const index = g.index;
  if (!index) return g;
  const tint = g.attributes.aTint;
  const wood: number[] = [];
  const leaf: number[] = [];
  for (let i = 0; i < index.count; i += 3) (tint.getW(index.getX(i)) < LEAF ? wood : leaf).push(index.getX(i), index.getX(i + 1), index.getX(i + 2));
  g.setIndex([...wood, ...leaf]);
  g.userData.wood = wood.length;
  return g;
}

function spruce(level: 0 | 1 | 2 | 3): BufferGeometry {
  const m = new Mesher();
  const r = stream('lyngen-forest', `spruce${level}`);
  m.paint([1, 1, 1], MAT.bark, [0.35, 0.6]).tube([0, -0.05, 0], [0, 0.5, 0], 0.024, 0.014, level === 0 ? 7 : level === 3 ? 3 : 4, 10);
  if (level === 0) {
    m.tube([0, 0.5, 0], [0, 0.985, 0], 0.014, 0.002, 5, 10);
    const whorls = 17;
    for (let w = 0; w < whorls; w++) {
      const t = w / (whorls - 1);
      const y = 0.10 + 0.84 * Math.pow(t, 0.94);
      const n = Math.round(8 - 3.6 * t);
      const len = crown(t * 0.94) * 1.08;
      const off = r() * 6;
      for (let i = 0; i < n; i++) {
        const j = 0.82 + r() * 0.34;
        bough(m, y + (r() - 0.5) * 0.03, off + ((i + (r() - 0.5) * 0.4) / n) * Math.PI * 2, len * j, len * 0.36 + 0.008, 0.62 - t * 0.55 + r() * 0.12, t > 0.8 ? 1 : 2, ATLAS.bough, 0.25 + r() * 0.55, 0.004);
      }
    }
    // Dark heart, so gaps between boughs read as depth instead of daylight.
    for (let k = 0; k < 4; k++) tier(m, 0.30 + k * 0.17, 0.12 + k * 0.17, 0.004, crown(0.08 + k * 0.2) * 0.62, 6, k, r, 0, 0.12);
  } else {
    const tiers = level === 1 ? 10 : level === 2 ? 6 : 4;
    const sides = level === 1 ? 9 : level === 2 ? 6 : 4;
    // A solid heart joins the tiers into one figure from hem to tip, however few pixels it gets.
    const [u0, u1] = ATLAS.skirt;
    const um = (u0 + u1) / 2;
    m.paint([0.5, 0.2, 0.5], LEAF);
    for (let i = 0; i < 4; i++) {
      const at = (k: number): V3 => [Math.cos(k * Math.PI / 2) * crown(0.1) * 0.5, 0.12, Math.sin(k * Math.PI / 2) * crown(0.1) * 0.5];
      const n = (k: number): V3 => [Math.cos(k * Math.PI / 2) * 0.9, 0.4, Math.sin(k * Math.PI / 2) * 0.9];
      m.tri(at(i), [0, 0.985, 0], at(i + 1), n(i), n(i + 0.5), n(i + 1), [um, 0.95], [um, 0.96], [um + 0.01, 0.95], 0.3, 0.9, 0.3);
    }
    for (let k = 0; k < tiers; k++) {
      const t = k / tiers;
      const h = level === 1 ? 0.19 - t * 0.06 : level === 2 ? 0.27 - t * 0.08 : 0.36 - t * 0.10;
      const y1 = 0.075 + 0.86 * t;
      tier(m, Math.min(0.995, y1 + h), y1, crown(Math.min(1, t + h * 0.9)) * 0.42, crown(t) * (level === 3 ? 1.2 : 1.08), sides, k * 1.7, r, 0.42 + r() * 0.35, 0.34);
    }
  }
  return woodFirst(mergeVertices(m.build()));
}

function birch(level: 0 | 1 | 2): BufferGeometry {
  const m = new Mesher();
  const r = stream('lyngen-forest', 'birch');
  const sides = level === 0 ? 7 : level === 1 ? 4 : 3;
  const bark = (a: V3, b: V3, ra: number, rb: number, n: number): void => { m.paint([1, 1, 1], MAT.bark, [0.75, 0.95]).tube(a, b, ra, rb, n, 9); };
  const cards = level === 0 ? 0.52 : level === 1 ? 0.40 : 0.22;
  const twigs = (p: V3, dir: V3, len: number, k: number): void => {
    if (k > cards) return;
    const grow = level === 0 ? 1.12 : level === 1 ? 1.25 : 1.6;
    const yaw = Math.atan2(dir[2], dir[0]);
    const tilt = clamp(dir[1], -0.5, 1);
    const w = len * 0.42 * grow;
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const L = len * grow;
    const h = 1 - Math.abs(tilt) * 0.55;
    const e: V3 = [p[0] + c * L * h, p[1] + L * (tilt * 0.8 - 0.04), p[2] + s * L * h];
    const roll = r() * Math.PI;
    const sx = -s * Math.cos(roll) - c * tilt * Math.sin(roll);
    const sz = c * Math.cos(roll) - s * tilt * Math.sin(roll);
    const sy = Math.sin(roll) * 0.9;
    const [u0, u1] = ATLAS.twig;
    const q = (o: V3, side: number): V3 => [o[0] + sx * w * side, o[1] + sy * w * side, o[2] + sz * w * side];
    const n: V3 = [c * 0.5, 0.75, s * 0.5];
    m.paint([p[0] * 5, 0.18 + r() * 0.3, p[2] * 5], LEAF);
    const A = q(p, -1), B = q(p, 1), C = q(e, 1), D = q(e, -1);
    m.tri(A, B, C, n, n, n, [u0, 0], [u1, 0], [u1, 0.99], 0.7, 0.7, 1);
    m.tri(A, C, D, n, n, n, [u0, 0], [u1, 0.99], [u0, 0.99], 0.7, 1, 1);
  };
  const limb = (p: V3, dir: V3, len: number, rad: number, depth: number): void => {
    const segs = level === 0 ? 3 : level === 1 ? 2 : 1;
    let a = p;
    const d: V3 = [...dir];
    for (let i = 0; i < segs; i++) {
      const l = len / segs;
      d[0] += (r() - 0.5) * 0.22;
      d[2] += (r() - 0.5) * 0.22;
      d[1] += 0.10;
      const b: V3 = [a[0] + d[0] * l, a[1] + d[1] * l, a[2] + d[2] * l];
      const ra = rad * (1 - (i / segs) * 0.65);
      const rb = rad * (1 - ((i + 1) / segs) * 0.65);
      if (level < 2 || depth > 1) bark(a, b, ra, rb, Math.max(3, sides - 2 - (2 - depth)));
      const spread = (): V3 => [d[0] * 0.7 + (r() - 0.5) * 1.5, d[1] * 0.45 + (r() - 0.35) * 0.7, d[2] * 0.7 + (r() - 0.5) * 1.5];
      if (depth > 1 && i > 0) limb(b, [d[0] + (r() - 0.5) * 1.1, d[1] * 0.75, d[2] + (r() - 0.5) * 1.1], len * 0.52, rb * 0.7, depth - 1);
      for (let k = 0; k < 3; k++) twigs(b, spread(), 0.17 + r() * 0.08, r());
      a = b;
    }
    twigs(a, d, 0.19, 0);
    if (level < 2) twigs(a, [d[0] + 0.5, d[1], d[2] - 0.4], 0.17, 0.4);
  };
  // Slightly crooked stem.
  let a: V3 = [0, -0.05, 0];
  const steps = level === 0 ? 6 : level === 1 ? 4 : 2;
  const off: V3[] = [];
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const b: V3 = [Math.sin(t * 3.1 + 0.4) * 0.022 - 0.009, t * 0.8, Math.sin(t * 4.3) * 0.018];
    bark(a, b, 0.027 * (1 - 0.68 * ((i - 1) / steps)), 0.027 * (1 - 0.68 * t), sides);
    off.push(b);
    a = b;
  }
  const limbs = level === 2 ? 5 : 9;
  for (let k = 0; k < limbs; k++) {
    const t = 0.34 + 0.62 * (k / (limbs - 1));
    const b = off[Math.min(off.length - 1, Math.floor(t * steps))];
    const yaw = k * 2.4 + r() * 0.8;
    const up = 0.62 + 0.4 * t;
    const o = 0.95 - 0.35 * t;
    limb([b[0] * t, t * 0.8, b[2] * t], [Math.cos(yaw) * o, up, Math.sin(yaw) * o], 0.27 - 0.10 * t, 0.0115 - 0.0045 * t, 2);
  }
  twigs(a, [0.1, 1, 0], 0.2, 0);
  twigs(a, [-0.4, 0.8, 0.3], 0.18, 0);
  return woodFirst(mergeVertices(m.build()));
}

export interface ForestShared {
  spruce: BufferGeometry[];
  birch: BufferGeometry[];
  mats: { spruce: ShaderMaterial; birch: ShaderMaterial; depth: ShaderMaterial };
  soft: { spruce: SoftKit; birch: SoftKit };
}

/** Geometry and programs live for the session; only placements change with the seed. */
export function forestShared(globals: Uniforms, leaf: Texture, d: Disposer): ForestShared {
  const make = (birchy: number, p: ShaderMaterialParameters = { alphaToCoverage: true }): ShaderMaterial => d.add(worldMaterial(globals, { tLeaf: { value: leaf }, uBirch: { value: birchy } }, { vertexShader: VERT, fragmentShader: FRAG, side: DoubleSide, ...p }));
  const veil = make(1, { transparent: true });
  return {
    spruce: ([0, 1, 2, 3] as const).map(l => d.add(spruce(l))),
    birch: ([0, 1, 2] as const).map(l => d.add(birch(l))),
    soft: {
      spruce: { main: make(0, { defines: { SOLID: 1 } }), ghost: make(0, { transparent: true }) },
      birch: { main: veil, twigs: make(1, { transparent: true, depthWrite: false }), ghost: veil },
    },
    mats: { spruce: make(0), birch: make(1), depth: d.add(worldMaterial(globals, { tLeaf: { value: leaf } }, { vertexShader: DEPTH_VERT, fragmentShader: DEPTH_FRAG, side: DoubleSide })) },
  };
}

export class Forest {
  private readonly fields: PropField[];
  private readonly trees: Prop[] = [];
  private readonly radius: number[] = [];

  constructor(w: WorldData, s: ForestShared, scene: Object3D, casters: Scene, d: Disposer) {
    const r = stream(w.seed, 'forest-look');
    const kinds: Prop[][] = [[], []];
    for (const t of w.trees) {
      const k = t.kind === 'spruce' ? 0 : 1;
      const p: Prop = { x: t.x, y: t.y - 0.12, z: t.z, sy: t.height, sx: t.height * (k === 0 ? 0.92 + r() * 0.26 : 0.95 + r() * 0.25), yaw: t.yaw, seed: r(), kind: k, hide: 0, far: 0 };
      kinds[k].push(p);
      this.trees.push(p);
      this.radius.push(k === 0 ? t.height * 0.13 : 0.9);
    }
    this.undergrowth(w, kinds[1]);
    const specs = (g: BufferGeometry[], k: number): { geometry: BufferGeometry; until: number; softUntil: number }[] => [
      { geometry: g[0], until: k === 0 ? 37 : 28, softUntil: 14 }, { geometry: g[1], until: k === 0 ? 135 : 95, softUntil: k === 0 ? 55 : 42 }, { geometry: g[2], until: k === 0 ? 175 : 1e5, softUntil: k === 0 ? 120 : 1e5 },
      ...(k === 0 ? [{ geometry: g[3], until: 1e5, softUntil: 1e5 }] : []),
    ];
    this.fields = [
      new PropField(kinds[0], specs(s.spruce, 0), s.mats.spruce, s.mats.depth, [s.spruce[1], s.spruce[2], s.spruce[3]], scene, casters, d, 1, s.soft.spruce),
      new PropField(kinds[1], specs(s.birch, 1), s.mats.birch, s.mats.depth, [s.birch[1], s.birch[2]], scene, casters, d, 1, s.soft.birch),
    ];
  }

  /**
   * Knee-high frosted dwarf birch, clustered under the trees and along the edges of the open snow. Soft brush with
   * no collider, so it stays low and keeps clear of the safe line where it could be read as an obstacle.
   */
  private undergrowth(w: WorldData, into: Prop[]): void {
    const r = stream(w.seed, 'undergrowth');
    const add = (x: number, z: number, h: number): void => {
      if (Math.abs(x - w.safeX(-z)) < 5.5) return;
      into.push({ x, y: w.hf.heightAt(x, z) - 0.10 * h, z, sy: h, sx: h * (1.3 + r() * 0.7), yaw: r() * 6.28, seed: r(), kind: 1, hide: 0, far: 0 });
    };
    for (const t of w.trees) {
      if (r() > 0.34) continue;
      const n = 1 + Math.floor(r() * 3);
      for (let i = 0; i < n; i++) {
        const a = r() * 6.28;
        const q = 0.9 + r() * 3.4;
        add(t.x + Math.cos(a) * q, t.z + Math.sin(a) * q, 0.45 + r() * 0.65);
      }
    }
    for (let s = 960; s < 2470; s += 19) {
      const side = r() < 0.5 ? -1 : 1;
      const cx = w.safeX(s) + side * (9 + r() * 26);
      const n = 2 + Math.floor(r() * 4);
      for (let i = 0; i < n; i++) add(cx + (r() - 0.5) * 6, -s + (r() - 0.5) * 7, 0.35 + r() * 0.6);
    }
  }

  /** Trees standing between the camera and the skier dissolve, then return. */
  occlude(cam: Vector3, sx: number, sz: number, dt: number): void {
    const dx = sx - cam.x;
    const dz = sz - cam.z;
    const len2 = dx * dx + dz * dz || 1;
    const k = 1 - Math.exp(-dt / 0.07);
    for (let i = 0; i < this.trees.length; i++) {
      const t = this.trees[i];
      const near = Math.abs(t.z - cam.z) < 14 && Math.abs(t.x - cam.x) < 14;
      if (!near && t.hide === 0) continue;
      let want = 0;
      if (near) {
        const u = clamp(((t.x - cam.x) * dx + (t.z - cam.z) * dz) / len2, -0.1, 0.88);
        if (Math.hypot(t.x - cam.x - dx * u, t.z - cam.z - dz * u) < this.radius[i]) want = 0.86;
        // With the lens inside a spruce there is only bough cards to see, so the whole tree steps aside.
        if (t.kind === 0 && Math.hypot(t.x - cam.x, t.z - cam.z) < t.sy * 0.16 + 1.0) want = t.hide = 1;
      }
      t.hide += (want - t.hide) * k;
      if (t.hide < 0.01) t.hide = 0;
    }
  }

  update(eye: Vector3, frustum: Frustum, full: boolean): void {
    for (const f of this.fields) f.update(eye, frustum, full);
  }

  cast(center: Vector3, radius: number, level: number): void {
    for (const f of this.fields) f.cast(center, radius, level);
  }
}
