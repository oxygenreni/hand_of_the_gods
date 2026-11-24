# HAND OF THE TITAN — Project Spec

> **For the AI coding agent:** This file is the single source of truth for this project. Read it fully before writing any code. The project is built in **two phases**. Build **Phase 1 only**, stage by stage, and **do not start Phase 2 until I explicitly tell you to**. If anything here is unclear or seems technically risky, ask me before guessing.

---

## 0. About me & how to work with me

- This is a final project for a Creative Coding & Net Art class.
- Write **clean, readable, well-organized code**. Prefer clarity over cleverness. Comment where the intent isn't obvious (tricky math, gesture thresholds, sync logic), but don't annotate every line.
- After each stage:
  1. Briefly summarize what you built and what each new or changed file does.
  2. Tell me **exactly how to test it** (I use VS Code + the Live Server extension).
  3. Remind me to **commit to GitHub** before we move on.
- Keep **all tunable numbers in `config.js`** so I can tweak balance myself.
- Don't add features that aren't in this spec without asking.
- **All visuals and sounds must be original.** No assets, characters, logos, or music from existing games.
- If a stage breaks something that worked before, fix that first before adding anything new.

### Grading priorities (keep these in mind)
- **Stable and polished.** No console errors, no crashes, graceful fallbacks.
- **Organized, readable code**, split into sensible files.
- **Strong visual and interaction design.**
- **Good documentation:** a README with a description, controls, rules, a plain-language explanation of how it works, and credits.

---

## 1. Concept

Each visitor is a **god**. Their hand, tracked by **webcam** or steered by **mouse**, becomes an enormous hand hovering over their own tiny city. Rival gods have cities across a central abyss. Gods draw power from the **belief** of their worshippers. They must protect their own city while striking at rivals.

**Influences (mood only):** classic god games where the hand is the interface and your power comes from worship; epic fantasy cinematics where one gesture from a colossal being destroys a city.

**Mood:** monumental cosmic dark fantasy, brutalist and gothic spires, Beksiński and John Martin skies, heavy fog, ash, a sense of enormous scale.

**Platform:** fully browser-based. Players just open a link, with no installs and no accounts.

---

## 2. Tech stack

- Plain **HTML + JavaScript ES modules**. **No build step, no framework, no bundler.**
- Libraries via a **CDN import map**:
  - `three` (3D rendering + postprocessing for bloom)
  - `@mediapipe/tasks-vision` (HandLandmarker)
- **No physics engine.** Buildings use **states** plus visual effects.
- Phase 1 runs as a **static site on GitHub Pages (HTTPS)**.
- Phase 2 adds a small **Node.js + `ws`** WebSocket server hosted separately (e.g., on Render).

---

## 3. File structure

```
/index.html
/css/style.css
/js/main.js              – startup + animation loop
/js/config.js            – ALL tunable numbers (costs, timers, radii,
                           round length, AI difficulty, server URL)
/js/rules.js             – applyEvent(gameState, event): ALL game rules,
                           NO rendering code (moves to /shared in Phase 2)
/js/gameState.js         – creates and holds the game state
/js/scene.js             – camera, lights, sky, fog, abyss, postprocessing
/js/world.js             – arranges 2, 3, or 4 cities in a ring
/js/city.js              – procedural city per player + building visuals
/js/inhabitants.js       – tiny instanced people per city
/js/belief.js            – belief generation + spending
/js/input/inputManager.js – picks webcam or mouse, switches between them,
                           outputs ONE common hand-data format
/js/input/webcamInput.js – webcam + MediaPipe → landmarks + gesture
/js/input/mouseInput.js  – mouse + keyboard → same hand-data format
/js/input/handPoses.js   – preset landmark poses (open, fist, cupped,
                           palm-down) for mouse mode and the AI god
/js/titanHand.js         – renders a LIST of hands + their shadows
/js/powers.js            – turns gestures into power EVENTS
/js/effects.js           – visuals that respond to events
/js/audio.js             – Web Audio synthesized sounds (no audio files)
/js/aiGod.js             – the computer-controlled rival
/js/round.js             – rounds, scoring, reset
/js/ui.js                – start screen, belief bars, timer, messages, help
README.md

Phase 2 adds:
/shared/rules.js         – rules moved here, imported by browser AND server
/js/network.js           – WebSocket client
/server/package.json
/server/server.js
/server/matchmaking.js
```

