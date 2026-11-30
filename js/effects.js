// =============================================================
// effects.js — visuals (and the sounds that go with them) that
// respond to the game. This file is the MANAGER: it owns the particle
// pools and each god's visuals, reacts to rule results, and runs the
// per-frame updates. The effects themselves live in effects/:
//   effects/particles.js       the glowing particle pool
//   effects/look.js            colors, shaders, textures, shared meshes
//   effects/godVisuals.js      charge orb, shield dome, nurture beam, threat sky
//   effects/strikeEffects.js   the strike column + impact, shield rise / shatter
//   effects/stormEffects.js    the Comet Storm
//   effects/rockFireEffects.js rock impacts, burning buildings and fireballs
//
// It READS the game state each frame and REACTS to rule results.
// It never changes the game state.
// =============================================================

import * as THREE from 'three';
import { CONFIG } from '../shared/config.js';
import { powerSettings } from '../shared/rules.js';
import { ParticlePool } from './effects/particles.js';
import { COLORS, radialTexture, scorchTexture, makeColumn, makeRing, makeScorch } from './effects/look.js';
import { makeGodVisuals, hiddenGodMeshes, updateGodVisuals, updateThreatSky } from './effects/godVisuals.js';
import { strikeEffect, shieldUp } from './effects/strikeEffects.js';
import { stormUnleashed, cometFalling, cometImpact } from './effects/stormEffects.js';
import { rockImpact, updateFires } from './effects/rockFireEffects.js';

const { CRIMSON, GOLD, ASH, SMOKE, DARK_SMOKE, FLAME, DEEP_FLAME, STEAM } = COLORS;

export class Effects {
  constructor(titan, world, audio, localId) {
    this.titan = titan;
    this.scene = titan.scene;
    this.world = world;
    this.audio = audio;
    this.localId = localId;
    this.state = null;

    const max = CONFIG.effects.maxParticles;
    this.glow = new ParticlePool(this.scene, Math.floor(max * 0.6), true);  // embers, sparks, motes
    this.dust = new ParticlePool(this.scene, Math.floor(max * 0.4), false); // dust, smoke, ash

    this.cloudTexture = radialTexture('rgba(0,0,0,1)', 'rgba(0,0,0,0)');
    this.scorchTexture = scorchTexture();
    this.transients = [];   // short-lived meshes (columns, shockwaves, craters)
    this.pending = [];      // things scheduled to happen a moment later
    this.ashfalls = [];     // ash falling over struck cities
    this.impactShake = 0;
    this.rumbleTime = 0;
    this.bloomBoost = 0;
    this.flashEl = document.getElementById('flash');
    this.flash = 0;

    // One reusable flash light (adding/removing lights causes stutter).
    this.flashLight = new THREE.PointLight(0xffd8b0, 0, 0, 2);
    this.scene.add(this.flashLight);

    this.perPlayer = new Map();

    // Reusable math objects, so busy frames don't create garbage.
    this._v = new THREE.Vector3();
    this._dir = new THREE.Vector3();
    this._color = new THREE.Color();
    this._size = new THREE.Vector2();
  }

  // LOW quality spawns only a share of the particles (see CONFIG.quality).
  setQuality(level) {
    const density = level === 'low' ? CONFIG.quality.low.particles : 1;
    this.glow.density = this.dust.density = density;
  }

  // Builds the per-player visuals for the current players (call each round).
  reset(state) {
    this.state = state;
    for (const v of this.perPlayer.values()) {
      for (const obj of Object.values(v)) {
        if (!obj || !obj.isObject3D) continue;
        this.scene.remove(obj);
        obj.traverse((o) => {
          if (o.geometry) o.geometry.dispose();
          if (o.material) o.material.dispose();
        });
      }
    }
    this.perPlayer.clear();
    for (const player of state.players) this.perPlayer.set(player.id, makeGodVisuals(this, player, state));
    this.prewarm();
  }

  // Shaders are compiled the first time something is drawn, which causes a
  // visible hitch (for example on the very first strike). Compiling them
  // all up front, while the world is being built, avoids that.
  prewarm() {
    const temp = [makeColumn(), makeRing(0xffffff), makeScorch(1, this.scorchTexture)];
    temp.forEach((m) => this.scene.add(m));
    const shown = [];
    for (const v of this.perPlayer.values()) {
      for (const obj of hiddenGodMeshes(v)) {
        if (!obj.visible) { obj.visible = true; shown.push(obj); }
      }
    }
    const renderer = this.titan.renderer;
    try {
      // Compile for the same kind of image the bloom pass draws into.
      renderer.setRenderTarget(this.titan.composer.renderTarget1);
      renderer.compile(this.scene, this.titan.camera);
    } catch (error) {
      console.warn('Shader prewarm skipped:', error); // only an optimization
    } finally {
      renderer.setRenderTarget(null);
    }
    shown.forEach((obj) => (obj.visible = false));
    temp.forEach((m) => {
      this.scene.remove(m);
      m.geometry.dispose();
      m.material.dispose();
    });
  }

