// =============================================================
// selfTest.js — proves the shared game logic runs on the server.
//
// It plays a whole match with no browser: a scripted "human" that
// keeps striking the AI god, against the real AI god, for a little
// more than one round (so the victory → crumble → regrow → new round
// cycle runs too). If anything throws, the test fails.
//
// Run it with:  npm test   (inside the server folder)
// Render runs it during every deploy, so a broken /shared folder
// never goes live.
// =============================================================

import { CONFIG } from '../shared/config.js';
import { createSinglePlayerState } from '../shared/gameState.js';
import { chargeProgress } from '../shared/rules.js';
import { Simulation } from '../shared/simulation.js';

const state = createSinglePlayerState(12345);
const sim = new Simulation(state);
const human = state.players.find((p) => !p.isAI);
const rival = state.players.find((p) => p.isAI);

const dt = 1 / 30;
const r = CONFIG.round;
const matchSeconds = r.lengthSeconds + r.victorySeconds + r.crumbleSeconds + r.regrowSeconds + 10;
const counts = {};
let time = 0;

function count(results) {
  for (const res of results) counts[res.type] = (counts[res.type] || 0) + 1;
}

for (let i = 0; i < matchSeconds / dt; i++) {
  time += dt;
  const powers = state.powers[human.id];
  const target = state.cities[rival.id];
  // The scripted human: charge at the rival city, release when full.
  if (state.phase === 'playing') {
    if (!powers.charge && human.belief > CONFIG.powers.strikeCost + 5) {
      count(sim.submit({ type: 'chargeStart', playerId: human.id, targetX: target.centerX, targetZ: target.centerZ }));
    } else if (powers.charge && chargeProgress(state, human.id) >= 1) {
      count(sim.submit({ type: 'annihilate', playerId: human.id, x: target.centerX, z: target.centerZ }));
    }
  }
  const step = sim.step(dt, time);
  count(step.results);
}

const problems = [];
if (!counts.strike) problems.push('no strike ever landed');
if (!counts.roundEnd) problems.push('the round never ended');
if (!counts.newRound) problems.push('no new round started');
if (!counts.roundStart) problems.push('the new round never began');

console.log('Shared game logic ran for', Math.round(matchSeconds), 'game seconds.');
console.log('Results seen:', JSON.stringify(counts));
if (problems.length) {
  console.error('SELF-TEST FAILED:', problems.join('; '));
  process.exit(1);
}
console.log('Self-test passed.');
