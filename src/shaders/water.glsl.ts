import { COMMON } from './common.glsl.ts';

export const WATER_VERT = /* glsl */ `
varying vec3 vWorld;
void main() {
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}
`;

export const WATER_FRAG = /* glsl */ `
${COMMON}
uniform sampler2D uMirror;
uniform vec4 uWindows[12];
varying vec3 vWorld;
/** Everything the water can see along R: sky, aurora, and the ranges placed on a cylinder around the fjord. */
vec3 mirrored(vec3 p, vec3 R, float blur) {
  vec3 sky = skyBase(R) + auroraAt(R, 1.0 + blur) * 1.5;
  vec2 o = p.xz - vec2(0.0, -3300.0);
  vec2 d = normalize(R.xz + 1e-5);
  float b = dot(o, d);
  float disc = b * b - dot(o, o) + 9.61e6;
  if (disc < 0.0) return sky;
  float t = sqrt(disc) - b;
  vec2 q = o + d * t;
  float up = R.y / length(R.xz) * t / 3100.0;
  vec4 m = textureLod(uMirror, vec2(atan(q.x, -q.y) * 0.15915494 + 0.5, up / 0.62), blur);
  return mix(sky, m.rgb * m.rgb, m.a * step(up, 0.62));
}
void main() {
  vec3 v = vWorld - cameraPosition;
  float dist = length(v);
  vec3 dir = v / dist;
  vec2 xz = vWorld.xz;
  // Cat's paws: broad lanes where the breeze ruffles the surface, glass between them.
  float lane = texture2D(uNoise, vec2(xz.x * 0.00031 + xz.y * 0.00012, xz.y * 0.00102) + uTime * 0.00035).r;
  float paws = smoothstep(0.42, 0.62, lane);
  vec2 n1 = texture2D(uNoise, xz * vec2(0.022, 0.040) + vec2(uTime * 0.010, uTime * 0.016)).gb - 0.5;
  vec2 n2 = texture2D(uNoise, xz * vec2(0.0051, 0.0098) - vec2(uTime * 0.0021, -uTime * 0.0032)).gb - 0.5;
  float calm = 1.0 / (1.0 + dist * 0.0011) * mix(0.55, 1.5, paws);
  vec3 N = normalize(vec3((n1.x * 0.055 + n2.x * 0.050) * calm, 1.0, (n1.y * 0.085 + n2.y * 0.070) * calm));
  vec3 R = reflect(dir, N);
  R.y = abs(R.y) + 0.003;
  float fres = 0.025 + 0.975 * pow(1.0 - max(dot(-dir, N), 0.0), 5.0);
  float blur = mix(1.0, 2.6, paws);
  // Ripples smear a reflection toward the eye, so it is gathered along the view, not across it.
  vec3 refl = mirrored(vWorld, normalize(vec3(R.x, R.y * 0.8 + 0.001, R.z)), blur) * 0.62
    + mirrored(vWorld, normalize(R + vec3(0.0, 0.045 + 0.10 * calm, 0.0)), blur) * 0.38;
  vec3 deep = mix(vec3(0.0020, 0.0085, 0.0240), vec3(0.0040, 0.0190, 0.0450), paws);
  // Water seen from the summit is steep to the eye; a little extra sheen keeps the aurora alive in it.
  vec3 col = mix(deep, refl, clamp(fres * 0.90 + 0.16, 0.0, 1.0));
  vec3 H = normalize(uMoonDir - dir);
  col += uMoonColor * pow(max(dot(N, H), 0.0), 420.0) * 1.6;

  // Long amber streaks under each lit window, stretched toward the eye.
  if (dist < 2600.0 && xz.y > -2260.0 && abs(xz.x - uVillage.x) < 420.0) {
    vec2 eye = cameraPosition.xz;
    for (int i = 0; i < 12; i++) {
      vec4 w = uWindows[i];
      if (w.w <= 0.0) continue;
      vec2 to = xz - w.xy;
      vec2 axis = normalize(eye - w.xy);
      float ahead = dot(to, axis);
      float along = abs(ahead);
      float across = dot(to, vec2(-axis.y, axis.x)) + (n1.x + n2.x) * 5.5 * calm;
      float width = 0.75 + along * 0.022;
      col += AMBER * w.w * exp(-across * across / (width * width)) * exp(-along / 44.0) * (ahead > 0.0 ? 1.0 : exp(-cameraPosition.y / 14.0)) * (0.30 + 1.5 * smoothstep(0.38, 0.62, n1.y + 0.5)) * 2.6;
    }
  }
  // Pancake ice gathering along the tide line.
  float shore = smoothstep(-1990.0, -1930.0, vWorld.z + (n2.x) * 60.0) * smoothstep(900.0, 300.0, abs(xz.x));
  if (shore > 0.0) {
    float floe = texture2D(uRock, xz * 0.034).b + (texture2D(uNoise, xz * 0.012).r - 0.5) * 0.9;
    // Single floes are only worth drawing close by; from the hill they settle into one pale margin.
    float near = 1.0 - smoothstep(90.0, 320.0, dist);
    float ice = mix(0.30 * smoothstep(0.55, 1.0, shore), smoothstep(0.62, 0.70, floe - 0.30 + shore * 0.42), near);
    col = mix(col, vec3(0.34, 0.46, 0.66) * (0.55 + 0.35 * uMoonColor.g * 0.5) + AMBER * uVillage.w * 0.10 / (1.0 + pow((xz.x - uVillage.x) * 0.03, 2.0)), ice * 0.62);
  }
  gl_FragColor = vec4(mix(col, fogColor(dir), fogAmount(vWorld) * 0.62), 1.0);
}
`;
