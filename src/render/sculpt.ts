import * as THREE from 'three';
import { clamp, lerp } from '../core/rng.ts';

/** Signed distance in metres, negative inside. */
export type Sdf = (x: number, y: number, z: number) => number;

export const ellipsoid = (cx: number, cy: number, cz: number, rx: number, ry: number, rz: number): Sdf => (x, y, z) => {
  const a = (x - cx) / rx;
  const b = (y - cy) / ry;
  const c = (z - cz) / rz;
  const k0 = Math.sqrt(a * a + b * b + c * c);
  const k1 = Math.sqrt((a * a) / (rx * rx) + (b * b) / (ry * ry) + (c * c) / (rz * rz));
  return k1 < 1e-6 ? -Math.min(rx, ry, rz) : (k0 * (k0 - 1)) / k1;
};

/** Capsule whose radius runs from r0 at a to r1 at b. */
export const taper = (a: readonly number[], b: readonly number[], r0: number, r1: number): Sdf => {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];
  const inv = 1 / (dx * dx + dy * dy + dz * dz);
  return (x, y, z) => {
    const px = x - a[0];
    const py = y - a[1];
    const pz = z - a[2];
    const t = clamp((px * dx + py * dy + pz * dz) * inv, 0, 1);
    return Math.hypot(px - dx * t, py - dy * t, pz - dz * t) - lerp(r0, r1, t);
  };
};

export const roundBox = (cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, r: number): Sdf => (x, y, z) => {
  const a = Math.abs(x - cx) - hx + r;
  const b = Math.abs(y - cy) - hy + r;
  const c = Math.abs(z - cz) - hz + r;
  return Math.hypot(Math.max(a, 0), Math.max(b, 0), Math.max(c, 0)) + Math.min(Math.max(a, b, c), 0) - r;
};

const smin = (a: number, b: number, k: number): number => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};

/** Union with every joint softened over k metres. */
export const blend = (k: number, ...parts: Sdf[]): Sdf => (x, y, z) => {
  let d = parts[0](x, y, z);
  for (let i = 1; i < parts.length; i++) d = smin(d, parts[i](x, y, z), k);
  return d;
};

/** Removes b from a with a rolled edge. */
export const carve = (a: Sdf, b: Sdf, k = 0.012): Sdf => (x, y, z) => -smin(-a(x, y, z), b(x, y, z), k);

export interface Solid {
  position: Float32Array;
  normal: Float32Array;
  /** Open-air exposure per vertex, from the distance field itself. */
  air: Float32Array;
  index: number[];
}

