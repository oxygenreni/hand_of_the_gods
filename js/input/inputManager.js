// =============================================================
// inputManager.js — chooses between webcam and mouse, switches
// between them (M key), and hands the rest of the game ONE common
// hand-data format no matter which is active.
// =============================================================

import { MouseInput } from './mouseInput.js';

export class InputManager {
  constructor({ canvas, camera, playerId, world, ui }) {
    this.ui = ui;
    this.mode = null; // "mouse" | "webcam"
    this.mouse = new MouseInput({ canvas, camera, playerId, world });
    this.webcam = null; // arrives in Stage 4
  }

  // Starts the requested mode. Falls back to the mouse if the webcam
  // can't be used, with a clear message.
  async start(requestedMode) {
    if (requestedMode === 'webcam') {
      // Webcam tracking is built in Stage 4. Until then, fall back gracefully.
      this.ui.showMessage('The webcam awakens in a later stage — entering with the mouse.', 4);
      return this._useMouse();
    }
    return this._useMouse();
  }

  _useMouse() {
    this.mode = 'mouse';
    this.mouse.enable();
    this.ui.setModeLabel(this.mode);
    return this.mode;
  }

  // Pressed M: swap to the other mode.
  async toggleMode() {
    if (this.mode === 'mouse') return this.start('webcam');
    return this.start('mouse');
  }

  // What the player is trying to do (charge / shield / nurture).
  getIntent() {
    return this.mode === 'mouse'
      ? this.mouse.getIntent()
      : { charge: false, shield: false, nurture: false, palm: false };
  }

  // Returns this frame's hand data, or null before the game has started.
  update(dt, time) {
    if (this.mode === 'mouse') return this.mouse.update(dt, time);
    return null;
  }
}
