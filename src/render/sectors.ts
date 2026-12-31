import * as THREE from 'three';

export const SECTORS = 10;

export const sectorOf = (dx: number, dz: number): number =>
  Math.min(SECTORS - 1, Math.floor(((Math.atan2(dx, -dz) / (Math.PI * 2) + 1.5) % 1) * SECTORS));

/** One mesh per compass sector over shared vertex buffers, so nothing behind the lens is ever submitted. */
export function sectorMeshes(shared: THREE.BufferGeometry, lists: readonly number[][], material: THREE.Material, order: number): THREE.Mesh[] {
  return lists.map((list, k) => {
    const g = new THREE.BufferGeometry();
    for (const [name, attr] of Object.entries(shared.attributes)) g.setAttribute(name, attr);
    g.setIndex(list);
    const m = new THREE.Mesh(g, material);
    m.frustumCulled = false;
    m.renderOrder = order;
    m.userData.sector = k;
    return m;
  });
}

/** Hides sectors outside the horizontal field of view, with `margin` radians to spare. */
export function cullSectors(meshes: readonly THREE.Mesh[], camera: THREE.PerspectiveCamera, margin: number): void {
  const e = camera.matrixWorld.elements;
  const yaw = Math.atan2(-e[8], e[10]);
  const steep = Math.abs(e[9]);
  const half = Math.atan(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect) + margin + steep * 0.5;
  const wide = Math.PI / SECTORS;
  for (const m of meshes) {
    const mid = (((m.userData.sector as number) + 0.5) / SECTORS - 0.5) * Math.PI * 2;
    let d = Math.abs(mid - yaw) % (Math.PI * 2);
    if (d > Math.PI) d = Math.PI * 2 - d;
    m.visible = steep > 0.72 || d < half + wide;
  }
}
