/** Village ember: a camera-facing additive glow with a minimum on-screen size. position.xy is the quad corner. */
export const glowVS = /* glsl */ `
uniform float uPx;varying vec2 vQ;varying float vA;
void main(){vQ=position.xy;vec4 mv=modelViewMatrix*vec4(0.,0.,0.,1.);
  vA=mix(.12,1.,smoothstep(90.,520.,-mv.z));                                              // an ember from afar, only a breath up close
  float half_=max(17.,18.*.5*-mv.z*2./(projectionMatrix[1][1]*uPx));
  mv.xy+=position.xy*half_;mv.z+=12.;gl_Position=projectionMatrix*mv;}
`;
export const glowFS = /* glsl */ `
varying vec2 vQ;varying float vA;
void main(){float r=length(vQ);if(r>1.)discard;float a=exp(-r*r*5.)*(1.-r)*vA;
  gl_FragColor=vec4(vec3(.42,.17,.045)*a,1.);
  #include <colorspace_fragment>
}
`;

/** Spindrift: long thin streaks carried by the wind; alpha arrives per instance. */
export const spindriftVS = /* glsl */ `
attribute vec4 aInst;attribute float aLen;varying vec2 vQ;varying float vA;
void main(){vQ=uv*2.-1.;vA=aInst.w;
  vec3 wind=vec3(.83,.0,-.56);vec3 c=aInst.xyz;vec3 V=normalize(cameraPosition-c);
  vec3 side=normalize(cross(wind,V));
  vec3 p=c+wind*position.x*aLen+side*position.y*.16;
  vec4 mv=viewMatrix*vec4(p,1.);vA*=smoothstep(2.,9.,-mv.z);gl_Position=projectionMatrix*mv;}
`;
export const spindriftFS = /* glsl */ `
varying vec2 vQ;varying float vA;
void main(){float a=(1.-vQ.x*vQ.x)*(1.-abs(vQ.y));a*=a*vA;if(a<.003)discard;
  gl_FragColor=vec4(vec3(.46,.58,.76),a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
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
  gl_FragColor=vec4(mix(vec3(.05,.42,.27),vec3(.30,.85,.62),now),a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
