import * as THREE from 'three';
import type { HeightField } from '../world/heightfield.ts';
import { NEAR_SPEC } from '../world/heightfield.ts';
import type { TrackMaps } from './tracks.ts';
import { LAYER_REFLECT } from './atmosphere.ts';

function halfTexture(field: HeightField, aniso: number): THREE.DataTexture {
  const { nx, nd } = field.spec;
  const src = field.shade;
  const px = new Uint16Array(src.length);
  for (let i = 0; i < src.length; i++) px[i] = THREE.DataUtils.toHalfFloat(src[i]);
  const t = new THREE.DataTexture(px, nx, nd, THREE.RGBAFormat, THREE.HalfFloatType);
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = aniso;
  t.needsUpdate = true;
  return t;
}

function matTexture(field: HeightField, aniso: number): THREE.DataTexture {
  const t = new THREE.DataTexture(field.mat, field.spec.nx, field.spec.nd, THREE.RGBAFormat);
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = aniso;
  t.needsUpdate = true;
  return t;
}

const PARS = /* glsl */ `
#ifdef NEAR_FIELD
#define RS 1.0
#define RF 1.0
#else
#define RS 0.30
#define RF 5.0
#endif
uniform sampler2D uNrm, uMat, uNoise;
uniform vec4 uField;   // x0, d0, 1/width, 1/depth
uniform vec2 uHalfTexel;
#ifdef NEAR_FIELD
uniform sampler2D uTrackA, uTrackB;
uniform vec3 uTrackAC, uTrackBC; // centre x, centre z, half size
#endif
vec3 tEmit; vec3 tNormal; float tMoon; float tAO;
vec3 hash32(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973));
  q += dot(q, q.yxz + 33.33);
  return fract((q.xxy + q.yzz) * q.zyx);
}
`;

