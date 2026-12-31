# LYNGEN: Architecture

**Stack:** TypeScript (strict), Three.js r175, Vite 6, **WebGL2 only**. WebGPU is out: `tools/capture.mjs` reads a WebGL context from the first `<canvas>`, and one shader path keeps Stage 3 focused. No new dependencies and no network assets.

Setup: `npm ci`, then `npm run dev` / `npm run build` / `npm run capture:core`. Chrome is found at `/usr/bin/google-chrome` or through `CHROME_PATH`.

---

## 1. Modules

`[2]` is built in Stage 2, `[3]` in Stage 3, `[2→3]` is extended in Stage 3 without changing its public interface.

```
src/
  main.ts                  [2] boot, canvas, debug hook, error surface
  core/
    Game.ts                [2] mode machine, frame loop, owns everything
    Clock.ts               [2] 120 Hz accumulator, tick statistics
    Input.ts               [2] timestamped edge queue + held state
    Events.ts              [2] typed SimEvent queue
    Rng.ts                 [2] string hash + named seeded streams
    Quality.ts             [2] renderer detection, tier settings
    DebugApi.ts            [2] window.__GAME_DEBUG__
    Disposer.ts            [2] tracked GPU/audio/listener disposal
  world/
    CourseSpec.ts          [2] zones, lips, lines, constants (bible §2.5)
    Heightfield.ts         [2] grid build, heightAt, normalAt, surfaceAt
    Features.ts            [2] lips, rolls, benches, gully, cornice stamps
    Placement.ts           [2] trees, rocks, cabins, fences: pure data
    World.ts               [2] seed → WorldData, anchors, signature
    LightBake.ts           [3] moon visibility + AO + curvature map
  physics/
    SkiPhysics.ts          [2] edge, grip, drag, gravity, contact, landing
    Colliders.ts           [2] spatial hash, sweep, glance/crash, near miss
    tuning.ts              [2] every constant from bible §2
  player/
    PlayerSim.ts           [2] verbs, buffers, tricks, flow, surge, recovery
    SkierRig.ts            [2→3] greybox capsules, then articulated rig
    SkierPose.ts           [2→3] state → joint targets, IK, secondary motion
  camera/
    ChaseCamera.ts         [2]
    ShowcaseCamera.ts      [2→3] six presets
    FinishCamera.ts        [3] results view: clearest sight line to the skier
  render/
    ViewAdapter.ts         [2] the stage boundary (§3)
    TerrainClipmap.ts      [2→3] geometry shared by both stages
    TrailRibbon.ts         [2→3]
    greybox/GreyboxView.ts [2]
    flagship/              [3] FlagshipView, Lighting, SnowMaterial, RockMaterial,
                               Forest, Rorbuer, Fjord, Sky, Vista, TrailMap,
                               Particles, PostPipeline, composeMaterial
  shaders/                 [3] GLSL as TS strings: noise, snow, aurora, fog,
                               water, gtao, volumetric, bloom, composite
  audio/                   [2→3] AudioEngine, layers, transients
  ui/                      [2→3] Hud, Screens, styles
```

**Dependency rule:** `world/`, `physics/`, `player/PlayerSim.ts`, `core/Rng.ts` and `core/Clock.ts` import neither `three` nor the DOM. They use only erasable TypeScript (no `enum`, no parameter properties, no namespaces) and import with `.ts` extensions, so Node 24 runs them directly for headless tests.

---

## 2. Simulation

### Frame order
1. `Input` drains edges into the current frame.
2. `Clock` adds `min(dt, 0.25)` and runs 1/120 s substeps. The 0.25 clamp allows 30 substeps, so slow capture hosts still play in near real time.
3. Each substep: input edges by timestamp → `PlayerSim` → `SkiPhysics` → `Colliders` → `SimEvent`s.
4. Interpolated `SimSnapshot` → camera, view, audio, UI. These only read it.
5. Render, then record statistics.

No allocation in the substep. Rendering, camera and audio never write simulation state.

