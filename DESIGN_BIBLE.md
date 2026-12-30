# LYNGEN: Design Bible

**North star: the feeling, not the photograph.** One breath at the top of a blue world, then sixty to ninety seconds of falling toward a warm light. Per founder direction, the photos in `art-references/` are anchors for *mood, lighting, colour harmony and scale*. They are not a photorealism test. We paint Lyngen: big value shapes, clean silhouettes, luminous air, long downhill lines.

When a choice is unclear, take the first option that applies:
1. Silhouette over detail. If a shape does not read as a flat cut-out, fix the shape rather than adding texture.
2. Flow over scenery. Every line near the skis points downhill.
3. One warm thing. Amber belongs to people (cabins, lanterns, far-shore lights) and nothing else.
4. Quiet over busy. Noise may bend an edge or a fold. It never covers a surface.

Never: neon, purple-pink skies, pure white or pure black, photo grain, high-frequency rock or snow texture, outlines, lens dirt, chromatic aberration.

All GLSL here and all TypeScript terrain code in `ARCHITECTURE.md` was compiled and rendered on three r175 / SwiftShader with zero warnings, on seeds `lyngen-001..003`. Treat the constants as tuned starting values. Stage 3 rebuilt most shaders and the interface: for those, `ARCHITECTURE.md` §14 and the source are current, and the listings below record the original intent.

---

## 1. What each photograph gives us

| Reference | Take | Leave |
|---|---|---|
| `01-lyngen-fjord-aurora` | Moon raking from the left; cool snow against near-black slopes; thin, separate amber columns on still water; pyramid peak silhouettes | Panorama distortion, shoreline scrub |
| `02-lyngen-alps-aurora` | Teal-to-emerald sky harmony; aurora as calm horizontal ribbons; dark conifers as cut-outs; frosted ground | Yellow-green cast, twig detail |
| `03-lyngen-freeride-ski` | **Scale and flow**: slope falling straight into a huge blue fjord; wind grooves as downhill lines; matte cat's-paw patches on water; skier's flexed, forward stance | Daylight exposure, loud gear, logos |
| `04-fjord-rorbuer-aurora` | Layered folding curtains with a crisp lower hem behind black peaks; village as a compact ember; broken gold reflections | Crushed blacks, saturated single green |

## 2. Colour script

Renderer: `NeutralToneMapping`, exposure `1.0`, sRGB output. *Linear* is what goes in the shader. *On screen* is that value after tone mapping, for eyedropper checks.

| Role | Linear RGB | On screen | Photo anchor (measured mean) |
|---|---|---|---|
| Sky zenith | `.008 .018 .048` | `#011A39` | 01 zenith `#162236` |
| Sky mid | `.020 .050 .115` | `#083358` | 01 mid `#273957` |
| Twilight horizon | `.075 .138 .225` | `#355877` | 01 horizon `#48556E` |
| Horizon ember (fjord mouth, 30% max) | `.210 .160 .150` | `#73615D` | 02 horizon `#6B7366` |
| Snow, moonlit | `.310 .410 .570` | `#8EA4C0` | 01 foreground `#929AA3`, 03 `#9BA2B5` |
| Snow, half-tone | `.080 .134 .260` | `#385681` | 03 groove `#969EB3`, taken to dusk |
| Snow, shadow indigo-cobalt | `.021 .043 .115` | `#092C58` | authored |
| Snow crest / track berm | `.360 .470 .640` | `#99AFCB` | 01 lit peak `#A6AAAB` |
| Gabbro: shadow / turn / lit | `.0075 .011 .023` / `.023 .033 .059` / `.040 .060 .105` | near-black navy to slate | 04 peak `#080403`, 01 slope `#45454A` |
| Fjord deep / wind-ruffled | `.004 .010 .026` / `.011 .027 .068` | `#001229` / `#022344` | 03 `#405B88`, 01 `#0D0D0E` |
| Aurora core emerald | `.070 .600 .215` | `#31C574` | 01 `#45826E`, 02 `#91E58B` |
| Aurora mid teal | `.018 .340 .190` | `#079A74` | 02 sky `#2C7D85` |
| Aurora upper violet | `.120 .070 .240` | `#50317C` | 01 violet haze `#374764` |
| Lamp, near | `1.00 .50 .14` | `#F0AE59` | 04 village `#A88055` |
| Lamp, far shore | `1.00 .60 .24` | `#F0BD79` | 04 streak `#D4BEA2` |

**Balance by frame area:** 70% blue family, 15% near-black, 8–12% emerald, under 2% amber. Red appears only in the cabins and the skier's accent.

**Along the run:** *summit* is cold and open, with the aurora at the top edge → *bowl* has the widest light/shadow shapes → *couloir* is darkest and closest, with trees as black cut-outs → *apron* warms from blue to lavender to amber as the village pool reaches the snow.

**Light:** one moon, 62° left of the fall line, 22° high, normally out of frame. It rakes the flutes, leaves right-hand bowls in cobalt, and backlights powder. Aurora adds a faint green lift to shaded, up-facing snow. Never let the snow read as green.