---

## 4. Architecture rules (so multiplayer can be added later)

**Player**
```js
{ id, name, color, slot, belief, isLocal, isAI, inputMode }
```

**Hand data** (the *same* format for webcam, mouse, and AI):
```js
{ playerId, landmarks: [[x,y,z] /* x21 */], gesture: "open"|"fist"|"cupped",
  worldX, worldZ }
```

**City state** (per player):
```js
[{ id, state: "intact"|"damaged"|"ruined"|"rebuilding", progress }]
```

**Events** (powers produce these):
```js
{ type: "chargeStart",  playerId, targetX, targetZ }
{ type: "chargeCancel", playerId }
{ type: "annihilate",   playerId, x, z, radius }
{ type: "shield",       playerId, active }
{ type: "nurture",      playerId, x, z, active }
```

**The core rule:** the local player **and** the AI god both send events into `applyEvent(gameState, event)`. **Rendering only reads the game state.** `rules.js` must contain no rendering code, so the server can run it unchanged in Phase 2.

---

## 5. Input: two full modes

The start screen shows two buttons:
- **ENTER WITH YOUR HAND** (webcam)
- **ENTER WITH THE MOUSE**

If the webcam is denied or not found, show a clear message and **switch to mouse mode automatically**. Press **M** at any time to switch modes. Show the current mode in a small corner label.

### Webcam mode
- MediaPipe tracks one hand → 21 landmarks, **mirrored** and **smoothed** (lerp) to remove jitter.
- Gestures from landmark distances: **open palm**, **fist**, **cupped hand**.
- Open palm held still over own city → **NURTURE**. Over own shrine → **SHIELD**.
- Fist held → **CHARGE**. Open fast → **STRIKE**.
- **C** toggles a small webcam preview in the corner.

### Mouse mode (must feel just as good, not a lesser option)
- Mouse moves the hand across the battlefield.
- **Hold left click** → CHARGE (aimed where the hand is). **Release** → STRIKE. Releasing before full charge → fizzle.
- **Hold right click** over own city → NURTURE. Over own shrine → SHIELD.
- **Keyboard alternatives** (for trackpads):
  - Hold **SPACE** → SHIELD
  - Hold **Q** → NURTURE
  - Hold **E** → CHARGE, release **E** → STRIKE
- Disable the browser right-click menu on the canvas.
- The hand is still **fully rendered**. `mouseInput.js` blends between preset poses from `handPoses.js` (open while moving, curling into a fist while charging, cupped while nurturing, palm-down while shielding), with smooth transitions and a subtle idle "breathing" motion.
- Mouse mode outputs the **exact same hand-data format** as webcam mode.

---

## 6. The world

- Supports **2, 3, or 4 cities** arranged evenly in a ring around a central glowing **abyss** (2 = facing each other, 3 = triangle, 4 = square). The layout is generated from the player count at the start of each round. **Single-player always uses 2 cities:** me and the AI god.
- **Camera** sits high and angled, rotated so the **local player's city is nearest** (bottom of the screen) with rivals across the abyss. The whole battlefield is visible on one screen. Slow, subtle drift.
- **Each city:** 60–100 **instanced** buildings (spires, brutalist blocks) around a central **shrine**, generated from a seed, subtly tinted in the owner's color. Window lights in intact buildings.
- **Inhabitants** walk the streets. They flee from fists and charging energy, and gather under open palms.
- Heavy exponential fog, falling ash, one strong "god light," dim ambient light, shadows on.

---

## 7. The hand

