/** Shared lighting, sky, fog and shadow functions. */
export const COMMON = /* glsl */ `
precision highp float;
precision highp sampler2DShadow;
uniform float uTime;
uniform float uWind;
uniform vec3 uMoonDir;
uniform vec3 uMoonColor;
uniform sampler2D uAurora;
uniform float uAuroraGain;
uniform sampler2D uNoise;
uniform sampler2D uSnow;
uniform sampler2D uRock;
uniform float uGlowSide;
uniform vec4 uHeadPos;
uniform vec3 uHeadDir;
uniform vec4 uLanterns[4];
uniform vec4 uVillage;

const vec3 SKY_ZENITH = vec3(0.0030, 0.0075, 0.0330);
const vec3 SKY_MID = vec3(0.0095, 0.0360, 0.1250);
const vec3 SKY_HORIZON = vec3(0.0560, 0.1540, 0.3450);
const vec3 AFTERGLOW = vec3(0.9200, 0.3700, 0.2700);
const vec3 SKYLIGHT = vec3(0.0460, 0.1000, 0.2700);
const vec3 LAMP = vec3(1.0, 0.69, 0.35);
const vec3 AMBER = vec3(1.0, 0.455, 0.112);

float hash21(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

vec3 skyBase(vec3 d) {
  float y = max(d.y, 0.0);
  vec3 c = mix(SKY_HORIZON, SKY_MID, smoothstep(0.0, 0.24, y));
  c = mix(c, SKY_ZENITH, smoothstep(0.14, 0.85, y));
  // The sun is just under the edge of the sea: a low band of rose, wide and thin.
  float side = smoothstep(-0.25, 0.95, normalize(d.xz + 1e-5).x * uGlowSide - 0.35 * normalize(d.xz + 1e-5).y - 0.2);
  c += AFTERGLOW * 0.38 * side * exp(-pow((y - 0.004) / 0.085, 2.0));
  c += vec3(0.20, 0.09, 0.22) * 0.40 * side * exp(-pow((y - 0.10) / 0.12, 2.0));
  return c;
}

vec2 auroraUv(vec3 d) {
  return vec2(atan(d.x, -d.z) * 0.15915494 + 0.5, sqrt(clamp(d.y, 0.0, 1.0)));
}

vec3 auroraAt(vec3 d, float lod) {
  return textureLod(uAurora, auroraUv(d), lod).rgb * uAuroraGain * smoothstep(0.0, 0.05, d.y);
}

float fogAmount(vec3 p) {
  vec3 v = p - cameraPosition;
  float dist = length(v);
  float dy = v.y / 420.0;
  float k = abs(dy) < 1e-3 ? 1.0 : (1.0 - exp(-dy)) / dy;
  float depth = 0.00036 * exp(-max(cameraPosition.y, 0.0) / 420.0) * k * dist;
  // Sea smoke: a thin bank lying on the fjord and in the mouths of the valleys.
  float mist = exp(-pow((p.y - 40.0) / 70.0, 2.0)) * smoothstep(1400.0, 5200.0, dist) * 0.26;
  return 1.0 - exp(-depth) * (1.0 - mist);
}

vec3 fogColor(vec3 dir) {
  vec3 d = normalize(vec3(dir.x, max(dir.y, 0.02), dir.z));
  return mix(skyBase(d), vec3(0.026, 0.090, 0.250), 0.30);
}

/** Haze is smooth, so opaque meshes evaluate it per vertex: rgb colour, a amount. */
vec4 airAt(vec3 p) {
  return vec4(fogColor(normalize(p - cameraPosition)), fogAmount(p));
}

vec3 applyFog(vec3 c, vec3 p) {
  return mix(c, fogColor(normalize(p - cameraPosition)), fogAmount(p));
}

/** The massif behind stands between the moon and the shore, so its light thins out toward the water. */
float moonReach(float y) { return mix(0.50, 1.0, smoothstep(0.0, 190.0, y)); }

/** Headlamp pool, four nearest lanterns and the village glow. */
vec3 warmLight(vec3 p, vec3 n) {
  vec3 sum = vec3(0.0);
  vec3 v = p - uHeadPos.xyz;
  float d = length(v);
  if (d < 34.0) {
    vec3 l = v / max(d, 0.001);
    float c = dot(l, uHeadDir);
    float cone = smoothstep(0.78, 0.97, c) * 0.55 + smoothstep(0.93, 0.995, c) * 0.6;
    sum += LAMP * uHeadPos.w * cone * max(dot(n, -l) * 0.75 + 0.25, 0.0) / (1.0 + d * d * 0.022) * smoothstep(34.0, 16.0, d) * smoothstep(1.5, 6.0, d) * 1.7;
  }
  // Lanterns arrive sorted by distance with zero power beyond reach.
  for (int i = 0; i < 4; i++) {
    if (uLanterns[i].w <= 0.0) break;
    vec3 q = uLanterns[i].xyz - p;
    float e = dot(q, q);
    sum += AMBER * uLanterns[i].w * max(dot(n, q / sqrt(e + 0.01)) * 0.6 + 0.4, 0.0) / (1.0 + e * 0.22) * smoothstep(500.0, 60.0, e) * 1.25;
  }
  vec3 w = vec3((p.x - uVillage.x) * 0.36, p.y - uVillage.y, p.z - uVillage.z);
  sum += AMBER * uVillage.w * 0.16 / (1.0 + dot(w, w) * 0.0050);
  return sum;
}
`;

