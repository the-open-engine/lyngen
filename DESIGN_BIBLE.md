# LYNGEN: Design Bible

> One skier, one mountain, one breath held from summit to sea. You are a small warm ember falling through a vast blue world toward the lights of home, and the sky answers how you ski.

Numbers in **bold tables are canonical**. `core/config.ts` must hold them verbatim. The handling values were checked in a throwaway 120 Hz point-mass simulation, using this slope profile, before being written down. Tune only for feel, and keep every result inside the envelope in §2.

---

## 1. Emotional target

| Beat | Time | Player feeling | What makes it happen |
|---|---|---|---|
| Stillness | 0 s, untimed | "I am tiny, and this is mine." | Skier stands on the wind-scoured ridge. Slow aurora, low wind, warm pinpricks 800 m below. No menu panel, only the wordmark and one line of text. |
| Drop-in | 0–5 s | Stomach-lift, commitment | Any input tips the skis over a 26–31° roll. 55 km/h by about 4.5 s. No countdown, no cut. |
| Flow | 5–45 s | Rhythm, breath, power | Huge open bowl. Linked carves, a wind lip about every 100 m. |
| Tension | 45–75 s | "Faster than I should be." | Big bench lips, then the couloir: walls close in, sound tightens, sky narrows. |
| Release | 75–110 s | Threading, relief | Couloir spits you out over a lip into glowing birch and spruce glades. |
| Arrival | last 10 s | Warmth, quiet pride | Slope eases to the shore. Wind drops, water laps, windows glow. Auto hockey-stop by the red cabins. |
| Replay hook | 0.3 s after `R` | "One more. Cleaner." | Instant restart. Three things to beat: time, lanterns lit, longest air. |

**Signature idea: Flow lights the sky.** Skiing well (linked carves, clean landings, close passes, lanterns) raises `flow01`. Flow drives aurora brightness, curtain speed and the musical pad. It is the reward system *and* the lighting system, so the HUD needs no meter. Low flow is still beautiful, never dark or punishing.

---

## 2. Playability, Realism & Fun Contract (mandatory, enforceable)

### 2.1 Physical envelope

Gravity is 9.81 m/s² everywhere, on snow and in air. No hidden boosts and no low-gravity jumps.

| Quantity | Canonical | Reject if |
|---|---|---|
| Cruising speed, relaxed carving | **50–75 km/h** | median < 40 or > 90 |
| Straight run, no input | peaks **≈ 93 km/h** | > 105 |
| Full tuck | peaks **≈ 108 km/h** | > 118 anywhere |
| From drop-in to 50 km/h (tuck) | **≈ 4 s** | > 6 s |
| Friction | `μ = 0.06` | |
| Quadratic drag `k` (1/m) | upright **0.0079**, tuck **0.0047**, air **0.0045** | |
| High-speed soft cap | extra `0.10·(v−27)²` m/s² above 27 m/s | hard clamp visible to player |
| Lateral carve acceleration | **14 m/s²** (18 while braking) | |
| Yaw rate | `edge · min(1.65, aLat / v)` rad/s: about 80°/s at 36 km/h, 40°/s at 72, 29°/s at 100 | same turn rate at all speeds |
| Edge response time constant | **0.09 s** on, **0.12 s** off | visible lean later than 50 ms after keydown |
| Carve speed cost | `0.9·edge²·(v/20)` m/s² | a carve feels like a brake |
| Heading limit from fall line | turn authority fades over 50–72°, **max 72°** | skier turns uphill or stalls across the hill |
| Brake (`S`) | **8.5 m/s²** plus friction and drag | |
| Stop on 22° from 54 / 72 / 90 km/h | **2.5 s/18 m, 3.1 s/29 m, 3.7 s/41 m** (±20 %) | cannot stop, or stops dead |
| Pop | **3.4 m/s** along the snow normal, on *keydown* | charge-up delay |
| Clean pop at a lip | ×**1.35** | |
| Airtime | plain pop **≈ 0.8 s**, bowl lips **0.8–1.4 s**, bench lips **1.4–2.0 s**, hard max **2.6 s** | floaty, or lips produce no air |
| Full run | tuck **≈ 86 s**, relaxed carving **115–145 s** | |