const SURFACE = /* glsl */ `
{
  vec3 wp = vFogW;
  vec3 toCam = cameraPosition - wp;
  float dist = length(toCam);
  vec3 V = toCam / dist;
  vec2 fuv = (vec2(wp.x, -wp.z) - uField.xy) * uField.zw + uHalfTexel;
  vec4 tn = texture2D(uNrm, fuv);
  vec4 tm = texture2D(uMat, fuv);
  vec3 N = vec3(tn.x, sqrt(max(0.02, 1.0 - dot(tn.xy, tn.xy))), tn.y);
  float slope = 1.0 - N.y;
  tMoon = tn.z; tAO = tn.w;
  vec2 p = wp.xz;
  vec4 nBig = texture2D(uNoise, p * 0.0027 + 0.17);
  vec4 n1 = texture2D(uNoise, p * 0.019);
#ifdef NEAR_FIELD
  float powder = tm.g;
  vec4 n2 = texture2D(uNoise, p * 0.105 + 0.31);
  vec4 n3 = texture2D(uNoise, p * 0.52);
  float f1 = exp(-dist / 420.0), f2 = exp(-dist / 90.0), f3 = exp(-dist / 20.0);
  // Wind crust: long anisotropic ripples across the prevailing wind. Powder: soft pillows.
  vec4 rip = texture2D(uNoise, vec2(p.x * 0.028 + p.y * 0.016, p.y * 0.16 - p.x * 0.05));
  float crust = 1.0 - powder;
  vec2 g = (n1.gb - 0.5) * 0.36 * f1 + (nBig.gb - 0.5) * 0.16;
  g += (rip.gb - 0.5) * vec2(0.10, 0.62) * f2 * smoothstep(0.25, 0.9, crust);
  g += (n2.gb - 0.5) * mix(0.16, 0.24, crust) * f2;
  g += (n3.gb - 0.5) * 0.20 * f3;
#else
  float powder = 0.7, crust = 0.3;
  vec4 n2 = texture2D(uNoise, p * 0.0091 + 0.4);
  vec2 g = (n2.gb - 0.5) * 0.34 + (n1.gb - 0.5) * 0.22 * exp(-dist / 5000.0);
#endif
  // Cliffs are projected from the side, with relief stretched along the fall line like real gullied faces.
  // Snow then lies wherever that relief is flat enough to hold it.
  float rock = 0.0, strata = 0.5, seam = 0.0;
  vec3 Ns = N;
  Ns.xz -= g;
  if (tm.r > 0.02) {
    float wx = smoothstep(0.35, 0.65, abs(N.x) / (abs(N.x) + abs(N.z) + 1e-4));
    vec2 ca = vec2(wp.x, wp.y);
    vec2 cb = vec2(wp.z, wp.y);
    vec2 sA = vec2(0.0125, 0.0058) * RS, sB = vec2(0.055, 0.032) * RS, sC = vec2(0.27, 0.21) * RS;
    vec4 rA = mix(texture2D(uNoise, ca * sA), texture2D(uNoise, cb * sA), wx);
    const mat2 R1 = mat2(0.848, 0.530, -0.530, 0.848), R2 = mat2(0.326, -0.945, 0.945, 0.326);
    vec4 rB = mix(texture2D(uNoise, R1 * ca * sB.x + rA.ra * 0.7), texture2D(uNoise, R1 * cb * sB.x + rA.ra * 0.7), wx);
    vec4 rC = mix(texture2D(uNoise, R2 * ca * sC.x), texture2D(uNoise, R2 * cb * sC.x), wx);
    vec2 kD = vec2(0.0215, 0.0125) * RS;
    vec4 rD = mix(texture2D(uNoise, R2 * (ca * kD) + rA.ar * 0.35), texture2D(uNoise, R2 * (cb * kD) + rA.ar * 0.35), wx);
    float fC = exp(-dist / (110.0 * RF)), fB = exp(-dist / (700.0 * RF));
    vec3 T = normalize(vec3(-N.z, 0.0, N.x) + 1e-4);
    vec2 rg = (rA.gb - 0.5) * 1.5 + (rD.gb - 0.5) * 1.5 + (rB.gb - 0.5) * (0.25 + 1.3 * smoothstep(0.35, 0.7, rD.a)) * fB + (rC.gb - 0.5) * 1.5 * fC;
    vec3 Nr = normalize(N - T * rg.x * sign(N.x * T.z - N.z * T.x) * 1.15 - vec3(0.0, 1.0, 0.0) * rg.y * 0.85);
    strata = sin(wp.y * 0.42 / RF + wp.x * 0.05 + rA.a * 8.0 + rB.r * 2.0) * 0.5 + 0.5;
    float hold = Nr.y + (rA.r - 0.5) * 0.55 + (nBig.r - 0.5) * 0.5 + (rB.a - 0.5) * 0.26 + (rD.r - 0.5) * 0.36 + (strata - 0.5) * 0.10 + (rC.r - 0.5) * 0.24 * fC;
    float thr = mix(0.12, 0.80, tm.r);
    rock = smoothstep(-0.03, 0.09, thr - hold);
    Ns = mix(Ns, Nr, max(rock, tm.r * 0.45));
    n2 = mix(n2, mix(mix(rD, rB, 0.4), rC, 0.4 * fC), rock);
    // Fracture lines: thin dark seams where two noise fields cross.
    seam = max(smoothstep(0.035, 0.0, abs(rD.r - 0.5)) * 0.65, smoothstep(0.05, 0.0, abs(rB.a - 0.5)) * 0.45 * fB) * rock;
  }
  N = Ns;

  vec3 snowCol = mix(vec3(0.83, 0.89, 0.965), vec3(0.80, 0.85, 0.93), crust * n1.a);
  vec3 rockCol = mix(vec3(0.060, 0.068, 0.090), vec3(0.205, 0.200, 0.215), clamp(n2.a * 0.75 + (strata - 0.5) * 0.5, 0.0, 1.0));
  vec3 alb = mix(snowCol, rockCol * (1.0 - seam), rock);
  tEmit = vec3(0.0);

#ifdef NEAR_FIELD
  // Ski tracks: depth maps re-rendered around the rider each frame.
  vec2 ta = (p - uTrackAC.xy) / uTrackAC.z;
  vec2 tb = (p - uTrackBC.xy) / uTrackBC.z;
  float inA = 1.0 - smoothstep(0.86, 0.98, max(abs(ta.x), abs(ta.y)));
  float inB = (1.0 - smoothstep(0.88, 0.98, max(abs(tb.x), abs(tb.y)))) * (1.0 - inA);
  float cut = 0.0;
  if (inA > 0.0) {
    vec2 uv = ta * 0.5 + 0.5; float e = 1.25 / 2048.0; float w = uTrackAC.z * 2.0 * e;
    float c = texture2D(uTrackA, uv).r;
    float dx = texture2D(uTrackA, uv + vec2(e, 0.0)).r - texture2D(uTrackA, uv - vec2(e, 0.0)).r;
    float dz = texture2D(uTrackA, uv + vec2(0.0, e)).r - texture2D(uTrackA, uv - vec2(0.0, e)).r;
    N.xz += vec2(dx, dz) / (2.0 * w) * 0.95 * inA;
    cut += c * inA;
  }
  if (inB > 0.0) {
    vec2 uv = tb * 0.5 + 0.5; float e = 1.0 / 1024.0; float w = uTrackBC.z * 2.0 * e;
    float c = texture2D(uTrackB, uv).r;
    float dx = texture2D(uTrackB, uv + vec2(e, 0.0)).r - texture2D(uTrackB, uv - vec2(e, 0.0)).r;
    float dz = texture2D(uTrackB, uv + vec2(0.0, e)).r - texture2D(uTrackB, uv - vec2(0.0, e)).r;
    N.xz += vec2(dx, dz) / (2.0 * w) * 1.4 * inB;
    cut += c * inB;
  }
  alb *= mix(vec3(1.0), vec3(0.50, 0.62, 0.82), clamp(cut * 5.0, 0.0, 0.85));
#endif

  N = normalize(N);

  // Dark forest skirts on distant shores.
  #ifdef NEAR_FIELD
  alb = mix(alb, vec3(0.040, 0.060, 0.078), tm.a * 0.82 * smoothstep(130.0, 620.0, dist));
#else
  alb = mix(alb, vec3(0.018, 0.030, 0.036), clamp(tm.a * (0.62 + 0.45 * n1.r), 0.0, 0.88));
#endif
  // Tide line: wet stone and thin ice where the mountain meets the fjord.
  float wet = 1.0 - smoothstep(0.25, 0.95, wp.y + (n1.r - 0.5) * 0.9);
  alb = mix(alb, mix(vec3(0.030, 0.036, 0.045), vec3(0.30, 0.38, 0.46), smoothstep(0.5, 0.75, n2.a) * 0.6), wet);

  float snowy = (1.0 - rock) * (1.0 - wet);
  // Snow is forward-scattering: crests between you and the moon glow along their edge.
  float graze = pow(1.0 - max(dot(N, V), 0.0), 3.0);
  float fwd = pow(max(dot(-V, MOON_D), 0.0), 2.0);
  tEmit += vec3(0.30, 0.44, 0.76) * graze * (0.03 + 0.50 * fwd) * tMoon * snowy;

#ifdef NEAR_FIELD
  // Ice crystals: stable world-space facets that wink as the viewpoint moves.
  if (dist < 60.0 && snowy > 0.2) {
    float lod = exp2(floor(log2(max(dist, 3.0) / 3.0)));
    vec2 gp = p * 26.0 / lod;
    vec2 id = floor(gp);
    vec3 h = hash32(id + lod * 17.0);
    vec2 q = fract(gp) - 0.5 - (h.xy - 0.5) * 0.5;
    vec3 rn = normalize(vec3(h.x - 0.5, 0.42, h.y - 0.5) + N * 0.25);
    float s = pow(max(dot(rn, normalize(MOON_D + V)), 0.0), 90.0);
    s *= smoothstep(0.15, 0.03, length(q)) * step(0.68, h.z);
    tEmit += vec3(0.75, 0.88, 1.1) * s * 2.6 * (0.12 + 0.88 * tMoon) * snowy * (1.0 - smoothstep(30.0, 60.0, dist)) * (1.0 - min(1.0, cut * 8.0));
  }
  tEmit += alb * vec3(1.25, 0.50, 0.145) * tm.b * 1.5;
#endif
  diffuseColor.rgb = alb;
  tNormal = normalize((viewMatrix * vec4(N, 0.0)).xyz);
}
`;

