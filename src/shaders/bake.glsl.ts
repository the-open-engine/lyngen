/**
 * Procedural detail maps, rendered once at start-up into mip-mapped tiles.
 * Sampling them is cheaper than evaluating noise per pixel, and the mip chain keeps distant snow calm.
 */
const TILE = /* glsl */ `
varying vec2 vUv;
vec2 hh(vec2 p){vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));q+=dot(q,q.yzx+33.33);return fract((q.xx+q.yz)*q.zy);}
float h1(vec2 p){return hh(p).x;}
// gradient noise that repeats every 'per' cells, about [-1,1]
float gn(vec2 p,vec2 per){vec2 i=floor(p),f=fract(p),u=f*f*f*(f*(f*6.-15.)+10.);
  #define G(o) dot(hh(mod(i+o,per)+.5)*2.-1.,f-o)
  return 1.5*mix(mix(G(vec2(0,0)),G(vec2(1,0)),u.x),mix(G(vec2(0,1)),G(vec2(1,1)),u.x),u.y);}
float fb(vec2 uv,vec2 f,int n){float a=.5,s=0.;for(int i=0;i<n;i++){s+=a*gn(uv*f+float(i)*7.,f);f*=2.;a*=.5;}return s;}
float rd(vec2 uv,vec2 f,int n){float a=.55,s=0.,w=1.;for(int i=0;i<n;i++){float v=1.-abs(gn(uv*f+float(i)*3.,f));v*=v;s+=a*v*w;w=clamp(v*1.3,0.,1.);f*=2.;a*=.5;}return s;}
`;

export const bakeVS = /* glsl */ `varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}`;

export const noiseFS = /* glsl */ `${TILE}
void main(){vec2 u=vUv;
  gl_FragColor=vec4(.5+.62*fb(u,vec2(4.),6),rd(u+.37,vec2(4.),5),.5+.62*fb(u+.61,vec2(20.),4),.5+.62*fb(u+.19,vec2(3.),6));}
`;

/** RG normal slope, B height, A cavity. HEIGHT and SLOPE are supplied by each recipe. */
const reliefFS = (height: string, slope: string) => /* glsl */ `${TILE}
${height}
void main(){float e=1./512.;float h=H(vUv),x=H(vUv+vec2(e,0.)),y=H(vUv+vec2(0.,e)),x0=H(vUv-vec2(e,0.)),y0=H(vUv-vec2(0.,e));
  vec2 g=vec2(x0-x,y0-y)/(2.*e)*${slope};g/=sqrt(1.+dot(g,g));
  gl_FragColor=vec4(g*.5+.5,clamp(h,0.,1.),clamp(.5+(x+y+x0+y0-4.*h)*6.,0.,1.));}
`;

/** Wind crust: long scalloped ridges along +u with a steep nose, combed by finer drift lines. */
export const snowFS = reliefFS(/* glsl */ `
float H(vec2 u){
  vec2 w=vec2(gn(u*vec2(3.,5.),vec2(3.,5.)),gn(u*vec2(4.,3.)+9.,vec2(4.,3.)));
  float a=1.-abs(gn(u*vec2(3.,13.)+w*vec2(.35,.85),vec2(3.,13.)));a=pow(a,3.2);
  float b=1.-abs(gn(u*vec2(7.,31.)+w*vec2(.3,1.3)+4.,vec2(7.,31.)));b=pow(b,2.4);
  float mask=smoothstep(-.35,.45,gn(u*vec2(2.,4.)+3.,vec2(2.,4.)));
  float grain=fb(u,vec2(40.),3);
  return .10+.50*a*mask+.20*b*(.35+.65*mask)+.10*grain+.12*w.x;}
`, '.050');

/** Gabbro: tilted fracture blocks inside bigger blocks, split by near-vertical joints. */
export const rockFS = reliefFS(/* glsl */ `
vec3 cells(vec2 u,vec2 per){vec2 p=u*per,i=floor(p),f=fract(p);float d1=9.,d2=9.;vec2 id=vec2(0.),rel=vec2(0.);
  for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec2 o=vec2(x,y),c=mod(i+o,per);vec2 r=o+.04+.92*hh(c+.5)-f;r.x+=r.y*(hh(c+9.).x-.5)*.9;float d=length(r*vec2(1.25,.8));
    if(d<d1){d2=d1;d1=d;id=c;rel=r;}else if(d<d2)d2=d;}
  vec2 t=hh(id+17.)*2.-1.;return vec3(dot(rel,t)*.62+hh(id+3.).y*.55,d2-d1,hh(id+31.).x);}
float H(vec2 u){
  vec2 w=vec2(fb(u,vec2(5.),3),fb(u+.3,vec2(4.),3))*.055;
  vec3 a=cells(u+w,vec2(5.,3.)),b=cells(u+w*1.4+.13,vec2(12.,7.)),c=cells(u+w+.41,vec2(29.,17.));
  float joint=rd(u+w*.6,vec2(9.,2.),4);
  return .10+.34*a.x+.17*b.x+.075*c.x+.26*joint-.035*smoothstep(.09,.0,a.y)+.05*fb(u,vec2(32.),3);}
`, '.075');

/** Fjord chop: crossing wave trains, crests slightly pinched. */
export const waveFS = reliefFS(/* glsl */ `
float H(vec2 u){
  vec2 w=vec2(gn(u*4.,vec2(4.)),gn(u*4.+7.,vec2(4.)));
  float a=1.-abs(gn(u*vec2(7.,18.)+w*.6,vec2(7.,18.))),b=1.-abs(gn(u*vec2(17.,34.)+w*.8+3.,vec2(17.,34.)));
  return .15+.42*a*a+.20*b+.11*gn(u*vec2(48.,60.),vec2(48.,60.));}
`, '.045');
