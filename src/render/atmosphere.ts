import * as THREE from 'three';
import { makeRng } from '../core/math.ts';
import { MOON_DIR } from '../world/heightfield.ts';

export const MOON = new THREE.Vector3(...MOON_DIR);
/** Azimuth of the sun below the horizon: the pink-orange band over the fjord. */
export const GLOW = new THREE.Vector3(0.66, 0, -0.75).normalize();
export const LAYER_REFLECT = 1;

const f = (n: number) => n.toFixed(5);

/**
 * One analytic sky shared by the dome, aerial perspective and the water. Peaks dissolve into exactly the
 * colour behind them, which is what sells distance in blue hour.
 */
export const AIR_GLSL = /* glsl */ `
const vec3 MOON_D = vec3(${f(MOON.x)}, ${f(MOON.y)}, ${f(MOON.z)});
const vec2 GLOW_D = vec2(${f(GLOW.x)}, ${f(GLOW.z)});
vec3 skyBase(vec3 d) {
  float y = max(d.y, 0.0);
  float az = dot(d.xz / max(length(d.xz), 1e-4), GLOW_D) * 0.5 + 0.5;
  vec3 c = mix(vec3(0.019, 0.058, 0.185), vec3(0.0055, 0.0145, 0.056), smoothstep(0.08, 0.72, y));
  c = mix(c, vec3(0.070, 0.132, 0.315), exp(-y * 7.0));
  c += vec3(0.56, 0.17, 0.30) * pow(az, 2.6) * exp(-y * 8.5) * 0.26;
  c += vec3(1.05, 0.40, 0.15) * pow(az, 5.0) * exp(-y * 19.0) * 0.62;
  float m = max(dot(d, MOON_D), 0.0);
  c += vec3(0.30, 0.42, 0.66) * (pow(m, 26.0) * 0.16 + pow(m, 220.0) * 0.30);
  return c;
}
float airDepth(float y0, float y1, float H, float L) {
  float dy = y1 - y0;
  if (abs(dy) < 0.5) return exp(-y0 / H) * L;
  return H * (exp(-y0 / H) - exp(-y1 / H)) / dy * L;
}
vec3 airTransmit(vec3 wp) {
  float L = distance(wp, cameraPosition);
  float y0 = max(cameraPosition.y, 0.0), y1 = max(wp.y, 0.0);
  float od = airDepth(y0, y1, 1500.0, L) * 0.000105 + airDepth(y0, y1, 60.0, L) * 0.00020;
  return exp(-od * vec3(0.82, 1.0, 1.22));
}
vec3 applyAir(vec3 col, vec3 wp) {
  vec3 T = airTransmit(wp);
  vec3 d = normalize(wp - cameraPosition);
  d = normalize(vec3(d.x, max(d.y, 0.0) + 0.075, d.z));
  // Air below the horizon line is in the mountain's own shade: cooler and darker than the sky behind the peaks.
  float below = smoothstep(500.0, -40.0, wp.y);
  return col * T + skyBase(d) * mix(vec3(0.86, 0.94, 1.0), vec3(0.46, 0.66, 0.86), below) * (1.0 - T);
}
`;

/** Replaces three's fog so every built-in material gets the same air. Must run before any material compiles. */
export function installAtmosphere() {
  THREE.ShaderChunk.fog_pars_vertex = `#ifdef USE_FOG\n varying vec3 vFogW;\n#endif`;
  THREE.ShaderChunk.fog_vertex = /* glsl */ `
#ifdef USE_FOG
  vec4 fogW = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    fogW = instanceMatrix * fogW;
  #endif
  vFogW = (modelMatrix * fogW).xyz;
#endif`;
  THREE.ShaderChunk.fog_pars_fragment = `#ifdef USE_FOG\n varying vec3 vFogW;\n${AIR_GLSL}\n#endif`;
  THREE.ShaderChunk.fog_fragment = `#ifdef USE_FOG\n gl_FragColor.rgb = applyAir(gl_FragColor.rgb, vFogW);\n#endif`;
}

