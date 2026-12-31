import { COMMON, HEIGHT_FETCH, SHADOW, SNOW_LIGHT } from './common.glsl.ts';

export const SNOW_VERT = /* glsl */ `
${COMMON}
${HEIGHT_FETCH}
varying vec4 vAir;
varying vec3 vAurora;
uniform vec4 uRing[7];
varying vec3 vWorld;
varying vec2 vFieldUv;
void main() {
  int ring = int(position.z + 0.5);
  vec4 r = uRing[ring];
  float cell = r.z;
  vec2 grid = position.xy;
  vec2 p = r.xy + grid * cell;
  // Outer band of each ring slides onto the next ring's coarser grid.
  vec2 a = abs(grid) / 48.0;
  float morph = clamp((max(a.x, a.y) - 0.84) / 0.13, 0.0, 1.0);
  vec2 odd = mod(p, cell * 2.0);
  p -= odd * morph;
  float sink = 0.0;
  if (ring > 0) {
    vec4 inner = uRing[ring - 1];
    vec2 q = abs(p - inner.xy);
    if (max(q.x, q.y) < 48.0 * inner.z - cell * 0.5) sink = cell * 0.25;
  }
  p = vec2(clamp(p.x, -510.0, 510.0), clamp(p.y, -2300.0, 252.0));
  float h = fieldHeight(p) - sink;
  vWorld = vec3(p.x, h, p.y);
  vFieldUv = vec2((p.x + 512.0) * 0.5 + 0.5, (256.0 - p.y) * 0.5 + 0.5) / vec2(513.0, 1281.0);
  vAir = airAt(vWorld);
  vAurora = auroraAt(normalize(vec3(0.0, 0.5, -0.65)), 6.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}
`;

/** Ground reading shared by the snow surface and the ski tracks cut into it. */
export const WIND_RELIEF = /* glsl */ `
// Wind runs slantwise down the hill, so the low moon rakes across every ridge it left.
const vec2 WIND = vec2(0.40, 0.9165);
vec2 toWind(vec2 p) { return vec2(dot(p, WIND), dot(p, vec2(-WIND.y, WIND.x))); }
vec2 fromWind(vec2 g) { return g.x * WIND + g.y * vec2(-WIND.y, WIND.x); }
/** Slope of the wind relief at a point, with its height in z. */
vec3 windRelief(vec2 xz, float dist, float pack) {
  vec2 w = toWind(xz);
  vec4 a = texture2D(uSnow, w * vec2(0.040, 0.066));
  vec2 g = (a.rg - 0.502) * vec2(0.8, 1.0) * mix(0.55, 1.25, pack);
  float h = a.b;
  float near = 1.0 - smoothstep(16.0, 60.0, dist);
  if (near > 0.01) {
    vec4 b = texture2D(uSnow, w * vec2(0.23, 0.31) + 0.37);
    g += (b.rg - 0.502) * mix(0.42, 0.75, pack) * near;
    h = mix(h, b.b, 0.35 * near);
  }
  return vec3(fromWind(g), h);
}
`;

