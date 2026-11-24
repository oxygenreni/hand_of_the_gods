// =============================================================
// gameState.js — creates and holds the game state.
//
// IMPORTANT: this file contains NO rendering code (no three.js).
// It only builds plain data: players, where cities sit, and where
// every building stands. Rendering code READS this data.
// This lets the same file run on a server in Phase 2.
// =============================================================

import { CONFIG, cityOuterRadius } from './config.js';
import { populationCapacity } from './belief.js';

// A tiny "seeded" random number generator.
// The same seed always produces the same sequence of numbers, so a
// city generated from seed 1234 always looks the same.
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function random() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randomSeed() {
  return Math.floor(Math.random() * 1e9);
}

// ---------- Players ----------

// Player format (from the spec):
// { id, name, color, slot, belief, isLocal, isAI, inputMode }
export function createPlayer({ id, name, slot, isLocal = false, isAI = false, inputMode = null }) {
  const colors = CONFIG.players.colors;
  return {
    id,
    name,
    color: colors[slot % colors.length],
    slot,
    belief: CONFIG.belief.start,
    isLocal,
    isAI,
    inputMode,
  };
}

// ---------- City layout ----------

// Places 2, 3 or 4 cities evenly around the abyss.
// 2 = facing each other, 3 = triangle, 4 = square.
export function computeCityLayout(playerCount) {
  const ring = CONFIG.world.cityRingRadius;
  const radius = ring[playerCount] ?? ring[2];
  const layout = [];
  for (let slot = 0; slot < playerCount; slot++) {
    const angle = Math.PI / 2 + (slot * Math.PI * 2) / playerCount;
    layout.push({
      slot,
      angle,
      x: Math.cos(angle) * radius,
      z: Math.sin(angle) * radius,
    });
  }
  return layout;
}

// Smallest difference between two angles (handles wrap-around).
function angleDiff(a, b) {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return Math.abs(d);
}

// Generates the buildings of one city.
// Buildings avoid the shrine plaza, the ring road and the radial streets,
// so the inhabitants have streets to walk along.
//
// After the city itself, a ring of EMPTY LOTS is planned just outside its
// edge (state "unbuilt": invisible, and ignored by every rule). A healthy
// city slowly builds on them (see cityGrowth in rules.js).
export function generateCityBuildings(random, playerId, centerX, centerZ) {
  const c = CONFIG.city;
  const cityRadius = CONFIG.world.cityRadius;
  const target = Math.floor(c.minBuildings + random() * (c.maxBuildings - c.minBuildings + 1));
  const buildings = [];
  placeBuildings(buildings, random, playerId, centerX, centerZ,
    { rMin: c.shrineClearRadius, rMax: cityRadius, count: target, unbuilt: false });
  placeBuildings(buildings, random, playerId, centerX, centerZ,
    { rMin: cityRadius + 0.6, rMax: cityOuterRadius() - 0.3, count: c.growthLots, unbuilt: true });
  return buildings;
}

// Places up to `count` buildings between radius rMin and rMax.
function placeBuildings(buildings, random, playerId, centerX, centerZ, { rMin, rMax, count, unbuilt }) {
  const c = CONFIG.city;
  const cityRadius = CONFIG.world.cityRadius;
  const streetAngles = [];
  for (let i = 0; i < c.radialStreets; i++) streetAngles.push((i / c.radialStreets) * Math.PI * 2);
  const start = buildings.length;

  for (let attempt = 0; attempt < 4000 && buildings.length - start < count; attempt++) {
    // Random point in the ring, spread evenly over the area.
    const r = Math.sqrt(random() * (rMax * rMax - rMin * rMin) + rMin * rMin);
    const theta = random() * Math.PI * 2;
    const lx = Math.cos(theta) * r;
    const lz = Math.sin(theta) * r;

    // Pick a building type. Spires cluster near the shrine, blocks further out.
    const closeness = Math.max(0, 1 - r / cityRadius); // 1 = near center, 0 = edge (and beyond)
    const roll = random();
    let type;
    if (unbuilt) type = roll < 0.35 ? 'tower' : 'block'; // the outskirts are low
    else if (roll < 0.1 + closeness * 0.2) type = 'spire';
    else if (roll < 0.5 + closeness * 0.15) type = 'tower';
    else type = 'block';

    let w, d, h;
    // Taller near the shrine. Max heights stay below the hovering hand.
    const heightBoost = 0.7 + closeness * 0.7;
    if (type === 'spire') {
      w = 0.9 + random() * 0.7;
      d = w;
      h = (5.5 + random() * 5) * heightBoost;
    } else if (type === 'tower') {
      w = 1.3 + random() * 1.0;
      d = 1.3 + random() * 1.0;
      h = (3.5 + random() * 5) * heightBoost;
    } else {
      w = 1.6 + random() * 1.6;
      d = 1.5 + random() * 1.5;
      h = (1.4 + random() * 3) * heightBoost;
    }
    const half = Math.max(w, d) * 0.55;

    // Keep the ring road clear.
    if (Math.abs(r - c.ringRoadRadius) < c.ringRoadHalfWidth + half) continue;
    // Keep the radial streets clear (distance measured along the arc).
    let onStreet = false;
    for (const sa of streetAngles) {
      if (angleDiff(theta, sa) * r < c.streetHalfWidth + half) { onStreet = true; break; }
    }
    if (onStreet) continue;
    // Don't overlap other buildings.
    let overlaps = false;
    for (const b of buildings) {
      const minDist = (half + b.half) * 0.95;
      if ((b.lx - lx) ** 2 + (b.lz - lz) ** 2 < minDist * minDist) { overlaps = true; break; }
    }
    if (overlaps) continue;

    buildings.push({
      // --- gameplay state (spec format) ---
      id: `${playerId}-b${buildings.length}`,
      state: unbuilt ? 'unbuilt' : 'intact', // "intact" | "damaged" | "ruined" | "rebuilding" | "unbuilt"
      progress: unbuilt ? 0 : 1,             // 0..1, used while rebuilding
      fire: null,      // { until, gen, nextSpread } while burning
      growing: false,  // true while a new building rises on an empty lot
      // --- layout (fixed for the whole round) ---
      type,
      lx, lz,                       // position relative to the city center
      x: centerX + lx, z: centerZ + lz, // position in the world
      w, d, h, half,
      rot: -theta + (random() - 0.5) * 0.25, // face the shrine, slightly jittered
      variant: random(),            // random number for visual variety
    });
  }
}

