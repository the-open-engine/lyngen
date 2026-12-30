# LYNGEN: Architecture

Companion to `DESIGN_BIBLE.md` (look, sound, UI values). Stack: TypeScript strict, Vite 6, Three.js 0.175, no other runtime dependency and no network assets. Follow `package-lock.json` (`npm ci`).

## 1. Conventions

- Metres, seconds, radians. `+Y` up; fjord surface `y = 0`; descent along `-Z`; `d = -z`.
- Heading `0` faces `-Z`, positive turns right (`+X`): `dir = (sin h, 0, -cos h)`, `object.rotation.y = -h`. Lean / `carveAngle` positive to the right.
- `sim` time drives physics, powder, tracks and the run timer. `ambient` time drives aurora, water and boat. Pause stops both.
- No `Math.random()` or `Date.now()` in anything that affects the world or simulation. Every subsystem uses `rngFor(seed, stream)`.
- `tsconfig` enforces unused locals and parameters. Keep files under ~350 lines.

## 2. Modules

```
src/main.ts                 boot only: create Game, attach debug API
src/core/   game.ts         mode machine, frame loop, owns everything below
            rng.ts noise.ts math.ts        pure
            input.ts        held keys + latched presses, blur handling
            scope.ts        ResourceScope (disposal)
            perf.ts         tick ring buffer, render counters
            debugApi.ts     window.__LYNGEN_DEBUG__
src/terrain/ mountain.ts heightfield.ts lighting.ts farRange.ts     pure data, no THREE
            terrainMesh.ts  tiles, LOD, outer mesh, far mesh, data texture
src/shaders/ common sky aurora terrain water prop powder track  (.glsl.ts) + uniforms.ts (shared uniform objects)
src/world/  world.ts        builds and disposes one seed
            sky.ts water.ts trees.ts boulders.ts village.ts spindrift.ts obstacles.ts (spatial hash)
src/skier/  rig.ts          geometry + skeleton
            pose.ts         state → joint targets → springs → IK
            tracks.ts powder.ts ghost.ts shadow.ts
src/physics/ skierSim.ts    fixed-step simulation, no THREE scene objects
            collision.ts recovery.ts types.ts
src/camera/ cameraRig.ts    title, chase, arrival, showcase
src/audio/  audioEngine.ts voices.ts
src/ui/     hud.ts title.ts drawer.ts arrival.ts styles.css
```

**Dependency rule:** `core/{rng,noise,math}` ← `terrain` data ← `physics` ← `skier`, `camera`, `audio`, `ui` ← `core/game`. Physics never imports rendering. Audio, UI and camera read `SimState`; they never write to it.

```ts
export type Mode = 'summit' | 'run' | 'crash' | 'arrival' | 'showcase';   // paused is a separate flag
export interface SimState {
  pos: Vec3; vel: Vec3; normal: Vec3;       // plain {x,y,z}
  speed: number; heading: number; lean: number; tuck: number; brake: number;
  grounded: boolean; airtime: number;       // current flight, 0 on the ground
  lastImpact: number;                       // normal speed at last landing
  elapsed: number; crashCount: number; crashT: number; invulnT: number;
}
export type SimEvent = { type: 'jump' | 'land' | 'crash' | 'finish'; value: number };
```

The simulation returns events per tick; game code passes them to camera, audio, powder and UI.

## 3. Frame loop and modes

```
frame(now):
  dt = min(0.25, now - last)                     // 0.25 keeps slow software renderers close to real time
  tick start
    input.sample()                               // consume latched presses once per frame
    if !paused: acc += dt; while acc >= 1/120: events += sim.step(1/120, controls); acc -= 1/120
    pose, tracks, powder spawns, camera, audio params, HUD   (interpolated by acc * 120)
  tick end → perf.push(ms)                       // everything on the CPU except renderer.render
  renderer.info.reset()                          // info.autoReset = false
  aurora target (every 2nd frame) → skier shadow target → main scene
  perf.captureRender(renderer.info)
```

- **Construct synchronously, render one frame synchronously** in the constructor so the debug API and screenshots are valid at once.
- `summit` → `run` on Space, Enter, or any movement key. The starting key also counts as held control, but its Space press does not jump.
- `R` from any mode → `summit`: state reset, tracks, powder and timer cleared, no world rebuild, done within the frame. If a movement key is still held, the run starts immediately.
- `run` → `arrival` at `d >= 1560`: stop the timer, then auto-steer toward the pier apron and hockey-stop before `y < 0.4`.
- **Input:** listen to `keydown`/`keyup` by `event.code`; `preventDefault` for arrows and Space; ignore repeats; ignore game keys while a form field has focus. Latch presses on `keydown`: automated `press()` goes down and up inside one frame, so polling would miss a jump. On `blur`, clear held and latched keys and duck audio to 25%. On `visibilitychange` to hidden, pause.
- A click on the canvas unlocks audio only. It does not start the run. Title and HUD have `pointer-events: none` except the seed button.
- **DPR:** `min(devicePixelRatio, 1.5)`. If average frame time stays above 20 ms for 2 s, step down by .25, never below 1.0. Disabled in `showcase`.

