# LYNGEN: Design Bible

*Summit to fjord, one breath, polar blue hour.*

Companion files: `ARCHITECTURE.md` (code structure, budgets, debug contract), `capture-plan.json` (evidence and playtests).
Units are metres, seconds and m/s unless stated. World axes: **+Y up, −Z downhill, +X skier's right**. `s = −z` is downhill course distance.

Values marked **[T]** are tuned defaults. They came from a 120 Hz centreline simulation with no hazards or meander, so Stage 2 should start from them and may adjust by ±20% on playtest evidence. Everything unmarked is a rule.

---

## 1. Emotional target

**One line:** you are small, alone and completely in control on a huge quiet mountain, then it becomes the fastest two minutes of your day, and it ends at a warm lit window by black water.

| Beat | Time | Feeling | What delivers it |
|---|---|---|---|
| Stillness | title, until input | Awe, held breath | Skier at the ridge edge, spindrift over the skis, tiny red cabins 900 m below. Wind only. |
| Commitment | 0–6 s | "Here we go" | Skate-push, the edge hiss fades in, first cornice at `s=95` |
| Rush | 6–40 s | Speed, scale, big linked arcs | Upper Bowl: wide, steep, blue-white, long spray |
| Play | 40–60 s | Joy, float, stomp | The Shelves: three marquee lips with visible landings |
| Tension | 60–95 s | Focus, threading | Birch belt, then the spruce couloir: dark, narrow, headlamp, shafts |
| Release | 95–115 s | Exhale, arrival | Couloir mouth opens onto fjord, aurora and warm windows; one last slash stop at the pier |
| Hook | after | "I can beat that" | Zone split deltas, best style line, instant `R` |

**Aurora is the flow meter.** Its brightness, speed and magenta fringe rise with Flow, as does the music pad. The player reads their state from the sky, not from a gauge.

**Replay hook:** total time, style score, per-zone split deltas against the local best (`+0.8` / `−1.2`), and medals. Medal times **[T]**: Bronze 150 s, Silver 115 s, Gold 98 s, Aurora 88 s. Results show within 1 s of finishing and `R` starts a new run immediately.

---

## 2. Exhilaration, Weight & Fair Mastery Contract

Enforced in Stage 2 and re-checked in Stage 3. Stage 3 may not change any value in this section.

### 2.1 Weight and momentum

Fixed step 120 Hz. State: position, velocity, heading ψ, edge `e ∈ [−1,1]`, preload `p ∈ [0,1]`, Flow `F ∈ [0,1]`.

| Parameter | Value [T] | Result |
|---|---|---|
| Gravity, ground and air | 13.0 | Snappy arcs, never moon-floaty |
| Snow friction μ | 0.045 packed, 0.065 deep powder, 0.025 wind ice | |
| Drag `k` (decel = k·v²) | upright 0.0076, tuck 0.0047; × (1 − 0.16·F) | On 22°: 85 km/h upright, 109 tuck, 119 tuck at full Flow |
| Soft speed cap | surges fade from 40 to 0 at 43 m/s (155 km/h) | |
| Edge response | first-order, τ = 0.10 s engage, 0.07 s on reversal | Quick, never twitchy |
| Turn rate | `ω = e · min(1.7, 19/v)` rad/s | R 12 m at 54 km/h, 26 m at 79, 41 m at 100 |
| Lateral grip | removes side-slip with τ = 0.045 s, up to 24 m/s² × surface (powder 0.85, ice 0.6) | Edges bite; overload becomes a visible skid that costs speed |
| Brake (`S`) | skis pivot across travel, decel 9 rising to 14 over 0.25 s | 100→30 km/h in about 1.6 s |
| Brake + steer | turn rate × 1.7 with skid | Emergency slash turn |
| Start push | 0→7 m/s in 0.8 s | |

