import * as THREE from 'three';
import type { Disposer } from '../core/Disposer.ts';
import { clamp, lerp, smoothstep } from '../core/rng.ts';
import { worldMaterial, type GlobalUniforms } from '../render/globals.ts';
import { SECTORS, sectorMeshes, sectorOf } from '../render/sectors.ts';
import { RANGE_FRAG, RANGE_VERT } from '../shaders/range.glsl.ts';
import type { HeightField } from './heightfield.ts';
import { RANGE, type RangeMap } from './range.ts';
import { MOON } from './shade.ts';

const SPOKES = 420;
const ROWS = 46;
const CENTRE = 1020;
/** Mirror panorama: azimuth across, height angle up. */
export const MIRROR = { w: 768, h: 96, x: 0, s: 3300, tan: 0.62 } as const;

/** Our own massif and the far shore: one shared vertex sheet wrapped around the skiable field. */
export class Backdrop {
  readonly material: THREE.ShaderMaterial;
  private readonly surface: { value: THREE.Texture | null } = { value: null };
  private meshes: THREE.Mesh[] = [];
  /** Ground points (x, z pairs) spread over each sector, for the visibility test. */
  private probes: number[][] = [];

  constructor(globals: GlobalUniforms) {
    this.material = worldMaterial(globals, RANGE_VERT, RANGE_FRAG, { uRange: this.surface });
  }

  build(field: HeightField, map: RangeMap, disposer: Disposer): THREE.Mesh[] {
    const tex = disposer.track(new THREE.DataTexture(map.surface, RANGE.nx, RANGE.ns, THREE.RGBAFormat));
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    this.surface.value = tex;

    const pos = new Float32Array(SPOKES * ROWS * 3);
    const near = new Float32Array(SPOKES * ROWS);
    for (let i = 0; i < SPOKES; i++) {
      // More spokes toward the fjord, where the skyline is on screen.
      const u = (i / SPOKES) * 2 - 1;
      const a = Math.PI * (u * 0.52 + 0.48 * u * u * u);
      const dx = Math.sin(a);
      const ds = Math.cos(a);
      const toRect = Math.min(498 / Math.max(1e-6, Math.abs(dx)), (ds > 0 ? 1268 : 1262) / Math.max(1e-6, Math.abs(ds)));
      // Rows bunch up where relief is: near slopes sideways, the wall across the water straight ahead.
      const ahead = smoothstep(0.15, 0.6, ds);
      const shore = ds > 0.1 ? (4050 - CENTRE) / ds - toRect : 1e9;
      const first = Math.min(1500, shore * 0.4);
      const wall = Math.min(shore, 7000);
      for (let j = 0; j < ROWS; j++) {
        const t = j / (ROWS - 1);
        const side = t < 0.45 ? 1500 * (t / 0.45) ** 1.5 : lerp(1500, 7600, ((t - 0.45) / 0.55) ** 1.2);
        const across = t < 0.12 ? first * (t / 0.12) : lerp(wall, wall + 4600, ((t - 0.12) / 0.88) ** 1.12);
        const out = lerp(side, across, ahead);
        const x = dx * (toRect + out);
        const s = CENTRE + ds * (toRect + out);
        let h = map.height(x, s);
        if (out < 420) h = lerp(field.height(dx * toRect, -(CENTRE + ds * toRect)), h, smoothstep(0, 420, out));
        if (j === 0) h -= 1.5;
        // At five kilometres the depth buffer is metres coarse, so the sea bed keeps well clear of the surface.
        if (out > 420 && h < 0) h = Math.min(h, -18);
        near[i * ROWS + j] = j === 0 || h < 4 ? 0 : lerp(1, 0.3, smoothstep(1500, 2400, s));
        const o = (i * ROWS + j) * 3;
        pos[o] = x;
        pos[o + 1] = h;
        pos[o + 2] = -s;
      }
    }
    this.soften(pos, near);
    const lists: number[][] = Array.from({ length: SECTORS }, () => []);
    this.probes = lists.map(() => []);
    const wet = (k: number): boolean => pos[k * 3 + 1] < -2;
    for (let i = 0; i < SPOKES; i++) {
      const n = (i + 1) % SPOKES;
      const sector = sectorOf(pos[(i * ROWS + ROWS - 1) * 3], pos[(i * ROWS + ROWS - 1) * 3 + 2] + CENTRE);
      const list = lists[sector];
      if (i % 7 === 0) for (let j = 0; j < ROWS; j += 9) this.probes[sector].push(pos[(i * ROWS + j) * 3], pos[(i * ROWS + j) * 3 + 2]);
      for (let j = 0; j < ROWS - 1; j++) {
        const a = i * ROWS + j;
        const b = n * ROWS + j;
        if (wet(a) && wet(b) && wet(a + 1) && wet(b + 1)) continue;
        // Split each quad along the diagonal that stays level, so a slanting crest runs on instead of zigzagging.
        const y = (k: number): number => pos[k * 3 + 1];
        if (Math.abs(y(b) - y(a + 1)) <= Math.abs(y(a) - y(b + 1))) list.push(a, b, a + 1, b, b + 1, a + 1);
        else list.push(a, b, b + 1, a, b + 1, a + 1);
      }
    }
    const shared = new THREE.BufferGeometry();
    shared.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.meshes = sectorMeshes(shared, lists, this.material, 4);
    for (const m of this.meshes) disposer.track(m.geometry);
    return this.meshes;
  }

