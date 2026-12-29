# LYNGEN — Summit-to-Fjord Freeride Skiing Brief

Build a breathtaking, flagship-quality 3D browser freeride skiing game set in the Lyngen Alps (Lyngsalpene), Northern Norway during polar blue hour under the northern lights.

Everything must run locally in the browser using TypeScript, Vite, and Three.js with zero external network assets (all geometry, shaders, textures, snow tracks, particles, and Web Audio sound synthesis generated procedurally in code).

## Visual Identity and References

Inspect the four real photographs in `art-references/` before designing or changing visuals:

- `art-references/01-lyngen-fjord-aurora.jpg` — Storfjorden and Lyngen Alps under moonlight and green aurora, showing sharp snow-and-rock alpine silhouettes and long vertical amber shoreline reflections across dark fjord water.
- `art-references/02-lyngen-alps-aurora.jpg` — Sub-arctic pines silhouetted against luminous emerald-teal aurora ribbons and deep polar twilight sky.
- `art-references/03-lyngen-freeride-ski.jpg` — Steep wind-grooved Lyngen snow slope plunging directly toward the dark arctic fjord surrounded by jagged snow-striped mountains.
- `art-references/04-fjord-rorbuer-aurora.jpg` — Sweeping layered emerald northern lights over dark Norwegian peaks with glowing warm village/rorbuer lights reflected in golden vertical streaks across the fjord.

Target mood and art direction:

- Polar blue hour twilight — deep slate-indigo and cobalt shadows in alpine bowls, cold silver-blue twilight catching wind-sculpted snow ridges, stark exposed dark gabbro rock faces cutting sharply through steep terrain, never neon-cyberpunk and never flat plastic white.
- Sweeping, translucent multi-curtain GLSL northern lights (emerald green fading gently toward faint violet at upper altitude) with subtle vertical ray shimmer, casting gentle cool ambient tint onto snow and shimmering across dark wind-rippled fjord water.
- Windblown snow spindrift skimming across summit ridges, and backlit powder plumes curling behind hard ski carves.
- Snow-laden sub-arctic birch and dark spruce pockets along the lower valley walls and couloirs.
- At the fjord shoreline base: a recognizable cluster of dark-red Norwegian wooden rorbuer cabins, a wooden pier, a small moored fishing boat, and warm amber window/lantern light spilling softly onto surrounding snow and reflecting in broken golden columns across the dark water — acting as a natural visual destination from the summit drop-in.

## Gameplay, Physics, and Feel

- Open directly perched on a dramatic knife-edge Lyngen summit ridge looking straight down the alpine face toward the dark Lyngenfjord and glowing coastal cabins below. No opaque modal blocking the world; show a restrained floating Nordic title and compact controls hint that dissolve seamlessly into live skiing on first movement input (or Space/Enter).
- Core controls (desktop keyboard):
  - `A` / `D` or `ArrowLeft` / `ArrowRight`: carve left and right with weighty edge bite, progressive lean angle, and real momentum transfer (not twitchy arcade sliding).
  - `W` or `ArrowUp`: aerodynamic tuck to gain downhill speed.
  - `S` or `ArrowDown`: edge brake / snow-spray hockey stop.
  - `Space`: jump / ollie (extra pop off terrain crests and snow lips), with mid-air attitude/grab feel and knee-compression landing absorption.
  - `R`: instant clean restart back to summit drop-in.
  - `P` or `Escape`: pause / resume cleanly (including pausing physics, timer, and attenuating/suspending audio).
  - `M`: mute / unmute audio cleanly.
- Articulated freeride skier (never a stiff capsule or basic stick figure): distinct torso, head/helmet/goggles, upper/lower arms with ski poles, hips, bent knees/legs, boots, and twin curved freeride skis. Body leans dynamically into carves, crouches low in tuck, tucks/spreads in mid-air, compresses on landing, carves persistent twin snow tracks into the terrain behind the skis, and kicks up directional backlit powder spray proportional to carve angle and speed.
- Camera feel: smooth third-person chase camera that leads turns subtly, rolls gently with strong carves, breathes FOV dynamically at high speed, stays clear of terrain without clipping, and delivers a subtle impact micro-impulse on heavy landings.
- Summit-to-fjord run loop (60–90 seconds): live run timer, speed (km/h), remaining elevation to fjord (m), optional carve/air style readout, personal-best ghost line/marker stored locally per seed, and a calm celebratory shoreline arrival camera when reaching the rorbuer pier apron.
- Terrain, rock outcrop, and tree collisions must work reliably without falling through the world or getting wedged in geometry; hard crashes trigger a clean tumble/snow-burst feedback and fast automatic recovery onto a safe nearby slope position.
- Deterministic mountain seeds: the same seed string must reproduce the exact same mountain geography, obstacles, and shoreline placement; different seeds must produce meaningfully different Lyngen peaks and lines. Include default seeds `lyngen-001`, `lyngen-002`, `lyngen-003` plus a clean UI control to pick or enter any seed and generate a new peak.

