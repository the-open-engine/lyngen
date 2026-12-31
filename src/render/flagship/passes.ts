import {
  BufferAttribute, BufferGeometry, Camera, HalfFloatType, LinearFilter, Mesh, NoBlending, Scene, ShaderMaterial, WebGLRenderTarget,
  type ShaderMaterialParameters, type TextureDataType, type WebGLRenderer,
} from 'three';
import type { Disposer } from '../../core/Disposer.ts';
import type { Uniforms } from './Lighting.ts';

export const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 1.0, 1.0);
}
`;

let triangle: BufferGeometry | null = null;

export function fullscreenTriangle(): BufferGeometry {
  if (!triangle) {
    triangle = new BufferGeometry();
    triangle.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  }
  return triangle;
}

/** One full-screen draw into a target. */
export class Pass {
  readonly u: Uniforms;
  readonly material: ShaderMaterial;
  private readonly scene = new Scene();
  private readonly camera = new Camera();

  constructor(fragmentShader: string, uniforms: Uniforms, d: Disposer, extra: ShaderMaterialParameters = {}) {
    this.u = uniforms;
    this.material = d.add(new ShaderMaterial({
      vertexShader: FULLSCREEN_VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, blending: NoBlending, ...extra,
    }));
    const mesh = new Mesh(fullscreenTriangle(), this.material);
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    this.scene.matrixWorldAutoUpdate = false;
  }

  run(renderer: WebGLRenderer, target: WebGLRenderTarget | null): void {
    renderer.setRenderTarget(target);
    renderer.render(this.scene, this.camera);
  }

  compile(renderer: WebGLRenderer): void {
    renderer.compile(this.scene, this.camera);
  }
}

export function colorTarget(w: number, h: number, type: TextureDataType = HalfFloatType): WebGLRenderTarget {
  return new WebGLRenderTarget(Math.max(1, Math.round(w)), Math.max(1, Math.round(h)), {
    type, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false, generateMipmaps: false,
  });
}
