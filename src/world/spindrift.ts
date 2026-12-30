import { DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, PlaneGeometry, type Vector3 } from 'three';
import { smooth } from '../core/math';
import { rngFor } from '../core/rng';
import type { ResourceScope } from '../core/scope';
import type { Materials } from '../shaders/materials';
import type { Heightfield } from '../terrain/heightfield';

const STREAKS = 240, VEILS = 44, COUNT = STREAKS + VEILS, BOX = 90, WIDE = 190;

/** Blowing snow in boxes that wrap around the camera: thin streaks close by, torn veils peeling off the crests further out. */
export class Spindrift {
  readonly mesh: Mesh;
  private inst = new InstancedBufferAttribute(new Float32Array(COUNT * 4), 4);
  private seeds: Float32Array;

  constructor(mat: Materials, scope: ResourceScope) {
    const quad = new PlaneGeometry(1, 1), g = scope.add(new InstancedBufferGeometry()), r = rngFor('lyngen', 'spindrift'), len = new Float32Array(COUNT);
    this.seeds = new Float32Array(COUNT * 4).map(() => r());
    for (let i = 0; i < COUNT; i++) len[i] = i < STREAKS ? 3 + 4 * r() : 12 + 16 * r();
    g.setAttribute('position', quad.getAttribute('position')); g.setAttribute('uv', quad.getAttribute('uv')); g.setIndex(quad.getIndex());
    g.setAttribute('aInst', this.inst.setUsage(DynamicDrawUsage)); g.setAttribute('aLen', new InstancedBufferAttribute(len, 1));
    g.instanceCount = COUNT;
    this.mesh = new Mesh(g, mat.spindrift);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 6;
  }

  update(cam: Vector3, t: number, hf: Heightfield): void {
    const strength = smooth(450, 700, cam.y);
    this.mesh.visible = strength > 0.01;
    if (!this.mesh.visible) return;
    const a = this.inst.array as Float32Array, s = this.seeds, wrap = (v: number, c: number, b: number) => c + ((((v - c) / b + 0.5) % 1) + 1) % 1 * b - b / 2;
    for (let i = 0; i < COUNT; i++) {
      const k = i * 4, speed = 9 + 5 * s[k + 3], veil = i >= STREAKS, box = veil ? WIDE : BOX, cz = cam.z - (veil ? 70 : 25);
      const x = wrap(s[k] * box + 0.83 * speed * t, cam.x, box), z = wrap(s[k + 1] * box - 0.56 * speed * t, cz, box), gust = 0.5 + 0.5 * Math.sin(t * 0.7 + s[k] * 5 + x * 0.05);
      const lift = veil ? 0.5 + 1.6 * s[k + 2] : 0.2 + 1.3 * s[k + 2] * s[k + 2], edge = 1 - smooth(0.7, 1, Math.max(Math.abs(x - cam.x), Math.abs(z - cz)) / (box / 2));
      a[k] = x; a[k + 1] = hf.height(x, z) + lift; a[k + 2] = z;
      a[k + 3] = (veil ? 0.30 * smooth(9, 26, Math.hypot(x - cam.x, z - cam.z)) : 0.16 * (1 - lift * 0.35)) * strength * gust * edge;
    }
    this.inst.needsUpdate = true;
  }
}