### Heightfield
- Domain `x ∈ [−256, 256]`, `z ∈ [32, −2784]`.
- Build noise and valley shape on a 2 m grid, upsample bicubically to a **1 m `Float32Array` (513 × 2817)**, then stamp features at 1 m.
- Physics samples that array bicubically; the GPU samples the same array as an `R32F` texture. Mismatch near the skier must stay < 2 cm.
- A parallel `Uint8` surface map (packed, powder, ice) drives both friction and the snow shader.
- **Generation is synchronous.** The harness calls `setSeed` three times in one evaluate. Budget: ≤ 700 ms on desktop. Cache the 2 most recent `WorldData`.
- Named streams (`rng('trees')`, `rng('lips')`…) so changing one system never reshuffles another. `Math.random`, `Date` and frame time are banned in world and simulation code.

### Ground contact
- Stay grounded when the gap is < 0.12 m and separating speed is < 0.6 m/s; otherwise become airborne. This prevents chatter on bumps without gluing the skier over lips.
- Predict airtime by stepping the ballistic arc against `heightAt` at 30 Hz: once at take-off, then every 0.1 s.

### Modes
`title → running ⇄ paused`, `running → crashed → running` (0.65 s), `running → finished`, and `showcase` from anywhere.

| Call | Effect |
|---|---|
| `startRun()` / `Enter` / click | `title` → running. `finished` → restart. **No-op while running.** |
| `restart()` / `R` | Same seed, running at the summit immediately. Resets run counters. No world rebuild. |
| `setSeed(s)` | Rebuild synchronously, enter `title`, leave showcase |
| `setShowcaseView(n)` | Freeze simulation, compose, render flagship |

---

## 3. Stage boundary

```ts
interface ViewAdapter {
  build(world: WorldData, quality: QualitySettings): void;
  update(snap: SimSnapshot, events: readonly SimEvent[], cam: CameraState, dt: number): void;
  render(): void;
  showcase(preset: ShowcasePreset, world: WorldData): void;
  resize(w: number, h: number, dpr: number): void;
  stats(): RenderStats;
  dispose(): void;
}
```

**Stage 2, greybox.** `MeshLambertMaterial` flat colours, one `HemisphereLight`, one `DirectionalLight` with a single shadow map, plain fog, gradient background. Primitive trees, rocks, cabins and skier; ribbon trail; simple spray points. A soft blob under the skier shows height in air. The moon direction already matches bible §4.1. No textures, no post, no custom sky. Palette values follow the bible so contrast can be judged. Audio layers and HUD are functional.

**Stage 3, flagship.** Adds `FlagshipView`, `LightBake`, shaders, rig art and final audio polish. It may not edit `physics/`, `PlayerSim.ts`, `CourseSpec.ts`, `Heightfield.ts`, `Features.ts` or collider data. Visual meshes must fit the existing colliders. `?view=greybox` stays available for regression checks. Trajectory hashes from `simulate()` must be identical before and after. One later exception, made on playtest evidence: `PlayerSim.breakFence`, `shed` and `wayRound` stop the shore fence and cabins from trapping the skier. Hashes for runs that touch neither are unchanged.

---

## 4. Flagship rendering

### Terrain: one clipmap draw
*Stage 2 ships a simpler version in `TerrainClipmap.ts`: six CPU-filled levels of 96 × 96 quads from 1 m to 32 m spacing, one draw each, with rim vertices matched to the next level. The design below is the Stage 3 target.*

Eight nested rings of 96 × 96 quads. Ring ℓ has spacing `0.5·2^ℓ` m, giving 24 m to 3,072 m half-extent and about 115k triangles. The vertex shader reads the height texture with `texelFetch` and geomorphs the outer 10% of each ring to hide seams. Set `frustumCulled = false`. Vertices outside the domain collapse. The `Vista` mesh joins the domain edge using the same border heights.

### Three.js r175 details to respect
- `new CSM()` patches `ShaderChunk` globally. Construct it **before** any lit material compiles.
- `csm.setupMaterial(m)` **overwrites** `m.onBeforeCompile`. Use `composeMaterial(m, patches)`: call CSM setup first, capture its hook, then install one hook that runs CSM's and then ours. Set a unique `customProgramCacheKey`.
- Stagger cascades with `light.shadow.autoUpdate = false` and `needsUpdate = true` on the due frames. The shadow matrix only updates when the map renders, so stale cascades remain valid. Expand each by a 15 m margin.
- Terrain does not cast into CSM; its shadows come from `LightBake`. Final key light = `min(bake, csm)`.
- Swaying trees need a matching `customDepthMaterial`.
- Do not use the stock `GTAOPass`: its override-material normal pass ignores displaced vertices. Reconstruct normals from depth.
- `renderer.info.autoReset = false`. Reset once per frame, so `calls` and `triangles` count **all** passes.
- Scene target: `HalfFloatType`, `samples: 4`, with `DepthTexture`. Tone map only in the composite; keep `renderer.toneMapping = NoToneMapping`.

