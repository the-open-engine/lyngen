import { COMMON, SNOW } from './common.glsl';
import { SKY } from './sky.glsl';

/** Terrain positions are already in world space. */
export const terrainVS = /* glsl */ `
varying vec3 vP;varying vec3 vN;varying vec3 vAur;uniform sampler2D uAur;
void main(){
  // one mean value for the whole sky over the fjord: the snow glows with the display, not with a single ray of it
  vec3 a=vec3(0.);for(int i=0;i<4;i++){float x=.36+.09*float(i);a+=texture2D(uAur,vec2(x,.17)).rgb+texture2D(uAur,vec2(x+.03,.27)).rgb;}
  a*=.125;vAur=a/(.55+2.2*a.g);
  vP=position;vN=normal;gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);}
`;

/** Polar frame of the far range, shared by its mesh, its light map and the shoreline lamps. */
export const FAR_FRAME = { z: -800, r0: 2400, r1: 9800, pow: 1.35, span: 135 * Math.PI / 180 } as const;

export const POLAR = /* glsl */ `
vec2 polar(vec2 p){vec2 q=p-vec2(0.,${FAR_FRAME.z.toFixed(1)});return vec2(atan(q.x,-q.y),length(q));}
`;

/**
 * Snow and gabbro. KIND 0 is the skiable mountain, 1 the coarse massif around it, 2 the range across the fjord.
 * Snow is a painted ramp (cobalt shadow, slate half-tone, silver light) whose form comes from baked normals plus wind-crust relief.
 * Rock is fractured stone that holds snow on every ledge flat enough to keep it.
 */
