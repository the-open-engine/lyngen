import { InstancedBufferAttribute, InstancedBufferGeometry, Mesh, NormalBlending, PlaneGeometry, type Object3D, type Scene, type ShaderMaterial } from 'three';
import type { Disposer } from '../../core/Disposer.ts';
import { smoothstep } from '../../core/math.ts';
import { stream, type Rand } from '../../core/Rng.ts';
import { WORLD } from '../../shaders/common.ts';
import { RACKS } from '../../world/Harbour.ts';
import { COURSE_LENGTH } from '../../world/CourseSpec.ts';
import { PIER_DECK, PIER_LAMPS } from '../../world/LightBake.ts';
import type { Cabin } from '../../world/Placement.ts';
import type { WorldData } from '../../world/World.ts';
import { MIRROR_LAYER, worldMaterial, type Uniforms } from './Lighting.ts';
import { MAT, Mesher } from './meshing.ts';
import { Rails } from './Rails.ts';

type V3 = [number, number, number];

const VERT = /* glsl */ `
attribute vec4 aTint;
varying vec3 vWp;
varying vec3 vN;
varying vec2 vUv;
varying vec4 vTint;
void main() {
  vWp = position;
  vN = normal;
  vUv = uv;
  vTint = aTint;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
}
`;

const FRAG = /* glsl */ `
${WORLD}
varying vec3 vWp;
varying vec3 vN;
varying vec2 vUv;
varying vec4 vTint;
void main() {
  float mat = floor(vTint.w);
  float ao = fract(vTint.w) / 0.98;
  vec3 n = normalize(vN);
  vec3 toCam = uCam - vWp;
  float dist = length(toCam);
  vec3 v = toCam / dist;
  vec2 xs = vec2(vWp.x, -vWp.z);
  vec4 nz = texture(tNoise, vWp.xz * 0.11 + vWp.y * 0.07);
  float warm = texture(tNearB, gridUv(xs)).b;
  warm *= warm;
  vec3 col;
  if (mat > 1.5 && mat < 2.5) {
    // Lamplit room: warm wall, curtains, a lower sill glow and a little parallax depth.
    vec2 q = fract(vUv);
    vec3 r = -v;
    vec2 par = q + vec2(dot(r, normalize(vec3(n.z + 1e-4, 0.0, -n.x))), r.y) / max(dot(r, -n), 0.25) * 0.16;
    float curtain = smoothstep(0.10, 0.20, abs(q.x - 0.5) - 0.20) * (0.72 + 0.28 * sin(q.x * 64.0));
    float lamp = exp(-dot(par - vec2(0.5, 0.60), par - vec2(0.5, 0.60)) * 7.0);
    vec3 room = mix(vec3(0.72, 0.22, 0.050), vec3(1.0, 0.60, 0.24), lamp);
    float flick = 0.95 + 0.05 * sin(uTime * 3.1 + vTint.x * 40.0);
    col = room * (0.6 + 3.6 * lamp) * mix(1.0, 0.55, curtain) * vTint.y * flick;
    float f = 0.04 + 0.96 * pow(1.0 - sat(dot(n, v)), 5.0);
    col += skyBase(reflect(-v, n)) * f;
  } else {
    float ground = max(texture(tNearA, gridUv(xs)).z, smoothstep(3.0, 9.0, vWp.y));
    vec3 alb = vTint.rgb;
    float shine = 0.25;
    float gloss = 24.0;
    if (mat < 0.5) {
      // Board-and-batten cladding: rounded battens, seams, faded paint and frost creeping up from below.
      float b = vUv.x / 0.19;
      float id = floor(b);
      float f = fract(b) - 0.5;
      float px = clamp(fwidth(b), 0.0, 1.0);
      float seam = smoothstep(0.40, 0.49, abs(f)) * (1.0 - px);
      vec3 tang = normalize(vec3(n.z + 1e-4, 0.0, -n.x));
      n = normalize(n + tang * f * 0.62 * (1.0 - px) * smoothstep(0.25, 0.45, abs(f)));
      float grain = texture(tNoise, vec2(id * 0.173 + f * 0.06, vUv.y * 0.12 + id * 0.31)).a;
      alb *= (0.76 + 0.44 * hash12(vec2(id, vTint.x * 91.0))) * (0.82 + 0.36 * grain);
      alb = mix(alb, vec3(0.20, 0.17, 0.16), smoothstep(0.60, 0.85, grain) * 0.35);
      ao *= 1.0 - seam * 0.62;
      float frost = smoothstep(0.85, 0.0, vUv.y + (nz.r - 0.5) * 1.1);
      alb = mix(alb, vec3(0.66, 0.75, 0.86), frost * 0.55);
    } else if (mat > 2.5 && mat < 3.5) {
      float grain = texture(tNoise, vec2(vUv.x * 1.7, vUv.y * 0.12) + vTint.x).a;
      alb *= 0.62 + 0.8 * grain;
      float cake = smoothstep(0.55, 0.85, n.y + (nz.r - 0.5) * 0.3);
      alb = mix(alb, vec3(0.74, 0.83, 0.94), cake * 0.94);
    } else if (mat > 3.5 && mat < 4.5) {
      shine = 1.4;
      gloss = 60.0;
    }
    float moon = min(ground, castShadow(vWp, n, 1.0));
    if (mat > 0.5 && mat < 1.5) {
      vec3 sn = normalize(n + vec3(nz.r - 0.5, 0.0, nz.g - 0.5) * 0.28);
      col = shadeSnow(sn, v, vWp, moon, ao, 0.0, (1.0 - ao) * 0.12, dist, glints(vWp, sn, v, dist));
      col += headlamp(vWp, sn) * 0.9 + WARM * warm * 0.34 * (0.6 - 0.4 * n.y);
    } else {
      col = shadeMatte(alb, n, v, moon, ao, 0.06, gloss, shine);
      col += alb * headlamp(vWp, n);
      col += alb * WARM * warm * (1.1 - 0.35 * n.y) * smoothstep(9.0, 1.0, vWp.y - 2.0) * ao;
    }
  }
  float alpha = 1.0;
#ifdef THIN
  // Rails are far finer than a pixel from the slopes. The single-sampled tier fades them by coverage, not into dashes.
  if (uFull < 0.5) alpha = clamp(85.0 / dist, 0.0, 1.0) * smoothstep(340.0, 190.0, dist);
#endif
  gl_FragColor = vec4(applyFog(col, vWp), alpha);
}
`;

