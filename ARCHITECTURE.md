# LYNGEN: Architecture

TypeScript (strict, no unused locals), Three.js 0.175 `WebGLRenderer`, Vite. No other runtime dependencies, no network requests, no binary assets. Handling values and design rules live in `DESIGN_BIBLE.md`; this file says how to build them.

## 1. Conventions

- Metres, seconds, radians, Y up. **Downhill is −Z.** Skier's right is **+X**, so `D` raises `velocity.x`.
- Course distance `s = −z`. Summit is `s = 0, y ≈ 813`. Sea level is `y = 0`. Finish is `s = 1880`, ice edge is about `s = 1925`.
- Simulation never reads the renderer, DOM, wall clock or `Math.random()`. Rendering never writes simulation state.
- Hot loops allocate nothing: reuse module-level vectors and typed arrays.

## 2. Structure

```
index.html              title "Lyngen", <link rel="icon" href="data:,">, #app
src/
  main.ts               boot only: create Game, install debug hook
  core/
    Game.ts             mode machine, frame loop, owns every subsystem
    config.ts           ALL tunables, verbatim from the design bible
    types.ts            GameMode, SimState, DebugState, SnowType, SectionId
    Input.ts            edge-latched keys (see §4)
    rng.ts              hashSeed (xmur3) + sfc32, rng.fork('trees')
    Disposer.ts         track(resource) / disposeAll()
    PerfStats.ts        tick ring buffer, render.info snapshot
    debug.ts            window.__GAME_DEBUG__
  world/
    World.ts            build(seed) / dispose() / update(camera, dt)
    profile.ts          slope knots, spine curve, section widths
    heightfield.ts      baked Float32Array + C1 sampler (single source of truth)
    lips.ts             lip placement and shape
    course.ts           pure seeded course: field, spine, lips, scatter (no three.js)
    scatter.ts          trees, rocks, lanterns + spatial hash
    Terrain.ts          clipmap rings
    Forest.ts Backdrop.ts
    Props.ts            rocks, village, lanterns, glow sprites
    Sky.ts              sky dome, aurora render target, fjord water
  shaders/              GLSL as .ts template strings
    common.glsl.ts      noise, fog, palette, aurora lookup, heightfield fetch
    snow.glsl.ts sky.glsl.ts water.glsl.ts
    objects.glsl.ts particles.glsl.ts post.glsl.ts
  physics/
    SkierSim.ts         pure 120 Hz step: (state, input, world) → events
    contact.ts          take-off latch, landing, snow type grip
    collision.ts        brush / glance / direct classification
  player/
    Skier.ts            meshes and part hierarchy
    pose.ts             procedural pose blending, leg IK
    Tracks.ts SnowFx.ts tracks; spray, snowfall, spindrift
    Flow.ts             flow01, lanterns, air, personal bests
  camera/
    CameraRig.ts        opening / chase / finish blends
    showcase.ts         six deterministic presets
  audio/
    AudioEngine.ts      graph, unlock, mute, dispose
    layers.ts oneshots.ts
  ui/
    Hud.ts screens.ts styles.ts
  render/
    Renderer.ts         shadows, HDR target, bloom, grade
    globals.ts          shared uniforms and world materials
    MeshBuilder.ts      merged vertex-coloured geometry
```

Dependencies point one way: `core/config`, `types` and `rng` ← `world` ← `physics` ← `player`, `camera`, `audio`, `ui` ← `Game`. `SkierSim` emits typed events (`takeoff`, `land`, `brush`, `glance`, `tumble`, `lantern`, `finish`). FX, audio, HUD and flow only *listen*, so Stage 3 can replace any of them without touching handling.

## 3. World generation

**One baked field drives everything.** `heightfield.ts` fills a `Float32Array` at 2 m spacing: x ∈ [−512, 512], s ∈ [−256, 2304], giving 513 × 1281 samples. Uniform cubic B-spline sampling gives a smooth surface. The **same array** is uploaded as an `R32F` `DataTexture`, and the vertex shader performs the same 4×4 spline with `texelFetch`. Skis and visible snow therefore agree by construction. Build lips and banks into the field; never add displacement in the shader only.

`height(x, s) = profile(s) + banks(x − spine(s)) + broad noise × (1 − clear) + small noise + lips`

Slope knots `[s, degrees]`, linear between, integrated to height:

