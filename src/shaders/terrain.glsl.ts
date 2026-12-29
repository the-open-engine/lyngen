import { COMMON } from './common.glsl';
import { SKY } from './sky.glsl';

/** Terrain positions are already in world space. */
export const terrainVS = /* glsl */ `
varying vec3 vP;varying vec3 vN;void main(){vP=position;vN=normal;gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);}
`;

/** Gouache snow ramp, flat-plane gabbro, lamp pools, skier shadow. */
export const terrainFS = /* glsl */ `
#define NL 20
varying vec3 vP;varying vec3 vN;uniform sampler2D uTerr;uniform float uFar;uniform vec3 uVillage;uniform vec4 uL[NL];
uniform sampler2D uSkSh;uniform mat4 uSkMat;${COMMON}${SKY}
float skierShadow(vec3 p){vec4 q=uSkMat*vec4(p,1.);vec3 u=q.xyz*.5+.5;if(min(u.x,u.y)<.01||max(u.x,u.y)>.99||u.z>1.)return 1.;
  vec2 g=u.xy*512.-.5,f=fract(g),b=(floor(g)+.5)/512.;float s=0.;                    // 3x3 bilinear PCF: a soft painted edge
  for(int y=-1;y<=2;y++)for(int x=-1;x<=2;x++){vec2 w=vec2(x==-1?1.-f.x:x==2?f.x:1.,y==-1?1.-f.y:y==2?f.y:1.);
    s+=w.x*w.y*step(u.z-.004,texture2D(uSkSh,b+vec2(x,y)/512.).r);}
  return mix(.18,1.,s/9.);}
void main(){
  vec3 V=cameraPosition-vP;float dist=length(V);V/=dist;
  vec3 N;float sh=1.,ao=1.;
  if(uFar<.5){vec4 t=texture2D(uTerr,vec2((vP.x+600.)/1200.,(300.-vP.z)/2000.)*vec2(480./481.,800./801.)+vec2(.5/481.,.5/801.));
    N.xz=t.xy*2.-1.;N.y=sqrt(max(0.,1.-dot(N.xz,N.xz)));sh=t.z*skierShadow(vP);ao=t.w;}
  else N=normalize(vN);
  float slope=1.-N.y;
  // --- rock: large clean shapes; low-frequency noise only bends the snow/rock boundary like a dry brush edge
  float n1=fbm(vP.xz*(uFar>.5?.004:.030)),n2=uFar>.5?vn(vec2(vP.x*.9+vP.z*.5+n1*90.,vP.y*.22)*.022):vn(vec2(vP.x+vP.z*.35,vP.y*1.9)*.10); // far couloirs run down the faces
  float rock=uFar>.5?smoothstep(.25,.33,slope+(n1-.5)*.16+(n2-.5)*.30)*.96
                    :smoothstep(.315,.350,slope+(n1-.5)*.16+(n2-.5)*.13);
  // --- snow form: broad wind flutes carry the image, near strokes run downhill (wind = +X,-Z)
  float dF=1.-smoothstep(25.,140.,dist),mF=1.-smoothstep(250.,1100.,dist);
  vec2 w=vec2(dot(vP.xz,vec2(.83,-.56)),dot(vP.xz,vec2(.56,.83)));
  float big=vn(w*vec2(.085,.014)+vn(w*.02)*1.5)+.35*vn(w*vec2(.21,.030))-.67;
  float fine=vn(vec2(vP.x*.75+vn(vP.xz*.05)*4.,vP.z*.045))-.5;            // long strokes down the fall line = flow
  vec3 Ns=normalize(N-vec3(.83,0,-.56)*big*.40*mF-vec3(1.,0,0)*fine*.42*dF);
  float lit=smoothstep(-.10,1.0,dot(Ns,uMoon))*sh;
  // --- gouache ramp: shadow / half-tone / light held as flat families with soft, slightly wobbling transitions
  vec3 snowSh=vec3(.0210,.0430,.1150), snowMid=vec3(.0800,.1340,.2600), snowLit=vec3(.3100,.4100,.5700);
  float drift=vn(vec2(vP.x*.034+vn(vP.xz*.012)*2.6,vP.z*.0075));               // long wind-packed bands: no slope is one flat tone
  float tn=lit+(n1-.5)*.07-(uFar>.5?0.:.24*smoothstep(.38,.72,drift)*mix(.35,1.,smoothstep(2200.,300.,dist)));
  vec3 snow=mix(snowSh,snowMid,smoothstep(.08,.26,tn)*.8+.2*smoothstep(0.,.42,tn));
  snow=mix(snow,snowLit,smoothstep(.50,.78,tn)*.6+.4*smoothstep(.40,1.,tn));
  snow*=mix(.55,1.,ao);if(uFar>.5)snow*=.78;
  // aurora ambient: green comes from up-facing, unlit areas only
  float up=clamp(Ns.y,0.,1.);vec3 aur=texture2D(uAur,vec2(.5+clamp(-vP.x/10000.,-.12,.12),.30)).rgb;
  snow+=aur*vec3(.30,.34,.34)*up*up*(1.-.6*lit)*ao*.17;
  // micro-glints: a sparse scatter near the skis, never a texture; fades before cells go sub-pixel
  vec3 H=normalize(uMoon+V);float gl=0.;
  if(uFar<.5&&dist<60.)for(int i=0;i<2;i++){float sc=i==0?70.:26.;vec2 c=vP.xz*sc;vec2 id=floor(c);vec2 r=h22(id+float(i)*37.);
    vec3 fN=normalize(Ns+vec3(r.x-.5,0.,r.y-.5)*1.1);float d=length(fract(c)-.5-(r-.5)*.5);
    gl+=pow(max(dot(fN,H),0.),320.)*smoothstep(.15,.03,d)*(1.-smoothstep(i==0?4.:10.,i==0?10.:34.,dist));}
  snow+=vec3(.80,.90,1.)*gl*smoothstep(.40,.62,tn)*1.5;
  // grazing forward scatter silver rim
  float fr=pow(1.-max(dot(Ns,V),0.),4.);snow+=vec3(.16,.22,.32)*fr*sh*max(dot(-V,uMoon)*.5+.5,0.);
  // gabbro as three flat value planes: silhouette first, no grain
  float pl=max(dot(normalize(N+vec3(n2-.5,0.,n1-.5)*.5),uMoon),0.)*sh;
  vec3 rk=mix(vec3(.0075,.0110,.0230),vec3(.0230,.0330,.0590),smoothstep(.06,.16,pl));
  rk=mix(rk,vec3(.0400,.0600,.1050),smoothstep(.42,.54,pl))*mix(.7,1.,ao);
  vec3 c=mix(snow,rk,rock);
  float vd=distance(vP,uVillage);
  if(uFar<.5&&vd<150.){c+=vec3(.42,.17,.045)*(1.-rock*.8)*exp(-vd/22.)*.8;           // broad beacon pool, readable from the summit
   for(int i=0;i<NL;i++){vec4 l=uL[i];if(l.w<=0.)continue; // warm window/lantern pools
    vec3 L=l.xyz-vP;float d2=dot(L,L);
    c+=mix(vec3(.90,.36,.085),vec3(.16,.060,.014),rock)*l.w*(.25+.75*max(dot(Ns,L/sqrt(d2)),0.))/(1.+d2*.11);}}
  c=aerial(c,cameraPosition,vP);
  gl_FragColor=vec4(c,1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
