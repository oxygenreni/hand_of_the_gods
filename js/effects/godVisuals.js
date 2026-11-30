// =============================================================
// effects/godVisuals.js — the visuals every god owns, built once
// per round and updated every frame:
//   • the charge orb (crimson strike / violet Comet Storm) + aim ring
//   • the shield dome over the city
//   • nurture's golden beam and rising motes
//   • the dark cloud + warning ring over a city under threat
// `fx` is the Effects manager (effects.js): it holds the scene, the
// particle pools and the per-god visuals.
// =============================================================

import * as THREE from 'three';
import { CONFIG, cityOuterRadius } from '../../shared/config.js';
import { chargeProgress, stormProgress, powerSettings } from '../../shared/rules.js';
import { COLORS, BEAM_VERTEX, BEAM_FRAGMENT, DOME_FRAGMENT } from './look.js';

const { CRIMSON, GOLD, VIOLET, ORB_LIGHT, STORM_LIGHT, NURTURE_LIGHT } = COLORS;

// Builds one god's visuals (hidden until needed) and adds them to the scene.
export function makeGodVisuals(fx, player, state) {
  const city = state.cities[player.id];
  const color = new THREE.Color(player.color);
  const R = cityOuterRadius(); // the city plus its growth ring
  const v = {};

  // Charge orb: crimson shell + white-hot core.
  v.orb = new THREE.Mesh(
    new THREE.SphereGeometry(1, 24, 16),
    new THREE.MeshBasicMaterial({ color: CRIMSON, transparent: true, opacity: 0.85, depthWrite: false, fog: false })
  );
  v.orbCore = new THREE.Mesh(
    new THREE.SphereGeometry(0.5, 16, 12),
    new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(4, 2.5, 2), fog: false })
  );
  v.orb.add(v.orbCore);
  v.orb.visible = false;
  // ONE light per god, used for the charge orb (red) OR the nurture glow
  // (gold); a god can't do both at once. (Every light costs something on
  // every pixel, even when dark, so the scene keeps as few as possible.)
  v.handLight = new THREE.PointLight(0xff2a1a, 0, 0, 2);

  // Dark cloud that gathers over the city under threat.
  v.cloud = new THREE.Mesh(
    new THREE.PlaneGeometry(R * 4.2, R * 4.2),
    new THREE.MeshBasicMaterial({ map: fx.cloudTexture, color: 0x000000, transparent: true, opacity: 0, depthWrite: false, fog: false })
  );
  v.cloud.rotation.x = -Math.PI / 2;
  v.cloud.position.set(city.centerX, 34, city.centerZ);
  v.cloud.renderOrder = 2;
  v.cloud.visible = false;
  v.cloudLevel = 0;
  // Crimson warning ring around the threatened city.
  v.warnRing = new THREE.Mesh(
    new THREE.RingGeometry(R + 1.6, R + 2.4, 96),
    new THREE.MeshBasicMaterial({ color: CRIMSON, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide })
  );
  v.warnRing.rotation.x = -Math.PI / 2;
  v.warnRing.position.set(city.centerX, CONFIG.world.plazaHeight + 0.1, city.centerZ);
  v.warnRing.visible = false;

  // Aim marker while charging: a crimson ring on the ground showing
  // exactly where (and how wide) the strike will fall, filling up as
  // the charge grows.
  v.aimRing = new THREE.Mesh(
    new THREE.RingGeometry(0.9, 1, 96),
    new THREE.MeshBasicMaterial({ color: CRIMSON, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide })
  );
  v.aimRing.rotation.x = -Math.PI / 2;
  v.aimFill = new THREE.Mesh(
    new THREE.CircleGeometry(1, 64),
    new THREE.MeshBasicMaterial({ color: CRIMSON, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide })
  );
  v.aimFill.rotation.x = -Math.PI / 2;
  v.aimRing.visible = v.aimFill.visible = false;

  // Shield dome.
  v.domeUniforms = {
    uColor: { value: color.clone().multiplyScalar(1.6) },
    uOpacity: { value: 0 }, uFlare: { value: 0 }, uCrack: { value: 0 }, uTime: { value: 0 },
  };
  v.dome = new THREE.Mesh(
    new THREE.SphereGeometry(R + 1.5, 64, 24, 0, Math.PI * 2, 0, Math.PI / 2),
    new THREE.ShaderMaterial({
      uniforms: v.domeUniforms, vertexShader: BEAM_VERTEX, fragmentShader: DOME_FRAGMENT,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    })
  );
  v.dome.position.set(city.centerX, CONFIG.world.plazaHeight, city.centerZ);
  v.dome.visible = false;
  v.domeRise = 1; // 0 → 1 while the dome rises out of the ground

  // Nurture: a soft golden cone of light from the palm to the ground.
  v.beamUniforms = { uColor: { value: GOLD.clone() }, uOpacity: { value: 0 }, uTime: { value: 0 } };
  const beamHeight = CONFIG.hand.hoverHeight - 2;
  v.beam = new THREE.Mesh(
    new THREE.CylinderGeometry(1.6, CONFIG.powers.nurtureRadius, beamHeight, 32, 1, true).translate(0, beamHeight / 2, 0),
    new THREE.ShaderMaterial({
      uniforms: v.beamUniforms, vertexShader: BEAM_VERTEX,
      // Nurture beam fades toward the ground instead of the top.
      fragmentShader: BEAM_FRAGMENT.replace('smoothstep(1.0, 0.15, vUv.y)', 'smoothstep(0.0, 0.9, vUv.y) * 0.5'),
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    })
  );
  v.beam.visible = false;
  v.beamLevel = 0;

  v.lastOrb = new THREE.Vector3(city.centerX, CONFIG.hand.hoverHeight, city.centerZ);
  v.lastHand = new THREE.Vector3(city.centerX, CONFIG.hand.hoverHeight, city.centerZ);

  for (const obj of [v.orb, v.handLight, v.cloud, v.warnRing, v.aimRing, v.aimFill, v.dome, v.beam]) fx.scene.add(obj);
  return v;
}

