// =============================================================
// effects/stormEffects.js — the COMET STORM: a violet vortex over
// the target, comets streaking down, and their fiery impacts.
// `fx` is the Effects manager (effects.js).
// =============================================================

import * as THREE from 'three';
import { CONFIG, cityOuterRadius } from '../../shared/config.js';
import { COLORS, makeRing, makeScorch, ageScorch } from './look.js';
import { shieldShatter } from './strikeEffects.js';

const { VIOLET, FLAME, COMET_HEAD, COMET_TAIL, WHITE_SPARK, DARK_SMOKE } = COLORS;

// The storm breaks: a swirling vortex of violet cloud gathers over the
// spot, a ring of light marks where the comets will fall, and thunder rolls.
export function stormUnleashed(fx, r) {
  const S = CONFIG.storm;
  const gy = Math.max(0, fx.world.getGroundHeight(r.x, r.z));
  const seconds = S.seconds + S.fallSeconds + 1.2;

  const vortex = new THREE.Mesh(
    new THREE.PlaneGeometry(r.radius * 4, r.radius * 4),
    new THREE.MeshBasicMaterial({ map: fx.cloudTexture, color: 0x2a0f40, transparent: true, opacity: 0, depthWrite: false, fog: false })
  );
  vortex.rotation.x = -Math.PI / 2;
  vortex.position.set(r.x, 42, r.z);
  vortex.renderOrder = 2;
  fx.addTransient(vortex, seconds, (t) => {
    vortex.rotation.z = t * 6;
    vortex.material.opacity = Math.min(1, t * 8) * Math.min(1, (1 - t) * 4) * 0.85;
  });

  const ring = makeRing(VIOLET);
  ring.position.set(r.x, gy + 0.25, r.z);
  fx.addTransient(ring, seconds, (t) => {
    ring.scale.setScalar(r.radius * (1 + 0.03 * Math.sin(t * 40)));
    ring.material.opacity = Math.min(1, t * 6) * Math.min(1, (1 - t) * 4) * 0.7;
  });

  fx.flash = Math.max(fx.flash, 0.2);
  fx.audio.stormUnleash(fx.place(r.x, r.z));
}

// One comet streaks down from the vortex: a white-hot head with a violet tail.
export function cometFalling(fx, r) {
  const fall = r.fall;
  const gy = Math.max(0, fx.world.getGroundHeight(r.x, r.z));
  // It comes in at a slant, from a random side.
  const a = Math.random() * Math.PI * 2;
  const from = new THREE.Vector3(r.x + Math.cos(a) * 16, 70, r.z + Math.sin(a) * 16);
  const to = new THREE.Vector3(r.x, gy + 0.5, r.z);
  const dir = to.clone().sub(from).normalize();

  const head = new THREE.Mesh(
    new THREE.SphereGeometry(0.9, 12, 8),
    new THREE.MeshBasicMaterial({ color: COMET_HEAD, fog: false })
  );
  const tail = new THREE.Mesh(
    new THREE.CylinderGeometry(0.15, 0.9, 1, 10, 1, true).translate(0, -0.5, 0), // its tip is at the head
    new THREE.MeshBasicMaterial({ color: COMET_TAIL, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })
  );
  tail.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir.clone().negate()); // stretches back up the path
  const here = new THREE.Vector3();
  fx.addTransient(head, fall, (t) => {
    here.copy(from).lerp(to, t);
    head.position.copy(here);
    if (Math.random() < 0.7) {
      fx.glow.spawn({
        x: here.x, y: here.y, z: here.z, vx: (Math.random() - 0.5) * 2, vy: (Math.random() - 0.5) * 2, vz: (Math.random() - 0.5) * 2,
        life: 0.5, size: 0.7, endSize: 0.1, color: COMET_TAIL, gravity: 0, drag: 1,
      });
    }
  });
  fx.addTransient(tail, fall, (t) => {
    tail.position.copy(from).lerp(to, t);
    tail.scale.set(1, 6 + t * 10, 1);
  });
  fx.audio.cometFall(fx.place(r.x, r.z), fall);
}

// A comet lands: a small fiery impact and a scorch mark (sparks off a shield).
export function cometImpact(fx, r) {
  const groundY = Math.max(0, fx.world.getGroundHeight(r.x, r.z));
  const place = fx.place(r.x, r.z);
  const at = fx._v.set(r.x, groundY + 0.6, r.z);
  if (r.blocked) {
    const defender = fx.perPlayer.get(r.targetId);
    if (defender) defender.domeUniforms.uFlare.value = Math.max(defender.domeUniforms.uFlare.value, 0.5);
    fx.burst(fx._v.set(r.x, cityOuterRadius() * 0.8, r.z), 30, WHITE_SPARK, 9, 0.7, fx.glow, 0.4, 6);
  } else {
    if (r.shieldBroken && r.targetId) shieldShatter(fx, r.targetId, fx.state);
    fx.burst(at, 40, FLAME, 9, 0.9, fx.glow, 0.5, 6);
    fx.burst(at, 25, COMET_TAIL, 7, 0.7, fx.glow, 0.4, 4);
    fx.burst(at, 30, DARK_SMOKE, 4, 1.8, fx.dust, 2, -0.3);
    const ring = makeRing(0xd090ff);
    ring.position.set(r.x, groundY + 0.3, r.z);
    fx.addTransient(ring, 0.6, (t) => {
      ring.scale.setScalar(1 + t * r.radius * 3);
      ring.material.opacity = (1 - t) * 1.1;
    });
    if (r.targetId) {
      const scorch = makeScorch(r.radius, fx.scorchTexture);
      scorch.position.set(r.x, groundY + 0.07, r.z);
      fx.addTransient(scorch, CONFIG.effects.scorchSeconds * 0.6, (t) => ageScorch(scorch, t));
    }
    fx.impactShake = Math.max(fx.impactShake, CONFIG.effects.impactShake * 0.3 * (0.4 + 0.6 * place.near));
  }
  fx.audio.rockImpact(place, { blocked: r.blocked, ruined: r.ruined.length });
}