  /**
   * Spokes meet the crest of our own massif at a slant and would cut it into saw teeth, so its posts settle toward
   * their neighbours. The wall across the water faces the spokes more squarely and keeps most of its edge.
   */
  private soften(pos: Float32Array, near: Float32Array): void {
    const from = new Float32Array(SPOKES * ROWS);
    for (let pass = 0; pass < 3; pass++) {
      for (let k = 0; k < from.length; k++) from[k] = pos[k * 3 + 1];
      for (let i = 0; i < SPOKES; i++) {
        const l = ((i + SPOKES - 1) % SPOKES) * ROWS;
        const r = ((i + 1) % SPOKES) * ROWS;
        for (let j = 1; j < ROWS - 1; j++) {
          const k = i * ROWS + j;
          if (near[k] === 0) continue;
          const mean = (from[l + j] + from[r + j]) * 0.3 + (from[k - 1] + from[k + 1]) * 0.2;
          pos[k * 3 + 1] = lerp(from[k], mean, near[k] * 0.62);
        }
      }
    }
  }

  /** The camera may stand far from the centre of the ring, so sectors are tested by where their ground really lies. */
  update(camera: THREE.PerspectiveCamera): void {
    const e = camera.matrixWorld.elements;
    const l = Math.hypot(e[8], e[10]) || 1;
    const fx = -e[8] / l;
    const fz = -e[10] / l;
    const half = Math.atan(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect) + 0.12 + Math.abs(e[9]) * 0.4;
    const edge = Math.cos(Math.min(Math.PI, half));
    this.meshes.forEach((m, k) => {
      const p = this.probes[k];
      let seen = false;
      for (let i = 0; i < p.length && !seen; i += 2) {
        const dx = p[i] - e[12];
        const dz = p[i + 1] - e[14];
        seen = (dx * fx + dz * fz) / (Math.hypot(dx, dz) || 1) > edge;
      }
      m.visible = seen;
    });
  }

  /**
   * What still water mid-fjord would mirror: colour of the first slope hit for each azimuth and height angle,
   * alpha marking solid ground. Traced once on the CPU against the baked ranges.
   */
  mirror(map: RangeMap, disposer: Disposer): THREE.DataTexture {
    const { w, h } = MIRROR;
    const data = new Uint8Array(w * h * 4);
    for (let i = 0; i < w; i++) {
      const a = ((i + 0.5) / w - 0.5) * Math.PI * 2;
      const dx = Math.sin(a);
      const ds = Math.cos(a);
      let row = 0;
      for (let d = 900; d < 9200 && row < h; d += d < 4200 ? 40 : 80) {
        const x = MIRROR.x + dx * d;
        const s = MIRROR.s + ds * d;
        const top = map.height(x, s) / d;
        const reach = Math.min(h, Math.ceil((top / MIRROR.tan) * h));
        if (reach <= row) continue;
        const k = map.texel(x, s);
        const nx = map.surface[k] / 127.5 - 1;
        const nz = map.surface[k + 1] / 127.5 - 1;
        const ny = Math.sqrt(Math.max(0.05, 1 - nx * nx - nz * nz));
        const lit = Math.max(0, nx * MOON[0] + ny * MOON[1] + nz * MOON[2]) * (map.surface[k + 2] / 255);
        const snow = smoothstep(0.62, 0.80, ny) * 0.85 + 0.15;
        const haze = 1 - Math.exp(-d / 9000);
        const shade = (v: number, moon: number, sky: number, air: number): number =>
          clamp(Math.sqrt(lerp(snow * (moon * lit + sky), air, haze)) * v, 0, 255);
        for (; row < reach; row++) {
          const o = (row * w + i) * 4;
          data[o] = shade(255, 0.62, 0.030, 0.030);
          data[o + 1] = shade(255, 0.76, 0.075, 0.080);
          data[o + 2] = shade(255, 0.98, 0.190, 0.200);
          data[o + 3] = 255;
        }
      }
    }
    const tex = disposer.track(new THREE.DataTexture(data, w, h, THREE.RGBAFormat));
    tex.wrapS = THREE.RepeatWrapping;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    tex.needsUpdate = true;
    return tex;
  }
}