## 3. The mountain

Axes: `+Y` up, metres, fjord surface `y = 0`. Descent runs along `-Z`; downslope distance `d = -z`. Exact generator in `ARCHITECTURE.md` §4.

| Zone | d (m) | Elevation | Line slope | Character |
|---|---|---|---|---|
| Summit arête | -7…60 | 950 ±18 → ~905 | drop to ~42° | Narrow perch, saw-toothed ridge left and right, spindrift |
| Upper bowl | 60–420 | → ~625 | 34–42° | Wind-fluted, opens from 140 to 270 m wide, gabbro ribs on both walls, first lip |
| Rib field | 420–700 | → ~450 | 28–36° | Ribs step in, isolated outcrops, the line starts to meander |
| Rollers | 700–950 | → ~280 | 26–42° | Lips every 165–250 m: 26 m ramp, 6 m drop, 1.5–2.8 m high |
| Tree couloir | 950–1350 | → ~72 | 21–32° | Narrows to ~85 m half-width; spruce on the flanks, birch at the edges |
| Apron | 1350–1580 | → ~3 | 29° → 5° | Opens wide, no obstacles on the line, village straight ahead |
| Shore | ~1622 ±10 | 0 | flat | Pier, cabins, boat |

- **Promise at the top:** from the opening camera the village is always in line of sight (60 of 60 test seeds, ≥2.4 m clearance).
- **Main line stays snow.** Rock lives on ribs, walls and outcrops where slope exceeds ~47–50°.
- **Far range:** 700–1130 m peaks, 3.5–7 km beyond the shore, more snow than rock, with one low gap at the fjord mouth so the eye can escape.

**Trees.** Spruce 5–11 m: five stacked, drooping cones with irregular scalloped hems, near-black green `.0103 .0232 .0194`, thick snow on upper faces. Birch 3–6 m: one bent trunk with 6–9 upswept branches, pale bark `.16 .17 .19`, no leaves. Group in clumps of 5–14 with clear lanes at least 9 m wide. Trees frame the line; they never carpet it.

**Village (`village.x`, side `±1`).** Six rorbuer in two staggered rows along the shore, 13 m apart, front row half on stilts over the water. Each is 7 × 9 m, 3 m walls, 42° gable, 0.35 m snow slab on the roof, white corner boards and window frames, 2–4 lit windows, one chimney. Walls: Falu red `.1022 .0130 .0103`, alternates `.1946 .0232 .0160` and `.0423 .0070 .0060`. Pier: at `village.x + 44*side`, 38 m long, 2.6 m wide, plank deck on posts, three lanterns. Boat: 7 m sjark, dark hull, white wheelhouse, one lamp, bobbing ±6 cm. Racks and barrels are optional and stay in silhouette.

From the summit the village is only a few pixels tall, so add one additive radial glow sprite at the village, 34 m wide, colour `.42 .17 .045`, with a minimum on-screen size of 18 px. It should read as an ember, not a flare.

## 4. Shaders

Files are TypeScript template strings in `src/shaders/`; `${COMMON}` and `${SKY}` are string includes. Shared uniforms (`uTime uAur uMoon uVillage uL[20] uSim`) are **single objects shared by reference** across materials. `uL[i] = (x, y, z, intensity)`: positive intensity is a village lamp, negative marks a far-shore lamp, zero is off. Put 10 near lamps (7 windows, 3 pier lanterns, intensity .7–1.2) and 10 far lamps in 3–4 uneven clusters on the far shoreline (radius ≈3050 m about `(0,-800)`, intensity .6–1.3).

### 4.1 Common and sky: `common.glsl.ts`, `sky.glsl.ts`

```glsl
//#block COMMON
float h21(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
vec2 h22(vec2 p){vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));q+=dot(q,q.yzx+33.33);return fract((q.xx+q.yz)*q.zy);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+1.),f.x),f.y);}
float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*vn(p);p=mat2(1.6,1.2,-1.2,1.6)*p;a*=.5;}return s;}
```

```glsl
//#block SKY  (starts with the aurora lookup)
const float AZ=1.92, EL=1.31; // +-110deg, 0..75deg
vec2 aurUv(vec3 d){return vec2(atan(d.x,-d.z)/(2.*AZ)+.5, asin(clamp(d.y,-1.,1.))/EL);}
uniform sampler2D uAur;uniform vec3 uMoon;
vec3 skyBase(vec3 d){
  float e=max(d.y,0.);
  vec3 zen=vec3(.0080,.0180,.0480), mid=vec3(.0200,.0500,.1150), hor=vec3(.0750,.1380,.2250), warm=vec3(.2100,.1600,.1500);
  vec3 c=mix(hor,mid,smoothstep(0.,.20,e));c=mix(c,zen,smoothstep(.14,.75,e));
  float west=max(dot(normalize(vec3(d.x,0,d.z)),normalize(vec3(-.42,0,-.91))),0.);
  c=mix(c,warm,.30*pow(west,5.)*exp(-e*13.));
  float m=max(dot(d,uMoon),0.);c+=vec3(.10,.14,.20)*(pow(m,24.)*.35+pow(m,400.)*.6);
  return c;}
vec3 skyFull(vec3 d){return skyBase(d)+texture2D(uAur,aurUv(d)).rgb*step(0.,d.y);}
vec3 aerial(vec3 col,vec3 cam,vec3 p){vec3 v=p-cam;float l=length(v);vec3 d=v/l;
  float f=1.-exp(-l*.000155*mix(1.35,.65,clamp(p.y/900.,0.,1.)));
  return mix(col,skyBase(normalize(vec3(d.x,.035,d.z)))*.82,f);}
```

