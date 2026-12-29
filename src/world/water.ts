import { Mesh, PlaneGeometry } from 'three';
import type { ResourceScope } from '../core/scope';
import type { Materials } from '../shaders/materials';

/** The fjord: one flat plane from the shoreline to beneath the far range. */
export function buildWater(mat: Materials, scope: ResourceScope): Mesh {
  const g = scope.add(new PlaneGeometry(18000, 8200, 24, 16).rotateX(-Math.PI / 2).translate(0, 0, -1300 - 4100));
  const mesh = new Mesh(g, mat.water);
  mesh.matrixAutoUpdate = false;
  return mesh;
}
