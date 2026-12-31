import {
  BufferAttribute, BufferGeometry, Frustum, Group, Mesh, ShaderMaterial, Sphere, Vector3, Vector4, type DataTexture, type Texture,
} from 'three';
import type { Disposer } from '../../core/Disposer.ts';
import { WORLD } from '../../shaders/common.ts';
import type { HeightGrid } from '../../world/Alpine.ts';
import { GRID_S, GRID_X } from '../../world/CourseSpec.ts';
import { MIRROR_LAYER, worldMaterial, type Uniforms } from './Lighting.ts';
import { dataTexture, heightTexture } from './textures.ts';

const N = 96;
const LEVELS = 8;

/** Terrain fragment stage, shared by the clipmap and the far range. */
const FRAG = /* glsl */ `
${WORLD}
uniform sampler2D tVistaA;
uniform vec4 uVista; // x0, s0, 1/width, 1/height in metres
uniform sampler2D tSnow;
uniform sampler2D tRock;
varying vec3 vWp;

vec3 unpackN(vec4 t) {
  vec2 p = t.xy * 2.0 - 1.0;
  return vec3(p.x, sqrt(max(1.0 - dot(p, p), 0.02)), p.y);
}

/** Hairline fractures: the borders between random plates of ice. */
float fracture(vec2 p) {
  vec2 id = floor(p);
  float a = 9.0;
  float b = 9.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 c = id + vec2(i, j);
    float d = distance(p, c + hash32(c).xy);
    if (d < a) { b = a; a = d; } else b = min(b, d);
  }
  return smoothstep(0.035 + fwidth(p.x), 0.0, b - a);
}

/** Triplanar crag: slab normals, crevice occlusion and tilted strata, with no stretching at any slope. */
void crag(vec3 wp, vec3 n, float dist, out vec3 rn, out vec3 col, out float cav) {
  vec3 b = pow(abs(n), vec3(5.0));
  b /= b.x + b.y + b.z;
  vec3 acc = vec3(0.0);
  cav = 0.0;
  float tone = 0.0;
  float s1 = 1.0 / 7.0;
  float s2 = 1.0 / 46.0;
  float near = 1.0 - smoothstep(90.0, 420.0, dist);
  for (int i = 0; i < 3; i++) {
    float w = i == 0 ? b.x : i == 1 ? b.y : b.z;
    if (w < (uFull > 0.5 ? 0.03 : 0.16)) continue;
    vec2 p = i == 0 ? wp.zy : i == 1 ? wp.xz : wp.xy;
    vec4 big = texture(tRock, p * s2 + 0.31);
    vec4 huge = uFull > 0.5 || dist > 300.0 ? texture(tRock, p.yx * (s2 * 0.19) + 0.11) : vec4(0.5, 0.5, 0.6, 0.5);
    vec2 d = (big.xy - 0.5) * 1.5 + (huge.xy - 0.5) * 1.5;
    float cv = big.z * 0.6 + huge.z * 0.4;
    if (near > 0.01) {
      vec4 fine = texture(tRock, p * s1);
      d += (fine.xy - 0.5) * 1.5 * near;
      cv = mix(cv, cv * 0.55 + fine.z * 0.45, near);
    }
    acc += w * (i == 0 ? vec3(0.0, d.y, d.x) : i == 1 ? vec3(d.x, 0.0, d.y) : vec3(d.x, d.y, 0.0));
    cav += w * cv;
    tone += w * big.w;
  }
  rn = normalize(n + acc * 1.0);
  // Bedding planes dip across the face; darker and rustier layers alternate.
  float bed = wp.y + wp.x * 0.22 - wp.z * 0.09 + (tone - 0.5) * 26.0;
  float strata = 0.5 + 0.5 * sin(bed * 0.52 + sin(bed * 0.19) * 2.0);
  col = mix(vec3(0.052, 0.063, 0.086), vec3(0.118, 0.122, 0.134), strata * 0.7);
  col = mix(col, vec3(0.128, 0.098, 0.084), smoothstep(0.56, 0.82, tone) * 0.5);
  col *= 0.5 + 0.85 * cav;
}

void main() {
  vec3 wp = vWp;
  vec2 xs = vec2(wp.x, -wp.z);
  vec3 toCam = uCam - wp;
  float dist = length(toCam);
  vec3 v = toCam / dist;
  float foot = max(length(dFdx(xs)), length(dFdy(xs)));
  float rise = fwidth(wp.y);
  vec4 A = texture(tVistaA, (xs - uVista.xy) * uVista.zw);
  vec4 B = vec4(0.0);
#ifndef FAR
  float inside = insideGrid(xs);
  if (inside > 0.0) {
    vec2 uv = gridUv(xs);
    A = mix(A, texture(tNearA, uv), inside);
    B = texture(tNearB, uv) * inside;
  }
#endif
  vec3 n = unpackN(A);
  float moon = smoothstep(0.02, 0.98, A.z);
  float ao = A.w;
  vec4 nz = texture(tNoise, xs / 61.0);
  vec4 nw = texture(tNoise, xs / 417.0 + 0.37);

  // Rock breaks through where snow cannot hold: steep faces, rib crests, wind-scoured noses.
  float steep = 1.0 - n.y;
#ifdef FAR
  float rock = smoothstep(0.17, 0.33, steep + (nw.g - 0.5) * 0.20 + (nz.r - 0.5) * 0.18);
  rock *= smoothstep(-0.2, 0.25, texture(tNoise, vec2(xs.x / 330.0, xs.y / 1500.0)).g - 0.12 + steep);
#else
  float rock = smoothstep(0.235, 0.365, steep + (nw.g - 0.5) * 0.13 + (nz.r - 0.5) * 0.17);
  rock *= 1.0 - smoothstep(0.5, 0.0, abs(B.a)) * B.a;
#endif
  vec3 up = n;
  float ridge = smoothstep(560.0, 860.0, wp.y);
  // Wind ice breaks up at its edges instead of ending in a painted line.
  float icy = 0.0;
  float crack = 0.0;
  if (B.r > 0.02) {
    vec4 ne = texture(tNoise, xs / 9.0);
    vec2 wi = vec2(xs.x * 0.86 + xs.y * 0.5, xs.y * 0.86 - xs.x * 0.5);
    float drift = texture(tNoise, wi * vec2(0.028, 0.14)).r - 0.5;
    icy = smoothstep(0.42, 0.88, B.r + (nz.r - 0.5) * 0.7 + drift * 1.3 + (ne.a - 0.5) * 0.25) * 0.88;
    if (icy > 0.05 && dist < 90.0) crack = fracture(xs * 0.42 + (ne.rg - 0.5) * 0.9) * icy * (1.0 - smoothstep(18.0, 90.0, dist)) * smoothstep(0.35, 0.6, ne.b);
    icy *= 1.0 - 0.45 * smoothstep(0.45, 0.75, texture(tNoise, xs * vec2(0.21, 0.06)).r);
  }
  float nearFade = 1.0 - smoothstep(60.0, 260.0, dist);

  // Three snow scales: wind-carved sastrugi, powder ripple and grain.
  vec3 sn = n;
  float sparkle = 0.0;
#ifndef FAR
  if (rock < 0.99) {
    vec2 wx = vec2(xs.x * 0.86 + xs.y * 0.5, xs.y * 0.86 - xs.x * 0.5);
    vec4 sa = texture(tSnow, wx * vec2(0.055, 0.045));
    vec4 sb = texture(tSnow, wx.yx * 0.31 + 0.2);
    vec2 d = (sa.xy - 0.5) * mix(0.34, 0.72, ridge) + (sa.zw - 0.5) * 0.30;
    // Wind-packed swells give even flat ground a moonlit side, and long drifts with a sharp lip comb across it.
    // Both step back on steeper faces, which the moon already models.
    float level = smoothstep(0.80, 0.95, n.y);
    d += (texture(tSnow, wx * 0.0125 + 0.61).zw - 0.5) * mix(0.34, 1.10, level);
    vec4 dr = texture(tSnow, wx * vec2(0.0165, 0.021) + 0.23);
    d += (dr.xy - 0.5) * mix(0.16, 0.76, level) * (1.0 - 0.6 * ridge);
    d += (sb.zw - 0.5) * 0.26 * nearFade + (sb.xy - 0.5) * 0.22 * ridge * nearFade;
    if (dist < 26.0 && uFull > 0.5) {
      vec4 sc = texture(tSnow, wx * 2.7);
      d += (sc.zw - 0.5) * 0.26 * (1.0 - smoothstep(6.0, 26.0, dist));
    }
    d *= 1.0 - icy * 0.80;
    sn = normalize(n + vec3(d.x, 0.0, -d.y) * (1.0 - 0.5 * smoothstep(300.0, 1500.0, dist)));
    if (dist < 150.0) sparkle = glints(wp, sn, v, dist) * (1.0 - icy);
  }
#else
  vec2 fd = (texture(tRock, xs / 900.0).xy - 0.5) * 0.7 + (texture(tRock, xs.yx / 310.0).xy - 0.5) * 0.45;
  sn = normalize(n + vec3(fd.x, 0.0, -fd.y));
#endif

  float obj = 1.0 - B.g;
  float shade = moon;
#ifndef FAR
  if (dot(n, uMoon) > -0.3 && moon > 0.01) shade = min(moon, castShadow(wp, n, obj));
#endif

  float crest = clamp((nz.r - 0.5) * 0.5, -0.12, 0.12);
  vec3 col = shadeSnow(sn, v, wp, shade, clamp(ao + crest * 0.35, 0.05, 1.0), icy, B.a * B.a, dist, sparkle);

  col += (ambient(n) * 0.9 + uMoonCol * shade * 0.35) * crack * 0.5;

  if (rock > 0.004) {
    vec3 rn; vec3 rc; float cav;
    crag(wp, n, dist, rn, rc, cav);
    // Snow keeps to ledges and fills the cracks.
    float ledge = smoothstep(0.56, 0.74, rn.y + (nz.r - 0.5) * 0.42 + (nw.r - 0.5) * 0.30);
    float mask = rock * (1.0 - ledge * 0.92);
#ifdef FAR
    rc *= 1.35;
    mask *= 0.9;
#endif
    vec3 r = shadeMatte(rc, rn, v, shade, ao * (0.35 + 0.65 * cav), 0.08, 26.0, 0.10 + 0.25 * nz.a);
    r += rc * vec3(0.03, 0.05, 0.10) * (1.0 - ao);
    vec3 packed = col * (0.6 + 0.4 * cav);
    if (uFull > 0.5) packed = shadeSnow(normalize(mix(sn, rn, 0.45)), v, wp, shade, ao * (0.5 + 0.5 * cav), 0.0, 0.0, dist, sparkle * 0.4);
    col = mix(col, mix(packed, r, clamp(mask / max(rock, 0.01), 0.0, 1.0)), smoothstep(0.0, 0.55, rock));
  }

#ifdef FAR
  // Birch and pine along the far shore, stippled into the snow.
  float wood = (1.0 - smoothstep(60.0, 330.0, wp.y + (nw.r - 0.5) * 260.0)) * smoothstep(0.42, 0.6, nz.a * 0.6 + nz.b * 0.4 + 0.10);
  col = mix(col, vec3(0.010, 0.018, 0.026) + ambient(n) * 0.045, wood * 0.72);
#else
  float warm = B.b * B.b;
  col += WARM * warm * 0.85 * (0.55 + 0.45 * sn.y) * (1.0 + sparkle);
  col += headlamp(wp, sn) * vec3(0.86, 0.92, 1.0) * (1.0 - 0.75 * rock) * (1.0 + sparkle * 3.0);
  // Tide line: snow gives way to wet dark stone, then glazed ice.
  if (wp.y < 1.7 + rise) {
    float w = smoothstep(1.35 + rise, 0.35 - rise, wp.y + (nz.r - 0.5) * 1.5 + (nz.b - 0.5) * 0.7);
    // Stones melt into an even wet sheen before they get smaller than a pixel, so the band never glitters into dashes.
    float stones = 1.0 - smoothstep(0.02, 0.20, foot);
    vec4 rk = texture(tRock, xs * 0.30);
    vec3 pebble = normalize(n + vec3(rk.x - 0.5, 0.0, rk.y - 0.5) * 0.62 * stones);
    vec3 wet = shadeMatte(vec3(0.028, 0.036, 0.048) * (0.6 + mix(0.55, rk.z, stones)), pebble, v, shade, ao, 0.0, mix(10.0, 18.0, stones), 0.22);
    wet += skyBase(reflect(-v, normalize(mix(vec3(0.0, 1.0, 0.0), pebble, 0.35)))) * 0.20 * smoothstep(0.7, 0.1, wp.y);
    wet += WARM * warm * 0.22;
    // Shore ice bridges the last hand's breadth of beach into the slush on the water, so no ruled line parts the two.
    float glaze = smoothstep(0.55, 0.0, wp.y + (nz.g - 0.5) * 0.5) * (0.42 + 0.22 * smoothstep(0.35, 0.65, texture(tNoise, xs * vec2(0.085, 0.12)).b));
    col = mix(mix(col, wet, w), col * 0.66, glaze * w);
  }
#endif
  gl_FragColor = vec4(applyFog(col, wp), 1.0);
}
`;