  // ---------- Tools the effect files use ----------

  // Adds a mesh that lives for `seconds`. Each frame `update(t, time)` is
  // called with t going 0 → 1; afterwards the mesh is removed and freed.
  addTransient(mesh, seconds, update) {
    this.scene.add(mesh);
    this.transients.push({ mesh, life: 0, max: seconds, update });
  }

  // Runs `fn` after `seconds`.
  later(seconds, fn) {
    this.pending.push({ wait: seconds, fn });
  }

  // Where a sound happens, for the audio engine (see audio.js):
  // pan from its position on screen, and how near it is to YOUR city.
  // Pass `near` to override (e.g. 1 for sounds in your own hand).
  place(x, z, near = null) {
    const p = this._v.set(x, 0, z).project(this.titan.camera);
    const pan = THREE.MathUtils.clamp(p.x, -1, 1) * CONFIG.audio.stereoWidth;
    if (near === null) {
      const home = this.state?.cities[this.localId];
      const d = home ? Math.hypot(x - home.centerX, z - home.centerZ) : 0;
      const R = CONFIG.world.cityRadius;
      near = 1 - THREE.MathUtils.smoothstep(d, R, R + 50);
    }
    return { pan, near };
  }

  // Spray of particles from a point.
  burst(at, count, color, speed, life, pool, size = 0.6, gravity = 3) {
    const { x, y, z } = at; // copied first: `at` may be a reused vector
    for (let i = 0; i < count; i++) {
      const dir = this._dir.randomDirection();
      pool.spawn({
        x, y, z,
        vx: dir.x * speed * (0.4 + Math.random()), vy: dir.y * speed * (0.4 + Math.random()), vz: dir.z * speed * (0.4 + Math.random()),
        life: life * (0.6 + Math.random() * 0.6), size, endSize: size * 1.8, color, gravity, drag: 1.5,
      });
    }
  }

  // Ground height under (x, z), never below the plain.
  _ground(x, z) {
    return Math.max(0, this.world.getGroundHeight(x, z));
  }

  // ---------- Reacting to rule results ----------