Rules:
- Edge force acts perpendicular to the skis. A clean carve keeps speed; a skid spends it.
- No input means gravity only. The skis drift toward the *local fall line* at ≤ 0.35 rad/s. They never drift toward the course centre.
- Landings, compressions and turns visibly load the legs. Mass must be readable with sound off.
- Verified envelope: upright no-input 125 s; cautious 45° carving 138–160 s; tuck + linked carves + pops about 94 s; expert about 83 s. Peak 150–165 km/h only for experts.

### 2.2 Controls

| Input | Ground | Air |
|---|---|---|
| `A`/`D` or `←`/`→` | Carve | Tap (<0.18 s): small yaw trim. Hold: spin, up to 330°/s |
| `W`/`↑` | Tuck | Grab (style, stable) |
| `S`/`↓` | Hockey-stop brake | **Fresh press:** committed backflip if predicted airtime ≥ 0.85 s, otherwise a grab |
| `Space` | Tap: pop. Hold: preload, release: big pop | Buffered pop on touchdown |
| `R` / `P`,`Esc` / `M` | Restart / pause / mute | same |
| `N` | Another mountain (title, pause and results only) | – |
| `1`–`6` | Practise a zone: a fresh run from that zone at 65 km/h. No medals or bests. | same |
| `Enter`, click | Start; ignored while running | |

All edges (keydown and keyup) go through a timestamped queue. A 0 ms tap must always register, even inside one slow frame.

### 2.3 Signature verbs

**Linked carve.** Hold `|e| ≥ 0.7` for ≥ 0.55 s with a heading sweep ≥ 25°, then cross to the other edge within 0.35 s. Payoff: **Rebound**, +1.2 m/s, a snow-fan burst, a crisp edge snap and a camera roll through centre. The sweep requirement stops key-wiggling from farming speed.

**Pop.** Tap impulse 3.9 m/s (0.65 s of air on 22°). Full preload takes 0.45 s and gives 5.4 m/s (0.90 s on a plain slope, 1.4–2.2 s off a lip).
- *Perfect pop:* release within −0.12 to +0.10 s of the lip edge, impulse × 1.15. Coyote time after leaving a lip is 0.10 s.
- Pop pressed ≤ 0.15 s before landing fires on touchdown.
- Total airtime is capped by lip design at 2.4 s.

**Air.** Spins carry angular momentum. A flip is one committed 360° rotation lasting 0.88 × predicted airtime, so it completes if the prediction holds. A flip pressed ≤ 0.15 s before take-off is buffered. With no steer input in the last 0.35 s, heading eases to the nearest aligned direction, forward or switch. Switch landings auto-revert in 0.35 s.

**Stomp.** Graded by angle δ between skis and velocity, modulo 180°:

| Grade | Condition | Effect |
|---|---|---|
| Stomp | δ ≤ 20° and airtime ≥ 0.7 s | +2.5 m/s surge, snow ring, deep thump |
| Clean | δ ≤ 45° | +1.5 m/s if airtime ≥ 0.5 s |
| Sketchy | δ ≤ 75° | −12% speed, 0.3 s wobble, full control kept |
| Washout | δ > 75° | −35% speed, long skid, **not a crash** |
| Crash | flip pitch error > 70°, or normal impact > 22 m/s | rare, and caused by the player |

Stomp and Clean surges are for **earned air** only (§2.9).

Designed lips produce 6–16 m/s normal impacts. Heavy-landing feedback starts at 12.

### 2.4 Flow and risk payoff

Multiplier `×1–×5 = 1 + floor(F · 4)`. Flow holds for 2.5 s after any gain, then decays 0.035/s.

| Bold act | Flow | Surge |
|---|---|---|
| Linked carve | +0.06 | +1.2 |
| Clean / Stomp | +0.06 / +0.10, plus 0.05 per second of air | +1.5 / +2.5 |
| 360° spin / flip landed | +0.12 / +0.16 | included in landing |
| Near miss: trunk or rock gap < 1.1 m at > 12 m/s, no contact within 0.3 s | +0.10 | +1.0 |
| Thread: two near misses within 0.6 s | +0.20 | +2.0 |
| Daring line completed (table below) | +0.15 | +3.0 |
| Glancing contact / crash | −0.25 / × 0.4 | |