const DEPTH_VERT = 'void main() { gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }';

const RED: V3 = [0.335, 0.030, 0.020];
const DEEP_RED: V3 = [0.235, 0.022, 0.018];
const OCHRE: V3 = [0.46, 0.225, 0.045];
const WHITE: V3 = [0.66, 0.68, 0.70];
const TIMBER: V3 = [0.095, 0.070, 0.056];
const GREY: V3 = [0.165, 0.150, 0.142];
const DARK: V3 = [0.028, 0.030, 0.036];
const SNOW: V3 = [1, 1, 1];

interface Smoke { x: number; y: number; z: number; seed: number }

/** One fishing cabin: stone-footed stilts, cladding, trim, glazed windows, porch, chimney and a heavy snow roof. */
function cabin(m: Mesher, c: Cabin, k: number, r: Rand, ground: (x: number, z: number) => number, smoke: Smoke[]): void {
  const { w, d, h } = c;
  m.setTransform(c.x, c.y, c.z, c.yaw);
  const local = (x: number, z: number): number => {
    const s = Math.sin(c.yaw);
    const o = Math.cos(c.yaw);
    return Math.min(-0.25, ground(c.x + x * o + z * s, c.z - x * s + z * o) - c.y - 0.35);
  };
  const hw = w / 2;
  const hd = d / 2;
  const fl = 0.42;
  const eave = h * 0.70;
  const top = h + 1.05;
  const paint = k % 5 === 3 ? OCHRE : k % 3 === 1 ? DEEP_RED : RED;
  const shade: V3 = [paint[0] * (0.9 + r() * 0.2), paint[1], paint[2]];

  // Piles run down to rock or seabed; a shadowed crawl space sits behind them.
  m.paint(TIMBER, MAT.timber, [0.3, 0.55]);
  for (const x of [-hw + 0.25, 0, hw - 0.25]) for (const z of [-hd + 0.25, 0, hd - 0.25]) m.tube([x, local(x, z), z], [x, fl, z], 0.15, 0.13, 6);
  m.paint(DARK, MAT.timber, [0.12, 0.2]).box(0, (fl - 1.2) / 2, 0, w - 1, fl + 1.2, d - 1);
  m.paint(GREY, MAT.timber, [0.5, 0.7]).box(0, fl - 0.06, 0, w + 0.06, 0.16, d + 0.06);

  // Walls with gables on ±z.
  m.paint(shade, MAT.plank, [0.52, 0.86]);
  m.quad([-hw, fl, hd], [hw, fl, hd], [hw, eave, hd], [-hw, eave, hd]);
  m.quad([hw, fl, -hd], [-hw, fl, -hd], [-hw, eave, -hd], [hw, eave, -hd]);
  m.paint(shade, MAT.plank, [0.52, 0.48]);
  m.quad([hw, fl, hd], [hw, fl, -hd], [hw, eave, -hd], [hw, eave, hd]);
  m.quad([-hw, fl, -hd], [-hw, fl, hd], [-hw, eave, hd], [-hw, eave, -hd]);
  m.paint(shade, MAT.plank, [0.84, 0.5]);
  m.quad([-hw, eave, hd], [hw, eave, hd], [0.02, top, hd], [-0.02, top, hd]);
  m.quad([hw, eave, -hd], [-hw, eave, -hd], [-0.02, top, -hd], [0.02, top, -hd]);

  // White corner boards, frieze and barge boards.
  m.paint(WHITE, MAT.timber, [0.6, 0.85]);
  for (const x of [-1, 1]) for (const z of [-1, 1]) m.box(x * hw, (fl + eave) / 2, z * hd, 0.17, eave - fl, 0.17);
  const slope = Math.atan2(top - eave, hw);
  const over = 0.46;
  const ex = hw + over;
  const ey = eave - over * Math.tan(slope);
  for (const z of [-1, 1]) {
    for (const x of [-1, 1]) {
      const zf = z * (hd + 0.40);
      const flip = x * z > 0;
      const A: V3 = [x * ex, ey - 0.12, zf], B: V3 = [0, top - 0.12, zf], C: V3 = [0, top + 0.10, zf], D: V3 = [x * ex, ey + 0.10, zf];
      if (flip) m.quad(A, D, C, B);
      else m.quad(A, B, C, D);
      const zi = z * (hd + 0.34);
      const E: V3 = [x * ex, ey - 0.12, zi], F: V3 = [0, top - 0.12, zi];
      if (flip) m.quad(B, F, E, A);
      else m.quad(A, E, F, B);
    }
  }
  // Soffit: dark boards under the overhang catch the window light.
  m.paint(TIMBER, MAT.timber, [0.3, 0.4]);
  for (const x of [-1, 1]) {
    const A: V3 = [x * ex, ey - 0.02, -hd - 0.4], B: V3 = [x * ex, ey - 0.02, hd + 0.4], C: V3 = [0, top - 0.02, hd + 0.4], D: V3 = [0, top - 0.02, -hd - 0.4];
    if (x > 0) m.quad(D, A, B, C);
    else m.quad(C, B, A, D);
  }
  roofSnow(m, hw + over + 0.05, hd + 0.46, ey, top, k, r);

  // Icicles along both eaves.
  m.paint([0.55, 0.75, 0.92], MAT.metal, [0.9, 0.8]);
  for (const x of [-1, 1]) {
    for (let z = -hd; z < hd; z += 0.22 + r() * 0.5) {
      const l = 0.08 + r() * r() * 0.55;
      m.tube([x * (ex + 0.02), ey - 0.02, z], [x * (ex + 0.02), ey - l, z], 0.022, 0.003, 4);
    }
  }

  const glass = (x: number, y: number, z: number, ww: number, hh: number, side: 0 | 1 | 2 | 3, lit: number): void => {
    // side: 0 +z, 1 -z, 2 +x, 3 -x
    const n: V3 = side === 0 ? [0, 0, 1] : side === 1 ? [0, 0, -1] : side === 2 ? [1, 0, 0] : [-1, 0, 0];
    const t: V3 = [n[2], 0, -n[0]];
    const p = (a: number, b: number, o: number): V3 => [x + t[0] * a + n[0] * o, y + b, z + t[2] * a + n[2] * o];
    m.paint([r(), lit, 0], MAT.glow, [1, 1]);
    const base = 0.02;
    // uv must run 0..1 over the pane, so the quad is emitted as two explicit triangles.
    const a = p(-ww / 2, -hh / 2, base), b = p(ww / 2, -hh / 2, base), cc = p(ww / 2, hh / 2, base), dd = p(-ww / 2, hh / 2, base);
    m.tri(a, b, cc, n, n, n, [0, 0], [0.999, 0], [0.999, 0.999], 1, 1, 1);
    m.tri(a, cc, dd, n, n, n, [0, 0], [0.999, 0.999], [0, 0.999], 1, 1, 1);
    m.paint(WHITE, MAT.timber, [0.8, 0.8]);
    const bar = (a0: number, b0: number, sw: number, sh: number, o: number): void => {
      const q = p(a0, b0, o);
      if (side < 2) m.box(q[0], q[1], q[2], sw, sh, 0.08);
      else m.box(q[0], q[1], q[2], 0.08, sh, sw);
    };
    bar(-ww / 2 - 0.05, 0, 0.12, hh + 0.2, 0.05);
    bar(ww / 2 + 0.05, 0, 0.12, hh + 0.2, 0.05);
    bar(0, hh / 2 + 0.06, ww + 0.26, 0.13, 0.06);
    bar(0, 0, 0.045, hh, 0.035);
    bar(0, hh * 0.12, ww, 0.045, 0.035);
    m.paint(SNOW, MAT.snow, [0.7, 1]);
    bar(0, -hh / 2 - 0.04, ww + 0.24, 0.10, 0.11);
  };
  const lit = (): number => (r() < 0.86 ? 0.75 + r() * 0.65 : 0.12);
  const wy = fl + (eave - fl) * 0.56;
  const hh = Math.min(1.15, (eave - fl) * 0.46);
  const door = k % 2 === 0 ? 1 : -1;
  for (const side of [0, 1] as const) {
    const z = side === 0 ? hd : -hd;
    for (const x of [-hw * 0.52, hw * 0.52]) if (!(side === 1 && x * door > 0)) glass(x, wy, z, 0.95, hh, side, lit());
    glass(0, eave + (top - eave) * 0.34, z, 0.62, 0.62, side, lit());
  }
  for (const side of [2, 3] as const) {
    const x = side === 2 ? hw : -hw;
    const n = d > 9.5 ? 3 : 2;
    for (let i = 0; i < n; i++) glass(x, wy, (i / (n - 1) - 0.5) * d * 0.62, 0.95, hh, side, lit());
  }

  // Door, lamp and a snowed-in porch facing the fjord.
  const dx = door * hw * 0.5;
  m.paint(WHITE, MAT.timber, [0.6, 0.8]).box(dx, fl + 0.98, -hd - 0.03, 1.16, 2.06, 0.08);
  m.paint([0.035, 0.075, 0.095], MAT.plank, [0.6, 0.8]).box(dx, fl + 0.96, -hd - 0.07, 0.92, 1.88, 0.06);
  m.paint([0.4, 2.6, 0], MAT.glow).box(dx + 0.78, fl + 1.95, -hd - 0.16, 0.13, 0.20, 0.13);
  m.paint(GREY, MAT.timber, [0.45, 0.7]).box(0, fl - 0.08, -hd - 0.95, w * 0.94, 0.12, 1.7);
  m.paint(SNOW, MAT.snow, [0.6, 0.9]).box(0, fl + 0.02, -hd - 1.02, w * 0.93, 0.10, 1.5);
  m.paint(TIMBER, MAT.timber, [0.3, 0.7]);
  for (const x of [-hw * 0.9, -hw * 0.3, hw * 0.3, hw * 0.9]) m.tube([x, local(x, -hd - 1.7), -hd - 1.7], [x, fl + 0.95, -hd - 1.7], 0.075, 0.065, 5);
  m.paint(WHITE, MAT.timber, [0.7, 0.9]).box(0, fl + 0.92, -hd - 1.7, w * 0.92, 0.09, 0.07).box(0, fl + 0.5, -hd - 1.7, w * 0.92, 0.07, 0.05);

  // Chimney.
  const cz = (r() - 0.5) * d * 0.4;
  const cx = door * -hw * 0.28;
  const cy = top - Math.abs(cx) * Math.tan(slope);
  m.paint([0.12, 0.075, 0.062], MAT.timber, [0.6, 0.9]).box(cx, cy + 0.55, cz, 0.62, 1.7, 0.62);
  m.paint(SNOW, MAT.snow, [0.8, 1]).box(cx, cy + 1.46, cz, 0.74, 0.16, 0.74);
  const s = Math.sin(c.yaw);
  const o = Math.cos(c.yaw);
  if (k % 4 !== 2) smoke.push({ x: c.x + cx * o + cz * s, y: c.y + cy + 1.5, z: c.z - cx * s + cz * o, seed: r() });

  // Drift banked against the uphill wall.
  drift(m, w, hd, r);
}