```ts
[[0,16],[12,26],[45,31],[110,27],[150,26],[200,29],[420,29],[560,22],[600,20],
 [900,22],[940,30],[1200,30],[1250,22],[1640,19],[1700,14],[1800,9],[1860,4],[1920,2]]
```

Lip centres before ±12 m seeded jitter: 95, 185, 285, 390, 500 | 610, 705, 810 | 1215 | 1390, 1540. The B-spline softens the 2 m lip edge, so increase baked lip height until *measured* airtime matches the bible.

**Seed changes:** spine wander, bank shape, lip jitter and angle, scatter, lanterns, backdrop skyline, cabin layout, aurora phase, afterglow side. **Never changes:** section order, the slope profile, the clearances.

**Order:** profile → spine → field → lips → rocks → trees → lanterns → village. Each stage uses its own `rng.fork(name)`, so changing one does not reshuffle another.

**Validation pass** (runs in `build`): drop any obstacle inside the clear width, within 25 m past a lip, or with < 40 m of sight from the spine at 1.6 m eye height. Removal only, never retry loops.

**Budget:** `build(seed)` ≤ 400 ms on desktop. `capture.mjs` calls `setSeed` three times synchronously, so generation must be **synchronous**.

**Disposal.** Shared across seeds and created once: renderer, targets, clipmap grids, tree/rock/skier geometry, materials, audio graph. Per seed, registered with `Disposer`: height and normal textures, instance buffers, backdrop, village. `World.dispose()` removes from the scene, calls `disposeAll()` and clears the spatial hash. `restart()` rebuilds nothing: it resets sim, tracks, particles, lanterns, flow and stats. One-shot audio nodes disconnect on `ended`. **Test:** after 10 seed switches `render.geometries` and `render.textures` equal their values after the first.

## 4. Loop, input and modes

```
frame(now):
  dt = min(now − last, 0.25)
  t0 = performance.now()
  if active && !paused: accumulate dt; step SkierSim at 1/120 s until drained (max 30)
  pose, camera, FX, flow, HUD, audio parameters (interpolated state)
  perf.tick(performance.now() − t0)       // all JS except renderer.render
  renderer.render(...)
```

Keep the 250 ms catch-up. Captures run on a software renderer at a low frame rate, and a tighter clamp turns wall-clock playtests into slow motion.

**Input.** Latch presses. `keyboard.press` can deliver keydown and keyup between two frames, so `keydown` pushes to a queue consumed by the next sim step. Ignore `event.repeat`. Clear held keys on `blur` and `visibilitychange`; auto-pause when hidden. `preventDefault` on Space and arrows.

| Mode | Enter by | Leave by |
|---|---|---|
| `opening` | boot, `setSeed` | Enter, Space, click or any steering key → `riding` |
| `riding` | start, restart | direct hit → `recovering`; `s ≥ 1880` → `finished` |
| `recovering` | direct hit | 0.9 s → `riding` |
| `finished` | finish line | R → `riding`; N → new seed, `opening` |
| `showcase` | `setShowcaseView` | `setSeed`, `restart`, `startRun` |

`paused` is a flag, not a mode. Pause and resume take effect on the same frame, with no countdown.

**Harness facts that shape behaviour**
- Each playtest calls `setSeed` → `restart()` → click at (640, 360) → `Enter`. So `restart()` goes **straight to `riding`**. While riding, both the click and `Enter` do nothing. In particular they must not jump.
- The click that starts a run, and the Space that starts a run, are consumed and do not also pop.
- No interactive element may sit at screen centre on the opening screen.
- The harness inspects the **first** `<canvas>` with `getContext('webgl2')`. The WebGL canvas must be the first canvas in the DOM; other canvases stay detached.
- Any console error fails the smoke test, including a missing favicon.
- After `setSeed` the opening view is on screen within one frame.

## 5. Rendering

| Pass | Detail |
|---|---|
| Aurora | 512×256 RGBA16F, every 2nd frame |
| Shadow | One 1536² directional map, 70 m box ahead of the skier, texel-snapped; skier, near trees and rocks only |
| Main | RGBA16F, MSAA 4×; front to back, sky last at far depth |
| Post | Bloom half → quarter → eighth and back, then a single grade pass |