Surges are applied over 0.35 s along velocity. Each has the same signature: FOV kick, wind swell, rising two-note chime, aurora pulse. Each object pays once per run.

### 2.5 Course: summit y = 926 to fjord y = 3 over 2,560 m

| Zone | `s` | Mean slope | y at start | Character |
|---|---|---|---|---|
| 1 Ridge *(Tinden)* | 0–220 | 16° | 926 | Wind-scoured spine, sastrugi, first cornice |
| 2 Upper Bowl *(Storskåla)* | 220–820 | 25° | 862 | 260 m wide powder bowl with rolls and rock islands |
| 3 The Shelves *(Hyllene)* | 820–1300 | 21° | 584 | Three terraced marquee lips |
| 4 Birch Belt *(Bjørkeskogen)* | 1300–1720 | 19° | 400 | Open birch, glades and pillows |
| 5 Spruce Couloir *(Grandjuvet)* | 1720–2180 | 22° | 254 | 26–40 m wide gully, banked walls, dark |
| 6 Shore *(Fjæra)* | 2180–2560 | 10° | 71 | Fields, fences, cabins, pier finish |

Centreline `xc(s)` meanders with seeded amplitude: ±18 m on the Ridge, ±60 m in the Bowl, ±45 m elsewhere. Holding `W` alone must never be a viable line.

**Lips [T]**, height H and ramp L. Seeds jitter `s` by ±10 m, lateral position by ±12 m and H by ±10%:

`s` 95 (1.5/12), 175 (1.4/12), 300 (1.9/14), 520 (2.1/16), 720 (1.9/14), **900 (2.6/18), 1060 (2.9/20), 1220 (3.3/22)**, 1500 (1.6/12), 1900 (1.8/12). The fall-away past the edge is 5–8 m.

Lips are 14–30 m wide, not full-width. Going around is always possible and always slower.

| Zone | Safe line | Daring line | Daring payoff |
|---|---|---|---|
| Ridge | 3 m roll-in, skier's left | Cornice drop, skier's right, 5 m | Early speed for the bowl |
| Bowl | Wide S-turns between rolls | Gap between twin rock islands, 6 m wide | Direct line, about 2.5 s faster |
| Shelves | Ramp-around benches | Chain all three lips; third clears a rock band | Biggest air in the game |
| Birch | 14 m glade | Tight line with 3.2–4 m trunk gaps | Repeated threads |
| Couloir | Gully floor, 26 m | High bank rides and a chockstone gap | Carries speed out of the mouth |
| Shore | Open field | Barn-roof kicker, then the fence gap to the pier | Style finish |

**First-20-seconds contract.** By `s=300` (about 16 s of play) every player has met steep speed, two lips, one visible rock choice and one near-miss opportunity. For `s < 260` no hard collider sits within 11 m of `xc`, and rocks flank the outside of that lane. It is safe but not empty: sastrugi, rolls and lips fill it.

**Banned:** self-centring rails, bumper walls, steering magnetism toward a line, corridors longer than 80 m with no lip, roll, turn or hazard, any stretch over 6 s where no input is the best input, and speed that rises without a decision.

### 2.6 Fair failure

- **Hazard sight.** Every hard hazard is visible ≥ 1.6 s ahead at 30 m/s. The landing zone of each lip (90 m × 16 m, along the exit direction) has no hard colliders.
- **Collider honesty.** Tree colliders are trunks only (r 0.20–0.35). Branches are soft: snow puff, −3% speed. Rock colliders are inset 10% from the visible surface. Skier radius is 0.35.
- **Crash test.** A crash needs *both* closing speed along the contact normal ≥ 9 m/s *and* a near-centre hit, `|b| ≤ 0.55·(r₁+r₂)`.
- **Everything else glances.** Deflect along the tangent, lose 8–20% speed, spray bark or sparks, shake, keep full control.
- **Fences break.** Old rails give way to any contact. A hard square hit is still a crash, but it tumbles through and stands up on the downhill side; a lighter one bursts through for 10–22% of speed. The skier is past the fence within 2 s of impact, always.
- **Cabins shed.** A crash on a cabin front throws the skier along the wall to its corner, facing the gap. A glance skims the wall without losing speed on every touch.
- **Clearing.** Passing over a rock's top height is a clear, and pays as a near miss.
- **Terrain never kills.** Ridges and gully sides are skiable walls. By `|x| = 230` they rise ≥ 90 m above the course, more than the 71 m that 43 m/s can climb, so there are no invisible walls. Going beyond `|x| = 250` triggers a safety recovery with reason `out_of_bounds`; it must never occur in playtests.
- **Water is a finish.** Crossing the shore at speed gives a short water skim, then the finish. It is never a failure.

