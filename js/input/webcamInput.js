// =============================================================
// webcamInput.js — your real hand, seen by the webcam, becomes the
// titan hand.
//
// Produces the SAME hand-data format as the mouse:
//   { playerId, landmarks: [[x,y,z] x21], gesture, worldX, worldZ }
// and the same intent: { strike, grab, shield, palm, rest } (see powers.js).
//
// How it works, step by step:
//   1. Ask the browser for the camera (getUserMedia).
//   2. Load MediaPipe's HandLandmarker (only now, because it's large).
//   3. Every new video frame, it finds 21 points on your hand.
//   4. We MIRROR them (so moving right moves right), SMOOTH them
//      (to remove jitter), and read a GESTURE from finger distances.
//   5. The palm's spot in the camera picture aims the hand on the
//      battlefield, exactly like a mouse cursor would.
//
// Gestures → powers:
//   Point (index finger out) → charge a strike · open your hand → release it
//   Two fingers (index+middle) → summon a Comet Storm · open your hand → unleash it
//   Fist                     → grab a rock     · open your hand → throw it
//   Open palm, held still    → palm (shield over your shrine)
// Once a point or a fist starts an action, it lasts until the hand OPENS,
// so the fingers can wobble in between without cancelling anything.
//
// For tuning there is also a GESTURE RECORDER: G shows the live numbers on
// the preview, and keys 1–6 record a gesture for a couple of seconds and
// download it as a small file of hand coordinates (never any video).
// =============================================================

import { CONFIG, cityOuterRadius } from '../../shared/config.js';
import { POSES, LANDMARK_SCALE } from '../../shared/handPoses.js';
import { BattlefieldPointer } from './battlefieldPointer.js';

const PALM_IDS = [0, 5, 9, 13, 17];                    // wrist + four knuckles
const FINGERS = [[5, 8], [9, 12], [13, 16], [17, 20]]; // [knuckle, tip] for index..pinky

// Lines drawn on the little camera preview.
const PREVIEW_LINKS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
];

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round4 = (v) => Math.round(v * 10000) / 10000;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// ---------- Loading the hand tracker (once, shared) ----------

let landmarkerPromise = null;

function loadLandmarker() {
  if (!landmarkerPromise) {
    // If loading fails, forget the failed attempt so pressing M can retry.
    landmarkerPromise = createLandmarker().catch((err) => {
      landmarkerPromise = null;
      throw err;
    });
  }
  return landmarkerPromise;
}

async function createLandmarker() {
  const cfg = CONFIG.webcam;
  // Imported here (not at the top of the file) so mouse players never download it.
  const { FilesetResolver, HandLandmarker } = await import('@mediapipe/tasks-vision');
  const fileset = await FilesetResolver.forVisionTasks(cfg.wasmUrl);
  const options = (delegate) => ({
    baseOptions: { modelAssetPath: cfg.modelUrl, delegate },
    runningMode: 'VIDEO',
    numHands: 1,
    minHandDetectionConfidence: cfg.minDetectionConfidence,
    minHandPresenceConfidence: cfg.minDetectionConfidence,
    minTrackingConfidence: cfg.minTrackingConfidence,
  });
  // The graphics card (GPU) is much faster; fall back to the CPU if it can't be used.
  try {
    return await HandLandmarker.createFromOptions(fileset, options('GPU'));
  } catch (err) {
    console.warn('GPU hand tracking unavailable, using the CPU instead.', err);
    return HandLandmarker.createFromOptions(fileset, options('CPU'));
  }
}

// An error carrying a friendly message we can show the player.
function friendlyError(message, cause) {
  const error = new Error(message);
  error.friendly = message;
  error.cause = cause;
  return error;
}

// ---------- Webcam input ----------