export function makeTerrainMaterial(field: HeightField, noise: THREE.Texture, tracks: TrackMaps | null, aniso: number): THREE.MeshLambertMaterial {
  const s = field.spec;
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  const uniforms: Record<string, THREE.IUniform> = {
    uNrm: { value: halfTexture(field, aniso) },
    uMat: { value: matTexture(field, aniso) },
    uNoise: { value: noise },
    uField: { value: new THREE.Vector4(s.x0, s.d0, 1 / (s.nx * s.cell), 1 / (s.nd * s.cell)) },
    uHalfTexel: { value: new THREE.Vector2(0.5 / s.nx, 0.5 / s.nd) },
  };
  if (tracks) {
    mat.defines = { NEAR_FIELD: '' };
    Object.assign(uniforms, {
      uTrackA: { value: tracks.near.texture },
      uTrackB: { value: tracks.far.texture },
      uTrackAC: { value: tracks.nearC },
      uTrackBC: { value: tracks.farC },
    });
  }
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader.replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 1.0, 0.0);');
    const lights = THREE.ShaderChunk.lights_fragment_begin.replace(
      'getDirectionalLightInfo( directionalLight, directLight );',
      `getDirectionalLightInfo( directionalLight, directLight );
       #if UNROLLED_LOOP_INDEX == 0
         directLight.color *= tMoon;
       #endif`,
    );
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', `${PARS}\nvoid main() {`)
      .replace('#include <color_fragment>', SURFACE)
      .replace('#include <normal_fragment_begin>', 'float faceDirection = 1.0; vec3 normal = tNormal; vec3 nonPerturbedNormal = normal;')
      .replace('#include <normal_fragment_maps>', '')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += tEmit;')
      .replace('#include <lights_fragment_begin>', lights)
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\n reflectedLight.indirectDiffuse *= mix(tAO, 1.0, 0.25);');
  };
  mat.customProgramCacheKey = () => (tracks ? 'terrain-near' : 'terrain-far');
  return mat;
}