/** Tileable fbm: R height, GB gradient, A second independent height. The one noise lookup everything shares. */
export function makeNoiseTexture(size = 256): THREE.DataTexture {
  const layer = (seed: number, base: number) => {
    const out = new Float32Array(size * size);
    const rng = makeRng(seed);
    let amp = 1;
    for (let o = 0, f = base; f <= size / 4; o++, f *= 2, amp *= 0.52) {
      const g = new Float32Array(f * f).map(() => rng() * 2 - 1);
      for (let y = 0; y < size; y++) {
        const fy = (y / size) * f, j = Math.floor(fy), ty = fy - j, sy = ty * ty * (3 - 2 * ty);
        for (let x = 0; x < size; x++) {
          const fx = (x / size) * f, i = Math.floor(fx), tx = fx - i, sx = tx * tx * (3 - 2 * tx);
          const a = g[(j % f) * f + (i % f)], b = g[(j % f) * f + ((i + 1) % f)];
          const c = g[((j + 1) % f) * f + (i % f)], d = g[((j + 1) % f) * f + ((i + 1) % f)];
          out[y * size + x] += amp * ((a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy);
        }
      }
    }
    // Normalise by standard deviation so thresholds mean the same thing everywhere.
    let v = 0;
    for (const h of out) v += h * h;
    v = Math.sqrt(v / out.length);
    return out.map((h) => h / v);
  };
  const a = layer(11, 6);
  const b = layer(77, 5);
  const px = new Uint8Array(size * size * 4);
  const w = (i: number) => (i + size) % size;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const k = y * size + x;
    const gx = a[y * size + w(x + 1)] - a[y * size + w(x - 1)];
    const gy = a[w(y + 1) * size + x] - a[w(y - 1) * size + x];
    px[k * 4] = THREE.MathUtils.clamp(128 + a[k] * 50, 0, 255);
    px[k * 4 + 1] = THREE.MathUtils.clamp(128 + gx * 150, 0, 255);
    px[k * 4 + 2] = THREE.MathUtils.clamp(128 + gy * 150, 0, 255);
    px[k * 4 + 3] = THREE.MathUtils.clamp(128 + b[k] * 50, 0, 255);
  }
  const t = new THREE.DataTexture(px, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

export class LightRig {
  readonly moon = new THREE.DirectionalLight(new THREE.Color(0.52, 0.70, 1.0), 1.62);
  readonly glow = new THREE.DirectionalLight(new THREE.Color(1.0, 0.46, 0.40), 0.46);
  readonly sky = new THREE.HemisphereLight(0xffffff, 0xffffff, Math.PI);
  readonly lamp = new THREE.SpotLight(new THREE.Color(1.0, 0.82, 0.58), 0, 80, 0.66, 1, 0.9);
  readonly fire = new THREE.PointLight(new THREE.Color(1.0, 0.42, 0.12), 0, 60, 1.6);
  private readonly texel: number;
  private readonly right = new THREE.Vector3();
  private readonly up = new THREE.Vector3();

  constructor(scene: THREE.Scene, shadowSize: number) {
    const ext = 62;
    const m = this.moon;
    m.castShadow = shadowSize > 0;
    if (shadowSize) m.shadow.mapSize.set(shadowSize, shadowSize);
    m.shadow.camera.left = m.shadow.camera.bottom = -ext;
    m.shadow.camera.right = m.shadow.camera.top = ext;
    m.shadow.camera.near = 10;
    m.shadow.camera.far = 420;
    m.shadow.bias = -0.0012;
    m.shadow.normalBias = 0.05;
    m.shadow.radius = 2.4;
    this.texel = (ext * 2) / Math.max(1, shadowSize);
    this.right.crossVectors(new THREE.Vector3(0, 1, 0), MOON).normalize();
    this.up.crossVectors(MOON, this.right).normalize();
    this.glow.position.copy(GLOW).multiplyScalar(100).setY(17);
    for (const l of [m, this.glow, this.sky, this.lamp, this.fire]) {
      l.layers.enable(LAYER_REFLECT);
      scene.add(l);
    }
    scene.add(m.target, this.glow.target, this.lamp.target);
    this.setAurora(0.4);
  }

  /** The northern lights are a real light source here: they lift and tint every upward surface. */
  setAurora(level: number) {
    const a = level * 0.05;
    this.sky.color.setRGB(0.060 + a * 0.10, 0.112 + a * 0.95, 0.270 + a * 0.42);
    this.sky.groundColor.setRGB(0.034, 0.056, 0.128);
  }

  /** Follow the rider, snapped to shadow texels so edges never crawl. */
  follow(x: number, y: number, z: number) {
    const p = new THREE.Vector3(x, y, z);
    const a = p.dot(this.right), b = p.dot(this.up);
    p.addScaledVector(this.right, Math.round(a / this.texel) * this.texel - a);
    p.addScaledVector(this.up, Math.round(b / this.texel) * this.texel - b);
    this.moon.target.position.copy(p);
    this.moon.position.copy(p).addScaledVector(MOON, 220);
  }
}
