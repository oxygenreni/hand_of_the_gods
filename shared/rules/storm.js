// =============================================================
// rules/storm.js — the COMET STORM (the ultimate miracle):
// summoning it, unleashing it, and each comet that falls.
// =============================================================

import { CONFIG, cityOuterRadius } from '../config.js';
import { spend, drain, canAfford } from '../belief.js';
import {
  getPlayer, isNumber, cityAt, costFactor, stormProgress, ruinArea, dropShield,
} from './common.js';

export function stormStart(state, player, powers, event) {
  if (powers.storm || powers.charge || powers.holding) return [];
  if (!isNumber(event.targetX) || !isNumber(event.targetZ)) return [];
  const target = cityAt(state, event.targetX, event.targetZ);
  if (target && target.playerId === player.id) {
    return [{ type: 'powerFailed', playerId: player.id, power: 'storm', reason: 'ownCity' }];
  }
  if (state.time < powers.stormReadyAt) {
    return [{ type: 'powerFailed', playerId: player.id, power: 'storm', reason: 'stormCooldown' }];
  }
  const cost = CONFIG.storm.cost * costFactor(state);
  if (!canAfford(player, cost)) {
    return [{ type: 'powerFailed', playerId: player.id, power: 'storm', reason: 'noBelief' }];
  }
  powers.storm = { startTime: state.time, targetId: target ? target.playerId : null, cost };
  return [{ type: 'stormCharging', playerId: player.id, targetId: powers.storm.targetId }];
}

export function stormCancel(state, player, powers) {
  if (!powers.storm) return [];
  drain(player, powers.storm.cost * CONFIG.powers.fizzleCost);
  powers.storm = null;
  return [{ type: 'stormFizzle', playerId: player.id }];
}

export function unleashStorm(state, player, powers, event) {
  if (!powers.storm) return [];
  if (!isNumber(event.x) || !isNumber(event.z)) return stormCancel(state, player, powers);
  if (stormProgress(state, player.id) < 0.98) return stormCancel(state, player, powers);
  const target = cityAt(state, event.x, event.z);
  if (target && target.playerId === player.id) {
    powers.storm = null;
    return [
      { type: 'stormFizzle', playerId: player.id },
      { type: 'powerFailed', playerId: player.id, power: 'storm', reason: 'ownCity' },
    ];
  }
  powers.storm = null;
  const S = CONFIG.storm;
  if (!spend(player, S.cost * costFactor(state))) {
    return [
      { type: 'stormFizzle', playerId: player.id },
      { type: 'powerFailed', playerId: player.id, power: 'storm', reason: 'noBelief' },
    ];
  }
  powers.stormReadyAt = state.time + S.cooldown;
  state.storms.push({
    playerId: player.id, targetId: target ? target.playerId : null,
    x: event.x, z: event.z, left: S.comets, nextAt: state.time, interval: S.seconds / S.comets,
  });
  return [{ type: 'stormUnleashed', playerId: player.id, targetId: target ? target.playerId : null, x: event.x, z: event.z, radius: S.radius }];
}

// Every frame: storms drop their comets one by one; each comet lands a moment later.
export function updateStorms(state, results) {
  const S = CONFIG.storm;
  for (const storm of state.storms) {
    while (storm.left > 0 && state.time >= storm.nextAt) {
      // A random spot in the storm's circle (spread evenly over its area).
      const a = Math.random() * Math.PI * 2;
      const d = Math.sqrt(Math.random()) * S.radius;
      const comet = {
        id: `comet${state.cometCount = (state.cometCount || 0) + 1}`,
        playerId: storm.playerId,
        x: storm.x + Math.cos(a) * d, z: storm.z + Math.sin(a) * d,
        impactAt: storm.nextAt + S.fallSeconds,
      };
      state.comets.push(comet);
      results.push({ type: 'cometFalling', cometId: comet.id, playerId: comet.playerId, x: comet.x, z: comet.z, fall: S.fallSeconds });
      storm.left--;
      storm.nextAt += storm.interval;
    }
  }
  state.storms = state.storms.filter((s) => s.left > 0);

  const landed = state.comets.filter((c) => state.time >= c.impactAt);
  if (!landed.length) return;
  state.comets = state.comets.filter((c) => state.time < c.impactAt);
  for (const comet of landed) results.push(...cometImpact(state, comet));
}

// One comet lands. A shield stops it but loses a little belief for each;
// a shield that can't pay shatters (and the rest of the storm gets through).
function cometImpact(state, comet) {
  const S = CONFIG.storm;
  const city = cityAt(state, comet.x, comet.z);
  const inCity = city && Math.hypot(comet.x - city.centerX, comet.z - city.centerZ) < cityOuterRadius() + 1;
  const rival = inCity && city.playerId !== comet.playerId;
  const result = {
    type: 'cometImpact', cometId: comet.id, playerId: comet.playerId, targetId: rival ? city.playerId : null,
    x: comet.x, z: comet.z, radius: S.cometRadius, blocked: false, shieldBroken: false, ruined: [], damaged: [],
  };
  if (!rival) return [result]; // fell on empty land (or harmlessly on its summoner's city)

  const defenderPowers = state.powers[city.playerId];
  if (defenderPowers.shield) {
    if (drain(getPlayer(state, city.playerId), S.hitCost)) {
      result.blocked = true;
      return [result];
    }
    dropShield(state, defenderPowers);
    result.shieldBroken = true;
  }
  ruinArea(state, city, comet.x, comet.z, S.cometRadius, result);
  if (result.shieldBroken) return [result, { type: 'shieldOff', playerId: city.playerId }];
  return [result];
}