export class WebcamInput {
  constructor({ camera, playerId, world, ui }) {
    this.playerId = playerId;
    this.world = world;
    this.ui = ui;
    this.aim = new BattlefieldPointer(camera, world);

    // The preview box (in index.html): the mirrored video + a canvas
    // on top that draws the tracked points.
    this.preview = document.getElementById('webcam-preview');
    this.video = this.preview.querySelector('video');
    this.overlay = this.preview.querySelector('canvas');
    this.overlayCtx = this.overlay.getContext('2d');
    this.previewOn = CONFIG.webcam.previewOnStart;

    this.enabled = false;
    this.stream = null;
    this.landmarker = null;
    this.cameraEnded = false;   // set if the camera is unplugged / stops
    this.warnedDetect = false;
    this.lowQuality = false;    // LOW quality: the tracker runs less often (see _detect)
    this.lastDetectAt = -Infinity;
    this.previewDirty = false;  // the preview is only redrawn after a new detection

    // Hand position on the battlefield (smoothed toward the target).
    const home = world.getCityCenter(playerId);
    this.worldX = this.targetX = home.x;
    this.worldZ = this.targetZ = home.z;
    this.speed = 0;

    this.rawLandmarks = null;                         // the tracker's latest points (for the preview)
    this.target = POSES.open;                         // the shape we're smoothing toward
    this.landmarks = POSES.open.map((p) => p.slice()); // the smoothed shape we output
    this._resetTracking();
  }

  _resetTracking() {
    this.lastSeen = -Infinity;  // performance.now() when a hand was last found
    this.enabledAt = performance.now();
    this.everSeen = false;
    this.lostWarned = false;
    this.lastVideoTime = -1;
    this.rawOpenness = 1;
    this.openness = 1;
    this.rawFingers = [2, 2, 2, 2]; // per-finger straightness (index..pinky)
    this.fingers = [2, 2, 2, 2];    // ...smoothed
    this.gesture = 'open';
    this.action = null;             // 'strike' | 'grab' | 'storm' | null (see update)
    // Which hand the camera sees. The 3D hand is a right hand; a left hand
    // is mirrored into a right-hand shape here, and titanHand.js flips the
    // drawing back, so it shows as a left hand without turning upside down.
    this.handedness = 'right';
    this.handCandidate = 'right';   // what this frame's hand shape says...
    this.handCandidateFor = 0;      // ...and for how many frames in a row
    this.stillFor = 0;
    this.palmActive = false;
  }

  // Starts the camera and the tracker. Throws an error with a `friendly`
  // message if anything goes wrong (inputManager then falls back to the mouse).
  // `onStatus(text)` is called with progress messages while loading.
  async enable(onStatus = () => {}) {
    if (this.enabled) return;
    const cfg = CONFIG.webcam;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw friendlyError('This browser cannot use a camera on this page (it needs https or localhost).');
    }

