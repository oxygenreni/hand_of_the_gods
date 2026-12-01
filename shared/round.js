// =============================================================
// round.js — rounds, scoring and the reset between rounds.
//
// A round moves through four phases (stored in gameState.phase):
//   "playing"  — 3 minutes of play; powers work (most worshippers wins)
//   "victory"  — the winner is announced
//   "crumble"  — every city crumbles to ash
//   "regrow"   — a new world grows out of the rubble, then "playing" again
//
// Pure logic, no drawing code (the Phase 2 server will run this too).
// update() returns RESULTS that the effects, sounds and UI react to.
// =============================================================

import { CONFIG } from './config.js';
import { createGameState, randomSeed } from './gameState.js';
import { inFinalPhase } from './rules.js';

// The god with the most WORSHIPPERS (living people in their city) wins.
// Belief is only the power you spend, so using miracles never costs
// you the round. Returns { winnerId (null on a tie), scores }.
export function scoreRound(state) {
  const scores = state.players
    .filter((p) => !p.gone) // gods who left the room are not scored
    .map((p) => ({
      playerId: p.id,
      name: p.name,
      worshippers: Math.floor(state.cities[p.id]?.population ?? 0),
      belief: Math.floor(p.belief),
    }))
    .sort((a, b) => b.worshippers - a.worshippers);
  const tie = scores.length > 1 && scores[0].worshippers === scores[1].worshippers;
  return { winnerId: tie || !scores.length ? null : scores[0].playerId, scores };
}

// A god LEFT the room mid-round (online only). Their powers stop, any rock
// in their hand vanishes, and their whole city crumbles to ash. The player
// stays in the list (marked `gone`) until the round ends, so nothing that
// points at their city breaks; rules.js and scoreRound() skip them.
export function crumbleCity(state, playerId) {
  const results = [];
  const player = state.players.find((p) => p.id === playerId);
  const city = state.cities[playerId];
  if (!player || player.gone || !city) return results;
  player.gone = true;
  stopPowers(state, player, results);
  for (const rock of state.rocks || []) {
    if (rock.heldBy === playerId) Object.assign(rock, { state: 'gone', heldBy: null, respawnAt: state.time + CONFIG.rocks.respawnSeconds });
  }
  for (const b of city.buildings) {
    if (b.state === 'unbuilt' || b.state === 'ruined') continue;
    b.state = 'ruined';
    b.progress = 0;
    b.fire = null;
    b.growing = false;
    results.push({ type: 'crumbled', x: b.x, z: b.z });
  }
  city.population = 0;
  results.push({ type: 'cityCrumbled', playerId });
  return results;
}

// Every power a god has going stops (and says so, so sounds stop too).
function stopPowers(state, player, results) {
  const powers = state.powers[player.id];
  if (!powers) return;
  if (powers.charge) results.push({ type: 'fizzle', playerId: player.id });
  if (powers.shield) results.push({ type: 'shieldOff', playerId: player.id });
  if (powers.nurture) results.push({ type: 'nurtureOff', playerId: player.id });
  if (powers.storm) results.push({ type: 'stormFizzle', playerId: player.id });
  powers.charge = null;
  powers.shield = false;
  powers.nurture = null;
  powers.holding = null;
  powers.storm = null;
}

export class RoundManager {
  // `choosePlayers(state)` (optional, used by the online server) returns
  // the player list for the NEXT round: who is in the room right now.
  // Without it (single-player) the same players play every round.
  constructor(state, { choosePlayers = null } = {}) {
    state.round = { number: 1, timeLeft: CONFIG.round.lengthSeconds };
    this.phaseTime = 0;     // seconds spent in the current phase
    this.crumbleQueue = []; // buildings still waiting to crumble
    this.choosePlayers = choosePlayers;
  }

  // Ends the round right now (online: the last rival left the room).
  // `winnerId` wins no matter the score. Returns the results.
  endNow(state, winnerId = null) {
    const results = [];
    if (state.phase === 'playing') this._endRound(state, results, winnerId);
    return results;
  }

  // Skips straight to a fresh world for whoever is in the room now
  // (online: a second god arrived during a match against the AI).
  restart(state) {
    const results = [];
    for (const player of state.players) stopPowers(state, player, results);
    this._newWorld(state, results);
    return results;
  }

