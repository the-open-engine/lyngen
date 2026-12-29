import { COMMON } from './common.glsl';
import { SKY } from './sky.glsl';

/** Shared by skier, trees, boulders, cabins, pier and boat. */
export const propVS = /* glsl */ `
attribute vec4 aCol;varying vec4 vCol;varying vec3 vP;varying vec3 vN;   // aCol = linear rgb albedo + emissive
#include <common>
#include <skinning_pars_vertex>
void main(){vCol=aCol;
  #include <beginnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  vec4 p=vec4(transformed,1.);vec3 n=objectNormal;
  #ifdef USE_INSTANCING
  p=instanceMatrix*p;n=mat3(instanceMatrix)*n;
  #endif
  p=modelMatrix*p;vP=p.xyz;vN=normalize(mat3(modelMatrix)*n);gl_Position=projectionMatrix*viewMatrix*p;}
`;

/** aCol.a > 0 is emissive; aCol.a < 0 overrides gloss with its magnitude. */
export const propFS = /* glsl */ `
varying vec4 vCol;varying vec3 vP;varying vec3 vN;uniform vec3 uVillage;uniform float uSnow;uniform float uGloss;${COMMON}${SKY}
void main(){float gls=vCol.a<0.?-vCol.a:uGloss;vec3 N=normalize(vN),V=normalize(cameraPosition-vP),H=normalize(V+uMoon);
  vec3 a=vCol.rgb;float cap=uSnow*smoothstep(.35,.75,N.y+(vn(vP.xz*3.)-.5)*.4);a=mix(a,vec3(.62,.70,.80),cap);
  vec3 amb=mix(vec3(.030,.045,.085),vec3(.110,.185,.330),N.y*.5+.5);                    // snow bounce below, sky above
  vec3 aur=texture2D(uAur,vec2(.5,.30)).rgb*max(N.y,0.)*.13;
  float nl=max(dot(N,uMoon),0.);
  vec3 c=a*(amb+aur+vec3(.62,.76,.98)*nl);
  c+=vec3(.40,.52,.72)*pow(1.-max(dot(N,V),0.),3.5)*smoothstep(-.25,.6,dot(N,uMoon))*.55;       // moon rim separates figure from snow
  c+=vec3(.7,.85,1.)*pow(max(dot(N,H),0.),mix(18.,140.,gls))*gls*.6;
  c+=a*vec3(1.15,.48,.125)*exp(-distance(vP,uVillage)/20.);                                   // village warmth
  c=mix(c,vCol.rgb,max(vCol.a,0.));                                                               // emissive windows / lanterns
  gl_FragColor=vec4(aerial(c,cameraPosition,vP),1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