Sky dome (unit sphere, `BackSide`, no depth test or write, `renderOrder -1`, never culled). Vertex: `vDir = position; gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.);`

```glsl
//#block skyFS
varying vec3 vDir;${COMMON}${SKY}
void main(){vec3 d=normalize(vDir);vec3 c=skyFull(d);
  vec2 q=vec2(atan(d.x,-d.z)*cos(asin(d.y)),asin(d.y))*95.;vec2 id=floor(q);vec2 r=h22(id);
  float m=pow(h21(id+7.),14.);float s=smoothstep(.10,.0,length(fract(q)-.15-.7*r))*m;
  c+=vec3(.75,.85,1.)*s*smoothstep(.04,.30,d.y)*(1.-smoothstep(.05,.30,c.g));
  gl_FragColor=vec4(c,1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
```

### 4.2 Aurora: `aurora.glsl.ts`

Rendered as one full-screen quad into a **1024×384 half-float target** covering azimuth ±110° and elevation 0–75°, refreshed every second frame. Sky, snow, props and water all sample that texture, so its cost is fixed and every reflection agrees with the sky.

Three folding curtains. Each has a crisp lower hem, a long upward decay, vertical rays that bend with the fold, and an emerald → teal → violet ramp by height. The lowest curtain is anchored over the drop-in on every seed. Motion is slow; you notice it has changed rather than seeing it move. `uSeed = (rng*2-1, rng*20)` from stream `sky`. Vertex: `vUv = uv; gl_Position = vec4(position.xy, 0., 1.);` on a 2 × 2 plane.

```glsl
//#block auroraFS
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
  float az=(vUv.x-.5)*3.84, el=vUv.y*1.31;
  vec3 lo=vec3(.070,.600,.215), mid=vec3(.018,.340,.190), hi=vec3(.120,.070,.240);
  vec3 c=vec3(0);
  for(int i=0;i<3;i++){
    float f=float(i);
    vec4 k=curtain(az,el,.13+.19*f+uSeed.x*.03,.12+.05*f,.13+.04*f,.85-.16*f,uSeed.y+f*2.37,i==0?1.:i==1?.72:.42,i==0?1.:0.);
    vec3 tint=mix(lo,mid,smoothstep(0.,1.1,k.y));tint=mix(tint,hi,smoothstep(1.1,2.8,k.y));
    c+=tint*k.x;
  }
  c+=vec3(.001,.012,.010)*smoothstep(.0,.35,el)*smoothstep(1.2,.4,el); // diffuse airglow veil
  c*=smoothstep(1.92,1.35,abs(az))*smoothstep(1.31,.95,el);
  gl_FragColor=vec4(c,1.);
}
```

### 4.3 Snow and rock: `terrain.glsl.ts`

Snow is a **gouache ramp**: shadow, half-tone and light held as flat families with a soft, slightly wobbling edge. Broad flutes give form at distance; long strokes down the fall line give speed underfoot. Rock is three flat value planes with a dry-brush boundary. Glints are a sparse scatter within ~30 m of the lens, only on lit snow. The same shader draws the far range with `uFar = 1`.

`uTerr` is the baked RGBA8 map (normal.x, normal.z, moon visibility, AO), linear filtered. Lighting comes from this map, so geometry LOD changes never change shading. `uSkSh`/`uSkMat` are the skier's shadow depth texture and matrix.

```glsl
//#block terrainVS
varying vec3 vP;varying vec3 vN;void main(){vP=position;vN=normal;gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);}
```

