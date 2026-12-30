/** Bloom chain and the final grade. */
export const downFS = /* glsl */ `
varying vec2 vUv;uniform sampler2D uSrc;uniform vec2 uTexel;uniform float uFirst;
vec3 S(vec2 o){vec3 c=min(texture2D(uSrc,vUv+o*uTexel).rgb,vec3(12.));
  if(uFirst>.5){float l=max(c.r,max(c.g,c.b));c*=smoothstep(.10,.95,l)/(1.+l*.35);}      // soft knee plus firefly weight
  return c;}
void main(){vec3 c=S(vec2(0.))*4.;c+=S(vec2(-1.,-1.))+S(vec2(1.,-1.))+S(vec2(-1.,1.))+S(vec2(1.,1.));gl_FragColor=vec4(c*.125,1.);}
`;
export const upFS = /* glsl */ `
varying vec2 vUv;uniform sampler2D uSrc;uniform vec2 uTexel;uniform float uGain;
#define S(x,y) texture2D(uSrc,vUv+vec2(x,y)*uTexel).rgb
void main(){vec3 c=(S(-2.,0.)+S(2.,0.)+S(0.,-2.)+S(0.,2.))+2.*(S(-1.,1.)+S(1.,1.)+S(-1.,-1.)+S(1.,-1.));gl_FragColor=vec4(c/12.*uGain,1.);}
`;
export const gradeFS = /* glsl */ `
varying vec2 vUv;uniform sampler2D uSrc,uBloom;uniform float uExposure,uAspect,uSeedT;
// ACES filmic (Hill fit of RRT + ODT)
vec3 aces(vec3 v){
  const mat3 A=mat3(.59719,.07600,.02840,.35458,.90834,.13383,.04823,.01566,.83777),B=mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602);
  v=A*v;vec3 a=v*(v+.0245786)-.000090537,b=v*(.983729*v+.4329510)+.238081;return clamp(B*(a/b),0.,1.);}
float h(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
void main(){vec3 c=texture2D(uSrc,vUv).rgb+texture2D(uBloom,vUv).rgb*.20;
  vec2 q=(vUv-.5)*vec2(mix(1.,uAspect,.5),1.);c*=1.-.42*smoothstep(.30,1.05,length(q));               // lens falloff
  c=aces(c*uExposure);
  float l=dot(c,vec3(.2126,.7152,.0722));
  c=mix(vec3(l),c,1.08);                                                                              // give back a little of the chroma the curve takes
  c+=vec3(-.004,.000,.012)*(1.-smoothstep(0.,.35,l));                                                 // shadows lean cobalt, never black
  c=mix(c*12.92,1.055*pow(max(c,vec3(1e-5)),vec3(1./2.4))-.055,step(.0031308,c));
  c+=(h(gl_FragCoord.xy+uSeedT)+h(gl_FragCoord.xy+uSeedT+71.)-1.)/255.;                                 // breaks banding in the long sky gradients
  gl_FragColor=vec4(c,1.);}
`;
