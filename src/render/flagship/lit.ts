import { MeshPhysicalMaterial, ShaderChunk, type MeshPhysicalMaterialParameters, type MeshStandardMaterial } from 'three';
import { LIGHT, SKY } from '../../shaders/common.ts';
import type { Uniforms } from './Lighting.ts';

const LIGHTS = ShaderChunk.lights_fragment_begin.replace(
  'getDirectionalLightInfo( directionalLight, directLight );',
  'getDirectionalLightInfo( directionalLight, directLight );\n\t\tdirectLight.color *= lyMoon;',
);

/**
 * Joins a stock PBR material to the world: cascaded and baked moon shadows, headlamp, lamplight and height fog.
 * Use it for anything built from ordinary three.js meshes, such as the skier.
 */
export function joinWorld<M extends MeshStandardMaterial>(m: M, globals: Uniforms): M {
  m.fog = false;
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, globals);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLyWp;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvLyWp = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vLyWp;\n${SKY}${LIGHT}`)
      .replace('#include <lights_fragment_begin>', `
        vec3 lyN = inverseTransformDirection(normal, viewMatrix);
        vec2 lyUv = gridUv(vec2(vLyWp.x, -vLyWp.z));
        float lyMoon = min(smoothstep(0.02, 0.98, texture(tNearA, lyUv).z), castShadow(vLyWp, lyN, 1.0));
        ${LIGHTS}`)
      .replace('#include <opaque_fragment>', `
        float lyWarm = texture(tNearB, lyUv).b;
        // Snow all around bounces cold light up from below.
        outgoingLight += diffuseColor.rgb * (ambient(lyN) * 0.55 + uMoonCol * lyMoon * 0.10 * (0.6 - 0.4 * lyN.y));
        outgoingLight += diffuseColor.rgb * WARM * lyWarm * lyWarm * 0.9;
        // Moon rim: the back-lit edge that keeps the figure clear of the snow.
        vec3 lyV = normalize(uCam - vLyWp);
        float lyRim = pow(1.0 - sat(dot(lyN, lyV)), 3.0) * max(dot(-lyV, uMoon) * 0.6 + 0.4, 0.0) * smoothstep(-0.2, 0.5, dot(lyN, uMoon));
        outgoingLight += uMoonCol * lyMoon * lyRim * 0.55 * (0.35 + diffuseColor.rgb);
        outgoingLight = applyFog(outgoingLight, vLyWp);
        #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'lyngen-lit';
  return m;
}

export function litMaterial(globals: Uniforms, p: MeshPhysicalMaterialParameters): MeshPhysicalMaterial {
  return joinWorld(new MeshPhysicalMaterial(p), globals);
}
