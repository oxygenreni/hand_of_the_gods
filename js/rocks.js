// =============================================================
// rocks.js — draws the throwable rocks. It only READS the game
// state (state.rocks); rules.js decides where they are and what
// they hit.
//
//   on the ground → resting on the land (the one under YOUR hand
//                   glows in your color when you can grab it)
//   held          → snaps up into the hand (with a flash and a little
//                   "pop"), then stays locked beneath the palm
//   flying        → tumbling through the air along its arc
//   gone          → hidden (it shattered; it will grow back)
//
// While YOU hold a rock, a ring on the ground shows where it would land
// if you let go right now (red = it would hit a rival city).
// =============================================================

import * as THREE from 'three';
import { CONFIG } from '../shared/config.js';
import { rockUnder, predictRockLanding } from '../shared/rules.js';
import { addRockSurface } from './rockSurface.js';

// Colors of the landing marker.
const MARK_RIVAL = new THREE.Color(1.6, 0.25, 0.12);
const MARK_FIELD = new THREE.Color(0.75, 0.7, 0.65);
const MARK_ABYSS = new THREE.Color(0.35, 0.12, 0.06);

// Same hash as the terrain: a repeatable "random" number for a point.
function hash3(x, y, z) {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
}
// Smooth 3D noise (the hash, blended between whole-number points).
function noise3(x, y, z) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy), uz = fz * fz * (3 - 2 * fz);
  const lerp = (a, b, t) => a + (b - a) * t;
  const plane = (k) => lerp(
    lerp(hash3(ix, iy, k), hash3(ix + 1, iy, k), ux),
    lerp(hash3(ix, iy + 1, k), hash3(ix + 1, iy + 1, k), ux), uy);
  return lerp(plane(iz), plane(iz + 1), uz);
}

// A boulder: a finely divided ball pushed in and out by smooth lumps
// and small chips, then sliced flat in two places (like stone split
// from a cliff). Corners at the same spot move the same way, so the
// surface stays closed. The faces are shaded sharply, like split stone.
function makeRockGeometry(seed) {
  const geometry = new THREE.IcosahedronGeometry(1, 3);
  const pos = geometry.attributes.position;
  const v = new THREE.Vector3();
  // Two "cleavage planes" for this rock.
  const cuts = [0, 1].map((k) => ({
    n: new THREE.Vector3(Math.sin(seed * 3.1 + k * 2.4), Math.cos(seed * 1.7 + k) * 0.6, Math.cos(seed * 2.3 + k * 2.4)).normalize(),
    d: 0.72 + 0.1 * Math.sin(seed + k * 5),
  }));
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const k = 0.8
      + 0.32 * noise3(v.x * 1.6 + seed, v.y * 1.6, v.z * 1.6 - seed)
      + 0.12 * noise3(v.x * 4.5 - seed, v.y * 4.5 + seed, v.z * 4.5)
      + 0.05 * hash3(v.x * 9.1 + seed, v.y * 9.1, v.z * 9.1);
    v.multiplyScalar(k);
    for (const cut of cuts) {
      const over = v.dot(cut.n) - cut.d;
      if (over > 0) v.addScaledVector(cut.n, -over * 0.9);
    }
    v.y *= 0.75; // a bit flatter than round
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geometry.computeVertexNormals();
  return geometry;
}

