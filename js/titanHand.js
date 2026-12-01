// =============================================================
// titanHand.js — draws a LIST of colossal hands (yours, the AI god's,
// and later other players') plus the shadows they cast.
//
// Each hand follows the 21 landmarks. It is drawn with the sculpted
// model from Blender (handModel.js) once that has loaded; until then,
// or if it can't load, with the classic stone knuckles and bones.
// It only READS the hand data; it never changes the game.
// =============================================================

import * as THREE from 'three';
import { CONFIG } from '../shared/config.js';
import { chargeProgress } from '../shared/rules.js';
import { loadHandModel, SkinnedHand } from './handModel.js';

// The cracks' color while a strike is fully charged.
const CHARGE_RED = new THREE.Color(1, 0.12, 0.06);

// Which landmarks are connected by a bone, and how thick each bone is.
const BONES = [
  // thumb
  [0, 1, 0.2], [1, 2, 0.17], [2, 3, 0.15], [3, 4, 0.13],
  // index, middle, ring, pinky
  [5, 6, 0.14], [6, 7, 0.12], [7, 8, 0.1],
  [9, 10, 0.15], [10, 11, 0.13], [11, 12, 0.11],
  [13, 14, 0.14], [14, 15, 0.12], [15, 16, 0.1],
  [17, 18, 0.12], [18, 19, 0.1], [19, 20, 0.09],
  // palm frame
  [0, 5, 0.17], [0, 17, 0.17], [5, 9, 0.15], [9, 13, 0.15], [13, 17, 0.15], [0, 9, 0.16], [0, 13, 0.16],
];
// Radius of the knuckle at each landmark (in palm-lengths).
const JOINT_RADII = [
  0.26, 0.2, 0.17, 0.15, 0.13,
  0.17, 0.14, 0.12, 0.11,
  0.18, 0.15, 0.13, 0.12,
  0.17, 0.14, 0.12, 0.11,
  0.15, 0.12, 0.1, 0.09,
];
const PALM_IDS = [0, 5, 9, 13, 17];

// ---------- Procedural textures (drawn on canvases, no image files) ----------