  handleResults(results, state, localId = this.localId) {
    this.state = state;
    this.localId = localId;
    for (const r of results) {
      const v = this.perPlayer.get(r.playerId);
      const isLocal = r.playerId === localId;
      // Your own sounds play as if in your hand; a rival's come from theirs.
      const handPlace = () => this.place(v ? v.lastHand.x : 0, v ? v.lastHand.z : 0, isLocal ? 1 : null);
      switch (r.type) {
        // ----- Strike and shield -----
        case 'chargeStarted': {
          const player = state.players.find((p) => p.id === r.playerId);
          this.audio.startCharge(r.playerId, powerSettings(player).chargeTime, v ? handPlace() : undefined);
          break;
        }
        case 'strike':
          // A strike thrown back by a perfect block lands a moment after the block.
          if (r.reflected) this.later(CONFIG.effects.reflectDelay, () => strikeEffect(this, r, state, v, isLocal));
          else strikeEffect(this, r, state, v, isLocal);
          break;
        case 'stormFizzle':
        case 'fizzle':
          if (v) {
            this.burst(v.lastOrb, 40, CRIMSON, 6, 0.8, this.glow);
            this.burst(v.lastOrb, 16, DARK_SMOKE, 2, 1.6, this.dust, 2.5);
          }
          this.audio.stopCharge(r.playerId);
          this.audio.fizzle(v ? this.place(v.lastOrb.x, v.lastOrb.z, isLocal ? 1 : null) : undefined);
          break;
        case 'shieldOn':
          shieldUp(this, r.playerId, state);
          if (isLocal) this.audio.setShield(true);
          break;
        case 'shieldOff':
          if (isLocal) this.audio.setShield(false);
          break;

        // ----- Comet Storm -----
        case 'stormCharging':
          this.audio.startCharge(r.playerId, CONFIG.storm.chargeTime, v ? handPlace() : undefined);
          break;
        case 'stormUnleashed':
          this.audio.stopCharge(r.playerId);
          stormUnleashed(this, r);
          break;
        case 'cometFalling':
          cometFalling(this, r);
          break;
        case 'cometImpact':
          cometImpact(this, r);
          break;

        // ----- Rocks -----
        case 'rockGrabbed': {
          // Dust and grit shaken loose as the rock is torn from the ground.
          const gy = this._ground(r.x, r.z);
          this.burst(this._v.set(r.x, gy + 0.5, r.z), 40, DARK_SMOKE, 4, 1.4, this.dust, 1.8, -0.3);
          // A ring of light where it was torn out, in the grabber's color.
          const player = state.players.find((p) => p.id === r.playerId);
          const ring = makeRing(player ? player.color : 0xffffff);
          ring.position.set(r.x, gy + 0.2, r.z);
          this.addTransient(ring, 0.45, (t) => {
            ring.scale.setScalar(1 + t * 4);
            ring.material.opacity = (1 - t) * 1.2;
          });
          this.audio.rockGrab(this.place(r.x, r.z, isLocal ? 1 : null));
          break;
        }
        case 'rockThrown':
          if (v) this.audio.rockThrow(handPlace(), r.speed);
          break;
        case 'rockImpact':
          rockImpact(this, r);
          break;
        case 'rockLanded':
          this.burst(this._v.set(r.x, this._ground(r.x, r.z) + 0.4, r.z), 30, DARK_SMOKE, 4, 1.6, this.dust, 1.8, -0.3);
          this.audio.rockLand(this.place(r.x, r.z));
          break;
        case 'rockLost':
          // Swallowed by the abyss: a few sparks rise from the glow.
          this.burst(this._v.set(r.x, -2, r.z), 20, this._color.setRGB(3, 1, 0.3), 6, 1.2, this.glow, 0.4, -2);
          break;

        // ----- Fire -----
        case 'rockIgnited':
          this.audio.ignite(handPlace());
          if (v) this.burst(this._v.set(v.lastHand.x, CONFIG.hand.hoverHeight - CONFIG.rocks.holdBelowPalm, v.lastHand.z), 40, FLAME, 6, 0.6, this.glow, 0.6, -3);
          break;
        case 'fireSpread':
          this.burst(this._v.set(r.x, this._ground(r.x, r.z) + 2, r.z), 18, FLAME, 4, 0.6, this.glow, 0.5, -2);
          this.audio.crackle(this.place(r.x, r.z));
          break;
        case 'burntDown': {
          const gy = this._ground(r.x, r.z);
          this.burst(this._v.set(r.x, gy + 1.5, r.z), 30, DARK_SMOKE, 3, 2.2, this.dust, 2.5, -0.6);
          this.burst(this._v.set(r.x, gy + 1.5, r.z), 25, DEEP_FLAME, 5, 1, this.glow, 0.4, 3);
          this.audio.rockImpact(this.place(r.x, r.z), { harmless: true });
          break;
        }
        case 'fireOut':
          this.burst(this._v.set(r.x, this._ground(r.x, r.z) + 2, r.z), 30, STEAM, 2.5, 1.8, this.dust, 2, -1.2);
          this.audio.hiss(this.place(r.x, r.z));
          break;

        // ----- Cities healing and growing -----
        case 'nurtureOn':
        case 'nurtureOff':
          if (isLocal) this.audio.setNurture(r.type === 'nurtureOn');
          break;
        case 'rebuilt':
          this.burst(this._v.set(r.x, 2, r.z), 14, GOLD, 3, 1.2, this.glow, 0.5, -1.5);
          if (isLocal) this.audio.chime();
          break;
        case 'cityGrows':
          // Building stone piles up on the empty lot.
          this.burst(this._v.set(r.x, this._ground(r.x, r.z) + 0.5, r.z), 14, DARK_SMOKE, 2, 1.4, this.dust, 1.4, -0.2);
          break;
        case 'grown':
          // A new building is finished: a soft golden glow.
          this.burst(this._v.set(r.x, 3, r.z), 20, GOLD, 3, 1.4, this.glow, 0.5, -1.5);
          if (isLocal) this.audio.chime();
          break;

        // ----- Rounds -----
        case 'finalPhase':
          this.titan.setBurning(true);
          this.audio.toll();
          break;
        case 'crumbled': {
          // A building collapses into a plume of ash.
          const gy = this._ground(r.x, r.z);
          for (let i = 0; i < 6; i++) {
            const shade = 0.18 + Math.random() * 0.12;
            this.dust.spawn({
              x: r.x + (Math.random() - 0.5) * 2, y: gy + 0.5 + Math.random() * 3, z: r.z + (Math.random() - 0.5) * 2,
              vx: (Math.random() - 0.5) * 2, vy: 1 + Math.random() * 2, vz: (Math.random() - 0.5) * 2,
              life: 3 + Math.random() * 2, size: 1.5, endSize: 5, alpha: 0.7,
              color: this._color.setRGB(shade * 1.1, shade, shade * 0.9), gravity: -0.2, drag: 1,
            });
          }
          if (Math.random() < 0.3) {
            this.burst(this._v.set(r.x, gy + 1, r.z), 3, this._color.setRGB(2.5, 0.8, 0.2), 4, 1.5, this.glow, 0.3, 4);
          }
          break;
        }
        case 'crumbleStart':
          this.audio.crumble(CONFIG.round.crumbleSeconds);
          this.rumbleTime = CONFIG.round.crumbleSeconds; // steady tremor while it falls
          break;
        case 'roundEnd':
          this.titan.setBurning(false);
          this.audio.stopAll();
          this.audio.victory(r.winnerId === localId);
          break;

        case 'powerFailed':
          // A sputter of grey smoke from the hand.
          if (v) this.burst(v.lastHand, 24, SMOKE, 3, 1.4, this.dust, 2.2, -0.5);
          if (isLocal) this.audio.fail();
          break;
      }
    }
  }