## 4. Deterministic mountain

This is the reference implementation. Split it at the `// src/...` markers and add imports.

```ts
//#block terrain
// src/core/rng.ts ------------------------------------------------------------
export type Rng = () => number;
export function hashString(s: string): number {            // xmur3 finaliser
  let h = 1779033703 ^ s.length;
  for (let i = 0; i < s.length; i++) { h = Math.imul(h ^ s.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  h = Math.imul(h ^ (h >>> 16), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
}
export function mulberry32(a: number): Rng {
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
/** Independent stream per subsystem: adding a tree never moves a mountain. */
export const rngFor = (seed: string, stream: string): Rng => mulberry32(hashString(seed + '/' + stream));

// src/core/noise.ts ----------------------------------------------------------
export type Noise2 = (x: number, y: number) => number;     // seeded gradient noise, about [-1, 1]
export function makeNoise2(rng: Rng): Noise2 {
  const q = Array.from({ length: 256 }, (_, i) => i), p = new Uint8Array(512);
  for (let i = 255; i > 0; i--) { const j = (rng() * (i + 1)) | 0; [q[i], q[j]] = [q[j], q[i]]; }
  for (let i = 0; i < 512; i++) p[i] = q[i & 255];
  const gx = new Float64Array(256), gy = new Float64Array(256);
  for (let i = 0; i < 256; i++) { const a = (i / 256) * Math.PI * 2; gx[i] = Math.cos(a); gy[i] = Math.sin(a); }
  return (x, y) => {
    const X = Math.floor(x), Y = Math.floor(y), fx = x - X, fy = y - Y;
    const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10), v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const a = p[X & 255], b = p[(X + 1) & 255], y0 = Y & 255, y1 = (Y + 1) & 255;
    const A = p[a + y0], B = p[b + y0], C = p[a + y1], D = p[b + y1];
    const n00 = gx[A] * fx + gy[A] * fy, n10 = gx[B] * (fx - 1) + gy[B] * fy;
    const n01 = gx[C] * fx + gy[C] * (fy - 1), n11 = gx[D] * (fx - 1) + gy[D] * (fy - 1);
    const l = n00 + (n10 - n00) * u;
    return 1.5 * (l + (n01 + (n11 - n01) * u - l) * v);
  };
}

// src/core/math.ts -----------------------------------------------------------
export const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
export const smooth = (a: number, b: number, x: number) => { x = clamp((x - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); };
/** Monotone cubic interpolation: no overshoot, so the fall line never reverses between control points. */
export function pchip(xs: number[], ys: number[]): (x: number) => number {
  const n = xs.length, h: number[] = [], s: number[] = [], m: number[] = [];
  for (let i = 0; i < n - 1; i++) { h[i] = xs[i + 1] - xs[i]; s[i] = (ys[i + 1] - ys[i]) / h[i]; }
  m[0] = s[0]; m[n - 1] = s[n - 2];
  for (let i = 1; i < n - 1; i++) {
    const a = 2 * h[i] + h[i - 1], b = h[i] + 2 * h[i - 1];
    m[i] = s[i - 1] * s[i] <= 0 ? 0 : (a + b) / (a / s[i - 1] + b / s[i]);
  }
  return x => {
    if (x <= xs[0]) return ys[0] + m[0] * (x - xs[0]);
    if (x >= xs[n - 1]) return ys[n - 1] + m[n - 1] * (x - xs[n - 1]);
    let i = 0; while (x > xs[i + 1]) i++;
    const t = (x - xs[i]) / h[i], t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h[i] * m[i]
         + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h[i] * m[i + 1];
  };
}

// src/terrain/mountain.ts ----------------------------------------------------
export interface Lip { d: number; x: number; w: number; h: number }
export interface Mountain {
  seed: string; top: number; village: { x: number; side: -1 | 1 }; lips: Lip[];
  height(x: number, z: number): number;                    // analytic; only the baker and the outer mesh call it
  lineX(d: number): number;                                // meandering centre of the main line
  halfWidth(d: number): number;                            // skiable half width of the bowl / couloir
}
export function makeMountain(seed: string): Mountain {
  const r = rngFor(seed, 'macro'), n = makeNoise2(rngFor(seed, 'noise')), j = (a: number) => (r() * 2 - 1) * a;
  const top = 950 + j(18);
  const profile = pchip(
    [-300, -60, -7, 5, 20, 60, 200, 420, 700, 950, 1180, 1350, 1450, 1530, 1580, 1622, 1645, 1700],
    [top - 330, top - 62, top - 0.6, top - 1.4, top - 12.5, top - 46, top - 155 + j(14), top - 325 + j(22),
     top - 512 + j(26), top - 664 + j(22), top - 794 + j(12), 76 + j(8), 33, 9.5, 3.2, 0, -2.2, -14]);
  const f1 = r() * 6.28, f2 = r() * 6.28, a1 = 55 + r() * 45, a2 = 18 + r() * 22, l1 = 620 + r() * 260, l2 = 300 + r() * 90;
  const lineX = (d: number) => smooth(40, 420, d) * (1 - smooth(1150, 1500, d))
    * (a1 * Math.sin((d / l1) * 6.283 + f1) + a2 * Math.sin((d / l2) * 6.283 + f2));
  const halfWidth = pchip([-300, 0, 250, 600, 900, 1180, 1400, 1600],
    [70, 62, 120 + j(15), 150 + j(25), 105 + j(20), 84 + j(14), 230, 520]);
  const wallL = 55 + r() * 45, wallR = 55 + r() * 45;
  const village = { x: j(55), side: (r() < 0.5 ? -1 : 1) as -1 | 1 };
  const lips: Lip[] = [];
  for (let d = 150 + r() * 40; d < 1290; ) {
    lips.push({ d, x: lineX(d) + j(22), w: 13 + r() * 9, h: 1.5 + r() * 1.3 }); d += 165 + r() * 85;
  }
  const height = (x: number, z: number): number => {
    const d = -z, w = halfWidth(d), u = x - lineX(d), au = Math.abs(u), ax = Math.abs(x);
    let y = profile(d + 14 * n(x / 140, 77.7) * smooth(1450, 1600, d));                    // wobbled shoreline
    const up = smooth(8, 80, d) * (1 - smooth(1430, 1580, d));                             // detail off at start + apron
    y += Math.exp(-(d * d) / 8100) * smooth(10, 60, ax)                                    // saw-toothed summit arete
       * (8 * n(x / 60, 3.3) + 16 * smooth(40, 220, ax) * n(x / 130, 9.1) - 22 * smooth(60, 420, ax));
    y += smooth(w * 0.8, w * 0.8 + 190, au) * (u < 0 ? wallL : wallR) * up * (1 - 0.35 * smooth(900, 1400, d));
    const off = smooth(w * 0.42, w * 1.05, au);                                            // 0 on line, 1 on walls
    const rib = 1 - Math.abs(n((x + 14 * n(x / 90 + 7, d / 120)) / 74, d / 330 + 31));     // gabbro ribs run downhill
    y += rib * rib * rib * 24 * off * up * (1 - 0.45 * smooth(700, 1200, d));
    y += smooth(0.42, 0.62, n(x / 46 + 90, d / 60 + 12)) * 9 * up * smooth(22, 55, au) * (1 - smooth(1000, 1250, d)); // outcrops
    y += up * (7 * n(x / 160, d / 190) * smooth(20, 240, d) + 2.2 * n(x / 52 + 5, d / 58) * smooth(10, 120, d)
       + 0.5 * n(x / 17, d / 21) * (0.2 + 0.8 * off));                                     // rolls, bumps, chop
    y -= 5 * (1 - smooth(0, w * 0.8, au)) * up;                                            // gully draws the eye and the skis
    for (const L of lips) {                                                                // 26 m ramp, 6 m drop
      const e = d - L.d, q = (x - L.x) / L.w;
      if (e > -30 && e < 9 && q * q < 4) y += L.h * (e < 0 ? smooth(-26, 0, e) : 1 - smooth(0, 6, e)) * Math.exp(-q * q * q * q);
    }
    return y;
  };
  return { seed, top, village, lips, height, lineX, halfWidth };
}

// src/terrain/heightfield.ts -------------------------------------------------
export const GRID = { x0: -600, z0: 300, step: 2.5, nx: 481, nz: 801 } as const;           // x -600..600, z 300..-1700
export class Heightfield {
  readonly data = new Float32Array(GRID.nx * GRID.nz);
  constructor(m: Mountain) {
    for (let k = 0, j = 0; j < GRID.nz; j++) for (let i = 0; i < GRID.nx; i++)
      this.data[k++] = m.height(GRID.x0 + i * GRID.step, GRID.z0 - j * GRID.step);
  }
  /** Samples the exact rendered LOD0 triangle (diagonal b-c), so skis never float or sink. */
  height(x: number, z: number): number {
    const fx = clamp((x - GRID.x0) / GRID.step, 0, GRID.nx - 1.001), fz = clamp((GRID.z0 - z) / GRID.step, 0, GRID.nz - 1.001);
    const i = fx | 0, j = fz | 0, u = fx - i, v = fz - j, k = j * GRID.nx + i, g = this.data;
    const a = g[k], b = g[k + 1], c = g[k + GRID.nx], d = g[k + GRID.nx + 1];
    return u + v <= 1 ? a + (b - a) * u + (c - a) * v : d + (c - d) * (1 - u) + (b - d) * (1 - v);
  }
}

// src/terrain/lighting.ts ----------------------------------------------------
export const MOON = [-0.8186, 0.3746, -0.4353] as const;   // unit vector TO the moon: 62 deg left of the fall line, 22 deg up
/** RGBA8 per grid vertex: normal.x, normal.z, moon visibility (soft), ambient occlusion. */
export function bakeLighting(hf: Heightfield): Uint8Array {
  const { nx, nz, step: s, x0, z0 } = GRID, g = hf.data, out = new Uint8Array(nx * nz * 4);
  const at = (i: number, j: number) => g[clamp(j, 0, nz - 1) * nx + clamp(i, 0, nx - 1)];
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i, y = g[k], gx = at(i + 1, j) - at(i - 1, j), gz = at(i, j - 1) - at(i, j + 1), l = Math.hypot(gx, 2 * s, gz);
    let vis = 1;
    for (let q = 0, D = 5; q < 25 && vis > 0; q++, D *= 1.17) {
      const X = x0 + i * s + MOON[0] * D, Z = z0 - j * s + MOON[2] * D;
      if (X < x0 || X > x0 + (nx - 1) * s) break;
      vis = Math.min(vis, 1 - clamp((hf.height(X, Z) - y - 0.6 - MOON[1] * D) / (D * 0.1), 0, 1));
    }
    let occ = 0;
    for (const q of [4, 12]) occ += ((at(i + q, j) + at(i - q, j) + at(i, j + q) + at(i, j - q)) / 4 - y) / (q * s);
    out[k * 4] = (-gx / l * 0.5 + 0.5) * 255; out[k * 4 + 1] = (-gz / l * 0.5 + 0.5) * 255;
    out[k * 4 + 2] = vis * 255; out[k * 4 + 3] = clamp(1 - occ * 1.5, 0, 1) * 255;
  }
  return out;
}

// src/terrain/farRange.ts ----------------------------------------------------
/** Peaks across the fjord. Mesh: polar grid about (0,-800), azimuth +-135 deg x 240, radius 2400..7600 x 40 (t^1.25). */
export function makeFarHeight(seed: string): (x: number, z: number) => number {
  const n = makeNoise2(rngFor(seed, 'far'));
  return (x, z) => {
    const D = Math.hypot(x, z + 800), az = Math.atan2(x, -(z + 800));
    let a = 0, w = 1, f = 1 / 2300, p = 1;
    for (let o = 0; o < 6; o++) {                          // ridged multifractal: sharp aretes, smooth bowls
      let v = 1 - Math.abs(n(x * f + o * 17, z * f)); v *= v; a += v * w * p; p = Math.min(1, v * 1.25); w *= 0.42; f *= 2.1;
    }
    const rise = clamp((D - (3000 + 500 * n(az * 2, 5))) / 1500, 0, 1);
    const gap = 1 - 0.75 * Math.exp(-((az - 0.18) ** 2) / 0.012);                          // fjord mouth: a breath of open horizon
    return -20 + rise ** 0.75 * (a * 900 - 330) * gap + rise * 60;
  };
}
```

