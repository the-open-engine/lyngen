import { COMMON } from './common.glsl';

/** Ribbon vertex stage. */
export const trackVS = /* glsl */ `
attribute vec3 aT;                                  // x across [-1,1], y along (m), z carve depth 0..1
varying vec3 vT;varying vec3 vP;void main(){vT=aT;vP=position;gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);}
`;

/** Shaded groove with a lit wall and berm. */
export const trackFS = /* glsl */ `
varying vec3 vT;varying vec3 vP;uniform vec3 uMoon;${COMMON}
void main(){float x=vT.x+(vn(vec2(vT.y*3.,vT.x*2.))-.5)*.25;float ax=abs(x);
  float groove=smoothstep(.72,.45,ax),berm=smoothstep(.55,.74,ax)*smoothstep(1.,.80,ax);
  float side=x*sign(-uMoon.x);                                                           // moon-facing wall is lit
  vec3 c=mix(vec3(.018,.036,.098),vec3(.13,.20,.36),smoothstep(-.5,.7,side));
  c=mix(c,vec3(.36,.47,.64),berm);
  float a=max(groove*mix(.45,.92,vT.z),berm*.6*vT.z);
  a*=1.-smoothstep(140.,320.,distance(vP,cameraPosition));if(a<.01)discard;
  gl_FragColor=vec4(c,a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
