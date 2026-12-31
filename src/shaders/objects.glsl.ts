import { COMMON, SHADOW, SNOW_LIGHT } from './common.glsl.ts';

/** Moonlight and shade on a tree, the same for a modelled one beside the track and a painted one across the glade. */
const TREE_LIGHT = /* glsl */ `
vec3 spruceTone(float shade) { return mix(vec3(0.006, 0.017, 0.020), vec3(0.030, 0.066, 0.062), shade); }
const vec3 TREE_SNOW = vec3(0.80, 0.87, 0.96);
vec3 treeLight(vec3 alb, vec3 N, vec3 V, float snow, float ao, float shadow, vec3 aurora, vec3 warm) {
  float ndl = clamp((dot(N, uMoonDir) + 0.30) / 1.30, 0.0, 1.0);
  // Needles and loaded snow both let some moonlight through toward the eye.
  float through = pow(max(dot(-V, uMoonDir), 0.0), 3.0);
  vec3 col = alb * (uMoonColor * (ndl * mix(0.10, 0.80, shadow) + through * 0.22 * shadow) + skyFill(N, aurora) * 1.15 * ao + warm * 1.25);
  return col + vec3(0.030, 0.090, 0.330) * snow * (1.0 - ndl) * 0.20 * ao;
}
`;
/** Baked moonlight on the ground a tree stands on, so a wood in the lee of the mountain goes dark with its slope. */
const GROUND_MOON = /* glsl */ `
uniform sampler2D uLight;
float groundMoon(vec2 xz) {
  return textureLod(uLight, vec2((xz.x + 512.0) * 0.5 + 0.5, (256.0 - xz.y) * 0.5 + 0.5) / vec2(513.0, 1281.0), 1.0).r;
}
`;
/** Height in metres a card covers for each species, and the share of it below the snow. */
export const TREE_CARD = { spruce: 7.4, birch: 8.4, sink: 0.05 } as const;
/** Metres over which modelled trees hand over to painted ones. */
export const TREE_SWAP = [88, 100] as const;

