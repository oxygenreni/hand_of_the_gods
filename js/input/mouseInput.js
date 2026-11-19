// =============================================================
// mouseInput.js — mouse + keyboard control of the titan hand.
//
// Produces the SAME hand-data format as the webcam:
//   { playerId, landmarks: [[x,y,z] x21], gesture, worldX, worldZ }
//
// Controls:
//   Move mouse          → move the hand
//   Hold LEFT click / E → charge (fist) · release → strike
//   Hold RIGHT click    → nurture (cupped) · over your shrine: shield (palm down)
//   Hold Q              → nurture
//   Hold SPACE          → shield
// powers.js turns these intents into power events.
// =============================================================

import { CONFIG } from '../config.js';
import { blendPoses, stepPoseWeights, gestureFromWeights } from './handPoses.js';
import { BattlefieldPointer } from './battlefieldPointer.js';

export class MouseInput {
  constructor({ canvas, camera, playerId, world }) {
    this.canvas = canvas;
    this.camera = camera;
    this.playerId = playerId;
    this.world = world;

    this.enabled = false;
    this.pointer = null;            // last mouse position in screen space (-1..1)
    this.left = false;
    this.right = false;
    this.keys = { space: false, q: false, e: false };

    // Hand position on the battlefield (smoothed).
    const home = world.getCityCenter(playerId);
    this.worldX = home.x;
    this.worldZ = home.z;
    this.targetX = home.x;
    this.targetZ = home.z;

    this.poseWeights = { open: 1 };
    this.aim = new BattlefieldPointer(camera, world);

    // Event handlers (kept as properties so they can be removed again).
    this._onMove = (e) => {
      const rect = this.canvas.getBoundingClientRect();
      this.pointer = {
        x: ((e.clientX - rect.left) / rect.width) * 2 - 1,
        y: -((e.clientY - rect.top) / rect.height) * 2 + 1,
      };
    };
    this._onDown = (e) => {
      if (e.button === 0) this.left = true;
      if (e.button === 2) this.right = true;
    };
    this._onUp = (e) => {
      if (e.button === 0) this.left = false;
      if (e.button === 2) this.right = false;
    };
    this._onKey = (e, down) => {
      if (e.code === 'Space') { this.keys.space = down; e.preventDefault(); }
      if (e.code === 'KeyQ') this.keys.q = down;
      if (e.code === 'KeyE') this.keys.e = down;
    };
    this._onKeyDown = (e) => this._onKey(e, true);
    this._onKeyUp = (e) => this._onKey(e, false);
    this._onBlur = () => this.releaseAll();
  }

  enable() {
    if (this.enabled) return;
    this.enabled = true;
    window.addEventListener('pointermove', this._onMove);
    this.canvas.addEventListener('pointerdown', this._onDown);
    window.addEventListener('pointerup', this._onUp);
    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('blur', this._onBlur);
    this.canvas.classList.add('hide-cursor');
  }

  disable() {
    if (!this.enabled) return;
    this.enabled = false;
    window.removeEventListener('pointermove', this._onMove);
    this.canvas.removeEventListener('pointerdown', this._onDown);
    window.removeEventListener('pointerup', this._onUp);
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('blur', this._onBlur);
    this.canvas.classList.remove('hide-cursor');
    this.releaseAll();
  }

  releaseAll() {
    this.left = this.right = false;
    this.keys.space = this.keys.q = this.keys.e = false;
  }

  // Puts the hand at a spot (used when switching from the webcam, so
  // the hand doesn't jump). It stays there until the mouse moves.
  setPosition(x, z) {
    this.worldX = this.targetX = x;
    this.worldZ = this.targetZ = z;
    this.pointer = null;
  }

  // What the player is currently trying to do (read by powers.js in Stage 2).
  getIntent() {
    return {
      charge: this.left || this.keys.e,
      shield: this.keys.space,
      nurture: this.keys.q,
      palm: this.right, // shield over your shrine, nurture elsewhere in your city
    };
  }

  // Is the hand over this player's own shrine?
  _overOwnShrine() {
    const home = this.world.getCityCenter(this.playerId);
    return Math.hypot(this.worldX - home.x, this.worldZ - home.z) < CONFIG.powers.shrineRadius;
  }

  // Called every frame. Returns this frame's hand data.
  update(dt, time) {
    const h = CONFIG.hand;

    // 1. Where is the mouse pointing? Find the spot on the hover plane under it.
    if (this.pointer) {
      const spot = this.aim.toWorld(this.pointer.x, this.pointer.y);
      if (spot) {
        this.targetX = spot.x;
        this.targetZ = spot.z;
      }
    }
    // 2. Glide toward it. A colossal hand has weight.
    const k = 1 - Math.exp(-h.followSpeed * dt);
    this.worldX += (this.targetX - this.worldX) * k;
    this.worldZ += (this.targetZ - this.worldZ) * k;

    // 3. Choose a pose from what the player is holding down.
    const intent = this.getIntent();
    let pose = 'open';
    if (intent.charge) pose = 'fist';
    else if (intent.shield || (intent.palm && this._overOwnShrine())) pose = 'palmDown';
    else if (intent.nurture || intent.palm) pose = 'cupped';
    stepPoseWeights(this.poseWeights, pose, h.poseBlendSpeed, dt);

    // 4. Blend the preset poses, then let the fingers "breathe" slowly.
    //    (The whole hand's gentle rise and fall is added in titanHand.js.)
    const landmarks = blendPoses(this.poseWeights);
    const b = h.breathingAmount;
    const t = time * h.breathingSpeed;
    for (let i = 5; i < 21; i++) {
      const jointInFinger = (i - 5) % 4; // 0 = knuckle ... 3 = tip
      landmarks[i][2] += Math.sin(t * 1.3 + i * 0.35) * b * jointInFinger * 0.35;
    }

    return {
      playerId: this.playerId,
      landmarks,
      gesture: gestureFromWeights(this.poseWeights),
      worldX: this.worldX,
      worldZ: this.worldZ,
    };
  }
}
