import {
  LinearFilter, LinearMipmapLinearFilter, Mesh, OrthographicCamera, PlaneGeometry, RepeatWrapping, Scene, ShaderMaterial, UnsignedByteType, WebGLRenderTarget, type WebGLRenderer,
} from 'three';
import type { ResourceScope } from '../core/scope';
import { bakeVS, noiseFS, rockFS, snowFS, waveFS } from '../shaders/bake.glsl';
import { shared } from '../shaders/uniforms';

const SIZE = 512;

/** Renders the tileable detail maps every surface shares. Runs once per renderer. */
export function bakeDetail(gl: WebGLRenderer, scope: ResourceScope, aniso: number): void {
  const scene = new Scene(), cam = new OrthographicCamera(-1, 1, 1, -1, 0, 1), plane = new PlaneGeometry(2, 2), quad = new Mesh(plane);
  quad.frustumCulled = false;
  scene.add(quad);
  for (const [slot, fragmentShader] of [[shared.uNoise, noiseFS], [shared.uSnowT, snowFS], [shared.uRockT, rockFS], [shared.uWaveT, waveFS]] as const) {
    const rt = scope.add(new WebGLRenderTarget(SIZE, SIZE, {
      type: UnsignedByteType, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter, generateMipmaps: true, wrapS: RepeatWrapping, wrapT: RepeatWrapping, depthBuffer: false, anisotropy: aniso,
    }));
    const mat = quad.material = new ShaderMaterial({ vertexShader: bakeVS, fragmentShader, depthTest: false, depthWrite: false });
    gl.setRenderTarget(rt); gl.render(scene, cam);
    mat.dispose();
    slot.value = rt.texture;
  }
  gl.setRenderTarget(null);
  plane.dispose();
}
