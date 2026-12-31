import { COMMON, SHADOW, SNOW_LIGHT } from './common.glsl.ts';
import { SNOW_SURFACE } from './snow.glsl.ts';

/** Shutter blur for points: the sprite grows along its screen motion and the fragment draws a capsule in it. */
const STREAK = /* glsl */ `
uniform float uPixels;
uniform vec3 uDrift;
varying vec3 vStreak;
/** Sizes the sprite for a grain of the given pixel width moving at vel past the lens. */
float streak(vec3 p, vec3 vel, vec4 clip, float px, float most) {
  vec4 c = projectionMatrix * viewMatrix * vec4(p - (vel - uDrift) * 0.011, 1.0);
  vec2 d = c.w > 0.15 ? (clip.xy / clip.w - c.xy / c.w) * uPixels / vec2(projectionMatrix[0][0], projectionMatrix[1][1]) : vec2(0.0);
  float len = length(d);
  float full = min(px + len, most);
  vec2 dir = len > 0.01 ? d / len : vec2(1.0, 0.0);
  vStreak = vec3(dir.x, -dir.y, px / full);
  return full;
}
`;
const STREAK_MASK = /* glsl */ `
varying vec3 vStreak;
float capsule(vec2 q) {
  float along = dot(q, vStreak.xy);
  float half1 = max(0.0, 0.5 - vStreak.z * 0.5);
  float r = length(q - vStreak.xy * clamp(along, -half1, half1)) / (vStreak.z * 0.5);
  return smoothstep(1.0, 0.25, r);
}
`;

