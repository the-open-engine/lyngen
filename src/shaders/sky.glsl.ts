import { COMMON } from './common.glsl.ts';

export const SKY_VERT = /* glsl */ `
uniform mat4 uInvProj;
uniform mat4 uInvView;
varying vec3 vDir;
void main() {
  gl_Position = vec4(position.xy, 1.0, 1.0);
  vec4 v = uInvProj * vec4(position.xy, 1.0, 1.0);
  vDir = (uInvView * vec4(v.xyz / v.w, 0.0)).xyz;
}
`;

export const SKY_FRAG = /* glsl */ `
${COMMON}
varying vec3 vDir;
vec3 stars(vec3 d, float cells, float rare, float glow) {
  vec3 a = abs(d);
  vec2 uv = a.y > a.x && a.y > a.z ? d.xz / a.y : a.x > a.z ? d.zy / a.x + 3.0 : d.xy / a.z + 7.0;
  vec2 g = uv * cells;
  vec2 id = floor(g);
  float h = hash21(id);
  if (h < rare) return vec3(0.0);
  vec2 o = vec2(hash21(id + 11.3), hash21(id + 5.9)) * 0.7 + 0.15;
  float r = length(fract(g) - o);
  float mag = pow((h - rare) / (1.0 - rare), 4.0);
  float tw = 0.80 + 0.20 * sin(uTime * (1.0 + h * 3.0) + h * 900.0);
  float px = cells / 640.0;
  float disc = smoothstep(px * (0.8 + mag * 1.0), 0.0, r);
  return mix(vec3(0.70, 0.84, 1.0), vec3(1.0, 0.86, 0.70), hash21(id + 2.2)) * disc * (0.30 + mag * 2.6) * tw / (1.0 + glow * 6.0);
}
void main() {
  vec3 d = normalize(vDir);
  vec3 col = skyBase(d);
  vec3 aur = auroraAt(d, 0.0);
  float glow = dot(aur, vec3(0.33));
  if (d.y > 0.01) {
    float up = smoothstep(0.04, 0.32, d.y);
    col += (stars(d, 34.0, 0.93, glow) + stars(d, 88.0, 0.90, glow) * 0.42) * up;
    // Thin ice cloud, combed by the high wind and edged by the moon.
    vec2 c = d.xz / (d.y + 0.22);
    float veil = texture2D(uNoise, vec2(c.x * 0.055 + c.y * 0.030, c.y * 0.21 - c.x * 0.06) + uTime * 0.0006).r;
    veil *= texture2D(uNoise, c * 0.043 + 0.3).r;
    col = mix(col, SKYLIGHT * 0.75 + vec3(0.02, 0.03, 0.05), smoothstep(0.24, 0.52, veil) * 0.34 * smoothstep(0.02, 0.2, d.y));
  }
  float m = dot(d, uMoonDir);
  if (m > 0.80) {
    col += vec3(0.55, 0.68, 0.95) * (pow(m, 1400.0) * 0.55 + pow(m, 90.0) * 0.10 + pow(m, 14.0) * 0.035);
    // 22 degree halo in the ice crystals.
    float ring = (acos(min(m, 1.0)) - 0.384) / 0.018;
    col += vec3(0.42, 0.54, 0.74) * exp(-ring * ring) * 0.030 * step(0.0, d.y);
    float disc = smoothstep(0.99980, 0.99987, m);
    col = mix(col, vec3(3.0, 3.1, 3.2) * (0.72 + 0.45 * texture2D(uNoise, d.xy * 7.0).r), disc);
  }
  gl_FragColor = vec4(col + aur, 1.0);
}
`;

/**
 * Curtains are vertical sheets hung over winding ground curves, drawn as strips straight into the sky
 * panorama. A sheet may double back on itself, so its folds overlap and glow as real ones do.
 * Units: the lower hem hangs at height 1.
 */