/** Needs COMMON, SHADOW and SNOW_LIGHT before it. */
export const SNOW_SURFACE = /* glsl */ `
${WIND_RELIEF}
uniform sampler2D uSurface;
uniform sampler2D uLight;
vec4 gBroad;
vec3 gRelief;
vec3 gN;
vec3 gNd;
vec3 gWarm;
float gSky;
float gDirect;
/** Lit snow at a point. cut adds slope pressed in by the skis; pit is how much sky the hollow has lost. */
vec3 snowAt(vec3 p, vec2 uv, vec3 V, float dist, vec2 cut, float smoothed, float pit, vec3 aurora) {
  vec4 surf = texture2D(uSurface, uv);
  vec2 light = texture2D(uLight, uv).rg;
  vec2 nxz = surf.rg * 2.0 - 1.0;
  gN = normalize(vec3(nxz.x, sqrt(max(0.05, 1.0 - dot(nxz, nxz))), nxz.y));
  gBroad = texture2D(uNoise, p.xz * 0.0105);
  float pack = smoothstep(0.20, 0.62, surf.b + (gBroad.r - 0.5) * 0.45);
  float ice = smoothstep(0.66, 0.84, surf.b);
  gRelief = windRelief(p.xz, dist, pack);
  float occl = dist < 95.0 ? shadowAt(p + gN * 0.05) : 1.0;
  gDirect = occl * light.r * mix(0.35, 1.0, surf.a) * moonReach(p.y);
  // Out of the moon the eye opens up, and the drifts read by skylight alone.
  float shade = (1.0 - smoothstep(0.0, 0.35, gDirect)) * mix(1.0, 0.42, smoothstep(24.0, 130.0, dist));
  vec2 bump = (gRelief.xy * (1.0 - smoothed) + (gBroad.gb - 0.5) * 0.16) * mix(1.12, 2.8, shade);
  vec2 press = cut * mix(1.0, 1.7, shade);
  gNd = normalize(gN - vec3(bump.x + press.x, 0.0, bump.y + press.y));
  gSky = light.g;
  // Hollows between the ripples see less sky than their crests; with no moon that is most of what shapes them.
  float crest = mix(mix(0.66, 1.20, gRelief.z), mix(0.44, 1.46, smoothstep(0.26, 0.64, mix(gRelief.z, 0.45, smoothed))), shade);
  float open = light.g * mix(0.72, 1.0, surf.a) * crest * (1.0 - pit * mix(1.0, 1.5, shade));
  // Old wind slab lies a shade darker and greyer than the powder blown over it.
  open *= mix(1.0, 0.91 + 0.54 * smoothstep(0.30, 0.68, gBroad.r), shade);
  vec3 albedo = mix(vec3(0.93, 0.955, 0.985), vec3(0.82, 0.89, 0.97), pack * 0.6);
  albedo = mix(albedo, vec3(0.44, 0.60, 0.76), ice * 0.7);
  gWarm = warmLight(p, gNd);
  return snowLight(albedo, gNd, V, gDirect, open, max(pack * 0.22, ice * 0.9), aurora, gWarm);
}
/** Crystals: a few flat mirrors per hand's breadth, each firing only when it faces between moon and eye. */
vec3 crystals(vec2 xz, vec3 V, float dist) {
  if (dist > 34.0) return vec3(0.0);
  vec3 H = normalize(V + uMoonDir);
  float size = dist < 9.0 ? 62.0 : 27.0;
  vec2 cellp = xz * size;
  vec2 id = floor(cellp);
  if (hash21(id) < 0.80) return vec3(0.0);
  vec3 facet = normalize(vec3(hash21(id + 7.1) - 0.5, 0.42, hash21(id + 3.7) - 0.5));
  float glint = pow(max(dot(normalize(facet + gNd * 0.5), H), 0.0), 90.0);
  float spot = smoothstep(0.48, 0.08, length(fract(cellp) - 0.5));
  return vec3(0.86, 0.95, 1.0) * glint * spot * (gDirect + 0.10 + dot(gWarm, vec3(0.8))) * 5.0 * (1.0 - smoothstep(16.0, 34.0, dist));
}
`;

