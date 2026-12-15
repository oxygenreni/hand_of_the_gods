# Hand of the Gods (formerly Hand of the Titan): notes for Claude (hand-off from the first build session)

**Read `HAND_OF_THE_TITAN_SPEC.md` first. It is the single source of truth.** This file records
what has already been built, the decisions made along the way, and what comes next.

## Status
| Stage | What | Status |
|---|---|---|
| 1 | World + two cities + mouse-mode hand (poses, shadow) | ✅ done |
| 2 | Belief + nurture + shield + strike (mouse mode) | ✅ done |
| 3 | AI god + rounds | ✅ done |
| 4 | Webcam mode + M key switch | ✅ works on a real camera; controls feel "a bit jank" → tuning pass later |
| 5 | Effects and audio polish | ✅ built (awaiting user's in-browser check) |
| 6 | README | ✅ written (`README.md`; rule numbers copied from `config.js`, so update both if tuning changes) |

**Phase 1 is complete. Phase 1.5 (spec §13b) is fully built** (latest batch awaiting the user's in-browser
check): visible ground, sculpted hand, gameplay fixes, rocks + aim assist, point-to-strike, fireball + fire,
Comet Storm, city growth, the last rites, gesture recorder, performance pass. Open: tune webcam thresholds
from the user's recorded samples in `gesture_samples/` (when they record some).

- **Gameplay fix stage** (after playtest said "unintuitive and clunky"; built, awaiting test):
  score = **worshippers** (`city.population`) not belief (`scoreRound`); strike cost checked at
  chargeStart but **paid at release**, fizzle loses `fizzleCost` (25%); shield = **timed burst**
  (`shieldCost`, `shieldSeconds`, `shieldCooldown`; powers fields `shieldRaisedAt/Until/ReadyAt`;
  `active:false` ignored); hit within `perfectBlockWindow` of raising = **perfect block**: free +
  `reflectStrike` returns a 2nd `strike` result `{reflected:true}` on the attacker's city (effects delay
  it by `effects.reflectDelay`). Nurture is automatic: intent `rest` (mouse: no button; webcam: not a fist)
  over damage in own city; costs only while something rebuilds. Intent = `{charge, shield, palm, rest}`
  (Q removed). Mouse right click / SPACE = shield anywhere; webcam shield = open still palm over shrine.
  AI times its shield via `ai.shieldTiming` (offset from the attacker's full-charge moment), retries after
  cooldown. UI: worshipper count on bars, `#miracles` chips (cost / cooldown), perfect-block messages, aim
  ring (`aimRing/aimFill`) under charging hands. Node sim: 42 checks passed; 12 rounds AI vs scripted bot.
- **Rest of the plan** (built in one batch; Node: 52 plan checks incl. effects running with real three.js):
  * **Growth:** `generateCityBuildings` also plans `city.growthLots` lots (state **"unbuilt"**: invisible, ignored
    by every rule: `isBuilt`/`isBroken` helpers in rules.js, belief.countBuildings, round crumble/regrow,
    powers.damageNear, AI). `cityGrowth()` turns one lot into a growing building every `growthInterval` if
    intact/built ≥ `growthHealth` and `time - city.lastHitAt ≥ growthCalm` (ruinArea sets lastHitAt).
    Result 'cityGrows' then 'grown'. `cityOuterRadius()` (config.js) = cityRadius + growthRing is used for
    aiming (cityAt), plaza (now 5 deep), dome, terrain flattening, roads, rock spawns, reach.
  * **Fire:** held rock ignites after `fire.igniteSeconds` if affordable ('rockIgnited'); thrown → pays
    `fireballCost`; impact ignites within radius × `igniteRadius`; `updateFires()` spreads (gen ≤
    `maxGenerations`), burns down after `burnSeconds` ('burntDown'), nurture puts it out ('fireOut').
  * **Comet Storm:** events stormStart/stormCancel/storm; `powers.storm`, `stormReadyAt` (`firstReadyAt`),
    `state.storms`/`state.comets`; comets resolve at `impactAt` ('cometFalling' → 'cometImpact'); shields pay
    `hitCost` per comet or shatter. Webcam: TWO FINGERS ('two' gesture/pose) → action 'storm'; mouse T /
    middle button. Balance: ~17–20 buildings per storm, fireball ~4–5 burnt.
  * **Last rites:** `round.finalSeconds` → 'finalPhase' result; `costFactor(state)` halves strike, shield,
    fireball, storm prices; scene.setBurning() drives sky `uBurn` + fog color.
  * **Gesture recorder:** G = live numbers on the preview; 1–6 = record `recordSeconds` of raw landmarks +
    features, downloaded as JSON (labels in `CONFIG.webcam.recordLabels`); folder `gesture_samples/`.
- **Performance pass:** (1) automatic resolution in scene.js `_adaptResolution()` (1 s fps windows; 2 slow
  windows below `atmosphere.targetFps` → pixelRatio −0.25 down to `minPixelRatio`; a `ceiling` stops it
  climbing back to a level that was slow; gaps > 250 ms (hidden tab) reset the window);
  `setPixelRatio()` updates renderer + composer. (2) effects.js: ONE `handLight` per god (orb red OR
  nurture gold) instead of orbLight + nurtureLight → 8 → 6 point lights (keep the light COUNT constant:
  changing it recompiles shaders). (3) hand shader: crack warp + crack regions use `fbm2` (2 octaves).
  (4) ParticlePool skips update/upload/draw when nothing is alive; colors uploaded only on spawn.
  (5) inhabitants.js: no per-person object spread each frame. (6) **P** toggles `#perf` (fps + resolution).
  Simulated: fast PC stays 1.75×, medium settles 1.25× at 60 fps, slow → 0.75×. Not measured on a GPU.
- **Rock pickup animation** (user: jerky): rocks.js no longer lerp-chases the hand. On grab it eases
  (smoothstep) from the ground to the palm anchor in `rocks.pickupSeconds`, tracking the moving hand,
  then is LOCKED to the anchor (no trailing). Arrival: scale pop (`pickupPop`) + emissive flash in the
  holder's color (`pickupFlash`); effects.js adds a colored ring + more dust at the grab spot.
- **Point to strike** (user's idea): webcam strike = POINT (index straight, others curled; per-finger
  straightness `fingers[]`, thresholds `pointIndexEnter/Exit`, `pointOthersEnter/Exit`), release = open
  hand; FIST only grabs rocks. Webcam `action` latch: point → 'strike', fist → 'grab', lasts until the
  gesture is 'open'. Intent is now `{strike, grab, shield, palm, rest}` (mouse sends strike+grab on the
  same press; powers.js grabs if a rock is under the hand, else charges; a webcam fist over empty land
  waits and grabs a rock it moves onto). New `point` preset pose (`fingerCurls`); mouse + AI show 'point'
  while charging and 'fist' while holding (`input.setHoldingRock`). Note: preset `cupped` reads as open.
- **Rocks** (built, awaiting test): `state.rocks` [{id, homeId, state ground|held|flying|gone, x,y,z, v*,
  heldBy, thrownBy, respawnAt}], `CONFIG.rocks.perCity` spawned by `rockSpot()` (gameState.js) outside
  each city. Events `grab {x,z}` / `throw {x,z,vx,vz}`; press over a rock (`rockUnder`) grabs instead of
  charging (powers.js `grabbing`), release throws with `handVelocity()` = fastest `velocitySpan` stretch
  in the last `velocityWindow`. `launchVelocity()` scales/caps (never trusts event); flight in
  `updateRocks` (tick): rival shield dome blocks, rival city → `ruinArea` scaled by speed, own city
  harmless, abyss / beyond reach → lost, else lands (re-grabbable). Gone rocks respawn after
  `respawnSeconds`. Results: rockGrabbed/Thrown/Dropped/Impact/Landed/Lost/Spawned. `rocks.js` renders +
  grab glow + landing marker (`predictRockLanding`). AI: task kind 'rock' (fetch→grabbed→windup→swing,
  solves hand speed with `launchVelocity`). Tuned: hand speed 50–75 hits from the nearest rock (~80 units);
  weaker falls in the abyss. Node tests: 57 rock checks passed.
  **Aim assist** (user: webcam throwing felt rough): `aimedLaunch()` in rules.js, per `player.inputMode`
  (`CONFIG.rocks.aimAssist.webcam` strength 0.7 / 40° / power 0.4–2.2×; mouse strength 0). Finds the rival
  city within the angle cone, takes where the throw was heading (clamped into 75% of the city radius),
  solves the ideal speed (`rockSpeedFor`) and lerps velocity toward it. Preview uses the same function.
  Sloppy-throw sim: webcam 62% hits vs 20% without; preview matched 100%. AI has no inputMode → no assist.
- **handModel.js** (sculpted hand: `assets/Hand.glb` (52 KB, only mesh `Cube_Retopo`), ~2.9k tris, smooth, no UVs; final model, older test files deleted): auto-rigged in
  code. `REST_POINTS` = 21 joint positions measured inside the mesh (model axes: fingers −x, thumb +z,
  back +y; mapped to hand space by hand=(−z,y,x)). 16 bones (rigid palm + 3 per finger), weights =
  1/d^`weightSharpness`, restricted to own finger + palm. `pose(points)` keeps the MODEL's segment lengths,
  takes directions from landmarks; frames use palm-across axis as twist ref (thumb: palm-up). Material =
  MeshStandardMaterial + onBeforeCompile (3D noise stone, Voronoi-edge cracks → emissive only in cracks).
  Falls back to the sphere hand if loading fails. Node test (real three + GLTFLoader) passed; the shader
  had NOT been compiled on a GPU yet (GLSL parser check was blocked by permissions).
- **Left hands (webcam):** MediaPipe's handedness label did NOT work (hand still upside down), so
  `_readHandedness(pts)` uses the hand's own chirality instead: sign of cross(index→pinky knuckle,
  wrist→middle knuckle) in the mirrored image, normalized, with `handednessThreshold` dead zone and
  `handednessFrames` hysteresis. "left" order → landmarks mirrored into a right-hand shape; hand data gets
  `handedness`; titanHand sets `group.scale.x = -1`. So the hand is never upside down. Mouse/AI = right.
  (Phase 2: sync `handedness` with the hand data.)
