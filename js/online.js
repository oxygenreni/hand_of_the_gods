// =============================================================
// online.js — an online game as seen from THIS browser.
//
// In an online room the server runs the rules. This file:
//   • builds the local game state from the server's "world" message
//     (seed + players), then keeps it up to date from snapshots, so
//     the world, effects and UI can READ it exactly as in single-player
//   • lets time run smoothly between snapshots (the round clock, the
//     charge orbs, rocks flying through the air)
//   • smooths the other gods' hands (they arrive ~15 times a second,
//     the screen draws ~60 times a second)
//   • sends your own hand to the server ~15 times a second
// =============================================================

import { CONFIG } from '../shared/config.js';
import { unpackWorld, applySnapshot, packHand, unpackHand } from '../shared/sync.js';

export class OnlineGame {
  // `message` is the server's "game" message: { you, world, s }.
  constructor(message) {
    this.myId = message.you;
    this.state = unpackWorld(message.world, this.myId);
    this._apply(message.s, true);
    this.remote = new Map(); // playerId → { target, hand } (other gods' hands)
    this.handWait = 0;
  }

  // Do I have a city this round? (Otherwise I'm watching from the edge.)
  get isPlaying() {
    return this.state.players.some((p) => p.id === this.myId && !p.gone);
  }

  // A "frame" from the server: maybe a new world, then a snapshot.
  // Returns true if the world was rebuilt (a new round).
  applyFrame(message) {
    let newWorld = false;
    if (message.world) {
      this.state = unpackWorld(message.world, this.myId);
      newWorld = true;
      // Hands of gods who are no longer playing disappear.
      for (const id of this.remote.keys()) {
        if (!this.state.players.some((p) => p.id === id)) this.remote.delete(id);
      }
    }
    this._apply(message.s, newWorld);
    return newWorld;
  }

  _apply(snap, jump) {
    const state = this.state;
    applySnapshot(state, snap);
    // The clock: follow the server, but never step backwards by a little
    // (a hand's throw speed is measured with this clock). Big jumps (a new
    // round) are followed at once.
    if (jump || Math.abs(snap.time - state.time) > 1) state.time = snap.time;
    else if (snap.time > state.time) state.time = snap.time;
    this.lead = state.time - snap.time;
  }

  // Every frame: time passes smoothly until the next snapshot arrives.
  advance(dt) {
    const state = this.state;
    if (state.phase !== 'playing') return;
    // A little slower while ahead of the server, so the clocks meet again.
    state.time += dt * (this.lead > 0.15 ? 0.85 : 1);
    if (state.round) state.round.timeLeft = Math.max(0, state.round.timeLeft - dt);
    // Rocks in the air keep flying (the next snapshot corrects them).
    const g = CONFIG.rocks.gravity;
    for (const rock of state.rocks) {
      if (rock.state !== 'flying') continue;
      rock.vy -= g * dt;
      rock.x += rock.vx * dt;
      rock.y += rock.vy * dt;
      rock.z += rock.vz * dt;
    }
  }

  // ---------- Hands ----------

  // The server's list of hands: [[playerId, packedHand], ...].
  setHands(list) {
    for (const [id, data] of list) {
      if (id === this.myId) continue;
      if (!this.state.players.some((p) => p.id === id && !p.gone)) continue;
      const target = unpackHand(id, data);
      const entry = this.remote.get(id);
      if (entry) entry.target = target;
      else this.remote.set(id, { target, hand: unpackHand(id, data) });
    }
  }

  // The other gods' hands for this frame, gliding toward their latest positions.
  remoteHands(dt) {
    const k = 1 - Math.exp(-CONFIG.network.handSmoothing * dt);
    const hands = [];
    for (const [id, entry] of this.remote) {
      const player = this.state.players.find((p) => p.id === id);
      if (!player || player.gone) { this.remote.delete(id); continue; }
      const { hand, target } = entry;
      // A big jump (e.g. a new round) is not smoothed.
      const far = Math.hypot(target.worldX - hand.worldX, target.worldZ - hand.worldZ) > 40;
      const t = far ? 1 : k;
      hand.worldX += (target.worldX - hand.worldX) * t;
      hand.worldZ += (target.worldZ - hand.worldZ) * t;
      for (let i = 0; i < 21; i++) {
        for (let j = 0; j < 3; j++) hand.landmarks[i][j] += (target.landmarks[i][j] - hand.landmarks[i][j]) * t;
      }
      hand.gesture = target.gesture;
      hand.handedness = target.handedness;
      hands.push(hand);
    }
    return hands;
  }

  // Sends your hand ~15 times a second (only numbers, never video).
  sendHand(network, hand, inputMode, dt) {
    this.handWait -= dt;
    if (this.handWait > 0) return;
    this.handWait += 1 / CONFIG.network.handRate;
    if (this.handWait < 0) this.handWait = 0;
    network.send({ t: 'hand', h: packHand(hand), m: inputMode });
  }
}