**Recovery, 0.65 s total in real time:** 0–0.40 s tumble along the deflected velocity; 0.40–0.65 s pop up facing clear snow. Control then returns at `max(45% of pre-crash speed, 9 m/s)`. For the next 1.2 s all contacts glance. No menus, no fade to black. `R` puts the player at the summit and moving within 150 ms without rebuilding the world.

### 2.7 Camera feel

| | Slow | Fast (≥ 38 m/s) |
|---|---|---|
| Distance / height | 4.7 / 2.05 | 5.3 / 1.7 |
| Vertical FOV | 54° | 74°, 86° at most with kicks |
| Look-ahead along velocity | 6 m | 16 m |

- Critically damped: position τ 0.12 s, yaw τ 0.18 s. The camera follows *velocity*, not heading, so spins and skids read clearly.
- The camera reads the crest ahead: it rises and tips before a drop instead of after it.
- Roll into carves 4.5° slow, 7.5° fast, on a spring. In air: +1.2 m distance, tilt down to show the landing, FOV +3°.
- Landing dip ∝ impact, ≤ 0.35 m. Trauma-squared shake ≤ 1.2°. Surge FOV kick +4° over 0.12 s, decaying over 0.5 s.
- Hitstop: a heavy landing holds time at 12% for up to 0.07 s, a glance or crash for about 0.03 s. Presentation only, so results never change.
- A preload squeezes the lens and drops the camera; the pop releases both.
- Near misses shove the camera away from the object and light that edge of vision; threads, lines and stomps light both edges.
- Never clips terrain or rocks (≥ 0.8 m clearance). Trees between camera and skier dither out.
- `prefers-reduced-motion`: no shake, roll × 0.3, FOV range halved.

### 2.8 Acceptance checks for the Fun Director

1. A first-time player lands an air within 10 s of starting.
2. Release-to-response is ≤ 1 rendered frame for pop and carve onset.
3. A hands-off, tuck-only or blind-hopping run is ≥ 8 s slower than a linked-carve tuck run on the same seed, and blind hopping never earns Aurora.
4. A cautious run on the safe line finishes with ≤ 2 crashes.
5. No crash in any recording has an unclear cause. Median time from crash to control is ≤ 0.70 s.
6. `lockedRatio` < 0.08 in every playtest scenario, and median `primaryMetric` > 45 km/h in `sustained_flow`.

### 2.9 Stage 2 tuned values

`src/physics/tuning.ts` is the source of truth. Changes from the starting values above, each from headless runs and playtests:

| Value | Start | Tuned | Why |
|---|---|---|---|
| Tuck drag | 0.0047 | 0.0042 | Skilled scripted runs were about 10% slower than the target envelope |
| Powder friction | 0.065 | 0.058 | Same |
| Full-preload pop | 5.4 | 5.7 | A flip fits on a plain slope |
| Flip minimum airtime | 0.85 s | 0.74 s | Presses just after take-off were refused |
| Start push | 7 m/s | 8 m/s | Livelier first second |

**Earned air.** Landing surges and full Flow need air the mountain gave: a launch off a lip, a roll or drop taken without a pop, or a pop that flies at least 0.35 s longer than it would on flat snow. Pops within 0.3 s of a lip always count. A flat hop pays no surge, a small first-time Flow and style bonus, and sheds up to 1.6 m/s per second of air. Blind hopping must never beat carving.