**Weight and inertia.** Velocity and ski heading are separate. Velocity rotates toward the skis with grip rate 7/s on powder, 9/s on wind-pack and 3.5/s on scoured ice, so an edge visibly slips for an instant and then *bites*. Body inclination is `atan(v·yawRate / g) × 0.85`, computed from the physics and never from the key state.

**Never stuck.** Below 22 km/h with no brake held, the heading eases to the fall line (1.6/s). Below 16 km/h the skier adds a 2.5 m/s² pole push. Standing still is only possible while holding `S`. Releasing `S` always leaves immediately.

**Clean contact.** Two known traps, both seen in simulation:
- *Lip flicker.* Take-off direction is the steepest up-pitch of the last 0.10 s. A take-off needs separation speed > 0.9 m/s and v > 6 m/s, and landing is ignored for the first 0.08 s. Below that threshold the legs absorb the terrain and the skis stay down. No 1-frame airborne states.
- *Frame-rate dependence.* Fixed 120 Hz step, up to 250 ms of catch-up per frame. A slow machine must see fewer frames, never slow motion.

### 2.2 Verbs, controls and forgiveness

| Verb | Keys | Forgiveness |
|---|---|---|
| **Carve** | `A`/`←`, `D`/`→` | Reversal crosses neutral with no dead zone. Releasing both keys holds the line, with gentle self-centring (0.35/s). |
| **Tuck** | `W`/`↑` | Steering stays at 85 % authority. Letting go is instant. |
| **Brake / hockey stop** | `S`/`↓` | Add a direction for a brake-carve, which tightens the turn. Works at any speed and never spins out. |
| **Pop** | `Space` keydown | Buffered 150 ms before landing. *Clean pop* window is 180 ms before to 120 ms after a lip edge, and popping late still jumps. |
| **Grab** | hold `Space` in air ≥ 0.2 s | Auto-releases 0.25 s before touchdown. Holding too long is never a crash. |
| **Spin** | hold `Space` + direction in air | Offered only if predicted airtime ≥ 1.0 s. Rate is solved so the 360 **always finishes** 0.15 s before landing. On shorter air it becomes a stylish shifty (≤ 40°). |
| **Air drift** | direction in air | 2.5 m/s² sideways. Skis auto-align to the velocity and slope from 0.3 s before landing. |

Jumping is optional: riding over a lip gives air without pressing anything. Pressing adds height.

Landing by speed into the snow, measured along the normal:

| Impact | Result |
|---|---|
| ≤ 9 m/s | Clean: keep 96.5 % speed, +flow, soft *whumpf* |
| 9–13 m/s | Heavy: deep crouch, lose 8–18 %, full control throughout |
| 13–16 m/s | Very heavy: lose 18 %, 0.4 s of 60 % steering |
| > 16 m/s | Tumble (`landing_overload`). **No generated lip may reach this.** Simulated worst case is 9.5 m/s without a pop. |

Impact is measured into the snow. When a skier drifts sideways into a rising bank, the sideways part is carried round by the bank (a scrape) and only the fall counts as impact.

### 2.3 Fair vs. unfair failure

A failure exists only when the player skied straight into something they could see.

| Contact | Test | Consequence | Counts as failure |
|---|---|---|---|
| Brush | trunk missed, body within 0.9 m | Snow puff, branch swish, −4 % speed, *near-miss* flow bonus | No |
| Glance | normal closing speed < 9 m/s **or** angle < 40° | Deflect along the tangent, lose 25–35 %, 0.4 s wobble, steering stays live | No |
| Direct hit | normal closing speed ≥ 9 m/s **and** angle ≥ 40° | Tumble | **Yes** (`tree_direct`, `rock_direct`) |

Tumble timeline, **1.0 s maximum lock**: 0–0.6 s roll in a snow burst, 0.6–0.9 s pop up on skis, control back at 0.9 s, already moving at 22 km/h on the nearest clear line, with 1.5 s of collision immunity (skier rim-light pulses softly). The clock keeps running. No fade, no menu, no teleport to a checkpoint.

