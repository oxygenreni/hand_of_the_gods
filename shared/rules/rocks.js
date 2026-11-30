// =============================================================
// rules/rocks.js — picking up and throwing rocks: grabbing, the
// throw (with aim assist), the flight, and what a rock hits.
// A rock held long enough becomes a FIREBALL (see fire.js).
// =============================================================

import { CONFIG, cityOuterRadius } from '../config.js';
import { spend, canAfford } from '../belief.js';
import { rockSpot } from '../gameState.js';
import { getPlayer, isNumber, cityAt, costFactor, ruinArea } from './common.js';
import { ignite } from './fire.js';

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

export function grabRock(state, player, powers, event) {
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

// ---------- The throw ----------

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
export function throwRock(state, player, powers, event) {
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

// ---------- Every frame ----------

// Rocks in flight fall, and hit a shield, a city or the ground.
export function updateRocks(state, dt, results) {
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