```glsl
//#block terrainFS
#define NL 20
varying vec3 vP;varying vec3 vN;uniform sampler2D uTerr;uniform float uFar;uniform vec3 uVillage;uniform vec4 uL[NL];
uniform sampler2D uSkSh;uniform mat4 uSkMat;${COMMON}${SKY}
float skierShadow(vec3 p){vec4 q=uSkMat*vec4(p,1.);vec3 u=q.xyz*.5+.5;if(min(u.x,u.y)<.01||max(u.x,u.y)>.99||u.z>1.)return 1.;
  float s=0.;for(int i=0;i<4;i++){vec2 o=(vec2(i&1,i>>1)-.5)*1.5/512.;s+=step(u.z-.004,texture2D(uSkSh,u.xy+o).r);}return mix(.18,1.,s*.25);}
void main(){
  vec3 V=cameraPosition-vP;float dist=length(V);V/=dist;
  vec3 N;float sh=1.,ao=1.;
  if(uFar<.5){vec4 t=texture2D(uTerr,vec2((vP.x+600.)/1200.,(300.-vP.z)/2000.)*vec2(480./481.,800./801.)+vec2(.5/481.,.5/801.));
    N.xz=t.xy*2.-1.;N.y=sqrt(max(0.,1.-dot(N.xz,N.xz)));sh=t.z*skierShadow(vP);ao=t.w;}
  else N=normalize(vN);
  float slope=1.-N.y;
  // --- rock: large clean shapes; low-frequency noise only bends the snow/rock boundary like a dry brush edge
  float n1=fbm(vP.xz*(uFar>.5?.004:.030)),n2=vn(vec2(vP.x+vP.z*.35,vP.y*1.9)*(uFar>.5?.012:.10));
  float rock=uFar>.5?smoothstep(.29,.35,slope+(n1-.5)*.20+(n2-.5)*.22)*.94
                    :smoothstep(.315,.350,slope+(n1-.5)*.16+(n2-.5)*.13);
  // --- snow form: broad wind flutes carry the image, near strokes run downhill (wind = +X,-Z)
  float dF=1.-smoothstep(25.,140.,dist),mF=1.-smoothstep(250.,1100.,dist);
  vec2 w=vec2(dot(vP.xz,vec2(.83,-.56)),dot(vP.xz,vec2(.56,.83)));
  float big=vn(w*vec2(.085,.014)+vn(w*.02)*1.5)+.35*vn(w*vec2(.21,.030))-.67;
  float fine=vn(vec2(vP.x*.75+vn(vP.xz*.05)*4.,vP.z*.045))-.5;            // long strokes down the fall line = flow
  vec3 Ns=normalize(N-vec3(.83,0,-.56)*big*.40*mF-vec3(1.,0,0)*fine*.34*dF);
  float lit=smoothstep(-.10,.88,dot(Ns,uMoon))*sh;
  // --- gouache ramp: shadow / half-tone / light held as flat families with soft, slightly wobbling transitions
  vec3 snowSh=vec3(.0210,.0430,.1150), snowMid=vec3(.0800,.1340,.2600), snowLit=vec3(.3100,.4100,.5700);
  float tn=lit+(n1-.5)*.07;
  vec3 snow=mix(snowSh,snowMid,smoothstep(.08,.26,tn)*.8+.2*smoothstep(0.,.42,tn));
  snow=mix(snow,snowLit,smoothstep(.44,.64,tn)*.6+.4*smoothstep(.36,1.,tn));
  snow*=mix(.55,1.,ao);
  // aurora ambient: green comes from up-facing, unlit areas only
  float up=clamp(Ns.y,0.,1.);vec3 aur=texture2D(uAur,vec2(.5+clamp(-vP.x/6000.,-.2,.2),.30)).rgb;
  snow+=aur*vec3(.30,.34,.34)*up*up*(1.-.6*lit)*ao*.35;
  // micro-glints: a sparse scatter near the skis, never a texture; fades before cells go sub-pixel
  vec3 H=normalize(uMoon+V);float gl=0.;
  if(uFar<.5&&dist<60.)for(int i=0;i<2;i++){float sc=i==0?70.:26.;vec2 c=vP.xz*sc;vec2 id=floor(c);vec2 r=h22(id+float(i)*37.);
    vec3 fN=normalize(Ns+vec3(r.x-.5,0.,r.y-.5)*1.1);float d=length(fract(c)-.5-(r-.5)*.5);
    gl+=pow(max(dot(fN,H),0.),320.)*smoothstep(.26,.05,d)*(1.-smoothstep(i==0?4.:10.,i==0?10.:34.,dist));}
  snow+=vec3(.80,.90,1.)*gl*smoothstep(.40,.62,tn)*1.5;
  // grazing forward scatter silver rim
  float fr=pow(1.-max(dot(Ns,V),0.),4.);snow+=vec3(.16,.22,.32)*fr*sh*max(dot(-V,uMoon)*.5+.5,0.);
  // gabbro as three flat value planes: silhouette first, no grain
  float pl=max(dot(normalize(N+vec3(n2-.5,0.,n1-.5)*.5),uMoon),0.)*sh;
  vec3 rk=mix(vec3(.0075,.0110,.0230),vec3(.0230,.0330,.0590),smoothstep(.06,.16,pl));
  rk=mix(rk,vec3(.0400,.0600,.1050),smoothstep(.42,.54,pl))*mix(.7,1.,ao);
  vec3 c=mix(snow,rk,rock);
  float vd=distance(vP,uVillage);
  if(uFar<.5&&vd<150.){c+=vec3(.42,.17,.045)*(1.-rock*.8)*exp(-vd/20.);           // broad beacon pool, readable from the summit
   for(int i=0;i<NL;i++){vec4 l=uL[i];if(l.w<=0.)continue; // warm window/lantern pools
    vec3 L=l.xyz-vP;float d2=dot(L,L);
    c+=mix(vec3(.90,.36,.085),vec3(.16,.060,.014),rock)*l.w*(.25+.75*max(dot(Ns,L/sqrt(d2)),0.))/(1.+d2*.11);}}
  c=aerial(c,cameraPosition,vP);
  gl_FragColor=vec4(c,1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
```

