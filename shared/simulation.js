// =============================================================
// simulation.js — ONE running match, with no drawing code.
//
// It bundles everything that decides what happens in the world:
//   • the game state
//   • the rules (applyEvent / tick)
//   • the AI god (only when exactly one human is playing)
//   • the round manager (timer, victory, crumble, regrow)
//
// Playing alone, the browser runs it. In an online room the server
// runs this SAME class (server/matchmaking.js), and the browsers just
// send it their events and draw what it reports back.
//
//   sim.submit(event)    → results   (a god did something)
//   sim.step(dt, time)   → { results, hands }  (time passes; `hands`
//                          holds the AI god's hand, if there is one)
// =============================================================

import { applyEvent, tick } from './rules.js';
import { RoundManager, crumbleCity } from './round.js';
import { AIGod } from './aiGod.js';

export class Simulation {
  // `options.choosePlayers` (online only): who plays the next round
  // (see RoundManager in round.js).
  constructor(state, options = {}) {
    this.state = state;
    this.rounds = new RoundManager(state, options);
    this.ai = null;
    this._setUpAI();
  }

  // The AI god only exists when there is exactly one human player
  // (and its city hasn't crumbled to ash).
  _setUpAI() {
    const humans = this.state.players.filter((p) => !p.isAI);
    const aiPlayer = this.state.players.find((p) => p.isAI && !p.gone);
    this.ai = humans.length === 1 && aiPlayer ? new AIGod(aiPlayer.id) : null;
    if (this.ai) this.ai.reset(this.state);
  }

  // ---------- Online only (used by the server's rooms) ----------

  // A god left the room mid-round: their city crumbles to ash.
  crumble(playerId) {
    const results = crumbleCity(this.state, playerId);
    if (this.ai && this.ai.playerId === playerId) this.ai = null;
    return results;
  }

  // End the round now; `winnerId` wins no matter the score.
  endNow(winnerId) {
    return this.rounds.endNow(this.state, winnerId);
  }

  // Straight to a fresh world for whoever is in the room now.
  restart() {
    const results = this.rounds.restart(this.state);
    this._setUpAI();
    return results;
  }

  // A god (human or AI) does something. Returns the rule results.
  submit(event) {
    return applyEvent(this.state, event);
  }

  // Time passes: the AI god thinks and acts, belief flows, buildings
  // rebuild, and the round clock runs. Returns everything that happened.
  step(dt, time) {
    const results = [];
    const hands = [];

    if (this.ai) {
      const { hand, events } = this.ai.update(dt, time, this.state);
      hands.push(hand);
      for (const event of events) results.push(...this.submit(event));
    }

    results.push(...tick(this.state, dt));
    const roundResults = this.rounds.update(this.state, dt);
    results.push(...roundResults);

    // A new world was built: the AI god starts over in its new city
    // (online, the players may have changed: maybe there's no AI any more).
    if (roundResults.some((r) => r.type === 'newRound')) this._setUpAI();

    return { results, hands };
  }
}