/** Thick, rounded snow load with a rolled eave. */
function roofSnow(m: Mesher, ex: number, ez: number, ey: number, top: number, k: number, r: Rand): void {
  const across = 12;
  const along = 9;
  const p = r() * 9;
  const at = (i: number, j: number): V3 => {
    const u = (i / across) * 2 - 1;
    const v = (j / along) * 2 - 1;
    const a = Math.abs(u);
    const edge = Math.min(1, (1 - a) * 7) * Math.min(1, (1 - Math.abs(v)) * 9);
    const thick = 0.12 + (0.34 + 0.10 * Math.sin(v * 5 + p) + 0.05 * Math.sin(u * 6 + k)) * Math.sqrt(edge);
    const ridge = 0.16 * (1 - smoothstep(0, 0.22, a));
    const roll = a > 0.92 ? 0.09 * (a - 0.92) * 12 : 0;
    return [u * (ex + 0.05 * Math.sin(v * 7 + p * 2)), ey + (top - ey) * (1 - a) + thick - ridge - roll, v * (ez + 0.03 * Math.sin(u * 9 + p))];
  };
  const normal = (i: number, j: number): V3 => {
    const a = at(Math.max(0, i - 1), j), b = at(Math.min(across, i + 1), j), c = at(i, Math.max(0, j - 1)), d = at(i, Math.min(along, j + 1));
    const e1: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const e2: V3 = [d[0] - c[0], d[1] - c[1], d[2] - c[2]];
    const n: V3 = [e2[1] * e1[2] - e2[2] * e1[1], e2[2] * e1[0] - e2[0] * e1[2], e2[0] * e1[1] - e2[1] * e1[0]];
    const l = Math.hypot(...n);
    return [n[0] / l, n[1] / l, n[2] / l];
  };
  m.paint(SNOW, MAT.snow, [1, 1]);
  for (let j = 0; j < along; j++) for (let i = 0; i < across; i++) m.quad(at(i, j + 1), at(i + 1, j + 1), at(i + 1, j), at(i, j), [normal(i, j + 1), normal(i + 1, j + 1), normal(i + 1, j), normal(i, j)]);
  // Cut faces of the slab.
  m.paint(SNOW, MAT.snow, [0.55, 0.9]);
  const under = (q: V3): V3 => [q[0] * 0.985, q[1] - 0.24, q[2] * 0.99];
  for (let i = 0; i < across; i++) {
    m.quad(under(at(i, along)), under(at(i + 1, along)), at(i + 1, along), at(i, along));
    m.quad(under(at(i + 1, 0)), under(at(i, 0)), at(i, 0), at(i + 1, 0));
  }
  for (let j = 0; j < along; j++) {
    m.quad(under(at(across, j + 1)), under(at(across, j)), at(across, j), at(across, j + 1));
    m.quad(under(at(0, j)), under(at(0, j + 1)), at(0, j + 1), at(0, j));
  }
}

