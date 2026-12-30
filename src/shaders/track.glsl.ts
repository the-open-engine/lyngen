import { COMMON } from './common.glsl';
import { SKY } from './sky.glsl';

/** Ribbon vertex stage. */
export const trackVS = /* glsl */ `
attribute vec4 aT;                                  // x across [-1,1], y along (m), z carve depth 0..1, w signed bank: which side the snow was thrown to
attribute vec2 aS;                                  // world direction across the ribbon
varying vec4 vT;varying vec3 vP;varying vec2 vS;void main(){vT=aT;vS=aS;vP=position;gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);
  // distant slopes are drawn coarser than the field the ribbon lies on: test depth as if it lay a little nearer the eye
  vec3 v=cameraPosition-position;float d=length(v);vec4 q=projectionMatrix*viewMatrix*vec4(position+v/d*clamp((d-3.)*.055,.06,7.),1.);gl_Position.z=q.z/q.w*gl_Position.w;}
`;

/**
 * A pressed groove with a thrown berm, shaded from its own profile with the same moon and snow ramp as the slope,
 * so a track reads as displaced snow rather than paint.
 */
export const trackFS = /* glsl */ `
varying vec4 vT;varying vec3 vP;varying vec2 vS;uniform sampler2D uTerr,uSnowT;${COMMON}${SKY}
float pw;                                                                                 // ribbon widths per pixel: the profile softens instead of breaking into dashes
float H(float x,float bank,float d){float ax=abs(x);
  float cut=-smoothstep(.62+.5*pw,.42-.5*pw,ax);                                                         // flat-bottomed groove
  float w=1./sqrt(1.+22.*pw*pw);                                                                         // seen edge-on the berm spreads over its pixels instead of sparkling along the ribbon
  float lip=w*(exp(-pow((x-.70*sign(bank))*5.2*w,2.))*(.35+.85*abs(bank))+exp(-pow((x+.66*sign(bank))*7.*w,2.))*.26)*(1.-.6*pw);
  return (cut*.85+lip)*d;}
void main(){pw=clamp(length(vec2(dFdx(vT.x),dFdy(vT.x)))*.8,0.,1.);
  float n=texture2D(uNoise,vec2(vT.y*.31,vT.x*.12)).b-.5,line=texture2D(uNoise,vec2(vT.y*.021,vT.x*.55+.3)).b-.5,m=texture2D(uNoise,vP.xz*1.7).b-.5;
  n*=(1.-smoothstep(25.,90.,distance(vP,cameraPosition)))*(1.-pw);float x=vT.x+n*.26,b=vT.w+sign(vT.w+1e-4)*.001,d=vT.z,e=.05,dist=distance(vP,cameraPosition);
  float h=H(x,b,d),g=(H(x+e,b,d)-H(x-e,b,d))/(2.*e);
  vec4 t=texture2D(uTerr,vec2((vP.x+600.)/1200.,(300.-vP.z)/2000.)*vec2(480./481.,800./801.)+vec2(.5/481.,.5/801.));
  vec3 N;N.xz=t.xy*2.-1.;N.y=sqrt(max(0.,1.-dot(N.xz,N.xz)));
  N=normalize(N-vec3(vS.x,0.,vS.y)*g*mix(.24,.38,smoothstep(3.,16.,dist))+vec3(vS.x,0.,vS.y)*line*.5*smoothstep(-.2,-.7,h)+vec3(m,0.,n)*.55*smoothstep(-.1,.35,h));             // crumbled snow on the berm
  float lit=smoothstep(-.08,.94,dot(N,uMoon))*t.z,cav=smoothstep(.0,-.75,h);
  vec3 c=mix(vec3(.0110,.0300,.1050),vec3(.0560,.1180,.2850),smoothstep(.05,.34,lit));c=mix(c,vec3(.2050,.3300,.5500),smoothstep(.34,.82,lit));c=mix(c,vec3(.60,.77,.93),smoothstep(.80,1.02,lit));
  c*=mix(vec3(1.),vec3(.17,.33,.54),cav*(.92+.35*line*(1.-pw)));c+=vec3(.20,.31,.42)*max(h,0.)*.22*t.z+vec3(.004,.034,.022)*(1.-lit);
  vec3 V=normalize(cameraPosition-vP);c+=vec3(.9,1.,1.1)*pow(max(dot(N,normalize(uMoon+V)),0.),60.)*cav*.30*t.z;   // polished base of the groove
  float a=max(smoothstep(.60,.40,abs(x)),smoothstep(.05,.30,max(h,0.)))*mix(.55,1.,d)*smoothstep(0.,.22,d)*smoothstep(1.,max(.45,.90-1.2*pw),abs(vT.x));
  a*=1.-smoothstep(170.,420.,dist);if(a<.01)discard;
  gl_FragColor=vec4(aerial(c,cameraPosition,vP),a);
}
`;
