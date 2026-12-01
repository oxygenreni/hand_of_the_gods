// =============================================================
// rules.js — ALL the game rules. NO rendering code.
//
// Two entry points:
//   applyEvent(gameState, event) — a god does something
//   tick(gameState, dt)          — time passes (belief, drains, rebuilding)
//
// Both change the game state and return a list of RESULTS describing
// what happened (e.g. "a strike ruined these buildings"). Effects,
// sounds and the UI react to those results; they never change the
// state themselves. This file (and the /shared folder it lives in) runs
// unchanged in the browser AND, in Phase 2, on the multiplayer server.
//
// The rules themselves are split by topic into the rules/ folder:
//   rules/common.js   helpers, prices, cooldowns, "ruin this circle"
//   rules/strike.js   strike + shield (and the perfect block)
//   rules/cityCare.js nurture, shrine regrowth, city growth
//   rules/rocks.js    grabbing and throwing rocks (with aim assist)
//   rules/fire.js     fireballs and spreading fire
//   rules/storm.js    the Comet Storm
//
// Events (from the spec):
//   { type: "chargeStart",  playerId, targetX, targetZ }
//   { type: "chargeCancel", playerId }
//   { type: "annihilate",   playerId, x, z, radius }
//   { type: "shield",       playerId, active }   (active:true raises a short shield burst)
//   { type: "nurture",      playerId, x, z, active }
//   { type: "grab",         playerId, x, z }            (pick up a rock under the hand)
//   { type: "throw",        playerId, x, z, vx, vz }    (let go: the rock keeps the hand's speed)
//   { type: "stormStart",   playerId, targetX, targetZ } (start summoning a Comet Storm)
//   { type: "stormCancel",  playerId }
//   { type: "storm",        playerId, x, z }             (unleash it where the hand is)
//
// Winning: the god with the most WORSHIPPERS (living people) when time
// runs out wins (see round.js). Belief is what you spend on miracles.
// =============================================================

import { beliefPerSecond, updatePopulation, earn } from './belief.js';
import { getPlayer } from './rules/common.js';
import { chargeStart, chargeCancel, annihilate, setShield, updateShield } from './rules/strike.js';
import { setNurture, updateNurture, shrineRegrowth, cityGrowth } from './rules/cityCare.js';
import { grabRock, throwRock, updateRocks } from './rules/rocks.js';
import { updateFires } from './rules/fire.js';
import { stormStart, stormCancel, unleashStorm, updateStorms } from './rules/storm.js';

// Helpers other files read (the UI, effects, powers and the AI god).
// Re-exported here so everyone can keep importing from rules.js.
export {
  isBroken, inFinalPhase, costFactor, powerSettings, cityAt,
  chargeProgress, shieldCooldownLeft, stormProgress, stormCooldownLeft,
} from './rules/common.js';
export { rockUnder, launchVelocity, rockSpeedFor, aimedLaunch, predictRockLanding } from './rules/rocks.js';

// ---------- A god does something ----------

export function applyEvent(state, event) {
  if (!event || state.phase !== 'playing') return [];
  const player = getPlayer(state, event.playerId);
  const powers = state.powers[event.playerId];
  // A god who left the room mid-round can't do anything any more.
  if (!player || !powers || player.gone) return [];

  switch (event.type) {
    case 'chargeStart':  return chargeStart(state, player, powers, event);
    case 'chargeCancel': return chargeCancel(state, player, powers);
    case 'annihilate':   return annihilate(state, player, powers, event);
    case 'shield':       return setShield(state, player, powers, event);
    case 'nurture':      return setNurture(state, player, powers, event);
    case 'grab':         return grabRock(state, player, powers, event);
    case 'throw':        return throwRock(state, player, powers, event);
    case 'stormStart':   return stormStart(state, player, powers, event);
    case 'stormCancel':  return stormCancel(state, player, powers);
    case 'storm':        return unleashStorm(state, player, powers, event);
    default:             return [];
  }
}

// ---------- Time passing ----------

export function tick(state, dt) {
  if (state.phase !== 'playing') return [];
  state.time += dt;
  const results = [];

  for (const player of state.players) {
    if (player.gone) continue; // left the room mid-round: their city lies in ash
    const city = state.cities[player.id];
    const powers = state.powers[player.id];

    // Worshippers return, belief flows in.
    updatePopulation(city, dt);
    earn(player, beliefPerSecond(city) * dt);

    updateShield(state, player, powers, results);            // shield bursts end by themselves
    updateNurture(city, player, powers, dt, results);        // the resting palm rebuilds
    shrineRegrowth(city, player, dt, results);               // a ruined city is never eliminated
    cityGrowth(state, city, player, dt, results);            // a healthy city builds on empty lots
    updateFires(state, city, powers, results);               // fire spreads and burns down
  }

  updateRocks(state, dt, results);
  updateStorms(state, results);
  return results;
}
