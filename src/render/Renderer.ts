import * as THREE from 'three';
import { DOWN_FRAG, GRADE_FRAG, POST_VERT, UP_FRAG } from '../shaders/post.glsl.ts';
import { fullscreenTriangle } from '../world/Sky.ts';
import type { Aurora } from '../world/Sky.ts';
import { MOON_DIR, type GlobalUniforms } from './globals.ts';

const SHADOW_SIZE = 1536;
const SHADOW_HALF = 35;

/** Quality steps, best first. Slow machines lose anti-aliasing, then resolution, never simulation speed. */
const TIERS = [
  { scale: 1, samples: 4, aurora: 2 },
  { scale: 0.85, samples: 2, aurora: 3 },
  { scale: 0.8, samples: 0, aurora: 8 },
] as const;

const pass = (frag: string, uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial =>
  new THREE.ShaderMaterial({ vertexShader: POST_VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false });

/** Aurora, shadow, HDR scene, bloom and grade. Owns every render target. */
export class Renderer {
  readonly gl: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly shadowScene = new THREE.Scene();
  readonly pixels = { value: 700 };
  dim = 0;
  readonly software: boolean;
  /** Showcase views always render at full resolution. */
  forceFull = false;
  private readonly globals: GlobalUniforms;
  private readonly main: THREE.WebGLRenderTarget;
  private readonly shadow: THREE.WebGLRenderTarget;
  private readonly mips: THREE.WebGLRenderTarget[];
  private readonly ups: THREE.WebGLRenderTarget[];
  private readonly shadowCamera = new THREE.OrthographicCamera(-SHADOW_HALF, SHADOW_HALF, SHADOW_HALF, -SHADOW_HALF, 1, 260);
  private readonly quad: THREE.Mesh;
  private readonly quadScene = new THREE.Scene();
  private readonly quadCamera = new THREE.Camera();
  private readonly down = pass(DOWN_FRAG, { uMap: { value: null }, uTexel: { value: new THREE.Vector2() }, uThreshold: { value: 0 } });
  private readonly up = pass(UP_FRAG, { uMap: { value: null }, uBase: { value: null }, uTexel: { value: new THREE.Vector2() } });
  private readonly grade = pass(GRADE_FRAG, {
    uMap: { value: null }, uBloom: { value: null }, uDim: { value: 0 }, uEdge: { value: new THREE.Vector3() },
  });
  private width = 1;
  private height = 1;
  private tier = 0;
  private frame = 0;
  private slowSum = 0;
  private slowCount = 0;

  constructor(host: HTMLElement, globals: GlobalUniforms) {
    this.globals = globals;
    this.gl = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', stencil: false, depth: false });
    this.gl.toneMapping = THREE.NoToneMapping;
    this.gl.autoClear = false;
    this.gl.info.autoReset = false;
    // Software rasterisers pay dearly for anisotropy and MSAA, so they start on the lowest tier.
    const ctx = this.gl.getContext();
    const ext = ctx.getExtension('WEBGL_debug_renderer_info');
    const name = String(ctx.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : ctx.RENDERER));
    this.software = /swiftshader|llvmpipe|software|basic render/i.test(name);
    if (this.software) {
      this.tier = TIERS.length - 1;
      globals.uNoise.value.anisotropy = 1;
    }
    this.gl.domElement.className = 'world';
    host.appendChild(this.gl.domElement);
    this.main = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
    const half = { type: THREE.HalfFloatType, depthBuffer: false } as const;
    this.mips = [0, 1, 2].map(() => new THREE.WebGLRenderTarget(4, 4, half));
    this.ups = [0, 1].map(() => new THREE.WebGLRenderTarget(4, 4, half));
    const depth = new THREE.DepthTexture(SHADOW_SIZE, SHADOW_SIZE, THREE.UnsignedIntType);
    depth.compareFunction = THREE.LessEqualCompare;
    depth.minFilter = depth.magFilter = THREE.LinearFilter;
    this.shadow = new THREE.WebGLRenderTarget(SHADOW_SIZE, SHADOW_SIZE, { depthTexture: depth });
    globals.uShadowMap.value = depth;
    this.quad = new THREE.Mesh(fullscreenTriangle(), this.grade);
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
    this.scene.matrixWorldAutoUpdate = true;
    this.resize();
  }

  get canvas(): HTMLCanvasElement {
    return this.gl.domElement;
  }

  resize(): void {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    const ratio = Math.min(window.devicePixelRatio || 1, 1.75);
    this.gl.setPixelRatio(ratio);
    this.gl.setSize(w, h, true);
    this.width = Math.round(w * ratio);
    this.height = Math.round(h * ratio);
    this.applyTier();
  }

  private applyTier(): void {
    const tier = this.forceFull ? TIERS[0] : TIERS[this.tier];
    const w = Math.max(8, Math.round(this.width * tier.scale));
    const h = Math.max(8, Math.round(this.height * tier.scale));
    if (this.main.samples !== tier.samples) {
      this.main.dispose();
      this.main.samples = tier.samples;
    }
    if (this.main.width !== w || this.main.height !== h) this.main.setSize(w, h);
    const size = (t: THREE.WebGLRenderTarget, i: number): void => t.setSize(Math.max(2, this.width >> (i + 2)), Math.max(2, this.height >> (i + 2)));
    this.mips.forEach(size);
    this.ups.forEach(size);
  }

  setFull(full: boolean): void {
    if (this.forceFull === full) return;
    this.forceFull = full;
    this.applyTier();
  }

  get aspect(): number {
    return this.width / this.height;
  }

  /** Steps quality down when the average of 90 frames misses 20 ms, at once when frames are hopeless. */
  adapt(frameMs: number): void {
    if (this.forceFull || this.tier === TIERS.length - 1) return;
    this.slowSum += Math.min(frameMs, 250);
    this.slowCount++;
    const avg = this.slowSum / this.slowCount;
    const hopeless = this.slowCount >= 8 && avg > 70;
    if (this.slowCount < 90 && !hopeless) return;
    this.slowSum = 0;
    this.slowCount = 0;
    if (avg <= 20) return;
    this.tier = hopeless ? TIERS.length - 1 : this.tier + 1;
    this.applyTier();
  }

  private blit(mat: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null): void {
    this.quad.material = mat;
    this.gl.setRenderTarget(target);
    this.gl.render(this.quadScene, this.quadCamera);
  }

  private drawShadow(x: number, y: number, z: number, fx: number, fz: number): void {
    const cam = this.shadowCamera;
    const texel = (SHADOW_HALF * 2) / SHADOW_SIZE;
    const target = new THREE.Vector3(x + fx * 20, y - 6, z + fz * 20);
    cam.position.copy(target).addScaledVector(MOON_DIR, 130);
    cam.up.set(0, 1, 0);
    cam.lookAt(target);
    cam.updateMatrixWorld();
    // Snap to whole texels in light space so shadow edges never crawl.
    cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
    const e = cam.matrixWorld.elements;
    const origin = new THREE.Vector3().setFromMatrixPosition(cam.matrixWorld);
    const u = origin.x * e[0] + origin.y * e[1] + origin.z * e[2];
    const v = origin.x * e[4] + origin.y * e[5] + origin.z * e[6];
    const du = Math.round(u / texel) * texel - u;
    const dv = Math.round(v / texel) * texel - v;
    cam.position.set(origin.x + e[0] * du + e[4] * dv, origin.y + e[1] * du + e[5] * dv, origin.z + e[2] * du + e[6] * dv);
    cam.updateMatrixWorld();
    this.globals.uShadowMatrix.value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    this.gl.setRenderTarget(this.shadow);
    this.gl.clear(true, true, false);
    this.gl.render(this.shadowScene, cam);
  }

  render(camera: THREE.PerspectiveCamera, aurora: Aurora, auroraClock: number, focus: { x: number; y: number; z: number; fx: number; fz: number }, force = false): void {
    const gl = this.gl;
    this.pixels.value = this.main.height / (2 * Math.tan((camera.fov * Math.PI) / 360));
    if (force || this.frame % TIERS[this.forceFull ? 0 : this.tier].aurora === 0) aurora.render(gl, auroraClock);
    this.frame++;
    this.drawShadow(focus.x, focus.y, focus.z, focus.fx, focus.fz);

    gl.setRenderTarget(this.main);
    gl.clear(true, true, false);
    gl.render(this.scene, camera);

    let src: THREE.WebGLRenderTarget = this.main;
    this.mips.forEach((dst, i) => {
      this.down.uniforms.uMap.value = src.texture;
      this.down.uniforms.uTexel.value.set(1 / src.width, 1 / src.height).multiplyScalar(i === 0 ? 1 : 0.5);
      this.down.uniforms.uThreshold.value = i === 0 ? 1.1 : 0;
      this.blit(this.down, dst);
      src = dst;
    });
    for (let i = this.ups.length - 1; i >= 0; i--) {
      this.up.uniforms.uMap.value = src.texture;
      this.up.uniforms.uBase.value = this.mips[i].texture;
      this.up.uniforms.uTexel.value.set(1 / src.width, 1 / src.height);
      this.blit(this.up, this.ups[i]);
      src = this.ups[i];
    }
    this.grade.uniforms.uMap.value = this.main.texture;
    this.grade.uniforms.uBloom.value = src.texture;
    this.grade.uniforms.uDim.value = this.dim;
    this.grade.uniforms.uEdge.value.set(1 / this.main.width, 1 / this.main.height, this.main.samples > 0 ? 0 : 1);
    this.blit(this.grade, null);
  }
}