Reference heights at `(0,0) (25,-80) (-35,-180) (15,-300)`:

| Seed | | | | |
|---|---|---|---|---|
| `lyngen-001` | 966.906 | 901.883 | 816.743 | 724.263 |
| `lyngen-002` | 936.715 | 872.311 | 796.296 | 700.951 |
| `lyngen-003` | 965.952 | 902.766 | 824.868 | 738.842 |

Bake cost here (Node 24 / Chrome): heights ~125 ms, lighting ~105 ms. Total `setSeed` budget: 600 ms, **fully synchronous**, because the harness reads `getTerrainHeight` on the next line.

**Tiles.** 6 × 10 tiles of 80 × 80 quads (200 m). Each tile owns its positions plus skirts of 25 m. All tiles share **one index buffer** holding four LOD ranges (stride 1, 2, 4, 8) in the order `a,b,c / b,d,c`; choose with `geometry.setDrawRange`. LOD by distance from camera to tile box: `<60` → 0, `<320` → 1, `<900` → 2, else 3, with 10% hysteresis. Set accurate bounding boxes for frustum culling. Measured across the three default seeds: ≤50 tiles and ≤92k triangles in view.

**Outer mesh.** One mesh of `mountain.height` on a 60 m grid, x ±3000, z +1200…-1700, omitting quads fully inside the tile domain and lowered 4 m where it overlaps. Beyond `|x| > 600` subtract `0.35 * (|x| - 600) * (1 - smooth(1200, 1500, d))` so the massif falls away without a step, and clamp to ≥ -14. It hides the tile border and continues the shoreline.

