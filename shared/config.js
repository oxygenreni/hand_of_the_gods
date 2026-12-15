// =============================================================
// config.js — EVERY tunable number in the game lives here.
// Change values, save, and refresh the page to see the effect.
// (Distances are in "world units". A small building is ~2 units tall.)
// =============================================================

export const CONFIG = {
  // ---------- Players ----------
  players: {
    // One color per city slot (slot 0 is always you in single-player).
    colors: ['#5ad1ff', '#c04bff', '#6bff8a', '#f2e6ff'],
    localName: 'You',
    aiName: 'The Hollow God',
  },

  // ---------- Belief ----------
  belief: {
    start: 100,                 // belief every god begins a round with
    perIntactBuilding: 0.03,    // belief per second from each intact building
    perDamagedBuilding: 0.01,   // ...from each damaged / rebuilding building
    perPerson: 0.001,           // ...from each worshipper
    peoplePerBuilding: 12,      // population an intact building houses
    peoplePerDamaged: 5,        // ...a damaged / rebuilding one
    populationRegrow: 0.02,     // fraction of missing people that return per second
    perShrine: 0.3,             // belief per second the shrine always gives (even in ruins)
    barScale: 300,              // belief that fills a bar completely
  },

  // ---------- Shrine regrowth ----------
  // A ruined city is never eliminated: its shrine slowly regrows it.
  shrine: {
    regrowBelowIntact: 0.15,    // regrowth starts when fewer than 15% of buildings stand
    regrowSpeed: 0.12,          // rebuild progress per second for the building being regrown
  },

  // ---------- Rounds ----------
  round: {
    lengthSeconds: 150,         // 2½-minute rounds
    // THE LAST RITES: the final seconds of a round, when the sky burns and
    // every miracle costs less, so rounds build to a climax.
    finalSeconds: 30,
    finalCostFactor: 0.5,       // miracles cost this × their price (0.5 = half)
    victorySeconds: 5,          // how long the victory message shows
    crumbleSeconds: 4,          // the world crumbling to ash
    regrowSeconds: 5,           // all cities regrowing for the next round
  },

  // ---------- AI god ----------
  ai: {
    difficulty: 'normal',       // "easy" or "normal"
    easy: {
      // When it raises its shield, in seconds relative to the moment your
      // charge becomes full (negative = before). Its shield only lasts
      // `powers.shieldSeconds`, so holding a full charge a little longer
      // can bait it into shielding too early.
      shieldTiming: [-0.2, 1.4],
      shieldChance: 0.5,          // chance it shields at all when attacked
      strikeCooldown: [12, 18],   // seconds between its strikes (min, max)
      beliefReserve: 40,          // keeps this much belief after paying for a strike
      aimError: 5,                // how far its strikes can miss (world units)
      handSpeed: 16,              // how fast its hand moves
      nurtureWhenDamaged: 4,      // starts nurturing at this many damaged buildings
      rockCooldown: [14, 22],     // seconds between its rock throws
      rockAimError: 8,            // how far its rocks can miss
      fireballChance: 0.25,       // chance it waits for a rock to ignite before throwing
      stormChance: 0.3,           // chance it summons a Comet Storm when it's ready and can afford it
      stormReserve: 50,           // keeps this much belief after paying for a storm
    },
    normal: {
      shieldTiming: [-0.5, 0.7],
      shieldChance: 0.85,
      strikeCooldown: [7, 12],
      beliefReserve: 20,
      aimError: 2.5,
      handSpeed: 22,
      nurtureWhenDamaged: 3,
      rockCooldown: [8, 14],
      rockAimError: 5,
      fireballChance: 0.5,
      stormChance: 0.6,
      stormReserve: 20,
    },
  },

  // ---------- Powers ----------
  powers: {
    // STRIKE
    strikeCost: 40,             // paid when the strike is released (you need it to start charging)
    chargeTime: 2.5,            // seconds of charging before a strike is ready
    strikeRadius: 7,            // buildings this close to the impact are ruined
    damageRadiusFactor: 1.7,    // ...and up to radius × this are damaged
    peopleLostPerRuin: 15,      // worshippers lost per ruined building
    fizzleCost: 0.25,           // fraction of the cost lost if released before full charge
    // SHIELD: a short burst. Raise it just before a strike lands.
    shieldCost: 10,             // belief to raise it
    shieldSeconds: 1.6,         // how long it stays up
    shieldCooldown: 4,          // seconds after it drops before it can be raised again
    shieldHitCost: 15,          // belief lost when a strike hits it (an ordinary block)
    perfectBlockWindow: 0.5,    // raised this close before the impact = PERFECT block:
                                //   free, and a smaller strike is thrown back at the attacker
    reflectRadius: 4.5,         // size of that thrown-back strike
    // NURTURE: happens by itself while your hand rests over damage in your own city.
    nurtureCostPerSecond: 2,    // only paid while something is actually being rebuilt
    nurtureRadius: 6,           // buildings this close to the palm rebuild
    rebuildSpeed: 0.35,         // rebuild progress per second (1 = fully rebuilt)
    damagedStartProgress: 0.6,  // a damaged building starts rebuilding from here
    // AIMING
    shrineRadius: 4.5,          // webcam: open palm held still this close to your shrine = shield
    targetMargin: 2,            // how far outside a city (and its growth ring) still counts as "over" it
    // Separate values for webcam players (see "Balance notes" in the spec).
    webcam: {
      strikeRadius: 7.5,
      chargeTime: 2.3,
    },
  },

  // ---------- Fire (fireballs set buildings alight) ----------
  fire: {
    igniteSeconds: 1.2,         // hold a rock this long and it catches fire (a fireball)
    fireballCost: 15,           // belief, paid when a burning rock is thrown
    fireballRadiusScale: 1.3,   // a fireball's impact is this much bigger than a rock's
    igniteRadius: 1.3,          // buildings within impact radius × this catch fire
    burnSeconds: 3.5,           // a burning building collapses after this long...
    spreadChance: 0.5,          // ...and each second it may set a neighbour alight
    spreadRadius: 4,            // how close a neighbour must be to catch
    maxGenerations: 2,          // how many times fire can jump on (so it can't take a whole city)
    // Resting your hand over a fire in your own city (nurture) puts it out.
  },

  // ---------- Comet Storm (the ultimate miracle) ----------
  storm: {
    cost: 80,                   // belief, paid when it's unleashed
    chargeTime: 1.5,            // seconds of summoning before it's ready
    cooldown: 45,               // seconds before it can be summoned again
    firstReadyAt: 20,           // ...and not before this many seconds into a round
    comets: 16,                 // comets per storm
    seconds: 4,                 // the comets fall over this long
    radius: 11,                 // they land anywhere within this circle
    cometRadius: 3.2,           // buildings this close to a comet are ruined
    fallSeconds: 0.8,           // how long a comet takes to fall from the sky
    hitCost: 4,                 // belief a shield loses per comet it stops
  },

  // ---------- Rocks (pick up and throw) ----------
  rocks: {
    perCity: 4,                 // rocks lying in the fields around each city
    size: 2.2,                  // how big a rock looks
    grabRadius: 4,              // your hand must be this close above a rock to grab it
    holdBelowPalm: 3.5,         // a held rock hangs this far below the palm
    pickupSeconds: 0.18,        // how long a grabbed rock takes to fly up into the hand
    pickupPop: 0.3,             // it swells by this much (0.3 = 30%) as it lands in the hand...
    pickupFlash: 2.2,           // ...and flashes this brightly in the holder's color
    // THROWING: the rock takes your hand's speed and direction when you let go.
    velocityWindow: 0.2,        // seconds of hand movement looked at when you let go...
    velocitySpan: 0.06,         // ...measured over this short stretch (the fastest one counts)
    throwScale: 1.0,            // hand speed × this = rock speed
    maxSpeed: 90,               // fastest possible throw (enough to reach across the abyss)
    minSpeed: 6,                // slower than this and the rock is just dropped
    throwLift: 6,               // upward speed every throw starts with...
    liftPerSpeed: 0.05,         // ...plus this much per unit of speed (faster = higher arc)
    gravity: 32,
    // IMPACT
    damageRadius: 3,            // buildings this close to the impact are ruined (at the reference speed)
    referenceSpeed: 60,         // faster rocks hit harder, slower ones softer (0.6× – 1.4×)
    hitHeight: 2.5,             // over a city, rocks hit at about rooftop height
    respawnSeconds: 6,          // a shattered or lost rock reappears near its city after this
    cost: 0,                    // belief per throw (0 = rocks are free, but limited)
    // AIM ASSIST: a throw that goes ROUGHLY toward a rival city is nudged
    // toward a throw that would hit the part of the city you aimed at.
    //   strength: 0 = off, 1 = always perfect
    //   angle:    only throws within this many degrees of the city get help
    //   minPower / maxPower: only throws between this × and this × the
    //             "right" strength get help (a gentle toss stays a toss)
    aimAssist: {
      webcam: { strength: 0.7, angle: 40, minPower: 0.4, maxPower: 2.2 },
      mouse:  { strength: 0,   angle: 15, minPower: 0.6, maxPower: 1.5 },
    },
    color: '#6e645c',
  },

  // ---------- Effects ----------
  effects: {
    maxParticles: 1800,         // cap on particles on screen (performance)
    impactShake: 2.2,           // camera shake at impact
    chargeShake: 0.5,           // camera shake while charging (at full charge)
    silenceSeconds: 1.4,        // near-quiet after an impact
    ashfallSeconds: 6,          // ash falling over a struck city
    columnDropSeconds: 0.12,    // how long the strike column takes to fall from the sky
    scorchSeconds: 18,          // how long a burnt crater glows, cools and fades
    shieldRiseSeconds: 0.45,    // how long the shield dome takes to rise
    reflectDelay: 0.4,          // a strike thrown back by a perfect block lands this much later
  },

  // ---------- Audio ----------
  audio: {
    masterVolume: 0.7,
    reverbAmount: 0.35,         // how much echo (0 = none, 1 = very cavernous)
    reverbSeconds: 3.5,         // how long the echo rings
    farVolume: 0.55,            // sounds from far away (rival cities) play this loud...
    farMuffle: 1400,            // ...and lose their high frequencies above this (Hz)
    stereoWidth: 0.8,           // how far left/right sounds can pan (0 = mono, 1 = full)
    ambienceVolume: 0.09,       // the wind
    droneVolume: 0.05,          // the deep hum rising from the abyss
    warningVolume: 0.22,        // the throb when a strike is aimed at YOUR city
  },

  // ---------- World layout ----------
  world: {
    abyssRadius: 16,            // radius of the deep chasm in the middle
    abyssDepth: 50,             // how deep the pit goes
    // Distance from the abyss center to each city center, by player count.
    cityRingRadius: { 2: 42, 3: 48, 4: 54 },
    cityRadius: 17,             // how far buildings spread from the shrine
    plazaHeight: 0.4,           // height of the stone platform cities sit on
    groundOuterRadius: 300,     // how far the grassy plains stretch
    groundRoughness: 3,         // height of the rolling hills on the plains
    mountainHeight: 45,         // height of the distant ridges
  },

  // ---------- The chasm in the middle ----------
  abyss: {
    wallColor: '#8a8276',       // the rock of the cliff walls
    roughness: 2.2,             // how jagged the cliff is (bulges in and out, in world units)
    ledgeSpacing: 4.5,          // height of each band of rock strata
    ledgeDepth: 0.9,            // how far each ledge juts out
    wallSegments: 96,           // corners around the cliff...
    wallRows: 44,               // ...and from top to bottom (more = finer ledges)
    textureScale: 5,            // size of the stone pattern on the cliff
    hazeStart: 0.12,            // how far down (0 = rim, 1 = bottom) the mist begins
    hazeColor: '#3a4450',       // the cold mist deep in the gorge...
    deepColor: '#07090c',       // ...and the darkness at the very bottom
  },

  // ---------- The land between the cities ----------
  landscape: {
    seed: 7,                    // change for a different arrangement of paths, rocks and ruins
    textureSize: 2048,          // detail of the painted dirt paths (lower = faster loading)
    plazaTextureSize: 1024,     // detail of the paving painted on the city platforms
    // The ground mesh: finest near the cities, coarser far away
    groundSegments: 360,        // corners around each ring of the ground
    groundFineStep: 0.9,        // spacing of the rings near the cities...
    groundFineUntil: 125,       // ...out to this distance from the abyss center...
    groundCoarseGrowth: 1.045,  // ...then each ring is this much further apart than the last
    // Small bumps and grit on the ground (a tiny repeating "normal map")
    detailRepeat: 75,           // how many times the bump pattern repeats across the land
    detailStrength: 0.9,        // how deep the bumps look (0 = smooth)
    // Colors of the land
    grassDark: '#34511f',       // grass in the hollows...
    grassLight: '#6f8a3c',      // ...and on sunny rises
    dryGrass: '#8f8a4e',        // patches of dry, yellowed grass
    rockColor: '#6e6960',       // bare rock (steep slopes, the rim of the chasm, outcrops)
    snowColor: '#e4e8ec',       // snow on the distant peaks
    snowHeight: 30,             // snow starts this high on the mountains
    rockiness: 0.35,            // how much of the plain is bare rock (0 = all grass, 1 = lots of rock)
    // Dirt paths between the cities
    roadWidth: 2.2,
    roadColor: '#8a7356',
    // Broken obelisks along the roads, ruined walls on the plains
    obeliskSpacing: 6,          // one obelisk every N road points
    toppledChance: 0.4,         // fraction of obelisks that have fallen
    ruinCount: 70,              // walls and fallen blocks scattered around
    ruinColor: '#7a746a',
    boulderCount: 520,          // stones scattered over the plains, some in clusters (no shadows, so they're cheap)
    boulderColor: '#77726a',
    // Grass tufts swaying in the wind (one instanced mesh, no shadows)
    grassCount: 9000,           // tufts on HIGH quality...
    grassCountLow: 3500,        // ...and on LOW quality
    grassRange: 95,             // tufts grow out to this distance from the cities' ring
    grassHeight: 0.9,           // average tuft height
    windStrength: 0.18,         // how far the tufts sway
  },

  // ---------- The rocky look of the land's stone (see js/rockSurface.js) ----------
  // Used on the ground's rock patches, boulders, ruins and throwable rocks.
  rockSurface: {
    textureSize: 512,           // detail of the rock picture (made once when the game loads)
    bump: 2.2,                  // how rough the stone looks under the light (0 = smooth)
    bumpFadeNear: 60,           // the roughness fades out from this distance...
    bumpFadeFar: 160,           // ...to this one (far away it would only sparkle)
    lichen: 0.55,               // how much pale lichen grows on the stone (0 = none)
    lichenColor: '#9a9a62',
    groundScale: 7,             // size of one repeat of the pattern on the ground (world units)
    groundCellSize: 18,         // the ground rock is laid in areas about this wide, each turned differently (no grid)
    boulderScale: 3,            // ...on boulders and ruins
  },

  // ---------- Cities ----------
  city: {
    minBuildings: 60,
    maxBuildings: 100,
    shrineClearRadius: 4.8,     // empty plaza around the shrine
    ringRoadRadius: 10,         // the circular street
    ringRoadHalfWidth: 0.9,
    radialStreets: 6,           // streets running out from the shrine
    // GROWTH: a healthy city slowly builds on empty lots in a ring around its edge.
    growthLots: 24,             // lots waiting around each city
    growthRing: 4.5,            // how wide that ring is (beyond the city's edge)
    growthInterval: 6,          // seconds between new buildings
    growthHealth: 0.9,          // grows only while this share of its buildings stands...
    growthCalm: 10,             // ...and nothing has been hit for this many seconds
    growthSpeed: 0.25,          // build progress per second (1 = finished)
    streetHalfWidth: 0.9,
    colorTint: 0.18,            // 0 = grey stone, 1 = fully owner-colored
    windowLitChance: 0.38,      // fraction of windows that glow
    windowColor: '#ffb060',
    collapseSpeed: 1.8,         // how fast a struck building sinks (share of its height per second)
    collapseStagger: 0.35,      // buildings start falling up to this many seconds apart
    collapseTilt: 0.3,          // how far buildings lean while they fall (radians)
  },

  // ---------- Inhabitants ----------
  inhabitants: {
    perCity: 140,
    walkSpeedMin: 0.7,
    walkSpeedMax: 1.4,
    fleeSpeed: 4.5,
    fleeRadius: 14,             // flee from a fist this close
    gatherRadius: 10,           // gather under a still open palm this close
    gatherSpeed: 2.2,
    stillSpeed: 3,              // hand counts as "still" below this speed
    stillTimeToGather: 0.6,     // seconds the palm must be still
  },

  // ---------- The titan hand ----------
  hand: {
    hoverHeight: 18,          // how high the palm floats above the ground
    size: 6,                    // wrist-to-knuckle length in world units
    depthScale: 1.0,            // how strongly finger curl shows vertically
    tiltDown: 0.22,             // fingers droop toward the ground (radians)
    followSpeed: 8,             // how quickly the hand catches the cursor
    poseBlendSpeed: 6,          // how quickly poses morph into each other
    reachPadding: 16,           // extra reach beyond the outermost city (and its growth ring)
    breathingAmount: 0.012,     // idle "breathing" motion
    breathingSpeed: 1.1,
    bankAmount: 0.012,          // hand tilts when moving sideways
    crackGlow: 1.8,             // brightness of the glowing cracks
    chargeGlow: 1.5,            // extra crack brightness at full charge (cracks also turn crimson)
    shadowOpacity: 0.55,        // the soft dark blob under the hand

    // The sculpted hand made in Blender (falls back to the sphere hand if it can't load).
    model: {
      enabled: true,            // false = always use the classic sphere hand
      url: 'assets/Hand.glb',   // capital H matters: GitHub Pages treats upper/lower case as different
      meshName: 'Cube_Retopo',  // which mesh in the file to use (its name in Blender); '' = the first one
      weightSharpness: 6,       // how sharply each joint bends the skin (higher = stiffer, crisper joints)
      stoneColor: '#8a817a',
      stoneScale: 0.6,          // size of the light/dark blotches in the stone (higher = smaller)
      crackScale: 0.9,          // how dense the crack network is (higher = more, smaller cracks)
      crackWidth: 0.07,         // how thick the glowing cracks are
    },
  },

  // ---------- Webcam mode (hand tracking) ----------
  webcam: {
    // Where the hand-tracking program and its trained model are downloaded from.
    wasmUrl: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm',
    modelUrl: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
    videoWidth: 480,            // camera resolution asked for (smaller = faster; the
    videoHeight: 360,           //   tracker shrinks every picture to ~200 px anyway)
    cameraFps: 30,              // frames per second asked from the camera
    // The tracker is the most expensive part of webcam mode. It runs at most
    // this many times per second (the hand is still smoothed every frame,
    // so it keeps moving fluidly in between). Lower = faster game, laggier hand.
    detectFps: 30,
    detectFpsLow: 20,           // ...and on LOW quality (L key)
    minDetectionConfidence: 0.5, // how sure the tracker must be that it sees a hand
    minTrackingConfidence: 0.5,

    // SMOOTHING (higher = snappier but more jitter, lower = smoother but laggier)
    landmarkSmoothing: 14,      // the finger shapes
    positionSmoothing: 9,       // the hand's position on the battlefield

    // AIMING: your palm's spot in the camera picture acts like a mouse cursor.
    pointerCenter: [0.5, 0.5],  // camera-picture point that aims at the screen center
    pointerGain: 1.4,           // >1 = small hand moves reach the screen edges
    depthScale: 1.0,            // how strongly finger curl (camera depth) shows

    // GESTURES. "Openness" compares each fingertip's distance from the wrist
    // with its knuckle's distance from the wrist (averaged over 4 fingers).
    fistRatio: 1.15,            // tips this close to the wrist = openness 0 (fist)
    openRatio: 1.8,             // tips this far from the wrist = openness 1 (open)
    // Two thresholds each, so the gesture doesn't flicker at the border.
    fistEnter: 0.25,            // openness below this → fist
    fistExit: 0.42,             // ...and it stays a fist until above this
    openEnter: 0.72,            // openness above this → open palm
    openExit: 0.58,             // ...and it stays open until below this
    // POINTING (charges a strike): the index finger straight, the others curled.
    // Measured per finger, as (wrist→tip) ÷ (wrist→knuckle): ~2 straight, ~1 curled.
    pointIndexEnter: 1.65,      // index at least this straight → can count as pointing...
    pointIndexExit: 1.45,       // ...and keeps counting until it bends below this
    pointOthersEnter: 1.35,     // the other three (on average) at most this straight...
    pointOthersExit: 1.55,      // ...and pointing ends if they open past this

    // OPEN PALM HELD STILL → nurture / shield
    stillSpeed: 5,              // hand counts as "still" below this speed
    stillTime: 0.35,            // seconds the open palm must be still
    moveBreakSpeed: 18,         // moving faster than this ends nurture / shield

    // TRACKING LOST
    lostGraceSeconds: 0.3,      // brief dropouts (motion blur) are ignored
    lostMessageSeconds: 1.5,    // after this long, tell the player
    poseFadeSpeed: 3,           // how quickly a lost hand relaxes to open

    // LEFT OR RIGHT HAND
    handednessFrames: 6,        // frames in a row that must agree before the hand switches sides
    handednessThreshold: 0.2,   // below this the hand is seen edge-on and keeps its last side (0..1)

    previewOnStart: true,       // show the small camera preview at first (C toggles)

    // GESTURE RECORDER (for tuning): G shows the live numbers on the preview;
    // keys 1–6 record a gesture and download it as a small file of numbers.
    recordSeconds: 2,
    recordLabels: { 1: 'open', 2: 'fist', 3: 'point', 4: 'two', 5: 'relaxed', 6: 'other' },
  },

  // ---------- Camera ----------
  camera: {
    fov: 45,
    height: 78,                 // camera height above the ground
    distanceBehind: 48,         // distance behind YOUR city
    lookOffset: -4,             // look slightly past the abyss center
    driftAmount: 1.8,           // slow cinematic drift
    driftSpeed: 0.06,
  },

  // ---------- Atmosphere & rendering ----------
  atmosphere: {
    fogDensity: 0.0034,         // higher = thicker haze (the land fades out sooner)
    riftLight: 0.45,             // soft, warm side light from the low sun (lights ridges and ruins)
    ashCount: 900,              // drifting pollen and seed fluff (performance cap)
    bloomStrength: 0.75,
    bloomRadius: 0.55,
    bloomThreshold: 0.82,
    exposure: 1.1,
    shadowMapSize: 2048,
    maxPixelRatio: 1.75,        // sharpest resolution used (× your screen's pixels)
    // AUTOMATIC RESOLUTION: if the game runs slower than `targetFps`, it
    // draws fewer pixels (in small steps, down to `minPixelRatio`).
    adaptiveResolution: true,
    targetFps: 50,
    minPixelRatio: 0.75,
  },

  // ---------- Quality (L key) ----------
  // LOW quality is for slower computers: no glow (bloom), no real shadows
  // (the soft blob under the hand stays), fewer particles and less ash, and
  // a lower top resolution. The choice is remembered by the browser.
  quality: {
    start: 'high',              // 'high' or 'low' (when nothing is remembered yet)
    // Still too slow at the lowest automatic resolution? Switch to LOW by
    // itself (once; pressing L afterwards always wins).
    autoLow: true,
    autoLowSlowSeconds: 4,      // ...after this many slow seconds in a row at the lowest resolution
    low: {
      bloom: false,
      shadows: false,
      particles: 0.45,          // share of effect particles that are created (0..1)
      ash: 0.35,                // share of the drifting pollen that is drawn (0..1)
      maxPixelRatio: 1.0,       // sharpest resolution used on LOW
    },
  },

  // ---------- Online play (Phase 2: rooms of up to 4 gods) ----------
  network: {
    // THE ONE VALUE TO CHANGE if the server moves: its address on Render,
    // starting with wss:// (a secure connection, because the site uses https).
    serverUrl: 'wss://hand-of-the-titan-server.onrender.com',
    // When the page runs on your own computer (Live Server), it looks for
    // a server on your own computer instead, so you can test offline.
    localServerUrl: 'ws://localhost:8080',
    maxPlayers: 4,              // gods per room
    pinLength: 4,               // letters in a room's PIN
    maxNameLength: 16,          // letters in a god's name
    maxRooms: 50,               // rooms the server allows at once
    handRate: 30,               // hand updates sent per second
    tickRate: 30,               // server game steps per second
    snapshotRate: 30,           // state updates per second (more often when something happens)
    handSmoothing: 14,          // how quickly other gods' hands catch up (higher = snappier)
    approachSeconds: 10,        // "Another god approaches…" countdown (a match against the AI)
    ashSeconds: 3,              // the AI god's city crumbling before the new round
    reconnectSeconds: [1, 2, 4, 8, 15], // waits between reconnect tries (the last repeats)
  },
};

// The full radius of a city including the ring of lots it can grow into.
// (Used for aiming, the stone platform, the shield dome and more.)
export function cityOuterRadius() {
  return CONFIG.world.cityRadius + CONFIG.city.growthRing;
}