const CHUNK = 128;
const NODES = 64;
/** Vertex spacing per LOD in metres, and the distance at which it hands over. */
const LODS = [1, 2, 4, 8, 16];
const RANGE = [95, 230, 520, 1050, Infinity];

interface Chunk { i: number; j: number; mesh: THREE.Mesh; lod: number; geo: (THREE.BufferGeometry | undefined)[] }

/** Skirted chunk LODs over the playable mountain. Shading comes from field textures, so swaps are invisible. */
export class NearTerrain {
  readonly group = new THREE.Group();
  private chunks: Chunk[] = [];
  private indices = LODS.map((s) => NearTerrain.buildIndex(CHUNK / s));
  private field: HeightField;

  constructor(field: HeightField, mat: THREE.Material) {
    this.field = field;
    const ci = Math.floor((field.spec.nx - 1) / NODES), cj = Math.floor((field.spec.nd - 1) / NODES);
    for (let j = 0; j < cj; j++) for (let i = 0; i < ci; i++) {
      const mesh = new THREE.Mesh(undefined, mat);
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      const c: Chunk = { i, j, mesh, lod: -1, geo: [] };
      this.setLod(c, 4);
      this.chunks.push(c);
      this.group.add(mesh);
    }
  }

  private static buildIndex(n: number): THREE.BufferAttribute {
    // Grid of (n+1)^2 plus a skirt ring appended in edge order.
    const idx: number[] = [];
    const w = n + 1;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const a = j * w + i;
      idx.push(a, a + 1, a + w, a + 1, a + w + 1, a + w);
    }
    let s = w * w;
    const edge = (at: (k: number) => number, flip: boolean) => {
      for (let k = 0; k < n; k++) {
        const a = at(k), b = at(k + 1), c = s + k, d = s + k + 1;
        if (flip) idx.push(a, c, b, b, c, d);
        else idx.push(a, b, c, b, d, c);
      }
      s += w;
    };
    edge((k) => k, true);
    edge((k) => n * w + k, false);
    edge((k) => k * w, false);
    edge((k) => k * w + n, true);
    return new THREE.BufferAttribute(new Uint32Array(idx), 1);
  }

  private build(c: Chunk, lod: number): THREE.BufferGeometry {
    const { field } = this;
    const { x0, d0, cell, nx } = field.spec;
    const step = LODS[lod], n = CHUNK / step, w = n + 1;
    const pos = new Float32Array((w * w + 4 * w) * 3);
    const ox = x0 + c.i * CHUNK, od = d0 + c.j * CHUNK;
    let lo = Infinity, hi = -Infinity, k = 0;
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
      const x = ox + i * step, d = od + j * step;
      const y = step < cell ? field.heightAt(x, -d) : field.h[Math.round((d - d0) / cell) * nx + Math.round((x - x0) / cell)];
      pos[k++] = x; pos[k++] = y; pos[k++] = -d;
      if (y < lo) lo = y;
      if (y > hi) hi = y;
    }
    const drop = step * 1.1 + 0.4;
    const skirt = (at: number) => { pos[k++] = pos[at * 3]; pos[k++] = pos[at * 3 + 1] - drop; pos[k++] = pos[at * 3 + 2]; };
    for (let i = 0; i <= n; i++) skirt(i);
    for (let i = 0; i <= n; i++) skirt(n * w + i);
    for (let i = 0; i <= n; i++) skirt(i * w);
    for (let i = 0; i <= n; i++) skirt(i * w + n);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setIndex(this.indices[lod]);
    const cy = (lo + hi) / 2;
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(ox + CHUNK / 2, cy, -od - CHUNK / 2), Math.hypot(CHUNK * 0.7072, (hi - lo) / 2 + drop));
    return g;
  }

  private setLod(c: Chunk, lod: number) {
    c.geo[lod] ??= this.build(c, lod);
    c.mesh.geometry = c.geo[lod]!;
    c.lod = lod;
  }

  update(x: number, z: number, force = false) {
    const { x0, d0 } = this.field.spec;
    let budget = force ? 1e9 : 2;
    for (const c of this.chunks) {
      const dx = Math.max(0, Math.abs(x - (x0 + (c.i + 0.5) * CHUNK)) - CHUNK / 2);
      const dz = Math.max(0, Math.abs(-z - (d0 + (c.j + 0.5) * CHUNK)) - CHUNK / 2);
      const dist = Math.hypot(dx, dz);
      let want = 0;
      while (dist > RANGE[want]) want++;
      // Hysteresis when coarsening.
      if (want === c.lod || (want === c.lod + 1 && dist < RANGE[c.lod] * 1.12)) continue;
      if (!c.geo[want]) {
        if (budget <= 0) continue;
        budget--;
      }
      this.setLod(c, want);
    }
  }
}