/** Clipmap vertices read the same height array the physics rides. */
const VERT = /* glsl */ `
uniform highp sampler2D tNearH;
uniform highp sampler2D tVistaH;
uniform vec4 uVistaV; // x0, s0, 1/cell, size
uniform vec3 uRing;   // origin x, origin s, spacing
varying vec3 vWp;

float nearRaw(ivec2 p) { return texelFetch(tNearH, clamp(p, ivec2(0), ivec2(512, 2816)), 0).r; }
vec4 cubic(float t) {
  float t2 = t * t;
  float t3 = t2 * t;
  return 0.5 * vec4(-t3 + 2.0 * t2 - t, 3.0 * t3 - 5.0 * t2 + 2.0, -3.0 * t3 + 4.0 * t2 + t, t3 - t2);
}
float nearH(vec2 g) {
  ivec2 i = ivec2(floor(g));
  vec2 f = g - vec2(i);
  if (f.x + f.y == 0.0) return nearRaw(i);
  vec4 wx = cubic(f.x);
  vec4 wy = cubic(f.y);
  float h = 0.0;
  for (int k = 0; k < 4; k++) {
    ivec2 p = i + ivec2(-1, k - 1);
    h += wy[k] * dot(wx, vec4(nearRaw(p), nearRaw(p + ivec2(1, 0)), nearRaw(p + ivec2(2, 0)), nearRaw(p + ivec2(3, 0))));
  }
  return h;
}
float vistaH(vec2 xs) {
  vec2 g = clamp((xs - uVistaV.xy) * uVistaV.z, vec2(0.0), vec2(uVistaV.w - 1.001));
  ivec2 i = ivec2(floor(g));
  vec2 f = g - vec2(i);
  float a = texelFetch(tVistaH, i, 0).r;
  float b = texelFetch(tVistaH, i + ivec2(1, 0), 0).r;
  float c = texelFetch(tVistaH, i + ivec2(0, 1), 0).r;
  float d = texelFetch(tVistaH, i + ivec2(1, 1), 0).r;
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float height(vec2 xs) {
  vec2 e = min(xs - vec2(-256.0, -32.0), vec2(256.0, 2784.0) - xs);
  float w = clamp(min(e.x, e.y) / 11.0, 0.0, 1.0);
  float h = 0.0;
  if (w > 0.0) h = nearH(xs + vec2(256.0, 32.0)) * w;
  if (w < 1.0) h += vistaH(xs) * (1.0 - w);
  // The bed drops away below the tide so it never fights the water for depth. The slope is unbroken at the
  // waterline itself, and coarse rings keep the plain slope: a kink there turns the shore into a sawtooth.
  return h < 0.0 ? h * (1.0 + 6.0 * smoothstep(0.0, 1.6, -h) * (1.0 - smoothstep(1.5, 5.0, uRing.z))) : h;
}
void main() {
  vec2 g = position.xy;
  float d = uRing.z;
  vec2 xs = uRing.xy + g * d;
  float h = height(xs);
  // Blend to the coarser ring near the rim: no cracks and no popping.
  vec2 rim = abs(g - ${N / 2}.0) / ${N / 2}.0;
  float m = smoothstep(0.80, 0.97, max(rim.x, rim.y));
  if (m > 0.0) {
    vec2 odd = mod(g, 2.0);
    if (odd.x + odd.y > 0.0) {
      vec2 o = vec2(odd.x, -odd.y) * d;
      if (odd.x * odd.y < 0.5) o = odd * d;
      h = mix(h, 0.5 * (height(xs - o) + height(xs + o)), m);
    }
  }
  vWp = vec3(xs.x, h, -xs.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(vWp, 1.0);
}
`;