export const terrainFS = /* glsl */ `
#define NL 12
varying vec3 vP;varying vec3 vN;varying vec3 vAur;uniform vec3 uVillage;uniform vec4 uL[NL];uniform float uTime;
uniform sampler2D uTerr,uFarT,uSkSh,uSnowT,uRockT,uShore;uniform mat4 uSkMat;${COMMON}${SKY}${POLAR}${SNOW}
float skierShadow(vec3 p){vec4 q=uSkMat*vec4(p,1.);vec3 u=q.xyz*.5+.5;if(min(u.x,u.y)<.01||max(u.x,u.y)>.99||u.z>1.)return 1.;
  vec2 g=u.xy*512.-.5,f=fract(g),b=(floor(g)+.5)/512.;float s=0.;                    // 3x3 bilinear PCF: a soft painted edge
  for(int y=-1;y<=2;y++)for(int x=-1;x<=2;x++){vec2 w=vec2(x==-1?1.-f.x:x==2?f.x:1.,y==-1?1.-f.y:y==2?f.y:1.);
    s+=w.x*w.y*step(u.z-.004,texture2D(uSkSh,b+vec2(x,y)/512.).r);}
  return mix(.10,1.,s/9.);}
// side-projected rock relief: xyz normal offset, w height
vec4 rockAt(vec3 dx,vec3 dy,vec2 w,float s,out float cav){
  vec4 a=textureGrad(uRockT,vP.zy*s,dx.zy*s,dy.zy*s),b=textureGrad(uRockT,vP.xy*s+.37,dx.xy*s,dy.xy*s);
  vec2 p=(a.xy*2.-1.)*w.x,q=(b.xy*2.-1.)*w.y;cav=a.a*w.x+b.a*w.y;
  return vec4(q.x,p.y+q.y,p.x,a.z*w.x+b.z*w.y);}
void main(){
  vec3 V=cameraPosition-vP;float dist=length(V);V/=dist;vec3 dx=dFdx(vP),dy=dFdy(vP);
  vec3 N=normalize(vN);float sh=1.,ao=1.;
#if KIND==0
  vec4 t=texture2D(uTerr,vec2((vP.x+600.)/1200.,(300.-vP.z)/2000.)*vec2(480./481.,800./801.)+vec2(.5/481.,.5/801.));
  N.xz=t.xy*2.-1.;N.y=sqrt(max(0.,1.-dot(N.xz,N.xz)));sh=t.z;ao=t.w;
#elif KIND==2
  vec2 pl=polar(vP.xz);
  vec4 t=texture2D(uFarT,vec2(pl.x/${(2 * FAR_FRAME.span).toFixed(5)}+.5,pow(clamp((pl.y-${FAR_FRAME.r0.toFixed(1)})/${(FAR_FRAME.r1 - FAR_FRAME.r0).toFixed(1)},0.,1.),${(1 / FAR_FRAME.pow).toFixed(5)})));
  N.xz=t.xy*2.-1.;N.y=sqrt(max(.0004,1.-dot(N.xz,N.xz)));sh=t.z;ao=t.w;
#endif
#if KIND==2
  // couloirs and flutes run down the fall line of every wall: two sizes, cut into the baked normal
  {vec2 r=normalize(vP.xz-vec2(0.,-800.)),tg=vec2(-r.y,r.x);vec2 fq=vec2(pl.x*3400.,pl.y+vP.y*.8);float st=smoothstep(.08,.30,1.-N.y);
   float wob=texture2D(uNoise,fq*vec2(.0006,.0011)).a*.5;
   float f1=texture2D(uNoise,vec2(fq.x/900.+wob,fq.y/5200.)).g-texture2D(uNoise,vec2(fq.x/900.+wob+.012,fq.y/5200.)).g,
         f2=texture2D(uNoise,vec2(fq.x/330.+wob*2.,fq.y/2300.)).g-texture2D(uNoise,vec2(fq.x/330.+wob*2.+.012,fq.y/2300.)).g;
   N=normalize(N+vec3(tg.x,0.,tg.y)*(f1*2.6+f2*1.5)*st);}
#endif
  float slope=1.-N.y;
#if KIND==2
  const vec4 SC=vec4(1./370.,1./118.,1./900.,1./330.);const vec2 EDGE=vec2(.285,.318);const float CHIP=.20;
#elif KIND==1
  const vec4 SC=vec4(1./170.,1./46.,1./420.,1./120.);const vec2 EDGE=vec2(.27,.315);const float CHIP=.34;
#else
  const vec4 SC=vec4(1./58.,1./15.,1./190.,1./47.);const vec2 EDGE=vec2(.285,.325);const float CHIP=.34;
#endif
  vec4 nz=texture2D(uNoise,vP.xz*SC.z),nf=texture2D(uNoise,vP.xz*SC.w+.4);
  // --- gabbro: only evaluated where the ground is steep enough to shed snow
  float rock=0.;vec3 rk=vec3(0.);vec3 Nr=N;
  if(slope>.10){
    vec2 w=pow(abs(N.xz)+.001,vec2(3.));w/=w.x+w.y;float c1,c2;
    vec4 r1=rockAt(dx,dy,w,SC.x,c1),r2=rockAt(dx,dy,w,SC.y,c2);
    float h=r1.w*.6+r2.w*.4;
    Nr=normalize(N+r1.xyz*1.45+r2.xyz*.95);
    float k=slope+(nz.r-.5)*.20+(h-.45)*CHIP+(nf.r-.5)*.07;
    rock=smoothstep(EDGE.x,EDGE.y,k);
    float ledge=smoothstep(.50,.80,Nr.y+(nf.b-.5)*.25)*smoothstep(.72,.34,slope);              // snow caught on the ledges
    rock*=1.-ledge*.93;
    float d=max(dot(Nr,uMoon),0.)*sh,cav=smoothstep(.72,.30,c1*.55+c2*.45);
    vec3 dark=vec3(.0040,.0080,.0215),body=vec3(.0220,.0360,.0720),face=vec3(.0800,.1160,.1900);
    rk=dark+body*(Nr.y*.5+.5)*.42*mix(.45,1.,ao)*(.45+.55*cav)+face*d*(.55+.45*cav)*(.75+.5*nf.g);
    rk+=vec3(.20,.28,.40)*pow(max(dot(Nr,normalize(uMoon+V)),0.),22.)*sh*.35;                  // frost on polished faces
  }
  // --- snow relief. Wind runs (+X,-Z): crust ridges lie along it, drift runnels follow the fall line
  vec2 wd=vec2(.83,-.56),wc=vec2(.56,.83),q=vec2(dot(vP.xz,wd),dot(vP.xz,wc));
#if KIND==2
  vec3 Ns=normalize(N+vec3(nf.r-.5,0.,nf.b-.5)*.22);float crust=.5,cr2=.5;
#else
  vec4 s1=texture2D(uSnowT,q/vec2(11.,8.5)),s2=texture2D(uSnowT,q/vec2(64.,49.)+.21);
  float expo=mix(.55,1.25,smoothstep(.70,1.,ao))*mix(.55,1.,smoothstep(150.,620.,vP.y)),nr=1.-smoothstep(18.,130.,dist);
  vec2 g=(s2.xy*2.-1.)*.70+(s1.xy*2.-1.)*.42*nr;g*=expo;
  // hand-sized crust and loose grain under the camera
  float fine=1.-smoothstep(5.,30.,dist);vec4 s3=vec4(.5);if(fine>0.){s3=textureGrad(uSnowT,q/vec2(2.7,2.1)+.6,vec2(dot(dx.xz,wd),dot(dx.xz,wc))/vec2(2.7,2.1),vec2(dot(dy.xz,wd),dot(dy.xz,wc))/vec2(2.7,2.1));
    float gr=textureGrad(uNoise,vP.xz*1.9,dx.xz*1.9,dy.xz*1.9).b-.5;g+=((s3.xy*2.-1.)*.30+gr*vec2(.34,-.22))*fine;}
  float run=texture2D(uNoise,vec2(vP.x/37.+nz.a*.35,vP.z/520.)).r-texture2D(uNoise,vec2(vP.x/37.+nz.a*.35+.016,vP.z/520.)).r;   // runnels
  vec3 Ns=normalize(N+vec3(wd.x*g.x+wc.x*g.y+run*2.1*smoothstep(.06,.26,slope),0.,wd.y*g.x+wc.y*g.y));
  float crust=s1.z,cr2=mix(s2.z,s3.z,.35*fine);
#endif
  // --- painted light: three value families with soft, slightly wobbling joins
#if KIND==0
  float skS=skierShadow(vP);sh*=skS;
#else
  float skS=1.;
#endif
  float nl=dot(Ns,uMoon),lit=smoothstep(-.08,.94,nl)*sh,tn=lit+(nz.r-.5)*.10+(cr2-.4)*.05*sh;
#if KIND==2
  tn=mix(tn,smoothstep(.12,.62,tn),.75);                                                            // far faces are cut, not blended
#endif
  vec3 snow=snowRamp(tn,Ns.y,ao);
  // aurora: a breath of green in the up-facing shade, never on moonlit snow
  float up=clamp(Ns.y,0.,1.);
  snow+=vAur*vec3(.10,.350,.240)*up*up*(1.-.55*lit)*ao;
  // silver-cyan edge where the crust turns away toward the moon
  float fr=pow(1.-max(dot(Ns,V),0.),4.);snow+=vec3(.20,.31,.42)*fr*mix(.25,1.,sh)*(max(dot(-V,uMoon),0.)*.9+.18);
  vec3 H=normalize(uMoon+V);snow+=vec3(.34,.46,.60)*pow(max(dot(Ns,H),0.),26.)*sh*.20;
#if KIND==0
  // crystals: a sparse scatter that turns on and off as the eye moves; gone before the cells go sub-pixel
  if(dist<75.){float gl=0.;for(int i=0;i<2;i++){float sc=i==0?64.:21.;vec2 c=vP.xz*sc,id=floor(c),r=h22(id+float(i)*37.);
      vec3 fN=normalize(Ns+vec3(r.x-.5,0.,r.y-.5)*1.25);float d=length(fract(c)-.5-(r-.5)*.5);
      gl+=pow(max(dot(fN,H),0.),260.)*(1.-smoothstep(.0,max(.035,.17*min(1.,dist*(i==0?.30:.085))),d))*(1.-smoothstep(i==0?5.:16.,i==0?13.:62.,dist))*(i==0?1.:1.4);}
    snow+=vec3(.78,.92,1.)*gl*smoothstep(.22,.55,lit)*3.6;}
#endif
#if KIND!=1
  float vd=distance(vP,uVillage);
#endif
#if KIND==2
  // birch scrub darkens the lower slopes; the shore road strings lamps along the waterline
  float wood=smoothstep(.34,.66,nf.b*.40+nf.r*.35+nz.g*.30)*smoothstep(330.,70.,vP.y+(nz.r-.5)*300.)*smoothstep(3.,16.,vP.y)*smoothstep(.62,.35,slope);
  snow=mix(snow,vec3(.0085,.0135,.0240)+snow*.10,wood*.74);snow*=.86;
  vec3 c=mix(snow,rk,rock);
  c+=vec3(1.,.47,.13)*texture2D(uShore,vec2(pl.x/6.28318+.5,.5)).r*exp(-max(vP.y,0.)/17.)*(.20+.8*nf.b)*.62;
#else
  vec3 c=mix(snow,rk,rock);
  // low spindrift: pale ribbons racing over the crust, strongest up high
  float high=smoothstep(330.,760.,vP.y)*(1.-smoothstep(120.,420.,dist))*smoothstep(3.,14.,dist);
  if(high>.01){float gust=smoothstep(.42,.70,texture2D(uNoise,vP.xz*.0055+vec2(-uTime*.030,uTime*.020)).r);
    float st=texture2D(uNoise,vec2(q.x*.0105-uTime*.155,q.y*.105+nz.a*.25)).r;st=smoothstep(.50,.80,st)*gust*high*(.45+.55*sh);
    c=mix(c,vec3(.30,.40,.56)*mix(.40,1.,sh),st*.46);}
#endif
#if KIND==0
  if(vd<190.){c+=vec3(.46,.165,.036)*(1.-rock*.8)*exp(-vd/27.)*.62*(.55+.45*Ns.y);               // the beacon pool, readable from the summit
   for(int i=0;i<NL;i++){vec4 l=uL[i];if(l.w<=0.)continue;
    vec3 L=l.xyz-vP;float d2=dot(L,L);
    c+=mix(vec3(1.05,.40,.085),vec3(.16,.060,.014),rock)*l.w*(.18+.82*max(dot(Ns,L/sqrt(d2)),0.))/(1.+d2*.085);}}
#endif
#if KIND==2
  // cold air fills the valley behind the foothills, so the wall stands clear of the shore slopes from every side
  c=mix(c,hazeTint(-V,max(dist,4300.))*1.05,smoothstep(3330.,4250.,pl.y+(nz.r-.5)*260.)*smoothstep(2300.,3300.,dist)*.30);
  c*=mix(.80,1.,smoothstep(3150.,3700.,pl.y));
#endif
  gl_FragColor=vec4(aerial(c,cameraPosition,vP),1.);
}
`;
