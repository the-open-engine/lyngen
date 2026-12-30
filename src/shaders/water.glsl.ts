import { COMMON } from './common.glsl';
import { SKY } from './sky.glsl';
import { POLAR } from './terrain.glsl';

export const waterVS = /* glsl */ `
varying vec3 vP;
void main(){vec4 p=modelMatrix*vec4(position,1.);vP=p.xyz;gl_Position=projectionMatrix*viewMatrix*p;}
`;

/**
 * Fjord. Far away it mirrors the sky function, the aurora panorama and a baked horizon; near the village a real
 * mirror image of the shore takes over. Lamps along the far shore live in one azimuth map, so any number of them
 * costs a single lookup, and each one stretches into a broken column toward the eye.
 */
export const waterFS = /* glsl */ `
#define NL 12
varying vec3 vP;uniform float uTime,uMirOn;uniform vec4 uL[NL];uniform sampler2D uHor,uWaveT,uShore,uMir;uniform vec2 uRes;${COMMON}${SKY}${POLAR}
void main(){
  vec3 V=cameraPosition-vP;float dist=length(V);V/=dist;float t=uTime;
  // slicks and cat's-paws (photo 03): long wind lanes lying across the fjord
  float lane=texture2D(uNoise,vP.xz*vec2(.00021,.00060)+t*.0004).r,paw=texture2D(uNoise,vP.xz*vec2(.0011,.0031)-t*.0011).a;
  float wind=smoothstep(.36,.66,lane*.62+paw*.38);
  vec2 a=texture2D(uWaveT,vP.xz*vec2(.030,.052)+vec2(t*.006,t*.017)).xy*2.-1.,b=texture2D(uWaveT,vP.zx*vec2(.094,.071)+vec2(-t*.021,t*.012)).xy*2.-1.,
       e=texture2D(uWaveT,vP.xz*vec2(.0043,.0090)+vec2(-t*.0012,t*.0026)).xy*2.-1.;
  vec2 f=texture2D(uWaveT,vP.xz*vec2(.33,.15)+vec2(t*.031,-t*.052)).xy*2.-1.,g2=texture2D(uWaveT,vP.xz*vec2(.150,.062)+vec2(-t*.024,t*.016)).xy*2.-1.;   // hand-sized ripples by the pier
  float rough=.30+.70*wind,far_=smoothstep(40.,420.,dist),nr=1.-smoothstep(25.,170.,dist);
  vec2 s=(a*mix(.26,.62,far_)+b.yx*.40*(1.-smoothstep(60.,260.,dist))*.6+e*mix(.04,.85,far_)+(f*.55+g2*.75)*nr)*rough*.105;
  vec3 N=normalize(vec3(-s.x,1.,-s.y)),R=reflect(-V,N);R.y=abs(R.y);
  float lanes=smoothstep(.30,.80,texture2D(uNoise,vP.xz*vec2(.00055,.0052)+e*.02+vec2(t*.0005,-t*.0016)).r+(a.y+e.y)*.35)*(1.-.45*wind);          // light lies on the slicks, breaks on the ruffled lanes
  float F=.02+.98*pow(1.-max(dot(N,V),0.),5.);
  // reflections stretch vertically with roughness: four taps in elevation
  vec3 rf=vec3(0.);for(int i=0;i<4;i++){vec3 d=normalize(R+vec3(0.,float(i)*.075*(.30+rough),0.));
    float az=atan(d.x,-d.z),hz=texture2D(uHor,vec2(az/6.28318+.5,.5)).r;
    vec3 mt=mix(vec3(.0085,.0150,.0330),vec3(.0480,.0800,.1400),smoothstep(.25,1.,d.y/max(hz,.001))*(.55+.45*texture2D(uNoise,vec2(az*2.3,d.y*4.)).r));
    vec3 au=texture2D(uAur,aurUv(d)).rgb;
    rf+=mix(mt,skyBase(d)*.85+au*(.34+.95*lanes),smoothstep(-.010,.014,d.y-hz));}
  rf*=.25;
  if(uMirOn>.001){
    // the mirror camera draws the shore into screen space; ripples smear it into vertical strokes
    vec2 uv=gl_FragCoord.xy/uRes;uv.x=1.-uv.x;float k=clamp(1.-dist/900.,.0,1.);vec2 vd=V.xz/max(length(V.xz),1e-4),sv=vec2(dot(s,vec2(vd.y,-vd.x)),dot(s,vd));   // slope across and along the sight line
    vec2 o=vec2(sv.x*.16,sv.y*.95)*(.35+.65*k)*mix(.62,1.,smoothstep(8.,45.,dist));
    vec3 m=vec3(0.);float ww=0.;for(int i=0;i<6;i++){float j=(float(i)-2.2)*.0115*(1.+2.2*rough)*(1.+.9*(1.-smoothstep(6.,50.,dist)));float g=exp(-j*j*420.);
      m+=texture2D(uMir,clamp(uv+o+vec2(0.,j),.002,.998)).rgb*g;ww+=g;}
    rf=mix(rf,m/ww,uMirOn*(1.-smoothstep(500.,1100.,dist)));}
  vec3 deep=mix(vec3(.0016,.0048,.0150),vec3(.0062,.0165,.0460),wind);
  vec3 c=mix(deep,rf,clamp(F*1.12+.014,0.,1.));
  // the curtain's own light on the water: wide emerald lanes torn by ripples, seen even when looking steeply down
  {float az=atan(R.x,-R.z),el=asin(clamp(R.y,0.,1.));vec3 sh=vec3(0.);
   for(int i=0;i<3;i++){float o=float(i)-1.;sh+=texture2D(uAur,vec2((az+o*.11)/(2.*AZ)+.5,(mix(.24,el,.45)+o*.06)/EL)).rgb;}
   float tear=smoothstep(.34,.70,texture2D(uNoise,vP.xz*vec2(.0021,.0105)+e*.05+vec2(t*.0011,-t*.0025)).r*.62+(a.y+b.x)*.16+.38*paw);
   c+=sh*.333*vec3(.55,1.,1.05)*(.10+.90*lanes)*(.16+.84*tear)*mix(.50,1.75,smoothstep(420.,900.,cameraPosition.y))*smoothstep(260.,1100.,dist);}
  c+=vec3(.030,.055,.095)*wind*pow(max(dot(N,normalize(uMoon+V)),0.),40.)*.8;                 // moon on ruffled water
  // far-shore lamps: carry this pixel's sight line on to the shoreline circle and look the lamp up by azimuth
  {vec2 d=-V.xz/max(length(V.xz),1e-4),o=vP.xz-vec2(0.,-800.);float bq=dot(o,d),rr=3080.;
   float disc=bq*bq-dot(o,o)+rr*rr;
   if(disc>0.){float far=-bq+sqrt(disc);
     if(far>0.){vec2 h=vP.xz+d*far;float az=polar(h).x+s.x*.030*smoothstep(3000.,200.,far)+(paw-.5)*.0010;
       vec4 l=texture2D(uShore,vec2(az/6.28318+.5,.5));
       vec3 L=normalize(vec3(d.x*far,11.,d.y*far)),H=normalize(L+V);float tilt=dot(-H.xz/H.y,d);
       float sg=.034+.040*wind+.03*l.b,col=exp(-tilt*tilt/(2.*sg*sg));
       float brk=mix(1.,smoothstep(.30,.78,a.y*1.5+.5+e.y*1.2+b.x*.8),.86);                           // columns break into dashes
       float fr=.03+.97*pow(1.-max(dot(H,V),0.),5.);
       c+=(vec3(1.,.50,.150)*l.g+vec3(1.,.44,.12)*l.r*.050)*col*brk*fr*5.2*smoothstep(30.,420.,far);}}}
  // village lamps: Gaussian slope lobe around the half vector
  if(uMirOn>.001)for(int i=0;i<NL;i++){vec4 l=uL[i];if(l.w<=0.)continue;
    vec3 L=l.xyz-vP;float ld=length(L);L/=ld;vec3 H=normalize(L+V);
    vec2 q=-H.xz/H.y-s*1.9,vh=normalize(V.xz);float qa=dot(q,vh),qc=dot(q,vec2(-vh.y,vh.x))*2.6;
    float sg=.105,g=exp(-(qa*qa+qc*qc)/(2.*sg*sg)),fr=.03+.97*pow(1.-max(dot(H,V),0.),5.);
    c+=vec3(1.,.47,.125)*g*fr*l.w*uMirOn*(.35+.65*smoothstep(.30,.72,a.y+.5+b.x*.5))*260./(260.+ld*ld)*3.4;}
  // haze lies lighter on the water than on the slopes, so the fjord keeps its depth
  float l=dist;vec3 hz=hazeTint(-V,l);c=mix(c,hz,hazeAmount(l,60.,cameraPosition.y)*.62);
  gl_FragColor=vec4(c,1.);
}
`;