**Terrain:** 6 clipmap rings, 96×96 cells, cell size 1, 2, 4, 8, 16, 32 m, centre shifted ahead by a quarter of each ring's half-width. Each ring snaps to twice its cell size. The hole is one cell undersized all round, and overlapped outer vertices sink by 0.25 cell, so no trim strips are needed. Outer 15 % of each ring morphs to the next. Outside the baked field, clamp and blend into fog and the backdrop. Normals come from an RGBA8 normal texture with mipmaps plus shader detail. The last ring stops about 1.5 km ahead, short of the tide line from the summit, so a fixed 16 m grid (`SHORE` in `Terrain.ts`) carries the home shore until that ring reaches it.

**Trees:** two `InstancedMesh` levels per species, re-bucketed when the skier has moved 8 m: under 40 m full, under 108 m simple. Beyond that every tree is one card in a single sorted instanced draw. Its picture comes from an impostor atlas (8 views per species) drawn once from the near models at start-up in `Forest.paintCards`, so mid and far trees keep the near trees' crown, tiers and snow. The mesh and the card dissolve into each other between 88 and 100 m. Trees between the lens and the skier dissolve too. Cap instances per bucket and set `count`; never recreate buffers.

**Particles:** stateless. CPU writes only spawn position, velocity, time and size into a ring buffer; the vertex shader integrates motion. Use partial buffer updates.

**Tracks:** rows are laid after each simulation step, every 0.4 m, so arcs stay round at any frame rate. Both ends taper over 1.7 m. A landing presses one of 12 pooled crater patches into the snow, sized by impact, and throws spray low and behind the skis (`SnowFx.splash`).

**Headlamp and lanterns** are shader terms, not Three lights. The scene has one `DirectionalLight`.

`renderer.info.autoReset = false`; reset once at frame start so `render.calls` covers **all** passes.

### Budgets (1280×720 and 1920×1080, desktop, 60 fps)

| | Calls | Triangles (worst view) |
|---|---|---|
| Terrain | 6 | 90 k |
| Backdrop, sky, water | 3 | 14 k |
| Spruce, birch | 6 | 42 k |
| Rocks, lanterns | 5 | 10 k |
| Village, boat, pier, glow | 7 | 10 k |
| Skier, scarf, skis | 18 | 5 k |
| Tracks, particles, snowfall, lamp cone | 5 | 9 k |
| Shadow pass | 22 | 12 k |
| Aurora and post | 9 | < 0.1 k |
| **Target** | **≈ 81** | **≈ 192 k** |
| **Hard limit** | **140** | **220 k** |

- JS tick: average ≤ 4 ms, p95 ≤ 10 ms. Aim for 1.5 ms average. World build and the first 10 frames after a restart are excluded from the statistics.
- Zero console errors, page errors and WebGL warnings.
- Pixel ratio `min(devicePixelRatio, 1.75)`. If the 90-frame average exceeds 20 ms, step the main target 1.0 → 0.85 → 0.7. Showcase views always render at 1.0.
- **Fragment cost matters for review.** On this machine the software renderer took about 24 ms for a full-screen pass of 16 value-noise evaluations at 1280×720, and about 47 ms for 40. Keep snow under 14 evaluations per pixel within 60 m and under 5 beyond. Bake shared noise into one 256² tiling texture.

## 6. Physics step (120 Hz)

1. Consume input, advance pop buffer and lip coyote timers.
2. Smooth `edge` toward steer (0.09 s on, 0.12 s off).
3. **Grounded:** sample height and gradient → slope along heading. Add gravity, friction, drag, carve cost, brake and soft cap. Rotate heading by yaw rate, with the 50–72° fade. Rotate velocity toward the skis at the snow type's grip. Apply bank and low-speed assists.
4. Take-off test using the 0.10 s pitch history, or pop.
5. **Airborne:** gravity, air drag, drift, spin. Land when below the surface and airborne for > 0.08 s.
6. Swept collision against the spatial hash (8 m cells). At 110 km/h one step is 0.25 m, so sweep the segment rather than testing the point.
7. Emit events, update progress.

Braking clamps speed at zero and never reverses it. `SkierSim` must run under plain Node with a stub world, so that handling can be tested without a browser.

## 7. `window.__GAME_DEBUG__`

Installed at boot, before the first frame, in dev and production builds.

