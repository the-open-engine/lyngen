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
uniform sampler2D uSkyline;
uniform vec4 uWindows[12];
varying vec3 vWorld;
void main() {
  vec3 v = vWorld - cameraPosition;
  float dist = length(v);
  vec3 dir = v / dist;
  vec2 xz = vWorld.xz;
  vec2 n1 = texture2D(uNoise, xz * 0.031 + vec2(uTime * 0.012, uTime * 0.007)).gb - 0.5;
  vec2 n2 = texture2D(uNoise, xz * vec2(0.0062, 0.0098) - vec2(uTime * 0.0021, -uTime * 0.0032)).gb - 0.5;
  float calm = 1.0 / (1.0 + dist * 0.0016);
  vec3 N = normalize(vec3((n1.x * 0.12 + n2.x * 0.16) * calm, 1.0, (n1.y * 0.12 + n2.y * 0.16) * calm));
  vec3 R = reflect(dir, N);
  R.y = abs(R.y) + 0.004;
  R = normalize(R);
  float fres = 0.03 + 0.97 * pow(1.0 - max(dot(-dir, N), 0.0), 5.0);

  vec3 refl = skyBase(R) + auroraAt(R, 1.5);
  // Dark mountains mirrored from a per-seed skyline strip.
  float ridge = texture2D(uSkyline, vec2(atan(R.x, -R.z) * 0.15915494 + 0.5, 0.5)).r * 0.5;
  float under = smoothstep(ridge + 0.02, ridge - 0.02, R.y);
  refl = mix(refl, vec3(0.038, 0.078, 0.155), under * 0.72);
  vec3 col = mix(vec3(0.0033, 0.0110, 0.0296), refl, clamp(fres * 0.92 + 0.10, 0.0, 1.0));

  vec3 H = normalize(uMoonDir - dir);
  col += uMoonColor * pow(max(dot(N, H), 0.0), 420.0) * 1.6;

  // Long amber streaks under each lit window, stretched toward the eye.
  if (dist < 2600.0) {
    vec2 eye = cameraPosition.xz;
    for (int i = 0; i < 12; i++) {
      vec4 w = uWindows[i];
      if (w.w <= 0.0) continue;
      vec2 to = xz - w.xy;
      vec2 axis = normalize(eye - w.xy);
      float ahead = dot(to, axis);
      float along = abs(ahead);
      float across = dot(to, vec2(-axis.y, axis.x)) + (n1.x + n2.x) * 5.0 * calm;
      float width = 0.55 + along * 0.022;
      col += AMBER * w.w * exp(-across * across / (width * width)) * exp(-along / 34.0) * (ahead > 0.0 ? 1.0 : exp(-cameraPosition.y / 14.0)) * (0.45 + 1.1 * smoothstep(0.35, 0.65, n1.y + 0.5)) * 1.7;
    }
  }
  // Pale line of brash ice at the tide mark.
  gl_FragColor = vec4(applyFog(col, vWorld), 1.0);
}
`;
