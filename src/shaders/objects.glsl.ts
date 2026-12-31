import { COMMON, SHADOW } from './common.glsl.ts';

/** Trees: vertex colour carries bark, needles and snow; uv.x < 0 marks solid geometry. */
export const TREE_VERT = /* glsl */ `
${COMMON}
varying vec4 vAir;
varying vec3 vAurora;
attribute vec3 color;
attribute float bend;
attribute vec4 iInfo;
varying vec3 vColor;
varying vec3 vWorld;
varying vec3 vN;
varying vec2 vUv;
varying float vH;
void main() {
  vec3 p = position;
  float sway = bend * bend * (0.020 + 0.075 * uWind);
  float ph = iInfo.x * 6.283;
  p.x += sway * sin(uTime * 1.7 + ph + p.y * 0.35);
  p.z += sway * 0.7 * sin(uTime * 1.3 + ph * 1.7);
  vec4 w = instanceMatrix * vec4(p, 1.0);
  vWorld = w.xyz;
  vN = mat3(instanceMatrix) * normal;
  vColor = color * (0.86 + 0.28 * iInfo.x);
  vUv = uv;
  vH = position.y;
  vAir = airAt(vWorld);
  vAurora = auroraAt(normalize(vec3(0.0, 0.6, -0.55)), 5.0);
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

export const TREE_FRAG = /* glsl */ `
${COMMON}
${SHADOW}
varying vec4 vAir;
varying vec3 vAurora;
uniform sampler2D uTwigs;
varying vec3 vColor;
varying vec3 vWorld;
varying vec3 vN;
varying vec2 vUv;
varying float vH;
void main() {
  float dist = length(cameraPosition - vWorld);
  if (dist < 3.0 && hash21(gl_FragCoord.xy) > smoothstep(1.0, 3.0, dist)) discard;
  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N = -N;
  float thin = 0.0;
  vec3 alb = vColor;
  if (vUv.x >= 0.0) {
    vec4 t = texture2D(uTwigs, vUv);
    if (t.a < 0.34) discard;
    alb = mix(alb, alb * (0.6 + t.r), 0.7);
    thin = 1.0;
    N = normalize(vec3(N.x, abs(N.y) + 0.5, N.z));
  }
  float shadow = dist < 60.0 ? shadowAt(vWorld + N * 0.12) : 1.0;
  float ndl = clamp((dot(N, uMoonDir) + 0.25) / 1.25, 0.0, 1.0);
  float ao = mix(0.55, 1.0, smoothstep(0.0, 3.5, vH));
  vec3 V = normalize(cameraPosition - vWorld);
  float rim = pow(1.0 - abs(dot(N, V)), 3.0);
  vec3 ambient = vec3(0.070, 0.145, 0.32) * (0.75 + 0.4 * N.y) + vAurora * (0.24 - 0.14 * N.z);
  vec3 col = alb * (uMoonColor * ndl * mix(0.35, 0.95, shadow) + ambient * ao + warmLight(vWorld, N) * 1.25);
  col += vec3(0.07, 0.13, 0.24) * rim * 0.35 * (1.0 - thin);
  gl_FragColor = vec4(mix(col, vAir.rgb, vAir.a), 1.0);
}
`;

export const ROCK_VERT = /* glsl */ `
${COMMON}
varying vec4 vAir;
varying vec3 vAurora;
varying vec3 vWorld;
varying float vH;
void main() {
  vec4 w = instanceMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  vH = position.y;
  vAir = airAt(vWorld);
  vAurora = auroraAt(normalize(vec3(0.0, 0.6, -0.55)), 5.0);
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

export const ROCK_FRAG = /* glsl */ `
${COMMON}
${SHADOW}
varying vec4 vAir;
varying vec3 vAurora;
varying vec3 vWorld;
varying float vH;
void main() {
  vec3 N = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
  vec4 t = texture2D(uNoise, vec2(vWorld.x + vWorld.z, vWorld.y * 1.4) * 0.19);
  vec4 t2 = texture2D(uNoise, vWorld.xz * 0.4);
  vec3 Nd = normalize(N + vec3(t.g - 0.5, t2.g - 0.5, t.b - 0.5) * 0.7);
  float dist = length(cameraPosition - vWorld);
  float shadow = dist < 80.0 ? shadowAt(vWorld + N * 0.1) : 1.0;
  // Snow only caps the very top, so a boulder always reads darker than the slope behind it.
  float snow = smoothstep(0.80, 0.94, N.y + (t2.r - 0.5) * 0.35) * 0.85 + smoothstep(0.10, 0.0, vH + (t2.a - 0.5) * 0.08);
  snow = clamp(snow, 0.0, 1.0);
  vec3 alb = mix(mix(vec3(0.026, 0.036, 0.058), vec3(0.102, 0.138, 0.216), t.a * 0.65), vec3(0.88, 0.93, 1.0), snow);
  float ndl = clamp((dot(Nd, uMoonDir) + mix(0.0, 0.2, snow)) / mix(1.0, 1.2, snow), 0.0, 1.0);
  vec3 col = alb * (uMoonColor * ndl * shadow * mix(1.35, 0.8, snow) + vec3(0.070, 0.145, 0.32) * (0.8 + 0.3 * N.y) + warmLight(vWorld, Nd));
  gl_FragColor = vec4(mix(col, vAir.rgb, vAir.a), 1.0);
}
`;

/** Cabins, pier, boat, cairns: vertex colour plus aux = (emissive, board spacing). */
export const PROP_VERT = /* glsl */ `
${COMMON}
varying vec4 vAir;
varying vec3 vAurora;
attribute vec3 color;
attribute vec2 aux;
#ifdef USE_INSTANCING
attribute float iLit;
#endif
varying vec3 vColor;
varying vec3 vWorld;
varying vec3 vN;
varying vec2 vAux;
varying float vLit;
varying vec2 vBoard;
void main() {
  #ifdef USE_INSTANCING
  vec4 w = instanceMatrix * vec4(position, 1.0);
  vN = mat3(instanceMatrix) * normal;
  vLit = iLit;
  #else
  vec4 w = vec4(position, 1.0);
  vN = normal;
  vLit = 1.0;
  #endif
  vWorld = w.xyz;
  vColor = color;
  vAux = aux;
  vBoard = uv;
  vAir = airAt(vWorld);
  vAurora = auroraAt(normalize(vec3(0.0, 0.6, -0.55)), 5.0);
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

export const PROP_FRAG = /* glsl */ `
${COMMON}
${SHADOW}
varying vec4 vAir;
varying vec3 vAurora;
varying vec3 vColor;
varying vec3 vWorld;
varying vec3 vN;
varying vec2 vAux;
varying float vLit;
varying vec2 vBoard;
void main() {
  vec3 N = normalize(vN);
  float dist = length(cameraPosition - vWorld);
  vec3 alb = vColor;
  if (vAux.y > 0.0) {
    float b = abs(fract(vBoard.x / vAux.y) - 0.5);
    alb *= mix(1.0, 0.62 + 0.38 * smoothstep(0.02, 0.10, b), 1.0 - smoothstep(40.0, 120.0, dist));
    alb *= 0.85 + 0.3 * texture2D(uNoise, vec2(floor(vBoard.x / vAux.y) * 0.13, vBoard.y * 0.05)).r;
  }
  float shadow = dist < 60.0 ? shadowAt(vWorld + N * 0.1) : 1.0;
  float ndl = clamp((dot(N, uMoonDir) + 0.15) / 1.15, 0.0, 1.0);
  vec3 col = alb * (uMoonColor * ndl * shadow * 0.95 + vec3(0.085, 0.165, 0.34) * (0.8 + 0.35 * N.y) + warmLight(vWorld, N) * 0.9);
  float lit = mix(0.35, 1.0, vLit);
  col = mix(col, AMBER * vAux.x * lit, step(0.01, vAux.x));
  gl_FragColor = vec4(mix(col, vAir.rgb, vAir.a), 1.0);
}
`;

/** Skier: one mesh, each vertex tagged with the rigid part that moves it. */
export const SKIER_VERT = /* glsl */ `
${COMMON}
varying vec4 vAir;
varying vec3 vAurora;
attribute vec3 color;
attribute vec2 tag;
uniform mat4 uParts[24];
varying vec3 vColor;
varying vec3 vWorld;
varying vec3 vN;
varying float vGloss;
void main() {
  mat4 m = uParts[int(tag.x + 0.5)];
  vec4 w = m * vec4(position, 1.0);
  vWorld = w.xyz;
  vN = mat3(m) * normal;
  vColor = color;
  vGloss = tag.y;
  vAir = airAt(vWorld);
  vAurora = auroraAt(normalize(vec3(0.0, 0.6, -0.55)), 5.0);
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

export const SKIER_FRAG = /* glsl */ `
${COMMON}
${SHADOW}
varying vec4 vAir;
varying vec3 vAurora;
uniform float uPulse;
varying vec3 vColor;
varying vec3 vWorld;
varying vec3 vN;
varying float vGloss;
void main() {
  vec3 N = normalize(vN);
  vec3 V = normalize(cameraPosition - vWorld);
  float shadow = shadowAt(vWorld + N * 0.03);
  float ndl = clamp((dot(N, uMoonDir) + 0.30) / 1.30, 0.0, 1.0);
  vec3 sky = vec3(0.105, 0.160, 0.29) * (0.80 + 0.35 * N.y);
  vec3 bounce = vec3(0.16, 0.22, 0.34) * clamp(0.5 - N.y * 0.5, 0.0, 1.0);
  vec3 col = vColor * (uMoonColor * ndl * mix(0.35, 1.0, shadow) * 1.05 + sky + bounce + vec3(0.10, 0.07, 0.05));
  float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0);
  col += (uMoonColor * 0.26 * max(dot(N, uMoonDir) + 0.4, 0.0) + vec3(0.03, 0.10, 0.08) * uAuroraGain) * rim;
  if (vGloss > 0.05) {
    vec3 R = reflect(-V, N);
    vec3 env = skyBase(R) * 0.8 + auroraAt(normalize(vec3(R.x, abs(R.y) + 0.12, R.z)), 2.0) * 1.3;
    float f = vGloss * (0.10 + 0.9 * pow(1.0 - max(dot(N, V), 0.0), 4.0));
    col += env * f + uMoonColor * pow(max(dot(N, normalize(V + uMoonDir)), 0.0), 60.0) * vGloss * 0.7 * shadow;
  }
  if (vGloss < -0.5) col = LAMP * 5.0;
  col += vec3(0.35, 0.55, 0.9) * rim * uPulse;
  gl_FragColor = vec4(mix(col, vAir.rgb, vAir.a), 1.0);
}
`;

export const DEPTH_FRAG = /* glsl */ `void main() { gl_FragColor = vec4(1.0); }`;
export const DEPTH_INSTANCED_VERT = /* glsl */ `
void main() { gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4(position, 1.0); }
`;
export const DEPTH_SKIER_VERT = /* glsl */ `
attribute vec2 tag;
uniform mat4 uParts[24];
void main() { gl_Position = projectionMatrix * viewMatrix * uParts[int(tag.x + 0.5)] * vec4(position, 1.0); }
`;

/** Warm halos that never shrink below a readable dot, so the village is visible from the summit. */
export const GLOW_VERT = /* glsl */ `
attribute vec4 glow;
uniform float uPixels;
varying float vPower;
varying float vCore;
void main() {
  vec4 v = viewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * v;
  float d = max(-v.z, 0.1);
  float px = glow.x * uPixels / d;
  float seen = max(px, 8.5 * uPixels / 700.0);
  gl_PointSize = min(seen, 220.0);
  vPower = glow.y * mix(1.0, 1.7, smoothstep(300.0, 1800.0, d)) * smoothstep(0.6, 4.0, d);
  vCore = smoothstep(30.0, 6.0, px);
  gl_Position.z -= 0.0006 * gl_Position.w;
}
`;
export const GLOW_FRAG = /* glsl */ `
precision highp float;
varying float vPower;
varying float vCore;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  if (r > 1.0) discard;
  float halo = pow(1.0 - r, 2.6) * 0.42;
  float core = smoothstep(0.55, 0.0, r) * vCore * 1.5;
  gl_FragColor = vec4(vec3(1.0, 0.47, 0.13) * (halo + core) * vPower, 1.0);
}
`;