### 4.4 Fjord: `water.glsl.ts`

One flat plane at `y = 0`. It reflects the real sky function, the aurora texture and a baked 1024×1 horizon profile (`uHor.r` = sine of far-range elevation by azimuth, seen from the shore), so no second scene render is needed. Lamp columns come from a Gaussian lobe of wave slopes: they stretch toward the viewer at grazing angles, break with the ripples and stay separate, as in photos 01 and 04. Slick and ruffled patches come from photo 03.

```glsl
//#block waterFS
#define NL 20
varying vec3 vP;uniform float uTime;uniform vec4 uL[NL];uniform sampler2D uHor;${COMMON}${SKY}
vec2 rip(vec2 p,float t){float e=.35;
  #define W(q) (vn(vec2(q.x*.16,q.y*.55)+vec2(t*.10,t*.33))*1.+vn(mat2(.8,.6,-.6,.8)*q*vec2(.7,1.1)-t*.55)*.20)
  float a=W(p);return vec2(W((p+vec2(e,0)))-a,W((p+vec2(0,e)))-a)/e;}
void main(){
  vec3 V=cameraPosition-vP;float dist=length(V);V/=dist;
  float wind=.35+.65*smoothstep(.35,.7,fbm(vP.xz*vec2(.0016,.0045)+uTime*.002)); // slick/cat's-paw patches (photo 03)
  vec2 s=rip(vP.xz,uTime)*.115*wind*(1.-smoothstep(120.,900.,dist)*.85);
  vec3 N=normalize(vec3(-s.x,1.,-s.y));
  vec3 R=reflect(-V,N);R.y=abs(R.y);
  float F=.02+.98*pow(1.-max(dot(N,V),0.),5.);
  // blur reflections vertically with roughness: 3 taps in elevation
  vec3 rf=vec3(0);for(int i=0;i<3;i++){vec3 d=normalize(R+vec3(0,(float(i)*.09)*(.4+wind),0));
    float az=atan(d.x,-d.z);float hz=texture2D(uHor,vec2(az/6.2832+.5,.5)).r;
    vec3 k=skyFull(d);vec3 mt=mix(vec3(.010,.017,.036),vec3(.055,.085,.140),smoothstep(.3,1.,d.y/max(hz,.001)));
    rf+=mix(mt,k,smoothstep(-.012,.012,d.y-hz));}
  rf/=3.;
  vec3 deep=mix(vec3(.0040,.0100,.0260),vec3(.0110,.0270,.0680),wind);
  vec3 c=mix(deep,rf,clamp(F*1.25+.03,0.,1.));
  // lamp columns: Gaussian slope lobe around the half vector -> naturally long vertical streaks at grazing view
  for(int i=0;i<NL;i++){vec4 l=uL[i];float I=abs(l.w),far=step(l.w,0.);if(I<=0.)continue;     // w<0 marks a far-shore lamp
    vec3 L=l.xyz-vP;float ld=length(L);L/=ld;vec3 H=normalize(L+V);
    vec2 q=-H.xz/H.y-s*2.6;float sg=far>.5?.070:.095;
    vec2 vh=normalize(V.xz);float qa=dot(q,vh),qc=dot(q,vec2(-vh.y,vh.x))*2.2; // squeeze laterally: thin columns
    float a=exp(-(qa*qa+qc*qc)/(2.*sg*sg));
    float fr=.03+.97*pow(1.-max(dot(H,V),0.),5.);
    vec3 col=far>.5?vec3(1.,.60,.24):vec3(1.,.50,.14);
    c+=col*a*fr*I*(far>.5?3.2:260./(260.+ld*ld)*2.6);}
  c=aerial(c,cameraPosition,vP);
  gl_FragColor=vec4(c,1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
```

Vertex stage: `varying vec3 vP;` set to the world position.

### 4.5 Props: `prop.glsl.ts` (skier, trees, boulders, cabins, pier, boat)

One lit material for every object keeps the harmony automatic. Attribute `aCol` = linear albedo plus emissive. Works with instancing and skinning. `uSnow = 1` paints snow on up-facing surfaces (trees, boulders, roofs, pier); `uGloss` is .3 for cloth and .9 for skis and goggles.

```glsl
//#block propVS
attribute vec4 aCol;varying vec4 vCol;varying vec3 vP;varying vec3 vN;   // aCol = linear rgb albedo + emissive
#include <common>
#include <skinning_pars_vertex>
void main(){vCol=aCol;
  #include <beginnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  vec4 p=vec4(transformed,1.);vec3 n=objectNormal;
  #ifdef USE_INSTANCING
  p=instanceMatrix*p;n=mat3(instanceMatrix)*n;
  #endif
  p=modelMatrix*p;vP=p.xyz;vN=normalize(mat3(modelMatrix)*n);gl_Position=projectionMatrix*viewMatrix*p;}
```

