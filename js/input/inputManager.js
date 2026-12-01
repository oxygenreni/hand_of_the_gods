// =============================================================
// inputManager.js — chooses between webcam and mouse, switches
// between them (M key), and hands the rest of the game ONE common
// hand-data format no matter which is active.
//
// If the webcam can't be used (refused, missing, tracker failed to
// load, or unplugged mid-game) it shows a clear message and switches
// to the mouse automatically.
// =============================================================

import { MouseInput } from './mouseInput.js';
import { WebcamInput } from './webcamInput.js';

export class InputManager {
  constructor({ canvas, camera, playerId, world, ui }) {
    this.ui = ui;
    this.mode = null;      // "mouse" | "webcam"
    this.switching = false; // true while the webcam is starting up
    this.fellBack = false;  // true if the last webcam attempt failed
    this.lastHand = null;
    this.mouse = new MouseInput({ canvas, camera, playerId, world });
    this.webcam = new WebcamInput({ camera, playerId, world, ui });
  }

  // Starts the requested mode. Returns the mode actually in use.
  async start(requestedMode) {
    if (this.switching) return this.mode;
    this.fellBack = false;
    if (requestedMode === 'webcam') {
      this.switching = true;
      try {
        return await this._useWebcam();
      } finally {
        this.switching = false;
      }
    }
    return this._useMouse();
  }

  async _useWebcam() {
    // Start the hand where it is now, so it doesn't jump.
    if (this.lastHand) this.webcam.setPosition(this.lastHand.worldX, this.lastHand.worldZ);
    try {
      // The mouse keeps working while the camera and tracker load.
      await this.webcam.enable((text) => this.ui.showStatus(text));
    } catch (error) {
      console.warn('Webcam mode unavailable:', error.cause || error);
      this.fellBack = true;
      this.ui.showMessage(`${error.friendly || 'The webcam could not start.'} Entering with the mouse.`, 5);
      return this._useMouse();
    }
    this.mouse.disable();
    this.mode = 'webcam';
    this.ui.setModeLabel(this.mode);
    return this.mode;
  }

  _useMouse() {
    if (this.webcam.enabled) {
      this.webcam.disable();
      if (this.lastHand) this.mouse.setPosition(this.lastHand.worldX, this.lastHand.worldZ);
    }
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

  // Pressed C: show / hide the webcam preview (webcam mode only).
  // The gesture recorder only works with the camera.
  toggleGestureNumbers() {
    if (this.mode !== 'webcam') {
      this.ui.showMessage('Gesture numbers are only for webcam mode (press M).', 2.5);
      return;
    }
    this.webcam.toggleGestureNumbers();
  }

  recordGesture(label) {
    if (this.mode !== 'webcam') {
      this.ui.showMessage('The gesture recorder is only for webcam mode (press M).', 2.5);
      return;
    }
    this.webcam.recordGesture(label);
  }

  togglePreview() {
    if (this.mode !== 'webcam') {
      this.ui.showMessage('The camera preview is only for webcam mode (press M).', 2.5);
      return;
    }
    this.webcam.togglePreview();
  }

  // LOW quality (L key): the hand tracker runs a little less often.
  setLowQuality(low) {
    this.webcam.lowQuality = low;
  }

  // Online, your god has the id the server gave you (it changes per room).
  setPlayerId(id) {
    this.mouse.playerId = id;
    this.webcam.playerId = id;
  }

  // Tells the mouse hand whether it holds a rock (it then shows a fist).
  setHoldingRock(holding) {
    this.mouse.holdingRock = holding;
  }

  // What the player is trying to do (strike / grab / shield / palm / rest, see powers.js).
  getIntent() {
    if (this.mode === 'mouse') return this.mouse.getIntent();
    if (this.mode === 'webcam') return this.webcam.getIntent();
    return { strike: false, grab: false, storm: false, shield: false, palm: false, rest: false };
  }

  // Returns this frame's hand data, or null before the game has started.
  update(dt, time) {
    // The camera stopped mid-game (unplugged, or taken by another app).
    if (this.mode === 'webcam' && this.webcam.cameraEnded) {
      this.ui.showMessage('The camera went dark. Entering with the mouse.', 4);
      this.fellBack = true;
      this._useMouse();
    }
    let hand = null;
    if (this.mode === 'mouse') hand = this.mouse.update(dt, time);
    else if (this.mode === 'webcam') hand = this.webcam.update(dt, time);
    if (hand) this.lastHand = hand;
    return hand;
  }
}
