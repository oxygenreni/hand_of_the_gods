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
// state themselves. In Phase 2 this exact file runs on the server.
//
// Events (from the spec):
//   { type: "chargeStart",  playerId, targetX, targetZ }
//   { type: "chargeCancel", playerId }
//   { type: "annihilate",   playerId, x, z, radius }
//   { type: "shield",       playerId, active }
//   { type: "nurture",      playerId, x, z, active }
// =============================================================

import { CONFIG } from './config.js';
import { beliefPerSecond, updatePopulation, spend, drain, earn } from './belief.js';

// ---------- Helpers ----------

function getPlayer(state, id) {
  return state.players.find((p) => p.id === id);
}

function isNumber(v) {
  return typeof v === 'number' && Number.isFinite(v);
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

// The city (if any) under a world position.
export function cityAt(state, x, z) {
  const reach = CONFIG.world.cityRadius + CONFIG.powers.targetMargin;
  for (const city of Object.values(state.cities)) {
    if (Math.hypot(x - city.centerX, z - city.centerZ) < reach) return city;
  }
  return null;
}

// 0..1: how far along a player's charge is.
export function chargeProgress(state, playerId) {
  const charge = state.powers[playerId]?.charge;
  if (!charge) return 0;
  const player = getPlayer(state, playerId);
  return Math.min(1, (state.time - charge.startTime) / powerSettings(player).chargeTime);
}

// ---------- Events ----------

export function applyEvent(state, event) {
  if (!event || state.phase !== 'playing') return [];
  const player = getPlayer(state, event.playerId);
  const powers = state.powers[event.playerId];
  if (!player || !powers) return [];

  switch (event.type) {
    case 'chargeStart':  return chargeStart(state, player, powers, event);
    case 'chargeCancel': return chargeCancel(state, player, powers);
    case 'annihilate':   return annihilate(state, player, powers, event);
    case 'shield':       return setShield(state, player, powers, event);
    case 'nurture':      return setNurture(state, player, powers, event);
    default:             return [];
  }
}

function chargeStart(state, player, powers, event) {
  if (powers.charge) return [];
  if (!isNumber(event.targetX) || !isNumber(event.targetZ)) return [];
  const target = cityAt(state, event.targetX, event.targetZ);
  // You can't strike your own city.
  if (target && target.playerId === player.id) {
    return [{ type: 'powerFailed', playerId: player.id, power: 'strike', reason: 'ownCity' }];
  }
  const cost = CONFIG.powers.strikeCost;
  if (!spend(player, cost)) {
    return [{ type: 'powerFailed', playerId: player.id, power: 'strike', reason: 'noBelief' }];
  }
  powers.charge = {
    targetId: target ? target.playerId : null,
    targetX: event.targetX,
    targetZ: event.targetZ,
    startTime: state.time,
    cost,
  };
  return [{ type: 'chargeStarted', playerId: player.id, targetId: powers.charge.targetId }];
}

function chargeCancel(state, player, powers) {
  if (!powers.charge) return [];
  // Released too early: the charge fizzles. Belief is spent (tunable refund).
  earn(player, powers.charge.cost * CONFIG.powers.fizzleRefund);
  powers.charge = null;
  return [{ type: 'fizzle', playerId: player.id }];
}

function annihilate(state, player, powers, event) {
  if (!powers.charge) return [];
  if (!isNumber(event.x) || !isNumber(event.z)) return chargeCancel(state, player, powers);
  // Not fully charged yet → fizzle. (Small tolerance for timing jitter.)
  if (chargeProgress(state, player.id) < 0.98) return chargeCancel(state, player, powers);

  const target = cityAt(state, event.x, event.z);
  if (target && target.playerId === player.id) {
    // Released over your own city: the strike refuses to fall.
    powers.charge = null;
    return [
      { type: 'fizzle', playerId: player.id },
      { type: 'powerFailed', playerId: player.id, power: 'strike', reason: 'ownCity' },
    ];
  }
  powers.charge = null;

  // The radius always comes from the rules, never from the event (no cheating).
  const radius = powerSettings(player).strikeRadius;
  const result = {
    type: 'strike', playerId: player.id, targetId: target ? target.playerId : null,
    x: event.x, z: event.z, radius,
    blocked: false, shieldBroken: false, ruined: [], damaged: [],
  };
  if (!target) return [result]; // fell on empty land

  const defender = getPlayer(state, target.playerId);
  const defenderPowers = state.powers[target.playerId];

  // A shield absorbs the strike, but costs the defender belief.
  if (defenderPowers.shield) {
    const paid = drain(defender, CONFIG.powers.shieldHitCost);
    if (paid) {
      result.blocked = true;
      return [result];
    }
    // Couldn't pay: the shield shatters and the strike goes through.
    defenderPowers.shield = false;
    result.shieldBroken = true;
  }

  // Ruin buildings near the impact, damage those a little further out.
  const outer = radius * CONFIG.powers.damageRadiusFactor;
  for (const b of target.buildings) {
    const d = Math.hypot(b.x - event.x, b.z - event.z);
    if (d < radius) {
      if (b.state !== 'ruined') {
        b.state = 'ruined';
        b.progress = 0;
        result.ruined.push(b.id);
      }
    } else if (d < outer && b.state === 'intact') {
      b.state = 'damaged';
      b.progress = 0;
      result.damaged.push(b.id);
    }
  }
  target.population = Math.max(0, target.population - result.ruined.length * CONFIG.powers.peopleLostPerRuin);
  // A shattered shield is switched off, so its sound and visuals stop too.
  if (result.shieldBroken) return [result, { type: 'shieldOff', playerId: target.playerId }];
  return [result];
}

function setShield(state, player, powers, event) {
  const active = !!event.active;
  if (active === powers.shield) return [];
  if (active && player.belief <= 0) {
    return [{ type: 'powerFailed', playerId: player.id, power: 'shield', reason: 'noBelief' }];
  }
  powers.shield = active;
  return [{ type: active ? 'shieldOn' : 'shieldOff', playerId: player.id }];
}

function setNurture(state, player, powers, event) {
  if (!event.active) {
    if (!powers.nurture) return [];
    powers.nurture = null;
    return [{ type: 'nurtureOff', playerId: player.id }];
  }
  if (!isNumber(event.x) || !isNumber(event.z)) return [];
  // Nurture works on your own city only.
  const city = cityAt(state, event.x, event.z);
  if (!city || city.playerId !== player.id) {
    const wasOn = !!powers.nurture;
    powers.nurture = null;
    return wasOn ? [{ type: 'nurtureOff', playerId: player.id }] : [];
  }
  if (!powers.nurture) {
    if (player.belief <= 0) {
      return [{ type: 'powerFailed', playerId: player.id, power: 'nurture', reason: 'noBelief' }];
    }
    powers.nurture = { x: event.x, z: event.z };
    return [{ type: 'nurtureOn', playerId: player.id }];
  }
  // Already nurturing: just follow the palm.
  powers.nurture.x = event.x;
  powers.nurture.z = event.z;
  return [];
}

// ---------- Time passing ----------

export function tick(state, dt) {
  if (state.phase !== 'playing') return [];
  state.time += dt;
  const results = [];
  const p = CONFIG.powers;

  for (const player of state.players) {
    const city = state.cities[player.id];
    const powers = state.powers[player.id];

    // Worshippers return, belief flows in.
    updatePopulation(city, dt);
    earn(player, beliefPerSecond(city) * dt);

    // The shield drains belief while it's up.
    if (powers.shield && !drain(player, p.shieldDrainPerSecond * dt)) {
      powers.shield = false;
      results.push({ type: 'shieldOff', playerId: player.id });
      results.push({ type: 'powerFailed', playerId: player.id, power: 'shield', reason: 'noBelief' });
    }

    // Nurture costs a little, and rebuilds what lies beneath the palm.
    if (powers.nurture) {
      if (!drain(player, p.nurtureCostPerSecond * dt)) {
        powers.nurture = null;
        results.push({ type: 'nurtureOff', playerId: player.id });
        results.push({ type: 'powerFailed', playerId: player.id, power: 'nurture', reason: 'noBelief' });
      } else {
        const { x, z } = powers.nurture;
        for (const b of city.buildings) {
          if (b.state === 'intact') continue;
          if (Math.hypot(b.x - x, b.z - z) > p.nurtureRadius) continue;
          if (b.state === 'ruined') { b.state = 'rebuilding'; b.progress = 0; }
          else if (b.state === 'damaged') { b.state = 'rebuilding'; b.progress = p.damagedStartProgress; }
          growBuilding(b, p.rebuildSpeed * dt, player, results);
        }
      }
    }

    // A ruined city is never eliminated: when almost nothing stands, the
    // shrine slowly regrows it, one building at a time, from the center out.
    shrineRegrowth(city, player, dt, results);
  }
  return results;
}

// Advances a rebuilding building; announces it when it's whole again.
function growBuilding(b, amount, player, results) {
  b.progress = Math.min(1, b.progress + amount);
  if (b.progress >= 1) {
    b.state = 'intact';
    b.progress = 1;
    results.push({ type: 'rebuilt', playerId: player.id, buildingId: b.id, x: b.x, z: b.z });
  }
}

function shrineRegrowth(city, player, dt, results) {
  const s = CONFIG.shrine;
  let intact = 0;
  for (const b of city.buildings) if (b.state === 'intact') intact++;
  if (intact >= city.buildings.length * s.regrowBelowIntact) return;

  // The broken building closest to the shrine.
  let nearest = null;
  let best = Infinity;
  for (const b of city.buildings) {
    if (b.state === 'intact') continue;
    const d = b.lx * b.lx + b.lz * b.lz;
    if (d < best) { best = d; nearest = b; }
  }
  if (!nearest) return;
  if (nearest.state !== 'rebuilding') {
    nearest.progress = nearest.state === 'damaged' ? CONFIG.powers.damagedStartProgress : 0;
    nearest.state = 'rebuilding';
  }
  growBuilding(nearest, s.regrowSpeed * dt, player, results);
}