- **landscape.js** (Stage A): ground mesh + canvas-painted road map (multiplied) and fissure emissive map,
  instanced obelisks/ruins, seeded by `CONFIG.landscape.seed`. Kept across rounds; rebuilt only when the
  city layout changes (`World._buildLand`). Low warm `riftLight` in scene.js moves with the camera facing.

- **Optimization + multiplayer prep batch** (user asked: cheaper webcam, low-quality option,
  split big files, prepare multiplayer on **Render** free tier). Awaiting in-browser check.
  * **Moved** pure logic to `/shared` (early, as spec §3 planned): `config, gameState, belief, rules,
    round, aiGod, handPoses` (+ `shared/package.json` `{"type":"module"}` for Node). `powers.js` stays in
    `js/` (client-only). Client imports use `../shared/…` (`../../shared/…` from `js/input/`).
  * `shared/rules.js` is now an entry that re-exports; topics in `shared/rules/` (common, strike [+shield],
    cityCare [nurture, shrine regrowth, growth], rocks, fire, storm). Verified IDENTICAL to the old rules
    (same seeded 200 s match → same state hash).
  * `shared/simulation.js` `Simulation{submit(event), step(dt,time)→{results,hands}}` = rules + AI + rounds;
    main.js uses it (AI reset on 'newRound' happens inside step). The server will run this class.
  * `js/effects.js` = manager (public `addTransient/later/place/burst/prewarm/setQuality`); topics in
    `js/effects/` (particles, look [colors/shaders/textures/makeColumn/Ring/Scorch/ageScorch], godVisuals,
    strikeEffects, stormEffects, rockFireEffects), functions take `fx` (the manager). Tested with real
    three.js in Node through a full match.
  * **Webcam:** 480×360 @ `cameraFps` 30, tracker throttled to `detectFps` (30; `detectFpsLow` 20 on low),
    preview redrawn only after a new detection.
  * **Quality (L):** `CONFIG.quality` — low = bloom off, `sun.castShadow` off, particle `density`,
    ash drawRange, `maxPixelRatio` 1. Saved in localStorage `handOfTheTitan.quality`. `autoLow`: after
    `autoLowSlowSeconds` slow seconds at minPixelRatio it switches once (scene.onAutoLow → message);
    a manual choice disables auto. `#perf` shows the quality.
  * **Server prep (NOT Phase 2 yet):** `server/` (package.json with `ws`, `server.js` = /health + WebSocket
    welcome/presence/ping only, `selfTest.js` = headless match via Simulation, `npm test`). `render.yaml`
    blueprint: static site (publish `.`) + free Node web service (build runs the self-test). 
    `CONFIG.network {enabled:false, serverUrl placeholder, handSendRate}`. No `network.js` / matchmaking yet.


