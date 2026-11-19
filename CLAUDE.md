# Hand of the Titan: notes for Claude (hand-off from the first build session)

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

**Phase 1 is complete.** Now building **Phase 1.5** (spec §13b): A visible ground ✅ built (awaiting check),
B city growth, C throwing rock/fireball, D Comet Storm, E AI + docs. Open items: webcam tuning, gesture
sample recorder (user will record their own gestures so thresholds come from real data).

- **landscape.js** (Stage A): ground mesh + canvas-painted road map (multiplied) and fissure emissive map,
  instanced obelisks/ruins, seeded by `CONFIG.landscape.seed`. Kept across rounds; rebuilt only when the
  city layout changes (`World._buildLand`). Low warm `riftLight` in scene.js moves with the camera facing.

⛔ Phase 2 (multiplayer) only starts when the user says **"Start Phase 2."**

## How to work with this user (from spec §0 + session)
- Artist, not an experienced programmer. Vibe-coded Creative Coding & Net Art final.
- Clean, well-commented, beginner-readable code. All tunable numbers in `js/config.js`.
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

**Pure-logic files (no three.js, moving to `/shared` in Phase 2):** `config.js`, `gameState.js`,
`belief.js`, `rules.js`, `round.js`, `powers.js`, `aiGod.js`, `input/handPoses.js`.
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