function drift(m: Mesher, w: number, hd: number, r: Rand): void {
  const n = 10;
  const p = r() * 6;
  const h = (i: number): number => 0.62 + 0.30 * Math.sin((i / n) * 5 + p);
  m.paint(SNOW, MAT.snow, [0.75, 0.55]);
  for (let i = 0; i < n; i++) {
    const x0 = (i / n - 0.5) * (w + 1.2);
    const x1 = ((i + 1) / n - 0.5) * (w + 1.2);
    m.quad([x0, -0.3, hd + 2.0], [x1, -0.3, hd + 2.0], [x1, h(i + 1) * 0.55, hd + 0.85], [x0, h(i) * 0.55, hd + 0.85], [[0, 0.9, 0.42], [0, 0.9, 0.42], [0, 0.84, 0.54], [0, 0.84, 0.54]]);
    m.quad([x0, h(i) * 0.55, hd + 0.85], [x1, h(i + 1) * 0.55, hd + 0.85], [x1, h(i + 1), hd - 0.02], [x0, h(i), hd - 0.02], [[0, 0.84, 0.54], [0, 0.84, 0.54], [0, 0.94, 0.33], [0, 0.94, 0.33]]);
  }
}

function pier(m: Mesher, w: WorldData): void {
  const px = w.centreX(COURSE_LENGTH);
  const y = PIER_DECK;
  const z0 = -(COURSE_LENGTH + 1);
  const z1 = -(COURSE_LENGTH + 53);
  m.setTransform(px, 0, 0);
  for (const e of [-1, 1]) {
    // Stringers and planked fascia hide the snow core; piles stand in the water.
    m.paint(TIMBER, MAT.timber, [0.4, 0.8]).box(e * 4.25, y - 0.32, (z0 + z1) / 2, 0.34, 0.46, z0 - z1);
    m.paint([0.06, 0.047, 0.040], MAT.plank, [0.15, 0.5]).box(e * 4.12, y - 1.5, (z0 + z1) / 2, 0.14, 2.1, z0 - z1);
    m.paint(SNOW, MAT.snow, [0.7, 1]).box(e * 4.25, y - 0.05, (z0 + z1) / 2, 0.42, 0.12, z0 - z1);
    for (let i = 0; i < 12; i++) {
      const z = z0 - 1.4 - i * 4.6;
      const tall = i % 3 === 0 ? 1.0 : 0.34;
      m.paint(TIMBER, MAT.timber, [0.25, 0.9]).tube([e * 4.62, -5, z], [e * 4.52, y + tall, z], 0.21, 0.18, 8);
      m.paint(SNOW, MAT.snow, [0.8, 1]).tube([e * 4.52, y + tall - 0.03, z], [e * 4.52, y + tall + 0.16, z], 0.24, 0.10, 8);
      if (i < 11) m.paint(TIMBER, MAT.timber, [0.2, 0.5]).tube([e * 4.6, -1.2, z], [e * 4.55, y - 0.4, z - 4.6], 0.07, 0.07, 4);
    }
    // Old tyres as fenders.
    for (let i = 0; i < 5; i++) {
      const z = z0 - 8 - i * 9.4;
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2;
        const b = ((k + 1) / 8) * Math.PI * 2;
        m.paint(DARK, MAT.metal, [0.5, 0.6]).tube([e * 4.86, y - 1.15 + Math.sin(a) * 0.42, z + Math.cos(a) * 0.42], [e * 4.86, y - 1.15 + Math.sin(b) * 0.42, z + Math.cos(b) * 0.42], 0.13, 0.13, 5);
      }
    }
  }
  m.paint([0.06, 0.047, 0.040], MAT.plank, [0.2, 0.5]).box(0, y - 1.3, z1 - 0.05, 8.5, 2.2, 0.2);
  for (const o of PIER_LAMPS) {
    const z = -(COURSE_LENGTH + o);
    m.paint(DARK, MAT.metal, [0.7, 0.9]).tube([4.5, y - 0.3, z], [4.5, y + 3.4, z], 0.065, 0.05, 6).tube([4.5, y + 3.4, z], [3.75, y + 3.62, z], 0.04, 0.035, 5);
    m.box(3.7, y + 3.58, z, 0.42, 0.07, 0.42);
    m.paint([0.3, 3.6, 0], MAT.glow).box(3.7, y + 3.43, z, 0.22, 0.22, 0.22);
    m.paint(SNOW, MAT.snow, [0.8, 1]).box(3.7, y + 3.65, z, 0.40, 0.09, 0.40);
  }
}