/** Trees: vertex colour carries bark, needles and snow; uv.x < 0 marks solid geometry. */
export const TREE_VERT = /* glsl */ `
${COMMON}
${GROUND_MOON}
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
varying float vMoon;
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
  vMoon = groundMoon(instanceMatrix[3].xz) * moonReach(w.y);
  vAir = airAt(vWorld);
  vAurora = auroraAt(normalize(vec3(0.0, 0.6, -0.55)), 5.0);
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

/** What the atlas says about a texel of a tree: rg paint in, shade and snow out, normal bent for undersides. */
const TREE_PAINT = /* glsl */ `
void treePaint(vec2 uv, bool front, inout float shade, inout float snow, inout float ao, inout vec3 N) {
  snow = clamp(snow, 0.0, 1.0);
  if (uv.x > 0.5) {
    // Seen from underneath a bough is all needles.
    if (!front) { snow *= 0.12; ao *= 0.50; N = normalize(vec3(N.x, 0.1, N.z)); }
  } else {
    snow *= 0.44;
    N = normalize(vec3(N.x, abs(N.y) + 0.5, N.z));
  }
}
`;

export const TREE_FRAG = /* glsl */ `
${COMMON}
${SHADOW}
${SNOW_LIGHT}
${TREE_LIGHT}
${TREE_PAINT}
varying vec4 vAir;
varying vec3 vAurora;
uniform sampler2D uTrees;
varying vec3 vColor;
varying vec3 vWorld;
varying vec3 vN;
varying vec2 vUv;
varying float vH;
varying float vMoon;
void main() {
  vec3 look = vWorld - cameraPosition;
  float dist = length(look);
  // Anything between the lens and the skier thins out, so a passing spruce never hides the line.
  float keep = smoothstep(1.0, 3.0, dist);
  if (dist < 16.0) {
    vec3 to = uHeadPos.xyz - cameraPosition;
    float far = length(to);
    float t = dot(look, to) / max(far * far, 0.01);
    if (t < 0.96) keep = min(keep, smoothstep(0.7, 1.9, length(look - to * clamp(t, 0.0, 1.0))) * 0.86 + 0.14 * step(0.5, t));
  }
  keep = min(keep, 1.0 - smoothstep(${TREE_SWAP[0] + 4}.0, ${TREE_SWAP[1]}.0, dist));
  if (keep < 0.999 && hash21(gl_FragCoord.xy) > keep) discard;
  vec3 N = normalize(vN);
  vec3 alb = vColor;
  float snow = 0.0;
  float ao = mix(0.62, 1.0, smoothstep(0.0, 3.0, vH));
  if (vUv.x >= 0.0) {
    vec4 t = texture2D(uTrees, vUv);
    // Coverage thins as the mips shrink, so the cut follows it and distant boughs keep their weight.
    if (t.a < mix(0.42, 0.30, smoothstep(20.0, 100.0, dist))) discard;
    vec2 paint = t.rg / max(t.a, 0.05);
    float shade = paint.x;
    snow = paint.y;
    treePaint(vUv, gl_FrontFacing, shade, snow, ao, N);
    alb = vUv.x > 0.5 ? spruceTone(shade) * vColor : mix(vec3(0.040, 0.036, 0.054), vec3(0.17, 0.165, 0.21), shade);
    alb = mix(alb, TREE_SNOW, snow);
  }
  float shadow = (dist < 60.0 ? shadowAt(vWorld + N * 0.12) : 1.0) * vMoon;
  vec3 col = treeLight(alb, N, -look / dist, snow, ao, shadow, vAurora, warmLight(vWorld, N));
  gl_FragColor = vec4(mix(col, vAir.rgb, vAir.a), 1.0);
}
`;

/** Paints a modelled tree into the far atlas: shade, snow, sideways normal, coverage. Light is added when it is drawn. */
export const TREE_BAKE_VERT = /* glsl */ `
attribute vec3 color;
varying vec3 vColor;
varying vec3 vN;
varying vec2 vUv;
varying float vH;
void main() {
  vColor = color;
  vN = mat3(modelMatrix) * normal;
  vUv = uv;
  vH = position.y;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;
export const TREE_BAKE_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uTrees;
uniform float uSpruce;
varying vec3 vColor;
varying vec3 vN;
varying vec2 vUv;
varying float vH;
${TREE_PAINT}
void main() {
  vec3 N = normalize(vN);
  float ao = mix(0.55, 1.0, smoothstep(0.0, 3.0, vH));
  float snow = 0.0;
  // Bark is stored on the scale of its own species: needles run dark, birch pale.
  float shade = uSpruce > 0.5 ? 0.0 : sqrt(clamp(vColor.g * 1.7, 0.0, 1.0));
  if (vUv.x >= 0.0) {
    vec4 t = texture2D(uTrees, vUv);
    if (t.a < 0.40) discard;
    shade = t.r / t.a;
    snow = t.g / t.a;
    treePaint(vUv, gl_FrontFacing, shade, snow, ao, N);
    if (uSpruce < 0.5) shade = sqrt(mix(0.036, 0.165, shade) * 1.7);
  }
  gl_FragColor = vec4(shade * ao, snow * mix(0.6, 1.0, ao), N.x * 0.5 + 0.5, 1.0);
}
`;

/** Distant woods: one card per tree, turned to the lens about its trunk, lit as if it were round. */
export const FAR_TREE_VERT = /* glsl */ `
${COMMON}
${GROUND_MOON}
attribute vec4 iPlace;
attribute vec4 iInfo;
varying vec4 vAir;
varying vec3 vAurora;
varying vec2 vUv;
varying vec3 vWorld;
varying vec3 vRight;
varying vec4 vTree;
void main() {
  vec2 to = normalize(cameraPosition.xz - iPlace.xz + 1e-4);
  vRight = vec3(to.y, 0.0, -to.x);
  bool spruce = iInfo.y < 4.0;
  float span = (spruce ? ${TREE_CARD.spruce.toFixed(1)} : ${TREE_CARD.birch.toFixed(1)}) * iPlace.w;
  float flip = iInfo.w;
  vec3 p = iPlace.xyz + vRight * position.x * span * 0.5 + vec3(0.0, (position.y - ${TREE_CARD.sink}) * span * iInfo.z, 0.0);
  p.x += position.y * position.y * 0.05 * sin(uTime * 1.5 + iInfo.x * 6.283);
  vWorld = p;
  vUv = vec2((iInfo.y + 0.5 + position.x * flip * 0.98) * 0.125, position.y);
  float dist = length(cameraPosition - p);
  vTree = vec4(iInfo.x, spruce ? 1.0 : 0.0, groundMoon(iPlace.xz) * moonReach(p.y), smoothstep(${TREE_SWAP[0]}.0, ${TREE_SWAP[1] - 4}.0, dist));
  vRight *= flip;
  vAir = airAt(p);
  vAurora = auroraAt(normalize(vec3(0.0, 0.6, -0.55)), 5.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}
`;
export const FAR_TREE_FRAG = /* glsl */ `
${COMMON}
${SNOW_LIGHT}
${TREE_LIGHT}
uniform sampler2D uFar;
varying vec4 vAir;
varying vec3 vAurora;
varying vec2 vUv;
varying vec3 vWorld;
varying vec3 vRight;
varying vec4 vTree;
void main() {
  // Read a level sharper than the size asks for: the soft edge has room for it, and the whorls stay notched.
  vec4 t = texture2D(uFar, vUv, -0.9);
  // Sparse crowns fill in as they shrink; the edge stays soft.
  float a = clamp(t.a * mix(1.15, 1.5, vTree.y), 0.0, 1.0) * vTree.w;
  if (a < 0.015) discard;
  vec3 q = t.rgb / max(t.a, 0.01);
  q.g = mix(q.g, smoothstep(0.16, 0.66, q.g), vTree.y);
  vec3 V = normalize(cameraPosition - vWorld);
  float nx = clamp(q.b * 2.0 - 1.0, -0.95, 0.95);
  vec3 N = normalize(vRight * nx * 1.1 + vec3(0.0, 0.34 + 0.40 * q.g, 0.0) + vec3(V.x, 0.0, V.z) * sqrt(1.0 - nx * nx) * 0.55);
  vec3 alb = vTree.y > 0.5 ? spruceTone(q.r) : q.r * q.r * vec3(0.58, 0.57, 0.68);
  alb = mix(alb * (0.86 + 0.28 * vTree.x), TREE_SNOW, clamp(q.g, 0.0, 1.0));
  float ao = mix(0.60, 1.0, smoothstep(0.02, 0.40, vUv.y));
  vec3 col = treeLight(alb, N, V, q.g, ao, vTree.z, vAurora, vec3(0.0));
  gl_FragColor = vec4(mix(col, vAir.rgb, vAir.a) * a, a);
}
`;

export const ROCK_VERT = /* glsl */ `
${COMMON}
varying vec4 vAir;
varying vec3 vAurora;
varying vec3 vWorld;
varying float vH;
varying float vCap;
void main() {
  vec4 w = instanceMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  vH = position.y;
  vCap = uv.x;
  vAir = airAt(vWorld);
  vAurora = auroraAt(normalize(vec3(0.0, 0.5, -0.65)), 6.0);
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

export const ROCK_FRAG = /* glsl */ `
${COMMON}
${SHADOW}
${SNOW_LIGHT}
varying vec4 vAir;
varying vec3 vAurora;
varying vec3 vWorld;
varying float vH;
varying float vCap;
void main() {
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 N = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
  if (dot(N, V) < 0.0) N = -N;
  float dist = length(cameraPosition - vWorld);
  float near = 1.0 - smoothstep(30.0, 90.0, dist);
  // Rock detail read flat onto whichever side the face looks to.
  vec3 w = abs(N);
  vec2 q = w.y > w.x && w.y > w.z ? vWorld.xz : w.x > w.z ? vWorld.zy : vWorld.xy;
  vec4 r = texture2D(uRock, q * 0.23);
  vec4 r2 = texture2D(uRock, q.yx * 0.71 + 0.2);
  vec2 g = (r.rg - 0.502) * 1.7 + (r2.gr - 0.502) * 1.2 * near;
  vec3 T = normalize(cross(N, vec3(0.31, 0.42, 0.85)));
  vec3 Nr = normalize(N - T * g.x - cross(N, T) * g.y);
  float shadow = (dist < 80.0 ? shadowAt(vWorld + N * 0.1) : 1.0) * moonReach(vWorld.y);
  vec4 t2 = texture2D(uNoise, vWorld.xz * 0.4);
  // Rime in the hollows.
  float rime = smoothstep(0.74, 0.92, Nr.y + (r2.b - 0.5) * 0.4) * 0.6;
  float snow = clamp(max(vCap, rime), 0.0, 1.0);
  vec3 rock = mix(vec3(0.024, 0.032, 0.052), vec3(0.150, 0.165, 0.205), r.a * 0.7 + (r2.b - 0.4) * 0.6);
  rock *= mix(0.45, 1.0, smoothstep(0.15, 0.55, r.b)) * mix(0.6, 1.0, smoothstep(0.0, 0.5, vH));
  float front = clamp(dot(Nr, vec3(0.10, 0.62, -0.78)) * 0.7 + 0.3, 0.0, 1.0);
  vec3 warm = warmLight(vWorld, Nr);
  vec3 col = rock * (uMoonColor * max(dot(Nr, uMoonDir), 0.0) * shadow * 1.5 + SKYLIGHT * (1.0 + 0.7 * Nr.y + 1.0 * front) + vAurora * 0.4 * front + warm);
  // Frozen glaze catches the sky along the edges.
  col += (SKYLIGHT * 0.5 + uMoonColor * 0.05 * shadow) * pow(1.0 - max(dot(Nr, V), 0.0), 4.0);
  vec3 Ns = normalize(mix(N, vec3(0.0, 1.0, 0.0), 0.35 + 0.35 * vCap) + vec3(t2.g - 0.5, 0.0, t2.b - 0.5) * 0.4);
  col = mix(col, snowLight(vec3(0.90, 0.94, 0.985), Ns, V, shadow, 0.95, 0.0, vAurora, warm), snow);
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
${SNOW_LIGHT}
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
  vec3 V = normalize(cameraPosition - vWorld);
  float dist = length(cameraPosition - vWorld);
  float shadow = (dist < 60.0 ? shadowAt(vWorld + N * 0.1) : 1.0) * moonReach(vWorld.y);
  vec3 warm = warmLight(vWorld, N);
  vec3 col;
  if (vAux.y < 0.0) {
    // Lying snow: the same material as the hill.
    vec4 n = texture2D(uNoise, vWorld.xz * 0.35 + vWorld.y * 0.2);
    vec3 Nd = normalize(N + vec3(n.g - 0.5, 0.0, n.b - 0.5) * 0.35);
    col = snowLight(vec3(0.91, 0.945, 0.985), Nd, V, shadow, 1.0, 0.0, vAurora, warm);
  } else {
    vec3 alb = vColor;
    float gap = 1.0;
    if (vAux.y > 0.0) {
      // Board and batten: a proud batten over every joint, each board weathered its own way.
      float u = vBoard.x / vAux.y;
      float b = abs(fract(u) - 0.5);
      float fine = 1.0 - smoothstep(30.0, 90.0, dist);
      gap = mix(1.0, 0.50 + 0.50 * smoothstep(0.10, 0.16, b) + 0.22 * smoothstep(0.08, 0.04, b), fine);
      alb *= 0.74 + 0.52 * texture2D(uNoise, vec2(floor(u + 0.5) * 0.137, vBoard.y * 0.045)).r;
      alb *= 1.0 - 0.22 * fine * texture2D(uNoise, vec2(vBoard.x * 2.6, vBoard.y * 0.22)).a;
      // Rime creeping up from the sills.
      alb = mix(alb, vec3(0.62, 0.68, 0.78), 0.40 * smoothstep(0.42, 0.0, vBoard.y - texture2D(uNoise, vec2(vBoard.x * 0.3, 0.2)).r * 0.55) * step(0.0, vBoard.y));
    }
    float front = clamp(dot(N, vec3(0.10, 0.62, -0.78)) * 0.7 + 0.3, 0.0, 1.0);
    float ndl = clamp((dot(N, uMoonDir) + 0.15) / 1.15, 0.0, 1.0);
    // Wood under the eaves is lit by the snow in front of it as much as by the sky.
    vec3 bounce = vec3(0.075, 0.105, 0.170) * clamp(0.8 - N.y, 0.0, 1.0);
    col = alb * gap * (uMoonColor * ndl * shadow + SKYLIGHT * (0.75 + 0.4 * N.y + 0.5 * front) + bounce + vAurora * 0.35 * front + warm * 1.1);
  }
  if (vAux.x > 0.01) {
    float lit = mix(0.35, 1.0, vLit);
    // Panes: a brighter heart where the lamp stands, curtains drawn to the sides.
    vec2 q = fract(vWorld.xy * 0.37 + vWorld.z * 0.21);
    float room = 0.72 + 0.5 * texture2D(uNoise, q * 0.35 + vWorld.y * 0.13).r;
    col = mix(AMBER, vec3(1.0, 0.62, 0.27), 0.35) * vAux.x * lit * room;
  }
  gl_FragColor = vec4(mix(col, vAir.rgb, vAir.a), 1.0);
}
`;

export const SMOKE_VERT = /* glsl */ `
${COMMON}
attribute vec2 seed;
uniform float uPixels;
varying float vA;
varying float vSeed;
varying vec3 vLit;
varying vec4 vAir;
void main() {
  float k = fract(seed.x + uTime * 0.042 + seed.y);
  k = mix(k * k, k, 0.45);
  float rise = 1.0 - (1.0 - k) * (1.0 - k);
  vec3 p = position;
  p.y += rise * 9.0 + k * 1.5;
  p.x += k * k * (7.0 + 5.0 * uWind) + sin(k * 9.0 + seed.y * 40.0) * 0.5 * k;
  p.z -= k * k * 3.0;
  vec4 v = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * v;
  float d = max(-v.z, 0.5);
  gl_PointSize = clamp((0.8 + 5.6 * k) * uPixels / d, 1.0, 190.0);
  vA = smoothstep(0.0, 0.05, k) * pow(1.0 - k, 1.5) * 0.24 * smoothstep(420.0, 160.0, d);
  vSeed = fract(seed.x * 7.13 + seed.y);
  vLit = SKYLIGHT * 1.3 + vec3(0.04, 0.05, 0.07) + uMoonColor * 0.16 + AMBER * 0.10 * exp(-k * 7.0);
  vAir = airAt(p);
}
`;
export const SMOKE_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uNoise;
varying float vA;
varying float vSeed;
varying vec3 vLit;
varying vec4 vAir;
void main() {
  vec2 q = gl_PointCoord - 0.5;
  float r = length(q) * 2.0;
  if (r > 1.0 || vA < 0.004) discard;
  float n = texture2D(uNoise, q * 0.16 + vSeed * vec2(5.3, 2.9)).r + texture2D(uNoise, q * 0.42 + vSeed).a * 0.5 - 0.75;
  float a = clamp((1.0 - r * r) * 1.1 + n * 1.3 - 0.12, 0.0, 1.0) * smoothstep(1.0, 0.6, r) * vA;
  gl_FragColor = vec4(mix(vLit * (0.85 + n * 0.5), vAir.rgb, vAir.a), a);
}
`;

export const DEPTH_FRAG = /* glsl */ `void main() { gl_FragColor = vec4(1.0); }`;
export const DEPTH_INSTANCED_VERT = /* glsl */ `
void main() { gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4(position, 1.0); }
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
  float seen = max(px, glow.z * uPixels / 700.0);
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
