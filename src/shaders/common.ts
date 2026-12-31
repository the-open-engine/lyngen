/** Shared GLSL. Every world material uses the same sky, moon, shadows, fog and snow model. */

export const SKY = /* glsl */ `
uniform vec3 uMoon;
uniform vec3 uMoonCol;
uniform float uTime;
uniform float uFlow;
uniform sampler2D tNoise;

#define sat(x) clamp(x, 0.0, 1.0)
const vec3 MOUTH = vec3(0.21, 0.0, -0.978);

/** Clear polar dusk: indigo zenith, steel band, a last strip of rose over the fjord mouth. */
vec3 skyBase(vec3 d) {
  float e = max(d.y, 0.0);
  vec2 az = normalize(d.xz + 1e-5);
  float tw = 0.5 + 0.5 * dot(az, MOUTH.xz);
  float tw4 = tw * tw * tw * tw;
  vec3 zen = vec3(0.0050, 0.0110, 0.043);
  vec3 mid = mix(vec3(0.0085, 0.028, 0.084), vec3(0.012, 0.050, 0.118), tw4);
  vec3 low = mix(vec3(0.022, 0.058, 0.132), vec3(0.060, 0.140, 0.215), tw4);
  vec3 c = mix(low, mid, smoothstep(0.0, 0.17, e));
  c = mix(c, zen, smoothstep(0.1, 0.62, e));
  float band = pow(tw, 26.0);
  c += vec3(0.46, 0.185, 0.115) * band * exp(-e * 24.0) * 0.62;
  c += vec3(0.20, 0.085, 0.13) * pow(tw, 9.0) * exp(-e * 11.0) * 0.22;
  float m = max(dot(d, uMoon), 0.0);
  c += uMoonCol * (0.010 * pow(m, 10.0) + 0.045 * pow(m, 90.0));
  return c;
}
`;