```glsl
//#block propFS
varying vec4 vCol;varying vec3 vP;varying vec3 vN;uniform vec3 uVillage;uniform float uSnow;uniform float uGloss;${COMMON}${SKY}
void main(){vec3 N=normalize(vN),V=normalize(cameraPosition-vP),H=normalize(V+uMoon);
  vec3 a=vCol.rgb;float cap=uSnow*smoothstep(.35,.75,N.y+(vn(vP.xz*3.)-.5)*.4);a=mix(a,vec3(.62,.70,.80),cap);
  vec3 amb=mix(vec3(.030,.045,.085),vec3(.110,.185,.330),N.y*.5+.5);                    // snow bounce below, sky above
  vec3 aur=texture2D(uAur,vec2(.5,.30)).rgb*max(N.y,0.)*.35;
  float nl=max(dot(N,uMoon),0.);
  vec3 c=a*(amb+aur+vec3(.62,.76,.98)*nl);
  c+=vec3(.40,.52,.72)*pow(1.-max(dot(N,V),0.),3.5)*smoothstep(-.25,.6,dot(N,uMoon))*.55;       // moon rim separates figure from snow
  c+=vec3(.7,.85,1.)*pow(max(dot(N,H),0.),mix(18.,140.,uGloss))*uGloss*.6;
  c+=a*vec3(1.5,.62,.16)*exp(-distance(vP,uVillage)/20.);                                   // village warmth
  c=mix(c,vCol.rgb,vCol.a);                                                               // emissive windows / lanterns
  gl_FragColor=vec4(aerial(c,cameraPosition,vP),1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
```

### 4.6 Powder and tracks: `powder.glsl.ts`, `track.glsl.ts`

Powder is instanced quads whose motion is solved in the vertex shader from spawn data and `uSim`, so pausing freezes it and the CPU only writes new spawns. Puffs are soft-edged gouache dabs, brightest against the moon.

```glsl
//#block powderVS
attribute vec4 aPos;attribute vec4 aVel;            // xyz + birth time ; xyz + life
uniform float uSim;uniform vec3 uMoon;varying vec2 vQ;varying float vA;varying float vG;
void main(){
  float a=uSim-aPos.w,k=clamp(a/aVel.w,0.,1.);vQ=position.xy;
  vA=(a<0.||a>aVel.w)?0.:smoothstep(0.,.06,k)*(1.-k)*(1.-k);                                // fades again near the lens
  float dr=1.9;vec3 p=aPos.xyz+aVel.xyz*(1.-exp(-dr*a))/dr+vec3(.83,.0,-.56)*1.4*a*a*.5;   // drag + wind
  p.y-=.9*a*a;                                                                          // powder floats: ~0.18 g
  float size=mix(.10,.85,sqrt(k))*(.6+.8*fract(aPos.w*91.7));
  vec4 mv=viewMatrix*vec4(p,1.);vec3 V=normalize(p-cameraPosition);
  vG=.85+1.5*pow(max(dot(V,uMoon),0.),3.);                                               // forward scatter = backlit glow
  vA*=smoothstep(1.2,4.5,-mv.z);mv.xy+=position.xy*size*step(.0001,vA);gl_Position=projectionMatrix*mv;}
```

```glsl
//#block powderFS
varying vec2 vQ;varying float vA;varying float vG;
void main(){float r=dot(vQ,vQ)*4.;if(r>1.)discard;float a=smoothstep(1.,.35,r)*vA*.42;
  gl_FragColor=vec4(vec3(.40,.51,.68)*vG,a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
```

Tracks (`transparent`, `depthWrite: false`, `polygonOffset -4/-4`):

```glsl
//#block trackVS
attribute vec3 aT;                                  // x across [-1,1], y along (m), z carve depth 0..1
varying vec3 vT;varying vec3 vP;void main(){vT=aT;vP=position;gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);}
```

```glsl
//#block trackFS
varying vec3 vT;varying vec3 vP;uniform vec3 uMoon;${COMMON}
void main(){float x=vT.x+(vn(vec2(vT.y*3.,vT.x*2.))-.5)*.25;float ax=abs(x);
  float groove=smoothstep(.72,.45,ax),berm=smoothstep(.55,.74,ax)*smoothstep(1.,.80,ax);
  float side=x*sign(-uMoon.x);                                                           // moon-facing wall is lit
  vec3 c=mix(vec3(.018,.036,.098),vec3(.13,.20,.36),smoothstep(-.5,.7,side));
  c=mix(c,vec3(.36,.47,.64),berm);
  float a=max(groove*mix(.45,.92,vT.z),berm*.6*vT.z);
  a*=1.-smoothstep(140.,320.,distance(vP,cameraPosition));if(a<.01)discard;
  gl_FragColor=vec4(c,a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
```

