import { COMMON } from './common.glsl';
import { SKY } from './sky.glsl';

/**
 * Ballistics are solved on the GPU from spawn data and uSim. Two species share one draw: soft billows that hang and
 * tear apart, and (negative life) heavy crystals that fly flat and fall fast.
 */
export const powderVS = /* glsl */ `
attribute vec4 aPos;attribute vec4 aVel;            // xyz + birth time ; xyz + life
uniform float uSim;uniform vec3 uMoon;varying vec2 vQ,vM,vO;varying float vA,vG,vK,vC;
void main(){
  vC=step(aVel.w,0.);float life=abs(aVel.w),a=uSim-aPos.w,k=clamp(a/life,0.,1.),id=fract(aPos.w*91.7+aPos.x*7.3);vQ=position.xy*2.;vK=k;vO=vec2(id*7.,fract(id*13.7)*5.);
  vM=normalize((viewMatrix*vec4(uMoon,0.)).xy+vec2(0.,.45));
  vA=(a<0.||a>life)?0.:mix(smoothstep(0.,.05,k)*pow(1.-k,1.6),1.-k*k,vC);
  float dr=mix(2.3,.75,vC);vec3 p=aPos.xyz+aVel.xyz*(1.-exp(-dr*a))/dr+vec3(.83,.10,-.56)*mix(1.5,.4,vC)*a*a*.5;       // drag, then the wind takes it
  p.y-=mix(.62,3.6,vC)*a*a;
  float size=mix(mix(.22,1.75,pow(k,.55))*(.55+.9*id),.008+.015*id,vC);
  vec4 mv=viewMatrix*vec4(p,1.);if(vC>.5)size=max(size,-mv.z*.0030);vec3 V=normalize(p-cameraPosition);
  float back=max(dot(V,uMoon),0.);vG=.80+1.7*back*back;                                       // forward scatter = backlit glow
  vA*=smoothstep(1.0,4.2,-mv.z);
  vec2 q=position.xy;float s=sin(id*6.28+a*(id-.5)*1.6),c=cos(id*6.28+a*(id-.5)*1.6);if(vC<.5)q=mat2(c,s,-s,c)*q;
  vM=vC<.5?vec2(c*vM.x-s*vM.y,s*vM.x+c*vM.y):vM;
  mv.xy+=q*size*step(.0001,vA);gl_Position=projectionMatrix*mv;
  // Depth is tested as if the puff sat a little nearer, so round dabs never slice into the slope.
  vec4 nz=projectionMatrix*vec4(mv.xy,min(mv.z+min(size*2.4,1.8),-.5),1.);gl_Position.z=nz.z/nz.w*gl_Position.w;}
`;

/** Each billow is a small lit cloud whose edge is eaten away by noise as it ages. */
export const powderFS = /* glsl */ `
varying vec2 vQ,vM,vO;varying float vA,vG,vK,vC;${COMMON}${SKY}
void main(){float r=dot(vQ,vQ);if(r>1.)discard;
  if(vC>.5){gl_FragColor=vec4(vec3(.80,.95,1.10)*vG*1.25,(1.-r)*vA);return;}
  vec2 u=vQ*.060+vO;float n=mix(texture2D(uNoise,u).r,texture2D(uNoise,u*1.7+.3).b,.38),n2=mix(texture2D(uNoise,u+vM*.022).r,texture2D(uNoise,u*1.7+.3+vM*.03).b,.38);
  float dens=smoothstep(.0,1.,(1.-r)*1.25-(1.-n)*mix(.55,1.35,vK)+.18);
  float a=dens*vA*.52;if(a<.004)discard;
  float l=clamp(.52+.46*dot(vQ,vM)+(n-n2)*2.2,0.,1.);                                           // moon side bright, belly cobalt
  vec3 c=mix(vec3(.050,.105,.260),vec3(.62,.80,1.02),l*l*(3.-2.*l))*vG+vec3(.34,.50,.70)*(1.-dens)*l*vG*.5;
  gl_FragColor=vec4(c,a);
}
`;