const FAR_VERT = /* glsl */ `
varying vec3 vWp;
void main() {
  vWp = position;
  gl_Position = projectionMatrix * viewMatrix * vec4(vWp, 1.0);
}
`;

interface Patch { mesh: Mesh; level: number; quad: number }

/** GPU clipmap: eight nested rings from 0.5 m to 64 m spacing, split in quadrants for culling. */
export class Terrain {
  readonly group = new Group();
  readonly material: ShaderMaterial;
  private readonly patches: Patch[] = [];
  private readonly rings: Vector3[] = [];
  private readonly own: Uniforms;
  private readonly holes = new Map<string, BufferGeometry[]>();
  private readonly position: BufferAttribute;
  private readonly frustum = new Frustum();
  private readonly sphere = new Sphere();
  private readonly d: Disposer;

  constructor(globals: Uniforms, detail: { snow: Texture; rock: Texture }, d: Disposer) {
    this.d = d;
    this.own = {
      tNearH: { value: null }, tVistaH: { value: null }, tVistaA: { value: null }, uVista: { value: new Vector4() }, uVistaV: { value: new Vector4() },
      tSnow: { value: detail.snow }, tRock: { value: detail.rock }, uRing: { value: new Vector3() },
    };
    this.material = d.add(worldMaterial(globals, this.own, { vertexShader: VERT, fragmentShader: FRAG }));
    const p = new Float32Array((N + 1) * (N + 1) * 3);
    for (let j = 0, k = 0; j <= N; j++) for (let i = 0; i <= N; i++, k += 3) p.set([i, j, 0], k);
    this.position = new BufferAttribute(p, 3);
    const full = this.geometries(NaN, NaN);
    for (let l = 0; l < LEVELS; l++) {
      this.rings.push(new Vector3(NaN, NaN, 0.5 * (1 << l)));
      for (let q = 0; q < 4; q++) {
        const mesh = new Mesh(full[q], this.material);
        mesh.frustumCulled = false;
        mesh.matrixAutoUpdate = false;
        if (l >= 5) mesh.layers.enable(MIRROR_LAYER);
        mesh.renderOrder = 2 + l * 0.01;
        const ring = this.rings[l];
        mesh.onBeforeRender = () => {
          (this.own.uRing.value as Vector3).copy(ring);
          this.material.uniformsNeedUpdate = true;
        };
        this.group.add(mesh);
        this.patches.push({ mesh, level: l, quad: q });
      }
    }
  }