/** Sjark: a small wooden fishing boat moored beside the pier. */
function boat(m: Mesher, x: number, z: number, yaw: number): void {
  m.setTransform(x, 0.35, z, yaw);
  const L = 4.6;
  const n = 12;
  const ring = (i: number): { w: number; keel: number; deck: number; z: number } => {
    const t = i / n;
    return { w: 1.5 * Math.pow(Math.sin(Math.min(1, t * 1.25 + 0.22) * Math.PI * 0.5), 0.7) * (1 - Math.pow(t, 5)), keel: -0.7 + 0.5 * t * t, deck: 0.62 + 0.75 * t * t * t, z: (t * 2 - 1) * L };
  };
  for (let i = 0; i < n; i++) {
    const a = ring(i);
    const b = ring(i + 1);
    for (const e of [-1, 1]) {
      const A: V3 = [e * a.w * 0.45, a.keel, a.z], B: V3 = [e * b.w * 0.45, b.keel, b.z], C: V3 = [e * b.w, b.deck - 0.28, b.z], D: V3 = [e * a.w, a.deck - 0.28, a.z];
      const E: V3 = [e * b.w * 1.02, b.deck, b.z], F: V3 = [e * a.w * 1.02, a.deck, a.z];
      m.paint([0.50, 0.54, 0.58], MAT.timber, [0.4, 0.9]);
      if (e > 0) m.quad(B, A, D, C);
      else m.quad(A, B, C, D);
      m.paint([0.03, 0.115, 0.215], MAT.timber, [0.85, 1]);
      if (e > 0) m.quad(C, D, F, E);
      else m.quad(D, C, E, F);
    }
    m.paint(SNOW, MAT.snow, [0.8, 0.8]).quad([-a.w, a.deck - 0.12, a.z], [-b.w, b.deck - 0.12, b.z], [b.w, b.deck - 0.12, b.z], [a.w, a.deck - 0.12, a.z]);
  }
  const s = ring(0);
  m.paint([0.50, 0.54, 0.58], MAT.timber, [0.4, 0.9]).quad([s.w * 0.45, s.keel, s.z], [-s.w * 0.45, s.keel, s.z], [-s.w, s.deck, s.z], [s.w, s.deck, s.z]);
  m.paint([0.62, 0.65, 0.68], MAT.timber, [0.6, 0.95]).box(0, 1.35, -1.5, 1.75, 1.7, 2.0);
  m.paint(SNOW, MAT.snow, [0.8, 1]).box(0, 2.31, -1.5, 2.0, 0.24, 2.25);
  m.paint([0.6, 1.5, 0], MAT.glow).box(0, 1.72, -0.485, 1.35, 0.5, 0.03).box(0.885, 1.72, -1.5, 0.03, 0.5, 1.4).box(-0.885, 1.72, -1.5, 0.03, 0.5, 1.4);
  m.paint(TIMBER, MAT.timber).tube([0, 0.9, 1.2], [0, 4.3, 1.1], 0.07, 0.045, 6).tube([0, 2.0, 1.15], [0, 3.4, -2.2], 0.045, 0.035, 5);
  m.paint([0.2, 3.2, 0], MAT.glow).box(0, 4.38, 1.1, 0.15, 0.15, 0.15);
}