**Spindrift:** 260 instanced streaks (3–7 m × 0.12 m) in a 90 m box that wraps around the camera, drifting along the wind `(.83, 0, -.56)` at 9–14 m/s, 0.2–1.5 m above the snow, alpha ≤ .16. Full strength above 700 m, gone by 450 m, thickest on the arête.

## 5. The skier

A designed figure, readable as a black cut-out at 40 px. Slightly heroic proportions: long legs, compact torso, clear helmet.

| Part | Spec |
|---|---|
| Height | 1.80 m, 7.25 heads. Legs 0.92, torso 0.56, shoulders 0.46 wide |
| Shell jacket | Midnight navy `.0070 .0116 .0242`, boxy hem, raised collar, small 18 L pack |
| Trousers | Deep slate `.0130 .0203 .0369`, loose over the boot |
| Accent | Lingonberry `.5776 .0648 .0252`: one chest-to-shoulder band, pole grips, ski tips. Under 6% of the figure |
| Helmet / goggles | Matte `.0242 .0343 .0648`; one-piece lens, `uGloss .9`, catches the aurora |
| Skis | 1.86 m, 112 mm waist, rockered tips and tails, curved in profile, 0.36 m stance |
| Poles | 1.18 m, visible baskets, held forward and low |

Build it as **one `SkinnedMesh`** (≤7k triangles): pelvis, spine, chest, head, and per side upper arm, forearm + pole, thigh, shin, foot + ski. Blend weights over 6–8 cm at each joint so sleeves and knees bend smoothly. Feet are planted on the terrain; two-bone IK solves the knees.

**Poses** (degrees; blend with critically damped springs, never snap):

| State | Hip height | Torso pitch | Knee | Arms | Signature |
|---|---|---|---|---|---|
| Glide | .86 m | 22 | 38 | Forward, 35 out | Small breathing sway |
| Carve | .86 → .66 with lean | 26 | Outside 35 / inside 80 | Outside hand drives forward | Whole-body lean to 52; torso counter-rotates 30% toward the fall line; inside ski leads 12 cm |
| Tuck | .58 | 62 | 98 | Hands together under chin, poles back | Back flat, head up |
| Brake | .70 | 18 | 62 | Wide | Skis turn 70 across travel, edges 35, big spray |
| Air | tucked .62, then spreads | 30 | 85 → 40 before touchdown | One hand reaches for the ski after 0.45 s, other out | Slight nose-up, legs extend to meet the snow |
| Landing | dips by `clamp(vn*.045, .08, .38)` | +18 | to 105 | Drop, then rebound | Down in 90 ms, back in 380 ms with 8% overshoot |
| Crash | – | tumble 540/s | loose | Flail | 1.15 s inside a snow burst |
| Arrival | .92 | 8 | 18 | Poles planted | Looks to the fjord |

Springs: lean 9 rad/s, hip 14 rad/s, arms 7 rad/s so they trail slightly.

**Tracks:** two ribbons, 0.34 m wide, a point each metre while grounded, kept for the whole run. They break cleanly in the air and widen with a skid. Depth = `.35 + .65 * |lean|/52°`.
**Powder:** spawn rate `min(420, v * (4 + 34 * |sin lean| + 40 * brake))` per second from the outside ski's tail half. Velocity = outward from the turn × `.28 v` + up `1.4–4.2` + skier velocity × `.35`. Life .7–1.5 s. Landing burst: 40–160 puffs by impact.

## 6. Camera

Third person, always composing *skier low, destination high*.

| Parameter | Value |
|---|---|
| Rest offset | 6.4 m back, 2.7 m up; look point 9 m ahead of the skier, 0.6 m up |
| Speed stretch | Back +1.6 m and down 0.4 m by 33 m/s |
| Heading follow | Spring 3.6 rad/s on *velocity* heading; look point shifts 2.2 m into the turn |
| Roll | 22% of lean, max 9° |
| FOV (vertical) | 60° at rest → 74° at 36 m/s, spring 2.2 rad/s |
| Air | Rise 0.7 m, FOV +2°, follow softens 40% |
| Landing impulse | Down `min(.30, vn * .028)` m, 1 cycle at 7 Hz, gone in .35 s |
| Clearance | ≥1.3 m above terrain at the camera and at 3 points on the line to the skier; rise fast (18 rad/s), sink slowly (3 rad/s) |

- **Opening:** with `h0 = height(0, 0)`, camera at `(2.4, h0+5.6, 0)` looking at `(0, h0-6.4, -34)`, FOV 62. Skier stands on the snow at `x = 0, z = -4`. Aurora on the top edge, peaks in the upper third, village just below centre. A 6 cm sway over 9 s. On start, blend to chase in 1.1 s with no cut.
- **Arrival:** as the skier stops, ease over 3.5 s to a low shot over the water at `(village.x + 62*side, 3.4, -1668)` looking at `(village.x - 30*side, 7, -1622)`: cabins, gold columns, aurora, and the mountain just skied. Then drift 0.25 m/s.
- `prefers-reduced-motion`: no roll, no impulse, FOV fixed at 64.

## 7. Sound

