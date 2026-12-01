// =============================================================
// matchmaking.js — ONE ROOM: who is in it, who plays, and the game
// running inside it.
//
// The server is AUTHORITATIVE: it runs the very same Simulation as
// single-player (shared/simulation.js: rules, rounds, AI god). Browsers only
// send what their god is DOING (power events + hand positions); the
// server decides what happens and tells everyone.
//
// MATCHMAKING RULES (each one is marked "RULE" below):
//   • A room holds up to 4 gods (CONFIG.network.maxPlayers).
//   • A room can be open, or locked with a 4-letter PIN.
//   • Gods wait in the room until the HOST presses Start.
//   • Started alone → 1 v 1 against the AI god.
//   • Started with 2–4 gods → humans only, never any AI.
//   • A 2nd god joins during a match against the AI → "Another god
//     approaches…", 10-second countdown, the AI god's city crumbles to
//     ash, then a NEW round starts with the humans.
//   • A god joins mid-round in a humans-only match → they watch "at the
//     edge of the abyss" and get a city at the start of the next round.
//   • A god leaves and 2+ humans remain → their city crumbles to ash and
//     the round continues.
//   • A god leaves and only 1 human remains → that god wins the round,
//     then a new round starts against the AI god.
//   • The host leaves → the next god in the room becomes the host.
//   • Everybody leaves → the room closes.
// Each new round is generated for the current number of gods
// (2, 3 or 4 cities).
// =============================================================

import { CONFIG } from '../shared/config.js';
import { createGameState, createPlayer, randomSeed } from '../shared/gameState.js';
import { Simulation } from '../shared/simulation.js';
import { packWorld, packSnapshot, packHand, validHand, roundNumbers } from '../shared/sync.js';

const NET = CONFIG.network;
const AI_ID = 'ai';

// The only power events a browser may send, and the fields each may carry.
// Everything else in a message is thrown away (no cheating by adding fields:
// the rules also decide every cost and radius themselves).
const EVENT_FIELDS = {
  chargeStart: ['targetX', 'targetZ'],
  chargeCancel: [],
  annihilate: ['x', 'z'],
  shield: ['active'],
  nurture: ['x', 'z', 'active'],
  grab: ['x', 'z'],
  throw: ['x', 'z', 'vx', 'vz'],
  stormStart: ['targetX', 'targetZ'],
  stormCancel: [],
  storm: ['x', 'z'],
};

export class Room {
  // `id` is the room's code; `pin` is 4 letters or null (an open room).
  constructor({ id, pin }) {
    this.id = id;
    this.pin = pin;
    this.members = [];   // gods in the room, in the order they arrived
    this.hostId = null;
    this.game = null;    // null while waiting in the room; the running game once started
    this.approach = null; // the "another god approaches" countdown, while it runs
  }

  get name() {
    const host = this.members.find((m) => m.id === this.hostId);
    return `${host ? host.name : 'An empty'}'s temple`;
  }

  get isEmpty() {
    return this.members.length === 0;
  }

  // RULE: a room holds up to 4 gods (watchers waiting for the next round count too).
  get isFull() {
    return this.members.length >= NET.maxPlayers;
  }

  // RULE: a room with a PIN can only be joined with that PIN (any letter case).
  pinMatches(pin) {
    return !this.pin || (typeof pin === 'string' && pin.toUpperCase() === this.pin);
  }

  // One line for the lobby's room list (the PIN itself is never listed).
  summary() {
    return {
      id: this.id, name: this.name, count: this.members.length, max: NET.maxPlayers,
      locked: !!this.pin, playing: !!this.game,
    };
  }

  // What the gods INSIDE the room see (they may see the PIN, to share it).
  details() {
    return {
      id: this.id, name: this.name, pin: this.pin, hostId: this.hostId, playing: !!this.game,
      members: this.members.map((m) => ({ id: m.id, name: m.name })),
    };
  }

  // ---------- Sending ----------

  // Sends one message to everyone in the room (packed once, numbers rounded).
  broadcast(message) {
    const text = JSON.stringify(message, roundNumbers);
    for (const m of this.members) m.sendRaw(text);
  }

  sendDetails() {
    this.broadcast({ t: 'room', room: this.details() });
  }