  update(state, dt) {
    const results = [];
    const r = CONFIG.round;
    this.phaseTime += dt;

    switch (state.phase) {
      case 'playing': {
        const wasFinal = inFinalPhase(state);
        state.round.timeLeft = Math.max(0, state.round.timeLeft - dt);
        // The last rites begin: the sky burns, miracles cost less.
        if (!wasFinal && inFinalPhase(state) && state.round.timeLeft > 0) {
          results.push({ type: 'finalPhase', seconds: CONFIG.round.finalSeconds, factor: CONFIG.round.finalCostFactor });
        }
        if (state.round.timeLeft <= 0) this._endRound(state, results);
        break;
      }

      case 'victory':
        if (this.phaseTime >= r.victorySeconds) this._startCrumble(state, results);
        break;

      case 'crumble': {
        // Buildings fall one after another until all are ash.
        const total = this.crumbleTotal;
        const shouldHaveFallen = Math.min(total, Math.ceil((this.phaseTime / r.crumbleSeconds) * total));
        while (total - this.crumbleQueue.length < shouldHaveFallen) {
          const b = this.crumbleQueue.pop();
          b.state = 'ruined';
          b.progress = 0;
          results.push({ type: 'crumbled', x: b.x, z: b.z });
        }
        if (this.phaseTime >= r.crumbleSeconds + 0.6) this._newWorld(state, results);
        break;
      }

      case 'regrow': {
        // The new cities rise out of the rubble (outer buildings a little later).
        const t = this.phaseTime / r.regrowSeconds;
        for (const city of Object.values(state.cities)) {
          for (const b of city.buildings) {
            if (b.state === 'unbuilt') continue; // empty lots stay empty
            const distance = Math.hypot(b.lx, b.lz) / CONFIG.world.cityRadius;
            b.progress = Math.max(0, Math.min(1, t * 1.6 - distance * 0.5 - b.variant * 0.1));
          }
        }
        if (this.phaseTime >= r.regrowSeconds) {
          for (const city of Object.values(state.cities)) {
            for (const b of city.buildings) if (b.state !== 'unbuilt') { b.state = 'intact'; b.progress = 1; }
          }
          state.phase = 'playing';
          this.phaseTime = 0;
          results.push({ type: 'roundStart', number: state.round.number });
        }
        break;
      }
    }
    return results;
  }

  _endRound(state, results, forcedWinner = null) {
    // Every power in progress stops.
    for (const player of state.players) stopPowers(state, player, results);
    // Storms and comets stop; fires go out.
    state.storms = [];
    state.comets = [];
    for (const city of Object.values(state.cities)) {
      for (const b of city.buildings) b.fire = null;
    }
    // Rocks in hands or in the air simply vanish (the next world has new ones).
    for (const rock of state.rocks || []) {
      if (rock.state === 'held' || rock.state === 'flying') rock.state = 'gone';
    }
    const score = scoreRound(state);
    const scores = score.scores;
    const winnerId = forcedWinner ?? score.winnerId;
    state.phase = 'victory';
    this.phaseTime = 0;
    results.push({ type: 'roundEnd', number: state.round.number, winnerId, scores });
  }

  _startCrumble(state, results) {
    state.phase = 'crumble';
    this.phaseTime = 0;
    // Every standing building, in random order.
    this.crumbleQueue = [];
    for (const city of Object.values(state.cities)) {
      for (const b of city.buildings) if (b.state !== 'ruined' && b.state !== 'unbuilt') this.crumbleQueue.push(b);
    }
    for (let i = this.crumbleQueue.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [this.crumbleQueue[i], this.crumbleQueue[j]] = [this.crumbleQueue[j], this.crumbleQueue[i]];
    }
    this.crumbleTotal = this.crumbleQueue.length;
    results.push({ type: 'crumbleStart' });
  }

  // A fresh layout for the current players, starting as rubble.
  _newWorld(state, results) {
    // Online: the next round is for whoever is in the room now.
    if (this.choosePlayers) state.players = this.choosePlayers(state);
    for (const player of state.players) player.belief = CONFIG.belief.start;
    const fresh = createGameState({ players: state.players, seed: randomSeed() });
    state.seed = fresh.seed;
    state.layout = fresh.layout;
    state.cities = fresh.cities;
    state.powers = fresh.powers;
    state.rocks = fresh.rocks;
    state.storms = fresh.storms;
    state.comets = fresh.comets;
    state.time = 0;
    for (const city of Object.values(state.cities)) {
      for (const b of city.buildings) if (b.state !== 'unbuilt') { b.state = 'rebuilding'; b.progress = 0; }
    }
    state.round.number += 1;
    state.round.timeLeft = CONFIG.round.lengthSeconds;
    state.phase = 'regrow';
    this.phaseTime = 0;
    // `players` lets the online clients know who is in the new world.
    results.push({ type: 'newRound', number: state.round.number, players: state.players.map((p) => p.id) });
  }
}