- Built from the 21 landmarks: stone/iron joints and bones with **glowing cracks** in the player's color. Colossal scale.
- Casts a **big soft shadow** on whatever is below. This is essential.
- Can reach anywhere on the battlefield.
- `titanHand.js` renders a **list** of hands, not just one.

---

## 8. Belief

- Each city generates belief per second from intact buildings and population. One belief bar per player.
- Costs (all in `config.js`):
  - **Strike:** large one-time cost
  - **Shield:** drains per second while active, extra when hit
  - **Nurture:** small per-second cost
- Not enough belief → the power fails with a clear visual and sound cue.

---

## 9. Powers

### NURTURE
Golden light from the palm. Damaged or ruined buildings beneath it rebuild. A soft synthesized choir tone. **Own city only.**

### SHIELD
A glowing dome over your city in your color. Absorbs strikes but drains belief fast.

### STRIKE (the showpiece)
Aimed at a **rival** city. You can't strike your own.
1. **CHARGE (~2.5s):** a crimson orb grows in the hand, wind swirls inward, a rumble rises, the camera shakes slightly, and **the sky darkens over the target city**, a clear warning to the defender.
2. **RELEASE:** an energy column slams down.
3. **IMPACT:** flash, shockwave ring, buildings in the radius → `ruined`, dust, embers, bloom, inhabitants scatter. **If shielded:** the dome flares and cracks instead, and the defender loses belief.
4. **SILENCE:** a beat of near-quiet, then ash falls.

Releasing early fizzles the charge (belief is still spent; tunable).

---

## 10. AI god (`aiGod.js`)

- **Only exists when there's exactly one human player.**
- Simple behavior with randomness:
  - Nurtures when damaged
  - Shields when it sees a charge aimed at it, **with a reaction delay** so it's beatable
  - Strikes when it has enough belief
- Easy / normal difficulty in `config.js`.
- Its hand is visible and animated using `handPoses.js`, and it sends the **same events** as a human.

---

## 11. Rounds

- **3-minute rounds** (`config.js`).
- Highest belief at the end wins. Show a short, ceremonial victory message, then the world crumbles to ash and all cities regrow for the next round.
- A fully ruined city **isn't eliminated**: its shrine survives and slowly regrows the city.

---

## 12. UX & stability

- Start screen with the title, the two input buttons, and one line of instructions (browsers need a click before camera and audio can start).
- **H** toggles a help overlay showing controls for the **current** input mode.
- Target **60fps** on a mid-range laptop. Use instancing and cap particle counts.
- **No console errors.** Handle window resizing.

---

## 13. Phase 1 build order

Complete each stage, explain it, and tell me how to test it before moving on.

1. **World + two cities + mouse-mode hand** with poses and shadow.
2. **Belief + nurture + shield + strike** in mouse mode.
3. **AI god + rounds.**
4. **Webcam mode** + the **M** key switch.
5. **Effects and audio polish.**
6. **README:** description, controls for **both** modes, rules, influences, library credits, plain-language "how it works."

> ⛔ **Stop here.** Do not begin Phase 2 until I say so.

---

## 13b. Phase 1.5: more miracles (added after playtesting)

Approved by me after playtesting showed the loop felt thin. Build in this order, same routine (explain, test steps, commit):

- **A. Visible ground.** Keep the ash plains + abyss, but make the land readable: lighter fog, glowing fissures from the pit, pilgrim roads between cities, broken obelisks and ruins.
- **B. Automatic city growth.** Healthy cities slowly add buildings at their edge (up to a cap). Bigger city = more belief but a bigger target.
- **C. Throwing.** Grab → flick → throw. Short grab = **rock** (cheap, arcs, crushes a few buildings). Hold the grab ~1 s = it ignites into a **fireball** (costs more, faster, fire spreads to neighbours for a few seconds). Shields block both.
- **D. Comet Storm** (ultimate): very expensive, long cooldown (~45 s), short wind-up, then ~12 comets rain over a wide circle on a rival city. Shields soak comets, but each drains the defender's belief.
- **E.** The AI god uses all new miracles; help overlay, config and README updated.

