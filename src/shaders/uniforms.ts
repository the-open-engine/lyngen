import { Matrix4, Vector2, Vector3, Vector4, type Texture } from 'three';
import { MOON } from '../terrain/lighting';

const tex = () => ({ value: null as Texture | null });

/** One object per uniform, shared by reference across every material. Update here, visible everywhere. */
export const shared = {
  uTime: { value: 0 },
  uSim: { value: 0 },
  uMoon: { value: new Vector3(...MOON).normalize() },
  uVillage: { value: new Vector3() },
  /** Village lamps: x, y, z, intensity. */
  uL: { value: Array.from({ length: 12 }, () => new Vector4()) },
  uSkMat: { value: new Matrix4() },
  /** Baked detail tiles. */
  uNoise: tex(), uSnowT: tex(), uRockT: tex(), uWaveT: tex(),
  /** Aurora panorama. */
  uAur: tex(),
  /** Per-seed maps: near mountain light, far range light, far horizon, far-shore lamps. */
  uTerr: tex(), uFarT: tex(), uHor: tex(), uShore: tex(),
  uSkSh: tex(),
  /** Mirror image of the shoreline; uMirOn fades it in near the village. */
  uMir: tex(), uMirOn: { value: 0 }, uRes: { value: new Vector2(1280, 720) },
};