## Asset detail pass (2026-12-10, after the user confirmed multiplayer + low quality work; awaiting test)
User asked for more model detail everywhere except the hand, with good optimization.
- **`js/models.js`** (new): all procedural shapes, made once, glued with `merge()` (position, normal,
  `aWin` = may show windows). Unit-sized buildings: 3 block kinds (stepped / buttressed / brutalist,
  chosen by `blockKind(b)` from `variant`), tower body + cap, spire with pinnacles, rubble heap; plus
  obelisk, broken wall, fallen block, boulder, robed person, and `groundGrid()` (ring grid, finer near cities).
- **city.js:** one shared `buildingMaterial` (stone courses + fwidth-faded joints, grime near
  `uGround`, dark window recesses, lit windows only where `aWin`). 7 instanced meshes per city; meshes
  share the shape's buffers (light geometry copy + own `aLit`). Shrine = 1 merged stone mesh (steps with
  lips, 8 pillars + lintels, obelisk, fire bowls) + 1 merged glow mesh (pyramidion, flames) + crystal
  group = floating glowing RUNE per seat (`SHRINE_RUNES`: ᛉ ᛏ ᛟ ᚦ by `player.slot`, bars merged by
  `runeGeometry()`, white-hot core inside; replaced the old crystal + shards on user request) + 2 halos.