export const SHADOW = /* glsl */ `
uniform sampler2DShadow uShadowMap;
uniform mat4 uShadowMatrix;
float shadowAt(vec3 p) {
  vec4 q = uShadowMatrix * vec4(p, 1.0);
  vec3 c = q.xyz * 0.5 + 0.5;
  vec2 e = abs(c.xy - 0.5) * 2.0;
  float edge = max(e.x, e.y);
  if (edge > 0.99 || c.z > 1.0) return 1.0;
  c.z -= 0.0012;
  const float t = 0.85 / 1536.0;
  float s = texture(uShadowMap, c + vec3(-t, -t, 0.0)) + texture(uShadowMap, c + vec3(t, -t, 0.0))
    + texture(uShadowMap, c + vec3(-t, t, 0.0)) + texture(uShadowMap, c + vec3(t, t, 0.0));
  return mix(s * 0.25, 1.0, smoothstep(0.85, 0.99, edge));
}
`;

/** Snow as a lit material: moon, open sky, aurora and lamplight, with blue light bleeding through thin edges. */
export const SNOW_LIGHT = /* glsl */ `
/**
 * Skylight out of the moon. Two broad lamps stand low over the fjord, the rose afterglow on the open side and the
 * curtains on the other, so ripples keep a warm flank and a cold one after the moon has gone behind the ridge.
 */
vec3 skyFill(vec3 N, vec3 aurora) {
  float west = max(dot(N, vec3(uGlowSide * 0.785, 0.300, -0.542)) + 0.10, 0.0);
  float north = max(dot(N, vec3(-uGlowSide * 0.700, 0.340, -0.628)) + 0.10, 0.0);
  return SKYLIGHT * (0.16 + 0.30 * N.y)
    + vec3(0.086, 0.112, 0.262) * west * west * 1.32
    + (vec3(0.036, 0.108, 0.244) + aurora * 0.34) * north * north * 1.42;
}
vec3 snowLight(vec3 albedo, vec3 Nd, vec3 V, float direct, float sky, float gloss, vec3 aurora, vec3 warm) {
  float ndl = dot(Nd, uMoonDir);
  float wrap = clamp((ndl + 0.10) / 1.10, 0.0, 1.0);
  // Light scatters about inside deep snow, so a face square to the moon gains less than its angle says.
  wrap = 1.22 * (1.0 - exp(-1.15 * wrap));
  vec3 ambient = skyFill(Nd, aurora) * sky;
  float graze = pow(1.0 - clamp(ndl, 0.0, 1.0), 3.0);
  vec3 bleed = vec3(0.030, 0.090, 0.330) * graze * (0.22 + 0.50 * direct) * 0.62;
  vec3 col = albedo * (uMoonColor * wrap * direct * 0.70 + ambient * (1.0 - 0.46 * direct) + bleed + warm);
  vec3 H = normalize(V + uMoonDir);
  float ndh = max(dot(Nd, H), 0.0);
  col += uMoonColor * direct * pow(ndh, mix(14.0, 110.0, gloss)) * mix(0.035, 0.42, gloss);
  // Forward scatter toward the lens when looking into the moon.
  float fwd = pow(max(dot(-V, uMoonDir), 0.0), 4.0);
  col += uMoonColor * direct * fwd * 0.10;
  return col;
}
`;

export const HEIGHT_FETCH = /* glsl */ `
uniform highp sampler2D uHeight;
const ivec2 FIELD_MAX = ivec2(512, 1280);
vec4 bspline(float t) {
  float t2 = t * t;
  float t3 = t2 * t;
  return vec4(1.0 - 3.0 * t + 3.0 * t2 - t3, 4.0 - 6.0 * t2 + 3.0 * t3, 1.0 + 3.0 * t + 3.0 * t2 - 3.0 * t3, t3) / 6.0;
}
/** Same uniform cubic B-spline as HeightField.sample, so skis and snow agree. */
float fieldHeight(vec2 xz) {
  vec2 f = clamp(vec2(xz.x + 512.0, 256.0 - xz.y) * 0.5, vec2(1.0), vec2(510.999, 1278.999));
  ivec2 b = ivec2(floor(f));
  vec2 t = f - vec2(b);
  vec4 wx = bspline(t.x);
  vec4 wy = bspline(t.y);
  float h = 0.0;
  for (int j = 0; j < 4; j++) {
    int y = b.y - 1 + j;
    vec4 r = vec4(
      texelFetch(uHeight, min(ivec2(b.x - 1, y), FIELD_MAX), 0).r,
      texelFetch(uHeight, min(ivec2(b.x, y), FIELD_MAX), 0).r,
      texelFetch(uHeight, min(ivec2(b.x + 1, y), FIELD_MAX), 0).r,
      texelFetch(uHeight, min(ivec2(b.x + 2, y), FIELD_MAX), 0).r);
    h += dot(r, wx) * wy[j];
  }
  return h;
}
`;
