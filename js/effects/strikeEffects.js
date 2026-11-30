// =============================================================
// effects/strikeEffects.js — the showpiece and its counter:
//   • the STRIKE: the energy column falls from the sky, then the
//     impact (flash, shockwave, dust, embers, burnt crater, ashfall)
//   • the SHIELD: the dome rises with a ring of light; a shield that
//     gives out shatters into shards
// `fx` is the Effects manager (effects.js).
// =============================================================

import { CONFIG, cityOuterRadius } from '../../shared/config.js';
import { COLORS, COLUMN_HEIGHT, makeColumn, makeRing, makeScorch, ageScorch } from './look.js';

const { GOLD, WHITE_SPARK } = COLORS;

// The strike: the column falls from the sky, then the impact.
export function strikeEffect(fx, r, state, v, isLocal) {
  const groundY = Math.max(0, fx.world.getGroundHeight(r.x, r.z));

  // The release: the charge sound stops with a crack from the striking hand.
  // (A thrown-back strike comes from the shield, not from a hand.)
  if (!r.reflected) {
    fx.audio.stopCharge(r.playerId);
    if (v) fx.audio.release(fx.place(v.lastOrb.x, v.lastOrb.z, isLocal ? 1 : null));
  }

  // 1. The energy column falls from the sky and slams into the ground.
  const column = makeColumn();
  column.position.set(r.x, groundY, r.z);
  const drop = CONFIG.effects.columnDropSeconds;
  const total = drop + 0.75;
  fx.addTransient(column, total, (t, time) => {
    const seconds = t * total;
    const fallen = Math.min(1, seconds / drop);         // 0 = still in the sky, 1 = landed
    const after = Math.max(0, (seconds - drop) / 0.75); // 0 → 1 after landing
    const width = r.radius * (after < 0.15 ? 0.25 + after * 3 : 0.7 * (1 - after) + 0.1);
    column.position.y = groundY + COLUMN_HEIGHT * (1 - fallen);
    column.scale.set(width, COLUMN_HEIGHT, width);
    column.material.uniforms.uOpacity.value = 1.6 * (1 - after);
    column.material.uniforms.uTime.value = time;
  });

  // 2–4. Everything else happens when it lands.
  fx.later(drop, () => strikeImpact(fx, r, state, groundY));
}

