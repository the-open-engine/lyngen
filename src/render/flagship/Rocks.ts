import { BufferAttribute, IcosahedronGeometry, Vector3, type BufferGeometry, type Frustum, type Object3D, type Scene, type ShaderMaterial, type Texture } from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Disposer } from '../../core/Disposer.ts';
import { makeNoise, stream } from '../../core/Rng.ts';
import { WORLD } from '../../shaders/common.ts';
import { shingle } from '../../world/Harbour.ts';
import type { WorldData } from '../../world/World.ts';
import { FADE_FRAG, INSTANCE_VERT, PropField, type Prop } from './Instances.ts';
import { worldMaterial, type Uniforms } from './Lighting.ts';

const VERT = /* glsl */ `
${INSTANCE_VERT}
varying vec3 vWp;
varying vec3 vN;
varying vec3 vInst;
void main() {
  vWp = place(position);
  vN = turn(normal);
  vInst = vec3(iMisc.yz, vWp.y - iPos.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(vWp, 1.0);
}
`;

const FRAG = /* glsl */ `
${WORLD}
${FADE_FRAG}
uniform sampler2D tRock;
uniform sampler2D tSnow;
varying vec3 vWp;
varying vec3 vN;
varying vec3 vInst;
void main() {
  vec3 toCam = uCam - vWp;
  float dist = length(toCam);
  vec3 v = toCam / dist;
  vec3 g = normalize(cross(dFdx(vWp), dFdy(vWp)));
  // Fractured planes with worn edges.
  vec3 n0 = normalize(mix(normalize(vN), g, 0.45));
  vec3 b = pow(abs(n0), vec3(4.0));
  b /= b.x + b.y + b.z;
  vec3 q = vWp + vInst.x * 31.0;
  vec4 tx = texture(tRock, q.zy * 0.34) * b.x + texture(tRock, q.xz * 0.34) * b.y + texture(tRock, q.xy * 0.34) * b.z;
  vec4 fx = texture(tRock, q.zy * 1.45) * b.x + texture(tRock, q.xz * 1.45) * b.y + texture(tRock, q.xy * 1.45) * b.z;
  float near = 1.0 - smoothstep(12.0, 60.0, dist);
  vec2 d = (tx.xy - 0.5) * 1.35 + (fx.xy - 0.5) * 0.9 * near;
  vec3 t1 = normalize(cross(n0, vec3(0.31, 0.9, 0.29)));
  vec3 n = normalize(n0 + t1 * d.x + cross(n0, t1) * d.y);
  float cav = mix(tx.z, tx.z * 0.5 + fx.z * 0.5, near);

  vec2 xs = vec2(vWp.x, -vWp.z);
  vec4 A = texture(tNearA, gridUv(xs));
  float moon = min(smoothstep(0.02, 0.98, A.z), castShadow(vWp, n0, 1.0));
  // Heavy at the base: occlusion climbs a little way up the stone.
  float h = vInst.z;
  float base = smoothstep(-0.15, 1.15, h);
  float ao = (0.35 + 0.65 * base) * (0.35 + 0.65 * cav) * (0.55 + 0.45 * n0.y + 0.0) ;
  ao = clamp(ao + 0.12, 0.05, 1.0);

  float strata = 0.5 + 0.5 * sin((vWp.y + vWp.x * 0.22 - vWp.z * 0.09) * 4.2 + tx.w * 7.0);
  vec3 alb = mix(vec3(0.050, 0.060, 0.080), vec3(0.122, 0.126, 0.138), strata * 0.55 + tx.w * 0.4);
  alb = mix(alb, vec3(0.150, 0.110, 0.088), smoothstep(0.62, 0.9, fx.w) * 0.45);
  // Pale lichen on faces that see the sky.
  alb = mix(alb, vec3(0.19, 0.21, 0.17), smoothstep(0.62, 0.78, fx.w * 0.5 + tx.w * 0.5) * smoothstep(0.0, 0.5, n0.y) * 0.4);
  alb *= 0.45 + 0.9 * cav;
  vec3 col = shadeMatte(alb, n, v, moon, ao, 0.05, 30.0, 0.22 + 0.5 * smoothstep(0.55, 0.8, tx.w));
  col += alb * headlamp(vWp, n);

  // Wind-packed cap on top, drifted skirt where it meets the ground.
  float nz = texture(tNoise, vWp.xz * 0.21 + vInst.x).r;
  // The worn shape decides where snow lies; following each fracture would print triangles.
  float cap = smoothstep(0.55, 0.78, mix(normalize(vN).y, n0.y, 0.2) + (nz - 0.5) * 0.55 + (cav - 0.5) * 0.18 + 0.06 * n.y);
  float skirt = smoothstep(0.34, 0.04, h + (nz - 0.5) * 0.7 - max(dot(n0, normalize(vec3(0.6, 0.1, 0.75))), 0.0) * 0.34);
  float snow = max(cap, skirt);
  if (snow > 0.01) {
    vec3 sn = normalize(mix(normalize(vN), vec3(0.0, 1.0, 0.0), 0.35) + vec3(texture(tSnow, vWp.xz * 0.5).zw - 0.5, 0.0).xzy * 0.35);
    vec3 s = shadeSnow(sn, v, vWp, moon, clamp(0.45 + 0.55 * base + cap * 0.3, 0.0, 1.0), 0.0, 0.0, dist, glints(vWp, sn, v, dist));
    s += headlamp(vWp, sn) * 0.9;
    col = mix(col, s, snow);
  }
  float warm = texture(tNearB, gridUv(xs)).b;
  col += (alb * 1.4 + snow * 0.5) * WARM * warm * warm;
  float a = resolveAlpha(cover(vInst.y));
  gl_FragColor = vec4(applyFog(col, vWp), a);
}
`;