**Far range.** Polar mesh from `makeFarHeight`, 240 × 40 quads, computed vertex normals, terrain material with `uFar = 1`. Sample its horizon into the 1024 × 1 float texture `uHor`, marching D = 2400…7400 in 120 m steps.

**Shoreline.** `shoreZ` = first `z` below -1500 at `x = village.x` where height < 0. Place village pieces relative to it, never to a constant.

## 5. Obstacles

All placement uses streams `trees`, `boulders`, `village`; store `{x, z, r, kind}` in a spatial hash with 8 m cells.

- **Trees:** 900 spruce, 300 birch, `d` 880–1480. Accept a candidate when slope < 40°, `|x - lineX(d)| > 0.38 * halfWidth(d)` and clump noise > .1. Keep 9 m lanes. Trunk radius .35 / .18.
- **Boulders:** 150, `d` 220–1300, `|u| > 24`, embedded 40%, radius .7–2.4.
- **Always clear:** within 16 m of the line, 30 m before to 60 m after every lip, everything with `d > 1480` except the village.
- Trees darken the baked AO channel with a 5 m blob and a 10 m streak away from the moon. This gives soft tree shadows for free.

**Drawing.** `InstancedMesh` for spruce near (~220 tris), spruce far (~24), birch near (~160), birch far (~20), boulders (80). Near range 130 m, far range 900 m. Refill matrices only when the camera has moved 12 m, and skip instances behind it.

