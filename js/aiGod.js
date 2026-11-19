// =============================================================
// aiGod.js — the computer-controlled rival ("The Hollow God").
//
// It only exists when there is exactly one human player.
// It plays by the SAME rules as a human: it moves a visible hand
// (built from the same preset poses as mouse mode) and sends the
// SAME power events into rules.applyEvent().
//
// Behavior, with some randomness:
//   • NURTURES its city when it's damaged
//   • SHIELDS when it sees a charge aimed at it — after a reaction
//     delay, so a quick strike can still get through
//   • STRIKES your city when it has enough belief
// Difficulty ("easy" / "normal") is set in config.js.
// =============================================================

import { CONFIG } from './config.js';
import { chargeProgress } from './rules.js';
import { blendPoses, stepPoseWeights, gestureFromWeights } from './input/handPoses.js';

const rand = (min, max) => min + Math.random() * (max - min);
const pick = (list) => list[Math.floor(Math.random() * list.length)];

export class AIGod {
  constructor(playerId) {
    this.playerId = playerId;
    this.reset(null);
  }

  // Call at the start of every round.
  reset(state) {
    this.settings = CONFIG.ai[CONFIG.ai.difficulty] || CONFIG.ai.normal;
    this.poseWeights = { open: 1 };
    this.task = null;              // { kind: "strike" | "nurture", ... }
    this.nextStrikeAt = rand(6, 10); // don't strike in the first seconds
    this.threatSeen = false;
    this.reactAt = 0;
    this.willReact = false;
    this.shieldUntil = 0;
    this.lastNurture = null;
    this.wanderAt = 0;
    if (state) {
      const home = state.cities[this.playerId];
      this.x = this.goalX = home.centerX;
      this.z = this.goalZ = home.centerZ;
    }
  }

  // Returns { hand, events } for this frame.
  update(dt, time, state) {
    const events = [];
    const me = state.players.find((p) => p.id === this.playerId);
    const home = state.cities[this.playerId];
    const powers = state.powers[this.playerId];
    if (this.x === undefined) this.reset(state);
    const now = state.time;
    const playing = state.phase === 'playing';

    if (playing) {
      this._watchForThreats(state, now, powers, me, events);
      if (!powers.shield) this._runTasks(state, now, me, home, powers, events);
    } else {
      this.task = null;
    }

    // ----- Where should the hand be? -----
    if (powers.shield) {
      this.goalX = home.shrine.x;
      this.goalZ = home.shrine.z;
    } else if (!this.task && time > this.wanderAt) {
      // Idle: drift slowly over its own city.
      const a = Math.random() * Math.PI * 2;
      const d = Math.random() * CONFIG.world.cityRadius * 0.7;
      this.goalX = home.centerX + Math.cos(a) * d;
      this.goalZ = home.centerZ + Math.sin(a) * d;
      this.wanderAt = time + rand(2, 4);
    }
    this._moveHand(dt);

    // ----- Which pose? -----
    let pose = 'open';
    if (powers.charge) pose = 'fist';
    else if (powers.shield) pose = 'palmDown';
    else if (powers.nurture) pose = 'cupped';
    stepPoseWeights(this.poseWeights, pose, CONFIG.hand.poseBlendSpeed * 0.8, dt);
    const landmarks = blendPoses(this.poseWeights);
    for (let i = 5; i < 21; i++) {
      const joint = (i - 5) % 4;
      landmarks[i][2] += Math.sin(time * 1.2 + i * 0.4 + 2) * CONFIG.hand.breathingAmount * joint * 0.35;
    }

    return {
      hand: {
        playerId: this.playerId,
        landmarks,
        gesture: gestureFromWeights(this.poseWeights),
        worldX: this.x,
        worldZ: this.z,
      },
      events,
    };
  }