/** Stateless snow: the CPU writes a spawn record, the GPU integrates drag, gravity and wind. */
export const SPRAY_VERT = /* glsl */ `
${COMMON}
attribute vec4 birth;
attribute vec4 motion;
uniform float uFxTime;
uniform sampler2D uLight;
/** The skier's middle, and how firmly the air between them and the lens is kept clear. */
uniform vec4 uKeep;
${STREAK}
varying float vAlpha;
varying float vSeed;
varying float vGrain;
varying vec3 vWorld;
varying vec3 vLit;
void main() {
  float age = uFxTime - birth.w;
  float life = motion.w > 1.0 ? fract(motion.w) * 4.0 : 0.6;
  float size = floor(motion.w) * 0.01;
  vSeed = fract(birth.w * 91.7 + birth.x * 3.1 + birth.y * 7.7);
  // Two populations: heavy bright grains that fly true, and light smoke that stalls and hangs.
  vGrain = step(vSeed, 0.56);
  life *= mix(1.35, 0.85, vGrain);
  float k = age / life;
  if (age < 0.0 || k >= 1.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    vAlpha = 0.0;
    vWorld = vLit = vStreak = vec3(0.0);
    return;
  }
  float drag = mix(3.1, 1.25, vGrain);
  float fall = mix(0.75, 3.4, vGrain);
  float e = (1.0 - exp(-drag * age)) / drag;
  vec3 p = birth.xyz + motion.xyz * e;
  p.y -= fall * age * age * (1.0 - 0.35 * k);
  p.x += mix(0.9, 0.3, vGrain) * age * age;
  vWorld = p;
  vec4 v = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * v;
  float d = max(-v.z, 0.2);
  float px = uPixels / d;
  if (vGrain > 0.5) {
    vec3 vel = motion.xyz * exp(-drag * age) - vec3(0.0, 2.0 * fall * age, 0.0);
    gl_PointSize = streak(p, vel, gl_Position, max(1.3, (0.006 + size * 0.030) * px), 30.0);
    vAlpha = smoothstep(0.0, 0.05, k) * (1.0 - k * k) * mix(1.0, 0.45, clamp(1.0 - vStreak.z * 2.0, 0.0, 1.0)) * smoothstep(1.2, 5.0, d) * 0.85;
  } else {
    gl_PointSize = clamp((0.10 + size * (1.1 + 4.6 * sqrt(k))) * px, 2.0, 170.0);
    vStreak = vec3(1.0, 0.0, 1.0);
    vAlpha = smoothstep(0.0, 0.10, k) * pow(1.0 - k, 1.35) * smoothstep(1.0, 6.5, d) * mix(0.26, 0.66, smoothstep(0.05, 0.18, size));
  }
  if (uKeep.w > 0.01) {
    // Snow thrown up by a landing never stands in front of the body that is absorbing it.
    vec4 bv = viewMatrix * vec4(uKeep.xyz, 1.0);
    float bd = max(-bv.z, 0.5);
    vec4 bc = projectionMatrix * bv;
    vec2 off = (gl_Position.xy / gl_Position.w - bc.xy / bc.w) / vec2(projectionMatrix[0][0], projectionMatrix[1][1]) * bd;
    vec2 body = vec2(0.42, 0.98) + gl_PointSize * 0.36 * bd / uPixels;
    float clear = smoothstep(0.72, 1.12, length(off / body));
    vAlpha *= mix(1.0, max(clear, 0.05), uKeep.w * step(d, bd + 0.35));
  }
  vec3 V = normalize(p - cameraPosition);
  // Forward scatter: plumes glow when the moon is behind them.
  float back = pow(max(dot(V, uMoonDir), 0.0), 3.0);
  // The cloud stands in the same moonlight or mountain shadow as the slope under it.
  float reach = moonReach(p.y) * textureLod(uLight, vec2((p.x + 512.0) * 0.5 + 0.5, (256.0 - p.z) * 0.5 + 0.5) / vec2(513.0, 1281.0), 1.0).r;
  vLit = SKYLIGHT * 1.35 + vec3(0.05, 0.08, 0.13) + uMoonColor * reach * (0.56 + 0.50 * back) + warmLight(p, -V) * 0.8;
}
`;
export const SPRAY_FRAG = /* glsl */ `
${COMMON}
${STREAK_MASK}
varying float vAlpha;
varying float vSeed;
varying float vGrain;
varying vec3 vWorld;
varying vec3 vLit;
void main() {
  vec2 q = gl_PointCoord - 0.5;
  if (vGrain > 0.5) {
    float a = capsule(q) * vAlpha;
    if (a < 0.02) discard;
    gl_FragColor = vec4(applyFog(vLit * 1.5, vWorld), a);
    return;
  }
  float r = length(q) * 2.0;
  if (r > 1.0) discard;
  // Billow: a soft body torn by two scales of noise, lit on the side that faces the moon.
  float turn = vSeed * 6.283;
  vec2 s = mat2(cos(turn), -sin(turn), sin(turn), cos(turn)) * q;
  vec4 n1 = texture2D(uNoise, s * 0.13 + vSeed * vec2(7.3, 3.7));
  vec4 n2 = texture2D(uNoise, s * 0.36 + vSeed * vec2(2.1, 9.1));
  float body = 1.0 - r * r;
  float dense = clamp(body * 1.25 - 0.30 + (n1.r - 0.5) * 1.5 + (n2.a - 0.5) * 0.9, 0.0, 1.0);
  float a = dense * dense * (3.0 - 2.0 * dense) * smoothstep(0.0, 0.35, body) * vAlpha;
  if (a < 0.004) discard;
  vec3 mv = mat3(viewMatrix) * uMoonDir;
  float side = 0.72 + 0.55 * dot(vec2(q.x, -q.y) * 2.0, mv.xy) + (n1.r - 0.5) * 0.6;
  gl_FragColor = vec4(applyFog(vLit * clamp(side, 0.30, 1.7), vWorld), a);
}
`;

/** Snowfall wraps in a box around the lens, so the same flakes always fill the view. */
export const FLAKE_VERT = /* glsl */ `
uniform float uFxTime;
uniform vec3 uFlow;
${STREAK}
varying float vAlpha;
void main() {
  vec3 box = vec3(26.0, 18.0, 26.0);
  vec3 p = position * box;
  p += uFlow + vec3(sin(uFxTime * 0.7 + position.y * 40.0), 0.0, cos(uFxTime * 0.6 + position.x * 40.0)) * 0.35;
  p = mod(p - cameraPosition, box) - box * 0.5;
  vec4 v = viewMatrix * vec4(p + cameraPosition, 1.0);
  gl_Position = projectionMatrix * v;
  float d = max(-v.z, 0.1);
  float px = clamp((0.012 + 0.018 * fract(position.x * 57.0)) * uPixels / d, 1.1, 6.0);
  gl_PointSize = streak(p + cameraPosition, vec3(0.9, -0.85, -0.6), gl_Position, px * 0.8, 40.0);
  vAlpha = smoothstep(0.8, 2.5, d) * (1.0 - smoothstep(8.0, 13.0, d)) * mix(0.10, 0.44, vStreak.z);
}
`;
export const FLAKE_FRAG = /* glsl */ `
precision highp float;
${STREAK_MASK}
varying float vAlpha;
void main() {
  float a = capsule(gl_PointCoord - 0.5) * vAlpha;
  if (a < 0.01) discard;
  gl_FragColor = vec4(0.72, 0.82, 0.98, a);
}
`;