function makeCrackTexture() {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  g.fillStyle = '#000';
  g.fillRect(0, 0, size, size);
  g.strokeStyle = '#fff';
  g.shadowColor = '#fff';
  g.lineCap = 'round';
  // Wandering, branching cracks.
  const crack = (x, y, angle, length, width) => {
    g.lineWidth = width;
    g.shadowBlur = width * 4;
    g.beginPath();
    g.moveTo(x, y);
    for (let i = 0; i < length; i++) {
      angle += (Math.random() - 0.5) * 0.9;
      x += Math.cos(angle) * 9;
      y += Math.sin(angle) * 9;
      g.lineTo(x, y);
      if (Math.random() < 0.12 && width > 0.8) crack(x, y, angle + (Math.random() - 0.5) * 2, length * 0.5, width * 0.6);
    }
    g.stroke();
  };
  for (let i = 0; i < 22; i++) {
    crack(Math.random() * size, Math.random() * size, Math.random() * Math.PI * 2, 10 + Math.random() * 20, 1 + Math.random() * 2.2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function makeStoneTexture() {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  g.fillStyle = '#6a625c';
  g.fillRect(0, 0, size, size);
  for (let i = 0; i < 900; i++) {
    const v = 60 + Math.random() * 80;
    g.fillStyle = `rgba(${v},${v * 0.93},${v * 0.88},${0.08 + Math.random() * 0.15})`;
    const r = 2 + Math.random() * 14;
    g.beginPath();
    g.arc(Math.random() * size, Math.random() * size, r, 0, Math.PI * 2);
    g.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeShadowTexture() {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(0,0,0,1)');
  grad.addColorStop(0.45, 'rgba(0,0,0,0.6)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(c);
}

let sharedTextures = null;
function textures() {
  if (!sharedTextures) {
    sharedTextures = { crack: makeCrackTexture(), stone: makeStoneTexture(), shadow: makeShadowTexture() };
  }
  return sharedTextures;
}

// ---------- One hand ----------

class HandVisual {
  constructor(scene, color) {
    const t = textures();
    this.scene = scene;
    this.color = new THREE.Color(color);
    this.group = new THREE.Group();
    this.group.rotation.order = 'YXZ'; // turn (yaw) first, then tilt, then bank
    scene.add(this.group);

    this.material = new THREE.MeshStandardMaterial({
      color: 0x8a817a,
      map: t.stone,
      roughness: 0.78,
      metalness: 0.45,
      emissive: this.color,
      emissiveMap: t.crack,
      emissiveIntensity: CONFIG.hand.crackGlow,
    });

    this.joints = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 2), this.material, 21);
    this.bones = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.85, 1, 1, 10, 1), this.material, BONES.length);
    this.palm = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), this.material);
    for (const m of [this.joints, this.bones, this.palm]) {
      m.castShadow = true;
      m.frustumCulled = false;
      this.group.add(m);
    }

    // Soft dark blob on the ground under the hand (in addition to the
    // real cast shadow) so you always see where the hand will land.
    this.shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({
        map: t.shadow, transparent: true, depthWrite: false, color: 0x000000,
        opacity: CONFIG.hand.shadowOpacity, polygonOffset: true, polygonOffsetFactor: -2,
      })
    );
    this.shadow.rotation.x = -Math.PI / 2;
    scene.add(this.shadow);

    // A faint ring marking the exact spot beneath the palm.
    this.marker = new THREE.Mesh(
      new THREE.RingGeometry(0.85, 1, 48),
      new THREE.MeshBasicMaterial({
        color: this.color, transparent: true, opacity: 0.35, depthWrite: false,
        blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      })
    );
    this.marker.rotation.x = -Math.PI / 2;
    scene.add(this.marker);

    // Reusable math objects (avoids creating garbage every frame).
    this.points = Array.from({ length: 21 }, () => new THREE.Vector3());
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._s = new THREE.Vector3();
    this._v = new THREE.Vector3();
    this._up = new THREE.Vector3(0, 1, 0);
    this.prevX = null;
    this.prevZ = null;
    this.bank = 0;
  }

  // Swaps the classic sphere hand for the sculpted model.
  attachModel(model) {
    this.skinned = new SkinnedHand(model, this.color);
    this.group.add(this.skinned.mesh);
    for (const m of [this.joints, this.bones, this.palm]) m.visible = false;
  }

  // Positions every joint and bone from the 21 landmarks.
  // `charge` (0..1) is how far along this god's strike charge is.
  setFromHandData(hand, facingAngle, groundY, dt, time, charge = 0) {
    const cfg = CONFIG.hand;
    const lm = hand.landmarks;

    // Palm center in landmark space.
    let cx = 0, cy = 0, cz = 0;
    for (const i of PALM_IDS) { cx += lm[i][0]; cy += lm[i][1]; cz += lm[i][2]; }
    cx /= 5; cy /= 5; cz /= 5;
    // Size: wrist→middle knuckle always becomes `cfg.size` world units,
    // whether the landmarks came from the mouse poses or a real webcam hand.
    const palmLen = Math.hypot(lm[9][0] - lm[0][0], lm[9][1] - lm[0][1], lm[9][2] - lm[0][2]) || 1e-3;
    const k = cfg.size / palmLen;

    // Landmark space → hand space:
    //   image x → right, image y (down the picture) → toward the viewer,
    //   depth → up/down (fingers curl down toward the ground).
    for (let i = 0; i < 21; i++) {
      this.points[i].set((lm[i][0] - cx) * k, (lm[i][2] - cz) * k * cfg.depthScale, (lm[i][1] - cy) * k);
    }

    // The sculpted model bends to the landmarks; the classic hand is hidden.
    if (this.skinned) this.skinned.pose(this.points);
    else this._poseClassic(cfg);

    this._placeAndGlow(hand, facingAngle, groundY, dt, time, charge);
  }

  // The classic hand: spheres at the joints, stretched cylinders between.
  _poseClassic(cfg) {
    // Joints.
    for (let i = 0; i < 21; i++) {
      const r = JOINT_RADII[i] * cfg.size;
      this._s.set(r, r, r);
      this._q.identity();
      this.joints.setMatrixAt(i, this._m.compose(this.points[i], this._q, this._s));
    }
    this.joints.instanceMatrix.needsUpdate = true;

    // Bones: a cylinder stretched between two joints.
    BONES.forEach(([a, b, radius], i) => {
      const pa = this.points[a], pb = this.points[b];
      this._v.subVectors(pb, pa);
      const len = this._v.length() || 1e-3;
      this._q.setFromUnitVectors(this._up, this._v.divideScalar(len));
      const r = radius * cfg.size;
      this._s.set(r, len, r);
      const mid = this._v.copy(pa).add(pb).multiplyScalar(0.5);
      this.bones.setMatrixAt(i, this._m.compose(mid, this._q, this._s));
    });
    this.bones.instanceMatrix.needsUpdate = true;

    // Palm: a thick flattened slab oriented between the knuckles and the wrist.
    const p0 = this.points[0], p5 = this.points[5], p9 = this.points[9], p17 = this.points[17];
    const across = new THREE.Vector3().subVectors(p17, p5);
    const back = new THREE.Vector3().subVectors(p0, p9);
    const width = across.length();
    const length = back.length();
    across.normalize();
    back.normalize();
    const normal = new THREE.Vector3().crossVectors(back, across).normalize();
    across.crossVectors(normal, back).normalize();
    this._m.makeBasis(across, normal, back);
    this.palm.quaternion.setFromRotationMatrix(this._m);
    this.palm.position.set(0, 0, 0).addScaledVector(p0, 0.25).addScaledVector(p9, 0.75)
      .lerp(new THREE.Vector3().addVectors(p5, p17).multiplyScalar(0.5), 0.3);
    this.palm.scale.set(width * 0.62 + 0.15 * cfg.size, 0.2 * cfg.size, length * 0.58);
  }

  // Hovering, banking, crack glow and the ground shadow (both hand styles).
  _placeAndGlow(hand, facingAngle, groundY, dt, time, charge) {
    const cfg = CONFIG.hand;

    // Place the whole hand above its target point.
    const bob = Math.sin(time * cfg.breathingSpeed) * 0.35;
    this.group.position.set(hand.worldX, cfg.hoverHeight + bob, hand.worldZ);

    // Bank gently when sweeping sideways (feels heavy and alive).
    if (this.prevX !== null && dt > 0) {
      const vx = (hand.worldX - this.prevX) / dt;
      const vz = (hand.worldZ - this.prevZ) / dt;
      // Sideways speed relative to where the fingers point.
      const sideways = vx * Math.sin(facingAngle) - vz * Math.cos(facingAngle);
      const goal = THREE.MathUtils.clamp(-sideways * cfg.bankAmount, -0.4, 0.4);
      this.bank += (goal - this.bank) * (1 - Math.exp(-5 * dt));
    }
    this.prevX = hand.worldX;
    this.prevZ = hand.worldZ;

    // Fingers point from the owner's city toward the abyss.
    this.group.rotation.set(-cfg.tiltDown, Math.PI / 2 - facingAngle, this.bank);
    // A left hand arrives mirrored into a right-hand shape (see webcamInput.js);
    // flipping the drawing left ↔ right turns it back into a left hand.
    this.group.scale.x = hand.handedness === 'left' ? -1 : 1;

    // Glowing cracks pulse slowly. They burn brighter in a fist, and as a
    // strike charges they turn crimson and flare; at full charge they flicker.
    const fistBoost = hand.gesture === 'fist' || hand.gesture === 'point' ? 1.6 : 1;
    const chargeBoost = 1 + charge * cfg.chargeGlow;
    const pulse = charge >= 1 ? 0.85 + 0.3 * Math.sin(time * 22) : 0.85 + 0.2 * Math.sin(time * 1.7);
    const materials = this.skinned ? [this.material, this.skinned.material] : [this.material];
    for (const m of materials) {
      m.emissive.copy(this.color).lerp(CHARGE_RED, charge);
      m.emissiveIntensity = cfg.crackGlow * fistBoost * chargeBoost * pulse;
    }

    // Ground shadow + marker (hidden over the abyss).
    const overGround = Number.isFinite(groundY);
    this.shadow.visible = this.marker.visible = overGround;
    if (overGround) {
      const s = cfg.size * 2.6;
      this.shadow.position.set(hand.worldX, groundY + 0.06, hand.worldZ);
      this.shadow.scale.set(s, s * 1.25, 1);
      this.shadow.rotation.z = Math.PI / 2 - facingAngle;
      const pulse = 1 + Math.sin(time * 3) * 0.05;
      this.marker.position.set(hand.worldX, groundY + 0.08, hand.worldZ);
      this.marker.scale.setScalar(cfg.size * 0.45 * pulse);
    }
  }

  dispose() {
    this.scene.remove(this.group, this.shadow, this.marker);
    for (const m of [this.joints, this.bones, this.palm, this.shadow, this.marker]) m.geometry.dispose();
    this.material.dispose();
    if (this.skinned) this.skinned.dispose();
    this.shadow.material.dispose();
    this.marker.material.dispose();
  }
}