### Frame budget

| Pass | Calls | Triangles |
|---|---|---|
| Terrain, vista, fjord, sky | 8 | 184k |
| Trees, 3 LODs (900 / 180 / 8 tris) | 18 | 127k |
| Rocks, 2 LODs | 8 | 54k |
| Cabins, pier, boat, props | 14 | 24k |
| Skier, trails, particles | 18 | 26k |
| Shadow cascades (worst frame, dedicated low-poly casters) | 30 | 93k |
| Fjord planar reflection, below y=250 | 8 | 23k |
| Sky capture, trail stamps, post | 22 | <1k |
| **Total** | **126** | **≈532k** |

LOD bands: full to 60 m, mid to 220 m, cards beyond, with dithered cross-fades. Instances are bucketed by 128 m course segment for culling.

### Limits

| | Stage 2 | Stage 3 flagship |
|---|---|---|
| Draw calls | ≤ 140 | ≤ 180 |
| Triangles | ≤ 220,000 | ≤ 650,000 |
| JS tick average | ≤ 5 ms | ≤ 4.5 ms |
| JS tick p95 | – | ≤ 12 ms |
| Desktop frame rate | 60 fps | 60 fps |
| Console, page and WebGL errors | 0 | 0 |

`tickMs` is JS time for simulation, pose, camera, view update, audio and UI, over the last 240 frames. GL submission is reported separately as `render.submitMs`.

---

## 5. Quality tiers

| | `flagship` (default) | `software` |
|---|---|---|
| Chosen when | any hardware GPU | renderer string matches `/swiftshader\|llvmpipe\|software\|basic render/i` |
| Resolution | DPR ≤ 2, capped at 2560 × 1440 pixels | 0.6 × CSS size |
| MSAA / GTAO / volumetrics | on | off |
| Shadows | 3 × 2048², staggered 1/2/4 | 3 × 512², staggered 2/6/12 |
| Aurora / bloom | 24 steps / 5 mips | 8 steps / 3 mips |
| Trees full / mid / card | 60 / 220 / all | 25 / 90 / 700 m |
| Particles | 6,000 | 1,200 |
| Planar reflection | on | sky only |

- Tiers change pass toggles, resolution, step-count uniforms and distances. They **never** change programs, palette, tone mapping, physics or placement, so switching never recompiles and light-tier screenshots still look like the game.
- Hardware GPUs never step down automatically. Override with `?quality=flagship|software`.
- **`setShowcaseView()` always renders flagship**, even on software. On software, `title`, `paused` and `finished` also upgrade to one flagship still.
- Stills **render and hold**: draw 3 frames, then skip drawing until something changes (mode, preset, resize). This keeps SwiftShader captures quick and deterministic.
- Software target: ≥ 8 fps at 1280 × 720 while running. Below 4 fps the 0.25 s clamp slows game time.
- Compile all programs at boot with `renderer.compile`, before `title` is shown.

---

## 6. Debug contract: `window.__GAME_DEBUG__`

Installed synchronously at boot, in production builds too. The harness checks for it about 1.5 s after load.

