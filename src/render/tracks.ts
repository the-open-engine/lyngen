import * as THREE from 'three';
import { centerX, gladeLines } from '../world/layout.ts';
import { smooth } from '../core/math.ts';

const VERT = /* glsl */ `
attribute vec2 aSide; attribute vec3 aData; // edge -1..1, half width, depth
uniform vec3 uC; uniform float uMinHalf;
varying float vE; varying float vD;
void main() {
  float hw = max(aData.y, uMinHalf);
  vE = aData.x; vD = aData.z * mix(1.0, 0.75, step(aData.y, uMinHalf));
  vec2 p = position.xz + aSide * aData.x * hw;
  gl_Position = vec4((p - uC.xy) / uC.z, 0.0, 1.0);
}`;
const FRAG = /* glsl */ `
varying float vE; varying float vD;
void main() { gl_FragColor = vec4(vD * (1.0 - smoothstep(0.25, 1.0, abs(vE))), 0.0, 0.0, 1.0); }`;

/** A ribbon stamped into the snow. Ring-buffered so a whole run stays on the mountain. */
class Strip {
  readonly mesh: THREE.Mesh;
  private cap: number;
  private n = 0;
  private has = false;
  private lx = 0; private lz = 0;
  private pos: THREE.BufferAttribute; private side: THREE.BufferAttribute; private data: THREE.BufferAttribute;
  private live: Float32Array;

  constructor(cap: number, mat: THREE.Material) {
    this.cap = cap;
    const g = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(cap * 6), 3).setUsage(THREE.DynamicDrawUsage);
    this.side = new THREE.BufferAttribute(new Float32Array(cap * 4), 2).setUsage(THREE.DynamicDrawUsage);
    this.data = new THREE.BufferAttribute(new Float32Array(cap * 6), 3).setUsage(THREE.DynamicDrawUsage);
    this.live = new Float32Array(cap);
    const idx = new Uint32Array(cap * 6);
    for (let i = 0; i < cap; i++) {
      const a = i * 2, b = ((i + 1) % cap) * 2;
      idx.set([a, a + 1, b, a + 1, b + 1, b], i * 6);
    }
    g.setAttribute('position', this.pos);
    g.setAttribute('aSide', this.side);
    g.setAttribute('aData', this.data);
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
  }

  clear() {
    this.data.array.fill(0);
    this.data.clearUpdateRanges();
    this.data.needsUpdate = true;
    this.has = false;
  }

  lift() { this.has = false; }

  add(x: number, z: number, half: number, depth: number, spacing = 0.3) {
    if (this.has && Math.hypot(x - this.lx, z - this.lz) < spacing) return;
    let dx = x - this.lx, dz = z - this.lz;
    const l = Math.hypot(dx, dz) || 1;
    dx /= l; dz /= l;
    const i = this.n % this.cap;
    // Break the ribbon after air: a zero-depth pair at both ends.
    if (!this.has) { dx = 0; dz = -1; depth = 0; }
    this.write(i, x, z, -dz, dx, half, depth);
    // The next slot must not connect to whatever used to be there.
    this.write((i + 1) % this.cap, x, z, -dz, dx, half, 0);
    this.n++;
    this.has = true;
    this.lx = x; this.lz = z;
  }

  private write(i: number, x: number, z: number, sx: number, sz: number, half: number, depth: number) {
    for (let k = 0; k < 2; k++) {
      const v = i * 2 + k;
      this.pos.setXYZ(v, x, 0, z);
      this.side.setXY(v, sx, sz);
      this.data.setXYZ(v, k ? 1 : -1, half, depth);
    }
    this.live[i] = depth;
    this.pos.addUpdateRange(i * 6, 6); this.side.addUpdateRange(i * 4, 4); this.data.addUpdateRange(i * 6, 6);
    this.pos.needsUpdate = this.side.needsUpdate = this.data.needsUpdate = true;
  }

  afterUpload() {
    this.pos.clearUpdateRanges(); this.side.clearUpdateRanges(); this.data.clearUpdateRanges();
  }
}

