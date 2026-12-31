import {
  Color, DepthTexture, LessEqualCompare, LinearFilter, Matrix4, MeshBasicMaterial, NearestFilter, OrthographicCamera, Scene, ShaderMaterial, UnsignedIntType,
  Vector3, Vector4, WebGLRenderTarget, type IUniform, type Object3D, type ShaderMaterialParameters, type Texture, type WebGLRenderer,
} from 'three';
import type { Disposer } from '../../core/Disposer.ts';
import { MOON_AZ, MOON_EL } from '../../world/LightBake.ts';

export const MOON = new Vector3(-Math.sin(MOON_AZ) * Math.cos(MOON_EL), Math.sin(MOON_EL), -Math.cos(MOON_AZ) * Math.cos(MOON_EL));
export const MOON_COLOR = new Color(0.70, 0.86, 1.16);

export type Uniforms = Record<string, IUniform>;

/** Objects on this layer are redrawn into the shadow cascades (the skier; props have their own casters). */
export const CAST_LAYER = 2;
/** Objects on this layer appear in the fjord's planar reflection. */
export const MIRROR_LAYER = 3;

/** One set of uniform objects shared by reference between every world material. */
export function makeGlobals(noise: Texture): Uniforms {
  return {
    uMoon: { value: MOON }, uMoonCol: { value: new Vector3(MOON_COLOR.r, MOON_COLOR.g, MOON_COLOR.b).multiplyScalar(1.02) },
    uTime: { value: 0 }, uFlow: { value: 0 }, tNoise: { value: noise }, uCam: { value: new Vector3() }, uFull: { value: 1 },
    uAurora: { value: new Vector3() },
    tC0: { value: null }, tC1: { value: null }, tC2: { value: null },
    uCM0: { value: new Matrix4() }, uCM1: { value: new Matrix4() }, uCM2: { value: new Matrix4() }, uTexel: { value: new Vector3() },
    tNearA: { value: null }, tNearB: { value: null }, uLampPos: { value: new Vector4() }, uLampDir: { value: new Vector3(0, 0, -1) },
  };
}

export function worldMaterial(globals: Uniforms, own: Uniforms, params: ShaderMaterialParameters): ShaderMaterial {
  return new ShaderMaterial({ ...params, uniforms: { ...globals, ...own } });
}

interface Cascade { radius: number; ahead: number; every: number; softEvery: number; size: number; target: WebGLRenderTarget; cam: OrthographicCamera }

const BIAS = new Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);

/** Three nested moon-shadow cascades: 13 m of crisp skier detail, 62 m of props, 270 m of forest and crags. */
export class Cascades {
  /** Props and trees with their own depth materials. */
  readonly casters = new Scene();
  private readonly levels: Cascade[] = [];
  private readonly globals: Uniforms;
  private readonly flat: MeshBasicMaterial;
  private frame = 0;
  private readonly c = new Vector3();
  private readonly right = new Vector3();
  private readonly up = new Vector3();

  constructor(globals: Uniforms, d: Disposer) {
    this.globals = globals;
    this.casters.matrixWorldAutoUpdate = true;
    this.flat = d.add(new MeshBasicMaterial({ colorWrite: false }));
    const spec: [number, number, number, number][] = [[13, 5.5, 1, 1], [62, 46, 2, 3], [270, 215, 4, 8]];
    for (const [radius, ahead, every, softEvery] of spec) {
      const cam = new OrthographicCamera(-radius, radius, radius, -radius, 1, radius * 3.6 + 160);
      this.levels.push({ radius, ahead, every, softEvery, size: 0, target: this.makeTarget(4), cam });
    }
    d.defer(() => this.levels.forEach(l => { l.target.depthTexture?.dispose(); l.target.dispose(); }));
  }

  private makeTarget(size: number): WebGLRenderTarget {
    const t = new WebGLRenderTarget(size, size, { minFilter: NearestFilter, magFilter: NearestFilter, generateMipmaps: false });
    const depth = new DepthTexture(size, size, UnsignedIntType);
    depth.compareFunction = LessEqualCompare;
    depth.minFilter = depth.magFilter = LinearFilter;
    t.depthTexture = depth;
    return t;
  }

  /** The widest cascade refreshes rarely and spans half a kilometre, so it always gets the full map. */
  setSize(base: number): void {
    if (this.levels[0].size === base) return;
    this.levels.forEach((l, i) => {
      const size = i === 2 ? 2048 : base;
      l.target.depthTexture?.dispose();
      l.target.dispose();
      l.target = this.makeTarget(size);
      l.size = size;
      this.globals[`tC${i}`].value = l.target.depthTexture;
      (this.globals.uTexel.value as Vector3).setComponent(i, (l.radius * 2) / size);
    });
    this.frame = 0;
  }

  /**
   * Re-renders the cascades that are due. `all` forces every one, for stills and cuts. `skierNear` says the skier and their
   * whole shadow lie inside the first cascade, so the second need not draw them again.
   */
  render(renderer: WebGLRenderer, scene: Scene, eye: Vector3, dir: Vector3, full: boolean, all: boolean, skierNear: boolean, cull: (center: Vector3, radius: number, level: number) => void): void {
    this.levels.forEach((l, i) => {
      if (!all && this.frame > 0 && (this.frame + i) % (full ? l.every : l.softEvery) !== 0) return;
      const c = this.c.copy(eye).addScaledVector(dir, l.ahead);
      // Snap to whole texels in light space so edges never crawl.
      const texel = (l.radius * 2) / l.size;
      this.right.set(0, 1, 0).cross(MOON).normalize();
      this.up.crossVectors(MOON, this.right);
      const r = c.dot(this.right);
      const u = c.dot(this.up);
      c.addScaledVector(this.right, Math.round(r / texel) * texel - r).addScaledVector(this.up, Math.round(u / texel) * texel - u);
      l.cam.position.copy(c).addScaledVector(MOON, l.radius * 1.8 + 80);
      l.cam.up.copy(this.up);
      l.cam.lookAt(c);
      l.cam.updateMatrixWorld();
      l.cam.updateProjectionMatrix();
      (this.globals[`uCM${i}`].value as Matrix4).multiplyMatrices(BIAS, l.cam.projectionMatrix).multiply(l.cam.matrixWorldInverse);
      cull(c, l.radius, i);
      renderer.setRenderTarget(l.target);
      // Two caster passes share one depth map, so it is cleared here once and never between them.
      const auto = renderer.autoClear;
      renderer.autoClear = false;
      renderer.clear();
      renderer.render(this.casters, l.cam);
      if (i === 0 || (i === 1 && !skierNear)) {
        l.cam.layers.set(CAST_LAYER);
        scene.overrideMaterial = this.flat;
        renderer.render(scene, l.cam);
        scene.overrideMaterial = null;
        l.cam.layers.set(0);
      }
      renderer.autoClear = auto;
    });
    this.frame++;
  }

  /** Call after a camera cut so no cascade shows the old place. */
  reset(): void {
    this.frame = 0;
  }
}

export function castOnLayer(root: Object3D): void {
  root.traverse(o => { if (o.castShadow) o.layers.enable(CAST_LAYER); });
}
