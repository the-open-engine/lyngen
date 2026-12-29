import { COMMON } from './common.glsl';

export const auroraVS = /* glsl */ `
varying vec2 vUv;
void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}
`;

/** Three folding curtains, rendered into a half-float panorama. */
export const auroraFS = /* glsl */ `
uniform float uTime;uniform vec2 uSeed;varying vec2 vUv;${COMMON}
// one curtain: a folded sheet whose lower hem is a curve in (azimuth, elevation)
vec4 curtain(float az,float el,float base,float amp,float hgt,float freq,float ph,float gain,float anchor){
  float t=uTime*.018;
  float fold=(fbm(vec2(az*freq+ph+t,ph*3.1+t*.6))-.5)*2.;
  float hero=anchor*exp(-az*az*1.6);                            // lowest curtain always hangs over the drop-in line
  float hem=mix(base+amp*fold+.05*sin(az*2.1+ph),.095+.035*fold+.05*az,hero);
  float x=el-hem;
  float along=az*freq*7.+fold*5.+ph*11.;                       // ray coordinate bends with the fold
  float ray=.30+.55*vn(vec2(along*2.2,t*2.3))+.75*pow(vn(vec2(along*9.-t*4.,t*3.1)),2.)*smoothstep(-.01,.10,x);
  float h=hgt*(.7+.6*vn(vec2(along*.6,ph)));
  float body=smoothstep(-.022,.030,x)*exp(-max(x,0.)/h);       // crisp hem, long upward decay
  float gate=smoothstep(.22,.62,fbm(vec2(az*.9+ph*5.-t*.5,ph)));gate=max(gate,hero*.85);// patchy in azimuth
  return vec4(body*ray*gate*gain, x/h, 0,0);
}
void main(){
  float az=(vUv.x-.5)*6.28318, el=vUv.y*1.31;
  vec3 lo=vec3(.070,.600,.215), mid=vec3(.018,.340,.190), hi=vec3(.120,.070,.240);
  vec3 c=vec3(0);
  for(int i=0;i<3;i++){
    float f=float(i);
    vec4 k=curtain(az,el,.13+.19*f+uSeed.x*.03,.12+.05*f,.13+.04*f,.85-.16*f,uSeed.y+f*2.37,i==0?1.:i==1?.72:.42,i==0?1.:0.);
    vec3 tint=mix(lo,mid,smoothstep(0.,1.1,k.y));tint=mix(tint,hi,smoothstep(1.1,2.8,k.y));
    c+=tint*k.x;
  }
  c+=vec3(.001,.012,.010)*smoothstep(.0,.35,el)*smoothstep(1.2,.4,el); // diffuse airglow veil
  c*=smoothstep(3.05,2.1,abs(az))*smoothstep(1.31,.95,el);
  gl_FragColor=vec4(c,1.);
}
`;