**Variety.** Each repeat of a trick (hop, flip, grab, each spin size) halves its style and Flow. One repeat is forgotten every 11 s, so tricks spread across the lips stay at full value. Spins, flips and grabs off a flat hop are worth 35%.

**Carve chains.** Rebound starts at +1.2 m/s and adds 0.15 for each unbroken link, up to +1.8.

Added rules:
- **Tuck turn × 0.9.** Standing up turns tighter than tucking.
- **Traverse limit.** Outward turning fades out between 54° and 80° from the *local fall line*. Past 66° gravity swings the skis back down the slope underfoot, so an over-held carve glides across the hill and arcs down a side wall instead of stalling. The held edge scrubs speed, so it is never the fast line. The reference is always the local slope, never the course centre.
- **Carried steer.** A carve still held at take-off needs 0.42 s, not 0.18 s, to become a spin, so lips do not spin the player by accident.
- **Skate-up.** Below 8 m/s with the brake released, the skier skates: 8.5 m/s² in a tuck, 5 m/s² upright, fading with speed.
- **Opening pitch.** `s` 8–48 is steeper than the Ridge average; the rest of the Ridge is slightly flatter.

---

## 3. Art direction

From the references: *01* gives moonlit snow relief, black water and long amber reflections. *02* gives spruce silhouettes against a teal-green sky. *03* gives scale, and a saturated blue/orange skier against white. *04* gives the big sweeping aurora arc above tiny warm lights. Take mood and palette from them; do not copy compositions or use them as textures.

**Style:** sculpted and slightly simplified. Large clean planes, crisp ridgelines, fine detail only near the camera. Beauty comes from light and silhouette.

| Role | Hex | Use |
|---|---|---|
| Zenith | `#0B1736` | upper sky |
| Mid sky | `#1F4468` | |
| Horizon band | `#5C7F9B` to `#C98F7E` | last twilight, low and narrow, over the fjord mouth |
| Snow, moonlit | `#C4D6EA` | |
| Snow, shadow | `#3E5F8C` | never grey, never black |
| Rock | `#232B38` | |
| Fjord | `#071524` | |
| Aurora core / fringe | `#4DF0A0` / `#B45CFF` | |
| Spruce / birch bark | `#13241F` / `#B9BDC4` | |
| Cabin red / window | `#A62B1F` / `#FFB35C` | the only warm mass in the world |
| Skier | jacket `#1C7BD6`, trousers `#F0502A`, helmet `#F6C82E` | unique saturation, always findable |

**Value rules**
- The skier contrasts with the snow behind by ≥ 0.25 luma.
- Rideable snow displays at 0.30–0.68 luma, including in shadow and in the couloir. The headlamp and aurora fill protect the floor.
- Only windows, aurora cores, glints and moonglade may exceed 0.9.
- Warm colour covers < 3% of the frame until the Shore.

---

## 4. Real-time rendering spec (Stage 3)

### 4.1 Light and shadow
- **Key: moon.** Azimuth 38° left of the fall line and ahead, elevation 24°, colour `#CFE0FF`. It rakes across the slope (N·L about 0.65), rims the skier, and lays a moonglade on the fjord. Moon disc sits just above the default frame.
- **Fill:** sky and aurora ambient from a low-resolution sky capture. Green tint is capped at 18% of snow ambient. Twilight gives a faint rose bounce from the horizon.
- **Practicals:** headlamp (one unshadowed spot, 24°, 45 m, fading in below `y=420`), plus emissive windows and pier lamps with analytic warm pools on snow.
- **Shadows, two systems that together cover 100% of the vista:**
  1. *Baked moon visibility and AO* over the whole heightfield, computed per seed. Peaks and ridges throw long soft shadows at every distance. It also darkens trees, rocks and cabins standing in it.
  2. *Three CSM cascades*, splits 28 / 120 / 520 m, 2048² each, for skier, trees, rocks and cabins. C0 updates every frame, C1 every 2nd, C2 every 4th.
  Beyond 520 m trees get a baked elongated ground shadow. A single small shadow box around the player is forbidden.

