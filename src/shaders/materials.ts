import { AdditiveBlending, BackSide, DoubleSide, FrontSide, ShaderMaterial } from 'three';
import type { ResourceScope } from '../core/scope';
import { ghostFS, ghostVS, glowFS, glowVS, lampFS, lampVS, spindriftFS, spindriftVS } from './effects.glsl';
import { powderFS, powderVS } from './powder.glsl';
import { propFS, propVS } from './prop.glsl';
import { skyFS, skyVS } from './sky.glsl';
import { terrainFS, terrainVS } from './terrain.glsl';
import { trackFS, trackVS } from './track.glsl';
import { shared } from './uniforms';
import { waterFS, waterVS } from './water.glsl';

export type Materials = ReturnType<typeof createMaterials>;

/** App-lifetime materials. Seeds only swap the values behind the shared uniforms. */
export function createMaterials(scope: ResourceScope) {
  const s = shared;
  const sky = { uAur: s.uAur, uMoon: s.uMoon, uNoise: s.uNoise };
  const terrain = (kind: 0 | 1 | 2) => scope.add(new ShaderMaterial({
    vertexShader: terrainVS, fragmentShader: terrainFS, side: FrontSide, defines: { KIND: kind },
    uniforms: { ...sky, uTerr: s.uTerr, uFarT: s.uFarT, uVillage: s.uVillage, uL: s.uL, uSkSh: s.uSkSh, uSkMat: s.uSkMat, uSnowT: s.uSnowT, uRockT: s.uRockT, uShore: s.uShore, uTime: s.uTime },
  }));
  /** kind: 0 cloth and skis, 1 foliage, 2 timber, 3 stone. */
  const prop = (kind: 0 | 1 | 2 | 3, snow: number, gloss: number, side: typeof FrontSide | typeof DoubleSide = FrontSide) => scope.add(new ShaderMaterial({
    vertexShader: propVS, fragmentShader: propFS, side, defines: { KIND: kind },
    uniforms: { ...sky, uVillage: s.uVillage, uL: s.uL, uSnow: { value: snow }, uGloss: { value: gloss }, uTime: s.uTime, uRockT: s.uRockT, uTerr: s.uTerr },
  }));
  const soft = { transparent: true, depthWrite: false } as const;
  return {
    sky: scope.add(new ShaderMaterial({ vertexShader: skyVS, fragmentShader: skyFS, side: BackSide, depthTest: false, depthWrite: false, uniforms: { ...sky, uTime: s.uTime } })),
    terrain: terrain(0),
    outer: terrain(1),
    far: terrain(2),
    water: scope.add(new ShaderMaterial({ vertexShader: waterVS, fragmentShader: waterFS, uniforms: { ...sky, uTime: s.uTime, uL: s.uL, uHor: s.uHor, uWaveT: s.uWaveT, uShore: s.uShore, uMir: s.uMir, uMirOn: s.uMirOn, uRes: s.uRes } })),
    skier: prop(0, 0, 0.3),
    scarf: prop(0, 0, 0.05, DoubleSide),
    tree: prop(1, 1, 0.05),
    birch: prop(1, 0.55, 0.05),
    stone: prop(3, 1, 0.12),
    village: prop(2, 1, 0.12),
    powder: scope.add(new ShaderMaterial({ vertexShader: powderVS, fragmentShader: powderFS, ...soft, uniforms: { ...sky, uSim: s.uSim } })),
    track: scope.add(new ShaderMaterial({ vertexShader: trackVS, fragmentShader: trackFS, ...soft, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, uniforms: { ...sky, uTerr: s.uTerr, uSnowT: s.uSnowT } })),
    spindrift: scope.add(new ShaderMaterial({ vertexShader: spindriftVS, fragmentShader: spindriftFS, ...soft, side: DoubleSide, uniforms: { ...sky } })),
    glow: scope.add(new ShaderMaterial({ vertexShader: glowVS, fragmentShader: glowFS, ...soft, blending: AdditiveBlending, uniforms: { uPx: { value: 720 } } })),
    lamp: scope.add(new ShaderMaterial({ vertexShader: lampVS, fragmentShader: lampFS, ...soft, blending: AdditiveBlending, uniforms: { uPx: { value: 720 }, uTime: s.uTime } })),
    ghost: scope.add(new ShaderMaterial({ vertexShader: ghostVS, fragmentShader: ghostFS, ...soft, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5, uniforms: { uSim: s.uSim } })),
  };
}