**Explicitly banned**
- Invisible walls, kill planes, death at the course boundary, and death by water.
- Full crashes from a graze. The collider is trunk radius × 0.8 plus 0.25 m of skier. Branches never collide.
- Obstacles in a landing zone, within 25 m beyond any lip, or hidden behind a roll.
- A hazard visible for less than **2.0 s** at 72 km/h (40 m of clear sight).
- Two counted failures within 2.4 s.
- Input lockouts other than the tumble, and any lock over 1.0 s.
- Crashing because a key was held too long.

**Boundaries are terrain.** The bowl floor curls into banks from 65 m off the spine. Banks steer the heading back at up to 0.8 rad/s and feel like a natural quarter-pipe. From s 720 the banks close in steadily and become the walls of Renna, so a wide line rides down into the couloir. The walls are banked snow under rock: they turn the skier along the face and at worst scrape off some speed. They never stop the skier and never move them. The shoreline is the finish.

### 2.4 Clear line guarantee

The generator lays an invisible **spine** down the mountain and keeps it clear:

| Section | s (m) | Slope | Clear half-width | Character |
|---|---|---|---|---|
| **Toppen**, ridge and roll-in | 0–60 | 16 → 31° | 40 | Rock teeth behind, nothing ahead |
| **Storskåla**, great bowl | 60–560 | 26–29° | 36 (s < 350), then 22 | Open powder, 5 wind lips |
| **Leppene**, the lips | 560–900 | 20–22° | 16 | 3 large rollers, big sky |
| **Renna**, couloir | 900–1240 | 30° | 9 | Rock walls, wind-bent birch, exit lip |
| **Skogen**, glades | 1240–1640 | 22 → 19° | 8 | Birch thinning into spruce, 2 small lips |
| **Fjæra**, shore apron | 1640–1880 | 19 → 3° | 12 | Lanterns, boathouses, rorbuer |

- Spine wanders ≤ 10 m for s < 350 and ≤ 45 m after. Bend radius ≥ 90 m.
- No obstacle for s < 75. The first boulders are on the skier's **left** flank only (s 80–240, > 42 m from the spine). Right-flank boulders start at s 300. Boulder spacing ≥ 16 m.
- Trees are at least 7.5 m apart. At 72 km/h a 1.0 s reaction moves the skier about 7 m sideways, so every tree is dodgeable by an ordinary player.
- Lip shape over run-in `L`: `h·u²`, falling back to grade in 5 m. Heights: bowl 0.8–1.3 m (`L` 9–10), Leppene 2.0–2.5 m (`L` 12–13), couloir exit 1.8 m, forest 1.2 m. Lips span the full clear width.

### 2.5 Anti-boredom pacing

- Something to *do* every **4–6 s**: a lip, a lantern, a pinch, a roll-over or a bank.
- **14 storm lanterns** on stone cairns (*varder*) sit 4–14 m either side of the spine, suggesting an elegant S-line. Passing within 6 m lights one, with a warm bloom and one note of a rising pentatonic phrase. Missing one costs nothing.
- No two adjacent sections share the same width, sound and light.
- Flow gains: linked carve +0.10/s (edge > 0.45, v > 30 km/h, direction changed in the last 3.5 s), clean landing +0.12, near-miss +0.10, lantern +0.10, spin +0.15. Losses: −0.03/s decay, glance −0.15, tumble −0.50. Range 0–1, starts at 0.35.
- `R` to moving again: **< 0.4 s**.

### 2.6 Acceptance gates (read from `evidence/*/playtest.json`)

| Scenario | Failures | lockedRatio | Median km/h | Max km/h | progressDelta | Other |
|---|---|---|---|---|---|---|
| `sustained_flow` | 0 | 0 | 45–90 | ≤ 110 | ≥ 0.09 | airborne at least once without `Space` |
| `core_verb_mastery` | 0 | 0 | 50–95 | ≤ 118 | ≥ 0.12 | ≥ 4 airborne spans, median speed after landing ≥ 90 % of before |
| `edge_and_forgiveness` | ≤ 1, readable | ≤ 0.06 | 15–55 | ≤ 90 | ≥ 0.05 | brake reaches < 25 km/h, then recovers above 30 |
| `wide_line_into_renna` | ≤ 1, readable | ≤ 0.04 | 50–95 | ≤ 112 | ≥ 0.50 | 25 m or more off the line in Leppene, air ≤ 2.6 s, no `landing_overload` |

