import * as THREE from 'three';
import type { Disposer } from '../core/Disposer.ts';
import { worldMaterial, type GlobalUniforms } from '../render/globals.ts';
import { SECTORS, cullSectors, sectorMeshes, sectorOf } from '../render/sectors.ts';
import { SNOW_FRAG, SNOW_VERT } from '../shaders/snow.glsl.ts';
import { FIELD, type HeightField } from './heightfield.ts';

const HALF = 48;
const RINGS = 6;
/** Outer rings are wider than the baked field, so columns that could only ever be clamped are never built. */
const REACH = [HALF, HALF, HALF, HALF, 40, 21] as const;

/**
 * From the summit the shore lies beyond the last ring, so the home shore has a grid of its own that never moves:
 * half-extents in cells, cell size, and the course distance of its middle.
 */
const SHORE = { nx: 32, ns: 15, cell: 16, s: 1744 } as const;

/** Six nested clipmap rings displaced from the baked height texture: the finest whole, the rest by sector. */
export class Terrain {
  readonly group = new THREE.Group();
  private readonly outer: THREE.Mesh[];
  private readonly shore: THREE.Mesh;
  private readonly rings: THREE.Vector4[] = [];
  private readonly heightUniform: { value: THREE.Texture | null } = { value: null };

  constructor(private readonly globals: GlobalUniforms) {
    const pos: number[] = [];
    const inner: number[] = [];
    const lists: number[][] = Array.from({ length: SECTORS }, () => []);
    for (let r = 0; r < RINGS; r++) {
      const base = pos.length / 3;
      const side = HALF * 2 + 1;
      for (let j = -HALF; j <= HALF; j++) for (let i = -HALF; i <= HALF; i++) pos.push(i, j, r);
      for (let j = -HALF; j < HALF; j++) {
        for (let i = -HALF; i < HALF; i++) {
          if (r > 0 && i >= -22 && i < 23 && j >= -22 && j < 23) continue;
          if (i < -REACH[r] || i >= REACH[r]) continue;
          const a = base + (j + HALF) * side + i + HALF;
          const b = a + 1;
          const c = a + side;
          const d = c + 1;
          const idx = r === 0 ? inner : lists[sectorOf(i + 0.5, j + 0.5)];
          if ((i + j) & 1) idx.push(a, c, b, b, c, d);
          else idx.push(a, c, d, a, d, b);
        }
      }
      this.rings.push(new THREE.Vector4(0, 0, 1 << r, 0));
    }
    const apron: number[] = [];
    const base = pos.length / 3;
    const wide = SHORE.nx * 2 + 1;
    for (let j = -SHORE.ns; j <= SHORE.ns; j++) for (let i = -SHORE.nx; i <= SHORE.nx; i++) pos.push(i, j, RINGS);
    for (let j = 0; j < SHORE.ns * 2; j++) {
      for (let i = 0; i < SHORE.nx * 2; i++) {
        const a = base + j * wide + i;
        apron.push(a, a + wide, a + wide + 1, a, a + wide + 1, a + 1);
      }
    }
    this.rings.push(new THREE.Vector4(0, -SHORE.s, SHORE.cell, 0));
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const mat = worldMaterial(globals, SNOW_VERT, SNOW_FRAG, {
      uHeight: this.heightUniform,
      uRing: { value: this.rings },
    });
    this.outer = sectorMeshes(g, lists, mat, 1);
    [this.shore] = sectorMeshes(g, [apron], mat, 1);
    g.setIndex(inner);
    const core = new THREE.Mesh(g, mat);
    core.frustumCulled = false;
    core.renderOrder = 1;
    this.group.add(core, this.shore, ...this.outer);
  }

  setField(field: HeightField, disposer: Disposer, anisotropy: number): void {
    const height = disposer.track(new THREE.DataTexture(field.data, FIELD.nx, FIELD.ns, THREE.RedFormat, THREE.FloatType));
    height.internalFormat = 'R32F';
    height.minFilter = height.magFilter = THREE.NearestFilter;
    height.needsUpdate = true;
    const smooth = (data: Uint8Array, format: THREE.PixelFormat): THREE.DataTexture => {
      const t = disposer.track(new THREE.DataTexture(data, FIELD.nx, FIELD.ns, format));
      t.unpackAlignment = 1;
      t.magFilter = THREE.LinearFilter;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      t.generateMipmaps = true;
      t.anisotropy = anisotropy;
      t.needsUpdate = true;
      return t;
    };
    this.heightUniform.value = height;
    this.globals.uSurface.value = smooth(field.surface, THREE.RGBAFormat);
    this.globals.uLight.value = smooth(field.light(), THREE.RGFormat);
  }

  update(x: number, z: number, camera: THREE.PerspectiveCamera): void {
    // Once the last ring covers the tide line it takes over.
    this.shore.visible = z - HALF * this.rings[RINGS - 1].z > -SHORE.s - (SHORE.ns - 3) * SHORE.cell;
    for (let k = 0; k < RINGS; k++) {
      const r = this.rings[k];
      const snap = r.z * 2;
      r.x = Math.floor(x / snap) * snap;
      r.y = Math.floor(z / snap) * snap;
    }
    cullSectors(this.outer, camera, 0.36);
  }
}
