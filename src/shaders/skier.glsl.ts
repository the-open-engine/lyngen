import { COMMON, SHADOW } from './common.glsl.ts';

const SKINNING = /* glsl */ `
attribute vec3 skin;
uniform mat4 uSkin[24];
mat4 boneAt() { return uSkin[int(skin.x + 0.5)] * (1.0 - skin.z) + uSkin[int(skin.y + 0.5)] * skin.z; }
`;

/** Skier: one skinned mesh. The rest position travels to the fragment stage, where the clothes are tailored. */
export const SKIER_VERT = /* glsl */ `
${COMMON}
${SKINNING}
attribute vec3 color;
attribute vec2 look;
varying vec4 vAir;
varying vec3 vAurora;
varying vec3 vColor;
varying vec3 vWorld;
varying vec3 vN;
varying vec3 vRest;
varying vec3 vRestN;
varying vec2 vLook;
void main() {
  mat4 m = boneAt();
  vec4 w = m * vec4(position, 1.0);
  vWorld = w.xyz;
  vN = mat3(m) * normal;
  vRest = position;
  vRestN = normal;
  vColor = color;
  vLook = look;
  vAir = airAt(vWorld);
  vAurora = auroraAt(normalize(vec3(0.0, 0.5, -0.65)), 6.0);
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

export const DEPTH_SKIER_VERT = /* glsl */ `
${SKINNING}
void main() { gl_Position = projectionMatrix * viewMatrix * boneAt() * vec4(position, 1.0); }
`;

export const SKIER_FRAG = /* glsl */ `
${COMMON}
${SHADOW}
uniform float uPulse;
uniform float uFrost;
varying vec4 vAir;
varying vec3 vAurora;
varying vec3 vColor;
varying vec3 vWorld;
varying vec3 vN;
varying vec3 vRest;
varying vec3 vRestN;
varying vec2 vLook;

/** Tilts N by a height in metres, using screen derivatives so no tangents are needed. */
vec3 emboss(vec3 N, float h) {
  vec3 dx = dFdx(vWorld);
  vec3 dy = dFdy(vWorld);
  vec3 r1 = cross(dy, N);
  vec3 r2 = cross(N, dx);
  float det = dot(dx, r1);
  vec3 g = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2) / max(abs(det), 1e-9);
  // No fold is steeper than this; anything beyond is a derivative taken across an edge.
  return normalize(N - g * min(1.0, 1.1 / max(length(g), 1e-4)));
}
/** Cloth relief in one flat projection: (height, drape shade). Pure sines, so no texel steps under the emboss. */
vec2 folds(vec2 q, vec3 p) {
  // Long soft drapes with a tighter crumple riding on them.
  float w1 = sin(q.x * 13.0 + p.y * 7.0 + 1.3) + 0.6 * sin(q.x * 29.0 - p.y * 17.0);
  float drape = sin(q.y * 34.0 + 2.1 * w1 + p.x * 9.0);
  float crumple = sin(q.y * 71.0 - q.x * 38.0 + 1.9 * sin(q.x * 47.0 + q.y * 21.0) + 1.2 * w1);
  float c2 = 0.5 + 0.5 * drape;
  return vec2(0.0042 * (1.0 - abs(drape)) + 0.0015 * crumple * c2, c2);
}
float band(float x, float at, float w) { return 1.0 - smoothstep(w * 0.6, w, abs(x - at)); }

