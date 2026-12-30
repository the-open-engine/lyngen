import { HalfFloatType, LinearFilter, Matrix4, PerspectiveCamera, Plane, Vector3, Vector4, WebGLRenderTarget, type Object3D, type Scene, type WebGLRenderer } from 'three';
import { smooth } from '../core/math';
import type { ResourceScope } from '../core/scope';
import { shared } from '../shaders/uniforms';
import type { TerrainMesh } from '../terrain/terrainMesh';

/** Real mirror image of the village on the fjord. It exists only while the shoreline is close enough to matter. */
export class Mirror {
  private cam = new PerspectiveCamera();
  private rt: WebGLRenderTarget;
  private x = new Vector3(); private y = new Vector3(); private z = new Vector3();
  private plane = new Plane(); private clip = new Vector4(); private q = new Vector4();
  private inv = new Matrix4();

  constructor(scope: ResourceScope) {
    this.rt = scope.add(new WebGLRenderTarget(4, 4, { type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter }));
    shared.uMir.value = this.rt.texture;
    this.cam.matrixAutoUpdate = false;
  }

  resize(w: number, h: number): void { this.rt.setSize(Math.max(2, w >> 1), Math.max(2, h >> 1)); shared.uRes.value.set(w, h); }

  /** 0..1: how much of the reflection comes from this pass at a camera position. */
  weight(p: Vector3, village: Vector3): number { return smooth(48, 22, p.y) * smooth(420, 260, Math.hypot(p.x - village.x, p.z - village.z)); }

  render(gl: WebGLRenderer, scene: Scene, main: PerspectiveCamera, village: Vector3, hide: Object3D[], terrain: TerrainMesh): void {
    const p = main.position, on = shared.uMirOn.value = this.weight(p, village);
    if (on <= 0.001) return;
    const { cam, x, y, z } = this;
    main.matrixWorld.extractBasis(x, y, z);
    x.y = -x.y; y.y = -y.y; z.y = -z.y; x.negate();                       // flipped in x so the basis stays right-handed; the shader flips it back
    cam.matrixWorld.makeBasis(x, y, z).setPosition(p.x, -p.y, p.z);
    cam.position.set(p.x, -p.y, p.z);
    cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
    cam.projectionMatrix.copy(main.projectionMatrix);
    // Oblique near plane at the waterline: nothing below the surface leaks into the reflection.
    this.plane.setComponents(0, 1, 0, -0.02).applyMatrix4(cam.matrixWorldInverse);
    const { clip, q } = this, e = cam.projectionMatrix.elements;
    clip.set(this.plane.normal.x, this.plane.normal.y, this.plane.normal.z, this.plane.constant);
    q.set((Math.sign(clip.x) + e[8]) / e[0], (Math.sign(clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
    clip.multiplyScalar(2 / clip.dot(q));
    e[2] = clip.x; e[6] = clip.y; e[10] = clip.z + 1; e[14] = clip.w;
    cam.projectionMatrixInverse.copy(this.inv.copy(cam.projectionMatrix).invert());
    cam.matrixWorldAutoUpdate = false;
    const was = hide.map(o => o.visible);
    for (const o of hide) o.visible = false;
    terrain.mirror(cam);
    gl.setRenderTarget(this.rt); gl.render(scene, cam); gl.setRenderTarget(null);
    terrain.update(main);
    hide.forEach((o, i) => { o.visible = was[i]; });
  }
}
