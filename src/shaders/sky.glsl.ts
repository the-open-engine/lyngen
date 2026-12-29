import { COMMON } from './common.glsl';

/** Sky gradient, aurora lookup and aerial haze. Included by every lit material. */
export const SKY = /* glsl */ `
const float AZ=3.14159, EL=1.31; // full circle, 0..75deg
vec2 aurUv(vec3 d){return vec2(atan(d.x,-d.z)/(2.*AZ)+.5, asin(clamp(d.y,-1.,1.))/EL);}
uniform sampler2D uAur;uniform vec3 uMoon;
vec3 skyBase(vec3 d){
  float e=max(d.y,0.);
  vec3 zen=vec3(.0080,.0180,.0480), mid=vec3(.0200,.0500,.1150), hor=vec3(.0750,.1380,.2250), warm=vec3(.2300,.1500,.1450);
  vec3 c=mix(hor,mid,smoothstep(0.,.20,e));c=mix(c,zen,smoothstep(.14,.75,e));
  float west=max(dot(normalize(vec3(d.x,0,d.z)),normalize(vec3(-.42,0,-.91))),0.);
  c=mix(c,warm,.24*pow(west,6.)*exp(-e*13.));
  float m=max(dot(d,uMoon),0.);c+=vec3(.10,.14,.20)*(pow(m,24.)*.35+pow(m,400.)*.6);
  return c;}
vec3 skyFull(vec3 d){return skyBase(d)+texture2D(uAur,aurUv(d)).rgb*step(0.,d.y);}
vec3 aerial(vec3 col,vec3 cam,vec3 p){vec3 v=p-cam;float l=length(v);vec3 d=v/l;
  float f=1.-exp(-l*.000155*mix(1.35,.65,clamp(p.y/900.,0.,1.)));
  return mix(col,skyBase(normalize(vec3(d.x,.035,d.z)))*.82,f);}
`;

/** Sky dome vertex stage: a unit sphere that ignores camera translation. */
export const skyVS = /* glsl */ `
varying vec3 vDir;
void main(){vDir=position;gl_Position=projectionMatrix*vec4(mat3(viewMatrix)*position,1.);}
`;

/** Sky dome. */
export const skyFS = /* glsl */ `
varying vec3 vDir;${COMMON}${SKY}
void main(){vec3 d=normalize(vDir);vec3 c=skyFull(d);
  vec2 q=vec2(atan(d.x,-d.z)*cos(asin(d.y)),asin(d.y))*95.;vec2 id=floor(q);vec2 r=h22(id);
  float m=pow(h21(id+7.),14.);float s=smoothstep(.10,.0,length(fract(q)-.15-.7*r))*m;
  c+=vec3(.75,.85,1.)*s*smoothstep(.04,.30,d.y)*(1.-smoothstep(.05,.30,c.g));
  gl_FragColor=vec4(c,1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
