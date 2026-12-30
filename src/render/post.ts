import { AdditiveBlending, HalfFloatType, LinearFilter, Mesh, OrthographicCamera, PlaneGeometry, Scene, ShaderMaterial, Vector2, WebGLRenderTarget, type Camera, type Texture, type WebGLRenderer } from 'three';
import type { ResourceScope } from '../core/scope';
import { bakeVS } from '../shaders/bake.glsl';
import { downFS, gradeFS, upFS } from '../shaders/post.glsl';

const LEVELS = 5;

/** Linear HDR scene, a five-step bloom and one filmic grade. */
export class Post {
  private hdr: WebGLRenderTarget;
  private chain: WebGLRenderTarget[] = [];
  private scene = new Scene(); private cam = new OrthographicCamera(-1, 1, 1, -1, 0, 1); private quad: Mesh;
  private down; private up; private grade;

  constructor(scope: ResourceScope) {
    const rt = (samples: number, depthBuffer: boolean) => scope.add(new WebGLRenderTarget(4, 4, { type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, samples, depthBuffer }));
    const pass = (fragmentShader: string, uniforms: Record<string, { value: unknown }>, add = false) => scope.add(new ShaderMaterial({
      vertexShader: bakeVS, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped: false, ...(add ? { blending: AdditiveBlending, transparent: true } : {}),
    }));
    this.hdr = rt(4, true);
    for (let i = 0; i < LEVELS; i++) this.chain.push(rt(0, false));
    this.down = pass(downFS, { uSrc: { value: null }, uTexel: { value: new Vector2() }, uFirst: { value: 0 } });
    this.up = pass(upFS, { uSrc: { value: null }, uTexel: { value: new Vector2() }, uGain: { value: 1 } }, true);
    this.grade = pass(gradeFS, { uSrc: { value: this.hdr.texture }, uBloom: { value: this.chain[0].texture }, uExposure: { value: 1.0 }, uAspect: { value: 1.78 }, uSeedT: { value: 0 } });
    this.quad = new Mesh(scope.add(new PlaneGeometry(2, 2)), this.grade);
    this.quad.frustumCulled = false; this.scene.add(this.quad);
  }

  /** Changes the scene's multisample count; the target is rebuilt on its next use. */
  setSamples(n: number): void { if (this.hdr.samples !== n) { this.hdr.dispose(); this.hdr.samples = n; } }

  resize(w: number, h: number): void {
    this.hdr.setSize(w, h);
    for (const t of this.chain) { w = Math.max(2, w >> 1); h = Math.max(2, h >> 1); t.setSize(w, h); }
    this.grade.uniforms.uAspect.value = w / h;
  }

  render(gl: WebGLRenderer, scene: Scene, cam: Camera, time: number): void {
    gl.setRenderTarget(this.hdr); gl.render(scene, cam);
    const auto = gl.autoClear;
    gl.autoClear = false;
    let src: Texture = this.hdr.texture, w = this.hdr.width, h = this.hdr.height;
    this.chain.forEach((t, i) => {
      this.down.uniforms.uSrc.value = src; this.down.uniforms.uTexel.value.set(1 / w, 1 / h); this.down.uniforms.uFirst.value = i ? 0 : 1;
      this.blit(gl, this.down, t);
      src = t.texture; w = t.width; h = t.height;
    });
    for (let i = LEVELS - 1; i > 0; i--) {
      const from = this.chain[i];
      this.up.uniforms.uSrc.value = from.texture; this.up.uniforms.uTexel.value.set(1 / from.width, 1 / from.height); this.up.uniforms.uGain.value = 0.86;
      this.blit(gl, this.up, this.chain[i - 1]);
    }
    this.grade.uniforms.uSeedT.value = (time * 60) % 61;
    this.blit(gl, this.grade, null);
    gl.autoClear = auto;
  }

  private blit(gl: WebGLRenderer, mat: ShaderMaterial, to: WebGLRenderTarget | null): void { this.quad.material = mat; gl.setRenderTarget(to); gl.render(this.scene, this.cam); }
}