/** Static far mountains, tiled for culling. */
export function buildFarTerrain(field: HeightField, mat: THREE.Material, stride: number, cutNear: boolean, reflect: boolean): THREE.Group {
  const { x0, d0, cell, nx, nd } = field.spec;
  const g = new THREE.Group();
  const T = 40;
  const mx = Math.floor((nx - 1) / stride), md = Math.floor((nd - 1) / stride);
  const N = NEAR_SPEC;
  const nx1 = N.x0 + (N.nx - 1) * N.cell, nd1 = N.d0 + (N.nd - 1) * N.cell;
  const inside = (x: number, d: number, m: number) => x > N.x0 + m && x < nx1 - m && d > N.d0 + m && d < nd1 - m;
  for (let tj = 0; tj < md; tj += T) for (let ti = 0; ti < mx; ti += T) {
    const w = Math.min(T, mx - ti), h = Math.min(T, md - tj);
    const pos = new Float32Array((w + 1) * (h + 1) * 3);
    let k = 0, top = -1e9;
    for (let j = 0; j <= h; j++) for (let i = 0; i <= w; i++) {
      const gi = (ti + i) * stride, gj = (tj + j) * stride;
      const x = x0 + gi * cell, d = d0 + gj * cell;
      let y = field.h[gj * nx + gi];
      top = Math.max(top, y);
      if (cutNear && inside(x, d, 2)) y -= 16;
      pos[k++] = x; pos[k++] = y; pos[k++] = -d;
    }
    if (top < 0) continue;
    const idx: number[] = [];
    const s = stride * cell;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const x = x0 + (ti + i) * s, d = d0 + (tj + j) * s;
      if (cutNear && inside(x, d, 4) && inside(x + s, d + s, 4)) continue;
      const a = j * (w + 1) + i, b = a + w + 1;
      idx.push(a, a + 1, b, a + 1, b + 1, b);
    }
    if (!idx.length) continue;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setIndex(idx);
    geo.computeBoundingSphere();
    const m = new THREE.Mesh(geo, mat);
    m.matrixAutoUpdate = false;
    if (reflect) m.layers.enable(LAYER_REFLECT);
    g.add(m);
  }
  return g;
}