    // 1. The camera (the browser asks the player for permission here).
    onStatus('Asking to see your hand…');
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: cfg.videoWidth },
          height: { ideal: cfg.videoHeight },
          frameRate: { ideal: cfg.cameraFps },
          facingMode: 'user',
        },
        audio: false,
      });
    } catch (err) {
      const name = err && err.name;
      if (name === 'NotAllowedError' || name === 'SecurityError') throw friendlyError('The camera was refused.', err);
      if (name === 'NotFoundError' || name === 'OverconstrainedError') throw friendlyError('No camera was found.', err);
      if (name === 'NotReadableError') throw friendlyError('The camera is being used by another app.', err);
      throw friendlyError('The camera could not start.', err);
    }

    // 2. The hand tracker (downloaded the first time, ~10 MB).
    try {
      onStatus('Waking the eye of the titan… (loading hand tracking)');
      this.landmarker = await loadLandmarker();
      this.video.srcObject = stream;
      await this.video.play();
    } catch (err) {
      stream.getTracks().forEach((t) => t.stop());
      this.video.srcObject = null;
      throw friendlyError('The hand tracker could not load. Check your internet connection.', err);
    }

    this.stream = stream;
    this.cameraEnded = false;
    const track = stream.getVideoTracks()[0];
    if (track) track.addEventListener('ended', () => { if (this.enabled) this.cameraEnded = true; });

    this._resetTracking();
    this.enabled = true;
    this.preview.classList.remove('hidden');
    this._applyPreview();
  }

  // Stops the camera completely (its light turns off).
  disable() {
    if (!this.enabled) return;
    this.enabled = false;
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video.pause();
    this.video.srcObject = null;
    this.preview.classList.add('hidden');
    this.rawLandmarks = null;
    this._resetTracking();
  }

  // C key: show / hide the little camera preview. Returns whether it's shown.
  // ---------- Gesture recorder ----------

  toggleGestureNumbers() {
    this.showNumbers = !this.showNumbers;
    if (this.showNumbers && !this.previewOn) this.togglePreview(); // the numbers live on the preview
  }

  // Records the tracker's raw points for a few seconds, then downloads them.
  recordGesture(label) {
    if (this.recording) return;
    const seconds = CONFIG.webcam.recordSeconds;
    this.recording = { label, started: performance.now(), frames: [] };
    this.ui.showMessage(`Recording "${label}" for ${seconds} seconds… hold the gesture.`, seconds + 0.5);
  }

  _recordFrame(hand) {
    const rec = this.recording;
    if (!rec) return;
    rec.frames.push({
      t: Math.round(performance.now() - rec.started),
      // The tracker's own numbers (0..1 across the picture, not mirrored).
      landmarks: hand.map((p) => [round4(p.x), round4(p.y), round4(p.z)]),
      // ...and what the game made of them.
      fingers: this.rawFingers.map(round4),
      openness: round4(this.rawOpenness),
      gesture: this.gesture,
      handedness: this.handedness,
    });
  }

  _finishRecording() {
    const rec = this.recording;
    if (!rec || performance.now() - rec.started < CONFIG.webcam.recordSeconds * 1000) return;
    this.recording = null;
    if (!rec.frames.length) {
      this.ui.showMessage('No hand was seen, so nothing was saved. Try again.', 3);
      return;
    }
    const data = {
      label: rec.label,
      recordedAt: new Date().toISOString(),
      video: { width: this.video.videoWidth, height: this.video.videoHeight },
      thresholds: {
        fistRatio: CONFIG.webcam.fistRatio, openRatio: CONFIG.webcam.openRatio,
        pointIndexEnter: CONFIG.webcam.pointIndexEnter, pointOthersEnter: CONFIG.webcam.pointOthersEnter,
      },
      frames: rec.frames,
    };
    const name = `gesture-${rec.label}-${Date.now()}.json`;
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    this.ui.showMessage(`Saved ${name} (${rec.frames.length} frames). Put it in the gesture_samples folder.`, 4);
  }

  togglePreview() {
    this.previewOn = !this.previewOn;
    this._applyPreview();
    return this.previewOn;
  }

  _applyPreview() {
    // Hidden with opacity (not display: none) so the video keeps playing for the tracker.
    this.preview.classList.toggle('preview-off', !this.previewOn);
  }

  // Puts the hand at a spot (used when switching from the mouse, so the hand doesn't jump).
  setPosition(x, z) {
    this.worldX = this.targetX = x;
    this.worldZ = this.targetZ = z;
  }

  getIntent() {
    const on = this.enabled;
    return {
      strike: on && this.action === 'strike', // started by pointing
      grab: on && this.action === 'grab',     // started by a fist
      storm: on && this.action === 'storm',   // started by two fingers
      shield: false,
      // Open palm held still: shield over your shrine, nurture elsewhere in
      // your city. Only over your own city: an open hand resting over a
      // rival (e.g. right after a strike) is just a hand at rest.
      palm: this.palmActive && this._overOwnCity(),
      // A hand that isn't doing anything nurtures damage beneath it in your city.
      rest: on && this.action === null && this.gesture !== 'fist',
    };
  }

  _overOwnCity() {
    const home = this.world.getCityCenter(this.playerId);
    return Math.hypot(this.worldX - home.x, this.worldZ - home.z) < cityOuterRadius() + 1;
  }

  // ---------- Reading the camera ----------

  // Runs the tracker on the newest video frame (if there is a new one).
  // The tracker is expensive, so it runs at most `detectFps` times a
  // second; the hand is smoothed every frame in between (see update).
  _detect() {
    const v = this.video;
    if (!this.landmarker || v.readyState < 2 || !v.videoWidth) return;
    if (v.currentTime === this.lastVideoTime) return; // same frame as last time
    const cfg = CONFIG.webcam;
    const fps = this.lowQuality ? cfg.detectFpsLow : cfg.detectFps;
    const now = performance.now();
    // (A little slack, so a 30 fps camera isn't cut to 15 by timing jitter.)
    if (now - this.lastDetectAt < (1000 / fps) * 0.85) return;
    this.lastDetectAt = now;
    this.lastVideoTime = v.currentTime;
    this.previewDirty = true;

    let result;
    try {
      result = this.landmarker.detectForVideo(v, now);
    } catch (err) {
      if (!this.warnedDetect) { console.warn('Hand tracking failed on a frame.', err); this.warnedDetect = true; }
      return;
    }
    const hand = result && result.landmarks && result.landmarks[0];
    if (!hand) { this.rawLandmarks = null; return; }

    this.rawLandmarks = hand;
    this.lastSeen = performance.now();
    this.everSeen = true;
    this._readHand(hand, v.videoWidth / v.videoHeight);
    this._recordFrame(hand);
  }

  // Left or right hand? Going from the wrist, the index knuckle and the
  // pinky knuckle sit in one order for a right hand and the opposite
  // order for a left hand (a mirror image). If they're in the "left"
  // order, the hand gets mirrored, so the 3D hand can never end up
  // upside down, whichever hand you use or whichever side faces the camera.
  // When the hand is seen edge-on the order is unclear, so the old answer is
  // kept; and it only switches after a few frames in a row agree.
  _readHandedness(pts) {
    const cfg = CONFIG.webcam;
    const ax = pts[17][0] - pts[5][0], ay = pts[17][1] - pts[5][1]; // index → pinky knuckle
    const fx = pts[9][0] - pts[0][0], fy = pts[9][1] - pts[0][1];   // wrist → middle knuckle
    const order = (ay * fx - ax * fy) / ((Math.hypot(ax, ay) * Math.hypot(fx, fy)) || 1e-6);

    let seen = this.handCandidate;
    if (order > cfg.handednessThreshold) seen = 'right';
    else if (order < -cfg.handednessThreshold) seen = 'left';

    if (seen === this.handCandidate) this.handCandidateFor++;
    else { this.handCandidate = seen; this.handCandidateFor = 1; }
    if (this.handCandidateFor >= cfg.handednessFrames) this.handedness = seen;
  }

  // Turns the tracker's 21 points into: an aim point, an openness value,
  // and a hand shape in the same units as the preset poses.
  _readHand(hand, aspect) {
    const cfg = CONFIG.webcam;

    // MIRROR x, and put x/y/z in the same units. (MediaPipe measures x and
    // depth z relative to the picture's width, but y relative to its height.)
    const pts = hand.map((p) => [(1 - p.x) * aspect, p.y, p.z * aspect]);

    // AIM: the palm center in the (mirrored) picture works like a mouse cursor.
    let px = 0, py = 0;
    for (const i of PALM_IDS) { px += 1 - hand[i].x; py += hand[i].y; }
    px /= PALM_IDS.length;
    py /= PALM_IDS.length;
    const sx = clamp((px - cfg.pointerCenter[0]) * 2 * cfg.pointerGain, -1.05, 1.05);
    const sy = clamp(-(py - cfg.pointerCenter[1]) * 2 * cfg.pointerGain, -1.05, 1.05);
    const spot = this.aim.toWorld(sx, sy);
    if (spot) { this.targetX = spot.x; this.targetZ = spot.z; }

    // OPENNESS: for each finger, (wrist→tip) ÷ (wrist→knuckle).
    // About 2 for a straight finger, about 1 when curled into the palm.
    let ratio = 0;
    FINGERS.forEach(([knuckle, tip], i) => {
      const r = dist(pts[tip], pts[0]) / (dist(pts[knuckle], pts[0]) || 1e-6);
      this.rawFingers[i] = r; // kept per finger, to recognise pointing
      ratio += r;
    });
    ratio /= FINGERS.length;
    this.rawOpenness = clamp((ratio - cfg.fistRatio) / (cfg.openRatio - cfg.fistRatio), 0, 1);

    // SHAPE: wrist at the same spot and the same size as the preset poses,
    // so moving closer to / further from the camera doesn't change anything.
    // LEFT OR RIGHT: decided from the hand's own shape (see _readHandedness).
    // A left hand is mirrored (left ↔ right) so it has a right hand's shape.
    this._readHandedness(pts);
    const w = pts[0];
    const k = LANDMARK_SCALE / (dist(pts[0], pts[9]) || 1e-6);
    const mirror = this.handedness === 'left' ? -1 : 1;
    this.target = pts.map(([x, y, z]) => [
      0.5 + (x - w[0]) * k * mirror,
      0.5 + (y - w[1]) * k,
      (z - w[2]) * k * cfg.depthScale,
    ]);
  }

  // Pointing: the index finger straight while the other three are curled.
  // (Thresholds loosen once pointing has started, so it doesn't flicker.)
  _isPointing() {
    const c = CONFIG.webcam;
    const [index, ...others] = this.fingers;
    const rest = others.reduce((a, b) => a + b, 0) / others.length;
    if (this.gesture === 'point') return index >= c.pointIndexExit && rest <= c.pointOthersExit;
    return index >= c.pointIndexEnter && rest <= c.pointOthersEnter;
  }

  // Two fingers: index AND middle straight, ring and pinky curled.
  // (Uses the same thresholds as pointing.)
  _isTwoFingers() {
    const c = CONFIG.webcam;
    const [index, middle, ring, pinky] = this.fingers;
    const held = this.gesture === 'two';
    const straight = held ? c.pointIndexExit : c.pointIndexEnter;
    const curled = held ? c.pointOthersExit : c.pointOthersEnter;
    return index >= straight && middle >= straight && (ring + pinky) / 2 <= curled;
  }

  // Two / point / fist / cupped / open, with two thresholds each so it doesn't flicker.
  _nextGesture(o) {
    const c = CONFIG.webcam;
    if (this._isTwoFingers()) return 'two';
    if (this._isPointing()) return 'point';
    if (this.gesture === 'point' || this.gesture === 'two') return o <= c.fistEnter ? 'fist' : o >= c.openEnter ? 'open' : 'cupped';
    if (this.gesture === 'fist') {
      if (o <= c.fistExit) return 'fist';
      return o >= c.openEnter ? 'open' : 'cupped';
    }
    if (this.gesture === 'open') {
      if (o >= c.openExit) return 'open';
      return o <= c.fistEnter ? 'fist' : 'cupped';
    }
    if (o <= c.fistEnter) return 'fist';
    if (o >= c.openEnter) return 'open';
    return 'cupped';
  }

  // ---------- Every frame ----------

  update(dt) {
    const cfg = CONFIG.webcam;
    if (this.enabled) this._detect();

    const now = performance.now();
    // Short dropouts (motion blur when you open your fist fast) are ignored.
    const tracking = this.enabled && (now - this.lastSeen) / 1000 < cfg.lostGraceSeconds;

    // Lost the hand: stay where it was, relax the fingers open (no stuck charge).
    if (!tracking) {
      this.target = POSES.open;
      this.rawOpenness = 1;
      this.rawFingers = [2, 2, 2, 2];
    }

    // SMOOTH the finger shape and the openness (lerp toward the target).
    const kShape = 1 - Math.exp(-(tracking ? cfg.landmarkSmoothing : cfg.poseFadeSpeed) * dt);
    for (let i = 0; i < 21; i++) {
      const p = this.landmarks[i], t = this.target[i];
      p[0] += (t[0] - p[0]) * kShape;
      p[1] += (t[1] - p[1]) * kShape;
      p[2] += (t[2] - p[2]) * kShape;
    }
    this.openness += (this.rawOpenness - this.openness) * kShape;
    for (let i = 0; i < 4; i++) this.fingers[i] += (this.rawFingers[i] - this.fingers[i]) * kShape;

    // SMOOTH the position, and measure how fast the hand moves.
    const kPos = 1 - Math.exp(-cfg.positionSmoothing * dt);
    const oldX = this.worldX, oldZ = this.worldZ;
    this.worldX += (this.targetX - this.worldX) * kPos;
    this.worldZ += (this.targetZ - this.worldZ) * kPos;
    const instantSpeed = dt > 0 ? Math.hypot(this.worldX - oldX, this.worldZ - oldZ) / dt : 0;
    this.speed += (instantSpeed - this.speed) * (1 - Math.exp(-10 * dt));

    // GESTURE.
    this.gesture = tracking ? this._nextGesture(this.openness) : 'open';

    // ACTION: pointing starts a strike charge, a fist grabs. Either lasts
    // until the hand opens (that's the release / the throw).
    if (this.action === null) {
      if (this.gesture === 'point') this.action = 'strike';
      else if (this.gesture === 'two') this.action = 'storm';
      else if (this.gesture === 'fist') this.action = 'grab';
    } else if (this.gesture === 'open') {
      this.action = null;
    }

    // OPEN PALM HELD STILL → palm power. Once active, slow moves are fine
    // (nurture follows your palm); a fast sweep or closing the hand ends it.
    const openAndSeen = tracking && this.gesture === 'open';
    if (!openAndSeen) {
      this.stillFor = 0;
      this.palmActive = false;
    } else if (this.palmActive) {
      if (this.speed > cfg.moveBreakSpeed) { this.palmActive = false; this.stillFor = 0; }
    } else {
      this.stillFor = this.speed < cfg.stillSpeed ? this.stillFor + dt : 0;
      if (this.stillFor >= cfg.stillTime) this.palmActive = true;
    }

    // Tell the player if the camera can't see their hand.
    if (this.enabled) {
      if (tracking) this.lostWarned = false;
      const lostSeconds = (now - Math.max(this.lastSeen, this.enabledAt)) / 1000;
      if (!this.lostWarned && lostSeconds > cfg.lostMessageSeconds) {
        this.lostWarned = true;
        this.ui.showMessage(this.everSeen
          ? 'The titan has lost sight of your hand. Raise it before the camera.'
          : 'Raise your hand before the camera.', 3.5);
      }
      // Redraw the preview only when there is something new to show.
      if (this.previewOn && this.previewDirty) {
        this.previewDirty = false;
        this._drawPreview();
      }
      this._finishRecording();
    }

    return {
      playerId: this.playerId,
      landmarks: this.landmarks.map((p) => p.slice()),
      gesture: this.gesture,
      handedness: this.handedness, // 'left' or 'right' (mouse and AI hands are always right)
      worldX: this.worldX,
      worldZ: this.worldZ,
    };
  }

  // Draws the tracked points over the little mirrored video.
  _drawPreview() {
    const c = this.overlay, g = this.overlayCtx, v = this.video;
    if (v.videoWidth && (c.width !== v.videoWidth || c.height !== v.videoHeight)) {
      c.width = v.videoWidth;
      c.height = v.videoHeight;
    }
    g.clearRect(0, 0, c.width, c.height);
    const hand = this.rawLandmarks;
    if (!hand) return;

    const color = this.gesture === 'fist' ? '#ffb060'
      : this.gesture === 'point' ? '#ff5a3c'
      : this.gesture === 'two' ? '#c88cff'
      : this.palmActive ? '#ffd27a'
      : this.gesture === 'cupped' ? '#ffb060' : '#e9dccb';
    const X = (p) => (1 - p.x) * c.width; // mirrored, like the video
    const Y = (p) => p.y * c.height;

    g.lineWidth = 3;
    g.strokeStyle = color;
    g.globalAlpha = 0.8;
    g.beginPath();
    for (const [a, b] of PREVIEW_LINKS) {
      g.moveTo(X(hand[a]), Y(hand[a]));
      g.lineTo(X(hand[b]), Y(hand[b]));
    }
    g.stroke();
    g.globalAlpha = 1;
    g.fillStyle = color;
    for (const p of hand) {
      g.beginPath();
      g.arc(X(p), Y(p), 5, 0, Math.PI * 2);
      g.fill();
    }

    // Which gesture the game is reading (useful for tuning config.js).
    const label = this.gesture === 'open' && this.palmActive ? 'open · still'
      : this.action === 'strike' ? `${this.gesture} · charging`
      : this.action === 'grab' ? `${this.gesture} · grabbing`
      : this.action === 'storm' ? `${this.gesture} · summoning`
      : this.gesture;
    g.font = 'bold 26px Arial, Helvetica, sans-serif';
    g.fillStyle = 'rgba(0, 0, 0, 0.6)';
    g.fillText(label.toUpperCase(), 18, 46);
    g.fillStyle = color;
    g.fillText(label.toUpperCase(), 16, 44);

    // G: the live numbers the gestures are read from (for tuning config.js).
    if (this.showNumbers) {
      const [i, m, r, p] = this.fingers;
      const lines = [
        `fingers  I ${i.toFixed(2)}  M ${m.toFixed(2)}  R ${r.toFixed(2)}  P ${p.toFixed(2)}`,
        `openness ${this.openness.toFixed(2)} · ${this.handedness} hand`,
      ];
      g.font = '20px Arial, Helvetica, sans-serif';
      lines.forEach((text, k) => {
        const y = c.height - 20 - (lines.length - 1 - k) * 28;
        g.fillStyle = 'rgba(0, 0, 0, 0.65)';
        g.fillText(text, 18, y + 2);
        g.fillStyle = '#f4e7d4';
        g.fillText(text, 16, y);
      });
    }
    if (this.recording) {
      g.fillStyle = '#ff3b2f';
      g.beginPath();
      g.arc(c.width - 28, 30, 12, 0, Math.PI * 2);
      g.fill();
    }
  }
}
