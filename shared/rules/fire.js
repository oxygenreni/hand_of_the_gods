// =============================================================
// rules/fire.js — fireballs set buildings alight; fire spreads a
// little, burns buildings down, and a nurturing palm puts it out.
// =============================================================

import { CONFIG } from '../config.js';
import { isStanding, ruinBuilding } from './common.js';

// Sets a standing building alight. `gen` counts how many times the fire
// has jumped (it stops spreading after CONFIG.fire.maxGenerations).
export function ignite(state, b, gen) {
  if (!isStanding(b) || b.fire) return false;
  b.fire = { until: state.time + CONFIG.fire.burnSeconds, gen, nextSpread: state.time + 1 };
  return true;
}

// Burning buildings spread fire and burn down; a nurturing palm puts it out.
export function updateFires(state, city, powers, results) {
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