export const LIGHT = /* glsl */ `
uniform vec3 uCam;
uniform float uFull;
uniform vec3 uAurora;
uniform highp sampler2DShadow tC0;
uniform highp sampler2DShadow tC1;
uniform highp sampler2DShadow tC2;
uniform mat4 uCM0;
uniform mat4 uCM1;
uniform mat4 uCM2;
uniform vec3 uTexel;
uniform sampler2D tNearA;
uniform sampler2D tNearB;
uniform vec4 uLampPos;
uniform vec3 uLampDir;

const vec2 GRID = vec2(513.0, 2817.0);
vec2 gridUv(vec2 xs) { return (xs + vec2(256.5, 32.5)) / GRID; }
float insideGrid(vec2 xs) {
  vec2 e = min(xs - vec2(-256.0, -32.0), vec2(256.0, 2784.0) - xs);
  return clamp(min(e.x, e.y) / 11.0, 0.0, 1.0);
}

float hash12(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
vec3 hash32(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yxz + 33.33);
  return fract((q.xxy + q.yzz) * q.zyx);
}
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }

float pcf(highp sampler2DShadow t, vec3 c, float px) {
  float a = ign(gl_FragCoord.xy) * 6.2831853;
  vec2 r = vec2(cos(a), sin(a)) * px;
  vec2 q = vec2(-r.y, r.x);
  float s = texture(t, vec3(c.xy + r * 0.5, c.z)) + texture(t, vec3(c.xy - r * 0.5, c.z));
  s += texture(t, vec3(c.xy + q * 1.1, c.z)) + texture(t, vec3(c.xy - q * 1.1, c.z));
  s += texture(t, vec3(c.xy + (r + q) * 1.2, c.z)) + texture(t, vec3(c.xy - (r + q) * 1.2, c.z))
    + texture(t, vec3(c.xy + (r - q) * 1.5, c.z)) + texture(t, vec3(c.xy - (r - q) * 1.5, c.z));
  return s * 0.125;
}
/**
 * Shadow for the single-sampled tier. Six taps in a fixed pattern average the pixel's own footprint on the slope, so thin
 * shadows stay lines and crowns stay patches. No per-pixel rotation: with this few taps that only turns into speckle.
 */
float pcfLong(highp sampler2DShadow t, vec3 c, vec3 span, float texel) {
  float l = max(length(span.xy), 1e-7);
  vec2 side = vec2(-span.y, span.x) / l * texel * 0.8;
  span *= clamp(l * 1.25, texel * 1.8, texel * 26.0) / l * 0.2;
  vec3 q = vec3(side, 0.0);
  float s = texture(t, c - span * 2.5 + q) + texture(t, c + span * 2.5 - q);
  s += texture(t, c - span * 1.5 - q) + texture(t, c + span * 1.5 + q);
  s += texture(t, c - span * 0.5 + q) + texture(t, c + span * 0.5 - q);
  return s / 6.0;
}
float edge2(vec2 c) { vec2 e = abs(c - 0.5) * 2.0; return max(e.x, e.y); }

/** Three nested cascades, then the baked long shadows of every tree and prop to the horizon. */
float castShadow(vec3 wp, vec3 n, float bakedVis) {
  vec3 fx = dFdx(wp);
  vec3 fy = dFdy(wp);
  vec3 foot = dot(fx, fx) > dot(fy, fy) ? fx : fy;
  vec3 c0 = (uCM0 * vec4(wp + n * uTexel.x * 1.6, 1.0)).xyz;
  float e0 = edge2(c0.xy);
  float s = 1.0;
  float w = 1.0;
  if (e0 < 0.96 && c0.z < 1.0) {
    w = smoothstep(0.82, 0.95, e0);
    s = uFull > 0.5 ? pcf(tC0, c0, 1.6 / 2048.0) : pcfLong(tC0, c0, (uCM0 * vec4(foot, 0.0)).xyz, 1.0 / 1024.0);
    if (w <= 0.0) return s;
  }
  vec3 c1 = (uCM1 * vec4(wp + n * uTexel.y * 1.4, 1.0)).xyz;
  float e1 = edge2(c1.xy);
  float s1 = 1.0;
  float w1 = 1.0;
  if (e1 < 0.97) {
    w1 = smoothstep(0.84, 0.96, e1);
    s1 = uFull > 0.5 ? pcf(tC1, c1, 1.3 / 2048.0) : pcfLong(tC1, c1, (uCM1 * vec4(foot, 0.0)).xyz, 1.0 / 1024.0);
  }
  if (w1 > 0.0) {
    vec3 c2 = (uCM2 * vec4(wp + n * uTexel.z * 1.2, 1.0)).xyz;
    float e2 = edge2(c2.xy);
    float s2 = bakedVis;
    if (e2 < 0.97) {
      s2 = uFull > 0.5 ? pcf(tC2, c2, 1.0 / 2048.0) : pcfLong(tC2, c2, (uCM2 * vec4(foot, 0.0)).xyz, 1.0 / 2048.0);
      s2 = mix(s2, bakedVis, smoothstep(0.8, 0.96, e2));
    }
    s1 = mix(s1, s2, w1);
  }
  return mix(s, s1, w);
}

/** Sky, aurora and snow bounce by direction. Shadows keep colour and shape. */
vec3 ambient(vec3 n) {
  float up = 0.5 + 0.5 * n.y;
  float mouth = max(dot(n, normalize(MOUTH + vec3(0.0, 0.25, 0.0))), 0.0);
  vec3 c = mix(vec3(0.034, 0.060, 0.118), vec3(0.046, 0.102, 0.248), up * up);
  c += vec3(0.075, 0.050, 0.060) * mouth * mouth;
  c += uAurora * (0.35 + 0.65 * max(dot(n, vec3(0.32, 0.74, -0.59)), 0.0));
  return c;
}

/** Helmet lamp: warm white cone with a soft hot centre. */
vec3 headlamp(vec3 wp, vec3 n) {
  if (uLampPos.w <= 0.0) return vec3(0.0);
  vec3 l = uLampPos.xyz - wp;
  float d2 = dot(l, l);
  float d = sqrt(d2);
  l /= d;
  float c = dot(-l, uLampDir);
  float cone = smoothstep(0.86, 0.985, c);
  float fall = uLampPos.w * cone * (1.0 - smoothstep(26.0, 48.0, d)) / (1.0 + d2 * 0.012);
  return vec3(1.0, 0.86, 0.66) * fall * clamp(dot(n, l) * 0.8 + 0.2, 0.0, 1.0);
}

const vec3 WARM = vec3(1.0, 0.46, 0.155);

/** Layered height fog: thin alpine haze above, drifting blue sea-mist in the valley. */
vec3 applyFog(vec3 c, vec3 wp) {
  vec3 rd = wp - uCam;
  float L = length(rd);
  rd /= L;
  float dy = wp.y - uCam.y;
  float k = abs(dy) < 1.0 ? (dy < 0.0 ? -1.0 : 1.0) : dy;
  float haze = (exp(-max(uCam.y, 0.0) / 1500.0) - exp(-max(uCam.y + k, 0.0) / 1500.0)) * 1500.0 / k * L * 0.000082;
  float mist = (exp(-max(uCam.y, 0.0) / 62.0) - exp(-max(uCam.y + k, 0.0) / 62.0)) * 62.0 / k * L * 0.00052;
  vec2 q = wp.xz * 0.00075;
  float n = 0.5;
  if (mist > 0.004) {
    n = texture(tNoise, q + vec2(uTime * 0.0011, 0.0)).r;
    if (uFull > 0.5) n = n * 0.65 + texture(tNoise, q * 3.1 - vec2(uTime * 0.0023, 0.0)).r * 0.35;
  }
  mist *= 0.25 + 1.7 * smoothstep(0.3, 0.72, n);
  mist = min(mist, 0.9);
  float t = 1.0 - exp(-haze - mist);
  vec3 hz = skyBase(normalize(vec3(rd.x, 0.035 + max(rd.y, 0.0) * 0.6, rd.z)));
  float m = max(dot(rd, uMoon), 0.0);
  vec3 ins = hz * 0.80 + uMoonCol * (0.006 + 0.026 * pow(m, 6.0)) + uAurora * 0.12;
  return mix(c, ins, t);
}
`;