/** One ribbon under both skis. info: metres across, strength, half the stance, skid. lean: signed edge. */
export const TRACK_VERT = /* glsl */ `
${COMMON}
attribute vec4 info;
attribute vec3 side;
varying vec4 vInfo;
varying vec3 vSide;
varying vec3 vWorld;
varying vec2 vFieldUv;
varying vec4 vAir;
varying vec3 vAurora;
void main() {
  vInfo = info;
  vSide = side;
  vWorld = position;
  vFieldUv = vec2((position.x + 512.0) * 0.5 + 0.5, (256.0 - position.z) * 0.5 + 0.5) / vec2(513.0, 1281.0);
  vAir = airAt(vWorld);
  vAurora = auroraAt(normalize(vec3(0.0, 0.5, -0.65)), 6.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
  gl_Position.z -= 0.00035 * gl_Position.w + 0.012;
}
`;
/** The groove is the same snow, lit by the same light, pressed into a new shape. */
export const TRACK_FRAG = /* glsl */ `
${COMMON}
${SHADOW}
${SNOW_LIGHT}
${SNOW_SURFACE}
varying vec4 vInfo;
varying vec3 vSide;
varying vec3 vWorld;
varying vec2 vFieldUv;
varying vec4 vAir;
varying vec3 vAurora;

/** Slope and depth of one ski's trough, x metres from its middle; w its half width, throwTo the side snow piles up on. */
vec2 trough(float x, float w, float throwTo) {
  float a = abs(x);
  float s = sign(x);
  float wall = smoothstep(w * 0.40, w * 0.85, a) * (1.0 - smoothstep(w * 0.90, w * 1.25, a));
  float heap = 0.55 + 0.75 * clamp(s * throwTo, -0.6, 1.0);
  float lip = smoothstep(w * 1.10, w * 1.35, a) * (1.0 - smoothstep(w * 1.5, w * 2.3, a));
  float sunk = 1.0 - smoothstep(w * 0.60, w * 1.15, a);
  return vec2(s * (wall * 1.15 - lip * 0.42 * heap), sunk);
}

void main() {
  float a = vInfo.y;
  if (a < 0.01) discard;
  vec3 toCam = cameraPosition - vWorld;
  float dist = length(toCam);
  vec3 V = toCam / dist;
  vec2 right = normalize(vSide.xy);
  float skid = vInfo.w;
  vec4 n = texture2D(uNoise, vWorld.xz * 0.42);
  vec4 fine = texture2D(uNoise, vWorld.xz * 1.7);
  // Look down into the trough rather than at a decal.
  float x = vInfo.x + (n.r - 0.5) * (0.035 + 0.10 * skid) - dot(V.xz, right) / max(V.y, 0.25) * 0.045;
  float lean = vSide.z;
  float w = mix(0.095 + 0.045 * abs(lean), 0.30, skid) * mix(0.45, 1.0, smoothstep(0.0, 0.7, a));
  vec2 cut = trough(x - vInfo.z, w, -lean) + trough(x + vInfo.z, w, -lean);
  float press = 0.42 + 0.58 * clamp(abs(lean) * 1.5 + skid, 0.0, 1.0);
  float reach = 1.0 - smoothstep(w * 1.7, w * 2.4, abs(abs(x) - vInfo.z));
  // Clods thrown up beside the cut, and the ribbed scrape of a skid.
  vec2 crumb = (fine.gb - 0.5) * (0.35 + 1.1 * skid) + (n.gb - 0.5) * 0.5 * skid;
  vec2 slope = right * cut.x * press * mix(1.0, 0.38, skid) + crumb * (0.4 + cut.y);
  float far = 1.0 - smoothstep(60.0, 190.0, dist) * 0.55;
  vec3 col = snowAt(vWorld, vFieldUv, V, dist, slope * far, clamp(cut.y, 0.0, 0.9), clamp(cut.y, 0.0, 1.0) * 0.40 * press, vAurora);
  col += crystals(vWorld.xz, V, dist) * 0.6;
  col += vec3(0.010, 0.050, 0.170) * clamp(cut.y, 0.0, 1.0) * gSky * 0.55 * smoothstep(0.05, 0.5, gDirect);
  gl_FragColor = vec4(mix(col, vAir.rgb, vAir.a), clamp(reach * a, 0.0, 1.0));
}
`;

