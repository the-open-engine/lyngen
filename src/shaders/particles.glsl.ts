import { COMMON } from './common.glsl.ts';

/** Stateless snow: the CPU writes a spawn record, the GPU integrates drag, gravity and wind. */
export const SPRAY_VERT = /* glsl */ `
attribute vec4 birth;
attribute vec4 motion;
uniform float uFxTime;
uniform float uPixels;
varying float vAlpha;
varying float vSeed;
varying vec3 vWorld;
void main() {
  float age = uFxTime - birth.w;
  float life = motion.w > 1.0 ? fract(motion.w) * 4.0 : 0.6;
  float size = floor(motion.w) * 0.01;
  float k = age / life;
  if (age < 0.0 || k >= 1.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    vAlpha = 0.0;
    vWorld = vec3(0.0);
    return;
  }
  float drag = 2.2;
  float e = (1.0 - exp(-drag * age)) / drag;
  vec3 p = birth.xyz + motion.xyz * e;
  p.y -= 1.9 * age * age * (1.0 - 0.35 * k);
  p.x += 0.5 * age * age;
  vWorld = p;
  vec4 v = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * v;
  float d = max(-v.z, 0.2);
  gl_PointSize = clamp(size * (0.45 + 2.1 * k) * uPixels / d, 1.0, 120.0);
  vSeed = fract(birth.w * 91.7 + birth.x * 3.1);
  vAlpha = smoothstep(0.0, 0.06, k) * pow(1.0 - k, 1.5) * smoothstep(0.5, 2.2, d);
}
`;
export const SPRAY_FRAG = /* glsl */ `
${COMMON}
varying float vAlpha;
varying float vSeed;
varying vec3 vWorld;
void main() {
  vec2 q = gl_PointCoord - 0.5;
  float r = length(q) * 2.0;
  // Ragged powder, not discs: noise eats the sprite from the rim inward as it ages.
  float torn = texture2D(uNoise, gl_PointCoord * 0.16 + vSeed * vec2(7.3, 3.7)).r;
  float a = smoothstep(1.0, 0.0, r) * smoothstep(0.30, 0.62, torn + 0.22 - r * 0.22);
  a *= vAlpha * 0.46;
  if (a < 0.004) discard;
  vec3 V = normalize(vWorld - cameraPosition);
  // Forward scatter: plumes glow when the moon is behind them.
  float back = pow(max(dot(V, uMoonDir), 0.0), 3.0);
  vec3 col = vec3(0.56, 0.68, 0.90) + uMoonColor * (0.10 + 0.55 * back) + warmLight(vWorld, -V) * 0.6;
  gl_FragColor = vec4(applyFog(col, vWorld), a);
}
`;

/** Snowfall wraps in a box around the lens, so 900 flakes always fill the view. */
export const FLAKE_VERT = /* glsl */ `
uniform float uFxTime;
uniform float uPixels;
uniform vec3 uFlow;
varying float vAlpha;
void main() {
  vec3 box = vec3(26.0, 18.0, 26.0);
  vec3 p = position * box;
  p += uFlow + vec3(sin(uFxTime * 0.7 + position.y * 40.0), 0.0, cos(uFxTime * 0.6 + position.x * 40.0)) * 0.35;
  p = mod(p - cameraPosition, box) - box * 0.5;
  vec4 v = viewMatrix * vec4(p + cameraPosition, 1.0);
  gl_Position = projectionMatrix * v;
  float d = max(-v.z, 0.1);
  gl_PointSize = clamp(0.030 * uPixels / d, 1.0, 7.0);
  vAlpha = smoothstep(0.8, 2.5, d) * (1.0 - smoothstep(8.0, 13.0, d)) * 0.42;
}
`;
export const FLAKE_FRAG = /* glsl */ `
precision highp float;
varying float vAlpha;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  float a = smoothstep(1.0, 0.2, r) * vAlpha;
  if (a < 0.01) discard;
  gl_FragColor = vec4(0.72, 0.82, 0.98, a);
}
`;

export const TRACK_VERT = /* glsl */ `
attribute vec4 info;
varying vec4 vInfo;
varying vec3 vWorld;
void main() {
  vInfo = info;
  vWorld = position;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
  gl_Position.z -= 0.00035 * gl_Position.w + 0.012;
}
`;
export const TRACK_FRAG = /* glsl */ `
${COMMON}
varying vec4 vInfo;
varying vec3 vWorld;
void main() {
  float u = vInfo.x;
  float a = vInfo.y;
  if (a < 0.01) discard;
  float x = abs(u);
  // Cut groove with a raised, moonlit shoulder on one side and shadow on the other.
  float groove = 1.0 - smoothstep(0.38, 0.66, x);
  float berm = smoothstep(0.50, 0.68, x) * (1.0 - smoothstep(0.76, 1.0, x));
  float n = texture2D(uNoise, vWorld.xz * 0.9).a;
  float lit = u * vInfo.z > 0.0 ? 1.0 : 0.0;
  vec3 dark = vec3(0.100, 0.200, 0.430);
  vec3 bright = vec3(0.66, 0.77, 0.95);
  vec3 col = mix(dark, bright, clamp(berm * lit * 1.2 + n * 0.16, 0.0, 1.0)) + warmLight(vWorld, vec3(0.0, 1.0, 0.0)) * 0.6;
  float alpha = (groove * 0.62 + berm * mix(0.45, 0.62, lit)) * a * (0.8 + 0.4 * n);
  gl_FragColor = vec4(applyFog(col, vWorld), clamp(alpha, 0.0, 0.85));
}
`;
