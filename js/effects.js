// =============================================================
// effects.js — visuals that respond to the game:
//   • the crimson charge orb, inward wind, darkening sky over the target
//   • the energy column, flash, shockwave, dust, embers, ashfall
//   • the shield dome (flares and cracks when hit)
//   • nurture's golden light and rising motes
//   • a grey puff when a power fails
//
// It READS the game state each frame and REACTS to rule results.
// It never changes the game state.
// =============================================================

import * as THREE from 'three';
import { CONFIG } from './config.js';
import { chargeProgress, powerSettings } from './rules.js';

const CRIMSON = new THREE.Color().setRGB(3.2, 0.25, 0.18);
const GOLD = new THREE.Color().setRGB(2.4, 1.6, 0.55);

// ---------- A pool of soft glowing particles ----------
// Particles are recycled (oldest first) so the count never exceeds `max`.
class ParticlePool {
  constructor(scene, max, additive) {
    this.max = max;
    this.next = 0;
    this.pos = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3);
    this.size = new Float32Array(max);
    this.alpha = new Float32Array(max);
    this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max);     // seconds lived
    this.maxLife = new Float32Array(max);  // 0 = dead
    this.size0 = new Float32Array(max);
    this.size1 = new Float32Array(max);
    this.alpha0 = new Float32Array(max);
    this.gravity = new Float32Array(max);
    this.drag = new Float32Array(max);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1));
    this.uniforms = { uScale: { value: 500 } };
    const material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      vertexShader: /* glsl */ `
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aAlpha;
        uniform float uScale;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vColor = aColor;
          vAlpha = aAlpha;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * uScale / max(-mv.z, 0.1);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          float a = smoothstep(0.5, 0.0, d) * vAlpha;
          if (a < 0.005) discard;
          gl_FragColor = vec4(vColor, a);
        }`,
    });
    this.points = new THREE.Points(geo, material);
    this.points.frustumCulled = false;
    scene.add(this.points);
  }

  // o = { x,y,z, vx,vy,vz, life, size, endSize, alpha, color:THREE.Color, gravity, drag }
  spawn(o) {
    const i = this.next;
    this.next = (this.next + 1) % this.max;
    const k = i * 3;
    this.pos[k] = o.x; this.pos[k + 1] = o.y; this.pos[k + 2] = o.z;
    this.vel[k] = o.vx || 0; this.vel[k + 1] = o.vy || 0; this.vel[k + 2] = o.vz || 0;
    this.col[k] = o.color.r; this.col[k + 1] = o.color.g; this.col[k + 2] = o.color.b;
    this.life[i] = 0;
    this.maxLife[i] = o.life;
    this.size0[i] = o.size;
    this.size1[i] = o.endSize ?? o.size;
    this.alpha0[i] = o.alpha ?? 1;
    this.gravity[i] = o.gravity || 0;
    this.drag[i] = o.drag || 0;
  }

  update(dt, scale) {
    this.uniforms.uScale.value = scale;
    for (let i = 0; i < this.max; i++) {
      if (this.maxLife[i] <= 0) continue;
      this.life[i] += dt;
      const t = this.life[i] / this.maxLife[i];
      if (t >= 1) { this.maxLife[i] = 0; this.alpha[i] = 0; this.size[i] = 0; continue; }
      const k = i * 3;
      const damp = Math.exp(-this.drag[i] * dt);
      this.vel[k] *= damp; this.vel[k + 1] = this.vel[k + 1] * damp - this.gravity[i] * dt; this.vel[k + 2] *= damp;
      this.pos[k] += this.vel[k] * dt; this.pos[k + 1] += this.vel[k + 1] * dt; this.pos[k + 2] += this.vel[k + 2] * dt;
      this.size[i] = this.size0[i] + (this.size1[i] - this.size0[i]) * t;
      // Quick fade in, slow fade out.
      this.alpha[i] = this.alpha0[i] * Math.min(1, t * 8) * (1 - t);
    }
    const attrs = this.points.geometry.attributes;
    attrs.position.needsUpdate = attrs.aColor.needsUpdate = attrs.aSize.needsUpdate = attrs.aAlpha.needsUpdate = true;
  }
}

