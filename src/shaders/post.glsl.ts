export const POST_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

export const DOWN_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uMap;
uniform vec2 uTexel;
uniform float uThreshold;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(uMap, vUv + uTexel * vec2(-1.0, -1.0)).rgb + texture2D(uMap, vUv + uTexel * vec2(1.0, -1.0)).rgb
    + texture2D(uMap, vUv + uTexel * vec2(-1.0, 1.0)).rgb + texture2D(uMap, vUv + uTexel * vec2(1.0, 1.0)).rgb;
  c = min(c * 0.25, vec3(12.0));
  if (uThreshold > 0.0) {
    float l = max(c.r, max(c.g, c.b));
    c *= smoothstep(uThreshold * 0.85, uThreshold * 1.5, l);
  }
  gl_FragColor = vec4(c, 1.0);
}
`;

export const UP_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uMap;
uniform sampler2D uBase;
uniform vec2 uTexel;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(uMap, vUv).rgb * 2.0;
  c += texture2D(uMap, vUv + uTexel * vec2(1.4, 0.0)).rgb + texture2D(uMap, vUv - uTexel * vec2(1.4, 0.0)).rgb;
  c += texture2D(uMap, vUv + uTexel * vec2(0.0, 1.4)).rgb + texture2D(uMap, vUv - uTexel * vec2(0.0, 1.4)).rgb;
  gl_FragColor = vec4(c / 6.0 * 0.85 + texture2D(uBase, vUv).rgb, 1.0);
}
`;

export const GRADE_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uMap;
uniform sampler2D uBloom;
uniform float uDim;
varying vec2 vUv;
vec3 shoulder(vec3 x) {
  // Identity through the mid-tones, soft roll-off above 0.62.
  vec3 t = max(x - 0.62, 0.0);
  return min(x, 0.62) + 0.38 * (1.0 - exp(-t / 0.38 * 0.9));
}
void main() {
  vec3 c = texture2D(uMap, vUv).rgb + texture2D(uBloom, vUv).rgb * 0.35;
  vec2 q = (vUv - 0.5) * vec2(1.05, 1.0);
  c *= 1.0 - 0.18 * smoothstep(0.25, 0.85, dot(q, q) * 2.0);
  c = shoulder(c * 1.06);
  c = c + vec3(0.0016, 0.0032, 0.0078) * (1.0 - c);
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, mix(1.06, 0.72, uDim)) * mix(1.0, 0.65, uDim);
  c = clamp(c, 0.0, 1.0);
  vec3 s = mix(c * 12.92, 1.055 * pow(max(c, 1e-5), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  vec3 n = fract(vec3(p3(gl_FragCoord.xy), p3(gl_FragCoord.xy + 17.0), p3(gl_FragCoord.xy + 41.0)));
  gl_FragColor = vec4(s + (n - 0.5) / 255.0, 1.0);
}
`.replace('vec3 shoulder', /* glsl */ `float p3(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}
vec3 shoulder`);
