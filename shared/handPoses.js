// =============================================================
// handPoses.js — preset hand shapes (open, fist, cupped, palm-down, point, two)
// written in the SAME 21-landmark format that MediaPipe produces
// from a webcam. Mouse mode and the AI god blend between these, so
// every hand in the game is drawn the same way.
//
// Landmark numbering (same as MediaPipe):
//   0 wrist
//   1-4  thumb  (base → tip)
//   5-8  index  (knuckle → tip)
//   9-12 middle
//   13-16 ring
//   17-20 pinky
//
// Landmark coordinates are [x, y, z] like a webcam image:
//   x: left → right, y: top → bottom (toward the player = down the image),
//   z: depth (negative = fingers curling DOWN toward the ground).
// =============================================================

// Converts our hand-space units (wrist→middle knuckle = 1) to landmark units.
export const LANDMARK_SCALE = 0.12;

// Knuckle positions and finger proportions for index, middle, ring, pinky.
// Hand space: x = right, y = up, z = toward the player (fingers point to -z).
const FINGERS = [
  { base: [-0.34, 0.0, -0.92], yaw: -0.12, lengths: [0.40, 0.25, 0.21], arch: 0.08 },
  { base: [-0.11, 0.02, -1.0], yaw: -0.03, lengths: [0.45, 0.28, 0.23], arch: 0.0 },
  { base: [0.12, 0.01, -0.96], yaw: 0.06, lengths: [0.42, 0.26, 0.21], arch: 0.04 },
  { base: [0.33, -0.01, -0.86], yaw: 0.15, lengths: [0.33, 0.20, 0.18], arch: 0.12 },
];
const THUMB = { base: [-0.26, -0.06, -0.22], lengths: [0.32, 0.30, 0.25] };

// Direction for a heading (yaw: left/right) and a curl (pitch: downward).
function direction(yaw, pitch) {
  return [Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
}

// Builds 21 landmarks from a few simple "muscle" settings.
//   spread:  how far the fingers fan apart
//   curl:    [knuckle, middle joint, tip joint] bend for the four fingers
//   fingerCurls: optional, a separate curl for each finger (index..pinky)
//   thumb:   { yaw, inward, pitch } how the thumb points and folds
//   arch:    how much the palm cups (outer knuckles drop)
function buildPose({ spread, curl, fingerCurls = null, thumb, arch = 0 }) {
  const points = new Array(21);
  points[0] = [0, 0, 0]; // wrist

  // Thumb (landmarks 1-4).
  let p = [THUMB.base[0], THUMB.base[1] - arch * 0.1, THUMB.base[2]];
  points[1] = p;
  let yaw = thumb.yaw;
  let pitch = 0;
  for (let j = 0; j < 3; j++) {
    pitch += thumb.pitch;
    const d = direction(yaw, pitch);
    p = [p[0] + d[0] * THUMB.lengths[j], p[1] + d[1] * THUMB.lengths[j], p[2] + d[2] * THUMB.lengths[j]];
    points[2 + j] = p;
    yaw += thumb.inward;
  }

  // Four fingers (landmarks 5-20).
  FINGERS.forEach((f, fi) => {
    const start = 5 + fi * 4;
    let q = [f.base[0], f.base[1] - arch * f.arch, f.base[2]];
    points[start] = q;
    const fyaw = f.yaw * spread;
    const c = fingerCurls ? fingerCurls[fi] : curl;
    let fpitch = 0;
    for (let j = 0; j < 3; j++) {
      fpitch += c[j];
      const d = direction(fyaw, fpitch);
      q = [q[0] + d[0] * f.lengths[j], q[1] + d[1] * f.lengths[j], q[2] + d[2] * f.lengths[j]];
      points[start + 1 + j] = q;
    }
  });

  // Hand space → landmark format (x, image-y, depth).
  return points.map(([x, y, z]) => [
    0.5 + x * LANDMARK_SCALE,
    0.5 + z * LANDMARK_SCALE,
    y * LANDMARK_SCALE,
  ]);
}

export const POSES = {
  // Fingers spread wide, relaxed.
  open: buildPose({
    spread: 1.7,
    curl: [-0.04, 0.06, 0.05],
    thumb: { yaw: -1.1, inward: 0.1, pitch: 0.1 },
  }),
  // A clenched fist: fingers rolled under, thumb wrapped across.
  fist: buildPose({
    spread: 0.35,
    curl: [1.45, 1.7, 1.1],
    thumb: { yaw: -0.5, inward: 0.75, pitch: 0.45 },
    arch: 0.4,
  }),
  // A cupped hand, as if cradling light.
  cupped: buildPose({
    spread: 0.9,
    curl: [0.45, 0.55, 0.35],
    thumb: { yaw: -0.8, inward: 0.3, pitch: 0.35 },
    arch: 1.0,
  }),
  // Pointing: the index finger straight out, the others curled into the
  // palm, the thumb tucked. Used while charging a strike.
  point: buildPose({
    spread: 0.35,
    curl: [1.45, 1.7, 1.1],
    fingerCurls: [[-0.02, 0.04, 0.03], [1.45, 1.7, 1.1], [1.45, 1.7, 1.1], [1.4, 1.65, 1.1]],
    thumb: { yaw: -0.5, inward: 0.75, pitch: 0.45 },
    arch: 0.3,
  }),
  // Two fingers out (index and middle), the others curled: summoning a
  // Comet Storm.
  two: buildPose({
    spread: 0.9,
    curl: [1.45, 1.7, 1.1],
    fingerCurls: [[-0.02, 0.04, 0.03], [-0.02, 0.04, 0.03], [1.45, 1.7, 1.1], [1.4, 1.65, 1.1]],
    thumb: { yaw: -0.5, inward: 0.75, pitch: 0.45 },
    arch: 0.3,
  }),
  // Flat, fingers together, held protectively over the city.
  palmDown: buildPose({
    spread: 0.3,
    curl: [-0.05, 0.02, 0.02],
    thumb: { yaw: -0.35, inward: 0.05, pitch: 0.05 },
  }),
};

export const POSE_NAMES = Object.keys(POSES);

// Mixes poses together. `weights` looks like { open: 0.7, fist: 0.3 }.
// Returns 21 [x, y, z] landmarks.
export function blendPoses(weights) {
  const out = [];
  let total = 0;
  for (const name of POSE_NAMES) total += weights[name] || 0;
  if (total <= 0) total = 1;
  for (let i = 0; i < 21; i++) {
    let x = 0, y = 0, z = 0;
    for (const name of POSE_NAMES) {
      const w = (weights[name] || 0) / total;
      if (!w) continue;
      const lm = POSES[name][i];
      x += lm[0] * w; y += lm[1] * w; z += lm[2] * w;
    }
    out.push([x, y, z]);
  }
  return out;
}

// Moves the current pose weights a little toward a target pose each frame,
// so the hand morphs smoothly instead of snapping.
export function stepPoseWeights(weights, targetName, rate, dt) {
  const k = 1 - Math.exp(-rate * dt);
  for (const name of POSE_NAMES) {
    const goal = name === targetName ? 1 : 0;
    weights[name] = (weights[name] || 0) + (goal - (weights[name] || 0)) * k;
  }
  return weights;
}

// The gesture name a pose blend reads as (palm-down counts as "open").
export function gestureFromWeights(weights) {
  let best = 'open', bestW = -1;
  for (const name of POSE_NAMES) {
    if ((weights[name] || 0) > bestW) { bestW = weights[name]; best = name; }
  }
  return best === 'palmDown' ? 'open' : best;
}
