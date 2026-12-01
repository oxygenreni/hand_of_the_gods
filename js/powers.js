// =============================================================
// powers.js — turns what a god is DOING with their hand into
// power EVENTS for rules.js.
//
// It receives an "intent" (what the player is holding down / which
// gesture they're making), the same shape for mouse and webcam:
//   { strike, grab, shield, palm, rest }
//     strike — webcam: pointing · mouse: left click / E → charge, release = strike
//     grab   — webcam: fist     · mouse: left click / E → grab a rock under the
//              hand; letting go throws it with your hand's momentum
//              (the mouse sends both: over a rock it grabs, elsewhere it charges)
//     storm  — webcam: two fingers · mouse: T / middle button → summon a
//              Comet Storm, release when ready → it rains on the spot below
//     shield — right click / SPACE                  → raise a shield burst
//     palm   — webcam: open palm held still over your own city
//              (over your shrine = shield, elsewhere = nurture)
//     rest   — the hand is just resting (no button / not a fist):
//              over damage in your own city it nurtures by itself
//
// NURTURE needs no button: it switches on while your hand is over
// broken buildings in your own city, and off when they're whole.
//
// It only sends an event when something CHANGES (button pressed,
// released, hand moved while nurturing), so it never spams the rules.
//
// Online, the server answers each press a moment later. So a quick
// press-and-release can finish before the server has said "charging" or
// "holding". The flags `striking`, `grabSent` and `stormSent` remember
// what was asked for, so the release is still sent and nothing gets stuck.
// =============================================================

import { CONFIG, cityOuterRadius } from '../shared/config.js';
import { chargeProgress, stormProgress, rockUnder, isBroken } from '../shared/rules.js';

// Is anything broken (or burning) within `radius` of (x, z) in this city?
function damageNear(city, x, z, radius) {
  return city.buildings.some((b) => (isBroken(b) || b.fire) && Math.hypot(b.x - x, b.z - z) <= radius);
}

export class Powers {
  constructor(playerId) {
    this.playerId = playerId;
    this.reset();
  }

