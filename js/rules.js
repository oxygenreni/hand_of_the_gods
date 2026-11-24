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
//   { type: "shield",       playerId, active }   (active:true raises a short shield burst)
//   { type: "nurture",      playerId, x, z, active }
//   { type: "grab",         playerId, x, z }            (pick up a rock under the hand)
//   { type: "throw",        playerId, x, z, vx, vz }    (let go: the rock keeps the hand's speed)
//   { type: "stormStart",   playerId, targetX, targetZ } (start summoning a Comet Storm)
//   { type: "stormCancel",  playerId }
//   { type: "storm",        playerId, x, z }             (unleash it where the hand is)
//
// Also here: fire (fireballs set buildings alight, and fire spreads),
// city growth (healthy cities build on the empty lots around them), and
// the LAST RITES (the final seconds of a round, when miracles cost less).
//
// Winning: the god with the most WORSHIPPERS (living people) when time
// runs out wins (see round.js). Belief is what you spend on miracles.
// =============================================================

import { CONFIG, cityOuterRadius } from './config.js';
import { beliefPerSecond, updatePopulation, spend, drain, earn, canAfford } from './belief.js';
import { rockSpot } from './gameState.js';

// ---------- Helpers ----------

function getPlayer(state, id) {
  return state.players.find((p) => p.id === id);
}

function isNumber(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

// An empty lot (state "unbuilt") is not a building yet: rules ignore it.
function isBuilt(b) {
  return b.state !== 'unbuilt';
}
// Damaged, ruined or rebuilding (but not an empty lot).
export function isBroken(b) {
  return b.state !== 'intact' && b.state !== 'unbuilt';
}
// Still standing (so it can burn).
function isStanding(b) {
  return b.state === 'intact' || b.state === 'damaged' || b.state === 'rebuilding';
}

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
    case 'grab':         return grabRock(state, player, powers, event);
    case 'throw':        return throwRock(state, player, powers, event);
    case 'stormStart':   return stormStart(state, player, powers, event);
    case 'stormCancel':  return stormCancel(state, player, powers);
    case 'storm':        return unleashStorm(state, player, powers, event);
    default:             return [];
  }
}