// ---------- Rocks ----------

// A random spot in the fields just outside a city, on the side away
// from the abyss (so each god has a few rocks within easy reach).
export function rockSpot(city, random = Math.random) {
  const R = cityOuterRadius();
  const angle = city.angle + (random() - 0.5) * 4.2; // ±120° around "outward"
  const distance = R + 3 + random() * 4;
  return { x: city.centerX + Math.cos(angle) * distance, z: city.centerZ + Math.sin(angle) * distance };
}

// Rock format:
// { id, homeId, state: "ground"|"held"|"flying"|"gone", x, y, z, vx, vy, vz,
//   heldBy, thrownBy, respawnAt }
function createRocks(random, cities) {
  const rocks = [];
  for (const city of Object.values(cities)) {
    for (let i = 0; i < CONFIG.rocks.perCity; i++) {
      const spot = rockSpot(city, random);
      rocks.push({
        id: `${city.playerId}-rock${i}`, homeId: city.playerId, state: 'ground',
        x: spot.x, y: 0, z: spot.z, vx: 0, vy: 0, vz: 0,
        heldBy: null, thrownBy: null, respawnAt: 0,
        heldSince: 0, fire: false, // a rock held long enough catches fire
      });
    }
  }
  return rocks;
}

// ---------- The full game state ----------

export function createGameState({ players, seed = randomSeed() }) {
  const random = mulberry32(seed);
  const layout = computeCityLayout(players.length);
  const cities = {};
  const powers = {};
  for (const player of players) {
    const spot = layout[player.slot];
    const city = {
      playerId: player.id,
      centerX: spot.x,
      centerZ: spot.z,
      angle: spot.angle,
      shrine: { x: spot.x, z: spot.z },
      buildings: generateCityBuildings(random, player.id, spot.x, spot.z),
      population: 0,
      lastHitAt: -1000,   // when it was last damaged (growth waits for calm)
      nextGrowthAt: CONFIG.city.growthInterval,
    };
    city.population = populationCapacity(city); // every home starts full
    city.maxPopulation = city.population;
    cities[player.id] = city;

    // What each god is doing right now.
    powers[player.id] = {
      holding: null,      // id of the rock in this god's hand
      storm: null,        // { startTime, targetId, cost } while summoning a Comet Storm
      stormReadyAt: CONFIG.storm.firstReadyAt, // when a storm can be summoned
      charge: null,   // { targetId, targetX, targetZ, startTime, cost } while charging
      shield: false,      // shield dome up?
      shieldRaisedAt: 0,  // when it went up (for the perfect block)
      shieldUntil: 0,     // when it drops by itself
      shieldReadyAt: 0,   // when it can be raised again (cooldown)
      nurture: null,      // { x, z, dry } while nurturing
    };
  }
  return {
    seed,
    players,
    layout,
    cities,
    powers,
    rocks: createRocks(random, cities),
    storms: [],   // Comet Storms raining down: { playerId, targetId, x, z, left, nextAt, interval }
    comets: [],   // single comets in the air: { id, playerId, x, z, impactAt }
    phase: 'playing',
    time: 0, // seconds since the round began (advanced by rules.tick)
  };
}

// Single-player is always 2 cities: you and the AI god.
export function createSinglePlayerState(seed) {
  const players = [
    createPlayer({ id: 'p0', name: CONFIG.players.localName, slot: 0, isLocal: true, inputMode: 'mouse' }),
    createPlayer({ id: 'ai', name: CONFIG.players.aiName, slot: 1, isAI: true }),
  ];
  return createGameState({ players, seed });
}

export function getLocalPlayer(gameState) {
  return gameState.players.find((p) => p.isLocal) ?? gameState.players[0];
}
