import { COMMON } from './common.glsl';

/** Village ember: a camera-facing additive glow with a minimum on-screen size. position.xy is the quad corner. */
export const glowVS = /* glsl */ `
uniform float uPx;varying vec2 vQ;varying float vA;
void main(){vQ=position.xy;vec4 mv=modelViewMatrix*vec4(0.,0.,0.,1.);
  vA=mix(.16,1.,smoothstep(90.,520.,-mv.z));                                              // an ember from afar, only a breath up close
  float half_=max(30.,26.*.5*-mv.z*2./(projectionMatrix[1][1]*uPx));
  mv.xy+=position.xy*half_;mv.z+=12.;gl_Position=projectionMatrix*mv;}
`;
export const glowFS = /* glsl */ `
varying vec2 vQ;varying float vA;
void main(){float r=length(vQ);if(r>1.)discard;float a=(exp(-r*r*9.)*1.1+exp(-r*3.4)*.42)*(1.-r)*vA;
  gl_FragColor=vec4(vec3(.62,.230,.052)*a,1.);
}
`;

/** Points of lamplight: hard little cores that never shrink below a pixel or two. aInst.w < 0 marks a village lamp. */
export const lampVS = /* glsl */ `
attribute vec4 aInst;uniform float uPx,uTime;varying vec2 vQ;varying vec3 vC;
void main(){vQ=position.xy;vec4 mv=viewMatrix*vec4(aInst.xyz,1.);float d=-mv.z,p=abs(aInst.w),px=2.*d/(projectionMatrix[1][1]*uPx);
  float home=step(aInst.w,0.),half_=max(px*(2.3+2.2*p),mix(6.,.9,home));
  float tw=.88+.12*sin(uTime*(2.+3.*fract(aInst.x*.37))+aInst.z);
  vC=mix(vec3(1.,.56,.21),vec3(1.,.50,.15),home)*(home>.5?mix(.55,2.4,smoothstep(60.,420.,d)):4.6*p)*tw*step(1.,d);
  mv.xy+=position.xy*half_;mv.z+=mix(16.,.6,home);gl_Position=projectionMatrix*mv;}
`;
export const lampFS = /* glsl */ `
varying vec2 vQ;varying vec3 vC;
void main(){float r=dot(vQ,vQ);if(r>1.)discard;gl_FragColor=vec4(vC*(exp(-r*7.)-.0009)*1.15,1.);}
`;

/** Spindrift: long thin streaks carried by the wind; alpha arrives per instance. */
export const spindriftVS = /* glsl */ `
attribute vec4 aInst;attribute float aLen;varying vec2 vQ;varying float vA,vG;varying float vS;uniform vec3 uMoon;
void main(){vQ=uv*2.-1.;vA=aInst.w;vS=aLen;
  vec3 wind=normalize(vec3(.83,.05,-.56));vec3 c=aInst.xyz;vec3 V=normalize(cameraPosition-c);
  vec3 side=normalize(cross(wind,V));
  vec3 p=c+wind*position.x*aLen+side*position.y*(aLen>7.?1.5:.10);
  vG=.6+1.5*pow(max(dot(-V,uMoon),0.),2.);
  vec4 mv=viewMatrix*vec4(p,1.);vA*=smoothstep(2.,10.,-mv.z);gl_Position=projectionMatrix*mv;}
`;
export const spindriftFS = /* glsl */ `
varying vec2 vQ;varying float vA,vG,vS;${COMMON}
void main(){float a=(1.-vQ.x*vQ.x)*(1.-abs(vQ.y));
  if(vS>7.)a*=smoothstep(.40,.74,texture2D(uNoise,vec2(vQ.x*.20+vS*3.7,vQ.y*.22+vS)).r)*.75;       // wide veils are torn, thin streaks are not
  a*=a*vA;if(a<.003)discard;
  gl_FragColor=vec4(vec3(.42,.56,.76)*vG,a);
}
`;

/** Personal-best line: aT.x runs across the ribbon, aT.y is the recorded time. */
export const ghostVS = /* glsl */ `
attribute vec2 aT;varying vec2 vT;varying vec3 vP;
void main(){vT=aT;vP=position;gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);}
`;
export const ghostFS = /* glsl */ `
varying vec2 vT;varying vec3 vP;uniform float uSim;
void main(){float d=distance(vP,cameraPosition);
  float edge=1.-smoothstep(.35,1.,abs(vT.x));
  float now=exp(-pow(max(abs(vT.y-uSim),0.)*3.2,2.));
  float a=(.22*edge+.55*now*edge)*(1.-smoothstep(160.,420.,d))*smoothstep(2.,8.,d);if(a<.004)discard;
  gl_FragColor=vec4(mix(vec3(.04,.40,.25),vec3(.35,1.30,.85),now),a);
}
`;
