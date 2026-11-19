// =============================================================
// powers.js — turns what a god is DOING with their hand into
// power EVENTS for rules.js.
//
// It receives an "intent" (what the player is holding down / which
// gesture they're making), the same for mouse and webcam:
//   { charge, shield, nurture, palm }
//     charge  — fist / left click / E
//     shield  — SPACE
//     nurture — Q
//     palm    — open palm / right click: shield over your shrine,
//               nurture over the rest of your city
//
// It only sends an event when something CHANGES (button pressed,
// released, hand moved while nurturing), so it never spams the rules.
// =============================================================

import { CONFIG } from './config.js';
import { chargeProgress } from './rules.js';

export class Powers {
  constructor(playerId) {
    this.playerId = playerId;
    this.wasCharging = false;
    this.wasShielding = false;
    this.wasNurturing = false;
    this.wantedNurtureElsewhere = false;
    this.lastNurtureX = 0;
    this.lastNurtureZ = 0;
  }

  // Returns { events: [...], hints: [...] }. Hints are friendly messages
  // for the local player (e.g. "nurture works only on your own city").
  update(hand, intent, state) {
    const events = [];
    const hints = [];
    if (!hand || state.phase !== 'playing') return { events, hints };

    const id = this.playerId;
    const powers = state.powers[id];
    const city = state.cities[id];
    const x = hand.worldX;
    const z = hand.worldZ;
    const overShrine = Math.hypot(x - city.shrine.x, z - city.shrine.z) < CONFIG.powers.shrineRadius;
    const overOwnCity = Math.hypot(x - city.centerX, z - city.centerZ) < CONFIG.world.cityRadius + 1;

    // ----- What does the player want? -----
    const wantCharge = !!intent.charge;
    const wantShield = !!intent.shield || (!!intent.palm && overShrine);
    const wantNurtureAnywhere = (!!intent.nurture || !!intent.palm) && !wantShield && !wantCharge;
    const wantNurture = wantNurtureAnywhere && overOwnCity;

    // ----- STRIKE: press = start charging, release = strike or fizzle -----
    if (wantCharge && !this.wasCharging) {
      events.push({ type: 'chargeStart', playerId: id, targetX: x, targetZ: z });
    }
    if (!wantCharge && this.wasCharging && powers.charge) {
      if (chargeProgress(state, id) >= 1) {
        events.push({ type: 'annihilate', playerId: id, x, z, radius: CONFIG.powers.strikeRadius });
      } else {
        events.push({ type: 'chargeCancel', playerId: id });
      }
    }
    this.wasCharging = wantCharge;

    // ----- SHIELD: on while held -----
    if (wantShield !== this.wasShielding) {
      events.push({ type: 'shield', playerId: id, active: wantShield });
    }
    this.wasShielding = wantShield;

    // ----- NURTURE: on while held over your own city, follows the palm -----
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

    // Gentle reminder (once per press) when trying to nurture a rival.
    if (wantNurtureAnywhere && !overOwnCity && !this.wantedNurtureElsewhere) {
      hints.push('You can only nurture your own city.');
    }
    this.wantedNurtureElsewhere = wantNurtureAnywhere && !overOwnCity;

    return { events, hints };
  }

  // Call when the input mode changes or the round resets, so a held
  // button doesn't stay "stuck".
  reset() {
    this.wasCharging = this.wasShielding = this.wasNurturing = false;
    this.wantedNurtureElsewhere = false;
  }
}
