import { DoubleSide, MeshPhysicalMaterial, Vector4, type Material } from 'three';
import type { Uniforms } from '../Lighting.ts';
import { joinWorld } from '../lit.ts';

/** Fabric, seams, graphics and gloss, drawn per part in the part's own metres so they stay crisp at any range. */
const DETAIL = /* glsl */ `
varying vec4 vSkMat;
varying vec2 vSkUv;
varying vec3 vSkBind;
uniform vec4 uSkier; // snow cover, beacon, lamp, flow glow
float skCoat;
float skSheen;
vec3 skGlow;

float skLine(float d, float w) { float a = fwidth(d) + 1e-5; return 1.0 - smoothstep(w - a, w + a, abs(d)); }
float skStep(float e, float d) { float a = fwidth(d) + 1e-5; return smoothstep(e - a, e + a, d); }
float skTri(float x) { return abs(fract(x) - 0.5) * 2.0; }
/** Jagged ridge profile for the ski graphic. */
float skRidge(float x) { return skTri(x * 3.1) * 0.55 + skTri(x * 7.3 + 0.3) * 0.28 + skTri(x * 17.0 + 0.1) * 0.12; }
bool skIs(int id) { return abs(vSkMat.x - float(id)) < 0.5; }

/** Relief in metres: draped folds, then weave. */
float skRelief(vec3 b, vec2 uv) {
  float h = 0.0;
  if (vSkMat.x < 2.5) {
    vec4 a = texture(tNoise, vec2(uv.x * 0.75 + b.z * 0.4, uv.y * 0.62 + b.x * 0.35));
    vec4 c = texture(tNoise, vec2(uv.x * 1.5 + 0.37, uv.y * 1.7 + b.x));
    float r = 1.0 - abs(a.r * 2.0 - 1.0);
    h = (r * r * 0.0085 + (1.0 - abs(c.g * 2.0 - 1.0)) * 0.0024);
  } else if (skIs(3) || skIs(6) || skIs(12) || skIs(16)) {
    h = texture(tNoise, uv * vec2(1.2, 2.4) + b.xz).r * 0.005;
  }
  return h;
}
vec3 skBump(vec3 n, vec3 pos, float h) {
  vec3 sx = dFdx(pos);
  vec3 sy = dFdy(pos);
  vec3 r1 = cross(sy, n);
  vec3 r2 = cross(n, sx);
  float det = dot(sx, r1);
  vec3 g = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2);
  return normalize(abs(det) * n - g);
}

void skDetail(inout vec3 col, inout float rough, inout float metal) {
  vec3 b = vSkBind;
  vec2 uv = vSkUv;
  float ax = abs(b.x);
  skCoat = 0.0;
  skSheen = 1.0;
  skGlow = vec3(0.0);
  vec3 ink = vec3(0.010, 0.017, 0.036);
  vec3 pale = vec3(0.72, 0.82, 0.92);
  vec3 sun = vec3(0.94, 0.58, 0.035);
  float refl = 0.0;
  if (skIs(0)) {
    // Shoulder yoke, side panels, storm zip and slanted chest pockets.
    float side = abs(abs(uv.x - 0.5) - 0.25);
    float yoke = b.y - 1.385 - 0.05 * abs(uv.x - 0.5) * 2.0;
    col = mix(col, vec3(0.010, 0.105, 0.40), skStep(0.0, -side + 0.052) * skStep(0.0, -yoke));
    col = mix(col, col * 0.35, skLine(yoke, 0.0016));
    col = mix(col, col * 0.4, skLine(side - 0.052, 0.0045) * step(yoke, 0.0));
    if (b.z < 0.0) {
      col = mix(col, ink, skLine(b.x, 0.0065));
      col = mix(col, pale, skLine(b.x, 0.0022));
      float zip = ax - 0.085 - (b.y - 1.25) * 0.22;
      float span = step(1.17, b.y) * step(b.y, 1.35);
      col = mix(col, sun, skLine(zip, 0.0042) * span);
      col = mix(col, vec3(0.45, 0.62, 0.78), skLine(zip - 0.014, 0.0030) * span);
    } else refl = skLine(b.y - 0.945, 0.0065);
    col = mix(col, ink, skLine(b.y - 0.892 + cos(uv.x * 6.28318) * 0.03, 0.007));
  } else if (skIs(1)) {
    float cuff = b.y;
    col = mix(col, vec3(0.010, 0.105, 0.40), skStep(0.0, 0.075 - abs(uv.x - 0.5 - 0.25 * -sign(b.x)) ) * step(b.y, 1.41));
    refl = skLine(cuff - 1.345, 0.0085) * step(b.y, 1.5);
    col = mix(col, sun, skLine(cuff - 1.322, 0.0045));
    col = mix(col, col * 0.35, skLine(cuff - 1.02, 0.0015));
  } else if (skIs(2)) {
    // Side vents, knee panels, scuff guards.
    float out1 = abs(uv.x - (b.x > 0.0 ? 0.25 : 0.75));
    col = mix(col, vec3(0.36, 0.022, 0.012), skStep(0.0, 0.035 - out1));
    col = mix(col, ink, skLine(out1 - 0.035, 0.004) * step(b.y, 0.98));
    col = mix(col, sun, skLine(out1, 0.0045) * step(0.62, b.y) * step(b.y, 0.95));
    float kd = length(vec2((uv.x - 0.5) * 3.2, (b.y - 0.56) * 4.2)) - 0.52;
    col = mix(col, col * 0.62, skStep(0.0, -kd));
    col = mix(col, col * 0.4, skLine(kd, 0.012));
    float in1 = abs(uv.x - (b.x > 0.0 ? 0.75 : 0.25));
    col = mix(col, ink, skStep(0.0, 0.15 - in1) * skStep(b.y, 0.29 - in1 * 0.3));
    refl = skLine(b.y - 0.325, 0.0055) * step(0.17, in1);
  } else if (skIs(3)) {
    float k = skTri(uv.x * 9.0);
    col = mix(col, vec3(0.055, 0.075, 0.12), step(b.y, 0.875) * smoothstep(0.2, 0.7, k));
    refl = skLine(b.y - 0.962, 0.004);
  } else if (skIs(4)) {
    // Teal lower shell, ink vents, a white ridge line round the back.
    float az = uv.x;
    float back = abs(az - 0.5) * 2.0;
    float ridge = b.y - 1.742 - (skRidge(az * 2.0) - 0.45) * 0.035;
    col = mix(col, vec3(0.010, 0.29, 0.40), skStep(0.0, -ridge) * smoothstep(0.32, 0.36, back));
    col = mix(col, pale, skLine(ridge, 0.0042) * smoothstep(0.32, 0.36, back));
    float slot = skTri(az * 10.0 + 0.5);
    float vent = skStep(0.0, 0.17 - slot) * step(1.822, b.y) * step(b.y, 1.853);
    col = mix(col, ink, max(vent, skStep(0.0, 0.0085 - abs(ax - 0.028)) * step(1.80, b.y) * step(b.y, 1.872) * step(0.0, b.z)));
    skCoat = 1.0;
    skSheen = 0.0;
  } else if (skIs(5)) {
    // Mirror lens: aurora green at the brow through violet to amber.
    float t = uv.y + (uv.x - 0.5) * 0.35;
    vec3 film = mix(vec3(0.95, 0.42, 0.10), vec3(0.50, 0.16, 0.80), smoothstep(0.0, 0.45, t));
    film = mix(film, vec3(0.08, 0.75, 0.55), smoothstep(0.42, 0.95, t));
    col = film;
    skCoat = 1.0;
    skSheen = 0.0;
    skGlow = film * (0.035 + 0.05 * pow(sat(1.0 - abs(uv.x - 0.33) * 5.0), 2.0));
  } else if (skIs(6)) {
    refl = max(skLine(b.y - 1.155, 0.0055), skLine(b.y - 1.355, 0.0055));
    col = mix(col, vec3(0.62, 0.10, 0.03), skLine(ax - 0.105, 0.0035) * step(0.2, b.z));
  } else if (skIs(16)) {
    col = mix(col, ink, skLine(b.y - 1.437, 0.0035));
    float peak = b.y - 1.463 - 0.028 * skRidge(b.x * 2.6 + 0.2) + 0.004;
    col = mix(col, ink, step(ax, 0.075) * skStep(0.0, -peak) * step(1.448, b.y));
  } else if (skIs(7)) {
    refl = skLine(uv.x, 0.09) * step(0.03, uv.y) * 0.8;
  } else if (skIs(8)) {
    skCoat = 0.7;
    skSheen = 0.0;
  } else if (skIs(9)) {
    // Top sheet: summit line over a dusk gradient, aurora threads at the tip.
    float z = uv.y;
    float t = sat((0.84 - z) / 1.8);
    vec3 sky = mix(vec3(0.90, 0.085, 0.020), vec3(1.0, 0.46, 0.025), smoothstep(0.0, 0.55, t));
    sky = mix(sky, vec3(0.030, 0.62, 0.52), smoothstep(0.60, 0.86, t));
    float far = uv.x * 0.5 + 0.5 - 0.30 - 0.55 * skRidge(z * 0.9 + 0.13);
    float near1 = uv.x * 0.5 + 0.5 - 0.02 - 0.62 * skRidge(z * 0.62 + 0.55);
    col = mix(sky, sky * vec3(0.24, 0.20, 0.42), skStep(0.0, -far) * smoothstep(0.92, 0.80, t));
    col = mix(col, vec3(0.012, 0.028, 0.085), skStep(0.0, -near1) * smoothstep(0.86, 0.72, t));
    float th = sin(z * 21.0 + sin(z * 7.0) * 2.0) * 0.32;
    col = mix(col, vec3(0.62, 1.0, 0.80), (skLine(uv.x - th, 0.05) + skLine(uv.x - th * 0.6 - 0.3, 0.03)) * smoothstep(0.66, 0.8, t));
    col = mix(col, ink, skStep(0.80, abs(uv.x)));
    skCoat = 1.0;
    skSheen = 0.0;
  } else if (skIs(10)) {
    float z = uv.y;
    col = mix(col, ink, skStep(0.0, 0.5 * skRidge(z * 0.8) + 0.18 - abs(uv.x)) * step(-0.72, z) * step(z, 0.6));
    skGlow = col * uSkier.w * 0.25;
    skSheen = 0.0;
  } else if (skIs(12)) {
    col = mix(col, vec3(0.94, 0.12, 0.03), step(0.5, fract(uv.y * 11.0)) * step(0.27, uv.y) * step(0.3, b.z));
  } else if (skIs(13)) {
    skGlow = vec3(1.0, 0.86, 0.66) * (0.6 + 5.0 * uSkier.z);
    skSheen = 0.0;
  } else if (skIs(14)) {
    skGlow = vec3(1.0, 0.075, 0.03) * uSkier.y;
    skSheen = 0.0;
  } else skSheen = 0.0;
  // Retro-reflective tape: catches the moon sky from any side.
  col = mix(col, vec3(0.80, 0.88, 0.96), refl);
  rough = mix(rough, 0.3, refl);
  skGlow += vec3(0.30, 0.42, 0.52) * refl * 0.30;
  // Snow dusted onto whatever faces up, thrown by deep turns and crashes.
  float dust = smoothstep(0.62 - 0.55 * uSkier.x, 1.0, texture(tNoise, b.xy * 1.7 + b.z).r + 0.35 * texture(tNoise, b.zy * 6.0).g);
  float low = smoothstep(0.62, 0.12, b.y) * (vSkMat.x > 8.5 && vSkMat.x < 10.5 ? 0.35 : 1.0);
  float snow = dust * sat(uSkier.x + low * 0.30) * (skIs(5) || skIs(13) || skIs(14) || skIs(10) ? 0.0 : 1.0);
  col = mix(col, vec3(0.74, 0.83, 0.93), snow * 0.85);
  rough = mix(rough, 0.9, snow);
  metal *= 1.0 - snow;
  if (!gl_FrontFacing) { col *= 0.22; skGlow *= 0.2; refl = 0.0; }
}
`;

