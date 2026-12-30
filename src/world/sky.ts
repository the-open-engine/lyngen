import { HalfFloatType, LinearFilter, Mesh, OrthographicCamera, PlaneGeometry, Scene, ShaderMaterial, SphereGeometry, Vector2, WebGLRenderTarget, type WebGLRenderer } from 'three';
import { rngFor } from '../core/rng';
import type { ResourceScope } from '../core/scope';
import { auroraFS, auroraVS } from '../shaders/aurora.glsl';
import type { Materials } from '../shaders/materials';
import { shared } from '../shaders/uniforms';

/** Sky dome plus the shared aurora panorama every other surface reflects. */
export class Sky {
  readonly dome: Mesh;
  private rt: WebGLRenderTarget;
  private scene = new Scene();
  private cam = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private seed = { value: new Vector2() };

  constructor(mat: Materials, scope: ResourceScope) {
    this.dome = new Mesh(scope.add(new SphereGeometry(1, 48, 32)), mat.sky);
    this.dome.frustumCulled = false; this.dome.renderOrder = -1;
    this.rt = scope.add(new WebGLRenderTarget(1536, 448, { type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false }));
    const quad = new Mesh(scope.add(new PlaneGeometry(2, 2)), scope.add(new ShaderMaterial({
      vertexShader: auroraVS, fragmentShader: auroraFS, depthTest: false, depthWrite: false, uniforms: { uTime: shared.uTime, uNoise: shared.uNoise, uSeed: this.seed },
    })));
    quad.frustumCulled = false;
    this.scene.add(quad);
    shared.uAur.value = this.rt.texture;
  }

  setSeed(seed: string): void { const r = rngFor(seed, 'sky'); this.seed.value.set(r() * 2 - 1, r() * 20); }

  renderAurora(gl: WebGLRenderer): void {
    gl.setRenderTarget(this.rt);
    gl.render(this.scene, this.cam);
    gl.setRenderTarget(null);
  }
}