```ts
interface DebugState {
  mode: 'opening' | 'riding' | 'recovering' | 'finished' | 'showcase';
  seed: string;
  elapsedSec: number;            // run clock, stops when paused or finished
  scoreOrProgress: number;       // furthest s / 1880, clamped 0..1, never decreases
  primaryMetric: number;         // speed in km/h
  position: { x: number; y: number; z: number };
  velocity: { x: number; y: number; z: number };   // m/s
  groundedOrActive: boolean;     // true = skis on snow, false = airborne
  failureCount: number;          // direct hits and landing_overload only
  failureReason: 'tree_direct' | 'rock_direct' | 'landing_overload' | 'debug_test' | null;
  inFailureOrRecovery: boolean;  // true only while control is locked
  paused: boolean;
  finished: boolean;
  audio: {
    initialized: boolean; muted: boolean; running: boolean;
    reactiveMetrics: {
      windGain: number; windCutoffHz: number; glideGain: number;
      carveGain: number; carveCutoffHz: number; fjordGain: number; padGain: number;
    };
  };
  render: { calls: number; triangles: number; geometries: number; textures: number };
  tickMs: { last: number; avg: number; p95: number };   // last 240 frames
  // additions
  section: SectionId; airTimeSec: number; longestAirSec: number;
  edge: number; flow: number; lanternsLit: number; snowType: SnowType;
  lastContact: 'brush' | 'glance' | 'direct' | null;
}

interface GameDebug {
  getState(): DebugState;
  sampleWorldSignature(): WorldSignature;
  setSeed(seed: string): void;
  startRun(section?: SectionId): void;
  restart(): void;
  setShowcaseView(presetName: string): void;
  triggerCollisionTest(): CollisionTestResult;
}
```

- **`getState()`** returns a fresh plain JSON-safe object. All numbers finite: no `NaN`, `Infinity` or `undefined`. `failureReason` is the most recent reason and resets to `null` on restart. `reactiveMetrics` are the *target* values computed every frame, valid even before audio is unlocked.
- **`sampleWorldSignature()`** returns `{ seed, heights, spine, lips, trees, rocks, lanterns, counts }`: heights at a fixed 9 × 12 grid, spine x at 12 distances, every lip, the first 12 of each scatter list. Values rounded to 3 decimals. No time, camera or player data.
- **`setSeed(seed)`** synchronously disposes and rebuilds, then enters `opening`. Same seed gives an identical signature.
- **`startRun(section?)`** starts from the summit, or from `'toppen' | 'storskala' | 'leppene' | 'renna' | 'skogen' | 'fjaera'` at 50 km/h on the spine. The section form exists for reviewing the lower mountain. Works without a user gesture, with audio simply staying uninitialised.
- **`restart()`** same seed, straight to `riding`, clears all counters.
- **`setShowcaseView(name)`** synchronous and **deterministic**: resets to the seed, places the skier and pose from a fixed table, sets aurora time and flow, pre-simulates particles and tracks from fixed inputs, updates LODs, hides the HUD, snaps the camera, freezes the simulation. Presets locate themselves by section and spine, so they work on any seed. Unknown names fall back to `summit_establishing` without logging an error.
- **`triggerCollisionTest()`** places a temporary virtual trunk 0.5 m ahead, drives a 60 km/h direct hit through the *real* collision code, steps 2.5 s of fixed time, restores the previous state and returns `{ hitRegistered, failureReason, lockedSec, speedAfterKmh, secondFailureDuringImmunity }`. Expect `lockedSec ≤ 1.0`, `speedAfterKmh ≥ 20`, and `false` for the last field.

## 8. Audio lifecycle

Created on the first real gesture. `resume()` rejections are caught. One shared 4 s noise buffer. Restart and seed switch keep the graph and ramp the layers. Pause ramps the master to 0 and suspends; resume reverses it. `dispose()` stops sources, disconnects and closes the context.

## 9. Definition of done

**Stage 2 (playable core):** full descent on all three seeds, all verbs, real contact and lips, fair collisions, final terrain technique, sky and aurora texture, posed skier, ribbon tracks, spray, wind, carve and landing audio, HUD, complete debug hook. `npm run build` clean, `npm run capture:core` passes, gates in bible §2.6 met.

**Stage 3 (craft):** carve texture, snow shading, richer trees and village, water streaks, pose polish, scarf, full sound, post. **No handling constant changes without rerunning the playtests.**

**Every stage checks:**
1. The four playtests, against bible §2.6.
2. `startRun('renna')` and `startRun('skogen')` played by hand or script.
3. A 10× seed switch with stable geometry and texture counts.
4. Two captures of the same preset look the same.
5. Resize to 1920×1080 and back.
