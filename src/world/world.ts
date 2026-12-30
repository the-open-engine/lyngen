import { Group, Vector3 } from 'three';
import { ResourceScope } from '../core/scope';
import type { SimWorld } from '../physics/types';
import type { Materials } from '../shaders/materials';
import { shared } from '../shaders/uniforms';
import { Ghost } from '../skier/ghost';
import { FAR, FarRange } from '../terrain/farRange';
import { GRID, Heightfield } from '../terrain/heightfield';
import { bakeLighting } from '../terrain/lighting';
import { makeMountain, type Mountain } from '../terrain/mountain';
import { horizonTexture, lightingTexture, TerrainMesh } from '../terrain/terrainMesh';
import { buildFarShore } from './farShore';
import { ObstacleField } from './obstacles';
import { placeProps, shadeProps } from './placement';
import { Props } from './props';
import { addVillageObstacles, layoutVillage, type VillageLayout } from './villageLayout';
import { Village } from './villageMesh';

/** Everything that belongs to one seed. Built whole, activated once, disposed whole. */
export class World {
  readonly group = new Group();
  readonly mountain: Mountain;
  readonly hf: Heightfield;
  readonly obstacles = new ObstacleField();
  readonly layout: VillageLayout;
  readonly terrain: TerrainMesh;
  readonly props: Props;
  readonly village: Village;
  readonly ghost: Ghost;
  readonly sim: SimWorld;
  private scope = new ResourceScope();
  private terr; private hor; private farT; private shore;

  constructor(readonly seed: string, mat: Materials) {
    const { scope } = this;
    try {
      this.mountain = makeMountain(seed);
      this.hf = new Heightfield(this.mountain);
      this.layout = layoutVillage(this.mountain, this.hf);
      addVillageObstacles(this.layout, this.obstacles);
      const placed = placeProps(this.mountain, this.hf, this.obstacles), light = bakeLighting(this.hf);
      shadeProps(placed, light);
      const range = new FarRange(seed), shore = buildFarShore(seed, range, this.layout, mat, scope);
      this.terr = lightingTexture(light, GRID.nx, GRID.nz, scope); this.farT = lightingTexture(range.light(), FAR.w, FAR.h, scope);
      this.hor = horizonTexture(range, new Vector3(this.layout.centre.x, 3, this.layout.shoreZ), scope);
      this.shore = shore.texture;
      this.terrain = new TerrainMesh(this.hf, this.mountain, range, mat, scope);
      this.props = new Props(placed, mat, scope);
      this.village = new Village(this.layout, this.hf, mat, scope);
      this.group.add(this.terrain.group, this.props.group, this.village.group, shore.mesh);
      this.ghost = new Ghost(seed, this.hf, mat, scope, m => this.group.add(m));
      this.sim = { hf: this.hf, mountain: this.mountain, obstacles: this.obstacles, pier: this.layout.apron };
    } catch (e) { scope.dispose(); throw e; }
  }

  /** Points the shared uniforms at this seed's textures and lamps. */
  activate(): void {
    const { centre, lamps } = this.layout;
    shared.uTerr.value = this.terr; shared.uHor.value = this.hor; shared.uFarT.value = this.farT; shared.uShore.value = this.shore;
    shared.uVillage.value.set(centre.x, centre.y, centre.z);
    shared.uL.value.forEach((u, i) => { const l = lamps[i]; if (l) u.set(...l); else u.set(0, 0, 0, 0); });
  }

  dispose(): void { this.group.removeFromParent(); this.scope.dispose(); }
}
