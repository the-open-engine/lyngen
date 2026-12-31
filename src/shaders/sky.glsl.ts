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
void main() {
  vec3 d = normalize(vDir);
  vec3 col = skyBase(d);
  vec3 aur = auroraAt(d, 0.0);
  float glow = dot(aur, vec3(0.33));

  if (d.y > 0.01) {
    vec3 a = abs(d);
    vec2 uv = a.y > a.x && a.y > a.z ? d.xz / a.y : a.x > a.z ? d.zy / a.x + 3.0 : d.xy / a.z + 7.0;
    vec2 g = uv * 46.0;
    vec2 id = floor(g);
    float h = hash21(id);
    if (h > 0.90) {
      vec2 o = vec2(hash21(id + 11.3), hash21(id + 5.9)) * 0.7 + 0.15;
      float r = length(fract(g) - o);
      float mag = pow((h - 0.90) * 10.0, 3.0);
      float tw = 0.82 + 0.18 * sin(uTime * (1.0 + h * 3.0) + h * 900.0);
      col += mix(vec3(0.75, 0.86, 1.0), vec3(1.0, 0.88, 0.74), hash21(id + 2.2)) * smoothstep(0.055 + mag * 0.045, 0.0, r)
        * (0.35 + mag * 1.7) * tw * smoothstep(0.03, 0.30, d.y) / (1.0 + glow * 7.0);
    }
  }
  float m = dot(d, uMoonDir);
  if (m > 0.86) {
    col += vec3(0.55, 0.68, 0.95) * (pow(m, 900.0) * 0.30 + pow(m, 60.0) * 0.07);
    float disc = smoothstep(0.99986, 0.99991, m);
    col = mix(col, vec3(2.1, 2.2, 2.3) * (0.80 + 0.35 * texture2D(uNoise, d.xy * 9.0).r), disc);
  }
  gl_FragColor = vec4(col + aur, 1.0);
}
`;

/**
 * Each curtain is a vertical sheet hanging over a wandering ground curve. For a view azimuth the sheet
 * sits at distance D, so its hem and crown follow from tan(elevation) * D. Everything that depends only on
 * azimuth is solved per column in the vertex shader; pixels do no texture reads at all.
 */
export const AURORA_VERT = /* glsl */ `
precision highp float;
uniform sampler2D uNoise;
uniform float uClock;
uniform vec4 uPhase;
varying float vY;
varying vec4 vReach;
varying vec4 vPower;
varying vec4 vTall;
varying float vVeil;
vec4 wave(float u, float k, float t) {
  float az = u * 6.2831853;
  float ph = uPhase.x + k * 2.1;
  float bend = 0.62 * sin(az + ph + t * 0.6) + 0.30 * sin(az * 2.0 - ph * 1.7 - t * 0.8);
  float fold = texture2D(uNoise, vec2(u * 2.0 + t * 0.10, 0.13 + k * 0.27 + t * 0.05)).r - 0.5;
  float curl = texture2D(uNoise, vec2(u * 5.0 - t * 0.16, 0.61 + k * 0.19)).r - 0.5;
  return vec4(bend + fold * 1.35 + curl * 0.42);
}
void main() {
  float u = position.x * 0.5 + 0.5;
  float t = uClock;
  vY = position.y * 0.5 + 0.5;
  for (int i = 0; i < 4; i++) {
    float k = float(i);
    float base = i == 0 ? 5.4 : i == 1 ? 3.1 : i == 2 ? 1.75 : 8.6;
    float s0 = wave(u, k, t).x;
    float s1 = wave(u + 0.0035, k, t).x;
    float fold = clamp(abs(s1 - s0) * 30.0, 0.0, 1.0);
    float ray = texture2D(uNoise, vec2((u + s0 * 0.05) * 7.0 + t * 0.07, k * 0.31 + 0.07)).a;
    float ray2 = texture2D(uNoise, vec2((u + s0 * 0.05) * 3.0 - t * 0.05, k * 0.17 + 0.4)).r;
    vReach[i] = base * exp(s0 * 0.62);
    vTall[i] = 1.0 / (mix(0.55, 1.5, smoothstep(0.25, 0.75, ray2)) * mix(0.82, 1.2, ray));
    float power = i == 0 ? 1.0 : i == 1 ? 0.66 : i == 2 ? 0.36 : 0.6;
    vPower[i] = power * mix(0.74, 1.26, smoothstep(0.28, 0.72, ray)) * mix(0.18, 1.2, smoothstep(0.32, 0.66, ray2)) * (0.70 + 0.65 * fold);
  }
  vVeil = texture2D(uNoise, vec2(u + t * 0.03, 0.2)).r;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

export const AURORA_FRAG = /* glsl */ `
precision highp float;
varying float vY;
varying vec4 vReach;
varying vec4 vPower;
varying vec4 vTall;
varying float vVeil;
const vec3 LOW = vec3(0.013, 0.523, 0.238);
const vec3 CORE = vec3(0.202, 0.913, 0.434);
const vec3 CROWN = vec3(0.262, 0.150, 0.807);
void main() {
  float y = vY * vY;
  float tanEl = y / sqrt(max(1e-4, 1.0 - y * y));
  vec4 p = (tanEl * vReach - 1.0) / vec4(1.9, 1.9, 1.9, 2.6);
  vec4 q = max(p, vec4(0.0)) * vTall;
  vec4 body = smoothstep(vec4(-0.10), vec4(0.05), p) * exp(-q * 3.0) + 0.15 * exp(-q * 1.1) * smoothstep(vec4(-0.05), vec4(0.3), p);
  vec4 w = body * vPower;
  vec4 core = exp(-q * 5.0);
  vec4 crown = smoothstep(vec4(0.28), vec4(1.1), q) * 0.88;
  vec4 keep = w * (1.0 - crown);
  vec3 sum = LOW * dot(keep, 1.0 - core) + CORE * dot(keep, core) + CROWN * dot(w, crown);
  sum += LOW * 0.05 * vVeil * smoothstep(0.02, 0.2, y) * (1.0 - smoothstep(0.35, 0.95, y));
  gl_FragColor = vec4(sum * 0.50, 1.0);
}
`;