Reference from the handling model (no obstacles): `sustained_flow` covers 240 m and peaks at 84 km/h, `core_verb_mastery` covers 299 m, peaks at 95 km/h and has 6 airs, and `edge_and_forgiveness` covers 150 m and peaks at 57 km/h.

The first three scenarios stay in the upper bowl and the fourth ends inside Renna. `node tools/dev/funnel-check.mjs` drives the real simulation headless over 12 seeds and fails if any step moves the skier more than `speed·dt + 0.35 m`, if any air passes 2.6 s, or if a landing overloads. The reviewer must **also** play or drive `startRun('renna')`, `startRun('skogen')` and one full top-to-fjord run per seed. The forest and shore cannot be signed off from the captures alone.

---

## 3. Visual identity

**Pillars.** (1) Blue is the world, warm is life. (2) Big quiet shapes with detail only near the skier. (3) Snow is a *lit* material: it carries the moon, the aurora and the lantern glow. (4) Everything recedes into haze, because scale comes from air.

What to take from `art-references/`: **01** gives dark fjord with vertical amber light streaks and moonlit peaks. **02** gives aurora layered in long horizontal bands, with conifers as crisp silhouettes. **03** gives the framing: skier high on a tilted slope, fjord filling the middle distance, bright outerwear against snow. **04** gives aurora as one bold sweeping gesture above a tiny amber village. Do not copy their noise, grain or black crush.

### 3.1 Palette (sRGB hex, convert to linear in code)

| Role | Colours |
|---|---|
| Sky zenith → mid → horizon | `#0A1533` → `#1C3A6B` → `#5E86B8` |
| Afterglow band (one side, 6° tall) | `#D9A08C` at 35 % |
| Moon key light | `#BFD4FF`, intensity 1.6, elevation 32°, from behind-left |
| Snow lit / half / shadow | `#DCE9FA` / `#8FB0DC` / `#2F4F86` |
| Deep groove, track core | `#23406F` |
| Rock | `#28303F`, lit edge `#5A6880` |
| Fjord | `#0B1B30`, grazing sheen `#33557F` |
| Spruce | `#14282B`, snow load `#A9C3E4` |
| Birch bark | `#B9BCC6`, twigs `#3A3440` |
| Aurora low → core → crown | `#1FBF86` → `#7CF5B0` → `#8C6BE8` |
| Rorbu red / trim | `#9E2B25` / `#E9E4DA` |
| Window, lantern emissive | `#FFB45E`, HDR ×4–6 |
| Fog near → far | `#6F93C4` → `#34588F` |

**Value rules.** Snow shadows never fall below about 18 % luminance, so the run stays readable in the dark. Obstacles are always *darker* than the snow behind them. Red and amber are reserved for the skier, lanterns and cabins. Aurora green must not tint more than about 25 % of snow colour, and skin and jacket stay warm.

**Fog.** Exponential height fog: density 0.00042/m at sea level, falling with a 420 m scale height. Fog colour samples the sky in the view direction. A thin mist sheet sits at 40–90 m altitude over the fjord. From the summit the cabins must still read as warm dots.

**Grade.** HDR half-float, filmic curve with lifted blue toe, bloom threshold 1.1 at strength 0.35, vignette 0.18, ±0.5 LSB dither against banding. No film grain, chromatic aberration or lens dirt.

---

## 4. Procedural materials (zero external assets)