/** A landing pressed into the snow. spot: metres across and along the hollow, its right axis; look: half width, half length, depth, ski gap. */
export const CRATER_VERT = /* glsl */ `
${COMMON}
attribute vec4 spot;
attribute vec4 look;
varying vec4 vSpot;
varying vec4 vLook;
varying vec3 vWorld;
varying vec2 vFieldUv;
varying vec4 vAir;
varying vec3 vAurora;
void main() {
  vSpot = spot;
  vLook = look;
  vWorld = position;
  vFieldUv = vec2((position.x + 512.0) * 0.5 + 0.5, (256.0 - position.z) * 0.5 + 0.5) / vec2(513.0, 1281.0);
  vAir = airAt(vWorld);
  vAurora = auroraAt(normalize(vec3(0.0, 0.5, -0.65)), 6.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
  gl_Position.z -= 0.00030 * gl_Position.w + 0.010;
}
`;
export const CRATER_FRAG = /* glsl */ `
${COMMON}
${SHADOW}
${SNOW_LIGHT}
${SNOW_SURFACE}
varying vec4 vSpot;
varying vec4 vLook;
varying vec3 vWorld;
varying vec2 vFieldUv;
varying vec4 vAir;
varying vec3 vAurora;
/** Height of the pressed snow, metres, in the frame of the hollow (across, ahead); z of the result is the distance ratio. */
vec2 crater(vec2 q, float torn) {
  // The heels strike first and the scoop shallows out ahead, toward where the tracks run on.
  float b = vLook.y * (q.y > 0.0 ? 1.12 : 0.88);
  float r = length(vec2(max(abs(q.x) - vLook.w, 0.0) / vLook.x + abs(q.x) * 0.25, q.y / b)) + torn;
  float ridge = exp(-pow(q.x / 0.13, 2.0)) * 0.30 * smoothstep(0.06, 0.16, vLook.w);
  float bowl = -(1.0 - smoothstep(0.0, 1.08, r)) * (1.0 - ridge) * mix(1.0, 0.45, smoothstep(0.0, b, q.y));
  float thrown = 0.40 + 0.35 * clamp(-q.y / b, -0.6, 1.0) + 0.45 * smoothstep(0.2, 0.9, abs(q.x) / vLook.x);
  float rim = exp(-pow((r - 1.16) / 0.21, 2.0)) * thrown * smoothstep(1.05, 0.55, q.y / b);
  return vec2((bowl + rim * 0.62) * vLook.z, r);
}
void main() {
  if (vLook.z < 0.005) discard;
  vec3 toCam = cameraPosition - vWorld;
  float dist = length(toCam);
  vec3 V = toCam / dist;
  vec4 n = texture2D(uNoise, vWorld.xz * 0.34);
  vec4 fine = texture2D(uNoise, vWorld.xz * 1.5);
  float torn = (n.r - 0.5) * 0.62 + (fine.r - 0.5) * 0.10;
  vec2 right = vSpot.zw;
  vec2 ahead = vec2(right.y, -right.x);
  // Look down into the hollow rather than at a decal.
  vec2 q = vSpot.xy;
  vec2 lean = vec2(dot(V.xz, right), dot(V.xz, ahead)) / max(V.y, 0.25);
  q += lean * min(crater(q, torn).x, 0.0) * 0.8;
  vec2 h = crater(q, torn);
  float mask = 1.0 - smoothstep(1.30, 1.62, h.y);
  if (mask < 0.01) discard;
  const float E = 0.08;
  vec2 slope = vec2(crater(q + vec2(E, 0.0), torn).x - h.x, crater(q + vec2(0.0, E), torn).x - h.x) / E;
  float sunk = clamp(-h.x / vLook.z, 0.0, 1.0);
  float edge = smoothstep(0.75, 1.05, h.y) * (1.0 - smoothstep(1.2, 1.6, h.y));
  // Broken slab and clods on the rim, pressed smooth at the bottom.
  vec2 crumb = (fine.gb - 0.5) * (0.20 + 0.95 * edge) + (n.gb - 0.5) * 0.45 * edge;
  vec2 cut = (right * slope.x + ahead * slope.y) * 1.05 + crumb;
  vec3 col = snowAt(vWorld, vFieldUv, V, dist, cut, clamp(sunk * 1.4, 0.0, 0.9), sunk * 0.42, vAurora);
  col += crystals(vWorld.xz, V, dist) * 0.6;
  gl_FragColor = vec4(mix(col, vAir.rgb, vAir.a), mask);
}
`;
