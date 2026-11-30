// =============================================================
// simulation.js — ONE running match, with no drawing code.
//
// It bundles everything that decides what happens in the world:
//   • the game state
//   • the rules (applyEvent / tick)
//   • the AI god (only when exactly one human is playing)
//   • the round manager (timer, victory, crumble, regrow)
//
// Today the browser runs it (single-player against the AI god).
// In Phase 2 the multiplayer server runs this SAME class, and the
// browsers just send it their events and draw what it reports back.
//
//   sim.submit(event)    → results   (a god did something)
//   sim.step(dt, time)   → { results, hands }  (time passes; `hands`
//                          holds the AI god's hand, if there is one)
// =============================================================

import { applyEvent, tick } from './rules.js';
import { RoundManager } from './round.js';
import { AIGod } from './aiGod.js';

export class Simulation {
  constructor(state) {
    this.state = state;
    this.rounds = new RoundManager(state);
    this.ai = null;
    this._setUpAI();
  }

  // The AI god only exists when there is exactly one human player.
  _setUpAI() {
    const humans = this.state.players.filter((p) => !p.isAI);
    const aiPlayer = this.state.players.find((p) => p.isAI);
    this.ai = humans.length === 1 && aiPlayer ? new AIGod(aiPlayer.id) : null;
    if (this.ai) this.ai.reset(this.state);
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

    // A new world was built: the AI god starts over in its new city.
    if (this.ai && roundResults.some((r) => r.type === 'newRound')) this.ai.reset(this.state);

    return { results, hands };
  }
}
