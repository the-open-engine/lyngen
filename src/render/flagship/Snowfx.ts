import { BufferAttribute, BufferGeometry, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, PlaneGeometry, Points, Vector3, type ShaderMaterial } from 'three';
import type { Disposer } from '../../core/Disposer.ts';
import { stream } from '../../core/Rng.ts';
import { WORLD } from '../../shaders/common.ts';
import type { WorldData } from '../../world/World.ts';
import { worldMaterial, type Uniforms } from './Lighting.ts';

const FALL_VERT = /* glsl */ `
uniform vec3 uCam;
uniform float uTime;
uniform float uPx;
uniform vec3 uWind;
attribute vec4 aSeed;
varying float vA;
varying float vZ;
void main() {
  const vec3 box = vec3(26.0, 15.0, 26.0);
  vec3 p = aSeed.xyz * box + uWind * uTime * (0.6 + 0.8 * aSeed.w);
  p += vec3(sin(uTime * 0.9 + aSeed.w * 60.0), 0.0, cos(uTime * 0.7 + aSeed.w * 40.0)) * 0.35;
  p = mod(p - uCam, box) - box * 0.5;
  vec4 mv = viewMatrix * vec4(uCam + p, 1.0);
  float d = -mv.z;
  vA = smoothstep(0.8, 2.6, d) * (1.0 - smoothstep(8.0, 13.0, length(p))) * (0.35 + 0.65 * fract(aSeed.w * 17.0));
  vZ = aSeed.w;
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp((0.010 + 0.018 * aSeed.w) * uPx / max(d, 0.4), 1.0, 13.0);
}
`;
const FALL_FRAG = /* glsl */ `
uniform vec3 uMoonCol;
uniform vec3 uAurora;
varying float vA;
varying float vZ;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = smoothstep(1.0, 0.2, d) * vA * 0.62;
  if (a < 0.01) discard;
  gl_FragColor = vec4(uMoonCol * (0.5 + 0.7 * vZ) + uAurora, a);
}
`;

/** Light snowfall in a wrapped box around the camera; motion is entirely on the GPU. */
export class Snowfall {
  readonly points: Points;
  readonly u: Uniforms;
  private readonly geometry: BufferGeometry;

  constructor(count: number, globals: Uniforms, d: Disposer) {
    const r = stream('lyngen-fx', 'flakes');
    const g = d.add(new BufferGeometry());
    g.setAttribute('position', new BufferAttribute(new Float32Array(count * 3), 3));
    g.setAttribute('aSeed', new BufferAttribute(Float32Array.from({ length: count * 4 }, () => r()), 4));
    this.u = { uPx: { value: 900 }, uWind: { value: new Vector3(1.5, -0.75, 0.7) } };
    this.geometry = g;
    this.points = new Points(g, d.add(worldMaterial(globals, this.u, { vertexShader: FALL_VERT, fragmentShader: FALL_FRAG, transparent: true, depthWrite: false })));
    this.points.frustumCulled = false;
    this.points.renderOrder = 36;
  }

  setDensity(n: number): void {
    this.geometry.setDrawRange(0, n);
  }
}

const DRIFT_VERT = /* glsl */ `
attribute vec4 iPos;
attribute vec4 iMisc;
uniform float uTime;
varying vec2 vUv;
varying vec3 vWp;
varying float vK;
void main() {
  float t = fract(uTime * iMisc.y + iMisc.x);
  vK = sin(t * 3.14159265);
  vUv = position.xy;
  vec2 dir = vec2(cos(iMisc.z), sin(iMisc.z));
  vec3 c = iPos.xyz + vec3(dir.x, 0.0, dir.y) * (t - 0.5) * iPos.w * 2.6;
  vec3 side = normalize(vec3(dir.x, 0.0, dir.y));
  vWp = c + side * position.x * iPos.w + vec3(0.0, 1.0, 0.0) * (position.y * 0.5 + 0.42) * iMisc.w * (0.6 + 0.6 * t);
  gl_Position = projectionMatrix * viewMatrix * vec4(vWp, 1.0);
}
`;
const DRIFT_FRAG = /* glsl */ `
${WORLD}
varying vec2 vUv;
varying vec3 vWp;
varying float vK;
void main() {
  vec2 e = 1.0 - vUv * vUv;
  float n = texture(tNoise, vWp.xz * vec2(0.045, 0.045) + vec2(-uTime * 0.085, vWp.y * 0.11)).r;
  float f = texture(tNoise, vWp.xz * 0.19 + vec2(-uTime * 0.21, vWp.y * 0.31)).g;
  float a = e.x * smoothstep(1.0, -0.9, vUv.y) * smoothstep(-1.0, -0.72, vUv.y) * smoothstep(0.34, 0.80, n * 0.72 + f * 0.36) * vK * 0.34;
  float dist = length(uCam - vWp);
  a *= smoothstep(1.5, 7.0, dist);
  if (a < 0.004) discard;
  vec3 v = (uCam - vWp) / dist;
  float back = pow(max(dot(-v, uMoon), 0.0), 4.0);
  float moon = texture(tNearA, gridUv(vec2(vWp.x, -vWp.z))).z;
  vec3 c = vec3(0.80, 0.88, 0.97) * (uMoonCol * moon * (0.34 + 1.5 * back) + ambient(vec3(0.0, 1.0, 0.0)) * 0.9);
  gl_FragColor = vec4(applyFog(c, vWp), a);
}
`;

/** Spindrift: sheets of blown snow that stream off lips, ridge crests and wall tops. */
export function buildSpindrift(w: WorldData, mat: ShaderMaterial, d: Disposer): Mesh {
  const r = stream(w.seed, 'spindrift');
  const items: number[][] = [];
  const add = (x: number, s: number, size: number, tall: number): void => {
    items.push([x, w.hf.heightAt(x, -s), -s, size, r(), 0.06 + r() * 0.07, 0.5 + (r() - 0.5) * 0.6, tall]);
  };
  for (const l of w.lips) {
    if (l.kind === 'barn' || l.s > 1400) continue;
    for (let i = 0; i < 7; i++) add(l.x + (r() - 0.5) * l.width * 1.2, l.s - r() * 5, 3.5 + r() * 4, 0.9 + r() * 1.1);
  }
  for (let i = 0; i < 90; i++) add((r() - 0.5) * 150, r() * 330, 4 + r() * 7, 0.5 + r() * 1.0);
  for (let i = 0; i < 70; i++) add((r() < 0.5 ? -1 : 1) * (188 + r() * 60), r() * 1500, 14 + r() * 20, 5 + r() * 9);
  const quad = new PlaneGeometry(2, 2);
  const g = d.add(new InstancedBufferGeometry());
  g.setAttribute('position', quad.attributes.position);
  g.setIndex(quad.index);
  g.setAttribute('iPos', new InstancedBufferAttribute(Float32Array.from(items.flatMap(i => i.slice(0, 4))), 4));
  g.setAttribute('iMisc', new InstancedBufferAttribute(Float32Array.from(items.flatMap(i => i.slice(4))), 4));
  g.instanceCount = items.length;
  const m = new Mesh(g, mat);
  m.frustumCulled = false;
  m.renderOrder = 33;
  return m;
}

export const spindriftMaterial = (globals: Uniforms, d: Disposer): ShaderMaterial =>
  d.add(worldMaterial(globals, {}, { vertexShader: DRIFT_VERT, fragmentShader: DRIFT_FRAG, transparent: true, depthWrite: false, side: 2 }));