export const AURORA_VERT = /* glsl */ `
precision highp float;
uniform sampler2D uNoise;
uniform float uClock;
uniform vec4 uPhase;
attribute vec4 strip;
varying float vS;
varying float vD;
varying float vFold;
varying vec3 vLook;
varying float vEnd;
vec2 base(float t, float k) {
  float az, D;
  float ph = uPhase.x;
  if (k < 0.5) {
    // The great sweep: overhead on the dark side, sinking toward the light at the mouth of the fjord.
    float u = uPhase.y > 0.0 ? t : 1.0 - t;
    az = uPhase.y * mix(-2.1, 1.75, u) + 0.12 * sin(ph);
    D = 3.0 + 6.4 * smoothstep(0.12, 0.92, u) + 1.1 * sin(u * 9.0 + ph);
  } else if (k < 1.5) {
    az = mix(2.7, -1.35, t) + 0.35 * cos(ph * 1.3);
    D = 1.75 + 1.9 * t * t + 0.5 * sin(t * 5.0 + ph);
  } else {
    az = mix(-2.9, 2.9, t);
    D = 11.5 + 1.8 * sin(t * 7.0 + ph * 1.7);
  }
  return vec2(az, D);
}
vec2 ground(float t, float k) {
  vec2 b = base(t, k);
  float ph = uPhase.x + k * 2.4;
  float T = uClock;
  float size = k < 0.5 ? 1.0 : k < 1.5 ? 0.42 : 1.3;
  vec2 out1 = vec2(sin(b.x), -cos(b.x));
  // Three scales of folding: the great sweep, the drapes and the frills.
  vec2 o = 1.05 * vec2(sin(t * 15.0 + ph + T * 0.35), cos(t * 12.0 - ph * 1.3 - T * 0.28));
  o += 0.26 * vec2(sin(t * 47.0 - ph * 2.0 - T * 0.9), cos(t * 41.0 + ph * 1.7 + T * 0.75));
  o += 0.30 * vec2(cos(t * 27.0 + ph * 3.1 + T * 0.5), sin(t * 31.0 - ph + T * 0.6));
  o += 0.055 * vec2(sin(t * 139.0 + ph - T * 1.6), cos(t * 113.0 - ph * 2.2 + T * 1.3));
  // Folds swing freely toward and away from the eye but only part way along the sheet, so the hem waves deeply
  // and the curtain seldom doubles far enough back to show a loose end.
  float swing = dot(o, vec2(-out1.y, out1.x));
  vec2 p = out1 * (b.y + size * dot(o, out1)) + vec2(-out1.y, out1.x) * size * swing * 0.31;
  return p;
}
void main() {
  float t = strip.x;
  float k = strip.z;
  vec2 p = ground(t, k);
  vec2 q = ground(t + 0.0012, k);
  vec2 along = q - p;
  float D = length(p);
  float az0 = base(t, k).x;
  float az = atan(p.x, -p.y);
  az += 6.2831853 * floor((az0 - az) / 6.2831853 + 0.5);
  float side = abs(p.x * along.y - p.y * along.x) / D;
  vFold = min(length(along) / max(side, 1e-5), 2.2);
  vS = t;
  vD = D;
  float wide = texture2D(uNoise, vec2(t * 1.1 - uClock * 0.012, k * 0.37 + 0.55)).r;
  float power = k < 0.5 ? 1.0 : k < 1.5 ? 0.62 : 0.42;
  vLook = vec3(k, power * mix(0.10, 1.25, smoothstep(0.32, 0.66, wide)), k < 1.5 ? mix(0.7, 1.5, wide) : 0.6);
  // Where a sheet turns back on itself it runs edge-on to the eye. The light thins into the turn there,
  // so a fold closes softly instead of stopping at a ruled line.
  float turn = smoothstep(0.05, 0.88, side / max(length(along), 1e-6));
  turn *= sqrt(turn);
  vEnd = smoothstep(0.0, 0.16, t) * smoothstep(1.0, 0.84, t) * turn;
  float h = mix(0.86, 4.6, strip.y);
  float el = h / D;
  float v = sqrt(el / sqrt(1.0 + el * el));
  gl_Position = vec4(az / 3.14159265 + strip.w * 2.0, v * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const AURORA_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uNoise;
uniform float uClock;
uniform vec2 uSize;
varying float vS;
varying float vD;
varying float vFold;
varying vec3 vLook;
varying float vEnd;
const vec3 HEM = vec3(0.330, 1.000, 0.480);
const vec3 BODY = vec3(0.020, 0.560, 0.270);
const vec3 CROWN = vec3(0.270, 0.110, 0.700);
const vec3 FRINGE = vec3(0.900, 0.160, 0.440);
void main() {
  float v = gl_FragCoord.y / uSize.y;
  float sn = v * v;
  float h = sn / sqrt(max(1e-4, 1.0 - sn * sn)) * vD;
  float k = vLook.x;
  float ray = texture2D(uNoise, vec2(vS * 11.0 + uClock * 0.05, k * 0.31 + 0.07)).a;
  float fine = texture2D(uNoise, vec2(vS * 37.0 - uClock * 0.09, k * 0.23 + 0.61)).a;
  float r = smoothstep(0.22, 0.80, ray) * 0.62 + smoothstep(0.25, 0.8, fine) * 0.38;
  float q = (h - 1.0) / (vLook.z * mix(0.45, 1.35, r));
  float hem = smoothstep(-0.050, 0.035, q);
  float a = max(q, 0.0);
  float glow = exp(-a * 3.1) * mix(0.55, 1.35, r) + 0.16 * exp(-a * 1.05) * r;
  vec3 c = mix(BODY, HEM, exp(-a * 7.5));
  c = mix(c, CROWN, smoothstep(0.42, 1.45, a) * 0.92);
  vec3 sum = c * glow * hem + FRINGE * exp(-pow((q + 0.020) / 0.030, 2.0)) * 0.26 * r;
  sum *= vLook.y * vEnd * (0.55 + 0.26 * vFold) * 0.40;
  gl_FragColor = vec4(sum * smoothstep(4.6, 3.2, h), 1.0);
}
`;
