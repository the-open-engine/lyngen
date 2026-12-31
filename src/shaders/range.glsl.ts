import { COMMON, SNOW_LIGHT } from './common.glsl.ts';

export const RANGE_VERT = /* glsl */ `
${COMMON}
varying vec4 vAir;
varying vec3 vAurora;
varying vec3 vWorld;
varying vec2 vMap;
void main() {
  vWorld = position;
  // Grid of src/world/range.ts: 26 m cells from (-9360, -4700).
  vMap = (vec2(position.x + 9360.0, -position.z + 4700.0) / 26.0 + 0.5) / vec2(721.0, 601.0);
  vAir = airAt(position);
  vAurora = auroraAt(normalize(vec3(0.0, 0.5, -0.65)), 6.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
}
`;

export const RANGE_FRAG = /* glsl */ `
${COMMON}
${SNOW_LIGHT}
uniform sampler2D uRange;
varying vec4 vAir;
varying vec3 vAurora;
varying vec3 vWorld;
varying vec2 vMap;
void main() {
  vec4 s = texture2D(uRange, vMap);
  vec2 nxz = s.rg * 2.0 - 1.0;
  vec3 N = normalize(vec3(nxz.x, sqrt(max(0.05, 1.0 - dot(nxz, nxz))), nxz.y));
  vec3 V = normalize(cameraPosition - vWorld);
  vec4 n1 = texture2D(uNoise, vWorld.xz * 0.00065);
  // Faces swap their reading direction along a broken line, so no seam shows.
  bool turned = abs(N.x) + (texture2D(uNoise, vWorld.xz * 0.011).r - 0.5) * 0.5 > abs(N.z);
  vec2 face = vec2(turned ? vWorld.z : vWorld.x, vWorld.y);
  // Gullies fall straight down each face, so relief is read in (along, down) of that face.
  vec4 r1 = texture2D(uRock, vec2(face.x * 0.0021, face.y * 0.00125) + n1.r * 0.10);
  vec4 r2 = texture2D(uRock, vec2(face.x * 0.0072, face.y * 0.0053) + 0.4);
  vec3 side = turned ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
  float steep = 1.0 - N.y;
  vec2 g = ((r1.rg - 0.502) * 1.25 + (r2.rg - 0.502) * 0.75) * smoothstep(0.02, 0.24, steep);
  vec3 Nd = normalize(N - side * g.x - vec3(0.0, 1.0, 0.0) * g.y * 0.7);

  float hold = Nd.y + (r2.b - 0.42) * 0.30 + (r1.a - 0.5) * 0.24;
  float snow = smoothstep(0.60, 0.74, hold);
  float trees = smoothstep(260.0, 90.0, vWorld.y + (n1.r - 0.5) * 260.0 + (r2.a - 0.5) * 120.0) * smoothstep(4.0, 26.0, vWorld.y);
  float strata = texture2D(uNoise, vec2(face.x * 0.0004, vWorld.y * 0.0068 + n1.r * 0.6)).a;
  vec3 rock = mix(vec3(0.020, 0.028, 0.048), vec3(0.090, 0.108, 0.150), r1.a * 0.5 + strata * 0.5 - 0.1);
  float direct = s.b * moonReach(vWorld.y * 0.6);
  float sky = s.a;
  vec3 snowCol = snowLight(vec3(0.90, 0.94, 0.985), Nd, V, direct, sky, 0.0, vAurora, vec3(0.0));
  vec3 bare = rock * (uMoonColor * max(dot(Nd, uMoonDir), 0.0) * direct * 1.5 + SKYLIGHT * 1.5 * sky);
  vec3 col = mix(bare, snowCol, snow);
  // Birch belt along the shore: dark stipple over pale ground.
  col = mix(col, vec3(0.016, 0.034, 0.058) + col * 0.16, trees * (0.55 + 0.4 * smoothstep(0.3, 0.7, r2.b)));
  gl_FragColor = vec4(mix(col, vAir.rgb, vAir.a), 1.0);
}
`;