function strikeImpact(fx, r, state, groundY) {
  const cfg = CONFIG.effects;
  const place = fx.place(r.x, r.z);

  // Flash, bloom spike, shake (stronger the nearer it is to you).
  fx.flashLight.position.set(r.x, groundY + 8, r.z);
  fx.flashLight.intensity = r.blocked ? 12000 : 30000;
  fx.flash = r.blocked ? 0.25 : 0.55;
  fx.bloomBoost = 1.6;
  fx.impactShake = cfg.impactShake * (0.55 + 0.6 * place.near);

  // Shockwave ring along the ground.
  const ring = makeRing(r.blocked ? 0xffffff : 0xff6a3a);
  ring.position.set(r.x, groundY + 0.3, r.z);
  fx.addTransient(ring, 1.1, (t) => {
    ring.scale.setScalar(1 + t * r.radius * 4.5);
    ring.material.opacity = (1 - t) * 1.5;
  });

  const defender = r.targetId ? fx.perPlayer.get(r.targetId) : null;
  if (r.blocked && defender) {
    // The dome flares and cracks instead.
    defender.domeUniforms.uFlare.value = r.perfect ? 2 : 1;
    defender.domeUniforms.uCrack.value = r.perfect ? 0 : 1; // a perfect block leaves no cracks
    fx.burst(fx._v.set(r.x, CONFIG.world.cityRadius * 0.9, r.z), 80, WHITE_SPARK, 14, 1, fx.glow, 0.5, 6);
    if (r.perfect) fx.burst(fx._v.set(r.x, CONFIG.world.cityRadius * 0.9, r.z), 120, GOLD, 20, 1.3, fx.glow, 0.6, 2);
  } else {
    if (r.shieldBroken && defender) {
      defender.domeUniforms.uCrack.value = 1;
      shieldShatter(fx, r.targetId, state);
    }
    // Dust rolls outward.
    for (let i = 0; i < 160; i++) {
      const a = Math.random() * Math.PI * 2;
      const d = Math.random() * r.radius;
      const out = 3 + Math.random() * 9;
      const shade = 0.15 + Math.random() * 0.15;
      fx.dust.spawn({
        x: r.x + Math.cos(a) * d, y: groundY + 0.5 + Math.random() * 2, z: r.z + Math.sin(a) * d,
        vx: Math.cos(a) * out, vy: 1 + Math.random() * 5, vz: Math.sin(a) * out,
        life: 2.5 + Math.random() * 2.5, size: 2 + Math.random() * 2, endSize: 7 + Math.random() * 4,
        alpha: 0.75, color: fx._color.setRGB(shade * 1.1, shade, shade * 0.9), gravity: -0.4, drag: 1.4,
      });
    }
    // Embers fly up and drift down.
    for (let i = 0; i < 170; i++) {
      const a = Math.random() * Math.PI * 2;
      const d = Math.random() * r.radius;
      fx.glow.spawn({
        x: r.x + Math.cos(a) * d, y: groundY + 1, z: r.z + Math.sin(a) * d,
        vx: Math.cos(a) * (2 + Math.random() * 6), vy: 6 + Math.random() * 14, vz: Math.sin(a) * (2 + Math.random() * 6),
        life: 1.5 + Math.random() * 2.5, size: 0.35 + Math.random() * 0.45, endSize: 0.15,
        color: fx._color.setRGB(3, 0.9 + Math.random() * 0.6, 0.25), gravity: 5, drag: 0.8,
      });
    }
    // A burnt crater: white-hot at first, cooling to black, then fading.
    if (r.targetId) {
      const scorch = makeScorch(r.radius, fx.scorchTexture);
      scorch.position.set(r.x, groundY + 0.06, r.z);
      fx.addTransient(scorch, cfg.scorchSeconds, (t) => ageScorch(scorch, t));
    }
    // 4. After the silence, ash falls over the city.
    fx.ashfalls.push({ x: r.x, z: r.z, delay: cfg.silenceSeconds, time: cfg.ashfallSeconds });
  }

  fx.audio.impact(place, { blocked: r.blocked, shieldBroken: r.shieldBroken, ruined: r.ruined.length });
  fx.audio.silence(cfg.silenceSeconds);
}

// A shield is raised: the dome rises out of the ground with a ring of light.
export function shieldUp(fx, playerId, state) {
  const v = fx.perPlayer.get(playerId);
  const city = state.cities[playerId];
  if (!v || !city) return;
  v.domeRise = 0;
  const R = cityOuterRadius() + 1.5;
  const ring = makeRing(v.domeUniforms.uColor.value);
  ring.position.set(city.centerX, CONFIG.world.plazaHeight + 0.15, city.centerZ);
  fx.addTransient(ring, 0.8, (t) => {
    ring.scale.setScalar(2 + t * (R - 2));
    ring.material.opacity = (1 - t) * 1.2;
  });
  fx.audio.shieldUp(fx.place(city.centerX, city.centerZ));
}

// A shield that couldn't pay for the hit bursts into shards of light.
export function shieldShatter(fx, playerId, state) {
  const v = fx.perPlayer.get(playerId);
  const city = state.cities[playerId];
  if (!v || !city) return;
  const R = cityOuterRadius() + 1.5;
  const color = v.domeUniforms.uColor.value;
  for (let i = 0; i < 140; i++) {
    // A random point on the dome's surface; shards fly outward from it.
    const dir = fx._dir.randomDirection();
    dir.y = Math.abs(dir.y);
    const speed = 5 + Math.random() * 7;
    fx.glow.spawn({
      x: city.centerX + dir.x * R, y: CONFIG.world.plazaHeight + dir.y * R, z: city.centerZ + dir.z * R,
      vx: dir.x * speed, vy: dir.y * speed + 3, vz: dir.z * speed,
      life: 1.4 + Math.random() * 0.8, size: 0.45 + Math.random() * 0.3, endSize: 0.1,
      color, gravity: 9, drag: 0.6,
    });
  }
}