### 4.2 Snow, the hero material
- Diffuse wrap 0.35 with a blue-cyan subsurface tint in the terminator; backscatter glow on thin lips and spray against the moon.
- Three normal scales: sastrugi (3 m, wind-aligned, strongest on the Ridge), ripple (0.4 m), grain (2 cm, fades by 12 m).
- **Glints:** world-space hashed microfacets that sparkle with view change, filtered by pixel footprint so they never shimmer or crawl. Density peaks 4–30 m from camera.
- Wind ice reads darker and glossier (roughness 0.35) and matches the physics surface map exactly. Powder roughness is 0.85.
- **Tracks:** a world-anchored 64 m deformation map around the skier (depth, thrown rim, compaction) with parallax-correct normals. A ribbon carries tracks beyond it, so the whole descent stays signed on the mountain.

### 4.3 Rock, trees, buildings, water
- **Rock:** triplanar albedo and normal above 42° slope, strata bands, snow caught on ledges by up-facing mask, thin ice speculars.
- **Contact:** every instance has vertex AO, plus a snow skirt or tree well at its base, plus GTAO. Nothing may look placed on top of the ground.
- **Spruce:** 3 tiers. Layered drooping boughs, snow load on top faces, wind sway in the vertex shader. **Birch:** pale forked trunks with fine frosted twigs, translucent against the aurora.
- **Rorbuer:** 9–12 red cabins on stilts with white trim, snow roofs, drying racks, a pier and one moored boat. Windows vary in warmth. Chimney smoke drifts.
- **Fjord:** Fresnel (F0 0.02) over near-black absorption. Reflects sky and aurora, with a low-resolution planar pass for mountains and cabins below `y=250`. Lights stretch into long vertical streaks. Two wave scales, calm. Thin frazil ice and a wet dark band at the shoreline.

### 4.4 Atmosphere
- Analytic height fog: dense and blue below `y=140`, thin above; density slowly drifts. Distant ridges separate into at least 5 tonal steps.
- Directional in-scatter toward the moon and the twilight band.
- Half-resolution 10-step volumetric march against cascade C1 for moon shafts in the couloir and birches.
- **Sky layers:** gradient, twinkling stars with magnitude variety, thin cirrus, moon with halo, aurora.
- **Aurora:** three folded curtains, raymarched in 24 steps at half resolution, vertical rays, sharp lower edge, magenta top. A main arc sweeps from right behind the far peaks up and over the fjord. Driven by `uFlow`; base intensity never drops below 0.35.
- Spindrift ribbons on ridge crests and light snowfall near the camera.

### 4.5 Post chain
HDR half-float scene with 4× MSAA → GTAO (half-res, normals rebuilt from depth) → volumetrics → bloom (5 mips, threshold 1.1 soft-knee, intensity ≤ 0.35) → **AgX** tone map → grade (lift toward blue, slight S-curve, saturation 1.06) → vignette 0.12, grain 0.012 → SMAA.
Speed effects start above 28 m/s: radial blur ≤ 6 px at the edges, chromatic offset ≤ 1.5 px, frost streaks. The central 50% of the frame stays sharp. Snow midtones must not bloom.

### 4.6 Focal subject
Skier, about 18k triangles. Procedural articulated rig: hips, spine, head, two-bone arms and legs, poles, and skis with flex. Inverse kinematics keeps both skis on the snow. Inside leg flexes more than the outside; hip angulates into the turn; hands stay forward.
Secondary motion: jacket hem, pack straps, pole swing, buff tail. Poses: idle breathing, push, tuck, carve, brake, preload, pop, grab, spin, flip, absorb, wobble, tumble, finish slash.

### 4.7 Particles
Up to 6,000 GPU-driven instances: carve fan from the loaded edge (direction and volume from slip and load), powder plume, landing ring, bark or spark burst, tree-bough dump, breath. Lit by the moon with forward scatter, soft against depth.