const DEPTH_VERT = /* glsl */ `
${INSTANCE_VERT}
void main() { gl_Position = projectionMatrix * viewMatrix * vec4(place(position), 1.0); }
`;

/** A boulder hewn by planes, then weathered: unit radius, sunk below the snowline. */
function boulder(detail: number): BufferGeometry {
  const r = stream('lyngen-rocks', 'hewn');
  const n = makeNoise(stream('lyngen-rocks', 'worn'));
  const planes = Array.from({ length: 15 }, () => {
    const v = new Vector3(r() * 2 - 1, r() * 1.5 - 0.35, r() * 2 - 1).normalize();
    return { v, d: 0.70 + r() * 0.26 };
  });
  const src = new IcosahedronGeometry(1, detail);
  src.deleteAttribute('uv');
  src.deleteAttribute('normal');
  const g = mergeVertices(src, 1e-4);
  src.dispose();
  const p = g.attributes.position as BufferAttribute;
  const v = new Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    let k = 1.06;
    for (const c of planes) {
      const f = v.dot(c.v);
      if (f > 0.01) k = Math.min(k, c.d / f);
    }
    // A stepped ledge pattern plus surface wear.
    k += 0.045 * n(v.x * 3 + 9, v.z * 3 + v.y * 4) + 0.02 * n(v.x * 8, v.y * 8 + v.z * 7);
    v.multiplyScalar(k);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

export interface RockShared { geo: BufferGeometry[]; mat: ShaderMaterial; depth: ShaderMaterial }

export function rockShared(globals: Uniforms, detail: { snow: Texture; rock: Texture }, d: Disposer): RockShared {
  return {
    geo: [9, 4, 1].map(k => d.add(boulder(k))),
    mat: d.add(worldMaterial(globals, { tRock: { value: detail.rock }, tSnow: { value: detail.snow } }, { vertexShader: VERT, fragmentShader: FRAG, alphaToCoverage: true })),
    depth: d.add(worldMaterial(globals, {}, { vertexShader: DEPTH_VERT, fragmentShader: 'void main() { gl_FragColor = vec4(1.0); }' })),
  };
}

/** Hazard boulders, plus small half-buried stones that hug their feet and never reach past the collider. */
export class Rocks {
  private readonly field: PropField;

  constructor(w: WorldData, s: RockShared, scene: Object3D, casters: Scene, d: Disposer) {
    const r = stream(w.seed, 'rock-look');
    const props: Prop[] = [];
    for (const k of w.rocks) {
      props.push({ x: k.x, y: k.y + k.height * 0.14, z: k.z, sx: k.r * 1.1, sy: k.height * 0.9, yaw: k.yaw, seed: r(), kind: 0, hide: 0, far: 0 });
      const n = 2 + Math.floor(r() * 3);
      for (let i = 0; i < n; i++) {
        const a = r() * Math.PI * 2;
        const size = k.r * (0.2 + r() * 0.22);
        const x = k.x + Math.cos(a) * (k.r * 0.92);
        const z = k.z + Math.sin(a) * (k.r * 0.92);
        props.push({ x, y: w.hf.heightAt(x, z) + size * 0.12, z, sx: size, sy: size * (0.7 + r() * 0.6), yaw: r() * 6.28, seed: r(), kind: 0, hide: 0, far: 0 });
      }
    }
    for (const k of shingle(w)) props.push({ x: k.x, y: k.y, z: k.z, sx: k.size, sy: k.sy, yaw: k.yaw, seed: k.seed, kind: 0, hide: 0, far: 0 });
    this.field = new PropField(props, [
      { geometry: s.geo[0], until: 42, softUntil: 16 }, { geometry: s.geo[1], until: 130, softUntil: 70 }, { geometry: s.geo[2], until: 1e5, softUntil: 1e5 },
    ], s.mat, s.depth, [s.geo[1], s.geo[2]], scene, casters, d, 1);
  }

  update(eye: Vector3, frustum: Frustum, full: boolean): void {
    this.field.update(eye, frustum, full);
  }

  cast(center: Vector3, radius: number, level: number): void {
    this.field.cast(center, radius, level);
  }
}
