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

const AURORA_W = 2048;
const AURORA_H = 256;
const STEPS = 720;
const CURTAINS = 3;

/** Hem and crown vertices along every curtain, repeated either side of the panorama seam. */
function curtainGeometry(): THREE.BufferGeometry {
  const strip: number[] = [];
  const idx: number[] = [];
  for (let k = 0; k < CURTAINS; k++) {
    for (const wrap of [-1, 0, 1]) {
      const base = strip.length / 4;
      for (let i = 0; i <= STEPS; i++) for (const y of [0, 1]) strip.push(i / STEPS, y, k, wrap);
      for (let i = 0; i < STEPS; i++) {
        const a = base + i * 2;
        idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array((strip.length / 4) * 3), 3));
  g.setAttribute('strip', new THREE.Float32BufferAttribute(strip, 4));
  g.setIndex(idx);
  return g;
}

/** One HDR panorama of the curtains, read by sky, water and snow alike. */
export class Aurora {
  readonly target: THREE.WebGLRenderTarget;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.Camera();
  private readonly clock = { value: 0 };
  private readonly phase = { value: new THREE.Vector4() };

  constructor(globals: GlobalUniforms) {
    this.target = new THREE.WebGLRenderTarget(AURORA_W, AURORA_H, {
      type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping,
    });
    const mat = new THREE.ShaderMaterial({ vertexShader: AURORA_VERT, fragmentShader: AURORA_FRAG, depthTest: false, depthWrite: false,
      side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    });
    mat.uniforms = { uNoise: globals.uNoise, uClock: this.clock, uPhase: this.phase, uSize: { value: new THREE.Vector2(AURORA_W, AURORA_H) } };
    const m = new THREE.Mesh(curtainGeometry(), mat);
    m.frustumCulled = false;
    this.scene.add(m);
    globals.uAurora.value = this.target.texture;
  }

  /** `side` is where the fjord opens: the main curtain sinks toward it. */
  setPhase(p: number, side: number): void {
    this.phase.value.set(p, side, 0, 0);
  }

  render(renderer: THREE.WebGLRenderer, clock: number): void {
    this.clock.value = clock;
    renderer.setRenderTarget(this.target);
    renderer.clear(true, false, false);
    renderer.render(this.scene, this.camera);
  }
}

export class Water {
  readonly mesh: THREE.Mesh;
  private readonly mirror: { value: THREE.Texture | null } = { value: null };

  constructor(globals: GlobalUniforms, streaks: THREE.Vector4[]) {
    const g = new THREE.PlaneGeometry(26000, 26000);
    g.rotateX(-Math.PI / 2);
    const mat = worldMaterial(globals, WATER_VERT, WATER_FRAG, { uMirror: this.mirror, uWindows: { value: streaks } });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.position.set(0, 0, -5000);
    this.mesh.updateMatrixWorld();
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
  }

  setMirror(tex: THREE.Texture): void {
    this.mirror.value = tex;
  }
}