/** Stockfish rack: the A-frame silhouettes of every northern harbour. */
function rack(m: Mesher, x: number, y: number, z: number, yaw: number, r: Rand): void {
  m.setTransform(x, y, z, yaw);
  m.paint(GREY, MAT.timber, [0.5, 0.95]);
  for (const o of [-3.2, 0, 3.2]) for (const e of [-1, 1]) m.tube([o, -0.3, e * 1.5], [o, 3.1, -e * 0.16], 0.075, 0.055, 5);
  for (const [h, w] of [[2.9, 0], [2.1, 0.48], [2.1, -0.48], [1.3, 0.86], [1.3, -0.86]]) {
    m.tube([-3.7, h, w], [3.7, h, w], 0.05, 0.05, 5);
    if (h > 2.8) continue;
    for (let q = -3.3; q < 3.3; q += 0.2 + r() * 0.2) {
      m.paint([0.23, 0.205, 0.175], MAT.timber, [0.5, 0.8]).tube([q, h - 0.02, w], [q + 0.03, h - 0.42 - r() * 0.2, w], 0.03, 0.055, 4);
    }
    m.paint(GREY, MAT.timber, [0.5, 0.95]);
  }
}

function barn(m: Mesher, w: WorldData): void {
  // The kicker is a turf-roofed boathouse buried to the ridge: its open gable faces the landing.
  const l = w.lips[w.lips.length - 1];
  const z = -(l.s + 1.2);
  const y = w.hf.heightAt(l.x, -(l.s + 7));
  const top = w.hf.heightAt(l.x, -l.s);
  const h = Math.max(1.4, top - y - 0.25);
  m.setTransform(l.x, y, z);
  const hw = l.width / 2 - 0.4;
  m.paint(DEEP_RED, MAT.plank, [0.35, 0.8]).box(0, h / 2 - 0.2, 0, hw * 2, h + 0.4, 0.5);
  m.paint(WHITE, MAT.timber, [0.7, 0.9]);
  for (const x of [-hw, -hw * 0.36, hw * 0.36, hw]) m.box(x, h / 2 - 0.1, -0.29, 0.17, h + 0.2, 0.1);
  m.box(0, h - 0.02, -0.29, hw * 2 + 0.2, 0.19, 0.12);
  m.paint([0.03, 0.055, 0.07], MAT.plank, [0.4, 0.7]).box(0, h * 0.42, -0.28, hw * 0.66, h * 0.84, 0.05);
  m.paint([0.3, 3, 0], MAT.glow).box(-hw * 0.62, h * 0.8, -0.42, 0.16, 0.2, 0.16).box(hw * 0.62, h * 0.8, -0.42, 0.16, 0.2, 0.16);
}