## 6. Physics

Fixed 120 Hz. Start with a 2 m/s push-off. The gravity, friction, drag, turn-rate and takeoff rules below were simulated on this terrain with a simple autopilot (four seeds, no obstacles, jumps or brake):

| Line | Time | Average | Top |
|---|---|---|---|
| Straight tuck | 57–62 s | ~121 km/h | 146–159 |
| Tuck with carving | 71–78 s | ~100 km/h | 125–132 |
| Upright, gentle turns | 79–85 s | ~91 km/h | 111–123 |
| Constant hard carving | 85–93 s | ~86 km/h | 112–119 |

Each run had 4–7 airs over .25 s (longest 1.2 s) and landing impacts up to 8.4 m/s. Lean springs, sideways slip, brake, jump and landing loss are design values: tune them for feel, then confirm a normal run still takes 60–90 s.

**On snow, per step:**
1. Normal `n` from central differences, ±1.2 m. Forward `f` = heading direction projected onto the slope.
2. Steering target lean = `input * 52°`, sprung at 5.5 rad/s in, 7.5 rad/s out. Turn rate `w = min(1.9, 1.6 * g * tan(|lean|) / max(speed, 4)) * sign(lean)`.
3. Forward speed: `a = -g*f.y - 0.055*g*n.y - k*v² - 1.6*sin²(lean)`, with `k` = .0046 upright, .0030 in full tuck.
4. Sideways speed decays at `mix(3.5, 9, |lean|/52°)` per second; 12% of what is lost returns as forward speed. This is the bite, and it stops turns feeling like sliding.
5. Brake: `a -= 7.5 * brake`; skis yaw 70° across travel.
6. **Takeoff test:** `c = (h(-3 m) - 2*h(0) + h(+3 m)) / 9` along travel. Leave the ground when `-vh² * c > 1.25 * g` and `vh > 8`. Do not compare per-step gaps: at 120 Hz the gap is millimetres and the skier would never leave the snow.
7. Jump: `+4.2 m/s` along `n`, plus up to `1.6` within 6 m before a lip edge. Buffer the press for 120 ms; allow 100 ms of grace after takeoff.

**In air:** gravity, drag `0.7k`, steer yaw 1.6 rad/s. Ground contact is a sweep: test 3 sub-points per step, then set `y = height` exactly.

**Landing:** `vn` = normal speed. Crash if `vn > 11.5`, or skis more than 55° off travel at speed > 10. Otherwise lose `3% * vn` of speed.