/** Surface nets over a distance field, then each vertex is pulled exactly onto the surface. */
export function sculpt(f: Sdf, lo: readonly number[], hi: readonly number[], cell: number): Solid {
  const nx = Math.ceil((hi[0] - lo[0]) / cell) + 2;
  const ny = Math.ceil((hi[1] - lo[1]) / cell) + 2;
  const nz = Math.ceil((hi[2] - lo[2]) / cell) + 2;
  const grid = new Float32Array(nx * ny * nz);
  const at = (i: number, j: number, k: number): number => (k * ny + j) * nx + i;
  for (let k = 0; k < nz; k++) {
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) grid[at(i, j, k)] = f(lo[0] + (i - 0.5) * cell, lo[1] + (j - 0.5) * cell, lo[2] + (k - 0.5) * cell);
    }
  }
  const ids = new Int32Array(nx * ny * nz).fill(-1);
  const pos: number[] = [];
  const corners = [0, 1, nx, nx + 1, nx * ny, nx * ny + 1, nx * ny + nx, nx * ny + nx + 1];
  for (let k = 0; k < nz - 1; k++) {
    for (let j = 0; j < ny - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        const base = at(i, j, k);
        let mask = 0;
        for (let c = 0; c < 8; c++) if (grid[base + corners[c]] < 0) mask |= 1 << c;
        if (mask === 0 || mask === 255) continue;
        let sx = 0;
        let sy = 0;
        let sz = 0;
        let n = 0;
        for (let a = 0; a < 8; a++) {
          for (const bit of [1, 2, 4]) {
            const b = a | bit;
            if (b === a) continue;
            const da = grid[base + corners[a]];
            const db = grid[base + corners[b]];
            if (da < 0 === db < 0) continue;
            const t = da / (da - db);
            sx += (a & 1) + (bit === 1 ? t : 0);
            sy += ((a >> 1) & 1) + (bit === 2 ? t : 0);
            sz += ((a >> 2) & 1) + (bit === 4 ? t : 0);
            n++;
          }
        }
        ids[base] = pos.length / 3;
        pos.push(lo[0] + (i - 0.5 + sx / n) * cell, lo[1] + (j - 0.5 + sy / n) * cell, lo[2] + (k - 0.5 + sz / n) * cell);
      }
    }
  }
  const index: number[] = [];
  const face = (a: number, b: number, c: number, d: number, flip: boolean): void => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) index.push(a, c, b, b, c, d);
    else index.push(a, b, c, b, d, c);
  };
  for (let k = 1; k < nz - 1; k++) {
    for (let j = 1; j < ny - 1; j++) {
      for (let i = 1; i < nx - 1; i++) {
        const g = grid[at(i, j, k)] < 0;
        if (g !== grid[at(i + 1, j, k)] < 0) face(ids[at(i, j - 1, k - 1)], ids[at(i, j, k - 1)], ids[at(i, j - 1, k)], ids[at(i, j, k)], !g);
        if (g !== grid[at(i, j + 1, k)] < 0) face(ids[at(i - 1, j, k - 1)], ids[at(i - 1, j, k)], ids[at(i, j, k - 1)], ids[at(i, j, k)], !g);
        if (g !== grid[at(i, j, k + 1)] < 0) face(ids[at(i - 1, j - 1, k)], ids[at(i, j - 1, k)], ids[at(i - 1, j, k)], ids[at(i, j, k)], !g);
      }
    }
  }
  const position = new Float32Array(pos);
  const normal = new Float32Array(pos.length);
  const air = new Float32Array(pos.length / 3);
  const e = 0.0025;
  for (let v = 0; v < pos.length; v += 3) {
    let x = pos[v];
    let y = pos[v + 1];
    let z = pos[v + 2];
    let gx = 0;
    let gy = 1;
    let gz = 0;
    for (let pass = 0; pass < 3; pass++) {
      gx = f(x + e, y, z) - f(x - e, y, z);
      gy = f(x, y + e, z) - f(x, y - e, z);
      gz = f(x, y, z + e) - f(x, y, z - e);
      const l = Math.hypot(gx, gy, gz) || 1;
      gx /= l;
      gy /= l;
      gz /= l;
      if (pass === 2) break;
      const d = clamp(f(x, y, z), -cell * 0.6, cell * 0.6);
      x -= gx * d;
      y -= gy * d;
      z -= gz * d;
    }
    position.set([x, y, z], v);
    normal.set([gx, gy, gz], v);
    let open = 0;
    for (const r of [0.02, 0.05, 0.1]) open += clamp(f(x + gx * r, y + gy * r, z + gz * r) / r, 0, 1) / 3;
    air[v / 3] = open;
  }
  orient(position, normal, index);
  return { position, normal, air, index };
}

/** Makes every triangle face the way its vertex normals do. */
function orient(p: Float32Array, n: Float32Array, index: number[]): void {
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i] * 3;
    const b = index[i + 1] * 3;
    const c = index[i + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const d = (uy * vz - uz * vy) * (n[a] + n[b] + n[c]) + (uz * vx - ux * vz) * (n[a + 1] + n[b + 1] + n[c + 1])
      + (ux * vy - uy * vx) * (n[a + 2] + n[b + 2] + n[c + 2]);
    if (d < 0) [index[i + 1], index[i + 2]] = [index[i + 2], index[i + 1]];
  }
}

/** Turns an existing triangle mesh into the same form, with no occlusion of its own. */
export function solidOf(g: THREE.BufferGeometry, m?: THREE.Matrix4): Solid {
  if (m) g.applyMatrix4(m);
  const position = new Float32Array(g.getAttribute('position').array);
  const normal = new Float32Array(g.getAttribute('normal').array);
  const src = g.getIndex();
  const index = src ? Array.from(src.array) : Array.from({ length: position.length / 3 }, (_, i) => i);
  g.dispose();
  return { position, normal, air: new Float32Array(position.length / 3).fill(1), index };
}