export class RockRenderer {
  constructor(scene, world) {
    this.scene = scene;
    this.world = world;
    this.visuals = new Map(); // rock id → { mesh, material, ... }
    this._q = new THREE.Quaternion();

    // The landing marker (a ring plus a faint disc).
    this.marker = new THREE.Group();
    const ringMat = new THREE.MeshBasicMaterial({ color: MARK_FIELD.clone(), transparent: true, opacity: 0.7, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    const discMat = ringMat.clone();
    discMat.opacity = 0.15;
    this.markerRing = new THREE.Mesh(new THREE.RingGeometry(0.85, 1, 64), ringMat);
    this.markerDisc = new THREE.Mesh(new THREE.CircleGeometry(0.85, 48), discMat);
    for (const m of [this.markerRing, this.markerDisc]) { m.rotation.x = -Math.PI / 2; this.marker.add(m); }
    this.marker.visible = false;
    scene.add(this.marker);
  }

  // `localId` is YOUR player id (for the "you can grab this" glow).
  // `aimVelocity` is your hand's current velocity { x, z } (for the marker).
  update(state, hands, localId, players, dt, time, aimVelocity = null) {
    const c = CONFIG.rocks;
    const rocks = state.rocks || [];
    const present = new Set();

    // Which rock could you grab right now?
    const myHand = hands.find((h) => h.playerId === localId);
    const myPowers = state.powers[localId];
    const grabbable = myHand && myPowers && !myPowers.holding && !myPowers.charge && state.phase === 'playing'
      ? rockUnder(state, myHand.worldX, myHand.worldZ)
      : null;
    const myColor = players.find((p) => p.id === localId)?.color ?? '#ffffff';

    for (const rock of rocks) {
      present.add(rock.id);
      let v = this.visuals.get(rock.id);
      if (!v) v = this._create(rock);

      // Grow back after shattering.
      if (rock.state === 'gone') {
        v.mesh.visible = false;
        v.grow = 0;
        v.lastState = rock.state;
        continue;
      }
      v.mesh.visible = true;
      v.grow = Math.min(1, v.grow + dt / 0.6);
      v.pop *= Math.exp(-8 * dt);
      v.flash *= Math.exp(-4 * dt);
      const scale = c.size * v.sizeJitter * (1 - Math.pow(1 - v.grow, 3)) * (1 + c.pickupPop * v.pop);
      v.mesh.scale.setScalar(Math.max(0.01, scale));

      const lift = c.size * 0.4; // the rock's center sits this far above its base
      if (rock.state === 'ground') {
        const gy = this.world.getGroundHeight(rock.x, rock.z);
        v.target.set(rock.x, (Number.isFinite(gy) ? gy : 0) + lift, rock.z);
        // Settle quickly if it just landed; otherwise stay put.
        if (v.lastState !== 'ground') v.mesh.position.lerp(v.target, 1);
        else v.mesh.position.lerp(v.target, 1 - Math.exp(-12 * dt));
      } else if (rock.state === 'held') {
        // Just grabbed: remember where it started and in whose color to flash.
        if (v.lastState !== 'held') {
          v.pickup = 0;
          v.pickupFrom.copy(v.mesh.position);
          v.flashColor.set(players.find((p) => p.id === rock.heldBy)?.color ?? '#ffffff');
        }
        // The spot beneath the palm (bobbing with the hand's slow breathing,
        // like titanHand.js), recomputed every frame so it follows the hand.
        const hand = hands.find((h) => h.playerId === rock.heldBy);
        if (hand) {
          const bob = Math.sin(time * CONFIG.hand.breathingSpeed) * 0.35;
          v.target.set(hand.worldX, CONFIG.hand.hoverHeight - c.holdBelowPalm + bob, hand.worldZ);
        }
        if (v.pickup < 1) {
          // Flying up into the hand: speeding up smoothly, then easing in
          // (a gentle start and end, so there is no jolt either way).
          v.pickup = Math.min(1, v.pickup + dt / c.pickupSeconds);
          const e = v.pickup * v.pickup * (3 - 2 * v.pickup);
          v.mesh.position.copy(v.pickupFrom).lerp(v.target, e);
          if (v.pickup >= 1) { v.pop = 1; v.flash = 1; } // arrived: swell and flash
        } else {
          // In the hand: locked to it, so it never trails behind.
          v.mesh.position.copy(v.target);
        }
      } else if (rock.state === 'flying') {
        v.mesh.position.set(rock.x, rock.y + lift, rock.z);
        this._spin(v, dt, 2 + Math.hypot(rock.vx, rock.vz) * 0.08);
      }

      // The glow that says "you can grab this", or the flash of being grabbed.
      const glowing = grabbable && grabbable.id === rock.id;
      v.glow += ((glowing ? 1 : 0) - v.glow) * (1 - Math.exp(-10 * dt));
      const hover = v.glow * (0.6 + 0.3 * Math.sin(time * 6));
      const flash = v.flash * c.pickupFlash;
      if (rock.fire) {
        // A fireball: glowing orange from inside, flickering.
        v.material.emissive.setRGB(1, 0.35, 0.05);
        v.material.emissiveIntensity = 1.6 + 0.6 * Math.sin(time * 23 + v.sizeJitter * 9);
      } else {
        if (flash > hover) v.material.emissive.copy(v.flashColor);
        else v.material.emissive.set(myColor);
        v.material.emissiveIntensity = Math.max(hover, flash);
      }
      v.lastState = rock.state;
    }

    this._updateMarker(state, myHand, myPowers, localId, aimVelocity, time);

    // Rocks of a previous round disappear.
    for (const [id, v] of this.visuals) {
      if (!present.has(id)) {
        this.scene.remove(v.mesh);
        v.mesh.geometry.dispose();
        v.material.dispose();
        this.visuals.delete(id);
      }
    }
  }

  _create(rock) {
    let seed = 0;
    for (const ch of rock.id) seed = (seed * 31 + ch.charCodeAt(0)) % 1000;
    // The same rocky surface as the boulders, stuck to the rock itself
    // (`local`), so the pattern tumbles along when it is thrown.
    const material = addRockSurface(new THREE.MeshStandardMaterial({
      color: CONFIG.rocks.color, roughness: 0.95, metalness: 0.05, flatShading: true,
      emissive: 0x000000, emissiveIntensity: 0,
    }), { local: true, scale: 1.1 });
    const mesh = new THREE.Mesh(makeRockGeometry(seed * 0.37), material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.rotation.set(seed * 0.1, seed * 0.7, seed * 0.3);
    mesh.position.set(rock.x, 0, rock.z);
    this.scene.add(mesh);
    const v = {
      mesh, material, glow: 0, grow: 1, lastState: rock.state,
      pickup: 1, pickupFrom: new THREE.Vector3(), pop: 0, flash: 0, flashColor: new THREE.Color(),
      sizeJitter: 0.85 + (seed % 30) / 100,
      spinAxis: new THREE.Vector3(Math.sin(seed), 1, Math.cos(seed * 1.3)).normalize(),
      target: new THREE.Vector3(),
    };
    this.visuals.set(rock.id, v);
    return v;
  }

  // Where your held rock would land if you let go now.
  _updateMarker(state, hand, powers, localId, velocity, time) {
    const landing = hand && powers && powers.holding && velocity && state.phase === 'playing'
      ? predictRockLanding(state, localId, hand.worldX, hand.worldZ, velocity.x, velocity.z)
      : null;
    this.marker.visible = !!landing;
    if (!landing) return;
    const color = landing.where === 'rival' ? MARK_RIVAL : landing.where === 'abyss' ? MARK_ABYSS : MARK_FIELD;
    this.markerRing.material.color.copy(color);
    this.markerDisc.material.color.copy(color);
    const gy = this.world.getGroundHeight(landing.x, landing.z);
    this.marker.position.set(landing.x, (Number.isFinite(gy) ? Math.max(0, gy) : 0) + 0.15, landing.z);
    const radius = CONFIG.rocks.damageRadius * (landing.where === 'rival' ? 1 + 0.06 * Math.sin(time * 10) : 0.7);
    this.marker.scale.setScalar(radius);
  }

  // Tumbling.
  _spin(v, dt, speed) {
    this._q.setFromAxisAngle(v.spinAxis, speed * dt);
    v.mesh.quaternion.premultiply(this._q);
  }
}
