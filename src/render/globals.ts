import * as THREE from 'three';
import { Rng } from '../core/rng.ts';
import { MOON } from '../world/shade.ts';
import { rockTexture, snowTexture } from './textures.ts';

/** Uniforms shared by every world material, so sky, snow, water and skier always agree. */
export interface GlobalUniforms {
  [name: string]: THREE.IUniform;
  uTime: { value: number };
  uWind: { value: number };
  uMoonDir: { value: THREE.Vector3 };
  uMoonColor: { value: THREE.Color };
  uAurora: { value: THREE.Texture | null };
  uAuroraGain: { value: number };
  /** Baked per mountain by the terrain: normal, snow type and hollow; moonlight and open sky. */
  uSurface: THREE.IUniform<THREE.Texture | null>;
  uLight: THREE.IUniform<THREE.Texture | null>;
  uNoise: { value: THREE.Texture };
  uSnow: { value: THREE.Texture };
  uRock: { value: THREE.Texture };
  uShadowMap: { value: THREE.Texture | null };
  uShadowMatrix: { value: THREE.Matrix4 };
  uHeadPos: { value: THREE.Vector4 };
  uHeadDir: { value: THREE.Vector3 };
  uLanterns: { value: THREE.Vector4[] };
  uVillage: { value: THREE.Vector4 };
  uGlowSide: { value: number };
}

export const MOON_DIR = new THREE.Vector3(...MOON);

/** 256² tiling noise: value, its two slopes, and a second finer value. Shared by all shaders. */
function noiseTexture(): THREE.DataTexture {
  const n = 256;
  const rng = new Rng('lyngen/noise');
  const layer = (cells: number): Float32Array => {
    const g = new Float32Array(cells * cells);
    for (let i = 0; i < g.length; i++) g[i] = rng.next();
    const out = new Float32Array(n * n);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const u = (x / n) * cells;
        const v = (y / n) * cells;
        const xi = Math.floor(u);
        const yi = Math.floor(v);
        const fx = u - xi;
        const fy = v - yi;
        const sx = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
        const sy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
        const x1 = (xi + 1) % cells;
        const y1 = (yi + 1) % cells;
        const a = g[yi * cells + xi];
        const b = g[yi * cells + x1];
        const c = g[y1 * cells + xi];
        const d = g[y1 * cells + x1];
        out[y * n + x] = a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
      }
    }
    return out;
  };
  const l1 = layer(16);
  const l2 = layer(32);
  const l3 = layer(64);
  const l4 = layer(128);
  const h = new Float32Array(n * n);
  for (let i = 0; i < h.length; i++) h[i] = l1[i] * 0.5 + l2[i] * 0.27 + l3[i] * 0.15 + l4[i] * 0.08;
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      const dx = h[y * n + ((x + 1) % n)] - h[y * n + ((x + n - 1) % n)];
      const dy = h[((y + 1) % n) * n + x] - h[((y + n - 1) % n) * n + x];
      data[i * 4] = Math.max(0, Math.min(255, h[i] * 255));
      data[i * 4 + 1] = Math.max(0, Math.min(255, 127.5 + dx * 1100));
      data[i * 4 + 2] = Math.max(0, Math.min(255, 127.5 + dy * 1100));
      data[i * 4 + 3] = Math.max(0, Math.min(255, (l3[i] * 0.55 + l4[i] * 0.45) * 255));
    }
  }
  const tex = new THREE.DataTexture(data, n, n, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

export function createGlobals(): GlobalUniforms {
  return {
    uTime: { value: 0 },
    uWind: { value: 0.4 },
    uMoonDir: { value: MOON_DIR.clone() },
    uMoonColor: { value: new THREE.Color(1.16, 1.38, 1.74) },
    uAurora: { value: null },
    uAuroraGain: { value: 1 },
    uSurface: { value: null },
    uLight: { value: null },
    uNoise: { value: noiseTexture() },
    uSnow: { value: snowTexture() },
    uRock: { value: rockTexture() },
    uShadowMap: { value: null },
    uShadowMatrix: { value: new THREE.Matrix4() },
    uHeadPos: { value: new THREE.Vector4(0, 0, 0, 0) },
    uHeadDir: { value: new THREE.Vector3(0, 0, -1) },
    uLanterns: { value: [0, 1, 2, 3].map(() => new THREE.Vector4(0, -999, 0, 0)) },
    uVillage: { value: new THREE.Vector4(0, 3, -1925, 1) },
    uGlowSide: { value: 1 },
  };
}

export function worldMaterial(
  globals: GlobalUniforms, vertexShader: string, fragmentShader: string,
  extra: Record<string, THREE.IUniform> = {}, params: THREE.ShaderMaterialParameters = {},
): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial({ vertexShader, fragmentShader, ...params });
  // Share the uniform objects themselves: one write reaches every material.
  mat.uniforms = { ...globals, ...extra };
  return mat;
}