/** Lip and daring-line markers: slim bamboo wands with a reflective aurora-green band. */
function markers(m: Mesher, w: WorldData, r: Rand): void {
  m.setTransform(0, 0, 0);
  const wand = (x: number, s: number, h: number, bright: number): void => {
    const y = w.hf.heightAt(x, -s);
    const lean = (r() - 0.5) * 0.16;
    m.paint([0.34, 0.25, 0.12], MAT.timber, [0.6, 1]).tube([x, y - 0.4, -s], [x + lean, y + h, -s], 0.028, 0.018, 5);
    for (const t of [0.93, 0.80]) {
      m.paint([0.06, 0.62 * bright, 0.50 * bright], MAT.metal, [1, 1]).tube([x + lean * t, y + h * t, -s], [x + lean * (t + 0.06), y + h * (t + 0.06), -s], 0.040, 0.040, 6);
    }
  };
  for (const l of w.lips) {
    if (l.kind === 'barn') continue;
    wand(l.x - l.width / 2 - 0.5, l.s, 1.9, 1);
    wand(l.x + l.width / 2 + 0.5, l.s, 1.9, 1);
  }
  for (const line of w.lines) {
    for (const g of line.gates) {
      if (g.air) continue;
      wand(g.x - g.half, g.s - 3, 2.4, 1.3);
      wand(g.x + g.half, g.s - 3, 2.4, 1.3);
    }
  }
}