Controls as built (changed with me during playtesting):
- webcam: **point** = charge strike, **open hand** = release; **fist** over a rock = grab, open = throw
  (hold ~1.2 s = fireball); **two fingers** = Comet Storm, open = unleash; open palm still over shrine = shield.
- mouse: left click = strike / grab a rock (flick + release = throw, hold = fireball); right click / SPACE = shield;
  hold **T** or middle button = Comet Storm. Nurture is automatic over damage (both modes).
- Also added on request: score = worshippers, timed shield with perfect block, aim assist (webcam),
  rounds of 2½ min with the "last rites" (final 30 s: half-price miracles), gesture recorder (G, 1–6).

---

## 14. Phase 2: online multiplayer (1–4 players)

> Only begin when I explicitly say: **"Start Phase 2."**

It must stay fully browser-based: players only open the website link, with no installs and no accounts.

### Server
- `/server` folder: a minimal **Node.js** server using the **`ws`** library, with its own `package.json`.
- Give me **step-by-step instructions** to deploy it free on **Render**, and to point the GitHub Pages site at it.
- The server is **authoritative**. Move `rules.js` into `/shared` so the browser and the server both import it, and the server runs the **same** `applyEvent()` rules. It validates belief costs so nobody can cheat.
- The server runs the belief tick, auto-regrowth, the round timer, and (when needed) the AI god.

### Matchmaking rules (follow exactly)
Put all of this in `/server/matchmaking.js`, with a comment for each rule.

| Situation | What happens |
|---|---|
| 1 human connected | 1v1 vs the AI god |
| 2–4 humans | **Humans only. Never fill empty slots with AI.** |
| 2nd human joins during an AI match | Broadcast *"Another god approaches…"*, 10-second countdown, the AI god's city crumbles to ash, then a **new round** starts with the two humans |
| 3rd/4th human joins mid-round | They wait as a spectator (*"waiting at the edge of the abyss"*) and join at the start of the next round |
| A player leaves and 2+ humans remain | Their city crumbles to ash and the round continues |
| A player leaves and only 1 human remains | Announce their victory, then start a new round vs the AI god |
| 5th+ visitor | Spectator until a slot opens |

Each new round regenerates the layout for the current player count (2, 3, or 4 cities), and each client rotates its camera so its own city is nearest.

### What to sync
- **Hand data ~15 times/sec** per player: landmarks rounded to 3 decimals, gesture, worldX/worldZ. Mouse and webcam players send the **same format**, so everyone's hand looks the same to others.
- **Never send video or images. Only numbers.**
- **Power events:** client → server validates → server broadcasts the results.
- `chargeStart` / `chargeCancel` are broadcast **immediately** so defenders see attacks coming.
- New players and spectators receive the **full game state** on join.

### Client
- `/js/network.js`: connect, auto-reconnect, send, receive. The WebSocket URL is **one value in `config.js`**. Must use **`wss://`** (the site is HTTPS).
- Remote hands are **interpolated** so they move smoothly at the lower update rate. Each god's hand is tinted with their color.
- Hands **fade in** when a player joins and **dissolve into ash** when they leave.
- Status label: **"N gods present"** when connected.
- Input switching (**M**) keeps working during multiplayer.

### Offline fallback
- If the server is unreachable or asleep (Render's free tier sleeps), the browser runs the full **1v1 vs the AI god locally**, with a small status: *"no other gods answer…"*
- It quietly keeps trying to reconnect. If it connects, it offers to join the online world at the next round.

### When Phase 2 is done
- Briefly summarize every new file.
- Tell me how to **test matchmaking on my own computer** with multiple browser windows (normal + private windows).
- Update the README with multiplayer instructions, the matchmaking rules, and this privacy note:

> *"Only hand coordinates are shared between players — never video."*

---

## 15. Balance notes (for later tuning)

- Mouse players may aim more precisely than webcam players. If playtesting shows mouse players winning too often, consider a slightly larger strike radius or a faster charge for webcam mode. Keep these as separate values in `config.js`.