- **world.js:** `makePlaza()`: open cylinder side, paved top disc with a canvas painted ONCE
  (`plazaTexture`, flagstone rings, streets, ring road; `landscape.plazaTextureSize`), kerb stones.
- **landscape.js:** custom ground grid (`groundSegments/FineStep/FineUntil/CoarseGrowth`), tiled detail
  normal map (`detailRepeat/Strength`), ruins split into 3 instanced shapes with color variation,
  `boulderCount` boulders (no shadow casting).
- rocks.js: icosahedron detail 3 + smooth noise + 2 cleavage planes. inhabitants.js: robed figure, robe colors.
- Node test (real three 0.160 in scratchpad): ~250k triangles total (~80k shadow-casting), 45 meshes,
  world build ~170 ms, shader chunk replacements verified. NOT compiled on a GPU yet.

## Environment: grassy plains (2026-12-10; user disliked the "harsh and hellish" look, liked the cities)
- landscape.js: no fissures (config keys removed). `_groundLook(x,z,h,up)` → {color, rock} (grass
  dark/light/dry, rock on slopes / chasm lip / fbm patches by `rockiness`, snow above `snowHeight`).
  Ground `map` is now a MASK (red = path, green = grit) blended to `roadColor` in color_fragment
  (map_fragment removed). `_buildGrass()`: `grassTuftShape()` (models.js, normals up, `aTip`) instanced,
  wind in the vertex shader, avoids rock/paths/cities; `setQuality` → `grassCountLow` (World.setQuality,
  called from main.js applyQuality + onAutoLow). Boulders come in outcrop clusters.