| Surface | Plan |
|---|---|
| **Snow** | Wrapped diffuse plus blue subsurface term `pow(1−N·L,2)·#3E6BB5·0.35`. Wind-ripple (sastrugi) normals stretched across the wind, fading by 60 m. Sparkle: hashed 3 cm cells, view-dependent, within 25 m only. Ambient reads the aurora texture. Lantern light added analytically from the 4 nearest. |
| **Snow types** | Mask from slope, altitude and noise: powder (soft, bright), wind-pack (rippled, tighter highlight), scoured ice (blue-grey, glossy, only near ridges and off the spine). Audio and grip read the same mask. |
| **Rock** | Appears where slope > 44° or the outcrop mask is set. Strata bands, snow caught on up-facing facets. |
| **Aurora** | 3 folded curtains from domain-warped noise with vertical ray streaks, rendered to one **512×256 half-float texture**. Sky, water and snow all sample it, so the world is always in agreement. Drift 0.02–0.05 with `flow01`. |
| **Sky** | Gradient, about 1,400 hashed stars (dimmed under aurora), moon disc with halo, afterglow. |
| **Fjord** | One plane, two scrolling normal octaves, Fresnel, aurora texture lookup, and analytic vertical amber streaks below each cabin window. No planar reflection pass. |
| **Spruce / birch** | Built from code: tiered drooping cones with notched skirts and snow caps, and forked white trunks with fine twig cards from a canvas-drawn alpha texture. Sway in the vertex shader, driven by the same wind value as the audio. |
| **Rorbuer** | 9–12 red board-and-batten cabins on stilts at the water, snow roofs, lit windows, a pier, one moored *sjark* boat, chimney smoke cards. |
| **Ski tracks** | Two ribbons (Stage 2), upgraded to a scrolling 64 m carve texture that bends snow normals (Stage 3). Width and depth follow edge angle: thin crisp arcs carving, broad smears braking. Gaps while airborne, crater on landing. |
| **Particles** | One stateless GPU ring buffer, 1,800 points. Rooster tail from the *outside* ski scaled by `edge·v²`, brake fan, landing burst, branch dump. Plus drifting snowfall (900) and low ground spindrift streaming downslope. Back-lit by the moon so plumes glow. |

---

## 5. The skier

**Silhouette first.** 1.8 m figure with slightly long legs and wide 1.85 m freeride skis, readable at 40 px tall. Rounded low-poly forms, smooth normals, about 4,500 triangles.

- Jacket ember `#E2542B` with cream yoke `#F1E3CC`. Trousers deep petrol `#16344A`. Helmet mustard `#E8B53A` (a nod to reference 03), dark goggles reflecting aurora green. Small cream backpack. Skis `#1E8C93` with ember tips. Thin poles.
- **Headlamp** `#FFD9A0`: a soft pool on the snow 6–14 m ahead, plus a faint cone. It is the player's emotional anchor and helps depth-reading.
- Short scarf, 5-segment verlet, shows speed and turn direction.

**Articulation** (16 rigid parts, two-bone IK legs from hips to bindings):

| State | Pose |
|---|---|
| Glide | Soft knees, hands forward, slow weight shift |
| Carve | Hips drop inside, torso counter-rotates to the fall line, outside leg long, inside knee tucked, inside hand near snow above 0.8 edge |
| Tuck | Back flat, hands under chin, poles back |
| Brake | Skis up to 80° across, hips back, upper body facing downhill |
| Air | Knees tuck, ski tips level, then legs reach for the snow 0.25 s before landing |
| Land | Suspension spring 6 Hz, damping 0.7, up to 0.35 m of compression |
| Tumble | Ball-and-roll with skis attached; no ragdoll horror |
| Finish | Hockey stop, plant poles, look up at the sky |

Each leg follows its own terrain height. Skis never sink more than 8 cm or float more than 2 cm while grounded.

**Camera**

| | Slow | Fast (100 km/h) |
|---|---|---|
| Distance / height | 6.0 m / 2.3 m | 8.2 m / 2.9 m |
| FOV | 60° | 73° |

- Pitch is about 0.62 × slope angle, so the horizon sits in the top quarter and the fjord stays in view.
- Looks 9–16 m ahead along *velocity* and leads into turns by up to 1.6 m. Position spring 5/s, yaw 4/s, critically damped.
- Rolls ≤ 5° with the turn. In the air it drops 0.5 m and eases back, so the gap under the skis is visible. Landing dip ≤ 0.12 m. No random shake.
- Stays ≥ 1.2 m above snow, and fades trees within 2.5 m of the lens.
- `prefers-reduced-motion`: roll 0, FOV fixed at 64°, no landing dip.
- **Opening → play:** the ridge camera (low, behind the skier, full vista) glides into chase over 1.4 s *while the player already has control*.

