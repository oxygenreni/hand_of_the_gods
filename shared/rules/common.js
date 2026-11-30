// =============================================================
// rules/common.js — small helpers that every rule file uses:
// finding players and cities, building states, prices, and the
// "ruin everything in this circle" function shared by strikes,
// rocks and comets. NO rendering code.
// =============================================================

import { CONFIG, cityOuterRadius } from '../config.js';

export function getPlayer(state, id) {
  return state.players.find((p) => p.id === id);
}

// Events come from players (and in Phase 2, over the internet), so every
// number in them is checked before it is used.
export function isNumber(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

// ---------- Building states ----------

// An empty lot (state "unbuilt") is not a building yet: rules ignore it.
export function isBuilt(b) {
  return b.state !== 'unbuilt';
}
// Damaged, ruined or rebuilding (but not an empty lot).
export function isBroken(b) {
  return b.state !== 'intact' && b.state !== 'unbuilt';
}
// Still standing (so it can burn).
export function isStanding(b) {
  return b.state === 'intact' || b.state === 'damaged' || b.state === 'rebuilding';
}

// ---------- Prices and per-player settings ----------

// THE LAST RITES: in the final seconds of a round every miracle is cheaper.
export function inFinalPhase(state) {
  return !!state.round && state.phase === 'playing' && state.round.timeLeft <= CONFIG.round.finalSeconds;
}
export function costFactor(state) {
  return inFinalPhase(state) ? CONFIG.round.finalCostFactor : 1;
}

// Strike radius and charge time can differ for webcam players (balance).
export function powerSettings(player) {
  const p = CONFIG.powers;
  const cam = player && player.inputMode === 'webcam' ? p.webcam : {};
  return {
    strikeRadius: cam.strikeRadius ?? p.strikeRadius,
    chargeTime: cam.chargeTime ?? p.chargeTime,
  };
}

// The city (if any) under a world position (its growth ring counts too).
export function cityAt(state, x, z) {
  const reach = cityOuterRadius() + CONFIG.powers.targetMargin;
  for (const city of Object.values(state.cities)) {
    if (Math.hypot(x - city.centerX, z - city.centerZ) < reach) return city;
  }
  return null;
}

// ---------- Progress and cooldowns (read by the UI, effects and AI) ----------

// 0..1: how far along a player's charge is.
export function chargeProgress(state, playerId) {
  const charge = state.powers[playerId]?.charge;
  if (!charge) return 0;
  const player = getPlayer(state, playerId);
  return Math.min(1, (state.time - charge.startTime) / powerSettings(player).chargeTime);
}

// Seconds until a player's shield can be raised again (0 = ready).
export function shieldCooldownLeft(state, playerId) {
  const powers = state.powers[playerId];
  if (!powers || powers.shield) return 0;
  return Math.max(0, powers.shieldReadyAt - state.time);
}

// 0..1: how far along a player's Comet Storm summoning is.
export function stormProgress(state, playerId) {
  const storm = state.powers[playerId]?.storm;
  if (!storm) return 0;
  return Math.min(1, (state.time - storm.startTime) / CONFIG.storm.chargeTime);
}

// Seconds until a player can summon a Comet Storm again (0 = ready).
export function stormCooldownLeft(state, playerId) {
  const powers = state.powers[playerId];
  if (!powers) return 0;
  return Math.max(0, powers.stormReadyAt - state.time);
}

// ---------- Damage and rebuilding ----------

// Ruins buildings near (x, z), damages those a little further out, and
// kills worshippers. Fills result.ruined / result.damaged with building ids.
// (Empty lots are skipped. Any hit makes the city pause its growth.)
export function ruinArea(state, city, x, z, radius, result) {
  const outer = radius * CONFIG.powers.damageRadiusFactor;
  for (const b of city.buildings) {
    if (!isBuilt(b)) continue;
    const d = Math.hypot(b.x - x, b.z - z);
    if (d < radius) {
      if (b.state !== 'ruined') {
        ruinBuilding(b);
        result.ruined.push(b.id);
      }
    } else if (d < outer && b.state === 'intact') {
      b.state = 'damaged';
      b.progress = 0;
      result.damaged.push(b.id);
    }
  }
  city.population = Math.max(0, city.population - result.ruined.length * CONFIG.powers.peopleLostPerRuin);
  if (result.ruined.length || result.damaged.length) city.lastHitAt = state.time;
}

export function ruinBuilding(b) {
  b.state = 'ruined';
  b.progress = 0;
  b.fire = null;
  b.growing = false;
}

// Advances a rebuilding building; announces it when it's whole again
// ('rebuilt', or 'grown' for a new building on an empty lot).
export function growBuilding(b, amount, player, results, type = 'rebuilt') {
  b.progress = Math.min(1, b.progress + amount);
  if (b.progress >= 1) {
    b.state = 'intact';
    b.progress = 1;
    results.push({ type, playerId: player.id, buildingId: b.id, x: b.x, z: b.z });
  }
}

// Lowers a shield and starts its cooldown (used by strikes AND comets).
export function dropShield(state, powers) {
  powers.shield = false;
  powers.shieldReadyAt = state.time + CONFIG.powers.shieldCooldown;
}
