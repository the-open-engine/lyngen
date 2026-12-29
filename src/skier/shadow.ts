import { DepthTexture, MeshDepthMaterial, NearestFilter, OrthographicCamera, UnsignedIntType, WebGLRenderTarget, type Scene, type Vector3, type WebGLRenderer } from 'three';
import type { ResourceScope } from '../core/scope';
import { shared } from '../shaders/uniforms';

export const SKIER_LAYER = 1;

/** 512 px depth map of the skier alone, looking down the moon vector. */
export class SkierShadow {
  private cam = new OrthographicCamera(-4, 4, 4, -4, 1, 60);
  private rt: WebGLRenderTarget;
  private mat = new MeshDepthMaterial();

  constructor(scope: ResourceScope) {
    const depth = new DepthTexture(512, 512, UnsignedIntType);
    this.rt = scope.add(new WebGLRenderTarget(512, 512, { depthTexture: depth, minFilter: NearestFilter, magFilter: NearestFilter }));
    scope.add(depth); scope.add(this.mat);
    this.cam.layers.set(SKIER_LAYER);
    shared.uSkSh.value = depth;
  }

  render(gl: WebGLRenderer, scene: Scene, focus: Vector3): void {
    const { cam } = this;
    // The frustum is pushed down the light so long, raking shadows stay inside it.
    cam.position.copy(focus).addScaledVector(shared.uMoon.value, 30);
    cam.lookAt(focus);
    cam.updateMatrixWorld();
    shared.uSkMat.value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    scene.overrideMaterial = this.mat;
    gl.setRenderTarget(this.rt);
    gl.clear();
    gl.render(scene, cam);
    gl.setRenderTarget(null);
    scene.overrideMaterial = null;
  }
}
