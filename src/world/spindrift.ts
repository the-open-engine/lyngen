import { DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, PlaneGeometry, type Vector3 } from 'three';
import { smooth } from '../core/math';
import { rngFor } from '../core/rng';
import type { ResourceScope } from '../core/scope';
import type { Materials } from '../shaders/materials';
import type { Heightfield } from '../terrain/heightfield';

const COUNT = 260, BOX = 90;

/** Streaks of blowing snow in a box that wraps around the camera. */
export class Spindrift {
  readonly mesh: Mesh;
  private inst = new InstancedBufferAttribute(new Float32Array(COUNT * 4), 4);
  private seeds: Float32Array;

  constructor(mat: Materials, scope: ResourceScope) {
    const quad = new PlaneGeometry(1, 1), g = scope.add(new InstancedBufferGeometry()), r = rngFor('lyngen', 'spindrift'), len = new Float32Array(COUNT);
    this.seeds = new Float32Array(COUNT * 4).map(() => r());
    for (let i = 0; i < COUNT; i++) len[i] = 3 + 4 * r();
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
    const a = this.inst.array as Float32Array, s = this.seeds, wrap = (v: number, c: number) => c + ((((v - c) / BOX + 0.5) % 1) + 1) % 1 * BOX - BOX / 2;
    for (let i = 0; i < COUNT; i++) {
      const k = i * 4, speed = 9 + 5 * s[k + 3];
      const x = wrap(s[k] * BOX + 0.83 * speed * t, cam.x), z = wrap(s[k + 1] * BOX - 0.56 * speed * t, cam.z - 25), gust = 0.5 + 0.5 * Math.sin(t * 0.7 + s[k] * 5 + x * 0.05);
      const lift = 0.2 + 1.3 * s[k + 2] * s[k + 2], edge = 1 - smooth(0.7, 1, Math.max(Math.abs(x - cam.x), Math.abs(z - cam.z + 25)) / (BOX / 2));
      a[k] = x; a[k + 1] = hf.height(x, z) + lift; a[k + 2] = z; a[k + 3] = 0.16 * strength * gust * edge * (1 - lift * 0.35);
    }
    this.inst.needsUpdate = true;
  }
}
