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
//   • SHIELDS when it sees a charge aimed at it. The shield is a short
//     burst, so it has to GUESS when you'll release: it raises it around
//     the moment your charge is full. Hold a full charge a little longer
//     and you can bait it into shielding too early.
//   • STRIKES your city when it has enough belief
//   • THROWS rocks: grabs one from the fields, swings its hand toward
//     your city and lets go (with the speed a hand would need). Sometimes
//     it waits for the rock to catch fire first (a fireball).
//   • Summons a COMET STORM over your city when it's ready and rich enough
//   • Puts out fires in its own city with a nurturing palm
// Difficulty ("easy" / "normal") is set in config.js.
// =============================================================

import { CONFIG, cityOuterRadius } from './config.js';
import {
  chargeProgress, stormProgress, stormCooldownLeft, costFactor, powerSettings,
  shieldCooldownLeft, rockUnder, rockSpeedFor, isBroken,
} from './rules.js';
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
    this.task = null;              // { kind: "strike" | "nurture" | "rock", ... }
    this.nextStrikeAt = rand(6, 10); // don't strike in the first seconds
    this.nextRockAt = rand(10, 16);
    this.nextStormThink = rand(3, 6); // when it next considers a Comet Storm
    this.flingSpeed = 0;             // > 0 while the hand swings for a throw
    this.threatSeen = false;   // is a rival charging at us right now?
    this.reactAt = 0;          // when it plans to raise its shield
    this.willReact = false;    // will it try at all (shieldChance)?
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
    if (!this.task || this.task.kind !== 'rock') this.flingSpeed = 0;
    this._moveHand(dt);

    // ----- Which pose? -----
    let pose = 'open';
    if (powers.holding) pose = 'fist';
    else if (powers.storm) pose = 'two';
    else if (powers.charge) pose = 'point';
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
    // (While swinging to throw a rock, the hand moves fast and straight.)
    const step = this.flingSpeed > 0
      ? Math.min(dist, this.flingSpeed * dt)
      : Math.min(dist, this.settings.handSpeed * dt, dist * (1 - Math.exp(-4 * dt)) + 0.05);
    this.x += (dx / dist) * step;
    this.z += (dz / dist) * step;
  }

  _handNear(x, z, distance = 1.5) {
    return Math.hypot(this.x - x, this.z - z) < distance;
  }

  // ----- Defence: spot charges aimed at us, time a shield burst -----
  _watchForThreats(state, now, powers, me, events) {
    const attacker = state.players.find((p) => p.id !== this.playerId && (
      state.powers[p.id].charge?.targetId === this.playerId || state.powers[p.id].storm?.targetId === this.playerId
    ));
    if (attacker && !this.threatSeen) {
      this.threatSeen = true;
      this._planShield(state, attacker, now);
    }
    if (!attacker) this.threatSeen = false;

    // Its shield dropped but the attacker is still holding a charge:
    // once the shield has cooled down, it may try again.
    if (attacker && !this.willReact && !powers.shield && shieldCooldownLeft(state, this.playerId) <= 0 &&
        now > this.reactAt + CONFIG.powers.shieldSeconds) {
      this._planShield(state, attacker, now);
    }

    // It can't shield and strike at once: mid-charge, it commits to its strike.
    const ready = !powers.shield && shieldCooldownLeft(state, this.playerId) <= 0 &&
      me.belief >= CONFIG.powers.shieldCost;
    if (attacker && this.willReact && now >= this.reactAt && ready && !powers.charge) {
      if (powers.nurture) events.push({ type: 'nurture', playerId: this.playerId, x: this.x, z: this.z, active: false });
      this.task = null;
      this.willReact = false; // one try per plan
      events.push({ type: 'shield', playerId: this.playerId, active: true });
    }
  }

  // The closest rock lying in the fields around its own city.
  _nearestRock(state, home) {
    let best = null;
    let bestD = cityOuterRadius() + 12;
    for (const rock of state.rocks || []) {
      if (rock.state !== 'ground') continue;
      const d = Math.hypot(rock.x - home.centerX, rock.z - home.centerZ);
      if (d < bestD) { best = rock; bestD = d; }
    }
    return best;
  }

  _runRockTask(state, now, powers, events) {
    const t = this.task;
    const s = this.settings;
    const done = () => {
      this.task = null;
      this.flingSpeed = 0;
      this.nextRockAt = now + rand(...s.rockCooldown);
    };

    if (t.phase === 'fetch') {
      const rock = state.rocks.find((r) => r.id === t.rockId);
      if (!rock || rock.state !== 'ground' || now > t.giveUpAt) { done(); return; }
      this.goalX = rock.x;
      this.goalZ = rock.z;
      if (this._handNear(rock.x, rock.z, 1.2) && rockUnder(state, this.x, this.z)) {
        events.push({ type: 'grab', playerId: this.playerId, x: this.x, z: this.z });
        t.phase = 'grabbed';
        t.since = now;
      }
      return;
    }
    if (t.phase === 'grabbed') {
      if (now - t.since > 0.1 && !powers.holding) { done(); return; } // someone else got it
      // A plain rock goes quickly; for a fireball it waits until the rock burns.
      const rock = state.rocks.find((r) => r.id === powers.holding);
      const waitForFire = t.wantFire && rock && !rock.fire && now - t.since < CONFIG.fire.igniteSeconds + 0.6;
      if (!waitForFire && now - t.since > 0.2) this.task = this._aimRock(state, 'windup', now);
      return;
    }
    if (!powers.holding) { done(); return; }

    if (t.phase === 'windup') {
      // Pull the hand back, away from the target...
      this.goalX = this.x - t.dirX * 5;
      this.goalZ = this.z - t.dirZ * 5;
      if (now - t.since > 0.5) { t.phase = 'swing'; t.since = now; }
      return;
    }
    if (t.phase === 'swing') {
      // ...then swing it hard toward the target and let go mid-swing.
      this.flingSpeed = 45;
      this.goalX = this.x + t.dirX * 20;
      this.goalZ = this.z + t.dirZ * 20;
      if (now - t.since > 0.25) {
        const v = this._throwVelocity(t.targetX, t.targetZ);
        events.push({ type: 'throw', playerId: this.playerId, x: this.x, z: this.z, vx: v.x, vz: v.z });
        done();
      }
    }
  }

  // Picks a target in a rival city and the direction to swing toward it.
  _aimRock(state, phase, now) {
    const rivals = state.players.filter((p) => p.id !== this.playerId);
    const city = state.cities[pick(rivals).id];
    const standing = city.buildings.filter((b) => b.state === 'intact');
    const b = standing.length ? pick(standing) : { x: city.centerX, z: city.centerZ };
    const a = Math.random() * Math.PI * 2;
    const err = Math.random() * this.settings.rockAimError;
    const targetX = b.x + Math.cos(a) * err;
    const targetZ = b.z + Math.sin(a) * err;
    const d = Math.hypot(targetX - this.x, targetZ - this.z) || 1;
    return {
      kind: 'rock', phase, since: now, targetX, targetZ,
      dirX: (targetX - this.x) / d, dirZ: (targetZ - this.z) / d,
    };
  }

  // The hand velocity that would send a rock from the hand to (tx, tz),
  // using the same flight rules as rules.js. (The AI gets no aim assist.)
  _throwVelocity(tx, tz) {
    const distance = Math.hypot(tx - this.x, tz - this.z);
    const handSpeed = rockSpeedFor(distance) / CONFIG.rocks.throwScale;
    return { x: ((tx - this.x) / (distance || 1)) * handSpeed, z: ((tz - this.z) / (distance || 1)) * handSpeed };
  }

  // Decide whether, and when, to raise the shield against this attacker:
  // around the moment its charge becomes full (see ai.shieldTiming).
  _planShield(state, attacker, now) {
    const { charge, storm } = state.powers[attacker.id];
    // When the attack could land: a full strike charge, or the first comets
    // of a storm (a storm keeps raining for a while, so it aims a bit later).
    const full = charge
      ? charge.startTime + powerSettings(attacker).chargeTime
      : storm.startTime + CONFIG.storm.chargeTime + CONFIG.storm.fallSeconds + 0.6;
    this.willReact = Math.random() < this.settings.shieldChance;
    this.reactAt = Math.max(now + 0.2, full + rand(...this.settings.shieldTiming));
  }

  // ----- Offence and repair -----
  _runTasks(state, now, me, home, powers, events) {
    const s = this.settings;

    // Still holding a rock (e.g. it shielded mid-throw): finish the throw.
    if (!this.task && powers.holding) this.task = this._aimRock(state, 'swing', now);

    // A fire in its own city: put it out first.
    if (!this.task || this.task.kind === 'nurture') {
      const burning = home.buildings.find((b) => b.fire);
      if (burning && (!this.task || !this.task.fire)) {
        if (powers.nurture) events.push({ type: 'nurture', playerId: this.playerId, x: this.x, z: this.z, active: false });
        this.task = { kind: 'nurture', fire: true, x: burning.x, z: burning.z, until: now + 6 };
      }
    }

    // Now and then, consider a Comet Storm.
    if (!this.task && now >= this.nextStormThink) {
      this.nextStormThink = now + rand(3, 6);
      const price = CONFIG.storm.cost * costFactor(state);
      const rivals = state.players.filter((p) => p.id !== this.playerId);
      if (rivals.length && stormCooldownLeft(state, this.playerId) <= 0 &&
          me.belief >= price + s.stormReserve && Math.random() < s.stormChance) {
        const city = state.cities[pick(rivals).id];
        const a = Math.random() * Math.PI * 2;
        const d = Math.random() * 5;
        this.task = { kind: 'storm', phase: 'aim', x: city.centerX + Math.cos(a) * d, z: city.centerZ + Math.sin(a) * d, giveUpAt: now + 6 };
      }
    }

    // Choose a new task when idle.
    if (!this.task) {
      const broken = home.buildings.filter((b) => isBroken(b));
      const strikeAffordable = me.belief >= CONFIG.powers.strikeCost + s.beliefReserve;
      const rivals = state.players.filter((p) => p.id !== this.playerId);
      if (broken.length >= s.nurtureWhenDamaged && me.belief > 15 && (!strikeAffordable || Math.random() < 0.6)) {
        const b = pick(broken);
        this.task = { kind: 'nurture', x: b.x, z: b.z, until: now + rand(5, 9) };
      } else if (now >= this.nextRockAt && rivals.length && this._nearestRock(state, home)) {
        const rock = this._nearestRock(state, home);
        this.task = { kind: 'rock', phase: 'fetch', rockId: rock.id, giveUpAt: now + 6, wantFire: Math.random() < s.fireballChance };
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

    // --- Storm: move over the rival city, summon, unleash ---
    if (this.task.kind === 'storm') {
      const t = this.task;
      this.goalX = t.x + Math.sin(now * 1.3) * 0.5;
      this.goalZ = t.z + Math.cos(now * 1.1) * 0.5;
      if (t.phase === 'aim' && (this._handNear(t.x, t.z, 2) || now > t.giveUpAt)) {
        events.push({ type: 'stormStart', playerId: this.playerId, targetX: this.x, targetZ: this.z });
        t.phase = 'summoning';
        t.started = now;
      } else if (t.phase === 'summoning') {
        if (!powers.storm && now - t.started > 0.1) {
          this.task = null; // it failed to start (cooldown, belief...)
        } else if (powers.storm && stormProgress(state, this.playerId) >= 1) {
          if (t.fullSince === undefined) t.fullSince = now;
          if (now - t.fullSince >= 0.3) {
            events.push({ type: 'storm', playerId: this.playerId, x: this.x, z: this.z });
            this.task = null;
          }
        }
      }
      return;
    }

    // --- Rock: fetch one, grab it, swing toward the rival, let go ---
    if (this.task.kind === 'rock') {
      this._runRockTask(state, now, powers, events);
      return;
    }

    // --- Nurture: move over a broken building and hold the palm there ---
    if (this.task.kind === 'nurture') {
      const t = this.task;
      this.goalX = t.x;
      this.goalZ = t.z;
      const arrived = this._handNear(t.x, t.z, 2);
      const stillBroken = home.buildings.some(
        (b) => (isBroken(b) || b.fire) && Math.hypot(b.x - t.x, b.z - t.z) < CONFIG.powers.nurtureRadius * 0.8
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
