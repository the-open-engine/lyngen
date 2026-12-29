import { COMMON } from './common.glsl';
import { SKY } from './sky.glsl';

export const waterVS = /* glsl */ `
varying vec3 vP;
void main(){vec4 p=modelMatrix*vec4(position,1.);vP=p.xyz;gl_Position=projectionMatrix*viewMatrix*p;}
`;

/** Fjord: analytic reflections of sky, aurora, far range and lamps. */
export const waterFS = /* glsl */ `
#define NL 20
varying vec3 vP;uniform float uTime;uniform vec4 uL[NL];uniform sampler2D uHor;${COMMON}${SKY}
vec2 rip(vec2 p,float t){float e=.35;
  #define W(q) (vn(vec2(q.x*.16,q.y*.55)+vec2(t*.10,t*.33))*1.+vn(mat2(.8,.6,-.6,.8)*q*vec2(.7,1.1)-t*.55)*.20)
  float a=W(p);return vec2(W((p+vec2(e,0)))-a,W((p+vec2(0,e)))-a)/e;}
void main(){
  vec3 V=cameraPosition-vP;float dist=length(V);V/=dist;
  float wind=.35+.65*smoothstep(.35,.7,fbm(vP.xz*vec2(.0016,.0045)+uTime*.002)); // slick/cat's-paw patches (photo 03)
  vec2 s=rip(vP.xz,uTime)*.115*wind*(1.-smoothstep(120.,900.,dist)*.85);
  vec3 N=normalize(vec3(-s.x,1.,-s.y));
  vec3 R=reflect(-V,N);R.y=abs(R.y);
  float F=.02+.98*pow(1.-max(dot(N,V),0.),5.);
  // blur reflections vertically with roughness: 3 taps in elevation
  vec3 rf=vec3(0);for(int i=0;i<3;i++){vec3 d=normalize(R+vec3(0,(float(i)*.09)*(.4+wind),0));
    float az=atan(d.x,-d.z);float hz=texture2D(uHor,vec2(az/6.2832+.5,.5)).r;
    vec3 k=skyFull(d);vec3 mt=mix(vec3(.010,.017,.036),vec3(.055,.085,.140),smoothstep(.3,1.,d.y/max(hz,.001)));
    rf+=mix(mt,k,smoothstep(-.012,.012,d.y-hz));}
  rf/=3.;
  vec3 deep=mix(vec3(.0040,.0100,.0260),vec3(.0110,.0270,.0680),wind);
  vec3 c=mix(deep,rf,clamp(F*1.25+.03,0.,1.));
  // lamp columns: Gaussian slope lobe around the half vector -> naturally long vertical streaks at grazing view
  for(int i=0;i<NL;i++){vec4 l=uL[i];float I=abs(l.w),far=step(l.w,0.);if(I<=0.)continue;     // w<0 marks a far-shore lamp
    vec3 L=l.xyz-vP;float ld=length(L);L/=ld;vec3 H=normalize(L+V);
    vec2 q=-H.xz/H.y-s*2.6;float sg=far>.5?.070:.095;
    vec2 vh=normalize(V.xz);float qa=dot(q,vh),qc=dot(q,vec2(-vh.y,vh.x))*2.2; // squeeze laterally: thin columns
    float a=exp(-(qa*qa+qc*qc)/(2.*sg*sg));
    float fr=.03+.97*pow(1.-max(dot(H,V),0.),5.);
    vec3 col=far>.5?vec3(1.,.60,.24):vec3(1.,.50,.14);
    c+=col*a*fr*I*(far>.5?3.2:260./(260.+ld*ld)*2.6);}
  c=aerial(c,cameraPosition,vP);
  gl_FragColor=vec4(c,1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