### 4.8 Silhouettes
The far shore has 3 ranges of jagged Lyngen peaks 700–1,600 m tall, 4–9 km away, with couloirs and hanging glaciers. The fjord mouth opens right of centre to hold the twilight band. Every frame looking downhill must contain fjord, far peaks and sky until the trees close in.

### 4.9 Interface
≤ 5% of the viewport while playing. Our own Lyngen typeface (condensed, small caps, tabular numerals), white with an ink halo over an eased dusk gradient, no panels. Measured text contrast stays at or above 4.5:1.
- Bottom left: speed (large) and `km/h` (small). Above it, the multiplier and a five-cell Flow bar in aurora colours.
- Bottom right: time, altitude and the mountain's own profile with a moving dot.
- Trick and split callouts: one line, upper centre over the far peaks, 1.15 s, with the style points earned.
- Title: `LYNGEN` wordmark, one prompt line, one controls line. Pause and results use the same restraint. Pausing never hides the view.

---

## 5. Procedural Web Audio

The `AudioContext` is created on the first click or key. All sound is synthesised; no files. Bus: beds and hits → compressor (−14 dB, 3:1) → limiter → master, with a generated valley reverb on a send. Mute, pause, a lost window and a hidden tab all fade out in about 0.1 s, then suspend the context: true silence. Hits duck the beds for an instant.

| Layer | Synthesis | Driven by |
|---|---|---|
| Wind | Wide pink body, torn mid, a thin whistle and a tearing top past 90 km/h | speed², altitude; fuller in air |
| Edge | White noise with resonant bite, a singing edge note that climbs with the turn, ski chatter and a low rumble | edge × slip × surface; ice is brighter |
| Powder | Brown noise, low-pass 180–500 Hz, plus crumbling crust grains | load, depth |
| Forest | Muffled gusts; every trunk that crosses your shoulder whips past on its side | tree density |
| Fjord | Slow filtered noise laps, distant mooring bell, low hull knock | proximity below `y=120` |
| Aurora pad | Detuned pairs through an opening low-pass; one chord per zone, all in D's scale | Flow, zone |
| Pulse | A quiet half-beat pluck at 116 bpm from ×2, with a soft kick higher up | Multiplier |

| Transient | Recipe |
|---|---|
| Edge snap / Rebound | 25 ms noise click + 1.4→2.6 kHz sweep, panned to the outside edge |
| Preload / pop | Rising creak while held; release thwip + 90 Hz knock |
| Take-off | **Edge and powder cut within 30 ms.** Silence and wind sell the height. |
| Landing | Sine 110→45 Hz over 180 ms + powder whoomp, scaled by impact; Stomp adds a sub hit and a chime |
| Near miss | Doppler band-pass whoosh panned to the object's side; Thread doubles it |
| Surge | Two notes, a fourth apart, climbing the D pentatonic with the multiplier |
| Glance / crash | Woody or stony tick / thump, muffled 300 ms low-pass, breath |
| Finish | Long spray hiss, then lapping water and a resolved D chord |

Beds hold 25 fixed sources. One-shots are capped at 30 voices, and quiet ones give way at 16. Every one-shot disconnects its chain when it ends.

---

## 6. Showcase compositions

Each view is a pure function of `(seed, preset)`: simulation frozen, fixed shader time, authored pose, pre-stamped tracks and frozen particles, flagship quality always on, HUD hidden.

| Preset | Frame |
|---|---|
| `summit_establishing` | Skier small on the lower-left ridge third. Fjord, peaks, aurora arc, cabins as sparks of light. |
| `bowl_carve_hero` | Low front three-quarter. Deep right-hand carve, snow fan backlit by the moon, S-track behind. |
| `skier_closeup` | 2.4 m away, 50 mm feel. Fabric, goggles reflecting aurora, frost, skis pressing snow. |
| `birch_couloir_shafts` | From the birches into the couloir. Moon shafts, headlamp pool, frosted twigs. |
| `fjord_rorbuer_arrival` | At the pier. Red cabins, amber streaks on black water, full aurora, the mountain above. |
| `lip_launch_motion` | Beside the third Shelf lip. Skier in a grab, landing visible, motion blur at the edges. |
