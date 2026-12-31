import * as THREE from 'three';
import { worldMaterial, type GlobalUniforms } from '../render/globals.ts';
import { AURORA_FRAG, AURORA_VERT, SKY_FRAG, SKY_VERT } from '../shaders/sky.glsl.ts';
import { WATER_FRAG, WATER_VERT } from '../shaders/water.glsl.ts';

export function fullscreenTriangle(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  return g;
}

export class Sky {
  readonly mesh: THREE.Mesh;
  private readonly invProj = { value: new THREE.Matrix4() };
  private readonly invView = { value: new THREE.Matrix4() };

  constructor(globals: GlobalUniforms) {
    const mat = worldMaterial(globals, SKY_VERT, SKY_FRAG, { uInvProj: this.invProj, uInvView: this.invView }, { depthWrite: false });
    this.mesh = new THREE.Mesh(fullscreenTriangle(), mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 8;
  }

  update(camera: THREE.PerspectiveCamera): void {
    this.invProj.value.copy(camera.projectionMatrixInverse);
    this.invView.value.copy(camera.matrixWorld);
  }
}

/** One 512×256 HDR panorama of the curtains, read by sky, water and snow alike. */
export class Aurora {
  readonly target: THREE.WebGLRenderTarget;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.Camera();
  private readonly clock = { value: 0 };
  private readonly phase = { value: new THREE.Vector4() };

  constructor(globals: GlobalUniforms) {
    this.target = new THREE.WebGLRenderTarget(512, 256, {
      type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping,
    });
    const mat = new THREE.ShaderMaterial({ vertexShader: AURORA_VERT, fragmentShader: AURORA_FRAG, depthTest: false, depthWrite: false });
    mat.uniforms = { uNoise: globals.uNoise, uClock: this.clock, uPhase: this.phase };
    const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2, 512, 1), mat);
    m.frustumCulled = false;
    this.scene.add(m);
    globals.uAurora.value = this.target.texture;
  }

  setPhase(p: number): void {
    this.phase.value.x = p;
  }

  render(renderer: THREE.WebGLRenderer, clock: number): void {
    this.clock.value = clock;
    renderer.setRenderTarget(this.target);
    renderer.render(this.scene, this.camera);
  }
}

export class Water {
  readonly mesh: THREE.Mesh;
  private readonly skyline: { value: THREE.Texture | null } = { value: null };

  constructor(globals: GlobalUniforms, streaks: THREE.Vector4[]) {
    const g = new THREE.PlaneGeometry(26000, 26000);
    g.rotateX(-Math.PI / 2);
    const mat = worldMaterial(globals, WATER_VERT, WATER_FRAG, { uSkyline: this.skyline, uWindows: { value: streaks } });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.position.set(0, 0, -5000);
    this.mesh.updateMatrixWorld();
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
  }

  setSkyline(tex: THREE.Texture): void {
    this.skyline.value = tex;
  }
}
