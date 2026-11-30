// =============================================================
// effects/rockFireEffects.js — thrown rocks crashing down, and
// FIRE: flames and smoke rising from burning buildings and from
// burning rocks (fireballs).
// `fx` is the Effects manager (effects.js).
// =============================================================

import { CONFIG } from '../../shared/config.js';
import { COLORS, makeRing } from './look.js';

const { FLAME, DEEP_FLAME, DARK_SMOKE, WHITE_SPARK } = COLORS;

// A thrown rock comes down: a smaller cousin of the strike's impact.
export function rockImpact(fx, r) {
  const groundY = Math.max(0, fx.world.getGroundHeight(r.x, r.z));
  const place = fx.place(r.x, r.z);
  const at = fx._v.set(r.x, r.blocked ? r.y : groundY + 0.6, r.z);

  if (r.blocked) {
    // Bounces off the dome in a spray of sparks; the dome flares.
    const defender = fx.perPlayer.get(r.targetId);
    if (defender) defender.domeUniforms.uFlare.value = Math.max(defender.domeUniforms.uFlare.value, 0.6);
    fx.burst(at, 50, WHITE_SPARK, 10, 0.8, fx.glow, 0.4, 6);
    fx.burst(at, 20, DARK_SMOKE, 3, 1.2, fx.dust, 1.4, 2);
  } else {
    // Rubble and dust (a puff if it fell harmlessly on your own city).
    const count = r.harmless ? 30 : 90;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const out = 2 + Math.random() * (r.harmless ? 3 : 7);
      const shade = 0.15 + Math.random() * 0.15;
      fx.dust.spawn({
        x: r.x, y: groundY + 0.5 + Math.random(), z: r.z,
        vx: Math.cos(a) * out, vy: 1 + Math.random() * 4, vz: Math.sin(a) * out,
        life: 1.8 + Math.random() * 1.8, size: 1.2 + Math.random(), endSize: 4 + Math.random() * 3,
        alpha: 0.7, color: fx._color.setRGB(shade * 1.1, shade, shade * 0.9), gravity: -0.3, drag: 1.4,
      });
    }
    if (!r.harmless) {
      // Stone chips fly out, and a small shockwave runs along the ground.
      fx.burst(at, 40, fx._color.setRGB(0.35, 0.32, 0.3), 9, 1.1, fx.dust, 0.5, 14);
      const ring = makeRing(0xffb080);
      ring.position.set(r.x, groundY + 0.3, r.z);
      fx.addTransient(ring, 0.7, (t) => {
        ring.scale.setScalar(1 + t * r.radius * 3.5);
        ring.material.opacity = (1 - t) * 1.1;
      });
      fx.impactShake = Math.max(fx.impactShake, CONFIG.effects.impactShake * 0.35 * (0.4 + 0.6 * place.near));
    }
  }
  // A fireball bursts into flame wherever it lands.
  if (r.fire) {
    fx.burst(fx._v.set(r.x, groundY + 1, r.z), 70, FLAME, 10, 0.9, fx.glow, 0.7, 2);
    fx.audio.ignite(place);
  }
  fx.audio.rockImpact(place, { blocked: r.blocked, ruined: r.ruined.length, harmless: r.harmless });
}

// Every frame: flames and smoke rise from every burning building;
// burning rocks trail fire.
export function updateFires(fx, dt, state, hands) {
  for (const city of Object.values(state.cities)) {
    for (const b of city.buildings) {
      if (!b.fire) continue;
      const top = CONFIG.world.plazaHeight + b.h * 0.7;
      if (Math.random() < dt * 24) {
        fx.glow.spawn({
          x: b.x + (Math.random() - 0.5) * b.w, y: CONFIG.world.plazaHeight + Math.random() * top, z: b.z + (Math.random() - 0.5) * b.d,
          vx: (Math.random() - 0.5), vy: 3 + Math.random() * 3, vz: (Math.random() - 0.5),
          life: 0.6 + Math.random() * 0.5, size: 0.7 + Math.random() * 0.5, endSize: 0.15,
          color: Math.random() < 0.5 ? FLAME : DEEP_FLAME, gravity: -2, drag: 1,
        });
      }
      if (Math.random() < dt * 5) {
        fx.dust.spawn({
          x: b.x, y: top + 1, z: b.z, vx: (Math.random() - 0.5) * 0.6, vy: 2 + Math.random(), vz: (Math.random() - 0.5) * 0.6,
          life: 2.5 + Math.random(), size: 1.2, endSize: 4.5, alpha: 0.5, color: DARK_SMOKE, gravity: -0.3, drag: 0.6,
        });
      }
    }
  }
  for (const rock of state.rocks || []) {
    if (!rock.fire || (rock.state !== 'held' && rock.state !== 'flying')) continue;
    let x = rock.x, y = rock.y + CONFIG.rocks.size * 0.4, z = rock.z;
    if (rock.state === 'held') {
      const hand = hands.find((h) => h.playerId === rock.heldBy);
      if (!hand) continue;
      x = hand.worldX; z = hand.worldZ; y = CONFIG.hand.hoverHeight - CONFIG.rocks.holdBelowPalm;
    }
    const count = Math.ceil(dt * 50);
    for (let i = 0; i < count; i++) {
      fx.glow.spawn({
        x: x + (Math.random() - 0.5) * 1.6, y: y + (Math.random() - 0.5) * 1.6, z: z + (Math.random() - 0.5) * 1.6,
        vx: (Math.random() - 0.5) * 2, vy: 2 + Math.random() * 3, vz: (Math.random() - 0.5) * 2,
        life: 0.35 + Math.random() * 0.3, size: 0.9, endSize: 0.2, color: Math.random() < 0.6 ? FLAME : DEEP_FLAME, gravity: -3, drag: 1.2,
      });
    }
  }
}