**Obstacles:** test the swept segment of a .38 m circle against the 3 × 3 hash cells. Closing speed > 6 m/s is a crash; below that, slide along the tangent. Rock underfoot (slope > 50°, outside lip footprints): drag 6 m/s², crash after .35 s above 14 m/s.

**Crash and recovery:** `crashCount++`, 1.15 s tumble, timer keeps running. Then search `d + 6…60` toward `lineX` for the first spot with slope < 42° and 5 m of clearance; place the skier there at 5 m/s facing downhill, 1.2 s of invulnerability.

**Safety net, every step:** non-finite values or `y < height - 0.5` → recovery. Speed < .6 m/s for 1.5 s without braking → 2 m/s nudge toward the line. Beyond `|x| > 430`, push back at 3 m/s² per 50 m; hard limit 560.

**Ghost:** record `x, z, heading` at 5 Hz. Save to `localStorage['lyngen.pb.v1.' + seed]` only on a faster finish. Wrap storage in try/catch and validate on load.

## 7. Resources

```ts
export class ResourceScope {
  private items: { dispose(): void }[] = [];
  add<T extends { dispose(): void }>(r: T): T { this.items.push(r); return r; }
  onDispose(fn: () => void): void { this.items.push({ dispose: fn }); }
  dispose(): void { for (const r of this.items.splice(0).reverse()) r.dispose(); }
}
```

- **App scope** (made once): renderer, aurora and shadow targets, sky, water, skier, track and powder buffers, spindrift, all materials, audio, UI.
- **World scope** (per seed): tiles, shared index, `uTerr`, outer and far meshes, `uHor`, trees, boulders, village, ghost. `InstancedMesh.dispose()` counts too.
- `setSeed`: build the new world, repoint shared uniforms, swap the scene group, dispose the old scope, `restart()`. If the build throws, keep the old world.
- `restart()` allocates nothing.
- **Leak check:** after ten `setSeed` calls ending on the starting seed, `geometries` and `textures` equal their starting values. Audio node count stays constant after 20 restarts.
- Tracks: one geometry for both ribbons, 2 × 2400 points preallocated, written in place with `addUpdateRange`. Powder: 1500-instance ring buffer.

## 8. Audio lifecycle

Create the `AudioContext` on the first `pointerdown` or `keydown`, never earlier. Continuous voices are three looping sources sharing one 4 s seeded noise buffer; they start once and live until page unload. One-shots disconnect in `onended`, maximum 8 at once.

One function decides output: `target = muted ? 0 : paused || hidden ? 0 : blurred ? .25 : 1`. Pause ramps, then `suspend()`; resume calls `resume()`, then ramps. Guard late promises with a counter so rapid P/P or R/R cannot leave the wrong state. `carveGain` and `windGain` in the debug state are the current target values, 0 before unlock.

## 9. Budgets

| Item | Calls | Triangles (worst) |
|---|---|---|
| Terrain tiles | 50 | 92k |
| Outer + far range | 2 | 31k |
| Trees (4) + boulders | 5 | 42k |
| Skier + its shadow pass | 2 | 14k |
| Village (merged: solids, emissive, glow, boat) | 4 | 9k |
| Tracks, powder, spindrift, ghost | 4 | 14k |
| Sky, water, aurora quad | 3 | 3k |
| **Sum of worst cases** | **70** | **205k** |
| **Limit** | **140** | **220k** |

The worst cases do not coincide: trees and village are far away while the terrain peak occurs. Expect 90–160k in play.

- **JS tick:** average ≤4 ms, p95 ≤10 ms. No allocation inside `sim.step`; reuse scratch vectors.
- **GPU (Stage 2):** no post-processing chain, no planar reflection pass, no shadow map beyond the 512² skier target. Stage 3 adds the first two; see §14.
- **Skier shadow:** 8 × 8 m orthographic camera along the moon vector, 512² target with a `DepthTexture`, skier on its own layer, `MeshDepthMaterial` override, compare in the terrain shader.
- **SwiftShader, for reference:** the prototype took ~260 ms per 1280×720 frame, so the harness sees about 3–4 fps. Judge smoothness on a real GPU and `tickMs` anywhere.

## 10. Debug contract

`debugApi.ts` installs a frozen object with `Object.defineProperty(window, '__LYNGEN_DEBUG__', { value, writable: false })` before the first animation frame. All methods are synchronous. `getState()` returns a fresh plain object with finite numbers only.