  // ---------- Arriving and leaving ----------

  add(member) {
    this.members.push(member);
    member.room = this;
    member.hand = null;
    // RULE: the first god in a room is its host.
    if (!this.hostId) this.hostId = member.id;
    this.sendDetails();
    if (!this.game) return;

    // The game is already running: the newcomer gets the full state and watches.
    const state = this.game.sim.state;
    member.sendRaw(JSON.stringify({
      t: 'game', you: member.id, world: packWorld(state), s: packSnapshot(state, new Map(), true),
    }, roundNumbers));

    if (this._aiPlaying()) {
      // RULE: a 2nd god joins a match against the AI → countdown, then a new
      // round with the humans (see _updateApproach).
      if (!this.approach) {
        this.approach = { stage: 'countdown', left: NET.approachSeconds };
        this.broadcast({ t: 'notice', text: 'Another god approaches…', seconds: NET.approachSeconds });
      }
    } else {
      // RULE: joining a humans-only match mid-round → watch until the next round.
      member.sendRaw(JSON.stringify({ t: 'notice', text: 'You wait at the edge of the abyss. Your city rises with the next round.', seconds: 6 }));
    }
  }

  remove(memberId) {
    const leaving = this.members.find((m) => m.id === memberId);
    if (!leaving) return;
    this.members = this.members.filter((m) => m.id !== memberId);
    leaving.room = null;
    // RULE: the host left → the next god in the room becomes the host.
    if (this.hostId === memberId) this.hostId = this.members[0]?.id ?? null;
    // RULE: everybody left → the room closes (server.js deletes it).
    if (this.isEmpty) { this.game = null; return; }
    this.sendDetails();
    if (!this.game) return;

    const { sim } = this.game;
    const state = sim.state;
    const player = state.players.find((p) => p.id === memberId && !p.gone);
    if (!player) return; // only a watcher left: nothing changes in the game

    const results = [];
    const remaining = state.players.filter((p) => !p.isAI && !p.gone && p.id !== memberId);
    if (remaining.length === 0) {
      // Nobody is playing any more, but someone was watching: a new
      // world for them (alone → against the AI god).
      results.push(...sim.restart());
    } else {
      // RULE: a god leaves → their city crumbles to ash...
      results.push(...sim.crumble(memberId));
      if (remaining.length === 1 && !this._aiPlaying()) {
        // RULE: ...and if only 1 human remains, they win the round; the next
        // round is against the AI god (choosePlayers adds it).
        if (state.phase === 'playing') {
          results.push({ type: 'notice', text: `${player.name} has left. You stand alone.` });
          results.push(...sim.endNow(remaining[0].id));
        } else if (state.phase === 'regrow') {
          results.push(...sim.restart()); // don't make them play a round against ash
        }
      }
      // RULE: with 2+ humans left, the round simply continues.
    }
    this._send(results, true);
  }

  // ---------- Starting ----------

  // RULE: only the host can start, and only while the gods are waiting.
  start(memberId) {
    if (this.game || memberId !== this.hostId) return;
    const players = this._choosePlayers();
    const state = createGameState({ players, seed: randomSeed() });
    const sim = new Simulation(state, { choosePlayers: () => this._choosePlayers() });
    this.game = { sim, aiHand: null, sent: new Map(), clock: 0, snapshotWait: 0, handWait: 0 };
    for (const m of this.members) {
      m.sendRaw(JSON.stringify({
        t: 'game', you: m.id, world: packWorld(state), s: packSnapshot(state, this.game.sent, true),
      }, roundNumbers));
    }
    this.sendDetails();
  }

  // Who plays the next round: the gods in the room (up to 4), in the
  // order they arrived.
  // RULE: 2–4 humans → humans only. RULE: 1 human → add the AI god.
  _choosePlayers() {
    const players = this.members.slice(0, NET.maxPlayers).map((m, slot) =>
      createPlayer({ id: m.id, name: m.name, slot, inputMode: m.inputMode || 'mouse' }));
    if (players.length === 1) {
      players.push(createPlayer({ id: AI_ID, name: CONFIG.players.aiName, slot: 1, isAI: true }));
    }
    return players;
  }

  _aiPlaying() {
    return !!this.game && this.game.sim.state.players.some((p) => p.isAI && !p.gone);
  }