```ts
interface GameDebug {
  getState(): GameState;
  sampleWorldSignature(): WorldSignature;
  setSeed(seed: string): void;            // synchronous; ends in 'title'
  startRun(): void;
  restart(): void;                        // ends in 'running'
  setShowcaseView(presetName: string): boolean; // false if unknown, no console output
  triggerCollisionTest(): { triggered: boolean; failureCount: number; failureReason: string };
  // extensions for reviewers and headless tests
  warpTo(anchor: 'ridge'|'bowl'|'shelves'|'birch'|'couloir'|'shore', speed?: number): void;
  simulate(script: { keys: string[]; seconds: number }[]): { state: GameState; trajectoryHash: string };
}

interface GameState {
  mode: 'title'|'running'|'crashed'|'paused'|'finished'|'showcase';
  seed: string;
  elapsedSec: number;
  scoreOrProgress: number;     // descent progress 0..1, monotonic within a run
  primaryMetric: number;       // speed in km/h
  position: { x: number; y: number; z: number };
  velocity: { x: number; y: number; z: number };
  groundedOrActive: boolean;   // true = skis on snow
  failureCount: number;        // hard crashes since the last restart, kept across practice keys; glances are not failures
  failureReason: 'tree'|'rock'|'structure'|'overrotation'|'impact'|'out_of_bounds'|'debug'|null;
  inFailureOrRecovery: boolean; // true only during the 0.65 s lockout
  paused: boolean;
  finished: boolean;
  audio: {
    initialized: boolean; muted: boolean; running: boolean; voices: number; // running is false while silent
    reactiveMetrics: { wind: number; edge: number; powder: number; fjord: number;
                       forest: number; pad: number; lastTransient: string|null };
  };
  render: { calls: number; triangles: number; geometries: number; textures: number;
            submitMs: number; tier: 'flagship'|'software';
            lastFlagship: { calls: number; triangles: number }|null };
  tickMs: { last: number; avg: number; p95: number };
  // extensions
  styleScore: number; flow: number; multiplier: number; zone: string;
  edge: number; preload: number; airtimeSec: number; lastLanding: string|null;
  counts: { linkedCarves: number; pops: number; tricks: number; nearMisses: number; glances: number };
}
```

`WorldSignature`: `{ seed, heightHash, heights[16], trees, rocks, lips[], firstTrees[5] }`, all numbers rounded to 3 decimals. `triggerCollisionTest()` starts a run if needed and forces a real crash through the normal recovery path.

`render.lastFlagship` exists because the capture host reports software-tier numbers during play. Check Stage 3 budgets against it.

---

## 7. Harness traps

- **Favicon:** add `<link rel="icon" href="data:,">` to `index.html`. A missing favicon logs a console error and fails the smoke check.
- **First canvas:** the WebGL canvas must be the first `<canvas>` in the document. Build the HUD from DOM and SVG.
- **Clicks:** the harness clicks (640, 360), then presses `Enter`. The second input must do nothing.
- **Instant taps:** `pressKey` sends keydown and keyup with no delay. Never poll for taps.
- **Held keys:** keys stay down while screenshots are taken, so holds can run longer than their stated duration.
- **Warnings:** any non-`log` console text matching `webgl|shader` is recorded. Avoid `readPixels` and deprecated Three.js calls.
- **Blur:** clear held keys on window blur. Auto-pause only on `visibilitychange`, never on blur.
- **Resize:** handle 1280 × 720 → 1920 × 1080 within 300 ms.

---

## 8. Lifecycle and verification

- Every geometry, material, texture, target, listener and audio node registers with `Disposer`. `setSeed` disposes world-scoped resources only; programs and the audio graph persist.
- After 10 `setSeed` + `restart` cycles, `geometries` and `textures` return to their starting values.
- One `AudioContext` for the session, created on first gesture.

**Stage 2 exit:** build passes; capture smoke passes; seeds are repeatable and varied; a scripted safe-line run finishes on all 3 seeds with ≤ 2 crashes; bible §2.8 passes; Stage 2 limits hold.

**Stage 3 exit:** trajectory hashes unchanged; `lastFlagship` within limits; all 6 presets match bible §6; bible §3 value rules hold in the captures; zero errors.

---

## 9. Flagship as built

Where this differs from sections 4 and 5, this section is right. Code lives in `src/render/flagship/`, shared GLSL in `src/shaders/common.ts`, visual terrain and the light bake in `src/world/Alpine.ts` and `LightBake.ts`.