export interface SkierUniforms { uSkier: { value: Vector4 } }

/** One physical material for the whole skier: part data arrives per vertex, detail comes from the shader. */
export function skierMaterial(globals: Uniforms): { material: Material; uniforms: SkierUniforms } {
  const uniforms: SkierUniforms = { uSkier: { value: new Vector4(0.1, 0.6, 0, 0) } };
  const m = joinWorld(new MeshPhysicalMaterial({
    vertexColors: true, side: DoubleSide, roughness: 1, metalness: 1, clearcoat: 1, clearcoatRoughness: 0.09, sheen: 1, sheenRoughness: 0.42, envMapIntensity: 1.15,
  }), globals);
  m.sheenColor.set('#6f93c4');
  const join = m.onBeforeCompile;
  m.onBeforeCompile = (s, r) => {
    join.call(m, s, r);
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aMat;\nvarying vec4 vSkMat;\nvarying vec2 vSkUv;\nvarying vec3 vSkBind;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSkMat = aMat;\nvSkUv = uv;\nvSkBind = position;');
    s.fragmentShader = s.fragmentShader
      .replace('void main() {', `${DETAIL}\nvoid main() {`)
      .replace('#include <color_fragment>', '#include <color_fragment>\nfloat skRough = vSkMat.y;\nfloat skMetal = vSkMat.z;\nskDetail(diffuseColor.rgb, skRough, skMetal);')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = skRough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = skMetal;')
      .replace('#include <normal_fragment_maps>', 'normal = skBump(normal, -vViewPosition, skRelief(vSkBind, vSkUv));')
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.clearcoat *= skCoat;\nmaterial.sheenColor *= skSheen;')
      // Snow light, moon rim and an aurora edge: the figure stays readable against any slope.
      .replace('outgoingLight = applyFog(outgoingLight, vLyWp);', `
        float skAo = vSkMat.w;
        outgoingLight *= 0.35 + 0.65 * skAo;
        float skF = pow(1.0 - sat(dot(lyN, lyV)), 2.6);
        float skFace = 0.5 + 0.5 * dot(lyN, lyV);
        outgoingLight += diffuseColor.rgb * vec3(0.125, 0.150, 0.195) * skFace * skFace * skAo;
        outgoingLight += (uMoonCol * (0.10 + 0.34 * lyMoon) * smoothstep(-0.35, 0.6, dot(lyN, uMoon) + lyN.y * 0.45) + uAurora * (1.1 + 1.6 * uSkier.w)) * skF * (0.30 + diffuseColor.rgb) * skAo;
        outgoingLight += skGlow;
        outgoingLight = applyFog(outgoingLight, vLyWp);`);
  };
  m.customProgramCacheKey = () => 'lyngen-skier';
  return { material: m, uniforms };
}