  // Gods in the room who have no city this round (watchers).
  _watchers() {
    const players = this.game ? this.game.sim.state.players : [];
    return this.members.filter((m) => !players.some((p) => p.id === m.id));
  }

  // ---------- What the gods do ----------

  // A power event from a god's browser. It only counts for a god who has a
  // city this round, and only known fields are kept. The playerId always
  // comes from the connection, never from the message.
  handleEvent(memberId, raw) {
    if (!this.game || !raw || typeof raw !== 'object') return;
    const fields = EVENT_FIELDS[raw.type];
    if (!fields) return;
    const { sim } = this.game;
    const state = sim.state;
    const player = state.players.find((p) => p.id === memberId);
    if (!player || player.gone || player.isAI) return;
    const event = { type: raw.type, playerId: memberId };
    for (const f of fields) {
      if (f === 'active') event.active = raw.active === true;
      else if (typeof raw[f] === 'number' && Number.isFinite(raw[f])) event[f] = raw[f];
    }
    const results = sim.submit(event);
    // chargeStart / chargeCancel etc. go out at once, so defenders see attacks coming.
    if (results.length) this._send(results, true);
  }

  // A god's hand (numbers only — never video). Also tells us their input mode,
  // which matters for balance (webcam players get a bigger strike radius).
  handleHand(member, data, inputMode) {
    if (!validHand(data)) return;
    member.hand = data;
    if (inputMode === 'mouse' || inputMode === 'webcam') {
      member.inputMode = inputMode;
      const player = this.game?.sim.state.players.find((p) => p.id === member.id);
      if (player) player.inputMode = inputMode;
    }
  }

  // ---------- Time passing (called by server.js many times a second) ----------

  step(dt) {
    if (!this.game) return;
    const game = this.game;
    game.clock += dt;
    // The AI god acts, time passes, the round clock runs (same as single-player).
    const { results, hands } = game.sim.step(dt, game.clock);
    game.aiHand = hands[0] || null;
    this._updateApproach(dt, results);

    game.snapshotWait -= dt;
    this._send(results, game.snapshotWait <= 0);

    // Hands go out ~15 times a second.
    game.handWait -= dt;
    if (game.handWait <= 0) {
      game.handWait += 1 / NET.handRate;
      if (game.handWait < 0) game.handWait = 0;
      this._sendHands();
    }
  }

  // RULE (continued): the "another god approaches" countdown, then the AI
  // god's city crumbles to ash, then a new round with the humans.
  _updateApproach(dt, results) {
    const a = this.approach;
    if (!a) return;
    const { sim } = this.game;
    const state = sim.state;
    // The newcomer left again, or a new round already began without the AI.
    if (!this._watchers().length || !state.players.some((p) => p.isAI)) { this.approach = null; return; }
    a.left -= dt;
    if (a.left > 0) return;
    if (a.stage === 'countdown') {
      a.stage = 'ash';
      a.left = NET.ashSeconds;
      results.push(...sim.crumble(AI_ID));
      this.game.aiHand = null;
    } else {
      this.approach = null;
      results.push(...sim.restart());
    }
  }

  // Sends results (and a snapshot of the state) to everyone. A new round
  // also sends the new world, so the browsers can build it.
  _send(results, snapshotDue) {
    const game = this.game;
    if (!game || (!results.length && !snapshotDue)) return;
    const newWorld = results.some((r) => r.type === 'newRound');
    if (newWorld) game.sent = new Map(); // the browsers need every building again
    game.snapshotWait = 1 / NET.snapshotRate;
    this.broadcast({
      t: 'frame',
      world: newWorld ? packWorld(game.sim.state) : undefined,
      s: packSnapshot(game.sim.state, game.sent, newWorld),
      r: results,
    });
  }

  _sendHands() {
    const state = this.game.sim.state;
    const list = [];
    for (const m of this.members) {
      const player = state.players.find((p) => p.id === m.id);
      if (m.hand && player && !player.gone) list.push([m.id, m.hand]);
    }
    if (this.game.aiHand) list.push([AI_ID, packHand(this.game.aiHand)]);
    if (list.length) this.broadcast({ t: 'hands', list });
  }
}