- **Terrain:** 8-level clipmap, 96 cells a side, culled by quadrant, plus six strips for the far range. The reflection draws the strips at half density.
- **Shadows:** three nested cascades (13, 62 and 270 m), then baked long shadows to the horizon. A cascade is cleared once, before the prop casters and the skier draw into it; `autoClear` stays off for the whole pass, or the skier would wipe the props.
- **Undergrowth:** `Forest.undergrowth` adds knee-high birch with no colliders. Keep it low and off the safe line.
- **Measured:** see the birch budget below; the showcase presets are lighter. No hardware GPU was available, so flagship frame rate is unmeasured.
- **Shoreline:** the bed below the tide keeps an unbroken slope at the waterline, and the wet band, ice plates and lapping edge all widen with the pixel footprint.
- **Software tier, live play only:** 0.54 render scale, 1024 shadow maps (2048 for the widest cascade), no GTAO, volumetrics, MSAA or anisotropy. Foliage is drawn in three steps (`SoftKit` in `Instances.ts`): spruces as solid cut-outs with depth, birch wood with depth, then birch twig cards sorted far to near without depth writes. Never let see-through cards write depth here; they erase the trunks and trees behind them. Solid shapes switch detail level outright and only twigs cross-fade. Spires and limbs widen to about a pixel. Shadows use `pcfLong` in all three cascades: a fixed tap pattern along the pixel's footprint, with no random rotation. FXAA runs at source size, then a sharp bicubic enlarges to the canvas. A fence skips drawing while the last frame is unfinished, so simulation and input stay in real time at 3 to 5 drawn frames a second. Stills and showcase views always run the full chain.
- **World load:** `view.prepare()` bakes a new seed (about 0.6 s) before tick timing starts, so tick statistics exclude it.

- **Birch budget:** the birch belt (1300 to 1660 m) is the heaviest place. Held frames redraw all three cascades at once, so measure those, with a moving chase camera, on every mountain. Autopilot sweeps now peak at 595k triangles and 121 calls over all 8 mountains, held or live. Spruces have a fourth, 38-triangle level past 175 m that is also their caster in the widest cascade, and the skier is drawn into the second cascade only when their shadow can leave the first.

**Focal pass**

- **Skier:** `flagship/skier/` holds one skinned mesh in one draw (18k triangles, 33 bones). `sculpt.ts` has the modelling tools, `anatomy.ts` the figure, `material.ts` one PBR shader keyed by part id, and `Skier.ts` the IK, cloth springs and scarf. It is drawn into one or two cascades as well as the view, so each triangle counts two or three times.
- **Pose:** `player/SkierPose.ts` turns snapshots into posture for both views. `SkierRig` is only used by `?view=greybox`.
- **Snow effects:** `SkiEffects` decides what the skis do to the snow. `Tracks` draws grooves, skids and landing bowls in one draw; every mark feathers in and out. `Spray` draws all particles in one draw; its torn detail is world-space noise, so sprites join into one plume, and it thins out along the sight line to the skier.
- **Payoff light:** `post.flash` and `post.flashSide` light the rim of vision.
- **Type:** `src/ui/fonts/*.ttf` is an original face, inlined by Vite. Rebuild it with `node tools/build-font.mjs`.
- **HUD:** the line at bottom right is the real descent profile of the current seed.
- **Audio:** `Mix` accepts any `BaseAudioContext`, so an `OfflineAudioContext` can render it for checks. `AudioEngine` schedules nothing while the context sleeps, because a stopped clock would hold voices open.
- **Seeds:** `N` cycles `MOUNTAINS` in `Game.ts`.
- **Skis on snow:** the body stands between vertical and the slope normal, so `Skier.lay()` fits each ski separately: pitch from the snow under tip and tail, roll from the real normal, then the edge angle. Grooves end at `Skier.marks` (the tails, or underfoot in a skid), because the track overlay would otherwise paint over the skis.
- **Shore fence:** `Rails.ts` holds every panel whole and smashed in one mesh, and folds the hidden one to a point. The `smash` event (value = fence panel) swaps them; `start` mends the fence. The greybox view does not show the break.
- **Finish view:** `camera/FinishCamera.ts` tests sight lines to boots, hips and helmet against terrain, colliders, rocks, shingle, racks and the pier, then settles on the clearest angle. `berth()` eases the drawn skier out of the pier's timber edge, which has no collider. It is presentation only. `world/Harbour.ts` places the shingle and keeps it to pebbles where skiers stop.
- `window.__LY` is the live view and `window.__game` the game, in dev builds only.