export const SNOW = /* glsl */ `
/** One layer of ice facets: a hashed cell flashes when its tilt lines up with moon and eye. */
float facets(vec2 p, vec3 h, float sharp) {
  vec2 id = floor(p);
  vec3 r = hash32(id);
  vec2 f = fract(p) - 0.5 - (r.xy - 0.5) * 0.6;
  vec3 m = normalize(vec3((r.xz - 0.5) * 1.5, 1.0).xzy);
  float a = max(dot(m, h), 0.0);
  float keep = step(0.62, r.y);
  return keep * pow(a, sharp) * smoothstep(0.34, 0.06, length(f));
}

/** Glints stay one to two pixels wide at any range, so they sparkle without crawling. */
float glints(vec3 wp, vec3 n, vec3 v, float dist) {
  float foot = max(dist * 0.0021, 0.006);
  float lod = log2(foot / 0.006);
  float l0 = floor(lod);
  vec3 h = normalize(uMoon + v);
  h = normalize(h - n * dot(h, n) + vec3(0.0, 1.0, 0.0) * max(dot(h, n), 0.0));
  float s0 = exp2(-l0) / 0.012;
  float a = facets(wp.xz * s0, h, 240.0);
  float b = facets(wp.xz * s0 * 0.5 + 17.3, h, 240.0);
  return mix(a, b, lod - l0) * smoothstep(1.2, 5.0, dist) * (1.0 - smoothstep(70.0, 150.0, dist));
}

/** Wrapped diffuse with blue scattering through the terminator, grazing forward sheen and ice speculars. */
vec3 shadeSnow(vec3 n, vec3 v, vec3 wp, float moon, float ao, float ice, float thin, float dist, float glint) {
  float ndl = dot(n, uMoon);
  float wrap = clamp((ndl + 0.3) / 1.3, 0.0, 1.0);
  float hard = clamp(ndl, 0.0, 1.0);
  vec3 alb = mix(vec3(0.80, 0.875, 0.965), vec3(0.23, 0.34, 0.44), ice);
  float term = wrap - hard;
  vec3 direct = uMoonCol * moon * (vec3(hard) * 0.96 + vec3(0.14, 0.40, 0.72) * term * 0.62);
  vec3 amb = ambient(n) * ao;
  // Multiple bounces inside snow keep creases blue instead of black.
  amb += vec3(0.016, 0.040, 0.092) * (1.0 - ao);
  vec3 c = alb * (direct + amb);
  float back = pow(max(dot(-v, uMoon), 0.0), 3.0);
  c += uMoonCol * moon * back * (1.0 - max(dot(n, v), 0.0)) * 0.10 * (1.0 - ice);
  // Light leaking through a thin lip.
  c += vec3(0.10, 0.46, 0.60) * thin * (0.34 + 0.9 * back) * (0.35 + 0.65 * moon);
  vec3 h = normalize(uMoon + v);
  float ndh = max(dot(n, h), 0.0);
  float ndv = max(dot(n, v), 0.03);
  float fres = 0.03 + 0.97 * pow(1.0 - sat(dot(v, h)), 5.0);
  float spec = mix(pow(ndh, 22.0) * 0.16, pow(ndh, 110.0) * 3.2, ice) * (0.35 + fres * 4.0);
  c += uMoonCol * moon * spec * hard;
  float rim = pow(1.0 - sat(ndv), 5.0);
  if (rim > 0.012 || ice > 0.01) c += (skyBase(normalize(reflect(-v, n) + vec3(0.0, 0.12, 0.0))) + uAurora * 0.8) * ao * mix(0.10 * rim, 0.10 + 0.8 * rim, ice);
  c += uMoonCol * moon * glint * hard * 5.5;
  return c;
}
`;

/** Matte lighting for wood, bark, foliage and rock. */
export const MATTE = /* glsl */ `
vec3 shadeMatte(vec3 alb, vec3 n, vec3 v, float moon, float ao, float wrap, float gloss, float shine) {
  float ndl = dot(n, uMoon);
  float d = clamp((ndl + wrap) / (1.0 + wrap), 0.0, 1.0);
  vec3 c = alb * (uMoonCol * moon * d + ambient(n) * ao);
  vec3 h = normalize(uMoon + v);
  float f = 0.04 + 0.96 * pow(1.0 - sat(dot(v, h)), 5.0);
  c += uMoonCol * moon * clamp(ndl * 4.0, 0.0, 1.0) * pow(max(dot(n, h), 0.0), gloss) * shine * (0.3 + f * 3.0);
  float rim = pow(1.0 - sat(dot(n, v)), 4.0);
  c += (ambient(reflect(-v, n)) * 0.55) * rim * ao * shine;
  return c;
}
`;

export const WORLD = SKY + LIGHT + SNOW + MATTE;