  // Glide toward the goal, with a speed limit (it's a heavy hand).
  _moveHand(dt) {
    const dx = this.goalX - this.x;
    const dz = this.goalZ - this.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.01) return;
    const step = Math.min(dist, this.settings.handSpeed * dt, dist * (1 - Math.exp(-4 * dt)) + 0.05);
    this.x += (dx / dist) * step;
    this.z += (dz / dist) * step;
  }

  _handNear(x, z, distance = 1.5) {
    return Math.hypot(this.x - x, this.z - z) < distance;
  }

  // ----- Defence: spot charges aimed at us, shield after a delay -----
  _watchForThreats(state, now, powers, me, events) {
    const threatened = state.players.some(
      (p) => p.id !== this.playerId && state.powers[p.id].charge?.targetId === this.playerId
    );
    if (threatened && !this.threatSeen) {
      this.threatSeen = true;
      this.reactAt = now + rand(...this.settings.reactionDelay);
      this.willReact = Math.random() < this.settings.shieldChance;
    }
    if (!threatened && this.threatSeen) {
      this.threatSeen = false;
      this.shieldUntil = now + rand(0.8, 1.6); // keep it up a moment after
    }

    // It can't shield and strike at once: mid-charge, it commits to its strike.
    const busyCharging = !!powers.charge;
    const wantShield = !busyCharging && me.belief > 5 &&
      ((this.threatSeen && this.willReact && now >= this.reactAt) || (!this.threatSeen && now < this.shieldUntil && powers.shield));

    if (wantShield && !powers.shield) {
      if (powers.nurture) events.push({ type: 'nurture', playerId: this.playerId, x: this.x, z: this.z, active: false });
      this.task = null;
      events.push({ type: 'shield', playerId: this.playerId, active: true });
    } else if (!wantShield && powers.shield) {
      events.push({ type: 'shield', playerId: this.playerId, active: false });
    }
  }

  // ----- Offence and repair -----
  _runTasks(state, now, me, home, powers, events) {
    const s = this.settings;

    // Choose a new task when idle.
    if (!this.task) {
      const broken = home.buildings.filter((b) => b.state !== 'intact');
      const strikeAffordable = me.belief >= CONFIG.powers.strikeCost + s.beliefReserve;
      const rivals = state.players.filter((p) => p.id !== this.playerId);
      if (broken.length >= s.nurtureWhenDamaged && me.belief > 15 && (!strikeAffordable || Math.random() < 0.6)) {
        const b = pick(broken);
        this.task = { kind: 'nurture', x: b.x, z: b.z, until: now + rand(5, 9) };
      } else if (strikeAffordable && now >= this.nextStrikeAt && rivals.length) {
        // Aim at a random standing building in a rival city (with some error).
        const rivalCity = state.cities[pick(rivals).id];
        const standing = rivalCity.buildings.filter((b) => b.state === 'intact');
        const target = standing.length ? pick(standing) : { x: rivalCity.centerX, z: rivalCity.centerZ };
        const a = Math.random() * Math.PI * 2;
        const err = Math.random() * s.aimError;
        this.task = {
          kind: 'strike', phase: 'aim',
          x: target.x + Math.cos(a) * err, z: target.z + Math.sin(a) * err,
          giveUpAt: now + 6,
        };
      }
    }
    if (!this.task) return;

    // --- Strike: move over the target, charge, release ---
    if (this.task.kind === 'strike') {
      const t = this.task;
      this.goalX = t.x + Math.sin(now * 1.7) * 0.6; // slight wobble while aiming
      this.goalZ = t.z + Math.cos(now * 1.3) * 0.6;
      if (t.phase === 'aim' && (this._handNear(t.x, t.z, 2) || now > t.giveUpAt)) {
        events.push({ type: 'chargeStart', playerId: this.playerId, targetX: this.x, targetZ: this.z });
        t.phase = 'charging';
        t.started = now;
        t.extraHold = rand(0.1, 0.8);
      } else if (t.phase === 'charging') {
        if (!powers.charge && now - t.started > 0.1) {
          // The charge failed to start (or was cancelled by the round ending).
          this.task = null;
          this.nextStrikeAt = now + 3;
        } else if (powers.charge && chargeProgress(state, this.playerId) >= 1) {
          // Fully charged: hold a moment (a little menace), then release.
          if (t.fullSince === undefined) t.fullSince = now;
          if (now - t.fullSince >= t.extraHold) {
            events.push({ type: 'annihilate', playerId: this.playerId, x: this.x, z: this.z, radius: CONFIG.powers.strikeRadius });
            this.task = null;
            this.nextStrikeAt = now + rand(...s.strikeCooldown);
          }
        }
      }
      return;
    }

    // --- Nurture: move over a broken building and hold the palm there ---
    if (this.task.kind === 'nurture') {
      const t = this.task;
      this.goalX = t.x;
      this.goalZ = t.z;
      const arrived = this._handNear(t.x, t.z, 2);
      const stillBroken = home.buildings.some(
        (b) => b.state !== 'intact' && Math.hypot(b.x - t.x, b.z - t.z) < CONFIG.powers.nurtureRadius * 0.8
      );
      const done = !stillBroken || now > t.until || me.belief < 8;
      if (done) {
        if (powers.nurture) events.push({ type: 'nurture', playerId: this.playerId, x: this.x, z: this.z, active: false });
        this.task = null;
      } else if (arrived) {
        const moved = !this.lastNurture || Math.hypot(this.x - this.lastNurture.x, this.z - this.lastNurture.z) > 0.4;
        if (!powers.nurture || moved) {
          events.push({ type: 'nurture', playerId: this.playerId, x: this.x, z: this.z, active: true });
          this.lastNurture = { x: this.x, z: this.z };
        }
      }
    }
  }
}