- scene.js: daylight sky (blue, soft clouds, warm sun haze at uGlowDir), pale-blue fog, hemi blue/green,
  rocky misty chasm. Last rites (`uBurn`) still turn sky + chasm to fire; abyssLight is 0 except then.
  "ash" particles are now pollen (names kept in code/CONFIG).
- Node: ~410k tris total on high (grass 135k, no shadows), all checks passed. Not GPU-tested.
- **Rock + shadow pass** (user screenshot: shadows looked off, rock patches flat grey):
  `js/rockSurface.js` = one seamless 512² canvas (R grain, G lichen, B cracks; ~0.33 s once) +
  `addRockSurface(material, {mode 'ground'|'triplanar', local, scale, bump, rockColor})` (chains any
  earlier onBeforeCompile; color in color_fragment, derivative bump after normal_fragment_maps, fades
  by `rockSurface.bumpFadeNear/Far`). Ground: rock no longer in vertex colors; per-corner `aRock`
  attribute → ragged mask in shader. Used on ground, ruins, boulders, pit walls. NOT on the grabbable rocks (user: keep them distinct).
  Field rock: slate was tried twice (2026-12-15) and REJECTED by the user ("ugly, doesn't match").
  Back to the ORIGINAL rock picture on the ground; only kept anti-tiling: shader ground mode lays
  it in wavy cells of `groundCellSize`, each with a random turn + shift (4 samples, soft blend).
  Boulders now cast shadows; shadow extent 80 → 100. `_bakeContactShadows()` darkens ground colors
  around `this.occluders` (+ dark band at plaza edges). riftLight 0.45.
- **Pit** (user: improve pit textures; the mist discs looked like a flat white lid from above → removed):
  wall = displaced CylinderGeometry (`CONFIG.abyss`: bulges, chips, sawtooth ledges every
  `ledgeSpacing`, top ring fixed, seam normals averaged), MeshStandardMaterial BackSide + rock surface,
  casts/receives shadows; per-corner `aDepth` → in opaque_fragment fades to `hazeColor` then
  `deepColor`, + fire with uBurn. No mist meshes. Node: no NaN, rim exact, 8.4k tris.