---

## 6. Sound (all Web Audio synthesis)

`AudioContext` is created on the first click or key. Master → soft limiter → destination. Parameters use `setTargetAtTime` (30–80 ms) and never step. `M` ramps the master in 60 ms.

| Layer | Synthesis | Driven by |
|---|---|---|
| Wind | Pink noise → bandpass 250–1,900 Hz, plus slow gusts and a narrow whistle on the ridge | v², altitude, airborne +4 dB |
| Snow glide | Brown noise → lowpass 500–2,400 Hz | speed, snow type |
| **Carve bite** | White noise → resonant bandpass 900–3,800 Hz, Q 1.5–5, 28 Hz grain flutter; panned to the loaded ski | edge × speed. The main feedback for good technique. |
| Brake | Wide noise at 600 Hz plus low rumble | brake force |
| Trees | Highpassed whoosh, panned | passing distance |
| Fjord | Slow double-LFO filtered noise laps, distant halyard *tink* | s > 1,400 m |
| Aurora pad | 4 detuned sines and triangles, open fifths on D, slow filter | `flow01`, barely audible below 0.3 |

Transients: **pop** (80 → 160 Hz sine chirp and snow tick), **landing** (55–90 Hz thump and powder burst, scaled by impact), **brush** (short bandpassed swish), **glance** (woody knock 180 Hz), **tumble** (three muffled thuds, master lowpass to 700 Hz for 0.5 s), **lantern** (FM bell, next note of D–E–F♯–A–B), **finish** (pad resolves to D major, wind falls to a hush). Going airborne cuts glide and carve within 40 ms. *That silence is the jump.*

---

## 7. Interface and type

The world owns ≥ 95 % of the viewport. No panels, boxes, gradients or icons in play.

- **Opening:** wordmark `LYNGEN` as inline SVG strokes, letter-spaced, upper-left third, with the Y drawn as an inverted peak. Below it: `Summit to fjord`. Bottom centre: `Press Enter or click to drop in`. Bottom left, small: `A D carve   W tuck   S brake   Space jump`. Fades out within 0.6 s of dropping in.
- **Riding:** bottom-left speed, tabular numerals 34 px, `km/h` 12 px. Right edge: a 1 px altitude line, 38 vh tall, with a moving dot, lantern ticks that turn amber, and an altitude label. Nothing else.
- **Moments:** one short line, lower centre, 1.2 s: `1.6 s air`, `Clean 360`, `Lantern 5 of 14`. Never stacked. Never negative after a crash.
- **Pause (`P` or `Esc`):** world dims 35 % and desaturates slightly. `Paused`, the key list, seed name, `Resume`, `Restart`, `New mountain`.
- **Finish:** over the living shore scene: time, lanterns, longest air, top speed, best marked in amber. `R` *Again*, `N` *New mountain*.
- Type: `"Avenir Next", "Segoe UI", "Helvetica Neue", system-ui, sans-serif`, weights 400 and 500, colour `#EAF2FF`, soft shadow for contrast ≥ 4.5:1. Minimum 12 px. Buttons are real `<button>`s with visible focus.

---

## 8. Six showcase frames

| Preset | Must show |
|---|---|
| `summit_establishing` | Skier small on the ridge, a third from the left. The whole run falling away, fjord, warm village dots, sweeping aurora. |
| `powder_carve_hero` | Low three-quarter front. Deep left carve, back-lit plume, crisp track arcs, peaks behind. |
| `skier_closeup` | 3 m away, 40° FOV. Goggles, jacket, bindings and snow contact hold up. |
| `birch_spruce_couloir` | Inside Renna near s 1,180: rock walls and birch framing the fjord below, a lantern glowing. |
| `fjord_rorbuer_finale` | Skier stopped at the shore, red cabins, amber streaks on water, aurora reflected. |
| `lip_airtime_motion` | Side-on from below a Leppene lip. Skier grabbed at apex, shadow well below, snow trailing off the lip. |

**Build priority if time is short:** handling and contact → terrain and lips → snow, sky and aurora → skier pose → carve audio → forest and shore → everything else.
