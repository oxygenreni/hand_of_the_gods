// =============================================================
// rules/cityCare.js — how cities heal and grow:
//   • NURTURE: a god's resting palm rebuilds what lies beneath it
//   • SHRINE REGROWTH: a ruined city is never eliminated
//   • GROWTH: a healthy, unharmed city builds on the empty lots around it
// =============================================================

import { CONFIG } from '../config.js';
import { drain } from '../belief.js';
import { isNumber, isBuilt, isBroken, cityAt, growBuilding } from './common.js';

// ---------- Nurture ----------

export function setNurture(state, player, powers, event) {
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

// Every frame: nurture rebuilds what lies beneath the palm. It only costs
// belief while something there is actually being rebuilt.
export function updateNurture(city, player, powers, dt, results) {
  if (!powers.nurture) return;
  const p = CONFIG.powers;
  const { x, z } = powers.nurture;
  const broken = city.buildings.filter(
    (b) => isBroken(b) && Math.hypot(b.x - x, b.z - z) <= p.nurtureRadius
  );
  if (!broken.length) return;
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

// ---------- Shrine regrowth ----------

// When almost nothing stands, the shrine slowly regrows the city, one
// building at a time, from the center out.
export function shrineRegrowth(city, player, dt, results) {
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

// ---------- City growth ----------

// A healthy, unharmed city slowly builds on the empty lots around it:
// more buildings → more worshippers and belief, but a bigger target.
export function cityGrowth(state, city, player, dt, results) {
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
