import { COMMON, SNOW } from './common.glsl';
import { SKY } from './sky.glsl';

/** Shared by skier, trees, boulders, cabins, pier and boat. */
export const propVS = /* glsl */ `
attribute vec4 aCol;varying vec4 vCol;varying vec3 vP;varying vec3 vN;varying float vH;   // aCol = linear rgb albedo + emissive
#include <common>
#include <skinning_pars_vertex>
void main(){vCol=aCol;vH=position.y;
  #include <beginnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  vec4 p=vec4(transformed,1.);vec3 n=objectNormal;
  #ifdef USE_INSTANCING
  p=instanceMatrix*p;mat3 im=mat3(instanceMatrix);n=im*(n/vec3(dot(im[0],im[0]),dot(im[1],im[1]),dot(im[2],im[2])));
  #endif
  p=modelMatrix*p;vP=p.xyz;vN=normalize(mat3(modelMatrix)*n);gl_Position=projectionMatrix*viewMatrix*p;}
`;

/**
 * KIND 0 cloth, skis and lenses; 1 foliage; 2 timber and snow-loaded roofs, lit by their own lamps; 3 gabbro boulders.
 * aCol.a > 0 is emissive; aCol.a < 0 overrides gloss with its magnitude.
 * Foliage with aCol.a >= 1 is a bough skirt: rgb holds (angle, tier seed, -) and a - 1 runs from the trunk to the hem.
 * On stone, aCol.a is how much of the surface belongs to the snow.
 */
