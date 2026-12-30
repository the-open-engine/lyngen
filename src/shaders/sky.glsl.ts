import { COMMON } from './common.glsl';

/** Sky gradient, aurora lookup and aerial haze. Included by every lit material. */
export const SKY = /* glsl */ `
const float AZ=3.14159, EL=1.31; // full circle, 0..75deg
vec2 aurUv(vec3 d){return vec2(atan(d.x,-d.z)/(2.*AZ)+.5, asin(clamp(d.y,-1.,1.))/EL);}
uniform sampler2D uAur;uniform vec3 uMoon;
vec3 skyBase(vec3 d){
  float e=max(d.y,0.);
  vec3 zen=vec3(.0042,.0095,.0310), mid=vec3(.0115,.0300,.0840), low=vec3(.0390,.0860,.1780), hor=vec3(.0820,.1320,.2150);
  vec3 c=mix(hor,low,smoothstep(0.,.075,e));c=mix(c,mid,smoothstep(.05,.33,e));c=mix(c,zen,smoothstep(.20,.80,e));
  // the last of the day sits in the fjord mouth: rose at the waterline, lavender above it
  float west=max(dot(normalize(vec3(d.x,0,d.z)),normalize(vec3(.30,0,-.95))),0.);west*=west;west*=west;
  c=mix(c,vec3(.330,.185,.170),.46*west*exp(-e*21.));c=mix(c,vec3(.120,.095,.190),.38*west*exp(-pow((e-.085)*13.,2.)));
  float m=max(dot(d,uMoon),0.);c+=vec3(.10,.15,.22)*(pow(m,12.)*.34+pow(m,220.)*.8);
  return c;}
vec3 skyFull(vec3 d){return skyBase(d)+texture2D(uAur,aurUv(d)).rgb*step(0.,d.y);}
float hazeAmount(float l,float y,float camY){
  // Clear air up close, then planes: the shore slopes keep their darks, the main wall half dissolves, the back range is nearly sky.
  float low=exp(-max(y,0.)/170.),mist=exp(-max(y,0.)/38.)*smoothstep(1500.,3600.,l),deep=max(l-3000.,0.)/1900.;
  return 1.-exp(-l*(.000028+.000075*low*mix(1.,.62,clamp(camY/900.,0.,1.)))-deep*sqrt(deep)-mist*.34);}
vec3 hazeTint(vec3 d,float l){return mix(vec3(.0360,.0820,.1820),skyBase(normalize(vec3(d.x,.060,d.z)))*vec3(.84,.89,.96),smoothstep(2600.,6600.,l));}
vec3 aerial(vec3 col,vec3 cam,vec3 p){vec3 v=p-cam;float l=length(v);return mix(col,hazeTint(v/l,l),hazeAmount(l,p.y,cam.y));}
`;

/** Sky dome vertex stage: a unit sphere that ignores camera translation. */
export const skyVS = /* glsl */ `
varying vec3 vDir;
void main(){vDir=position;gl_Position=projectionMatrix*vec4(mat3(viewMatrix)*position,1.);gl_Position.z=0.;}   // z = 0 keeps the dome clear of the mirror's oblique near plane
`;

/** Sky dome: gradient, curtains, thin cloud and two magnitudes of stars. */
export const skyFS = /* glsl */ `
varying vec3 vDir;uniform float uTime;${COMMON}${SKY}
vec3 stars(vec3 d,float scale,float power,float size){
  vec2 q=vec2(atan(d.x,-d.z)*cos(asin(d.y)),asin(d.y))*scale;vec2 id=floor(q);vec2 r=h22(id);
  float m=pow(h21(id+7.),power),tw=.75+.25*sin(uTime*(1.5+3.*r.x)+r.y*40.);
  float s=smoothstep(size,.0,length(fract(q)-.15-.7*r))*m*tw;
  return mix(vec3(.70,.82,1.),vec3(1.,.88,.74),step(.82,r.y))*s;}
void main(){vec3 d=normalize(vDir);vec3 a=texture2D(uAur,aurUv(d)).rgb*step(0.,d.y),c=skyBase(d);
  // wisps of high cloud catching the moon near the horizon
  float az=atan(d.x,-d.z),w=texture2D(uNoise,vec2(az*.42+uTime*.0006,d.y*3.1+.13*sin(az*1.7))).r;
  float cl=smoothstep(.52,.86,w)*exp(-pow((d.y-.125)*8.5,2.));c=mix(c,c*1.15+vec3(.030,.036,.058),cl*.75);
  float dim=smoothstep(.05,.26,d.y)*(1.-smoothstep(.10,.55,a.g))*(1.-cl*.8);
  float band=exp(-pow(dot(d,normalize(vec3(.55,.42,.40)))*3.2,2.));                       // the Milky Way, barely
  c+=(stars(d,88.,11.,.115)*1.7+stars(d,190.,mix(9.,3.6,band),.17)*.42)*dim+vec3(.010,.013,.024)*band*w*dim;
  gl_FragColor=vec4(c+a,1.);
}
`;
