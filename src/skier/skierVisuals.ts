import type { Scene } from 'three';
import type { ResourceScope } from '../core/scope';
import type { Materials } from '../shaders/materials';
import { SkierPose } from './pose';
import { Powder } from './powder';
import { SkierRig } from './rig';
import { SKIER_LAYER, SkierShadow } from './shadow';
import { Tracks } from './tracks';

export { type PoseContext } from './pose';

/** Bundles the skier rig, pose solver, shadow pass, snow tracks and powder spray. */
export class SkierVisuals {
  readonly rig: SkierRig;
  readonly pose: SkierPose;
  readonly shadow: SkierShadow;
  readonly tracks: Tracks;
  readonly powder: Powder;

  constructor(mat: Materials, scope: ResourceScope, scene: Scene) {
    this.shadow = new SkierShadow(scope);
    this.rig = new SkierRig(mat.skier, scope);
    this.pose = new SkierPose(this.rig);
    this.rig.mesh.layers.enable(SKIER_LAYER);
    this.tracks = new Tracks(mat, scope);
    this.powder = new Powder(mat, scope);
    scene.add(this.rig.root, this.tracks.mesh, this.powder.mesh);
  }
}
