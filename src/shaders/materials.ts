import { AdditiveBlending, BackSide, DoubleSide, FrontSide, ShaderMaterial } from 'three';
import type { ResourceScope } from '../core/scope';
import { powderFS, powderVS } from './powder.glsl';
import { propFS, propVS } from './prop.glsl';
import { skyFS, skyVS } from './sky.glsl';
import { terrainFS, terrainVS } from './terrain.glsl';
import { trackFS, trackVS } from './track.glsl';
import { shared } from './uniforms';
import { waterFS, waterVS } from './water.glsl';
import { ghostFS, ghostVS, glowFS, glowVS, spindriftFS, spindriftVS } from './effects.glsl';

export type Materials = ReturnType<typeof createMaterials>;

/** App-lifetime materials. Seeds only swap the values behind the shared uniforms. */
export function createMaterials(scope: ResourceScope) {
  const s = shared;
  const sky = { uAur: s.uAur, uMoon: s.uMoon };
  const terrain = (far: number) => scope.add(new ShaderMaterial({
    vertexShader: terrainVS, fragmentShader: terrainFS, side: FrontSide,
    uniforms: { ...sky, uTerr: s.uTerr, uVillage: s.uVillage, uL: s.uL, uSkSh: s.uSkSh, uSkMat: s.uSkMat, uFar: { value: far } },
  }));
  const prop = (snow: number, gloss: number, side: typeof FrontSide | typeof DoubleSide = FrontSide) => scope.add(new ShaderMaterial({
    vertexShader: propVS, fragmentShader: propFS, side,
    uniforms: { ...sky, uVillage: s.uVillage, uSnow: { value: snow }, uGloss: { value: gloss } },
  }));
  const soft = { transparent: true, depthWrite: false } as const;
  return {
    sky: scope.add(new ShaderMaterial({ vertexShader: skyVS, fragmentShader: skyFS, side: BackSide, depthTest: false, depthWrite: false, uniforms: sky })),
    terrain: terrain(0),
    far: terrain(1),
    water: scope.add(new ShaderMaterial({ vertexShader: waterVS, fragmentShader: waterFS, uniforms: { ...sky, uTime: s.uTime, uL: s.uL, uHor: s.uHor } })),
    skier: prop(0, 0.3),
    tree: prop(1, 0.05),
    birch: prop(0.55, 0.05),
    village: prop(1, 0.12),
    powder: scope.add(new ShaderMaterial({ vertexShader: powderVS, fragmentShader: powderFS, ...soft, uniforms: { uSim: s.uSim, uMoon: s.uMoon } })),
    track: scope.add(new ShaderMaterial({ vertexShader: trackVS, fragmentShader: trackFS, ...soft, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, uniforms: { uMoon: s.uMoon } })),
    spindrift: scope.add(new ShaderMaterial({ vertexShader: spindriftVS, fragmentShader: spindriftFS, ...soft, side: DoubleSide, uniforms: { uMoon: s.uMoon } })),
    glow: scope.add(new ShaderMaterial({ vertexShader: glowVS, fragmentShader: glowFS, ...soft, blending: AdditiveBlending, uniforms: { uPx: { value: 720 } } })),
    ghost: scope.add(new ShaderMaterial({ vertexShader: ghostVS, fragmentShader: ghostFS, ...soft, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5, uniforms: { uSim: s.uSim } })),
  };
}