// ---------- The list of all hands ----------

export class TitanHandRenderer {
  constructor(scene, world) {
    this.scene = scene;
    this.world = world;
    this.visuals = new Map(); // playerId → HandVisual
    this.model = null;        // the sculpted hand, once loaded

    if (CONFIG.hand.model.enabled) {
      loadHandModel().then((model) => {
        if (!model) return; // failed: keep the classic hand
        this.model = model;
        for (const visual of this.visuals.values()) visual.attachModel(model);
      });
    }
  }

  // Removes every hand (a new round: colors may have changed with the city slots).
  reset() {
    for (const visual of this.visuals.values()) visual.dispose();
    this.visuals.clear();
  }

  // `hands` is a list of hand-data objects; `players` is the player list.
  // `state` (optional) is only read, to make charging hands glow.
  update(hands, players, dt, time, state = null) {
    const present = new Set();
    for (const hand of hands) {
      present.add(hand.playerId);
      let visual = this.visuals.get(hand.playerId);
      if (!visual) {
        const player = players.find((p) => p.id === hand.playerId);
        visual = new HandVisual(this.scene, player ? player.color : '#ffffff');
        if (this.model) visual.attachModel(this.model);
        this.visuals.set(hand.playerId, visual);
      }
      const facing = this.world.getCityAngle(hand.playerId);
      const groundY = this.world.getGroundHeight(hand.worldX, hand.worldZ);
      const charge = state ? chargeProgress(state, hand.playerId) : 0;
      visual.setFromHandData(hand, facing, groundY, dt, time, charge);
    }
    // Remove hands that are no longer present.
    for (const [id, visual] of this.visuals) {
      if (!present.has(id)) { visual.dispose(); this.visuals.delete(id); }
    }
  }
}