  // Returns { events: [...], hints: [...] }. Hints are friendly messages
  // for the local player.
  update(hand, intent, state) {
    const events = [];
    const hints = [];
    if (!hand || state.phase !== 'playing') return { events, hints };

    const id = this.playerId;
    const p = CONFIG.powers;
    const powers = state.powers[id];
    const city = state.cities[id];
    const x = hand.worldX;
    const z = hand.worldZ;
    this._trackVelocity(state.time, x, z);
    const overShrine = Math.hypot(x - city.shrine.x, z - city.shrine.z) < p.shrineRadius;
    const overOwnCity = Math.hypot(x - city.centerX, z - city.centerZ) < cityOuterRadius() + 1;

    // ----- What does the player want? -----
    // A storm being summoned takes over the hand: nothing else at the same time.
    const wantStorm = !!intent.storm && (this.wasStorm || (!powers.charge && !powers.holding));
    // "Active" = a strike or grab button / gesture is being held.
    const wantCharge = !wantStorm && (!!intent.strike || !!intent.grab);
    const wantShield = !wantCharge && !wantStorm && (!!intent.shield || (!!intent.palm && overShrine));
    // Nurture: a resting hand over damage in your own city. While it's on,
    // it keeps going a little further out, so it doesn't flicker at the edge.
    const reach = p.nurtureRadius * (this.wasNurturing ? 1.25 : 1);
    const wantNurture = !wantCharge && !wantShield && !wantStorm && (!!intent.rest || !!intent.palm) &&
      overOwnCity && damageNear(city, x, z, reach);

    // ----- Press: grab a rock if one is under the hand, otherwise charge -----
    if (wantCharge && !this.wasCharging) {
      if (intent.grab && !powers.holding && rockUnder(state, x, z)) {
        this.grabbing = true;
        this.grabSent = true;
        events.push({ type: 'grab', playerId: id, x, z });
      } else if (intent.strike) {
        this.grabbing = false;
        this.striking = true;
        events.push({ type: 'chargeStart', playerId: id, targetX: x, targetZ: z });
      } else {
        this.grabbing = true; // a webcam fist over empty land: waiting for a rock
      }
    }
    // A webcam fist that closed over empty land can still grab a rock it
    // moves over (the mouse can't: its press already started a charge).
    if (wantCharge && this.wasCharging && this.grabbing && intent.grab && !intent.strike &&
        !powers.holding && !this.grabSent && rockUnder(state, x, z)) {
      this.grabSent = true;
      events.push({ type: 'grab', playerId: id, x, z });
    }
    // ----- Release with a rock: throw it with the hand's momentum -----
    if (!wantCharge && this.wasCharging && this.grabbing) {
      this.grabbing = false;
      if (powers.holding || this.grabSent) {
        const v = this.handVelocity();
        events.push({ type: 'throw', playerId: id, x, z, vx: v.x, vz: v.z });
      }
      this.grabSent = false;
    }
    // ----- Release after charging: strike or fizzle -----
    if (!wantCharge && this.wasCharging && powers.charge) {
      if (chargeProgress(state, id) >= 1) {
        events.push({ type: 'annihilate', playerId: id, x, z, radius: p.strikeRadius });
      } else {
        events.push({ type: 'chargeCancel', playerId: id });
        hints.push('Released too early: hold until the orb is full.');
      }
    } else if (!wantCharge && this.wasCharging && this.striking) {
      // Released before the server said "charging" (online): cancel it.
      events.push({ type: 'chargeCancel', playerId: id });
    }
    if (!wantCharge) this.striking = false;
    this.wasCharging = wantCharge;

    // ----- COMET STORM: press = start summoning, release = unleash or fizzle -----
    if (wantStorm && !this.wasStorm) {
      this.stormSent = true;
      events.push({ type: 'stormStart', playerId: id, targetX: x, targetZ: z });
    }
    if (!wantStorm && this.wasStorm && powers.storm) {
      if (stormProgress(state, id) >= 1) {
        events.push({ type: 'storm', playerId: id, x, z });
      } else {
        events.push({ type: 'stormCancel', playerId: id });
        hints.push('Released too early: hold until the storm has gathered.');
      }
    } else if (!wantStorm && this.wasStorm && this.stormSent) {
      events.push({ type: 'stormCancel', playerId: id }); // released before the server answered
    }
    if (!wantStorm) this.stormSent = false;
    this.wasStorm = wantStorm;

    // ----- SHIELD: pressing raises a short burst (it drops by itself) -----
    if (wantShield && !this.wasShielding) {
      events.push({ type: 'shield', playerId: id, active: true });
    }
    this.wasShielding = wantShield;

    // ----- NURTURE: on over damage, follows the palm -----
    if (wantNurture && !this.wasNurturing) {
      events.push({ type: 'nurture', playerId: id, x, z, active: true });
      this.lastNurtureX = x;
      this.lastNurtureZ = z;
    } else if (!wantNurture && this.wasNurturing) {
      events.push({ type: 'nurture', playerId: id, x, z, active: false });
    } else if (wantNurture && powers.nurture &&
               Math.hypot(x - this.lastNurtureX, z - this.lastNurtureZ) > 0.4) {
      events.push({ type: 'nurture', playerId: id, x, z, active: true });
      this.lastNurtureX = x;
      this.lastNurtureZ = z;
    }
    this.wasNurturing = wantNurture;

    return { events, hints };
  }

  // Remembers where the hand was over the last moment, to know how fast
  // (and which way) it was moving when a rock is let go.
  _trackVelocity(time, x, z) {
    const samples = this.samples;
    const last = samples[samples.length - 1];
    if (last && time < last.t) samples.length = 0; // a new round restarted the clock
    if (!last || time > last.t) samples.push({ t: time, x, z });
    while (samples.length > 2 && time - samples[0].t > CONFIG.rocks.velocityWindow) samples.shift();
  }

  // The hand's velocity { x, z } in world units per second: the FASTEST
  // short stretch of movement in the last moment. (Taking the fastest one
  // means a flick still counts even if the hand slowed just before the
  // release, which happens a lot with the webcam.)
  handVelocity() {
    const span = CONFIG.rocks.velocitySpan;
    const s = this.samples;
    let best = { x: 0, z: 0 };
    let bestSpeed = 0;
    for (let j = s.length - 1; j > 0; j--) {
      // Find the sample at least `span` seconds before sample j.
      let i = j - 1;
      while (i > 0 && s[j].t - s[i].t < span) i--;
      const dt = s[j].t - s[i].t;
      if (dt <= 0) continue;
      const vx = (s[j].x - s[i].x) / dt;
      const vz = (s[j].z - s[i].z) / dt;
      const speed = Math.hypot(vx, vz);
      if (speed > bestSpeed) { bestSpeed = speed; best = { x: vx, z: vz }; }
    }
    return best;
  }

  // Call when the input mode changes or the round resets, so a held
  // button doesn't stay "stuck".
  reset() {
    this.wasCharging = this.wasShielding = this.wasNurturing = this.wasStorm = false;
    this.grabbing = false;
    this.striking = this.grabSent = this.stormSent = false;
    this.samples = [];
    this.lastNurtureX = 0;
    this.lastNurtureZ = 0;
  }
}