  /** Four quadrant index sets for a ring whose finer neighbour starts at (hx, hs). Cached by offset. */
  private geometries(hx: number, hs: number): BufferGeometry[] {
    const key = `${hx},${hs}`;
    const hit = this.holes.get(key);
    if (hit) return hit;
    const H = N / 2;
    const V = N + 1;
    const out: BufferGeometry[] = [];
    for (let q = 0; q < 4; q++) {
      const idx: number[] = [];
      const i0 = q & 1 ? H : 0;
      const j0 = q & 2 ? H : 0;
      for (let j = j0; j < j0 + H; j++) {
        for (let i = i0; i < i0 + H; i++) {
          if (i >= hx && i < hx + H && j >= hs && j < hs + H) continue;
          const v = j * V + i;
          // The diagonal runs along even cells of the coarser ring, matching the morph.
          idx.push(v, v + 1, v + V, v + 1, v + V + 1, v + V);
        }
      }
      const g = this.d.add(new BufferGeometry());
      g.setAttribute('position', this.position);
      g.setIndex(new BufferAttribute(new Uint16Array(idx), 1));
      out.push(g);
    }
    this.holes.set(key, out);
    return out;
  }

  setWorld(maps: { nearH: Texture; vistaH: Texture; vistaA: Texture }, vista: HeightGrid): void {
    this.own.tNearH.value = maps.nearH;
    this.own.tVistaH.value = maps.vistaH;
    this.own.tVistaA.value = maps.vistaA;
    (this.own.uVista.value as Vector4).copy(gridUv(vista));
    (this.own.uVistaV.value as Vector4).set(vista.x0, vista.s0, 1 / vista.dx, vista.w);
  }

