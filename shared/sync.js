// =============================================================
// sync.js — packs the game state into small messages (server) and
// unpacks them again (browser). Used by online play only.
//
// The idea: the city LAYOUT (where every building stands, where the
// rocks start) is generated from a seed, so the server only sends the
// seed and the player list once per round ("world"). After that it only
// sends what CHANGES: belief, powers, rocks, and each building's state.
//
// Buildings are packed into a short text, 2 letters per building:
//   letter 1 = state   i intact · d damaged · r ruined · b rebuilding · u unbuilt
//              (UPPERCASE = on fire)
//   letter 2 = rebuild progress, 0..63 written with the letters below
// A city's text is only sent again when it has changed.
//
// Pure logic, no drawing code.
// =============================================================

import { createGameState } from './gameState.js';

const STATE_LETTERS = { intact: 'i', damaged: 'd', ruined: 'r', rebuilding: 'b', unbuilt: 'u' };
const LETTER_STATES = { i: 'intact', d: 'damaged', r: 'ruined', b: 'rebuilding', u: 'unbuilt' };
const PROGRESS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'; // 64 steps
const GESTURES = ['open', 'fist', 'point', 'two', 'cupped', 'palmDown'];

// Rounds a number to 3 decimals (fewer characters to send).
export function round3(v) {
  return Math.round(v * 1000) / 1000;
}

// For JSON.stringify: rounds every number in a message.
export function roundNumbers(key, value) {
  return typeof value === 'number' ? round3(value) : value;
}

// ---------- Buildings ----------

function packBuildings(city) {
  let text = '';
  for (const b of city.buildings) {
    const letter = STATE_LETTERS[b.state] || 'i';
    text += b.fire ? letter.toUpperCase() : letter;
    text += PROGRESS[Math.max(0, Math.min(63, Math.round(b.progress * 63)))];
  }
  return text;
}

function unpackBuildings(city, text) {
  const n = Math.min(city.buildings.length, text.length / 2);
  for (let i = 0; i < n; i++) {
    const b = city.buildings[i];
    const letter = text[i * 2];
    b.state = LETTER_STATES[letter.toLowerCase()] || 'intact';
    b.progress = Math.max(0, PROGRESS.indexOf(text[i * 2 + 1])) / 63;
    const burning = letter !== letter.toLowerCase();
    // The browser only needs to know THAT it burns (the server keeps the timers).
    b.fire = burning ? (b.fire || { until: Infinity, gen: 0, nextSpread: Infinity }) : null;
  }
}

// ---------- The world (once per round) ----------

// Who plays and which seed made the layout. Enough to rebuild every
// city and rock exactly as the server has them.
export function packWorld(state) {
  return {
    seed: state.seed,
    players: state.players.map((p) => ({
      id: p.id, name: p.name, color: p.color, slot: p.slot, isAI: !!p.isAI, inputMode: p.inputMode || null,
    })),
  };
}

// Browser: a fresh game state from a packed world. `myId` marks your own god.
export function unpackWorld(world, myId) {
  const players = world.players.map((p) => ({
    ...p, belief: 0, isLocal: p.id === myId, gone: false,
  }));
  const state = createGameState({ players, seed: world.seed });
  state.round = { number: 1, timeLeft: 0 };
  return state;
}

// ---------- Snapshots (many times a second) ----------

// `sent` remembers each city's last building text (per room), so
// unchanged cities are skipped. Pass `full = true` for a newcomer.
export function packSnapshot(state, sent, full = false) {
  const snap = {
    time: state.time,
    phase: state.phase,
    round: state.round,
    p: state.players.map((p) => [p.id, p.belief, p.inputMode || null, p.gone ? 1 : 0]),
    pw: state.powers,
    c: {},
    b: {},
    rk: (state.rocks || []).map((r) => [
      r.id, r.state, r.x, r.y, r.z, r.vx, r.vy, r.vz, r.heldBy, r.thrownBy, r.fire ? 1 : 0, r.heldSince,
    ]),
    st: state.storms,
    cm: state.comets,
  };
  for (const [id, city] of Object.entries(state.cities)) {
    snap.c[id] = [city.population, city.maxPopulation];
    const text = packBuildings(city);
    if (full || sent.get(id) !== text) {
      snap.b[id] = text;
      sent.set(id, text);
    }
  }
  return snap;
}

// Browser: copies a snapshot into the local game state (which everything
// else then simply READS, exactly like in single-player).
export function applySnapshot(state, snap) {
  state.phase = snap.phase;
  state.round = snap.round;
  for (const [id, belief, inputMode, gone] of snap.p) {
    const player = state.players.find((p) => p.id === id);
    if (!player) continue;
    player.belief = belief;
    player.inputMode = inputMode;
    player.gone = !!gone;
  }
  for (const [id, powers] of Object.entries(snap.pw)) {
    if (state.powers[id]) state.powers[id] = powers;
  }
  for (const [id, [population, maxPopulation]] of Object.entries(snap.c)) {
    const city = state.cities[id];
    if (!city) continue;
    city.population = population;
    city.maxPopulation = maxPopulation;
  }
  for (const [id, text] of Object.entries(snap.b)) {
    if (state.cities[id]) unpackBuildings(state.cities[id], text);
  }
  for (const [id, s, x, y, z, vx, vy, vz, heldBy, thrownBy, fire, heldSince] of snap.rk) {
    const rock = state.rocks.find((r) => r.id === id);
    if (!rock) continue;
    Object.assign(rock, { state: s, x, y, z, vx, vy, vz, heldBy, thrownBy, fire: !!fire, heldSince });
  }
  state.storms = snap.st || [];
  state.comets = snap.cm || [];
}

// ---------- Hands ----------

// Hand data → a compact message: [x, z, gesture, left?, ...63 landmark numbers].
export function packHand(hand) {
  const out = [round3(hand.worldX), round3(hand.worldZ), Math.max(0, GESTURES.indexOf(hand.gesture)), hand.handedness === 'left' ? 1 : 0];
  for (const point of hand.landmarks) out.push(round3(point[0]), round3(point[1]), round3(point[2]));
  return out;
}

// Checks a hand message from a player (the server never trusts it blindly).
export function validHand(data) {
  return Array.isArray(data) && data.length === 4 + 63 &&
    data.every((v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1000);
}

export function unpackHand(playerId, data) {
  const landmarks = [];
  for (let i = 0; i < 21; i++) landmarks.push([data[4 + i * 3], data[5 + i * 3], data[6 + i * 3]]);
  return {
    playerId,
    worldX: data[0],
    worldZ: data[1],
    gesture: GESTURES[data[2]] || 'open',
    handedness: data[3] ? 'left' : 'right',
    landmarks,
  };
}