/** Two top-down depth maps around the rider: crisp grooves close by, a readable line further out. */
export class TrackMaps {
  readonly near: THREE.WebGLRenderTarget;
  readonly far: THREE.WebGLRenderTarget;
  readonly nearC = new THREE.Vector3(0, 0, 26);
  readonly farC = new THREE.Vector3(0, 0, 210);
  private scene = new THREE.Scene();
  private cam = new THREE.Camera();
  private mat: THREE.ShaderMaterial;
  readonly left: Strip; readonly right: Strip; readonly body: Strip;
  private frame = 0;

  constructor() {
    const opt = { type: THREE.HalfFloatType, format: THREE.RedFormat, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter } as const;
    this.near = new THREE.WebGLRenderTarget(2048, 2048, opt);
    this.far = new THREE.WebGLRenderTarget(1024, 1024, opt);
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide, depthTest: false, depthWrite: false,
      blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      uniforms: { uC: { value: this.nearC }, uMinHalf: { value: 0 } },
    });
    this.left = new Strip(9000, this.mat);
    this.right = new Strip(9000, this.mat);
    this.body = new Strip(9000, this.mat);
    this.scene.add(this.left.mesh, this.right.mesh, this.body.mesh);
    this.oldTracks();
  }

  /** Someone was here this morning: faint S-turns that quietly suggest good lines. */
  private oldTracks() {
    const lines: [number, number, number, (d: number) => number][] = [
      [76, 1190, 0.0, (d) => centerX(d) - 34 + 9 * Math.sin(d / 11.5)],
      [82, 1010, 1.0, (d) => centerX(d) + 46 + 7 * Math.sin(d / 9.8 + 1)],
      [1190, 2380, 0.0, (d) => centerX(d) + gladeLines(d)[1] + 3 + 4.2 * Math.sin(d / 9)],
      [1230, 2300, 0.0, (d) => centerX(d) + gladeLines(d)[0] - 2 + 3.6 * Math.sin(d / 8.2 + 2)],
    ];
    for (const [d0, d1, , path] of lines) {
      const a = new Strip(Math.ceil((d1 - d0) / 0.6) + 8, this.mat);
      const b = new Strip(Math.ceil((d1 - d0) / 0.6) + 8, this.mat);
      for (let d = d0; d < d1; d += 0.62) {
        const x = path(d);
        const depth = 0.05 * smooth(d0, d0 + 20, d) * (1 - smooth(d1 - 40, d1, d));
        a.add(x - 0.16, -d, 0.09, depth, 0.1);
        b.add(x + 0.16, -d, 0.09, depth, 0.1);
      }
      this.scene.add(a.mesh, b.mesh);
    }
  }

  clear() { for (const s of [this.left, this.right, this.body]) s.clear(); }
  lift() { for (const s of [this.left, this.right, this.body]) s.lift(); }

  render(r: THREE.WebGLRenderer, x: number, z: number) {
    const snap = (v: number, half: number) => { const t = (half * 2) / 2048; return Math.round(v / t) * t; };
    const old = r.getRenderTarget();
    this.nearC.x = snap(x, this.nearC.z); this.nearC.y = snap(z, this.nearC.z);
    this.mat.uniforms.uC.value = this.nearC;
    this.mat.uniforms.uMinHalf.value = 0.1;
    r.setRenderTarget(this.near);
    r.setClearColor(0x000000, 1);
    r.clear();
    r.render(this.scene, this.cam);
    if (this.frame++ % 4 === 0) {
      this.farC.x = snap(x, this.farC.z); this.farC.y = snap(z, this.farC.z);
      this.mat.uniforms.uC.value = this.farC;
      this.mat.uniforms.uMinHalf.value = 0.42;
      r.setRenderTarget(this.far);
      r.clear();
      r.render(this.scene, this.cam);
    }
    r.setRenderTarget(old);
    for (const s of [this.left, this.right, this.body]) s.afterUpload();
  }
}