  update(eye: Vector3, dir: Vector3, viewProjection: import('three').Matrix4): void {
    this.frustum.setFromProjectionMatrix(viewProjection);
    let px = NaN;
    let ps = NaN;
    const cx = eye.x + dir.x * 9;
    const cs = -(eye.z + dir.z * 9);
    for (let l = 0; l < LEVELS; l++) {
      const r = this.rings[l];
      const step = r.z * 2;
      const ox = Math.round((cx - (N / 2) * r.z) / step) * step;
      const os = Math.round((cs - (N / 2) * r.z) / step) * step;
      const geo = this.geometries(l === 0 ? NaN : (px - ox) / r.z, l === 0 ? NaN : (ps - os) / r.z);
      r.x = ox;
      r.y = os;
      px = ox;
      ps = os;
      const half = (N / 2) * r.z;
      for (let q = 0; q < 4; q++) {
        const p = this.patches[l * 4 + q];
        p.mesh.geometry = geo[q];
        // Terrain spans a tall slab, so test a generous sphere round each quadrant.
        this.sphere.center.set(ox + half * ((q & 1) + 0.5), eye.y - (os + half * ((q >> 1) + 0.5) - cs) * 0.36, -(os + half * ((q >> 1) + 0.5)));
        this.sphere.radius = half * 0.86 + 60 + Math.min(500, half * 0.35);
        p.mesh.visible = this.frustum.intersectsSphere(this.sphere);
      }
    }
  }
}