All synthesized; no files. Muffled, close and wide: snow absorbs everything. No music.

```
snowBed  noise → HP 180 → BP(carve) → gCarve ─┐
glide    noise → LP 420 ───────────→ gGlide ──┤
wind     noise → BP(windLo) + BP(windHi) → gWind ─┼→ sfxBus → DynamicsCompressor(-14 dB, 3:1) → master → out
coast    noise → LP 320 → slow swell LFO → gCoast ┤
one-shots (land, crash, pole) ────────────────┘
```

`v` = speed / 33 clamped 0–1; `e` = |lean| / 52° clamped 0–1; `b` = brake 0–1; `alt` = elevation / 950. All parameters move with `setTargetAtTime`.

| Voice | Control | τ |
|---|---|---|
| Carve hiss | f = `900 + 2600*v + 1500*e`; Q = `.7 + 2.6*e`; gain = grounded × `(.05*v + .34*e*v + .30*b*v)` | 45 ms; to zero in 25 ms on takeoff |
| Glide | gain = grounded × `.10*sqrt(v)` | 80 ms |
| Wind | low band `180 + 340*v` Hz, high band `700 + 1500*v` Hz; gain = `.035 + .05*alt + .30*v*v`, ×1.15 in air | 180 ms |
| Airborne hush | carve and glide cut; wind high band −6 dB for .3 s, then swells with airtime | – |
| Landing thump | Sine 92 → 44 Hz in 140 ms + LP 260 noise 180 ms; gain = `clamp(vn/11, .12, .9)` | one-shot |
| Crash crunch | 6 noise grains (BP 500–1700, 30–70 ms) over .55 s + LP 180 body | one-shot |
| Coast | gain = `.16 * smooth(420, 60, distance to pier)`; swell .11 Hz; soft wood creak every 6–11 s | 600 ms |
| Arrival | Two sine partials (196 and 294 Hz, gain .05), 1.2 s attack, 5 s decay | one-shot |

Mute ramps master to 0 in 40 ms. Pause ramps in 60 ms, then suspends the context.

## 8. Interface

Thin white type on open air. No panels during play.

- **Type:** `"Avenir Next", "Segoe UI Variable Display", "Helvetica Neue", Inter, "Segoe UI", Roboto, sans-serif`. Weights 200/300/400. All numbers `font-variant-numeric: tabular-nums`. Colour `rgba(236,243,252,.94)`, labels at 62%. Shadow `0 1px 2px rgba(4,12,30,.55), 0 0 18px rgba(4,12,30,.35)`.
- **Title:** `LYNGEN`, weight 200, `clamp(44px, 6.4vw, 92px)`, tracking `.42em`, centred at 15vh. Below it, `Summit to fjord`, 14 px, tracking `.18em`. At 6vh from the bottom, one line: `A D carve   W tuck   S brake   Space drop in`. The skier must stay visible between them.
- **Melt:** on first input the title tracks out to `.62em`, blurs to 6 px, rises 12 px and fades over 900 ms; the hint fades in 300 ms. The run is already live.
- **HUD** (24 px margins, fades in over 600 ms after the drop):
  - Bottom left: speed, 44 px weight 200, `km/h` label 11 px.
  - Bottom right: metres to fjord, 28 px, above a 96 × 1 px progress hairline with a personal-best tick.
  - Top right: run time `0:00.0`, 20 px, with `±0.0` against best while a ghost exists.
  - Top left: seed as a quiet text button, 12 px.
  - Style readout, centred at 72vh: `Air 1.4 s` or `Long carve`, 14 px, 1.2 s, only above 0.7 s of air or 3 s of carving at ≥35°.
- **Pause / seed drawer:** right edge, 300 px, `rgba(7,16,34,.58)` with 14 px blur; the mountain stays visible and undimmed beside it. Contents: Resume, Restart, three seed presets, a seed field with `Ski this peak`, Sound on/off, a one-line key list. Below 640 px wide it becomes a bottom sheet.
- **Arrival:** time in 64 px weight 200 at 18vh, best time beneath, then `R  ski again   ·   Seed  new peak`. If it is a best, say `Your best on this peak`.
- **Ghost line:** a single thin ribbon of aurora teal at 22% alpha on the snow, with a soft marker where the best run was at this moment.
- Contrast ≥4.5:1 through text shadow, visible focus rings, full keyboard use of the drawer. HUD ≤5% of the viewport at 1280×720.

## 9. Art acceptance

Judge the six showcase views and the opening frame at 1280×720, and again as 160 px thumbnails.

1. In the thumbnail, sky, far range, water, near slope and skier separate as five clear shapes.
2. Opening frame: aurora, fjord and warm village all visible on every default seed.
3. Snow shows at least two value families; no large area is flat, white or noisy.
4. Moving at speed, the eye is pulled down the fall line within a second.
5. Amber appears only at the shoreline and is the warmest thing on screen.
6. The skier's action (carve, tuck, air, landing) is identifiable from silhouette alone.
7. The three default seeds feel like different mountains in the same weather.