// The meshes that are hidden most of the time (shown once while
// shaders are compiled up front, see Effects.prewarm).
export function hiddenGodMeshes(v) {
  return [v.orb, v.cloud, v.warnRing, v.aimRing, v.aimFill, v.dome, v.beam];
}

// Every frame, for every god. Returns how much the camera should shake
// from charging (the strongest charge wins).
export function updateGodVisuals(fx, dt, time, state, hands) {
  const hover = CONFIG.hand.hoverHeight;
  let chargeShake = 0;

  for (const player of state.players) {
    const v = fx.perPlayer.get(player.id);
    if (!v) continue;
    const powers = state.powers[player.id];
    const hand = hands.find((h) => h.playerId === player.id);
    if (hand) v.lastHand.set(hand.worldX, hover, hand.worldZ);

    // ----- Charge orb (crimson for a strike, violet for a Comet Storm) -----
    const charge = powers.charge || powers.storm;
    if (charge && hand) {
      const isStorm = !powers.charge;
      const tint = isStorm ? VIOLET : CRIMSON;
      v.orb.material.color.copy(tint);
      v.aimRing.material.color.copy(tint);
      v.aimFill.material.color.copy(tint);
      const p = isStorm ? stormProgress(state, player.id) : chargeProgress(state, player.id);
      const full = p >= 1;
      const pulse = full ? 1 + Math.sin(time * 14) * 0.08 : 1;
      v.orb.visible = true;
      v.orb.position.set(hand.worldX, hover - CONFIG.hand.size * 0.55, hand.worldZ);
      v.orb.scale.setScalar((0.3 + p * 2.1) * pulse);
      v.orb.position.x += (Math.random() - 0.5) * p * 0.15;
      v.lastOrb.copy(v.orb.position);
      v.handLight.position.copy(v.orb.position);
      v.handLight.color.copy(isStorm ? STORM_LIGHT : ORB_LIGHT);
      v.handLight.intensity = 260 * p;
      chargeShake = Math.max(chargeShake, CONFIG.effects.chargeShake * p);
      // The aim marker on the ground below the hand.
      const radius = isStorm ? CONFIG.storm.radius : powerSettings(player).strikeRadius;
      const gy = Math.max(0, fx.world.getGroundHeight(hand.worldX, hand.worldZ)) + 0.12;
      v.aimRing.visible = v.aimFill.visible = true;
      v.aimRing.position.set(hand.worldX, gy, hand.worldZ);
      v.aimFill.position.set(hand.worldX, gy - 0.01, hand.worldZ);
      v.aimRing.scale.setScalar(radius);
      v.aimFill.scale.setScalar(radius * Math.max(0.05, p));
      v.aimRing.material.opacity = full ? 0.6 + 0.3 * Math.sin(time * 14) : 0.45;
      v.aimFill.material.opacity = full ? 0.28 : 0.12 + 0.1 * p;
      // Wind swirls inward toward the orb.
      const spawnCount = Math.ceil((2 + p * 6) * (dt * 60));
      const o = v.orb.position;
      for (let i = 0; i < spawnCount; i++) {
        const dir = fx._dir.randomDirection();
        const dist = 6 + Math.random() * 5;
        // Sideways push (perpendicular to the inward pull) makes it swirl.
        const tx = -dir.z * 4;
        const tz = dir.x * 4;
        fx.glow.spawn({
          x: o.x + dir.x * dist, y: o.y + dir.y * dist * 0.6, z: o.z + dir.z * dist,
          vx: -dir.x * dist * 1.6 + tx, vy: -dir.y * dist, vz: -dir.z * dist * 1.6 + tz,
          life: 0.55, size: 0.3 + Math.random() * 0.3, endSize: 0.1, color: tint, alpha: 0.6 + p * 0.4,
        });
      }
    } else {
      v.orb.visible = false;
      v.handLight.intensity = 0;
      v.aimRing.visible = v.aimFill.visible = false;
    }

    // ----- Shield dome -----
    const du = v.domeUniforms;
    const target = powers.shield ? 1 : 0;
    du.uOpacity.value += (target - du.uOpacity.value) * (1 - Math.exp(-6 * dt));
    du.uFlare.value *= Math.exp(-3 * dt);
    du.uCrack.value *= Math.exp(-0.9 * dt);
    du.uTime.value = time;
    v.dome.visible = du.uOpacity.value > 0.01 || du.uCrack.value > 0.02;
    if (!powers.shield && du.uCrack.value > 0.02) du.uOpacity.value = Math.max(du.uOpacity.value, du.uCrack.value * 0.6);
    // Rising out of the ground (eased: fast at first, settling gently).
    v.domeRise = Math.min(1, v.domeRise + dt / CONFIG.effects.shieldRiseSeconds);
    v.dome.scale.set(1, Math.max(0.02, 1 - Math.pow(1 - v.domeRise, 3)), 1);

    // ----- Nurture light -----
    const nurture = powers.nurture;
    v.beamLevel += ((nurture ? 1 : 0) - v.beamLevel) * (1 - Math.exp(-5 * dt));
    v.beam.visible = v.beamLevel > 0.01;
    v.beamUniforms.uOpacity.value = v.beamLevel;
    v.beamUniforms.uTime.value = time * 0.2;
    const charging = !!(charge && hand);
    if (nurture) {
      const gy = Math.max(0, fx.world.getGroundHeight(nurture.x, nurture.z));
      v.beam.position.set(nurture.x, gy, nurture.z);
      if (!charging) v.handLight.position.set(nurture.x, gy + 4, nurture.z);
      // Golden motes rising from the streets.
      if (Math.random() < dt * 30) {
        const a = Math.random() * Math.PI * 2;
        const d = Math.random() * CONFIG.powers.nurtureRadius;
        fx.glow.spawn({
          x: nurture.x + Math.cos(a) * d, y: gy + 0.5, z: nurture.z + Math.sin(a) * d,
          vx: 0, vy: 2 + Math.random() * 2, vz: 0, life: 2.5, size: 0.35, endSize: 0.1, color: GOLD, alpha: 0.9,
        });
      }
    }
    // When not charging, the god's light is the nurture glow (it fades
    // out together with the golden beam, at the last nurtured spot).
    if (!charging) {
      v.handLight.color.copy(NURTURE_LIGHT);
      v.handLight.intensity = 140 * v.beamLevel;
    }
  }
  return chargeShake;
}

