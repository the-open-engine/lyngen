import { COMMON } from './common.glsl';

export const auroraVS = /* glsl */ `
varying vec2 vUv;
void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}
`;

/**
 * Folded curtains in (azimuth, elevation), rendered into a half-float panorama.
 * Each sheet hangs at a fixed altitude, so its hem height gives its distance: near folds sit higher and tower taller.
 * Where a sheet turns edge-on the eye looks through more of it, which is what makes real pleats glow.
 */
export const auroraFS = /* glsl */ `
uniform float uTime;uniform vec2 uSeed;varying vec2 vUv;${COMMON}
float tx(vec2 p){return texture2D(uNoise,p).b;}
// smooth folding line, value and slope
vec2 fold(float a,float ph,float t){
  vec4 f=vec4(1.35,2.9,6.3,13.7),w=vec4(.52,.27,.115,.048),q=a*f+vec4(ph,ph*1.7+1.,ph*2.3+4.,ph*.7+2.)+t*vec4(.5,-.8,1.3,-2.1);
  return vec2(dot(sin(q),w),dot(cos(q)*f,w));}
// base: hem elevation, amp: fold depth, tall: height of the sheet relative to its hem, hero: how firmly the hem is pinned over the drop-in
vec3 sheet(float az,float el,float base,float amp,float tall,float ph,float gain,float tilt,float hero){
  float t=uTime*.022,pin=hero*exp(-az*az*.55);
  float a=az+.16*sin(az*2.3+ph+t)*(1.-pin*.4);                              // sheets drift sideways into S-bends
  vec2 f=fold(a,ph,t);
  float s=amp*mix(1.,.55,pin),hem=base*exp(s*f.x+tilt*az*mix(1.,.7,pin)),x=(el-hem)/(tall*(.45+.55*hem/base));
  if(x<-.12)return vec3(0.);
  float edge=sqrt(1.+pow(s*f.y*1.15,2.))/1.18;                              // pleats seen edge-on
  float u=a*2.1+f.x*.55+ph;                                                  // rays follow the cloth
  float broad=tx(vec2(u*.085,t*.05+ph)),mid=tx(vec2(u*.36+t*.03,.31+t*.09)),thin=tx(vec2(u*1.35-t*.05,.67+t*.16));
  float reach=.36+.98*smoothstep(.25,.78,broad*.55+mid*.45);                // some rays climb, some stay low
  float y=max(x,0.)/reach;
  float ray=mix(1.,.24+1.58*smoothstep(.30,.76,mid*.60+thin*.40),smoothstep(-.02,.30,x)*.85+.12);
  float gate=smoothstep(.40,.66,texture2D(uNoise,vec2(a*.135+ph*.37-t*.03,ph*.11)).a);gate=max(gate,pin*.92);
  float hemline=smoothstep(-.055,.05,x);
  float body=hemline*(.62*exp(-y*2.6)+.38*exp(-y*1.05));
  float brow=exp(-pow((x-.055)/.075,2.))*.50;                                // the bright lower border
  vec3 emerald=vec3(.075,.620,.205),teal=vec3(.012,.290,.190),violet=vec3(.270,.105,.440);
  vec3 c=mix(mix(emerald,teal,smoothstep(.06,.62,y)),violet,smoothstep(.28,1.05,y)*.90)*body+mix(emerald,vec3(.26,.80,.34),.55)*brow*(.5+.8*mid);
  c+=violet*smoothstep(.40,1.15,y)*exp(-y*.62)*.44;                          // the curtain goes out in violet, not in green
  return c*ray*edge*gate*gain;}
void main(){
  float az=(vUv.x-.5)*6.28318,el=vUv.y*1.31,p=uSeed.y,s=uSeed.x<0.?-1.:1.;
  vec3 c=sheet(az,el,.152,.36,.235,p,.62,.22*s,1.);                           // the ribbon over the fjord
  c+=sheet(az,el,.270,.50,.26,p+.55,.24,.34*s,.45);                          // its paler twin, one fold behind
  c+=sheet(az,el,.60,.36,.42,p+3.1,.26,-.20*s,.10);                           // high sweep overhead
  c+=sheet(az-2.1*s,el,.20,.42,.30,p+5.3,.36,.10,0.);                         // side skies
  c+=sheet(az+2.3*s,el,.30,.40,.34,p+7.7,.30,-.12,0.);
  c+=vec3(.0010,.0105,.0085)*smoothstep(.0,.30,el)*smoothstep(1.25,.45,el);   // diffuse airglow
  c*=smoothstep(3.14,2.75,abs(az))*smoothstep(1.31,.95,el);
  gl_FragColor=vec4(c,1.);
}
`;
