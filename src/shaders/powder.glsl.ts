/** Ballistics are solved on the GPU from spawn data and uSim. */
export const powderVS = /* glsl */ `
attribute vec4 aPos;attribute vec4 aVel;            // xyz + birth time ; xyz + life
uniform float uSim;uniform vec3 uMoon;varying vec2 vQ;varying float vA;varying float vG;varying vec2 vM;
void main(){
  vM=normalize((viewMatrix*vec4(uMoon,0.)).xy+vec2(0.,.55));float a=uSim-aPos.w,k=clamp(a/aVel.w,0.,1.);vQ=position.xy;
  vA=(a<0.||a>aVel.w)?0.:smoothstep(0.,.02,k)*(1.-k)*(1.-k);                                // fades again near the lens
  float dr=1.9;vec3 p=aPos.xyz+aVel.xyz*(1.-exp(-dr*a))/dr+vec3(.83,.0,-.56)*1.4*a*a*.5;   // drag + wind
  p.y-=.9*a*a;                                                                          // powder floats: ~0.18 g
  float size=mix(.24,1.15,sqrt(k))*(.6+.8*fract(aPos.w*91.7));
  vec4 mv=viewMatrix*vec4(p,1.);vec3 V=normalize(p-cameraPosition);
  vG=.85+1.5*pow(max(dot(V,uMoon),0.),3.);                                               // forward scatter = backlit glow
  vA*=smoothstep(1.2,4.5,-mv.z);mv.xy+=position.xy*size*step(.0001,vA);gl_Position=projectionMatrix*mv;
  // Depth is tested as if the puff sat a little nearer, so round dabs never slice into the slope.
  vec4 nz=projectionMatrix*vec4(mv.xy,min(mv.z+min(size*2.4,1.8),-.5),1.);gl_Position.z=nz.z/nz.w*gl_Position.w;}
`;

/** Soft gouache dab. */
export const powderFS = /* glsl */ `
varying vec2 vQ;varying float vA;varying float vG;varying vec2 vM;
void main(){float r=dot(vQ,vQ)*4.;if(r>1.)discard;float a=smoothstep(1.,.25,r)*vA*.50;
  // Each dab is shaded like a small cloud: lit toward the moon, blue underneath, so it reads on bright and dark snow.
  float l=smoothstep(-.75,.85,dot(vQ*2.,vM));
  gl_FragColor=vec4(mix(vec3(.105,.175,.330),vec3(.50,.62,.80),l)*vG,a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
