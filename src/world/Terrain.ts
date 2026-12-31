import * as THREE from 'three';
import type { Disposer } from '../core/Disposer.ts';
import { worldMaterial, type GlobalUniforms } from '../render/globals.ts';
import { SNOW_FRAG, SNOW_VERT } from '../shaders/snow.glsl.ts';
import { FIELD, type HeightField } from './heightfield.ts';

const HALF = 48;
const RINGS = 6;

/** Six nested clipmap rings in a single draw call, displaced from the baked height texture. */
export class Terrain {
  readonly mesh: THREE.Mesh;
  private readonly rings: THREE.Vector4[] = [];
  private readonly heightUniform: { value: THREE.Texture | null } = { value: null };
  private readonly surfaceUniform: { value: THREE.Texture | null } = { value: null };

  constructor(globals: GlobalUniforms) {
    const pos: number[] = [];
    const idx: number[] = [];
    for (let r = 0; r < RINGS; r++) {
      const base = pos.length / 3;
      const side = HALF * 2 + 1;
      for (let j = -HALF; j <= HALF; j++) for (let i = -HALF; i <= HALF; i++) pos.push(i, j, r);
      for (let j = -HALF; j < HALF; j++) {
        for (let i = -HALF; i < HALF; i++) {
          if (r > 0 && i >= -22 && i < 23 && j >= -22 && j < 23) continue;
          const a = base + (j + HALF) * side + i + HALF;
          const b = a + 1;
          const c = a + side;
          const d = c + 1;
          if ((i + j) & 1) idx.push(a, c, b, b, c, d);
          else idx.push(a, c, d, a, d, b);
        }
      }
      this.rings.push(new THREE.Vector4(0, 0, 1 << r, 0));
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    const mat = worldMaterial(globals, SNOW_VERT, SNOW_FRAG, {
      uHeight: this.heightUniform,
      uSurface: this.surfaceUniform,
      uRing: { value: this.rings },
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
  }

  setField(field: HeightField, disposer: Disposer, anisotropy: number): void {
    const height = disposer.track(new THREE.DataTexture(field.data, FIELD.nx, FIELD.ns, THREE.RedFormat, THREE.FloatType));
    height.internalFormat = 'R32F';
    height.minFilter = height.magFilter = THREE.NearestFilter;
    height.needsUpdate = true;
    const surface = disposer.track(new THREE.DataTexture(field.surface, FIELD.nx, FIELD.ns, THREE.RGBAFormat));
    surface.magFilter = THREE.LinearFilter;
    surface.minFilter = THREE.LinearMipmapLinearFilter;
    surface.generateMipmaps = true;
    surface.anisotropy = anisotropy;
    surface.needsUpdate = true;
    this.heightUniform.value = height;
    this.surfaceUniform.value = surface;
  }

  update(x: number, z: number): void {
    for (const r of this.rings) {
      const snap = r.z * 2;
      r.x = Math.floor(x / snap) * snap;
      r.y = Math.floor(z / snap) * snap;
    }
  }
}