export const SNOW_FRAG = /* glsl */ `
${COMMON}
${SHADOW}
${SNOW_LIGHT}
${SNOW_SURFACE}
varying vec3 vWorld;
varying vec2 vFieldUv;
varying vec4 vAir;
varying vec3 vAurora;

void main() {
  vec3 toCam = cameraPosition - vWorld;
  float dist = length(toCam);
  vec3 V = toCam / dist;
  vec2 xz = vWorld.xz;
  vec3 col = snowAt(vWorld, vFieldUv, V, dist, vec2(0.0), 0.0, 0.0, vAurora);
  col += crystals(xz, V, dist);
  vec3 N = gN;
  vec4 broad = gBroad;
  vec3 relief = gRelief;
  float direct = gDirect;
  float slope = 1.0 - N.y;

  // Bedrock breaks through where the ground is too steep to hold snow; ledges keep theirs.
  float bare = slope + (broad.a - 0.5) * 0.16 + (broad.r - 0.5) * 0.14 - (relief.z - 0.4) * 0.08;
  if (bare > 0.225 && vWorld.y > 0.2) {
    vec2 face = vec2(abs(N.x) > abs(N.z) ? xz.y : xz.x, vWorld.y);
    vec4 big = texture2D(uRock, face * vec2(0.021, 0.026) + vec2(broad.r * 0.05, 0.0));
    vec4 small = texture2D(uRock, face.yx * vec2(0.083, 0.071) + 0.31);
    vec2 g = (big.rg - 0.502) * 1.7 + (small.gr - 0.502) * 0.9 * (1.0 - smoothstep(60.0, 260.0, dist));
    vec3 side = abs(N.x) > abs(N.z) ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
    vec3 Nr = normalize(N - side * g.x - vec3(0.0, 1.0, 0.0) * g.y);
    float ledge = smoothstep(0.60, 0.76, Nr.y + (small.b - 0.4) * 0.22 + (broad.a - 0.5) * 0.10);
    // Beds of gabbro dip across the face. Here and there one stands proud: it shades the rock below and carries a sill of
    // snow that comes and goes along its length. A few gullies cut down through them all.
    vec4 slow = texture2D(uNoise, vec2(face.x * 0.0013, vWorld.y * 0.0011));
    float bed = (vWorld.y + face.x * 0.24 + (slow.r - 0.5) * 95.0 + (big.b - 0.4) * 7.0) / 34.0;
    float lift = fract(bed);
    float tone = mix(hash21(vec2(floor(bed), 3.0)), hash21(vec2(floor(bed) + 1.0, 3.0)), smoothstep(0.90, 1.0, lift));
    float bold = smoothstep(0.50, 0.62, texture2D(uNoise, vec2(face.x * 0.0021 + floor(bed) * 0.41, floor(bed) * 0.37)).r + (broad.a - 0.5) * 0.12);
    float sill = smoothstep(0.70, 0.90, lift) * smoothstep(1.0, 0.97, lift) * bold;
    float under = smoothstep(0.40, 0.0, lift) * bold;
    float gully = smoothstep(0.63, 0.76, texture2D(uNoise, vec2(face.x * 0.0031 + (slow.a - 0.5) * 0.10, vWorld.y * 0.0009 + 0.3)).r) * smoothstep(0.30, 0.55, big.b + (broad.a - 0.5) * 0.3);
    ledge = clamp(ledge + sill * smoothstep(0.32, 0.62, small.b + (broad.a - 0.5) * 0.5) + gully, 0.0, 1.0);
    Nr = normalize(Nr + vec3(0.0, sill * 0.8 - under * 0.40, 0.0));
    float strata = texture2D(uNoise, vec2(face.x * 0.003, vWorld.y * 0.034 + broad.r * 0.3)).a;
    vec3 rock = mix(vec3(0.020, 0.027, 0.044), vec3(0.105, 0.118, 0.150), big.a * 0.40 + strata * 0.30 + tone * 0.34 - 0.14);
    rock *= 1.0 - under * 0.45;
    rock = mix(rock, vec3(0.075, 0.066, 0.070), smoothstep(0.55, 0.8, small.a) * 0.4);
    float crease = mix(0.45, 1.0, smoothstep(0.12, 0.42, big.b));
    vec3 rc = rock * (uMoonColor * max(dot(Nr, uMoonDir) * 1.15, 0.0) * direct * 1.5 + (SKYLIGHT * 1.35 * (0.6 + 0.5 * Nr.y) + vAurora * 0.35) * gSky + gWarm) * crease;
    rc += vec3(0.05, 0.10, 0.19) * pow(1.0 - max(dot(Nr, V), 0.0), 4.0) * 0.22 * gSky;
    float show = smoothstep(0.235, 0.30, bare) * (1.0 - ledge * smoothstep(0.74, 0.40, slope));
    col = mix(col, rc, show);
  }

  // Spindrift streaming low over the snow.
  if (dist < 150.0) {
    vec2 w = toWind(xz);
    vec2 flow = vec2(w.x * 0.016 + uTime * (0.10 + 0.12 * uWind), w.y * 0.075);
    float drift = texture2D(uNoise, flow).r * texture2D(uNoise, flow * vec2(2.3, 1.7) + 0.37).a;
    col += (vec3(0.20, 0.30, 0.48) + uMoonColor * 0.22 * direct) * smoothstep(0.30, 0.52, drift) * (0.06 + 0.24 * uWind) * smoothstep(3.0, 18.0, dist) * (1.0 - smoothstep(80.0, 150.0, dist));
  }

  // Wet dark lip where the snow meets the tide.
  col = mix(vec3(0.014, 0.028, 0.050), col, smoothstep(0.02, 0.38, vWorld.y + (broad.a - 0.5) * 0.3));
  gl_FragColor = vec4(mix(col, vAir.rgb, vAir.a), 1.0);
}
`;