## Phase 2: online ROOMS (started 2026-12-01 at the user's request; built, awaiting the user's test)
The user asked for a **lobby with rooms** instead of the spec's single shared world (spec §14):
rooms of up to 4 (`CONFIG.network.maxPlayers`), open or locked with a 4-letter PIN (A–Z);
the lobby lists every room (locked ones show 🔒 and ask for the PIN); the **host presses Start**;
alone → vs AI, 2+ → humans only. Joining mid-round = watcher until the next round. The spec's other
§14 rules were kept (AI-match approach countdown, leave → crumble / last human wins, offline fallback,
numbers only, never video). The rules are commented one by one in `server/matchmaking.js`.
- **Merge note:** rooms were first built on an outdated local copy, then re-applied on top of the
  "optimization + multiplayer prep" commit (789a2c0). `js/powers.js` stays client-side. Lobby key is
  **Esc** (L = quality). `CONFIG.network` (shared/config.js): `serverUrl` =
  `wss://hand-of-the-titan-server.onrender.com` (the user's Render service, from render.yaml);
  `localServerUrl` is used when the page runs on localhost/127.0.0.1.
- **Server** (`server/server.js` lobby + messages + /health + 30 Hz room clock; `server/matchmaking.js`
  Room). Authoritative: each room runs a `Simulation` (extended: `options.choosePlayers`,
  `crumble(id)`, `endNow(winnerId)`, `restart()`; `_setUpAI` re-runs on every newRound). playerId comes from the connection, events
  are whitelisted per type (`EVENT_FIELDS`), names cleaned, message budget 120/s, maxPayload 16 KB,
  ping heartbeat. Messages: client → `name, list, create{name,pin}, join{roomId,pin,name}, leave,
  start, event{e}, hand{h,m}`; server → `hello{you,rooms}, rooms, room{room}, error, left, notice,
  game{you,world,s}, frame{world?,s,r}, hands{list}`.
- **shared/sync.js:** `packWorld` (seed + players → browsers rebuild the identical layout with
  createGameState), `packSnapshot` (belief, powers, rocks, storms, buildings as 2 letters each, only
  changed cities), `applySnapshot`, `packHand/unpackHand/validHand` (67 numbers).
- **round.js:** `RoundManager(state, {choosePlayers})` (server picks next round's players),
  `endNow(state, winnerId)`, `restart(state)`, exported `crumbleCity(state, id)` (marks `player.gone`;
  rules.tick/applyEvent/scoreRound skip gone players). `newRound` result carries `players`.
- **powers.js:** `striking/grabSent/stormSent` flags so a press+release faster than the server's
  answer still sends the cancel/throw (nothing gets stuck).
- **Browser:** `js/network.js` (auto-reconnect), `js/online.js` (OnlineGame: state from server,
  clock never steps back by a little (throw speed uses it), rocks extrapolated, remote hands
  smoothed with `handSmoothing`), `js/lobby.js` + `#lobby` in index.html. main.js: `playAlone()` /
  `useState(state, myId)`; online, events go to the server instead of sim.submit. Esc = lobby,
  `#net-status` ("N gods present" / "no other gods answer…"). Start screen → mode → lobby.
- Tests: Node e2e with the real server + simulated browsers (46 checks, scratchpad) and an
  offline 400 s sim passed. The browser side (main.js, lobby UI) has NOT been run in a browser yet.
- Not done yet: remote hands fade in / dissolve into ash (spec §14), Render deployment (user does
  it; steps in README).

## Fonts + runes (2026-12-15, user request; awaiting test)
Titles (h1, victory h2, lobby/help h2) use **Godtyr** (`assets/fonts/Godtyr.otf`, Demo = personal use
only, user-chosen exception to "no assets"); every other text is **Arial** (`--ui-font`). Decorative
Elder Futhark runes (aria-hidden) via Noto Sans Runic: rune line + `.rune-rule` dividers in index.html,
pseudo-element runes in style.css (eyebrows, start buttons, panel corners, round timer, room members).
Rune color: plain light blue (`--rune-color`) with a light-blue glow (`--rune-glow`, `rune-breathe`).
Menu buttons (start, How to play + tabs, lobby): rustic chipped-stone frame = SVG data-URI `border-image`
(`--frame`, `--frame-hot` on hover/active, `fill` keyword = stone fill), glow via `filter: drop-shadow`.

## How to work with this user (from spec §0 + session)
- Artist, not an experienced programmer. Vibe-coded Creative Coding & Net Art final.
- Clean, well-commented, beginner-readable code. All tunable numbers in `shared/config.js`.
- After each stage: explain each new/changed file in plain language, give exact test steps
  (VS Code + Live Server, hard refresh Ctrl+Shift+R), and remind them to commit/push.
- They commit and push themselves with **GitHub Desktop**. Don't commit unless asked.
- No features beyond the spec without asking. All visuals/sounds original (procedural, no assets).

## Repository notes
- This repo (`hand_of_the_gods`) is the real one, linked to GitHub. An older copy in the sibling
  folder `101final` is **outdated** (Stages 1–2 only). Do not edit it.
- The LF→CRLF warning in GitHub Desktop is harmless (`.gitattributes` has `text=auto`).
- Libraries via the import map in `index.html`: `three@0.160.0` (jsdelivr, `three/addons/`)
  and `@mediapipe/tasks-vision@0.10.14` (`vision_bundle.mjs`, loaded lazily via dynamic `import()` in webcam mode).

## Architecture (as built)
**Core loop (`js/main.js`):** input → hand data + intent → `powers.js` makes events →
`rules.applyEvent()` → results; the AI god does the same; then `rules.tick()` and
`round.update()` → results; `react(results)` sends results to effects, audio, UI and world;
everything renders by READING state.

**Pure-logic files (no three.js, now in `/shared`):** `config.js`, `gameState.js`,
`belief.js`, `rules.js` (+ `rules/`), `round.js`, `aiGod.js`, `handPoses.js`, `simulation.js`, `sync.js`; plus `js/powers.js` (pure but client-only).
Every rule function returns a **results array** (e.g. `strike`, `fizzle`, `powerFailed`,
`shieldOn/Off`, `nurtureOn/Off`, `rebuilt`, `roundEnd`, `crumbleStart`, `crumbled`, `newRound`,
`roundStart`, `chargeStarted`). Visual and audio code only reacts to these.

**Game state:** `{ seed, players, layout, cities{id→{centerX,centerZ,angle,shrine,buildings,population,maxPopulation}}, powers{id→{charge,shield,nurture}}, phase, time, round{number,timeLeft} }`.
Buildings: `{ id, state, progress, type(spire|tower|block), lx,lz (city-local), x,z (world), w,d,h, rot, variant }`.
Phases: `playing → victory → crumble → regrow → playing`. Rules only act in `playing`.

**Intent format** (input → powers), the same for mouse, webcam and AI:
`{ charge, shield, nurture, palm }`. `palm` = right-click / open palm: shield over your own
shrine (within `powers.shrineRadius`), nurture elsewhere in your own city.
Powers only emits events on CHANGES (edge detection).

**Hand data:** `{ playerId, landmarks[21][x,y,z], gesture, worldX, worldZ }`. Landmarks use the
MediaPipe convention. `titanHand.js` maps them: image x → right, image y → toward viewer,
depth z → up/down (negative z = fingers curl DOWN). It normalizes size by the wrist→middle-knuckle
distance, so webcam and preset poses render the same. Poses in `handPoses.js` are generated
procedurally (open, fist, cupped, palmDown) with thumb on −x (right hand, back view).

**Balance:** `rules.powerSettings(player)` gives webcam players a separate strike radius and
charge time (`CONFIG.powers.webcam`), based on `player.inputMode`.
Keep `localPlayer.inputMode` in sync when switching modes (main.js already does this).

## Decisions and fixes made during the session
- **NaN black-square bug:** `pow()` of a slightly negative value in the abyss shaders produced
  NaN, which the bloom spread into a huge black block. Fixed by clamping. Always clamp the base
  of `pow()` in GLSL.
- Hover height 18; building heights capped below it so the hand never clips through spires.
- Strike radius raised 6 → 7 (webcam 7.5); 6 only ruined 5–7 of ~85 buildings.
- AI reaction delay lengthened (normal 1.2–2.9 s, easy 2.0–3.6 s; charge is 2.5 s) so quick
  strikes can beat its shield. In simulation about a third get through.
- The AI commits to its own strike while charging (no shield mid-charge).
- Lights are created up front with intensity 0 (adding/removing lights causes shader recompiles).

## Testing approach
- Run `node --check` on every file, and Node simulations of the pure modules
  (rules/round/AI; import via `file:///` URLs). These passed for Stages 2–3.
- Running a local server and headless browser screenshot was **blocked by permissions**, so
  visual checks rely on the user's screenshots and console reports. Ask them for F12 Console errors.

## Webcam mode (Stage 4, as built)
- `js/input/webcamInput.js`: getUserMedia → MediaPipe `HandLandmarker` (VIDEO, 1 hand, GPU→CPU
  fallback), loaded once and shared. URLs + all thresholds in `CONFIG.webcam`.
- `js/input/battlefieldPointer.js`: shared screen→hover-plane raycast (mouse and webcam both use it).
- Landmarks: mirrored (`1 - x`), x/z multiplied by the video aspect (isotropic), then normalized to
  the preset-pose frame (wrist at 0.5,0.5,0; palm length = `LANDMARK_SCALE`) and lerp-smoothed.
- Aim: palm center in the image → NDC via `pointerCenter`/`pointerGain` → `BattlefieldPointer`.
- Gesture: "openness" = mean over 4 fingers of (wrist→tip)/(wrist→knuckle), mapped by
  `fistRatio`/`openRatio`; fist/open use enter/exit hysteresis. Preset poses read: open 1.0,
  fist 0.0, cupped 0.81 (so the preset cup counts as open, which is fine).
- Intent: fist → `charge`; leaving the fist releases (strike if fully charged). `palm` = open +
  still for `stillTime`, broken by speed > `moveBreakSpeed`, and **only over your own city**
  (so a resting hand over the rival doesn't spam the nurture hint).
- Tracking lost: `lostGraceSeconds` grace, then charge released, fingers relax to open, position
  kept; message after `lostMessageSeconds`. Camera track `ended` → auto-switch to mouse.
- `inputManager`: `switching` guard while loading (mouse keeps working), `fellBack` flag (main.js
  delays the intro hint so the failure message can be read), hand position carried across switches.
  `localPlayer.inputMode` is synced every frame in main.js.
- Preview `#webcam-preview` (bottom-right): mirrored video + canvas of points + gesture label.
  Hidden with opacity (`.preview-off`), not display:none, so the video keeps decoding. On by
  default (`previewOnStart`); **C** toggles.
- Node simulation of the webcam state machine (three.js stubbed via a module-resolve hook) passed.
- **Open:** the user reports the webcam controls feel janky. Not yet diagnosed. Ask which symptom
  (shaky / laggy aim, reach, fist misdetection, fussy shield/nurture). Likely `CONFIG.webcam` tuning.

## Effects & audio polish (Stage 5, as built)
- **Audio (`audio.js`):** sounds → `bus` → master → duck → limiter (DynamicsCompressor); `bus` also
  feeds a procedural convolution reverb. `_placed(place)` gives each sound pan + distance
  (`place = {pan, near}`; effects.js `_place(x,z)` computes it from screen position and distance
  to YOUR city), so rival-city impacts are quieter/muffled. Charge sounds are **per player**
  (`charges` Map). New sounds: `release` crack, rubble tail and `_shatter` in `impact`,
  `shieldUp`, `setWarning(level)` (tritone throb, called every frame from effects while a charge
  targets your city), abyss drone in the ambience. Always anchor ramps with `setValueAtTime`.
- **Effects:** the column falls from the sky in `columnDropSeconds`, then `_impact` runs via `_later()`.
  Burnt crater decal (hot → cold → fade, `scorchSeconds`); the dome rises (`shieldRiseSeconds`) with a
  ring; a broken shield shatters into shards. `_prewarm()` compiles all effect shaders in `reset()`
  (it sets the composer's render target first so the right shader variants compile). Particle spawns
  reuse temp Color/Vector3 objects (the pool copies the values).
- **rules.js:** a strike that breaks a shield now also returns `shieldOff` (the hum used to stick).
- **city.js:** collapses animate per slot (`shown`, stagger by `variant`, lean peaks mid-fall), only
  toward `damaged`/`ruined`; growing snaps to rebuild progress. Tunables in `CONFIG.city.collapse*`.
- **titanHand.js:** `update(..., state)` reads `chargeProgress`; cracks lerp to crimson and flare.
- Node sim with real three.js (downloaded to the scratchpad, `three` resolved by a loader hook) and a
  validating fake Web Audio: 22 checks passed.