  // ---------- Every frame ----------

  update(dt, time, state, hands) {
    this.state = state;

    // Each god's orb, dome and nurture light; the sky over threatened cities.
    let chargeShake = updateGodVisuals(this, dt, time, state, hands);
    // ...and if it's YOUR city, a warning throb grows as the strike charges.
    this.audio.setWarning(updateThreatSky(this, dt, time, state));

    // Fire: burning buildings and burning rocks.
    updateFires(this, dt, state, hands);

    // Things scheduled for a moment later.
    if (this.pending.length) {
      const due = [];
      this.pending = this.pending.filter((p) => {
        p.wait -= dt;
        if (p.wait > 0) return true;
        due.push(p.fn);
        return false;
      });
      due.forEach((fn) => fn());
    }

    // Short-lived meshes.
    this.transients = this.transients.filter((tr) => {
      tr.life += dt;
      const t = tr.life / tr.max;
      if (t >= 1) {
        this.scene.remove(tr.mesh);
        tr.mesh.geometry.dispose();
        tr.mesh.material.dispose();
        return false;
      }
      tr.update(t, time);
      return true;
    });

    // Ash falling over struck cities.
    this.ashfalls = this.ashfalls.filter((a) => {
      if (a.delay > 0) { a.delay -= dt; return true; }
      a.time -= dt;
      if (Math.random() < dt * 40) {
        const ang = Math.random() * Math.PI * 2;
        const d = Math.random() * CONFIG.world.cityRadius;
        this.dust.spawn({
          x: a.x + Math.cos(ang) * d, y: 26 + Math.random() * 8, z: a.z + Math.sin(ang) * d,
          vx: (Math.random() - 0.5) * 0.6, vy: -1.6 - Math.random(), vz: (Math.random() - 0.5) * 0.6,
          life: 12, size: 0.5, endSize: 0.4, alpha: 0.9, color: ASH,
        });
      }
      return a.time > 0;
    });

    // Flash, shake and bloom fade back.
    this.flashLight.intensity *= Math.exp(-7 * dt);
    this.flash *= Math.exp(-5 * dt);
    if (this.flashEl) this.flashEl.style.opacity = this.flash.toFixed(3);
    this.impactShake *= Math.exp(-4 * dt);
    if (this.rumbleTime > 0) {
      this.rumbleTime -= dt;
      chargeShake = Math.max(chargeShake, 0.8);
    }
    this.bloomBoost *= Math.exp(-2.5 * dt);
    this.titan.shakeAmount = Math.max(chargeShake, this.impactShake);
    this.titan.bloom.strength = CONFIG.atmosphere.bloomStrength + this.bloomBoost;

    // Particle size depends on the screen size and camera lens.
    const h = this.titan.renderer.getDrawingBufferSize(this._size).y;
    const scale = h / (2 * Math.tan(THREE.MathUtils.degToRad(this.titan.camera.fov) / 2));
    this.glow.update(dt, scale);
    this.dust.update(dt, scale);
  }
}
