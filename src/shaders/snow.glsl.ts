import { COMMON, HEIGHT_FETCH, SHADOW } from './common.glsl.ts';

export const SNOW_VERT = /* glsl */ `
${COMMON}
${HEIGHT_FETCH}
varying vec4 vAir;
varying vec3 vAurora;
uniform vec4 uRing[6];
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
  vAurora = auroraAt(normalize(vec3(0.0, 0.6, -0.55)), 5.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}
`;

export const SNOW_FRAG = /* glsl */ `
${COMMON}
${SHADOW}
uniform sampler2D uSurface;
varying vec3 vWorld;
varying vec2 vFieldUv;
varying vec4 vAir;
varying vec3 vAurora;
const vec3 ROCK = vec3(0.021, 0.030, 0.050);
const vec3 ROCK_EDGE = vec3(0.102, 0.138, 0.216);

void main() {
  vec3 toCam = cameraPosition - vWorld;
  float dist = length(toCam);
  vec3 V = toCam / dist;
  vec4 surf = texture2D(uSurface, vFieldUv);
  vec2 nxz = surf.rg * 2.0 - 1.0;
  vec3 N = normalize(vec3(nxz.x, sqrt(max(0.05, 1.0 - dot(nxz, nxz))), nxz.y));
  float slope = 1.0 - N.y;
  vec2 xz = vWorld.xz;

  vec4 broad = texture2D(uNoise, xz * 0.0125);
  float near = 1.0 - smoothstep(18.0, 75.0, dist);
  float pack = smoothstep(0.22, 0.62, surf.b + (broad.r - 0.5) * 0.35);
  float ice = smoothstep(0.66, 0.84, surf.b);

  vec2 bump = (broad.gb - 0.5) * 0.20;
  float ripple = 0.5;
  if (near > 0.01) {
    // Sastrugi: long across the wind, short along it.
    vec2 w = vec2(xz.x * 0.86 + xz.y * 0.5, -xz.x * 0.5 + xz.y * 0.86);
    vec4 sas = texture2D(uNoise, w * vec2(0.052, 0.128));
    vec4 fine = texture2D(uNoise, xz * 0.31);
    ripple = sas.r;
    vec2 g = vec2((sas.g - 0.5) * 0.35, sas.b - 0.5);
    g = vec2(g.x * 0.86 - g.y * 0.5, g.x * 0.5 + g.y * 0.86);
    bump += (g * mix(0.34, 0.80, pack) + (fine.gb - 0.5) * mix(0.42, 0.22, pack)) * near;
    if (dist < 16.0) {
      vec4 grain = texture2D(uNoise, xz * 1.35 + 0.5);
      bump += (grain.gb - 0.5) * 0.55 * (1.0 - smoothstep(5.0, 16.0, dist));
      ripple += (grain.a - 0.5) * 0.9 * (1.0 - smoothstep(5.0, 16.0, dist));
    }
  }
  vec3 Nd = normalize(N - vec3(bump.x, 0.0, bump.y));

  float ndl = dot(Nd, uMoonDir);
  float shadow = dist < 95.0 ? shadowAt(vWorld + N * 0.05) : 1.0;
  float shade = shadow * mix(0.45, 1.0, surf.a);
  float wrap = clamp((ndl + 0.18) / 1.18, 0.0, 1.0);
  vec3 ambient = vec3(0.054, 0.120, 0.288) * (0.72 + 0.42 * Nd.y) * mix(0.62, 1.0, surf.a);
  ambient += vAurora * (0.26 - 0.22 * Nd.z);

  vec3 albedo = mix(vec3(0.90, 0.945, 1.0), vec3(0.80, 0.88, 0.98), pack * 0.6);
  albedo = mix(albedo, vec3(0.42, 0.56, 0.74), ice * 0.75);
  albedo *= 0.94 + 0.12 * (broad.a - 0.5) + (ripple - 0.5) * 0.10 * near;
  float sss = pow(1.0 - clamp(ndl, 0.0, 1.0), 2.0);
  vec3 warm = warmLight(vWorld, Nd);
  vec3 col = albedo * (uMoonColor * wrap * shade * 0.84 + ambient + vec3(0.048, 0.147, 0.462) * 0.20 * sss * shade + warm);

  // Tight sheen on wind-pack and ice, wide on powder.
  vec3 H = normalize(V + uMoonDir);
  float ndh = max(dot(Nd, H), 0.0);
  col += uMoonColor * shade * (pow(ndh, mix(18.0, 90.0, max(pack * 0.5, ice))) * mix(0.05, 0.34, max(pack * 0.35, ice)));

  if (dist < 26.0) {
    vec2 cellp = xz * 44.0;
    vec2 id = floor(cellp);
    float h = hash21(id);
    vec3 facet = normalize(vec3(hash21(id + 7.1) - 0.5, 0.55, hash21(id + 3.7) - 0.5));
    float glint = pow(max(dot(normalize(facet + Nd * 0.6), H), 0.0), 60.0) * step(0.90, h);
    float dot_ = smoothstep(0.42, 0.1, length(fract(cellp) - 0.5));
    col += vec3(0.9, 0.97, 1.0) * glint * dot_ * (shade + 0.15 + dot(warm, vec3(0.5))) * 2.4 * (1.0 - smoothstep(12.0, 26.0, dist));
  }

  float steep = smoothstep(0.255, 0.36, slope + (broad.a - 0.5) * 0.22 + (broad.r - 0.5) * 0.12);
  if (steep > 0.01 && vWorld.y > 0.2) {
    vec4 strata = texture2D(uNoise, vec2((xz.x - xz.y) * 0.0075, vWorld.y * 0.021 + (xz.x + xz.y) * 0.004));
    vec4 crag = texture2D(uNoise, vec2((xz.x + xz.y) * 0.031, vWorld.y * 0.012));
    float ledge = smoothstep(0.50, 0.62, strata.r * 0.7 + broad.r * 0.35 - slope * 0.10);
    vec3 Nr = normalize(N + vec3(crag.g - 0.5, (strata.b - 0.5) * 1.2, crag.b - 0.5) * 1.1);
    vec3 rock = mix(ROCK, ROCK_EDGE, crag.a * 0.55 + strata.a * 0.25);
    vec3 rc = rock * (uMoonColor * max(dot(Nr, uMoonDir), 0.0) * shade * 1.5 + ambient * 1.5 + warm);
    col = mix(col, rc, steep * (1.0 - ledge * 0.72));
  }

  // Wind-blown spindrift hugging the slope.
  if (dist < 130.0) {
    vec2 flow = vec2(xz.x * 0.05 + xz.y * 0.012, xz.y * 0.011 + uTime * (0.10 + 0.10 * uWind));
    float drift = texture2D(uNoise, flow).r * texture2D(uNoise, flow * vec2(2.3, 1.7) + 0.37).a;
    col += vec3(0.42, 0.54, 0.74) * smoothstep(0.31, 0.50, drift) * (0.05 + 0.13 * uWind) * smoothstep(2.0, 14.0, dist) * (1.0 - smoothstep(70.0, 130.0, dist));
  }

  // Wet dark lip where the snow meets the tide.
  col = mix(vec3(0.018, 0.035, 0.062), col, smoothstep(0.02, 0.38, vWorld.y + (broad.a - 0.5) * 0.3));
  gl_FragColor = vec4(mix(col, vAir.rgb, vAir.a), 1.0);
}
`;