const gridUv = (g: HeightGrid): Vector4 => new Vector4(g.x0 - g.dx / 2, g.s0 - g.ds / 2, 1 / (g.dx * g.w), 1 / (g.ds * g.h));

export function gridTextures(g: HeightGrid, map: Uint8Array): { h: DataTexture; a: DataTexture } {
  return { h: heightTexture(g.H, g.w, g.h), a: dataTexture(map, g.w, g.h, false, 8) };
}

export function nearTextures(H: Float32Array, a: Uint8Array, b: Uint8Array): { h: DataTexture; a: DataTexture; b: DataTexture } {
  return { h: heightTexture(H, GRID_X, GRID_S), a: dataTexture(a, GRID_X, GRID_S, false, 8), b: dataTexture(b, GRID_X, GRID_S, false, 4) };
}

/** The far shore as six culled strips. Never changes, so it is built once per session. */
export function buildFarMeshes(g: HeightGrid, map: Uint8Array, globals: Uniforms, detail: { snow: Texture; rock: Texture }, d: Disposer): Group {
  const group = new Group();
  const tex = d.add(dataTexture(map, g.w, g.h, false, 8));
  const mat = d.add(worldMaterial(globals, {
    tVistaA: { value: tex }, uVista: { value: gridUv(g) }, tSnow: { value: detail.snow }, tRock: { value: detail.rock },
  }, { vertexShader: FAR_VERT, fragmentShader: FRAG, defines: { FAR: 1 } }));
  const strips = 6;
  const cols = 80;
  const rows = 62;
  for (let k = 0; k < strips; k++) {
    const pos = new Float32Array((cols + 1) * (rows + 1) * 3);
    const idx: number[] = [];
    const half: number[] = [];
    for (let j = 0, o = 0; j <= rows; j++) {
      // Rows crowd toward the near shore, where the eye resolves more.
      const t = Math.pow(j / rows, 1.35);
      const r = t * (g.h - 1);
      for (let i = 0; i <= cols; i++, o += 3) {
        const c = ((k + i / cols) / strips) * (g.w - 1);
        const c0 = Math.min(g.w - 2, Math.floor(c));
        const r0 = Math.min(g.h - 2, Math.floor(r));
        const fx = c - c0;
        const fy = r - r0;
        const a = g.H[r0 * g.w + c0] * (1 - fx) + g.H[r0 * g.w + c0 + 1] * fx;
        const b = g.H[(r0 + 1) * g.w + c0] * (1 - fx) + g.H[(r0 + 1) * g.w + c0 + 1] * fx;
        const h = a + (b - a) * fy;
        pos[o] = g.x0 + c * g.dx;
        pos[o + 1] = h < 0 ? h * 4 : h;
        pos[o + 2] = -(g.s0 + r * g.ds);
        if (i < cols && j < rows) {
          const v = j * (cols + 1) + i;
          idx.push(v, v + 1, v + cols + 1, v + 1, v + cols + 2, v + cols + 1);
          if (i % 2 === 0 && j % 2 === 0) {
            const w = v + 2 * (cols + 1);
            half.push(v, v + 2, w, v + 2, w + 2, w);
          }
        }
      }
    }
    const position = new BufferAttribute(pos, 3);
    // Rippled water never shows the full silhouette, so the reflection gets every second vertex.
    for (const [index, layer] of [[idx, 0], [half, MIRROR_LAYER]] as const) {
      const geo = d.add(new BufferGeometry());
      geo.setAttribute('position', position);
      geo.setIndex(index);
      geo.computeBoundingSphere();
      const mesh = new Mesh(geo, mat);
      mesh.layers.set(layer);
      mesh.renderOrder = 3;
      group.add(mesh);
    }
  }
  return group;
}