```ts
export type ShowcasePreset = 'summit' | 'midslope_carve' | 'airtime' | 'trees_couloir' | 'fjord_rorbuer' | 'close_skier';
export interface LyngenDebugState {
  mode: Mode; seed: string; elapsedSec: number; speedKmh: number;
  altitudeM: number;                        // max(0, y): metres left to the fjord
  progress01: number;                       // clamp(d / 1560, 0, 1)
  position: [number, number, number]; headingRad: number; carveAngle: number;   // signed lean, radians
  grounded: boolean; airtimeSec: number;    // current flight
  crashed: boolean;                         // true during the 1.15 s crash
  paused: boolean; finished: boolean; crashCount: number; trackPoints: number;
  audio: { initialized: boolean; muted: boolean; running: boolean; carveGain: number; windGain: number };
  render: { calls: number; triangles: number; geometries: number; textures: number };   // all passes of last frame
  tickMs: { last: number; avg: number; p95: number };                                   // last 240 ticks
}
export interface LyngenDebugApi {
  getState(): LyngenDebugState;
  getTerrainHeight(x: number, z: number): number;    // Heightfield.height
  startRun(): void;                                  // same path as Space; no-op while running
  setSeed(seed: string): void;                       // trim, max 32 chars, empty → 'lyngen-001'; ends in 'summit'
  setShowcaseView(preset: ShowcasePreset): void;
  triggerCrashTest(): void;
  restart(): void;                                   // same path as R; also unpauses and leaves showcase
}
declare global { interface Window { readonly __LYNGEN_DEBUG__: LyngenDebugApi } }
```

**Showcase views** freeze `sim`, fix `ambient = 12.0`, hide the title, keep the HUD, clear and re-create tracks and powder by running a scripted input for 1.5 s of simulated time, set the pose directly (no spring lag), then render one frame before returning. The same seed and preset must give the same pixels.

| Preset | Skier | Camera |
|---|---|---|
| `summit` | Drop-in stance | Opening camera |
| `midslope_carve` | `d 560`, on the line, 24 m/s, lean +44° | Chase, 5.6 m back, 2.4 m up |
| `airtime` | First lip with `d > 480`, 8 m past the edge, 2.4 m up, grab pose | 7 m back, 1.0 m up, 3 m to the side away from the moon |
| `trees_couloir` | `d 1120`, 22 m/s, lean -30° | Chase |
| `fjord_rorbuer` | Standing on the pier apron | Arrival camera |
| `close_skier` | `d 300`, heading 40° right, lean +38°, powder up | 1.9 m uphill, 2.6 m right, 1.5 m up; fjord behind, as in photo 03 |

**`triggerCrashTest()`** clears showcase and pause, starts a run if needed, finds the nearest tree or boulder with a clear approach, places the skier 9 m uphill of it at 14 m/s aimed at its centre, and lets the normal collision code do the rest. If no crash occurs within 1.5 s, raise one through the same `crash` event. Crash, count and recovery follow the live path.

## 11. Harness facts

Learned from `tools/*.mjs`; ignore them and evidence fails.

- **Favicon:** the starter page logs a 404, which counts as a console error. Add `<link rel="icon" href="data:," />` to `index.html`.
- Any non-`log` console message containing `webgl`, `shader` or `three.webgl` counts as a warning. Keep `pow()` bases non-negative with `max(x, 0.)`.
- The harness calls `setSeed` three times in one task, clicks the canvas centre, presses Space, then plays with real keys. Steps are timed in wall-clock milliseconds at about 3–4 fps, which is why `dt` clamps at .25 s and presses latch.
- `tools/snapshot-baseline.mjs` runs `git add -A` and commits. Keep scratch files outside the repo.
- `final-verify` runs `npm run build`, so type errors fail it. Chrome must be at `/usr/bin/google-chrome` or in `CHROME_PATH`.

## 12. Build order

Each step ends runnable, with `npm run build` clean.

1. **Core and terrain data.** Reference heights match §4.
2. **Terrain mesh, sky, aurora, water, opening camera.** Compare against bible §9, items 1–3.
3. **Physics, input, modes, chase camera** with a simple stand-in skier. Run times fall within the §6 table; every seed reaches the shore.
4. **Skier rig and poses, tracks, powder, shadow.** Check silhouettes.
5. **Obstacles, crash, recovery.** 200 scripted runs across 10 seeds: no fall-through, no wedge.
6. **Village, arrival, ghost.**
7. **Audio, title, HUD, drawer.**
8. **Debug API, disposal, budgets.** `npm run capture:core` reports `passedSmoke=true` with zero errors and warnings; leak check passes.

## 13. As built (Stage 2)

Where the code differs from the plan above, the code is right:

