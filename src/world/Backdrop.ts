import * as THREE from 'three';
import type { Disposer } from '../core/Disposer.ts';
import { lerp, smoothstep } from '../core/rng.ts';
import { worldMaterial, type GlobalUniforms } from '../render/globals.ts';
import { RANGE_FRAG, RANGE_VERT } from '../shaders/snow.glsl.ts';
import type { HeightField } from './heightfield.ts';

const SPOKES = 264;
const ROWS = 32;

/** Lyngen range and the far shore: one mesh wrapped around the skiable field. */
export class Backdrop {
  readonly material: THREE.ShaderMaterial;
  mesh: THREE.Mesh | null = null;

  constructor(globals: GlobalUniforms) {
    this.material = worldMaterial(globals, RANGE_VERT, RANGE_FRAG);
  }

  build(field: HeightField, disposer: Disposer): THREE.Mesh {
    const pos = new Float32Array(SPOKES * ROWS * 3);
    const centreS = 1020;
    for (let i = 0; i < SPOKES; i++) {
      // More spokes toward the fjord, where the skyline is on screen.
      const u = (i / SPOKES) * 2 - 1;
      const a = Math.PI * (u * 0.62 + 0.38 * u * u * u);
      const dx = Math.sin(a);
      const ds = Math.cos(a);
      const toRect = Math.min(498 / Math.max(1e-6, Math.abs(dx)), (ds > 0 ? 1268 : 1262) / Math.max(1e-6, Math.abs(ds)));
      for (let j = 0; j < ROWS; j++) {
        const t = j / (ROWS - 1);
        const out = t < 0.3 ? 1700 * (t / 0.3) ** 1.7 : lerp(1700, 8600, (t - 0.3) / 0.7);
        const x = dx * (toRect + out);
        const s = centreS + ds * (toRect + out);
        let h = field.range.height(x, s);
        if (out < 420) h = lerp(field.height(dx * toRect, -(centreS + ds * toRect)), h, smoothstep(0, 420, out));
        if (j === 0) h -= 1.5;
        const o = (i * ROWS + j) * 3;
        pos[o] = x;
        pos[o + 1] = h;
        pos[o + 2] = -s;
      }
    }
    const idx: number[] = [];
    for (let i = 0; i < SPOKES; i++) {
      const n = (i + 1) % SPOKES;
      for (let j = 0; j < ROWS - 1; j++) {
        const a = i * ROWS + j;
        const b = n * ROWS + j;
        const c = a + 1;
        const d = b + 1;
        const wet = pos[a * 3 + 1] < -2 && pos[b * 3 + 1] < -2 && pos[c * 3 + 1] < -2 && pos[d * 3 + 1] < -2;
        if (!wet) idx.push(a, b, c, b, d, c);
      }
    }
    const g = disposer.track(new THREE.BufferGeometry());
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, this.material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 4;
    this.mesh = mesh;
    return mesh;
  }

  /** Elevation of the skyline (twice its sine, 8 bit) by azimuth, seen from the shore. Used for the mirrored mountains. */
  skyline(field: HeightField, disposer: Disposer): THREE.DataTexture {
    const n = 256;
    const data = new Uint8Array(n * 4);
    for (let i = 0; i < n; i++) {
      const a = ((i + 0.5) / n - 0.5) * Math.PI * 2;
      let best = 0;
      for (let d = 300; d < 8200; d += d < 1500 ? 200 : 380) {
        const h = field.range.height(Math.sin(a) * d, 1990 + Math.cos(a) * d);
        best = Math.max(best, h / Math.hypot(h, d));
      }
      data[i * 4] = Math.min(255, best * 510);
      data[i * 4 + 3] = 255;
    }
    const tex = disposer.track(new THREE.DataTexture(data, n, 1, THREE.RGBAFormat));
    tex.wrapS = THREE.RepeatWrapping;
    tex.minFilter = tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    return tex;
  }
}