void main() {
  vec3 N = normalize(vN);
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 p = vRest;
  float dist = length(cameraPosition - vWorld);
  float near = 1.0 - smoothstep(9.0, 22.0, dist);
  int mat = int(vLook.x + 0.5);
  float air = mix(0.34, 1.0, vLook.y);
  vec3 alb = vColor;
  float gloss = 0.0;
  float sheen = 0.0;
  float h = 0.0;
  float cloth = 0.0;
  bool front = vRestN.z < 0.0;
  float face = smoothstep(0.10, -0.10, vRestN.z);
  // Creases read from two flat projections of the cloth, blended where a panel turns the corner.
  float turn = smoothstep(-0.30, 0.30, abs(vRestN.x) - abs(vRestN.z));
  vec2 q = turn > 0.5 ? p.zy : p.xy;

  if (mat == 0) {
    cloth = 1.0;
    sheen = 0.5;
    float ax = abs(p.x);
    float yoke = 0.415 - 0.10 * ax + (front ? 0.0 : 0.02);
    float up = smoothstep(yoke - 0.0025, yoke + 0.0025, p.y) * step(p.y, 0.60);
    float sleeve = smoothstep(0.20, 0.24, ax);
    vec3 cream = vec3(0.86, 0.77, 0.61);
    alb = mix(alb, cream, up * max(smoothstep(0.533, 0.530, p.y), smoothstep(0.126, 0.130, ax)));
    // Collar lining, piping, welded zips.
    alb = mix(alb, vec3(0.36, 0.055, 0.025), band(p.y, yoke, 0.008));
    float zip = band(p.x, 0.0, 0.0085) * float(front);
    alb = mix(alb, vec3(0.035, 0.04, 0.055), zip);
    h += 0.0025 * band(p.x, 0.0, 0.026) * face;
    float pocket = band(ax - 0.080 + (p.y - 0.30) * 0.22, 0.0, 0.006) * step(0.225, p.y) * step(p.y, 0.375) * float(front) * (1.0 - sleeve);
    float hand = band(ax - 0.112 + (p.y - 0.06) * 0.35, 0.0, 0.006) * step(-0.02, p.y) * step(p.y, 0.125) * float(front) * (1.0 - sleeve);
    alb = mix(alb, vec3(0.30, 0.045, 0.020), max(pocket, hand));
    h -= 0.0020 * max(pocket, hand);
    // Pack harness: shoulder straps, sternum clip and hip belt.
    float strap = band(ax, 0.098 + (0.44 - p.y) * 0.05, 0.022) * step(0.135, p.y) * step(p.y, 0.535) * float(front || p.y > 0.47) * (1.0 - sleeve);
    float belt = band(p.y, 0.086, 0.020) * (1.0 - sleeve);
    float chest = band(p.y, 0.345, 0.0085) * step(ax, 0.10) * float(front);
    float web = max(max(strap, belt), chest);
    alb = mix(alb, vec3(0.020, 0.024, 0.036), web);
    alb = mix(alb, vec3(0.75, 0.70, 0.58), (band(ax, 0.098 + (0.44 - p.y) * 0.05 + 0.016, 0.0028) + band(ax, 0.098 + (0.44 - p.y) * 0.05 - 0.016, 0.0028)) * strap * 0.7);
    h += 0.0055 * web;
    sheen *= 1.0 - web;
    // Reflective hoop on each sleeve, hem and cuff bindings.
    float t = (ax - 0.185) * 0.62 + (0.475 - p.y) * 0.78;
    float hoop = band(t, 0.185, 0.011) * sleeve;
    alb = mix(alb, vec3(0.72, 0.76, 0.82), hoop);
    gloss += hoop * 0.5;
    alb = mix(alb, vec3(0.055, 0.045, 0.055), max(band(t, 0.505, 0.022) * sleeve, 1.0 - smoothstep(-0.090, -0.078, p.y)));
    h += 0.0015 * (band(t, 0.235, 0.004) + band(t, 0.115, 0.004)) * sleeve;
  } else if (mat == 1) {
    cloth = 1.25;
    sheen = 0.4;
    float ax = abs(p.x);
    // Knee and cuff reinforcements in a darker weave, an ember piping down the outer seam.
    float knee = smoothstep(0.102, 0.094, abs(p.y + 0.475)) * float(front);
    float cuff = smoothstep(-0.735, -0.745, p.y);
    alb *= mix(1.0, 0.50, max(knee, cuff));
    float seam = band(p.z, 0.004, 0.0065) * step(0.09, ax) * step(p.y, -0.02);
    alb = mix(alb, vec3(0.76, 0.095, 0.028), seam * step(0.0, p.x * vRestN.x));
    float cargo = max(band(abs(p.y + 0.225), 0.062, 0.0035) * step(abs(p.z + 0.035), 0.052), band(abs(p.z + 0.035), 0.052, 0.0035) * step(abs(p.y + 0.225), 0.062)) * step(0.0, p.x * vRestN.x);
    alb *= 1.0 - 0.45 * cargo;
    h += 0.003 * smoothstep(0.064, 0.056, abs(p.y + 0.225)) * smoothstep(0.054, 0.046, abs(p.z + 0.035)) * step(0.0, p.x * vRestN.x);
    h += 0.0022 * knee;
  } else if (mat == 2) {
    vec3 k = p - vec3(0.0, 0.555, -0.015);
    gloss = 0.42;
    float vent = 0.0;
    for (int i = 0; i < 2; i++) {
      float x = 0.034 + float(i) * 0.036;
      vent = max(vent, band(abs(k.x), x, 0.0052) * smoothstep(-0.085, -0.070, k.z + float(i) * 0.012) * smoothstep(0.085, 0.070, k.z + float(i) * 0.02) * step(0.17, k.y));
    }
    float stripe = band(k.x, 0.0, 0.0125) * step(0.08, k.y);
    alb = mix(alb, vec3(0.86, 0.80, 0.66), stripe);
    alb *= 1.0 - 0.82 * vent;
    h -= 0.004 * vent;
    // Goggle strap wraps the shell; the lower rim is soft black liner.
    float strap = band(k.y - k.z * 0.16, 0.082, 0.021) * smoothstep(-0.055, -0.040, k.z);
    alb = mix(alb, mix(vec3(0.030, 0.036, 0.052), vec3(0.76, 0.095, 0.028), band(k.y - k.z * 0.16, 0.082, 0.006)), strap);
    float liner = 1.0 - smoothstep(0.020, 0.030, k.y - k.z * 0.10);
    alb = mix(alb, vec3(0.022, 0.026, 0.038), liner);
    gloss *= 1.0 - max(max(strap, liner), vent);
    h += 0.003 * strap;
  } else if (mat == 3) gloss = 1.0;
  else if (mat == 4) gloss = 0.07;
  else if (mat == 6) {
    cloth = 0.7;
    sheen = 0.3;
    vec2 b = p.xy;
    float back = smoothstep(0.2, 0.5, vRestN.z);
    float panel = smoothstep(0.004, -0.004, max(abs(b.x) - 0.080, abs(b.y - 0.212) - 0.078));
    alb = mix(alb, vec3(0.74, 0.092, 0.026), panel * back);
    float edge = band(max(abs(b.x) - 0.080, abs(b.y - 0.212) - 0.078), 0.0, 0.006) * back;
    float lid = band(p.y - p.z * 0.12, 0.405, 0.008);
    float web = (band(abs(p.x), 0.070, 0.010)) * step(0.30, p.y);
    float side = band(p.y, 0.175, 0.007) + band(p.y, 0.350, 0.007);
    alb = mix(alb, vec3(0.030, 0.036, 0.050), clamp(max(max(edge, lid), max(web, side * (1.0 - back))), 0.0, 1.0));
    h += 0.004 * max(web, panel * back) - 0.004 * lid;
    // A small sun over a peak, the maker's mark.
    vec2 m = b - vec2(0.0, 0.225);
    float peak = smoothstep(0.002, -0.002, abs(m.x) * 1.1 + m.y + 0.004) * step(-0.034, m.y);
    float sun = smoothstep(0.0015, -0.0015, length(m - vec2(0.012, 0.020)) - 0.0095);
    alb = mix(alb, vec3(0.88, 0.80, 0.64), max(peak, sun) * back * panel);
  } else if (mat == 7) {
    gloss = 0.34;
    float top = smoothstep(0.2, 0.7, vRestN.y);
    // Topsheet: night-to-dawn bands with a ridge line drawn across the shovel.
    float ridge = 0.038 * abs(fract(p.x * 13.0 + 0.25) - 0.5) + 0.022 * abs(fract(p.x * 31.0) - 0.5);
    vec3 deep = vec3(0.010, 0.050, 0.095);
    vec3 teal = vec3(0.015, 0.270, 0.300);
    vec3 dawn = vec3(0.800, 0.125, 0.035);
    vec3 g = mix(teal, deep, smoothstep(-0.55, 0.30, p.z));
    g = mix(g, dawn, smoothstep(-0.560, -0.563, p.z + ridge));
    g = mix(g, vec3(0.92, 0.66, 0.30), smoothstep(-0.700, -0.703, p.z + ridge * 1.5));
    g = mix(g, vec3(0.86, 0.80, 0.66), band(p.z + ridge, -0.545, 0.006));
    g = mix(g, dawn, smoothstep(0.735, 0.738, p.z));
    vec3 base = mix(vec3(0.030, 0.036, 0.052), dawn * 0.85, smoothstep(-0.16, -0.17, p.z + ridge * 2.0) * smoothstep(-0.66, -0.65, p.z));
    base = mix(base, vec3(0.86, 0.80, 0.66), band(p.z + ridge * 2.0, -0.150, 0.010));
    alb = mix(base, g, top);
    float rim = smoothstep(0.88, 0.96, abs(p.x) / (0.064 * (0.80 + 0.30 * p.z * p.z / 0.8836)));
    alb = mix(alb, vec3(0.50, 0.55, 0.62), rim * 0.8);
  } else if (mat == 8) {
    gloss = 0.24;
    float low = p.y < -0.2 ? 0.0 : smoothstep(0.072, 0.064, p.y);
    alb = mix(alb, vec3(0.022, 0.026, 0.038), low);
    float cuffTop = smoothstep(-0.745, -0.735, p.y) * step(p.y, -0.2);
    alb = mix(alb, vec3(0.76, 0.095, 0.028), max(cuffTop, band(p.y, 0.128, 0.006) * step(0.0, p.y)));
  } else if (mat == 9) gloss = 0.7;
  else if (mat == 10) {
    if (p.x * p.x < 0.02 && p.y > 0.3) {
      // Face: a fold of wool to the cheekbones, a little wind-burnt skin above it.
      float skin = smoothstep(0.604, 0.608, p.y) * step(p.y, 0.70);
      alb = mix(alb, vec3(0.56, 0.255, 0.165), skin);
      h += 0.0012 * sin(p.y * 330.0) * (1.0 - skin);
      alb *= mix(1.0 - 0.25 * step(0.5, fract(p.y * 26.0)), 1.0, skin);
    } else {
      // Scarf: knitted ribs, two ember stripes and a fringe.
      float s = -p.y / 0.525;
      h += 0.0016 * sin(p.x * 420.0);
      alb = mix(alb, vec3(0.76, 0.095, 0.028), max(band(s, 0.80, 0.045), band(s, 0.92, 0.028)));
      if (s > 0.955 && sin(p.x * 420.0) < -0.1) discard;
      sheen = 0.6;
    }
    cloth = 0.4;
  }

  if (cloth > 0.0) {
    vec2 fold = mix(folds(p.xy, p), folds(p.zy, p), turn);
    h += cloth * fold.x;
    alb *= 0.90 + 0.12 * fold.y;
    if (dist < 7.0) {
      float weave = sin(q.x * 1900.0) * sin(q.y * 1900.0);
      alb *= 1.0 + 0.035 * weave * (1.0 - smoothstep(2.5, 7.0, dist));
    }
  }
  vec3 Nd = near > 0.02 && h != 0.0 ? normalize(mix(N, emboss(N, h), near)) : N;

  // Powder settles on whatever faces up or drags low through the snow.
  float low = mat == 7 ? 0.62 : mat == 8 ? 1.0 : mat == 1 ? smoothstep(-0.30, -0.80, p.y) : 0.18;
  float grain = texture2D(uNoise, p.xz * 1.9 + p.y * 2.3).r * 0.6 + texture2D(uNoise, q * 7.0).a * 0.4;
  float dust = smoothstep(0.66, 0.80, grain + (uFrost - 0.5) * 0.55 * low + low * 0.10 + Nd.y * 0.10 - (1.0 - low) * 0.12);
  if (mat == 3 || mat == 5) dust = 0.0;
  alb = mix(alb, vec3(0.86, 0.91, 0.97), dust * 0.9);
  gloss *= 1.0 - dust;

  float shadow = shadowAt(vWorld + N * 0.035) * moonReach(vWorld.y);
  float ndl = dot(Nd, uMoonDir);
  float wrap = clamp((ndl + 0.16 + 0.10 * cloth) / (1.16 + 0.10 * cloth), 0.0, 1.0);
  float front2 = clamp(dot(Nd, vec3(0.10, 0.62, -0.78)) * 0.7 + 0.3, 0.0, 1.0);
  // Snow is a huge soft reflector under and around the figure.
  vec3 bounce = vec3(0.150, 0.215, 0.360) * clamp(0.60 - Nd.y * 0.55, 0.0, 1.0);
  vec3 skyIn = SKYLIGHT * (0.55 + 0.5 * Nd.y + 0.9 * front2) + vAurora * 0.50 * front2;
  vec3 lampSpill = LAMP * 0.10 * clamp(0.4 - Nd.y * 0.3 - Nd.z * 0.6, 0.0, 1.0);
  vec3 col = alb * (uMoonColor * wrap * mix(0.12, 1.0, shadow) * 1.12 + (skyIn + bounce + vec3(0.045, 0.034, 0.030)) * air + lampSpill * air + warmLight(vWorld, Nd) * 0.5);
  float ndv = max(dot(Nd, V), 0.0);
  float rim = pow(1.0 - ndv, 3.5);
  col += (uMoonColor * 0.34 * clamp(ndl + 0.45, 0.0, 1.0) * mix(0.25, 1.0, shadow) + SKYLIGHT * 0.6) * rim * (0.35 + sheen) * air * (0.35 + 0.65 * dot(alb, vec3(0.4)));
  if (gloss > 0.02) {
    vec3 R = reflect(-V, Nd);
    vec3 env = skyBase(R) + auroraAt(normalize(vec3(R.x, abs(R.y) + 0.10, R.z)), 2.0) * 1.2;
    env = mix(vec3(0.24, 0.32, 0.46), env, smoothstep(-0.12, 0.10, R.y));
    float f = gloss * (0.10 + 0.90 * pow(1.0 - ndv, 4.0));
    if (mat == 3) {
      // Mirror lens: an ember to violet coating over the whole reflected sky.
      vec3 tint = mix(vec3(1.0, 0.42, 0.16), vec3(0.45, 0.30, 1.0), smoothstep(0.605, 0.665, p.y));
      env = env * 1.6 * tint + tint * 0.035;
      f = 0.62 + 0.38 * pow(1.0 - ndv, 3.0);
    }
    float hot = pow(max(dot(Nd, normalize(V + uMoonDir)), 0.0), mix(28.0, 160.0, gloss));
    col += env * f + uMoonColor * hot * gloss * 1.1 * shadow;
  }
  if (mat == 5) col = LAMP * 7.0;
  col += vec3(0.35, 0.55, 0.9) * rim * uPulse;
  gl_FragColor = vec4(mix(col, vAir.rgb, vAir.a), 1.0);
}
`;