- **Hollows:** `terrain/drainage.ts` fills closed basins between ribs so every point of the face drains downhill. The §4 reference heights are unchanged.
- **Physics:** tuck drag is `.0034`. In flight, gravity ramps to 1.7× between .8 and 1.9 s, and held steering turns the skis at most ~45° off the flight path. Held turns stop short of pointing uphill. A second stall within 15 m triggers recovery.
- **Input:** commands and the drop-in act on `keydown`; only steering and jump are latched for the frame loop.
- **Tracks:** ribbons are .25 m wide and the newest section follows the skis every step. Hops under .12 s do not break them.
- **Aurora:** the panorama is a full circle, 1536 × 384. Its tint on shaded snow is about half the bible's value, so snow never reads green.
- **Camera:** chase sits 5.2–6.5 m back with a flatter pitch, so the sky stays in frame on steep ground. The opening camera is higher and further back, with the whole skier visible.
- **Powder:** puffs are shaded like small clouds and depth-tested slightly nearer the lens, so they never slice into the slope.
- **Extra modules:** `core/{showcase,crashTest}.ts`, `shaders/{materials,effects.glsl}.ts`, `world/{placement,villageLayout,villageMesh,treeGeometry,geoBuilder,props,arrivalPilot}.ts`, `ui/{gameUi,dom}.ts`.

## 14. As built (Stage 3)

Stage 3 replaced the look and kept the simulation. `physics/` and `terrain/{mountain,heightfield,drainage}.ts` are unchanged, so the slope and the handling match Stage 2. `world/placement.ts` keeps every Stage 2 tree and boulder, then adds the couloir groves (`flank`) from their own random stream; they are real obstacles, at least 21 m from the line. Where this section contradicts §9 or the bible's shader listings, this section is right.

- **Render path** (`src/render/`): the scene draws into a half-float target (`post.ts`), then a five-level bloom at 20% and one ACES grade that also writes sRGB. Materials output linear HDR and must not include three's tone-mapping or colour-space chunks.
- **Detail maps** (`detail.ts`, `bake.glsl.ts`): noise, wind-crust, gabbro and wave maps are rendered once on the GPU, 512², tileable, mip-mapped. Any material that includes `COMMON` must supply `uNoise`.
- **Mirror** (`mirror.ts`): a half-resolution planar reflection, drawn only below 48 m and within 420 m of the village. It skips terrain beyond 640 m and the closest prop detail levels. Elsewhere the fjord reflects the sky function, the aurora panorama and a baked horizon.
- **Far range** (`farRange.ts`): eight polar sectors with their own baked light map. Far-shore lamps live in one azimuth texture (`farShore.ts`), so `uL` holds only the 12 slots for village lamps.
- **Triangle governor:** `Props.update(cam, spare, mirrored)` shrinks tree detail distances until props fit what is left over. `game.ts` takes the fixed share (figure, village, massif, mirror) from the last frame's measured total, so there is no estimate to keep in step. A fixed viewpoint does not show the worst case; measure a whole descent, every frame, until the arrival camera has settled.
- **Aerial haze** (`sky.glsl.ts`): clear for the first 3 km, then a steep power curve, so the far side separates into shore slopes, main wall and back range. The far field is also clipped to a maximum gradient (`FarRange.settle`), which rules out slab-sided spires.
- **Shared snow** (`SNOW` in `common.glsl.ts`): slopes, spruce loads and boulder caps use one painted ramp. A spruce tier is a pleated skirt whose `aCol.a - 1` runs from trunk to hem; on stone `aCol.a` is the share of snow.
- **Pose:** the simulation edges fully at any speed. `pose.ts` scales the visible lean by speed and keeps hips and knees clear of the real slope; physics never reads it.
- **Chase bearing:** the camera follows small turns almost fully but swings at most about 40 degrees off the fjord on a traverse, so the way down stays in frame.
- **Quality tier** (`quality.ts`): a real GPU gets 4x MSAA and 8x anisotropy throughout. A software rasteriser (SwiftShader, llvmpipe) gets 2x anisotropy, and *while a run is moving* drops MSAA, may scale down to 80%, and redraws the aurora every fourth frame. Title, showcase and arrival views always render in full. Live harness frames therefore look slightly rougher than the same moment on a GPU.
- **Scarf** (`scarf.ts`): two Verlet tails, stepped at 90 Hz from airspeed. Cosmetic only; the simulation never reads it.
- **Sound:** carve and skid are panned to the loaded edge, gusts move the wind bands, a vent whistle enters above ~60% speed, and small waves lap near the pier. The one-shot limit is now 16.
- **Interface:** the word mark and every figure are inline SVG strokes (`glyphs.ts`), so they do not depend on installed fonts. The HUD line is the seed's real elevation profile, and the drawer previews each seed's ridge (`skyline.ts`).