function chargeStart(state, player, powers, event) {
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

function chargeCancel(state, player, powers) {
  if (!powers.charge) return [];
  // Released too early: the charge fizzles and a fraction of the cost is lost.
  drain(player, powers.charge.cost * CONFIG.powers.fizzleCost);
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

// Ruins buildings near (x, z), damages those a little further out, and
// kills worshippers. Fills result.ruined / result.damaged with building ids.
// (Empty lots are skipped. Any hit makes the city pause its growth.)
function ruinArea(state, city, x, z, radius, result) {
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

function ruinBuilding(b) {
  b.state = 'ruined';
  b.progress = 0;
  b.fire = null;
  b.growing = false;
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

// Lowers a shield and starts its cooldown.
function dropShield(state, powers) {
  powers.shield = false;
  powers.shieldReadyAt = state.time + CONFIG.powers.shieldCooldown;
}

// The shield is a short burst: { active: true } raises it for
// `shieldSeconds`; it drops by itself and then needs `shieldCooldown`.
// ({ active: false } is ignored: you can't lower it early.)
function setShield(state, player, powers, event) {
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
    powers.nurture = { x: event.x, z: event.z, dry: false };
    return [{ type: 'nurtureOn', playerId: player.id }];
  }
  // Already nurturing: just follow the palm.
  powers.nurture.x = event.x;
  powers.nurture.z = event.z;
  return [];
}

// ---------- Rocks ----------

// The rock (if any) lying on the ground within reach below (x, z).
export function rockUnder(state, x, z) {
  let best = null;
  let bestDistance = CONFIG.rocks.grabRadius;
  for (const rock of state.rocks || []) {
    if (rock.state !== 'ground') continue;
    const d = Math.hypot(rock.x - x, rock.z - z);
    if (d < bestDistance) { best = rock; bestDistance = d; }
  }
  return best;
}

function grabRock(state, player, powers, event) {
  if (powers.holding || powers.charge || powers.storm) return [];
  if (!isNumber(event.x) || !isNumber(event.z)) return [];
  const rock = rockUnder(state, event.x, event.z);
  if (!rock) return [];
  rock.state = 'held';
  rock.heldBy = player.id;
  rock.heldSince = state.time;
  rock.fire = false;
  powers.holding = rock.id;
  return [{ type: 'rockGrabbed', playerId: player.id, rockId: rock.id, x: rock.x, z: rock.z }];
}

// How a rock leaves the hand: hand velocity → rock velocity (scaled,
// capped, with lift for the arc). Used by throws AND the aim preview.
export function launchVelocity(vx, vz) {
  const c = CONFIG.rocks;
  vx = (isNumber(vx) ? vx : 0) * c.throwScale;
  vz = (isNumber(vz) ? vz : 0) * c.throwScale;
  let speed = Math.hypot(vx, vz);
  if (speed > c.maxSpeed) { vx *= c.maxSpeed / speed; vz *= c.maxSpeed / speed; speed = c.maxSpeed; }
  return { vx, vz, vy: c.throwLift + speed * c.liftPerSpeed, speed };
}

// How far (horizontally) a rock thrown at this ROCK speed flies before it
// comes down to rooftop height.
function flightDistance(speed) {
  const c = CONFIG.rocks;
  const height = CONFIG.hand.hoverHeight - c.holdBelowPalm - c.hitHeight;
  const vy = c.throwLift + speed * c.liftPerSpeed;
  return speed * (vy + Math.sqrt(vy * vy + 2 * c.gravity * height)) / c.gravity;
}

// The rock speed that carries a rock `distance` units (found by trying
// speeds until the distance matches; capped at the maximum speed).
export function rockSpeedFor(distance) {
  let lo = 0, hi = CONFIG.rocks.maxSpeed;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (flightDistance(mid) < distance) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

// The throw a player actually makes: their hand's momentum, plus AIM
// ASSIST for their input mode (see CONFIG.rocks.aimAssist). If the throw
// goes roughly toward a rival city with roughly the right strength, it is
// blended toward a throw that lands on the spot of that city it was
// heading for. Anything else (a toss, a throw the other way) is untouched.
export function aimedLaunch(state, player, x, z, handVx, handVz) {
  const c = CONFIG.rocks;
  const v = launchVelocity(handVx, handVz);
  const assist = player ? c.aimAssist[player.inputMode] : null;
  if (!assist || assist.strength <= 0 || v.speed < c.minSpeed) return v;

  // Which rival city is the throw pointing at (the closest in angle)?
  const dirX = v.vx / v.speed, dirZ = v.vz / v.speed;
  let best = null;
  let bestAngle = (assist.angle * Math.PI) / 180;
  for (const city of Object.values(state.cities)) {
    if (city.playerId === player.id) continue;
    const toX = city.centerX - x, toZ = city.centerZ - z;
    const d = Math.hypot(toX, toZ) || 1;
    const angle = Math.acos(Math.max(-1, Math.min(1, (dirX * toX + dirZ * toZ) / d)));
    if (angle < bestAngle) { best = city; bestAngle = angle; }
  }
  if (!best) return v;

  // Where the throw was heading, pulled inside that city.
  const R = CONFIG.world.cityRadius * 0.75;
  const reach = flightDistance(v.speed);
  let tx = x + dirX * reach - best.centerX;
  let tz = z + dirZ * reach - best.centerZ;
  const off = Math.hypot(tx, tz);
  if (off > R) { tx *= R / off; tz *= R / off; }
  tx += best.centerX;
  tz += best.centerZ;

  // The throw that would land there. Only help if the player's strength
  // was in a believable range for it.
  const distance = Math.hypot(tx - x, tz - z) || 1;
  const ideal = rockSpeedFor(distance);
  if (v.speed < ideal * assist.minPower || v.speed > ideal * assist.maxPower) return v;
  const k = assist.strength;
  let vx = v.vx + ((tx - x) / distance * ideal - v.vx) * k;
  let vz = v.vz + ((tz - z) / distance * ideal - v.vz) * k;
  let speed = Math.hypot(vx, vz);
  if (speed > c.maxSpeed) { vx *= c.maxSpeed / speed; vz *= c.maxSpeed / speed; speed = c.maxSpeed; }
  return { vx, vz, vy: c.throwLift + speed * c.liftPerSpeed, speed, assisted: true };
}

// Where would a rock land if it were let go at (x, z) with this hand
// velocity? Returns { x, z, where: "rival" | "own" | "field" | "abyss" },
// or null if the hand is too slow to throw. (Shields are ignored.)
export function predictRockLanding(state, playerId, x, z, handVx, handVz) {
  const c = CONFIG.rocks;
  const v = aimedLaunch(state, getPlayer(state, playerId), x, z, handVx, handVz);
  if (v.speed < c.minSpeed) return null;
  let y = CONFIG.hand.hoverHeight - c.holdBelowPalm;
  let vy = v.vy;
  const dt = 1 / 60;
  for (let i = 0; i < 600; i++) {
    vy -= c.gravity * dt;
    x += v.vx * dt;
    y += vy * dt;
    z += v.vz * dt;
    const city = cityAt(state, x, z);
    const inCity = city && Math.hypot(x - city.centerX, z - city.centerZ) < cityOuterRadius() + 1;
    if (y > (inCity ? c.hitHeight : 0)) continue;
    if (Math.hypot(x, z) < CONFIG.world.abyssRadius) return { x, z, where: 'abyss' };
    if (inCity) return { x, z, where: city.playerId === playerId ? 'own' : 'rival' };
    return { x, z, where: 'field' };
  }
  return null;
}

// Letting go. The rock leaves the hand with the hand's horizontal speed
// (scaled and capped here, never trusted from the event), plus some lift
// so it flies in an arc. A slow hand just drops it.
function throwRock(state, player, powers, event) {
  const rock = state.rocks.find((r) => r.id === powers.holding);
  powers.holding = null;
  if (!rock) return [];
  const c = CONFIG.rocks;
  const x = isNumber(event.x) ? event.x : rock.x;
  const z = isNumber(event.z) ? event.z : rock.z;
  const v = aimedLaunch(state, player, x, z, event.vx, event.vz);
  const thrown = v.speed >= c.minSpeed && (c.cost <= 0 || spend(player, c.cost));
  // A burning rock stays a fireball only if it's really thrown and paid for.
  rock.fire = rock.fire && thrown && spend(player, CONFIG.fire.fireballCost * costFactor(state));

  Object.assign(rock, {
    state: 'flying', heldBy: null, thrownBy: player.id,
    x, z, y: CONFIG.hand.hoverHeight - c.holdBelowPalm,
    vx: thrown ? v.vx : 0, vz: thrown ? v.vz : 0, vy: thrown ? v.vy : 0,
  });
  return [{ type: thrown ? 'rockThrown' : 'rockDropped', playerId: player.id, rockId: rock.id, speed: thrown ? v.speed : 0, fire: rock.fire }];
}

// Rocks in flight fall, and hit a shield, a city or the ground.
function updateRocks(state, dt, results) {
  const c = CONFIG.rocks;
  const w = CONFIG.world;
  const R = cityOuterRadius();
  const reach = (w.cityRingRadius[state.players.length] ?? w.cityRingRadius[2]) + R + CONFIG.hand.reachPadding;
  const factor = costFactor(state);

  for (const rock of state.rocks || []) {
    // Held long enough, a rock catches fire (if its holder can pay for a fireball).
    if (rock.state === 'held' && !rock.fire && state.time - rock.heldSince >= CONFIG.fire.igniteSeconds) {
      const holder = getPlayer(state, rock.heldBy);
      if (holder && canAfford(holder, CONFIG.fire.fireballCost * factor)) {
        rock.fire = true;
        results.push({ type: 'rockIgnited', rockId: rock.id, playerId: rock.heldBy });
      }
    }
    // A shattered / lost rock comes back near its home city.
    if (rock.state === 'gone') {
      if (state.time >= rock.respawnAt && state.cities[rock.homeId]) {
        const spot = rockSpot(state.cities[rock.homeId]);
        Object.assign(rock, { state: 'ground', x: spot.x, z: spot.z, y: 0, vx: 0, vy: 0, vz: 0, thrownBy: null, fire: false });
        results.push({ type: 'rockSpawned', rockId: rock.id, x: rock.x, z: rock.z });
      }
      continue;
    }
    if (rock.state !== 'flying') continue;

    rock.vy -= c.gravity * dt;
    rock.x += rock.vx * dt;
    rock.y += rock.vy * dt;
    rock.z += rock.vz * dt;

    const city = cityAt(state, rock.x, rock.z);
    const inCity = city && Math.hypot(rock.x - city.centerX, rock.z - city.centerZ) < R + 1;
    const fire = rock.fire;
    const rival = city && city.playerId !== rock.thrownBy;
    const speed = Math.hypot(rock.vx, rock.vz);

    // A rival's shield dome stops it in mid-air.
    if (rival && state.powers[city.playerId].shield) {
      const domeR = R + 1.5;
      const d = Math.hypot(rock.x - city.centerX, rock.z - city.centerZ);
      if (d < domeR && rock.y < Math.sqrt(domeR * domeR - d * d)) {
        results.push({
          type: 'rockImpact', playerId: rock.thrownBy, targetId: city.playerId, rockId: rock.id,
          x: rock.x, y: rock.y, z: rock.z, radius: 0, blocked: true, fire, ruined: [], damaged: [],
        });
        removeRock(state, rock);
        continue;
      }
    }

    const floor = inCity ? c.hitHeight : 0;
    if (rock.y > floor) continue;

    if (Math.hypot(rock.x, rock.z) < w.abyssRadius) {
      // Into the abyss: gone.
      results.push({ type: 'rockLost', rockId: rock.id, x: rock.x, z: rock.z });
      removeRock(state, rock);
    } else if (inCity && rival) {
      // Crashes into a rival city. Faster = bigger impact. A fireball hits
      // harder still and sets the buildings around it alight.
      const strength = Math.min(1.4, Math.max(0.6, speed / c.referenceSpeed));
      const result = {
        type: 'rockImpact', playerId: rock.thrownBy, targetId: city.playerId, rockId: rock.id,
        x: rock.x, y: c.hitHeight, z: rock.z,
        radius: c.damageRadius * strength * (fire ? CONFIG.fire.fireballRadiusScale : 1),
        blocked: false, fire, ruined: [], damaged: [], ignited: [],
      };
      ruinArea(state, city, rock.x, rock.z, result.radius, result);
      if (fire) {
        for (const b of city.buildings) {
          if (Math.hypot(b.x - rock.x, b.z - rock.z) < result.radius * CONFIG.fire.igniteRadius && ignite(state, b, 0)) {
            result.ignited.push(b.id);
          }
        }
        if (result.ignited.length) city.lastHitAt = state.time;
      }
      results.push(result);
      removeRock(state, rock);
    } else if (inCity) {
      // Dropped on your own city: it crumbles harmlessly (no friendly fire).
      results.push({
        type: 'rockImpact', playerId: rock.thrownBy, targetId: null, rockId: rock.id,
        x: rock.x, y: c.hitHeight, z: rock.z, radius: 0, blocked: false, harmless: true, fire, ruined: [], damaged: [],
      });
      removeRock(state, rock);
    } else if (Math.hypot(rock.x, rock.z) > reach) {
      // Flew beyond anyone's reach: lost.
      results.push({ type: 'rockLost', rockId: rock.id, x: rock.x, z: rock.z });
      removeRock(state, rock);
    } else {
      // Lands in the fields, where it can be picked up again.
      Object.assign(rock, { state: 'ground', y: 0, vx: 0, vy: 0, vz: 0, fire: false });
      results.push({ type: 'rockLanded', rockId: rock.id, x: rock.x, z: rock.z, speed, fire });
    }
  }
}

// A rock shatters or is lost; it reappears near its city later.
function removeRock(state, rock) {
  Object.assign(rock, { state: 'gone', respawnAt: state.time + CONFIG.rocks.respawnSeconds, vx: 0, vy: 0, vz: 0, fire: false });
}

// ---------- Fire ----------

// Sets a standing building alight. `gen` counts how many times the fire
// has jumped (it stops spreading after CONFIG.fire.maxGenerations).
function ignite(state, b, gen) {
  if (!isStanding(b) || b.fire) return false;
  b.fire = { until: state.time + CONFIG.fire.burnSeconds, gen, nextSpread: state.time + 1 };
  return true;
}

// Burning buildings spread fire and burn down; a nurturing palm puts it out.
function updateFires(state, city, powers, results) {
  const F = CONFIG.fire;
  const nurture = powers.nurture;
  for (const b of city.buildings) {
    if (!b.fire) continue;
    if (!isStanding(b)) { b.fire = null; continue; }
    // The god's own nurturing hand puts the flames out.
    if (nurture && Math.hypot(b.x - nurture.x, b.z - nurture.z) <= CONFIG.powers.nurtureRadius) {
      b.fire = null;
      results.push({ type: 'fireOut', playerId: city.playerId, buildingId: b.id, x: b.x, z: b.z });
      continue;
    }
    // Once a second it may leap to a neighbour.
    if (state.time >= b.fire.nextSpread) {
      b.fire.nextSpread += 1;
      if (b.fire.gen < F.maxGenerations && Math.random() < F.spreadChance) {
        const near = city.buildings.filter(
          (o) => o !== b && !o.fire && isStanding(o) && Math.hypot(o.x - b.x, o.z - b.z) < F.spreadRadius
        );
        if (near.length) {
          const next = near[Math.floor(Math.random() * near.length)];
          ignite(state, next, b.fire.gen + 1);
          results.push({ type: 'fireSpread', playerId: city.playerId, buildingId: next.id, x: next.x, z: next.z });
        }
      }
    }
    // Burnt down.
    if (b.fire && state.time >= b.fire.until) {
      ruinBuilding(b);
      city.population = Math.max(0, city.population - CONFIG.powers.peopleLostPerRuin);
      city.lastHitAt = state.time;
      results.push({ type: 'burntDown', playerId: city.playerId, buildingId: b.id, x: b.x, z: b.z });
    }
  }
}

// ---------- Comet Storm ----------

function stormStart(state, player, powers, event) {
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

function stormCancel(state, player, powers) {
  if (!powers.storm) return [];
  drain(player, powers.storm.cost * CONFIG.powers.fizzleCost);
  powers.storm = null;
  return [{ type: 'stormFizzle', playerId: player.id }];
}

function unleashStorm(state, player, powers, event) {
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

// Storms drop their comets one by one; each comet lands a moment later.
function updateStorms(state, results) {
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

// ---------- City growth ----------

// A healthy, unharmed city slowly builds on the empty lots around it:
// more buildings → more worshippers and belief, but a bigger target.
function cityGrowth(state, city, player, dt, results) {
  const g = CONFIG.city;
  let growing = false;
  for (const b of city.buildings) {
    if (!b.growing) continue;
    if (b.state !== 'rebuilding') { b.growing = false; continue; }
    growing = true;
    growBuilding(b, g.growthSpeed * dt, player, results, 'grown');
    if (b.state === 'intact') b.growing = false;
  }
  if (growing || state.time < city.nextGrowthAt) return;
  city.nextGrowthAt = state.time + g.growthInterval;

  // Healthy enough?
  let built = 0, intact = 0;
  for (const b of city.buildings) {
    if (!isBuilt(b)) continue;
    built++;
    if (b.state === 'intact') intact++;
  }
  if (built === 0 || intact / built < g.growthHealth) return;
  if (state.time - city.lastHitAt < g.growthCalm) return;

  const lot = city.buildings.find((b) => b.state === 'unbuilt');
  if (!lot) return;
  lot.state = 'rebuilding';
  lot.progress = 0;
  lot.growing = true;
  results.push({ type: 'cityGrows', playerId: player.id, buildingId: lot.id, x: lot.x, z: lot.z });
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

    // The shield burst ends by itself, then cools down.
    if (powers.shield && state.time >= powers.shieldUntil) {
      dropShield(state, powers);
      results.push({ type: 'shieldOff', playerId: player.id });
    }

    // Nurture rebuilds what lies beneath the palm. It only costs belief
    // while something there is actually being rebuilt.
    if (powers.nurture) {
      const { x, z } = powers.nurture;
      const broken = city.buildings.filter(
        (b) => isBroken(b) && Math.hypot(b.x - x, b.z - z) <= p.nurtureRadius
      );
      if (broken.length) {
        if (drain(player, p.nurtureCostPerSecond * dt)) {
          powers.nurture.dry = false;
          for (const b of broken) {
            if (b.state === 'ruined') { b.state = 'rebuilding'; b.progress = 0; }
            else if (b.state === 'damaged') { b.state = 'rebuilding'; b.progress = p.damagedStartProgress; }
            growBuilding(b, p.rebuildSpeed * dt, player, results);
          }
        } else if (!powers.nurture.dry) {
          // Out of belief: nothing rebuilds. Say so once, not every frame.
          powers.nurture.dry = true;
          results.push({ type: 'powerFailed', playerId: player.id, power: 'nurture', reason: 'noBelief' });
        }
      }
    }

    // A ruined city is never eliminated: when almost nothing stands, the
    // shrine slowly regrows it, one building at a time, from the center out.
    shrineRegrowth(city, player, dt, results);
    cityGrowth(state, city, player, dt, results);
    updateFires(state, city, powers, results);
  }

  updateRocks(state, dt, results);
  updateStorms(state, results);
  return results;
}

// Advances a rebuilding building; announces it when it's whole again
// ('rebuilt', or 'grown' for a new building on an empty lot).
function growBuilding(b, amount, player, results, type = 'rebuilt') {
  b.progress = Math.min(1, b.progress + amount);
  if (b.progress >= 1) {
    b.state = 'intact';
    b.progress = 1;
    results.push({ type, playerId: player.id, buildingId: b.id, x: b.x, z: b.z });
  }
}

function shrineRegrowth(city, player, dt, results) {
  const s = CONFIG.shrine;
  let intact = 0, built = 0;
  for (const b of city.buildings) {
    if (!isBuilt(b)) continue;
    built++;
    if (b.state === 'intact') intact++;
  }
  if (intact >= built * s.regrowBelowIntact) return;

  // The broken building closest to the shrine.
  let nearest = null;
  let best = Infinity;
  for (const b of city.buildings) {
    if (!isBroken(b)) continue;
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
