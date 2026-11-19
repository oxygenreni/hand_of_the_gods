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
    lengthSeconds: 180,         // 3-minute rounds
    victorySeconds: 5,          // how long the victory message shows
    crumbleSeconds: 4,          // the world crumbling to ash
    regrowSeconds: 5,           // all cities regrowing for the next round
  },

  // ---------- AI god ----------
  ai: {
    difficulty: 'normal',       // "easy" or "normal"
    easy: {
      reactionDelay: [2.0, 3.6],  // seconds before it shields (a charge takes 2.5 s)
      shieldChance: 0.5,          // chance it shields at all when attacked
      strikeCooldown: [12, 18],   // seconds between its strikes (min, max)
      beliefReserve: 40,          // keeps this much belief after paying for a strike
      aimError: 5,                // how far its strikes can miss (world units)
      handSpeed: 16,              // how fast its hand moves
      nurtureWhenDamaged: 4,      // starts nurturing at this many damaged buildings
    },
    normal: {
      reactionDelay: [1.2, 2.9],
      shieldChance: 0.85,
      strikeCooldown: [7, 12],
      beliefReserve: 20,
      aimError: 2.5,
      handSpeed: 22,
      nurtureWhenDamaged: 3,
    },
  },

  // ---------- Powers ----------
  powers: {
    // STRIKE
    strikeCost: 40,             // one-time cost, paid when the charge begins
    chargeTime: 2.5,            // seconds of charging before a strike is ready
    strikeRadius: 7,            // buildings this close to the impact are ruined
    damageRadiusFactor: 1.7,    // ...and up to radius × this are damaged
    peopleLostPerRuin: 15,      // worshippers lost per ruined building
    fizzleRefund: 0,            // fraction of the cost refunded if released early (0 = none)
    // SHIELD
    shieldDrainPerSecond: 6,    // belief per second while the shield is up
    shieldHitCost: 25,          // extra belief lost when a strike hits the shield
    // NURTURE
    nurtureCostPerSecond: 2,
    nurtureRadius: 6,           // buildings this close to the palm rebuild
    rebuildSpeed: 0.35,         // rebuild progress per second (1 = fully rebuilt)
    damagedStartProgress: 0.6,  // a damaged building starts rebuilding from here
    // AIMING
    shrineRadius: 4.5,          // palm this close to your shrine = shield
    targetMargin: 2,            // how far outside a city still counts as "over" it
    // Separate values for webcam players (see "Balance notes" in the spec).
    webcam: {
      strikeRadius: 7.5,
      chargeTime: 2.3,
    },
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
    abyssRadius: 16,            // radius of the glowing pit in the middle
    abyssDepth: 50,             // how deep the pit goes
    // Distance from the abyss center to each city center, by player count.
    cityRingRadius: { 2: 42, 3: 48, 4: 54 },
    cityRadius: 17,             // how far buildings spread from the shrine
    plazaHeight: 0.4,           // height of the stone platform cities sit on
    groundOuterRadius: 300,     // how far the ash plains stretch
    groundRoughness: 3,         // height of the bumps in the ash plains
    mountainHeight: 45,         // height of the distant ridges
  },

  // ---------- The land between the cities ----------
  landscape: {
    seed: 7,                    // change for a different arrangement of cracks and ruins
    textureSize: 2048,          // detail of the painted cracks and roads (lower = faster loading)
    groundLow: '#3a302a',       // color of the low ground...
    groundHigh: '#8a7464',      // ...and of the high ground
    // Glowing fissures cracking outward from the abyss
    fissureCount: 16,
    fissureLength: 70,          // how far the longest cracks reach
    fissureWidth: 0.9,
    fissureGlow: 1.6,           // brightness of the molten light
    fissurePulse: 0.2,          // how much the glow slowly breathes (0 = steady)
    // Pilgrim roads between the cities
    roadWidth: 2.2,
    // Broken obelisks along the roads, ruined walls on the plains
    obeliskSpacing: 6,          // one obelisk every N road points
    toppledChance: 0.4,         // fraction of obelisks that have fallen
    ruinCount: 70,              // walls and fallen blocks scattered around
    ruinColor: '#4a423d',
  },

  // ---------- Cities ----------
  city: {
    minBuildings: 60,
    maxBuildings: 100,
    shrineClearRadius: 4.8,     // empty plaza around the shrine
    ringRoadRadius: 10,         // the circular street
    ringRoadHalfWidth: 0.9,
    radialStreets: 6,           // streets running out from the shrine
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
    reachPadding: 12,           // extra reach beyond the outermost city
    breathingAmount: 0.012,     // idle "breathing" motion
    breathingSpeed: 1.1,
    bankAmount: 0.012,          // hand tilts when moving sideways
    crackGlow: 1.8,             // brightness of the glowing cracks
    chargeGlow: 1.5,            // extra crack brightness at full charge (cracks also turn crimson)
    shadowOpacity: 0.55,        // the soft dark blob under the hand
  },

  // ---------- Webcam mode (hand tracking) ----------
  webcam: {
    // Where the hand-tracking program and its trained model are downloaded from.
    wasmUrl: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm',
    modelUrl: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
    videoWidth: 640,            // camera resolution asked for (smaller = faster)
    videoHeight: 480,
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

    // OPEN PALM HELD STILL → nurture / shield
    stillSpeed: 5,              // hand counts as "still" below this speed
    stillTime: 0.35,            // seconds the open palm must be still
    moveBreakSpeed: 18,         // moving faster than this ends nurture / shield

    // TRACKING LOST
    lostGraceSeconds: 0.3,      // brief dropouts (motion blur) are ignored
    lostMessageSeconds: 1.5,    // after this long, tell the player
    poseFadeSpeed: 3,           // how quickly a lost hand relaxes to open

    previewOnStart: true,       // show the small camera preview at first (C toggles)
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
    fogDensity: 0.0042,         // higher = thicker fog (the land fades out sooner)
    riftLight: 1.1,             // warm side light from the burning sky (lights ridges and ruins)
    ashCount: 1500,             // falling ash particles (performance cap)
    bloomStrength: 0.75,
    bloomRadius: 0.55,
    bloomThreshold: 0.82,
    exposure: 1.1,
    shadowMapSize: 2048,
    maxPixelRatio: 1.75,        // lower this if the game runs slowly
  },
};