export const propFS = /* glsl */ `
#define NL 12
varying vec4 vCol;varying vec3 vP;varying vec3 vN;varying float vH;uniform vec3 uVillage;uniform float uSnow,uGloss,uTime;uniform vec4 uL[NL];uniform sampler2D uRockT,uTerr;${COMMON}${SKY}${SNOW}
float moonAt(vec3 p){return texture2D(uTerr,vec2((p.x-2.3+600.)/1200.,(300.-p.z+1.2)/2000.)).z;}   // the light map just up-moon, clear of the prop's own shadow
void main(){float gls=vCol.a<0.?-vCol.a:uGloss,emit=max(vCol.a,0.);vec3 N=normalize(vN),V=normalize(cameraPosition-vP),H=normalize(V+uMoon);
#ifdef DOUBLE_SIDED
  if(dot(N,V)<0.)N=-N;
#endif
  float dist=distance(cameraPosition,vP);
  vec3 a=vCol.rgb;float ao=1.;
#if KIND==1
  emit=0.;
  if(vCol.a>.9){
    // --- spruce: a white load on every tier, ragged where the needles show through at the hem
    float q=vCol.a-1.,ang=vCol.r,rs=vCol.g*7.3,near=1.-smoothstep(35.,75.,dist);
    float n1=texture2D(uNoise,vec2(ang*1.15+rs,q*.16+rs)).r,n2=texture2D(uNoise,vec2(ang*5.5+rs,q*.55+rs*1.7)).b;
    if(q>1.-.34*near*smoothstep(.30,.72,texture2D(uNoise,vec2(ang*9.+rs,q*.18)).b))discard;                  // needle fringe
    float sh=moonAt(vP),ndm=dot(N,uMoon),lit=smoothstep(-.25,.95,ndm)*mix(.25,1.,sh);
    ao=mix(.42,1.,smoothstep(.0,.42,q))*mix(.55,1.,smoothstep(0.,.45,vH));
    float load=1.-smoothstep(.58,.74,q+(n1-.5)*.95+(n2-.5)*.55*mix(.35,1.,near));
    vec3 needle=vec3(.0048,.0125,.0190)*(.7+.9*n2)+vec3(.030,.056,.090)*lit*(.35+.65*n2);
    vec3 c=mix(needle,snowRamp(lit*1.02+(n2-.5)*.22,N.y*.6+.4,ao),load*uSnow);
    float rim=pow(1.-max(dot(N,V),0.),2.4);c+=vec3(.055,.120,.240)*rim*(.30+.70*lit)*mix(.6,1.,load);         // cold sky round every tree, at any distance
    c+=vec3(.012,.060,.040)*max(N.y,0.)*load*(1.-lit)*.5+vec3(.40,.22,.07)*load*.5*exp(-distance(vP,uVillage)/24.);
    gl_FragColor=vec4(aerial(c,cameraPosition,vP),1.);return;}
  vec4 nz=texture2D(uNoise,vP.xz*.13+vP.y*.09);
  float cap=uSnow*smoothstep(.30,.62,N.y+(nz.b-.5)*.75);a=mix(a*(.75+.5*nz.r),vec3(.66,.74,.84),cap);
  ao=mix(.55,1.,smoothstep(0.,.55,vH));
#elif KIND==3
  {
    // --- boulder: the slope's own snow lies on it as a pillow and has drifted up round its foot
    emit=0.;vec2 w=pow(abs(N.xz)+.02,vec2(3.));w/=w.x+w.y;
    vec4 ra=texture2D(uRockT,vP.zy*.17+vP.x*.02),rb=texture2D(uRockT,vP.xy*.17+vP.z*.02),rc=texture2D(uRockT,vP.zy*.52)*w.x+texture2D(uRockT,vP.xy*.52)*w.y;
    vec3 rn=(vec3(0.,ra.y,ra.x)*w.x+vec3(rb.x,rb.y,0.)*w.y-vec3(w.y,1.,w.x)*.5)*1.9+vec3(rc.x-.5,rc.y-.5,rc.x-.5)*.8;
    vec3 Nr=normalize(N+rn);float hr=ra.z*w.x+rb.z*w.y,sh=moonAt(vP);
    vec4 nz=texture2D(uNoise,vP.xz*.16+vP.y*.11),nf=texture2D(uNoise,vP.xz*.62+vP.y*.45);
    float k=vCol.a+(nz.r-.5)*.62+(nf.r-.5)*.42+(hr-.45)*.40+max(Nr.y-.45,0.)*.35;
    float cap=smoothstep(.47,.56,k),dust=smoothstep(.20,.50,k)*smoothstep(.30,.75,Nr.y+(nf.b-.5)*.7);        // solid load, then dust on the ledges below it
    ao=mix(.30,1.,smoothstep(-.10,.42,vH));
    float d=max(dot(Nr,uMoon),0.)*sh;
    vec3 rk=vec3(.0045,.0090,.0230)+vec3(.0220,.0360,.0720)*(Nr.y*.5+.5)*.5*ao*(.45+.9*hr)+vec3(.0800,.1160,.1900)*d*(.45+.7*hr);
    vec4 s1=texture2D(uNoise,vP.xz*.09);vec3 Ns=normalize(N+vec3(nf.r-.5,0.,nf.b-.5)*.34+vec3(s1.r-.5,0.,s1.a-.5)*.5);
    float nl=dot(Ns,uMoon),lit=smoothstep(-.08,.94,nl)*sh,foot=vH<.30&&vCol.a>.9?1.:0.;
    vec3 snow=snowRamp(lit*.90+(nz.b-.5)*.12,Ns.y,mix(ao,1.,max(foot,.6)));
    snow+=vec3(.012,.060,.040)*max(Ns.y,0.)*(1.-lit)*.5;
    vec3 c=mix(mix(rk,snow*.8,dust*.75),snow,cap);
    c+=vec3(.14,.23,.36)*pow(1.-max(dot(N,V),0.),4.)*(.25+.75*sh)*.6;
    gl_FragColor=vec4(aerial(c,cameraPosition,vP),1.);return;}
#elif KIND==2
  float cap=uSnow*smoothstep(.45,.75,N.y);vec2 tg=vec2(N.z,-N.x);float u=dot(vP.xz,tg),near=1.-smoothstep(30.,110.,dist);
  if(abs(N.y)<.3&&a.r>a.g*3.){float bd=u/.19,g=abs(fract(bd)-.5);                                   // upright boards, each its own tone
    a*=mix(1.,(.80+.40*h21(vec2(floor(bd),3.)))*smoothstep(.5,.40,g),near)*(.85+.3*texture2D(uNoise,vec2(u*.4,vP.y*.05)).b);}
  a=mix(a,vec3(.66,.74,.84),cap*step(.2,1.-vCol.a));
#endif
  float up=N.y*.5+.5;
  vec3 amb=mix(vec3(.030,.046,.090),vec3(.075,.135,.270),up)*ao;                                     // snow bounce below, sky above
  vec3 aur=texture2D(uAur,vec2(.5,.26)).rgb*max(N.y,0.)*.16;
  float ndm=dot(N,uMoon);
#if KIND==0
  float nl=smoothstep(-.22,1.,ndm);nl*=nl;                                                          // cloth: soft terminator
  vec3 c=a*(amb*2.3+aur+vec3(1.02,1.10,1.24)*nl);
  c+=mix(vec3(.24,.36,.56),a,.40)*pow(1.-max(dot(N,V),0.),2.8)*smoothstep(-.45,.55,ndm)*.85;   // moon rim cuts the figure out of the slope
  c+=vec3(.05,.11,.20)*pow(1.-max(dot(N,V),0.),3.)*up;
  c+=vec3(.75,.88,1.)*pow(max(dot(N,H),0.),mix(14.,190.,gls))*gls*gls*2.2;
  if(gls>.6){vec3 R=reflect(-V,N);R.y=abs(R.y)*.9+.06;float f=.16+.84*pow(1.-max(dot(N,V),0.),4.);c+=skyFull(normalize(R))*f*2.0*gls;}     // lens and top sheet carry the aurora
#else
  float nl=max(ndm,0.);
  vec3 c=a*(amb+aur+vec3(.78,.95,1.18)*nl*mix(.6,1.,ao));
  c+=vec3(.30,.42,.60)*pow(1.-max(dot(N,V),0.),3.5)*smoothstep(-.25,.6,ndm)*.40;
  #if KIND==1
  c+=a*vec3(.35,.46,.62)*pow(max(dot(-V,uMoon),0.),4.)*.8;                                           // frost lit from behind
  #endif
  c+=vec3(.7,.85,1.)*pow(max(dot(N,H),0.),mix(18.,140.,gls))*gls*.6;
#endif
#if KIND==2
  for(int i=0;i<NL;i++){vec4 l=uL[i];if(l.w<=0.)continue;vec3 L=l.xyz-vP;float d2=dot(L,L);
    c+=a*vec3(3.0,1.18,.27)*l.w*(.22+.78*max(dot(N,L/sqrt(d2)),0.))/(1.+d2*.22);}
  c+=a*vec3(.55,.21,.05)*exp(-distance(vP,uVillage)/34.);
#else
  c+=a*vec3(1.30,.50,.115)*exp(-distance(vP,uVillage)/24.);                                          // village warmth
#endif
  float fl=1.;
#if KIND==2
  fl=.93+.07*sin(uTime*2.3+vP.x*3.)*sin(uTime*3.7+vP.z);
#endif
  c=mix(c,vCol.rgb*fl,emit);                                                               // emissive windows / lanterns
  gl_FragColor=vec4(aerial(c,cameraPosition,vP),1.);
}
`;