## Procedural Audio (Web Audio API)

Synthesize all sound locally in code with zero audio files, unlocking cleanly on first user interaction:

- Dynamic ski-edge snow carving hiss (filtered noise whose center frequency, resonance, and gain respond smoothly to speed and edge carve intensity).
- High-altitude wind rush scaling with speed and altitude.
- Airborne hush when leaving the ground (ski-snow contact cuts cleanly to wind), followed by a crisp muffled snow-compression thump scaled by vertical landing velocity.
- Distinct soft snow-impact crunch on crash/tumble and subtle calm coastal wind/water ambience near the fjord pier.
- Clean handling of mute toggle (`M`), pause (`P`/`Esc`), tab visibility/blur, and rapid restarts with zero clipped audio or leaked nodes.

## Interface and Presentation

- Ultra-minimal Nordic typography (crisp thin-weight geometric/humanist sans, tabular numerals, subtle text shadow for legibility on snow without chunky opaque grey HTML boxes).
- Keep 95% of the viewport open for the mountain. Compact edge-aligned HUD for speed, altitude remaining, run time, and active seed; minimal unobtrusive pause/seed drawer when paused or clicking seed indicator.
- Handle window resizing (`1280x720`, `1920x1080`, narrow windows) and window blur/focus loss cleanly (clearing held keys on blur so inputs never stick).

## Architecture and Performance Budgets

Keep the codebase modular so visual, physics, audio, and UI subsystems can be upgraded independently without monolith files:

- Recommended module split under `src/`: `terrain/`, `shaders/`, `skier/`, `physics/`, `world/`, `audio/`, `camera/`, `ui/`, `core/`.
- Cleanly dispose Three.js geometries, materials, textures, and event/audio resources when switching seeds or resetting so memory never leaks.
- Keep desktop GPU budgets disciplined so real laptops hit smooth 60fps:
  - Target draw calls (`renderer.info.render.calls`) <= 140 during normal descent.
  - Target triangles (`renderer.info.render.triangles`) <= 220,000 per frame.
  - Target average JS simulation tick time <= 4ms (p95 <= 10ms) independent of GPU/SwiftShader rasterization.
  - Zero console errors, zero uncaught page errors, zero WebGL shader compilation or runtime warnings.

## Verification Hook (`window.__LYNGEN_DEBUG__`)

Expose a compact, read-only + camera/state inspection interface on `window.__LYNGEN_DEBUG__` so automated Playwright capture and reviewer scripts can verify gameplay, audio, seeds, performance, and matched before-and-after views reliably:

- `getState()`: returns `{ mode, seed, elapsedSec, speedKmh, altitudeM, progress01, position: [x,y,z], headingRad, carveAngle, grounded, airtimeSec, crashed, paused, finished, crashCount, trackPoints, audio: { initialized, muted, running, carveGain, windGain }, render: { calls, triangles, geometries, textures }, tickMs: { last, avg, p95 } }`.
- `getTerrainHeight(x, z)`: returns deterministic terrain surface elevation at `(x, z)` so tests can verify seed repeatability and variation directly.
- `startRun()`: starts/drops in from the summit title state (identical to pressing `Space`/`W`).
- `setSeed(seed: string)`: deterministically rebuilds the mountain for `seed` and resets cleanly to summit drop-in.
- `setShowcaseView(preset: 'summit' | 'midslope_carve' | 'airtime' | 'trees_couloir' | 'fjord_rorbuer' | 'close_skier')`: places the skier/camera at a deterministic representative moment for that seed so visual reviewers can compare matched viewpoints across passes without breaking normal gameplay (calling `restart()` or pressing `R` restores normal summit play).
- `triggerCrashTest()`: moves skier safely into a test obstacle collision or triggers collision path to verify crash/recovery behavior cleanly (in addition to real steering collisions).
- `restart()`: clean instant reset to summit drop-in.