export const RANGE_VERT = /* glsl */ `
${COMMON}
varying vec4 vAir;
varying vec3 vWorld;
varying vec3 vN;
void main() {
  vWorld = position;
  vN = normal;
  vAir = airAt(position);
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
}
`;

export const RANGE_FRAG = /* glsl */ `
${COMMON}
varying vec4 vAir;
varying vec3 vWorld;
varying vec3 vN;
void main() {
  vec4 a = texture2D(uNoise, vWorld.xz * 0.00085);
  vec4 b = texture2D(uNoise, vec2((vWorld.x + vWorld.z) * 0.0017, vWorld.y * 0.0021));
  vec3 N = normalize(normalize(vN) + vec3(a.g - 0.5, 0.0, a.b - 0.5) * 0.85 + vec3(b.g - 0.5, 0.0, b.b - 0.5) * 0.7);
  float rock = smoothstep(0.22, 0.42, (1.0 - N.y) + (b.r - 0.5) * 0.62 + (a.a - 0.5) * 0.16);
  float treeline = smoothstep(210.0, 60.0, vWorld.y + (a.r - 0.5) * 160.0);
  vec3 alb = mix(vec3(0.82, 0.89, 0.99), vec3(0.040, 0.055, 0.090), rock * 0.86);
  alb = mix(alb, vec3(0.045, 0.070, 0.100), treeline * 0.62);
  float ndl = clamp((dot(N, uMoonDir) + 0.10) / 1.10, 0.0, 1.0);
  vec3 col = alb * (uMoonColor * ndl * 0.80 + vec3(0.062, 0.135, 0.31) * (0.7 + 0.4 * N.y));
  gl_FragColor = vec4(mix(col, vAir.rgb, vAir.a), 1.0);
}
`;
