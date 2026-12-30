/** Hashes, value noise, a four-octave fbm and the shared tileable noise texture (R fbm, G ridged, B fine fbm, A second fbm). */
export const COMMON = /* glsl */ `
uniform sampler2D uNoise;
float h21(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
vec2 h22(vec2 p){vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));q+=dot(q,q.yzx+33.33);return fract((q.xx+q.yz)*q.zy);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+1.),f.x),f.y);}
float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*vn(p);p=mat2(1.6,1.2,-1.2,1.6)*p;a*=.5;}return s;}
`;

/** The painted snow every surface shares: tn is moonlight 0..1, up the upward facing, ao occlusion. */
export const SNOW = /* glsl */ `
vec3 snowRamp(float tn,float up,float ao){
  vec3 shade=mix(vec3(.0085,.0230,.0880),vec3(.0190,.0490,.1500),clamp(up,0.,1.)*mix(.35,1.,ao));
  vec3 half_=vec3(.0560,.1180,.2850),light=vec3(.2050,.3300,.5500),crest=vec3(.5200,.6900,.8800);
  vec3 c=mix(shade,half_,smoothstep(.05,.34,tn));c=mix(c,light,smoothstep(.34,.82,tn));c=mix(c,crest,smoothstep(.78,1.10,tn)*.80);
  return c*mix(.50,1.,ao);}
`;