// The sky darkens over any city that a charge is aimed at. Returns how
// threatened YOUR city is (0..1), for the warning throb.
export function updateThreatSky(fx, dt, time, state) {
  const threatened = new Map();
  for (const player of state.players) {
    const { charge, storm } = state.powers[player.id];
    if (charge && charge.targetId) {
      threatened.set(charge.targetId, Math.max(threatened.get(charge.targetId) || 0, chargeProgress(state, player.id)));
    }
    if (storm && storm.targetId) {
      threatened.set(storm.targetId, Math.max(threatened.get(storm.targetId) || 0, stormProgress(state, player.id)));
    }
  }
  // A storm that is raining keeps the sky dark over its target.
  for (const s of state.storms || []) if (s.targetId) threatened.set(s.targetId, 1);
  for (const [id, v] of fx.perPlayer) {
    const goal = threatened.get(id) || 0;
    v.cloudLevel += (goal - v.cloudLevel) * (1 - Math.exp(-(goal > v.cloudLevel ? 8 : 1.5) * dt));
    v.cloud.visible = v.warnRing.visible = v.cloudLevel > 0.01;
    v.cloud.material.opacity = v.cloudLevel * 0.8;
    v.warnRing.material.opacity = v.cloudLevel * (0.35 + 0.25 * Math.sin(time * 8));
  }
  return threatened.get(fx.localId) || 0;
}
