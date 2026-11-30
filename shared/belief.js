// =============================================================
// belief.js — how gods gain and spend belief.
//
// Belief comes from intact buildings and from the worshippers living
// in them. Powers spend it. Pure logic: no drawing code here, so the
// Phase 2 server can use it unchanged.
// =============================================================

import { CONFIG } from './config.js';

// Counts buildings by condition.
export function countBuildings(city) {
  let intact = 0, hurt = 0, ruined = 0;
  for (const b of city.buildings) {
    if (b.state === 'intact') intact++;
    else if (b.state === 'ruined') ruined++;
    else if (b.state === 'unbuilt') continue; // an empty lot: not a building yet
    else hurt++; // damaged or rebuilding
  }
  return { intact, hurt, ruined };
}

// How many worshippers the city's buildings can house.
export function populationCapacity(city) {
  const b = CONFIG.belief;
  const { intact, hurt } = countBuildings(city);
  return intact * b.peoplePerBuilding + hurt * b.peoplePerDamaged;
}

// Belief earned per second by a city.
export function beliefPerSecond(city) {
  const b = CONFIG.belief;
  const { intact, hurt } = countBuildings(city);
  return b.perShrine + intact * b.perIntactBuilding + hurt * b.perDamagedBuilding + city.population * b.perPerson;
}

// Worshippers slowly return to (or leave) the city to match its housing.
export function updatePopulation(city, dt) {
  const capacity = populationCapacity(city);
  if (city.population > capacity) city.population = capacity;
  else city.population += (capacity - city.population) * CONFIG.belief.populationRegrow * dt;
}

export function canAfford(player, cost) {
  return player.belief >= cost;
}

// Spends `cost` if the player can afford it. Returns true on success.
export function spend(player, cost) {
  if (!canAfford(player, cost)) return false;
  player.belief -= cost;
  return true;
}

// Takes up to `amount`. Returns true if it was fully paid,
// false if the player ran dry (belief is then 0).
export function drain(player, amount) {
  if (player.belief >= amount) { player.belief -= amount; return true; }
  player.belief = 0;
  return false;
}

export function earn(player, amount) {
  player.belief += amount;
}
