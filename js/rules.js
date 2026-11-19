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
//
// Winning: the god with the most WORSHIPPERS (living people) when time
// runs out wins (see round.js). Belief is what you spend on miracles.
// =============================================================

import { CONFIG } from './config.js';
import { beliefPerSecond, updatePopulation, spend, drain, earn, canAfford } from './belief.js';
import { rockSpot } from './gameState.js';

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

// Seconds until a player's shield can be raised again (0 = ready).
export function shieldCooldownLeft(state, playerId) {
  const powers = state.powers[playerId];
  if (!powers || powers.shield) return 0;
  return Math.max(0, powers.shieldReadyAt - state.time);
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
  // You must be able to afford the strike to start charging, but it is
  // only PAID when it's released (an early release costs a fraction).
  const cost = CONFIG.powers.strikeCost;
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
  // Now the strike is paid for.
  const cost = powers.charge.cost;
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

  ruinArea(target, event.x, event.z, radius, result);
  // A shattered shield is switched off, so its sound and visuals stop too.
  if (result.shieldBroken) return [result, { type: 'shieldOff', playerId: target.playerId }];
  return [result];
}

// Ruins buildings near (x, z), damages those a little further out, and
// kills worshippers. Fills result.ruined / result.damaged with building ids.
function ruinArea(city, x, z, radius, result) {
  const outer = radius * CONFIG.powers.damageRadiusFactor;
  for (const b of city.buildings) {
    const d = Math.hypot(b.x - x, b.z - z);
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
  city.population = Math.max(0, city.population - result.ruined.length * CONFIG.powers.peopleLostPerRuin);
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
  ruinArea(city, spot.x, spot.z, result.radius, result);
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
  if (!spend(player, p.shieldCost)) {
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
  if (powers.holding || powers.charge) return [];
  if (!isNumber(event.x) || !isNumber(event.z)) return [];
  const rock = rockUnder(state, event.x, event.z);
  if (!rock) return [];
  rock.state = 'held';
  rock.heldBy = player.id;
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
    const inCity = city && Math.hypot(x - city.centerX, z - city.centerZ) < CONFIG.world.cityRadius + 1;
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

  Object.assign(rock, {
    state: 'flying', heldBy: null, thrownBy: player.id,
    x, z, y: CONFIG.hand.hoverHeight - c.holdBelowPalm,
    vx: thrown ? v.vx : 0, vz: thrown ? v.vz : 0, vy: thrown ? v.vy : 0,
  });
  return [{ type: thrown ? 'rockThrown' : 'rockDropped', playerId: player.id, rockId: rock.id, speed: thrown ? v.speed : 0 }];
}

// Rocks in flight fall, and hit a shield, a city or the ground.
function updateRocks(state, dt, results) {
  const c = CONFIG.rocks;
  const w = CONFIG.world;
  const R = w.cityRadius;
  const reach = (w.cityRingRadius[state.players.length] ?? w.cityRingRadius[2]) + R + CONFIG.hand.reachPadding;

  for (const rock of state.rocks || []) {
    // A shattered / lost rock comes back near its home city.
    if (rock.state === 'gone') {
      if (state.time >= rock.respawnAt && state.cities[rock.homeId]) {
        const spot = rockSpot(state.cities[rock.homeId]);
        Object.assign(rock, { state: 'ground', x: spot.x, z: spot.z, y: 0, vx: 0, vy: 0, vz: 0, thrownBy: null });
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
    const rival = city && city.playerId !== rock.thrownBy;
    const speed = Math.hypot(rock.vx, rock.vz);

    // A rival's shield dome stops it in mid-air.
    if (rival && state.powers[city.playerId].shield) {
      const domeR = R + 3;
      const d = Math.hypot(rock.x - city.centerX, rock.z - city.centerZ);
      if (d < domeR && rock.y < Math.sqrt(domeR * domeR - d * d)) {
        results.push({
          type: 'rockImpact', playerId: rock.thrownBy, targetId: city.playerId, rockId: rock.id,
          x: rock.x, y: rock.y, z: rock.z, radius: 0, blocked: true, ruined: [], damaged: [],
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
      // Crashes into a rival city. Faster = bigger impact.
      const strength = Math.min(1.4, Math.max(0.6, speed / c.referenceSpeed));
      const result = {
        type: 'rockImpact', playerId: rock.thrownBy, targetId: city.playerId, rockId: rock.id,
        x: rock.x, y: c.hitHeight, z: rock.z, radius: c.damageRadius * strength,
        blocked: false, ruined: [], damaged: [],
      };
      ruinArea(city, rock.x, rock.z, result.radius, result);
      results.push(result);
      removeRock(state, rock);
    } else if (inCity) {
      // Dropped on your own city: it crumbles harmlessly (no friendly fire).
      results.push({
        type: 'rockImpact', playerId: rock.thrownBy, targetId: null, rockId: rock.id,
        x: rock.x, y: c.hitHeight, z: rock.z, radius: 0, blocked: false, harmless: true, ruined: [], damaged: [],
      });
      removeRock(state, rock);
    } else if (Math.hypot(rock.x, rock.z) > reach) {
      // Flew beyond anyone's reach: lost.
      results.push({ type: 'rockLost', rockId: rock.id, x: rock.x, z: rock.z });
      removeRock(state, rock);
    } else {
      // Lands in the fields, where it can be picked up again.
      Object.assign(rock, { state: 'ground', y: 0, vx: 0, vy: 0, vz: 0 });
      results.push({ type: 'rockLanded', rockId: rock.id, x: rock.x, z: rock.z, speed });
    }
  }
}

// A rock shatters or is lost; it reappears near its city later.
function removeRock(state, rock) {
  Object.assign(rock, { state: 'gone', respawnAt: state.time + CONFIG.rocks.respawnSeconds, vx: 0, vy: 0, vz: 0 });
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
        (b) => b.state !== 'intact' && Math.hypot(b.x - x, b.z - z) <= p.nurtureRadius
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
  }

  updateRocks(state, dt, results);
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