const SMOKE_VERT = /* glsl */ `
attribute vec4 iPos;
attribute vec2 iMisc;
uniform float uTime;
varying vec2 vUv;
varying float vAge;
varying vec3 vWp;
void main() {
  float age = fract(uTime * 0.055 + iMisc.x + iPos.w);
  vAge = age;
  vUv = position.xy;
  float rise = age * 15.0;
  vec3 c = iPos.xyz + vec3(sin(age * 5.0 + iPos.w * 40.0) * 0.7 * age + age * age * 9.0, rise * (1.0 - 0.35 * age), -age * age * 4.0);
  float size = 0.35 + age * 3.6;
  vec3 r = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 u = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vWp = c + (r * position.x + u * position.y) * size;
  gl_Position = projectionMatrix * viewMatrix * vec4(vWp, 1.0);
}
`;
const SMOKE_FRAG = /* glsl */ `
${WORLD}
varying vec2 vUv;
varying float vAge;
varying vec3 vWp;
void main() {
  float d = length(vUv);
  float n = texture(tNoise, vUv * 0.16 + vec2(vAge * 0.3, -vAge * 0.55)).r;
  float a = smoothstep(1.0, 0.1, d + (n - 0.5) * 1.1) * smoothstep(0.0, 0.05, vAge) * pow(1.0 - vAge, 1.5) * 0.30;
  if (a < 0.003) discard;
  vec3 v = normalize(uCam - vWp);
  float back = pow(max(dot(-v, uMoon), 0.0), 3.0);
  vec3 c = vec3(0.55, 0.60, 0.68) * (ambient(vec3(0.0, 1.0, 0.0)) * 0.9 + uMoonCol * (0.20 + 0.7 * back));
  c += WARM * 0.22 * exp(-vAge * 9.0);
  gl_FragColor = vec4(applyFog(c, vWp), a);
}
`;

export interface ShoreShared { mat: ShaderMaterial; thin: ShaderMaterial; depth: ShaderMaterial; smoke: ShaderMaterial }

export function shoreShared(globals: Uniforms, d: Disposer): ShoreShared {
  return {
    mat: d.add(worldMaterial(globals, {}, { vertexShader: VERT, fragmentShader: FRAG })),
    thin: d.add(worldMaterial(globals, {}, { vertexShader: VERT, fragmentShader: FRAG, defines: { THIN: 1 }, transparent: true })),
    depth: d.add(worldMaterial(globals, {}, { vertexShader: DEPTH_VERT, fragmentShader: 'void main() { gl_FragColor = vec4(1.0); }' })),
    smoke: d.add(worldMaterial(globals, {}, { vertexShader: SMOKE_VERT, fragmentShader: SMOKE_FRAG, transparent: true, depthWrite: false, blending: NormalBlending })),
  };
}

/** The harbour as one mesh: rorbuer, pier, boat, racks, fence, barn kicker, plus course markers. */
export function buildShore(w: WorldData, s: ShoreShared, scene: Object3D, casters: Scene, d: Disposer): Rails {
  const r = stream(w.seed, 'shore-look');
  const ground = (x: number, z: number): number => w.hf.heightAt(x, z);
  const smoke: Smoke[] = [];
  const m = new Mesher();
  w.cabins.forEach((c, k) => cabin(m, c, k, r, ground, smoke));
  pier(m, w);
  const px = w.centreX(COURSE_LENGTH);
  boat(m, px + 7.6, -(COURSE_LENGTH + 40), 0.05);
  boat(m, px - 34, -(COURSE_LENGTH + 62), 0.9);
  for (const [dx, s0] of RACKS) rack(m, px + dx, ground(px + dx, -s0), -s0, 0.2 + r() * 0.3, r);
  barn(m, w);
  const add = (mesher: Mesher, mirrored: boolean, mat = s.mat, built = mesher.build()): void => {
    const g = d.add(built);
    g.computeBoundingSphere();
    const mesh = new Mesh(g, mat);
    if (mirrored) mesh.layers.enable(MIRROR_LAYER);
    mesh.renderOrder = 0.5;
    const cast = new Mesh(g, s.depth);
    scene.add(mesh);
    casters.add(cast);
    d.defer(() => {
      scene.remove(mesh);
      casters.remove(cast);
    });
  };
  add(m, true);
  const mk = new Mesher();
  markers(mk, w, r);
  add(mk, false);
  const rails = new Rails(w, r);
  add(rails.mesher, false, s.thin, rails.geometry);

  const puffs = 9;
  const quad = new PlaneGeometry(2, 2);
  const g = d.add(new InstancedBufferGeometry());
  g.setAttribute('position', quad.attributes.position);
  g.setIndex(quad.index);
  const a = new Float32Array(smoke.length * puffs * 4);
  const b = new Float32Array(smoke.length * puffs * 2);
  smoke.forEach((q, i) => {
    for (let k = 0; k < puffs; k++) {
      a.set([q.x, q.y, q.z, q.seed], (i * puffs + k) * 4);
      b.set([k / puffs, 0], (i * puffs + k) * 2);
    }
  });
  g.setAttribute('iPos', new InstancedBufferAttribute(a, 4));
  g.setAttribute('iMisc', new InstancedBufferAttribute(b, 2));
  g.instanceCount = smoke.length * puffs;
  const mesh = new Mesh(g, s.smoke);
  mesh.frustumCulled = false;
  mesh.renderOrder = 32;
  scene.add(mesh);
  d.defer(() => scene.remove(mesh));
  return rails;
}
