import { Matrix4, Vector3, Vector4, type Texture } from 'three';
import { MOON } from '../terrain/lighting';

/** One object per uniform, shared by reference across every material. Update here, visible everywhere. */
export const shared = {
  uTime: { value: 0 },
  uSim: { value: 0 },
  uAur: { value: null as Texture | null },
  uMoon: { value: new Vector3(...MOON).normalize() },
  uVillage: { value: new Vector3() },
  uL: { value: Array.from({ length: 20 }, () => new Vector4()) },
  uTerr: { value: null as Texture | null },
  uHor: { value: null as Texture | null },
  uSkSh: { value: null as Texture | null },
  uSkMat: { value: new Matrix4() },
};
