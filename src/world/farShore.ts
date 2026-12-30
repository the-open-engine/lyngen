import { DataTexture, DataUtils, HalfFloatType, InstancedBufferAttribute, InstancedBufferGeometry, LinearFilter, Mesh, PlaneGeometry, RepeatWrapping, RGBAFormat } from 'three';
import { rngFor } from '../core/rng';
import type { ResourceScope } from '../core/scope';
import type { Materials } from '../shaders/materials';
import type { FarRange } from '../terrain/farRange';
import type { VillageLayout } from './villageLayout';

const W = 8192;

/** Hamlets strung along the far shoreline: points of light, their glow on the snow and their columns on the water. */
export function buildFarShore(seed: string, far: FarRange, layout: VillageLayout, mat: Materials, scope: ResourceScope): { texture: DataTexture; mesh: Mesh } {
  const r = rngFor(seed, 'farlamps'), lamps: { az: number; p: number; x: number; y: number; z: number }[] = [];
  const add = (az: number, p: number) => {
    const D = far.shoreline(az);
    if (D > 3290) return;                                                                      // bays stay dark
    const R = D + 6 + r() * r() * 90, x = Math.sin(az) * R, z = -800 - Math.cos(az) * R;
    lamps.push({ az: Math.atan2(x, -(z + 800)), p, x, y: Math.max(2, far.height(x, z)) + 5, z });
  };
  let az = -1.25 + r() * 0.2;
  while (az < 1.3) {
    const n = 7 + ((r() * r() * 20) | 0), wide = 0.025 + n * 0.0050;
    for (let i = 0; i < n; i++) add(az + (r() + r() - 1) * wide, 0.14 + 1.05 * Math.pow(r(), 3.2));
    const next = az + 0.26 + r() * 0.36;
    for (let q = az + wide + 0.02; q < next - 0.05; q += 0.03 + r() * 0.09) add(q, 0.10 + 0.16 * r());   // the road between
    az = next;
  }
  const narrow = new Float32Array(W), broad = new Float32Array(W);
  const splat = (to: Float32Array, a: number, sigma: number, k: number) => {
    const c = (a / 6.28318 + 0.5) * W, s = (sigma / 6.28318) * W, q = Math.ceil(s * 3);
    for (let i = Math.floor(c) - q; i <= c + q; i++) to[(i + W) % W] += k * Math.exp(-((i - c) ** 2) / (2 * s * s));
  };
  for (const l of lamps) { splat(narrow, l.az, 0.0011 + 0.0007 * l.p, l.p); splat(broad, l.az, 0.011, l.p * 0.5); }
  const data = new Uint16Array(W * 4), half = DataUtils.toHalfFloat;
  for (let i = 0; i < W; i++) { data[i * 4] = half(broad[i]); data[i * 4 + 1] = half(narrow[i]); data[i * 4 + 2] = half(Math.min(1, broad[i])); data[i * 4 + 3] = half(1); }
  const texture = scope.add(new DataTexture(data, W, 1, RGBAFormat, HalfFloatType));
  texture.minFilter = texture.magFilter = LinearFilter; texture.wrapS = RepeatWrapping; texture.needsUpdate = true;

  // Village lamps join the same draw so they stay visible from the summit.
  const near = layout.lamps, quad = new PlaneGeometry(2, 2), g = scope.add(new InstancedBufferGeometry()), inst = new Float32Array((lamps.length + near.length) * 4);
  lamps.forEach((l, i) => inst.set([l.x, l.y, l.z, l.p], i * 4));
  near.forEach((l, i) => inst.set([l[0], l[1], l[2], -l[3]], (lamps.length + i) * 4));
  g.setAttribute('position', quad.getAttribute('position')); g.setIndex(quad.getIndex());
  g.setAttribute('aInst', new InstancedBufferAttribute(inst, 4)); g.instanceCount = lamps.length + near.length;
  const mesh = new Mesh(g, mat.lamp);
  mesh.frustumCulled = false; mesh.renderOrder = 3; mesh.matrixAutoUpdate = false;
  return { texture, mesh };
}