// ---------- Shaders for the column, dome and nurture beam ----------

const BEAM_VERTEX = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalV;
  varying vec3 vViewDir;
  void main() {
    vUv = uv;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vNormalV = normalize(normalMatrix * normal);
    vViewDir = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }`;

// Glowing column: brightest in the middle (facing you), fading up and at the edges.
const BEAM_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vNormalV;
  varying vec3 vViewDir;
  void main() {
    float facing = abs(dot(normalize(vNormalV), normalize(vViewDir)));
    float core = pow(facing, 1.5);
    float vertical = smoothstep(1.0, 0.15, vUv.y);
    float ripple = 0.8 + 0.2 * sin(vUv.y * 40.0 - uTime * 12.0);
    gl_FragColor = vec4(uColor * core * vertical * ripple * uOpacity, 1.0);
  }`;

// Shield dome: bright at the rim, with a hex-ish shimmer and cracks when hit.
const DOME_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uFlare;
  uniform float uCrack;
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vNormalV;
  varying vec3 vViewDir;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
  }
  void main() {
    float facing = abs(dot(normalize(vNormalV), normalize(vViewDir)));
    float rim = pow(1.0 - facing, 2.2);
    vec2 g = vUv * vec2(48.0, 16.0);
    float cells = smoothstep(0.42, 0.5, abs(fract(g.x + 0.5 * floor(g.y)) - 0.5) + abs(fract(g.y) - 0.5) * 0.6);
    float shimmer = 0.5 + 0.5 * sin(uTime * 2.0 + vUv.y * 30.0);
    float n = noise(vUv * vec2(40.0, 14.0));
    float crack = (1.0 - smoothstep(0.0, 0.04, abs(n - 0.5))) * uCrack;
    float base = rim * 0.9 + cells * 0.12 * shimmer + 0.04;
    vec3 col = uColor * (base * (1.0 + uFlare * 3.0)) + vec3(1.0, 0.9, 0.8) * crack * 2.5;
    gl_FragColor = vec4(col * uOpacity, 1.0);
  }`;

function radialTexture(inner, outer) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, inner);
  grad.addColorStop(1, outer);
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

// ---------- The effects manager ----------

export class Effects {
  constructor(titan, world, audio) {
    this.titan = titan;
    this.scene = titan.scene;
    this.world = world;
    this.audio = audio;

    const max = CONFIG.effects.maxParticles;
    this.glow = new ParticlePool(this.scene, Math.floor(max * 0.6), true);  // embers, sparks, motes
    this.dust = new ParticlePool(this.scene, Math.floor(max * 0.4), false); // dust, smoke, ash

    this.cloudTexture = radialTexture('rgba(0,0,0,1)', 'rgba(0,0,0,0)');
    this.transients = [];   // short-lived meshes (columns, shockwaves)
    this.ashfalls = [];     // ash falling over struck cities
    this.impactShake = 0;
    this.bloomBoost = 0;
    this.flashEl = document.getElementById('flash');
    this.flash = 0;

    // One reusable flash light (adding/removing lights causes stutter).
    this.flashLight = new THREE.PointLight(0xffd8b0, 0, 0, 2);
    this.scene.add(this.flashLight);

    this.perPlayer = new Map();
    this._tmpColor = new THREE.Color();
  }

  // Builds the per-player visuals for the current players (call each round).
  reset(state) {
    for (const v of this.perPlayer.values()) {
      for (const obj of Object.values(v)) {
        if (obj && obj.isObject3D) {
          this.scene.remove(obj);
          if (obj.geometry) obj.geometry.dispose();
          if (obj.material) obj.material.dispose();
        }
      }
    }
    this.perPlayer.clear();
    for (const player of state.players) this.perPlayer.set(player.id, this._makePlayerVisuals(player, state));
  }

  _makePlayerVisuals(player, state) {
    const city = state.cities[player.id];
    const color = new THREE.Color(player.color);
    const R = CONFIG.world.cityRadius;
    const v = {};

    // Charge orb: crimson shell + white-hot core + red light.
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
    v.orbLight = new THREE.PointLight(0xff2a1a, 0, 0, 2);

    // Dark cloud that gathers over the city under threat.
    v.cloud = new THREE.Mesh(
      new THREE.PlaneGeometry(R * 4.2, R * 4.2),
      new THREE.MeshBasicMaterial({ map: this.cloudTexture, color: 0x000000, transparent: true, opacity: 0, depthWrite: false, fog: false })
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

    // Shield dome.
    v.domeUniforms = {
      uColor: { value: color.clone().multiplyScalar(1.6) },
      uOpacity: { value: 0 }, uFlare: { value: 0 }, uCrack: { value: 0 }, uTime: { value: 0 },
    };
    v.dome = new THREE.Mesh(
      new THREE.SphereGeometry(R + 3, 64, 24, 0, Math.PI * 2, 0, Math.PI / 2),
      new THREE.ShaderMaterial({
        uniforms: v.domeUniforms, vertexShader: BEAM_VERTEX, fragmentShader: DOME_FRAGMENT,
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      })
    );
    v.dome.position.set(city.centerX, CONFIG.world.plazaHeight, city.centerZ);
    v.dome.visible = false;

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
    v.nurtureLight = new THREE.PointLight(0xffc46a, 0, 0, 2);

    v.lastOrb = new THREE.Vector3(city.centerX, CONFIG.hand.hoverHeight, city.centerZ);
    v.lastHand = new THREE.Vector3(city.centerX, CONFIG.hand.hoverHeight, city.centerZ);

    for (const obj of [v.orb, v.orbLight, v.cloud, v.warnRing, v.dome, v.beam, v.nurtureLight]) this.scene.add(obj);
    return v;
  }

  // ---------- Reacting to rule results ----------

  handleResults(results, state, localId) {
    for (const r of results) {
      const v = this.perPlayer.get(r.playerId);
      const isLocal = r.playerId === localId;
      switch (r.type) {
        case 'chargeStarted': {
          const player = state.players.find((p) => p.id === r.playerId);
          this.audio.startCharge(powerSettings(player).chargeTime);
          break;
        }
        case 'fizzle':
          if (v) this._burst(v.lastOrb, 40, CRIMSON, 6, 0.8, this.glow);
          if (v) this._burst(v.lastOrb, 16, new THREE.Color(0x4a4040), 2, 1.6, this.dust, 2.5);
          this.audio.fizzle();
          break;
        case 'strike':
          this._strike(r, state);
          break;
        case 'shieldOn':
        case 'shieldOff':
          if (isLocal) this.audio.setShield(r.type === 'shieldOn');
          break;
        case 'nurtureOn':
        case 'nurtureOff':
          if (isLocal) this.audio.setNurture(r.type === 'nurtureOn');
          break;
        case 'rebuilt':
          this._burst(new THREE.Vector3(r.x, 2, r.z), 14, GOLD, 3, 1.2, this.glow, 0.5, -1.5);
          if (isLocal) this.audio.chime();
          break;
        case 'crumbled': {
          // A building collapses into a plume of ash.
          const gy = Math.max(0, this.world.getGroundHeight(r.x, r.z));
          for (let i = 0; i < 6; i++) {
            const shade = 0.18 + Math.random() * 0.12;
            this.dust.spawn({
              x: r.x + (Math.random() - 0.5) * 2, y: gy + 0.5 + Math.random() * 3, z: r.z + (Math.random() - 0.5) * 2,
              vx: (Math.random() - 0.5) * 2, vy: 1 + Math.random() * 2, vz: (Math.random() - 0.5) * 2,
              life: 3 + Math.random() * 2, size: 1.5, endSize: 5, alpha: 0.7,
              color: new THREE.Color().setRGB(shade * 1.1, shade, shade * 0.9), gravity: -0.2, drag: 1,
            });
          }
          if (Math.random() < 0.3) this._burst(new THREE.Vector3(r.x, gy + 1, r.z), 3, new THREE.Color().setRGB(2.5, 0.8, 0.2), 4, 1.5, this.glow, 0.3, 4);
          break;
        }
        case 'crumbleStart':
          this.audio.crumble(CONFIG.round.crumbleSeconds);
          this.rumbleTime = CONFIG.round.crumbleSeconds; // steady tremor while it falls
          break;
        case 'roundEnd':
          this.audio.stopAll();
          this.audio.victory(r.winnerId === localId);
          break;
        case 'powerFailed':
          // A sputter of grey smoke from the hand.
          if (v) this._burst(v.lastHand, 24, new THREE.Color(0x6a6060), 3, 1.4, this.dust, 2.2, -0.5);
          if (isLocal) this.audio.fail();
          break;
      }
    }
  }

  // Spray of particles from a point.
  _burst(at, count, color, speed, life, pool, size = 0.6, gravity = 3) {
    for (let i = 0; i < count; i++) {
      const dir = new THREE.Vector3().randomDirection();
      pool.spawn({
        x: at.x, y: at.y, z: at.z,
        vx: dir.x * speed * (0.4 + Math.random()), vy: dir.y * speed * (0.4 + Math.random()), vz: dir.z * speed * (0.4 + Math.random()),
        life: life * (0.6 + Math.random() * 0.6), size, endSize: size * 1.8, color, gravity, drag: 1.5,
      });
    }
  }

  _strike(r, state) {
    const fx = CONFIG.effects;
    const groundY = Math.max(0, this.world.getGroundHeight(r.x, r.z));
    const at = new THREE.Vector3(r.x, groundY, r.z);

    // 1. The energy column slams down.
    const column = new THREE.Mesh(
      new THREE.CylinderGeometry(1, 1, 1, 32, 1, true).translate(0, 0.5, 0),
      new THREE.ShaderMaterial({
        uniforms: { uColor: { value: CRIMSON.clone() }, uOpacity: { value: 1 }, uTime: { value: 0 } },
        vertexShader: BEAM_VERTEX, fragmentShader: BEAM_FRAGMENT,
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      })
    );
    column.position.copy(at);
    this.scene.add(column);
    this.transients.push({
      mesh: column, life: 0, max: 0.75,
      update: (t, time) => {
        const width = r.radius * (t < 0.15 ? 0.25 + t * 3 : 0.7 * (1 - t) + 0.1);
        column.scale.set(width, 140 * Math.min(1, t * 10), width);
        column.material.uniforms.uOpacity.value = 1.6 * (1 - t);
        column.material.uniforms.uTime.value = time;
      },
    });

    // 2. Flash, bloom spike, shake.
    this.flashLight.position.set(r.x, groundY + 8, r.z);
    this.flashLight.intensity = r.blocked ? 12000 : 30000;
    this.flash = r.blocked ? 0.25 : 0.55;
    this.bloomBoost = 1.6;
    this.impactShake = fx.impactShake;

    // 3. Shockwave ring along the ground.
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.82, 1, 96),
      new THREE.MeshBasicMaterial({ color: r.blocked ? 0xffffff : 0xff6a3a, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(r.x, groundY + 0.3, r.z);
    this.scene.add(ring);
    this.transients.push({
      mesh: ring, life: 0, max: 1.1,
      update: (t) => {
        ring.scale.setScalar(1 + t * r.radius * 4.5);
        ring.material.opacity = (1 - t) * 1.5;
      },
    });

    const defender = r.targetId ? this.perPlayer.get(r.targetId) : null;
    if (r.blocked && defender) {
      // The dome flares and cracks instead.
      defender.domeUniforms.uFlare.value = 1;
      defender.domeUniforms.uCrack.value = 1;
      this._burst(new THREE.Vector3(r.x, CONFIG.world.cityRadius * 0.9, r.z), 80, new THREE.Color().setRGB(2.5, 2.2, 2), 14, 1, this.glow, 0.5, 6);
    } else {
      if (r.shieldBroken && defender) defender.domeUniforms.uCrack.value = 1;
      // Dust rolls outward.
      for (let i = 0; i < 160; i++) {
        const a = Math.random() * Math.PI * 2;
        const d = Math.random() * r.radius;
        const out = 3 + Math.random() * 9;
        const shade = 0.15 + Math.random() * 0.15;
        this.dust.spawn({
          x: r.x + Math.cos(a) * d, y: groundY + 0.5 + Math.random() * 2, z: r.z + Math.sin(a) * d,
          vx: Math.cos(a) * out, vy: 1 + Math.random() * 5, vz: Math.sin(a) * out,
          life: 2.5 + Math.random() * 2.5, size: 2 + Math.random() * 2, endSize: 7 + Math.random() * 4,
          alpha: 0.75, color: this._tmpColor.setRGB(shade * 1.1, shade, shade * 0.9).clone(), gravity: -0.4, drag: 1.4,
        });
      }
      // Embers fly up and drift down.
      for (let i = 0; i < 170; i++) {
        const a = Math.random() * Math.PI * 2;
        const d = Math.random() * r.radius;
        this.glow.spawn({
          x: r.x + Math.cos(a) * d, y: groundY + 1, z: r.z + Math.sin(a) * d,
          vx: Math.cos(a) * (2 + Math.random() * 6), vy: 6 + Math.random() * 14, vz: Math.sin(a) * (2 + Math.random() * 6),
          life: 1.5 + Math.random() * 2.5, size: 0.35 + Math.random() * 0.45, endSize: 0.15,
          color: new THREE.Color().setRGB(3, 0.9 + Math.random() * 0.6, 0.25), gravity: 5, drag: 0.8,
        });
      }
      // 4. After the silence, ash falls over the city.
      this.ashfalls.push({ x: r.x, z: r.z, delay: fx.silenceSeconds, time: fx.ashfallSeconds });
    }

    this.audio.impact(r.blocked);
    this.audio.silence(fx.silenceSeconds);
  }

  // ---------- Every frame ----------

  update(dt, time, state, hands) {
    const fx = CONFIG.effects;
    const hover = CONFIG.hand.hoverHeight;
    let chargeShake = 0;

    for (const player of state.players) {
      const v = this.perPlayer.get(player.id);
      if (!v) continue;
      const powers = state.powers[player.id];
      const hand = hands.find((h) => h.playerId === player.id);
      if (hand) v.lastHand.set(hand.worldX, hover, hand.worldZ);

      // ----- Charge orb + warning over the target -----
      const charge = powers.charge;
      if (charge && hand) {
        const p = chargeProgress(state, player.id);
        const full = p >= 1;
        const pulse = full ? 1 + Math.sin(time * 14) * 0.08 : 1;
        v.orb.visible = true;
        v.orb.position.set(hand.worldX, hover - CONFIG.hand.size * 0.55, hand.worldZ);
        v.orb.scale.setScalar((0.3 + p * 2.1) * pulse);
        v.orb.position.x += (Math.random() - 0.5) * p * 0.15;
        v.lastOrb.copy(v.orb.position);
        v.orbLight.position.copy(v.orb.position);
        v.orbLight.intensity = 260 * p;
        chargeShake = Math.max(chargeShake, fx.chargeShake * p);
        // Wind swirls inward toward the orb.
        const spawnCount = Math.ceil((2 + p * 6) * (dt * 60));
        for (let i = 0; i < spawnCount; i++) {
          const dir = new THREE.Vector3().randomDirection();
          const dist = 6 + Math.random() * 5;
          const tangent = new THREE.Vector3(-dir.z, 0, dir.x).multiplyScalar(4);
          this.glow.spawn({
            x: v.orb.position.x + dir.x * dist, y: v.orb.position.y + dir.y * dist * 0.6, z: v.orb.position.z + dir.z * dist,
            vx: -dir.x * dist * 1.6 + tangent.x, vy: -dir.y * dist, vz: -dir.z * dist * 1.6 + tangent.z,
            life: 0.55, size: 0.3 + Math.random() * 0.3, endSize: 0.1, color: CRIMSON, alpha: 0.6 + p * 0.4,
          });
        }
      } else {
        v.orb.visible = false;
        v.orbLight.intensity = 0;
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

      // ----- Nurture light -----
      const nurture = powers.nurture;
      v.beamLevel += ((nurture ? 1 : 0) - v.beamLevel) * (1 - Math.exp(-5 * dt));
      v.beam.visible = v.beamLevel > 0.01;
      v.beamUniforms.uOpacity.value = v.beamLevel;
      v.beamUniforms.uTime.value = time * 0.2;
      v.nurtureLight.intensity = 140 * v.beamLevel;
      if (nurture) {
        const gy = Math.max(0, this.world.getGroundHeight(nurture.x, nurture.z));
        v.beam.position.set(nurture.x, gy, nurture.z);
        v.nurtureLight.position.set(nurture.x, gy + 4, nurture.z);
        // Golden motes rising from the streets.
        if (Math.random() < dt * 30) {
          const a = Math.random() * Math.PI * 2;
          const d = Math.random() * CONFIG.powers.nurtureRadius;
          this.glow.spawn({
            x: nurture.x + Math.cos(a) * d, y: gy + 0.5, z: nurture.z + Math.sin(a) * d,
            vx: 0, vy: 2 + Math.random() * 2, vz: 0, life: 2.5, size: 0.35, endSize: 0.1, color: GOLD, alpha: 0.9,
          });
        }
      }
    }

    // ----- Sky darkens over any city that a charge is aimed at -----
    const threatened = new Map();
    for (const player of state.players) {
      const charge = state.powers[player.id].charge;
      if (charge && charge.targetId) {
        threatened.set(charge.targetId, Math.max(threatened.get(charge.targetId) || 0, chargeProgress(state, player.id)));
      }
    }
    for (const [id, v] of this.perPlayer) {
      const goal = threatened.get(id) || 0;
      v.cloudLevel += (goal - v.cloudLevel) * (1 - Math.exp(-(goal > v.cloudLevel ? 8 : 1.5) * dt));
      v.cloud.visible = v.warnRing.visible = v.cloudLevel > 0.01;
      v.cloud.material.opacity = v.cloudLevel * 0.8;
      v.warnRing.material.opacity = v.cloudLevel * (0.35 + 0.25 * Math.sin(time * 8));
    }

    // ----- Short-lived meshes -----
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

    // ----- Ash falling over struck cities -----
    this.ashfalls = this.ashfalls.filter((a) => {
      if (a.delay > 0) { a.delay -= dt; return true; }
      a.time -= dt;
      const count = Math.random() < dt * 40 ? 1 : 0;
      for (let i = 0; i < count; i++) {
        const ang = Math.random() * Math.PI * 2;
        const d = Math.random() * CONFIG.world.cityRadius;
        this.dust.spawn({
          x: a.x + Math.cos(ang) * d, y: 26 + Math.random() * 8, z: a.z + Math.sin(ang) * d,
          vx: (Math.random() - 0.5) * 0.6, vy: -1.6 - Math.random(), vz: (Math.random() - 0.5) * 0.6,
          life: 12, size: 0.5, endSize: 0.4, alpha: 0.9, color: new THREE.Color(0x8d8580),
        });
      }
      return a.time > 0;
    });

    // ----- Flash, shake and bloom fade back -----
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
    const h = this.titan.renderer.getDrawingBufferSize(new THREE.Vector2()).y;
    const scale = h / (2 * Math.tan(THREE.MathUtils.degToRad(this.titan.camera.fov) / 2));
    this.glow.update(dt, scale);
    this.dust.update(dt, scale);
  }
}
