// =============================================================
// rules/strike.js — the duel at the heart of the game:
// charging and releasing a STRIKE, and the SHIELD that blocks it
// (including the PERFECT block that hurls the strike back).
// =============================================================

import { CONFIG } from '../config.js';
import { spend, drain, canAfford } from '../belief.js';
import {
  getPlayer, isNumber, cityAt, costFactor, powerSettings, chargeProgress, ruinArea, dropShield,
} from './common.js';

// ---------- Strike ----------

export function chargeStart(state, player, powers, event) {
  if (powers.charge || powers.storm || powers.holding) return [];
  if (!isNumber(event.targetX) || !isNumber(event.targetZ)) return [];
  const target = cityAt(state, event.targetX, event.targetZ);
  // You can't strike your own city.
  if (target && target.playerId === player.id) {
    return [{ type: 'powerFailed', playerId: player.id, power: 'strike', reason: 'ownCity' }];
  }
  // You must be able to afford the strike to start charging, but it is
  // only PAID when it's released (an early release costs a fraction).
  const cost = CONFIG.powers.strikeCost * costFactor(state);
  if (!canAfford(player, cost)) {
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

export function chargeCancel(state, player, powers) {
  if (!powers.charge) return [];
  // Released too early: the charge fizzles and a fraction of the cost is lost.
  drain(player, powers.charge.cost * CONFIG.powers.fizzleCost);
  powers.charge = null;
  return [{ type: 'fizzle', playerId: player.id }];
}

export function annihilate(state, player, powers, event) {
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
  // Now the strike is paid for (at today's price: the last rites may have begun).
  const cost = CONFIG.powers.strikeCost * costFactor(state);
  powers.charge = null;
  if (!spend(player, cost)) {
    return [
      { type: 'fizzle', playerId: player.id },
      { type: 'powerFailed', playerId: player.id, power: 'strike', reason: 'noBelief' },
    ];
  }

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
  const p = CONFIG.powers;

  if (defenderPowers.shield) {
    // PERFECT block: the shield went up just before the impact. It costs
    // nothing, and a smaller strike is thrown back at the attacker's city.
    if (state.time - defenderPowers.shieldRaisedAt <= p.perfectBlockWindow) {
      result.blocked = true;
      result.perfect = true;
      return [result, ...reflectStrike(state, defender, player)];
    }
    // Ordinary block: the shield absorbs it, but the defender pays.
    if (drain(defender, p.shieldHitCost)) {
      result.blocked = true;
      return [result];
    }
    // Couldn't pay: the shield shatters and the strike goes through.
    dropShield(state, defenderPowers);
    result.shieldBroken = true;
  }

  ruinArea(state, target, event.x, event.z, radius, result);
  // A shattered shield is switched off, so its sound and visuals stop too.
  if (result.shieldBroken) return [result, { type: 'shieldOff', playerId: target.playerId }];
  return [result];
}

// A perfect block hurls a smaller strike back onto one of the attacker's
// standing buildings. It is free, and it is reported as a normal 'strike'
// result (with reflected: true), so the effects and sounds just work.
function reflectStrike(state, defender, attacker) {
  const city = state.cities[attacker.id];
  if (!city) return [];
  const standing = city.buildings.filter((b) => b.state === 'intact');
  const spot = standing.length
    ? standing[Math.floor(Math.random() * standing.length)]
    : { x: city.centerX, z: city.centerZ };
  const result = {
    type: 'strike', playerId: defender.id, targetId: attacker.id,
    x: spot.x, z: spot.z, radius: CONFIG.powers.reflectRadius,
    blocked: false, shieldBroken: false, reflected: true, ruined: [], damaged: [],
  };
  if (state.powers[attacker.id].shield) {
    result.blocked = true; // the attacker's own shield catches it
    return [result];
  }
  ruinArea(state, city, spot.x, spot.z, result.radius, result);
  return [result];
}

// ---------- Shield ----------

// The shield is a short burst: { active: true } raises it for
// `shieldSeconds`; it drops by itself and then needs `shieldCooldown`.
// ({ active: false } is ignored: you can't lower it early.)
export function setShield(state, player, powers, event) {
  if (!event.active || powers.shield) return [];
  const p = CONFIG.powers;
  if (state.time < powers.shieldReadyAt) {
    return [{ type: 'powerFailed', playerId: player.id, power: 'shield', reason: 'cooldown' }];
  }
  if (!spend(player, p.shieldCost * costFactor(state))) {
    return [{ type: 'powerFailed', playerId: player.id, power: 'shield', reason: 'noBelief' }];
  }
  powers.shield = true;
  powers.shieldRaisedAt = state.time;
  powers.shieldUntil = state.time + p.shieldSeconds;
  return [{ type: 'shieldOn', playerId: player.id }];
}

// Every frame: the shield burst ends by itself, then cools down.
export function updateShield(state, player, powers, results) {
  if (powers.shield && state.time >= powers.shieldUntil) {
    dropShield(state, powers);
    results.push({ type: 'shieldOff', playerId: player.id });
  }
}
