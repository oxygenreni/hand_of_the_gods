// =============================================================
// effects.js — visuals (and the sounds that go with them) that
// respond to the game:
//   • the crimson charge orb, inward wind, darkening sky over the target
//   • the energy column falling from the sky, flash, shockwave, dust,
//     embers, a burnt crater, ashfall
//   • the shield dome (rises when raised, flares and cracks when hit,
//     shatters when it gives out)
//   • nurture's golden light and rising motes
//   • a grey puff when a power fails
//
// It READS the game state each frame and REACTS to rule results.
// It never changes the game state.
// =============================================================

import * as THREE from 'three';
import { CONFIG, cityOuterRadius } from './config.js';
import { chargeProgress, stormProgress, powerSettings } from './rules.js';

const CRIMSON = new THREE.Color().setRGB(3.2, 0.25, 0.18);
const GOLD = new THREE.Color().setRGB(2.4, 1.6, 0.55);
const ASH = new THREE.Color(0x8d8580);
const SMOKE = new THREE.Color(0x6a6060);
const DARK_SMOKE = new THREE.Color(0x4a4040);
const ORB_LIGHT = new THREE.Color(0xff2a1a);
const VIOLET = new THREE.Color().setRGB(1.4, 0.5, 2.4);   // the Comet Storm's color
const STORM_LIGHT = new THREE.Color(0xa060ff);
const FLAME = new THREE.Color().setRGB(3, 1.1, 0.25);
const DEEP_FLAME = new THREE.Color().setRGB(2.4, 0.45, 0.1);
const STEAM = new THREE.Color(0xc8c4c0);
const COMET_HEAD = new THREE.Color().setRGB(4, 2.2, 1.2);
const COMET_TAIL = new THREE.Color().setRGB(2.2, 0.8, 1.6);
const NURTURE_LIGHT = new THREE.Color(0xffc46a);
const WHITE_SPARK = new THREE.Color().setRGB(2.5, 2.2, 2);
const HOT_CRATER = new THREE.Color().setRGB(3.2, 1.1, 0.3);     // freshly burnt ground
const COLD_CRATER = new THREE.Color().setRGB(0.03, 0.02, 0.02); // ...once it has cooled
const COLUMN_HEIGHT = 140; // the strike column reaches far into the sky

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
  // The color is copied, so the same Color object can be reused for many spawns.
  spawn(o) {
    const i = this.next;
    this.next = (this.next + 1) % this.max;
    const k = i * 3;
    this.pos[k] = o.x; this.pos[k + 1] = o.y; this.pos[k + 2] = o.z;
    this.vel[k] = o.vx || 0; this.vel[k + 1] = o.vy || 0; this.vel[k + 2] = o.vz || 0;
    this.col[k] = o.color.r; this.col[k + 1] = o.color.g; this.col[k + 2] = o.color.b;
    this.colorsChanged = true;
    this.alive = true;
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
    // Nothing alive: nothing to move, upload or draw.
    if (!this.alive) { this.points.visible = false; return; }
    this.points.visible = true;
    let anyAlive = false;
    for (let i = 0; i < this.max; i++) {
      if (this.maxLife[i] <= 0) continue;
      this.life[i] += dt;
      const t = this.life[i] / this.maxLife[i];
      if (t >= 1) { this.maxLife[i] = 0; this.alpha[i] = 0; this.size[i] = 0; continue; }
      anyAlive = true;
      const k = i * 3;
      const damp = Math.exp(-this.drag[i] * dt);
      this.vel[k] *= damp; this.vel[k + 1] = this.vel[k + 1] * damp - this.gravity[i] * dt; this.vel[k + 2] *= damp;
      this.pos[k] += this.vel[k] * dt; this.pos[k + 1] += this.vel[k + 1] * dt; this.pos[k + 2] += this.vel[k + 2] * dt;
      this.size[i] = this.size0[i] + (this.size1[i] - this.size0[i]) * t;
      // Quick fade in, slow fade out.
      this.alpha[i] = this.alpha0[i] * Math.min(1, t * 8) * (1 - t);
    }
    const attrs = this.points.geometry.attributes;
    attrs.position.needsUpdate = attrs.aSize.needsUpdate = attrs.aAlpha.needsUpdate = true;
    if (this.colorsChanged) { attrs.aColor.needsUpdate = true; this.colorsChanged = false; }
    this.alive = anyAlive; // (one last upload above hides the particles that just died)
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

// ---------- Procedural textures (drawn on canvases, no image files) ----------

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

// A ragged burn mark: several overlapping soft blobs. White, so the
// material's color decides how hot or cold it looks; the shape is in the alpha.
function scorchTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  for (let i = 0; i < 14; i++) {
    const a = Math.random() * Math.PI * 2;
    const d = i === 0 ? 0 : 10 + Math.random() * 20;
    const x = 64 + Math.cos(a) * d;
    const y = 64 + Math.sin(a) * d;
    const r = i === 0 ? 40 : 14 + Math.random() * 16;
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, 'rgba(255,255,255,0.55)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
  }
  return new THREE.CanvasTexture(c);
}

// ---------- The effects manager ----------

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
    for (const player of state.players) this.perPlayer.set(player.id, this._makePlayerVisuals(player, state));
    this._prewarm();
  }

  _makePlayerVisuals(player, state) {
    const city = state.cities[player.id];
    const color = new THREE.Color(player.color);
    const R = cityOuterRadius(); // the city plus its growth ring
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
    // ONE light per god, used for the charge orb (red) OR the nurture glow
    // (gold); a god can't do both at once. (Every light costs something on
    // every pixel, even when dark, so the scene keeps as few as possible.)
    v.handLight = new THREE.PointLight(0xff2a1a, 0, 0, 2);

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

    for (const obj of [v.orb, v.handLight, v.cloud, v.warnRing, v.aimRing, v.aimFill, v.dome, v.beam]) this.scene.add(obj);
    return v;
  }

  // Shaders are compiled the first time something is drawn, which causes a
  // visible hitch (for example on the very first strike). Compiling them
  // all up front, while the world is being built, avoids that.
  _prewarm() {
    const temp = [this._makeColumn(), this._makeRing(0xffffff), this._makeScorch(1)];
    temp.forEach((m) => this.scene.add(m));
    const shown = [];
    for (const v of this.perPlayer.values()) {
      for (const obj of [v.orb, v.cloud, v.warnRing, v.aimRing, v.aimFill, v.dome, v.beam]) {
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

  // ---------- Small builders ----------

  // The strike's energy column (a tall open cylinder, base at y = 0).
  _makeColumn() {
    return new THREE.Mesh(
      new THREE.CylinderGeometry(1, 1, 1, 32, 1, true).translate(0, 0.5, 0),
      new THREE.ShaderMaterial({
        uniforms: { uColor: { value: CRIMSON.clone() }, uOpacity: { value: 0 }, uTime: { value: 0 } },
        vertexShader: BEAM_VERTEX, fragmentShader: BEAM_FRAGMENT,
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      })
    );
  }

  // A flat glowing ring lying on the ground (shockwaves).
  _makeRing(color) {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.82, 1, 96),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide })
    );
    ring.rotation.x = -Math.PI / 2;
    return ring;
  }

  // A burnt crater lying on the ground.
  _makeScorch(radius) {
    const scorch = new THREE.Mesh(
      new THREE.PlaneGeometry(radius * 2.6, radius * 2.6),
      new THREE.MeshBasicMaterial({
        map: this.scorchTexture, color: HOT_CRATER.clone(), transparent: true, opacity: 0,
        depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4,
      })
    );
    scorch.rotation.x = -Math.PI / 2;
    scorch.rotation.z = Math.random() * Math.PI * 2;
    return scorch;
  }

  // Adds a mesh that lives for `seconds`. Each frame `update(t, time)` is
  // called with t going 0 → 1; afterwards the mesh is removed and freed.
  _addTransient(mesh, seconds, update) {
    this.scene.add(mesh);
    this.transients.push({ mesh, life: 0, max: seconds, update });
  }

  // Runs `fn` after `seconds`.
  _later(seconds, fn) {
    this.pending.push({ wait: seconds, fn });
  }

  // Where a sound happens, for the audio engine (see audio.js):
  // pan from its position on screen, and how near it is to YOUR city.
  // Pass `near` to override (e.g. 1 for sounds in your own hand).
  _place(x, z, near = null) {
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

  // ---------- Reacting to rule results ----------

  handleResults(results, state, localId = this.localId) {
    this.state = state;
    this.localId = localId;
    for (const r of results) {
      const v = this.perPlayer.get(r.playerId);
      const isLocal = r.playerId === localId;
      switch (r.type) {
        case 'chargeStarted': {
          const player = state.players.find((p) => p.id === r.playerId);
          // Your own charge sounds as if it's in your hand; a rival's comes from theirs.
          const place = v ? this._place(v.lastHand.x, v.lastHand.z, isLocal ? 1 : null) : undefined;
          this.audio.startCharge(r.playerId, powerSettings(player).chargeTime, place);
          break;
        }
        case 'stormCharging': {
          const place = v ? this._place(v.lastHand.x, v.lastHand.z, isLocal ? 1 : null) : undefined;
          this.audio.startCharge(r.playerId, CONFIG.storm.chargeTime, place);
          break;
        }
        case 'stormUnleashed':
          this.audio.stopCharge(r.playerId);
          this._stormUnleashed(r);
          break;
        case 'cometFalling':
          this._cometFalling(r);
          break;
        case 'cometImpact':
          this._cometImpact(r);
          break;
        case 'rockIgnited':
          this.audio.ignite(this._place(v ? v.lastHand.x : 0, v ? v.lastHand.z : 0, isLocal ? 1 : null));
          if (v) this._burst(this._v.set(v.lastHand.x, CONFIG.hand.hoverHeight - CONFIG.rocks.holdBelowPalm, v.lastHand.z), 40, FLAME, 6, 0.6, this.glow, 0.6, -3);
          break;
        case 'fireSpread': {
          const gy = Math.max(0, this.world.getGroundHeight(r.x, r.z));
          this._burst(this._v.set(r.x, gy + 2, r.z), 18, FLAME, 4, 0.6, this.glow, 0.5, -2);
          this.audio.crackle(this._place(r.x, r.z));
          break;
        }
        case 'burntDown': {
          const gy = Math.max(0, this.world.getGroundHeight(r.x, r.z));
          this._burst(this._v.set(r.x, gy + 1.5, r.z), 30, DARK_SMOKE, 3, 2.2, this.dust, 2.5, -0.6);
          this._burst(this._v.set(r.x, gy + 1.5, r.z), 25, DEEP_FLAME, 5, 1, this.glow, 0.4, 3);
          this.audio.rockImpact(this._place(r.x, r.z), { harmless: true });
          break;
        }
        case 'fireOut': {
          const gy = Math.max(0, this.world.getGroundHeight(r.x, r.z));
          this._burst(this._v.set(r.x, gy + 2, r.z), 30, STEAM, 2.5, 1.8, this.dust, 2, -1.2);
          this.audio.hiss(this._place(r.x, r.z));
          break;
        }
        case 'cityGrows': {
          // Building stone piles up on the empty lot.
          const gy = Math.max(0, this.world.getGroundHeight(r.x, r.z));
          this._burst(this._v.set(r.x, gy + 0.5, r.z), 14, DARK_SMOKE, 2, 1.4, this.dust, 1.4, -0.2);
          break;
        }
        case 'grown':
          // A new building is finished: a soft golden glow.
          this._burst(this._v.set(r.x, 3, r.z), 20, GOLD, 3, 1.4, this.glow, 0.5, -1.5);
          if (isLocal) this.audio.chime();
          break;
        case 'finalPhase':
          this.titan.setBurning(true);
          this.audio.toll();
          break;
        case 'stormFizzle':
        case 'fizzle':
          if (v) {
            this._burst(v.lastOrb, 40, CRIMSON, 6, 0.8, this.glow);
            this._burst(v.lastOrb, 16, DARK_SMOKE, 2, 1.6, this.dust, 2.5);
          }
          this.audio.stopCharge(r.playerId);
          this.audio.fizzle(v ? this._place(v.lastOrb.x, v.lastOrb.z, isLocal ? 1 : null) : undefined);
          break;
        case 'strike':
          // A strike thrown back by a perfect block lands a moment after the block.
          if (r.reflected) this._later(CONFIG.effects.reflectDelay, () => this._strike(r, state, v, isLocal));
          else this._strike(r, state, v, isLocal);
          break;
        case 'rockGrabbed': {
          // Dust and grit shaken loose as the rock is torn from the ground.
          const gy = Math.max(0, this.world.getGroundHeight(r.x, r.z));
          this._burst(this._v.set(r.x, gy + 0.5, r.z), 40, DARK_SMOKE, 4, 1.4, this.dust, 1.8, -0.3);
          // A ring of light where it was torn out, in the grabber's color.
          const player = state.players.find((p) => p.id === r.playerId);
          const ring = this._makeRing(player ? player.color : 0xffffff);
          ring.position.set(r.x, gy + 0.2, r.z);
          this._addTransient(ring, 0.45, (t) => {
            ring.scale.setScalar(1 + t * 4);
            ring.material.opacity = (1 - t) * 1.2;
          });
          this.audio.rockGrab(this._place(r.x, r.z, isLocal ? 1 : null));
          break;
        }
        case 'rockThrown':
          if (v) this.audio.rockThrow(this._place(v.lastHand.x, v.lastHand.z, isLocal ? 1 : null), r.speed);
          break;
        case 'rockImpact':
          this._rockImpact(r);
          break;
        case 'rockLanded': {
          const gy = Math.max(0, this.world.getGroundHeight(r.x, r.z));
          this._burst(this._v.set(r.x, gy + 0.4, r.z), 30, DARK_SMOKE, 4, 1.6, this.dust, 1.8, -0.3);
          this.audio.rockLand(this._place(r.x, r.z));
          break;
        }
        case 'rockLost':
          // Swallowed by the abyss: a few sparks rise from the glow.
          this._burst(this._v.set(r.x, -2, r.z), 20, this._color.setRGB(3, 1, 0.3), 6, 1.2, this.glow, 0.4, -2);
          break;
        case 'shieldOn':
          this._shieldUp(r.playerId, state);
          if (isLocal) this.audio.setShield(true);
          break;
        case 'shieldOff':
          if (isLocal) this.audio.setShield(false);
          break;
        case 'nurtureOn':
        case 'nurtureOff':
          if (isLocal) this.audio.setNurture(r.type === 'nurtureOn');
          break;
        case 'rebuilt':
          this._burst(this._v.set(r.x, 2, r.z), 14, GOLD, 3, 1.2, this.glow, 0.5, -1.5);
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
              color: this._color.setRGB(shade * 1.1, shade, shade * 0.9), gravity: -0.2, drag: 1,
            });
          }
          if (Math.random() < 0.3) {
            this._burst(this._v.set(r.x, gy + 1, r.z), 3, this._color.setRGB(2.5, 0.8, 0.2), 4, 1.5, this.glow, 0.3, 4);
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
          if (v) this._burst(v.lastHand, 24, SMOKE, 3, 1.4, this.dust, 2.2, -0.5);
          if (isLocal) this.audio.fail();
          break;
      }
    }
  }

  // Spray of particles from a point.
  _burst(at, count, color, speed, life, pool, size = 0.6, gravity = 3) {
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

  // A shield is raised: the dome rises out of the ground with a ring of light.
  _shieldUp(playerId, state) {
    const v = this.perPlayer.get(playerId);
    const city = state.cities[playerId];
    if (!v || !city) return;
    v.domeRise = 0;
    const R = cityOuterRadius() + 1.5;
    const ring = this._makeRing(v.domeUniforms.uColor.value);
    ring.position.set(city.centerX, CONFIG.world.plazaHeight + 0.15, city.centerZ);
    this._addTransient(ring, 0.8, (t) => {
      ring.scale.setScalar(2 + t * (R - 2));
      ring.material.opacity = (1 - t) * 1.2;
    });
    this.audio.shieldUp(this._place(city.centerX, city.centerZ));
  }

  // A shield that couldn't pay for the hit bursts into shards of light.
  _shatter(playerId, state) {
    const v = this.perPlayer.get(playerId);
    const city = state.cities[playerId];
    if (!v || !city) return;
    const R = cityOuterRadius() + 1.5;
    const color = v.domeUniforms.uColor.value;
    for (let i = 0; i < 140; i++) {
      // A random point on the dome's surface; shards fly outward from it.
      const dir = this._dir.randomDirection();
      dir.y = Math.abs(dir.y);
      const speed = 5 + Math.random() * 7;
      this.glow.spawn({
        x: city.centerX + dir.x * R, y: CONFIG.world.plazaHeight + dir.y * R, z: city.centerZ + dir.z * R,
        vx: dir.x * speed, vy: dir.y * speed + 3, vz: dir.z * speed,
        life: 1.4 + Math.random() * 0.8, size: 0.45 + Math.random() * 0.3, endSize: 0.1,
        color, gravity: 9, drag: 0.6,
      });
    }
  }

  // The strike: the column falls from the sky, then the impact.
  _strike(r, state, v, isLocal) {
    const fx = CONFIG.effects;
    const groundY = Math.max(0, this.world.getGroundHeight(r.x, r.z));

    // The release: the charge sound stops with a crack from the striking hand.
    // (A thrown-back strike comes from the shield, not from a hand.)
    if (!r.reflected) {
      this.audio.stopCharge(r.playerId);
      if (v) this.audio.release(this._place(v.lastOrb.x, v.lastOrb.z, isLocal ? 1 : null));
    }

    // 1. The energy column falls from the sky and slams into the ground.
    const column = this._makeColumn();
    column.position.set(r.x, groundY, r.z);
    const drop = fx.columnDropSeconds;
    const total = drop + 0.75;
    this._addTransient(column, total, (t, time) => {
      const seconds = t * total;
      const fallen = Math.min(1, seconds / drop);    // 0 = still in the sky, 1 = landed
      const after = Math.max(0, (seconds - drop) / 0.75); // 0 → 1 after landing
      const width = r.radius * (after < 0.15 ? 0.25 + after * 3 : 0.7 * (1 - after) + 0.1);
      column.position.y = groundY + COLUMN_HEIGHT * (1 - fallen);
      column.scale.set(width, COLUMN_HEIGHT, width);
      column.material.uniforms.uOpacity.value = 1.6 * (1 - after);
      column.material.uniforms.uTime.value = time;
    });

    // 2–4. Everything else happens when it lands.
    this._later(drop, () => this._impact(r, state, groundY));
  }

  _impact(r, state, groundY) {
    const fx = CONFIG.effects;
    const place = this._place(r.x, r.z);

    // Flash, bloom spike, shake (stronger the nearer it is to you).
    this.flashLight.position.set(r.x, groundY + 8, r.z);
    this.flashLight.intensity = r.blocked ? 12000 : 30000;
    this.flash = r.blocked ? 0.25 : 0.55;
    this.bloomBoost = 1.6;
    this.impactShake = fx.impactShake * (0.55 + 0.6 * place.near);

    // Shockwave ring along the ground.
    const ring = this._makeRing(r.blocked ? 0xffffff : 0xff6a3a);
    ring.position.set(r.x, groundY + 0.3, r.z);
    this._addTransient(ring, 1.1, (t) => {
      ring.scale.setScalar(1 + t * r.radius * 4.5);
      ring.material.opacity = (1 - t) * 1.5;
    });

    const defender = r.targetId ? this.perPlayer.get(r.targetId) : null;
    if (r.blocked && defender) {
      // The dome flares and cracks instead.
      defender.domeUniforms.uFlare.value = r.perfect ? 2 : 1;
      defender.domeUniforms.uCrack.value = r.perfect ? 0 : 1; // a perfect block leaves no cracks
      this._burst(this._v.set(r.x, CONFIG.world.cityRadius * 0.9, r.z), 80, WHITE_SPARK, 14, 1, this.glow, 0.5, 6);
      if (r.perfect) this._burst(this._v.set(r.x, CONFIG.world.cityRadius * 0.9, r.z), 120, GOLD, 20, 1.3, this.glow, 0.6, 2);
    } else {
      if (r.shieldBroken && defender) {
        defender.domeUniforms.uCrack.value = 1;
        this._shatter(r.targetId, state);
      }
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
          alpha: 0.75, color: this._color.setRGB(shade * 1.1, shade, shade * 0.9), gravity: -0.4, drag: 1.4,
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
          color: this._color.setRGB(3, 0.9 + Math.random() * 0.6, 0.25), gravity: 5, drag: 0.8,
        });
      }
      // A burnt crater: white-hot at first, cooling to black, then fading.
      if (r.targetId) {
        const scorch = this._makeScorch(r.radius);
        scorch.position.set(r.x, groundY + 0.06, r.z);
        this._addTransient(scorch, fx.scorchSeconds, (t) => {
          scorch.material.color.copy(HOT_CRATER).lerp(COLD_CRATER, Math.min(1, Math.pow(t * 4, 0.6)));
          scorch.material.opacity = Math.min(1, t * 40) * (t < 0.75 ? 1 : (1 - t) / 0.25);
        });
      }
      // 4. After the silence, ash falls over the city.
      this.ashfalls.push({ x: r.x, z: r.z, delay: fx.silenceSeconds, time: fx.ashfallSeconds });
    }

    this.audio.impact(place, { blocked: r.blocked, shieldBroken: r.shieldBroken, ruined: r.ruined.length });
    this.audio.silence(fx.silenceSeconds);
  }

  // Flames and smoke rise from every burning building; burning rocks trail fire.
  _updateFires(dt, state, hands) {
    for (const city of Object.values(state.cities)) {
      for (const b of city.buildings) {
        if (!b.fire) continue;
        const top = CONFIG.world.plazaHeight + b.h * 0.7;
        if (Math.random() < dt * 24) {
          this.glow.spawn({
            x: b.x + (Math.random() - 0.5) * b.w, y: CONFIG.world.plazaHeight + Math.random() * top, z: b.z + (Math.random() - 0.5) * b.d,
            vx: (Math.random() - 0.5), vy: 3 + Math.random() * 3, vz: (Math.random() - 0.5),
            life: 0.6 + Math.random() * 0.5, size: 0.7 + Math.random() * 0.5, endSize: 0.15,
            color: Math.random() < 0.5 ? FLAME : DEEP_FLAME, gravity: -2, drag: 1,
          });
        }
        if (Math.random() < dt * 5) {
          this.dust.spawn({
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
        this.glow.spawn({
          x: x + (Math.random() - 0.5) * 1.6, y: y + (Math.random() - 0.5) * 1.6, z: z + (Math.random() - 0.5) * 1.6,
          vx: (Math.random() - 0.5) * 2, vy: 2 + Math.random() * 3, vz: (Math.random() - 0.5) * 2,
          life: 0.35 + Math.random() * 0.3, size: 0.9, endSize: 0.2, color: Math.random() < 0.6 ? FLAME : DEEP_FLAME, gravity: -3, drag: 1.2,
        });
      }
    }
  }

  // ---------- Comet Storm ----------

  // The storm breaks: a swirling vortex of violet cloud gathers over the
  // spot, a ring of light marks where the comets will fall, and thunder rolls.
  _stormUnleashed(r) {
    const S = CONFIG.storm;
    const gy = Math.max(0, this.world.getGroundHeight(r.x, r.z));
    const seconds = S.seconds + S.fallSeconds + 1.2;

    const vortex = new THREE.Mesh(
      new THREE.PlaneGeometry(r.radius * 4, r.radius * 4),
      new THREE.MeshBasicMaterial({ map: this.cloudTexture, color: 0x2a0f40, transparent: true, opacity: 0, depthWrite: false, fog: false })
    );
    vortex.rotation.x = -Math.PI / 2;
    vortex.position.set(r.x, 42, r.z);
    vortex.renderOrder = 2;
    this._addTransient(vortex, seconds, (t) => {
      vortex.rotation.z = t * 6;
      vortex.material.opacity = Math.min(1, t * 8) * Math.min(1, (1 - t) * 4) * 0.85;
    });

    const ring = this._makeRing(VIOLET);
    ring.position.set(r.x, gy + 0.25, r.z);
    this._addTransient(ring, seconds, (t) => {
      ring.scale.setScalar(r.radius * (1 + 0.03 * Math.sin(t * 40)));
      ring.material.opacity = Math.min(1, t * 6) * Math.min(1, (1 - t) * 4) * 0.7;
    });

    this.flash = Math.max(this.flash, 0.2);
    this.audio.stormUnleash(this._place(r.x, r.z));
  }

  // One comet streaks down from the vortex: a white-hot head with a violet tail.
  _cometFalling(r) {
    const fall = r.fall;
    const gy = Math.max(0, this.world.getGroundHeight(r.x, r.z));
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
    this._addTransient(head, fall, (t) => {
      here.copy(from).lerp(to, t);
      head.position.copy(here);
      if (Math.random() < 0.7) {
        this.glow.spawn({
          x: here.x, y: here.y, z: here.z, vx: (Math.random() - 0.5) * 2, vy: (Math.random() - 0.5) * 2, vz: (Math.random() - 0.5) * 2,
          life: 0.5, size: 0.7, endSize: 0.1, color: COMET_TAIL, gravity: 0, drag: 1,
        });
      }
    });
    this._addTransient(tail, fall, (t) => {
      tail.position.copy(from).lerp(to, t);
      tail.scale.set(1, 6 + t * 10, 1);
    });
    this.audio.cometFall(this._place(r.x, r.z), fall);
  }

  // A comet lands: a small fiery impact and a scorch mark (sparks off a shield).
  _cometImpact(r) {
    const groundY = Math.max(0, this.world.getGroundHeight(r.x, r.z));
    const place = this._place(r.x, r.z);
    const at = this._v.set(r.x, groundY + 0.6, r.z);
    if (r.blocked) {
      const defender = this.perPlayer.get(r.targetId);
      if (defender) defender.domeUniforms.uFlare.value = Math.max(defender.domeUniforms.uFlare.value, 0.5);
      this._burst(this._v.set(r.x, cityOuterRadius() * 0.8, r.z), 30, WHITE_SPARK, 9, 0.7, this.glow, 0.4, 6);
    } else {
      if (r.shieldBroken && r.targetId) this._shatter(r.targetId, this.state);
      this._burst(at, 40, FLAME, 9, 0.9, this.glow, 0.5, 6);
      this._burst(at, 25, COMET_TAIL, 7, 0.7, this.glow, 0.4, 4);
      this._burst(at, 30, DARK_SMOKE, 4, 1.8, this.dust, 2, -0.3);
      const ring = this._makeRing(0xd090ff);
      ring.position.set(r.x, groundY + 0.3, r.z);
      this._addTransient(ring, 0.6, (t) => {
        ring.scale.setScalar(1 + t * r.radius * 3);
        ring.material.opacity = (1 - t) * 1.1;
      });
      if (r.targetId) {
        const scorch = this._makeScorch(r.radius);
        scorch.position.set(r.x, groundY + 0.07, r.z);
        this._addTransient(scorch, CONFIG.effects.scorchSeconds * 0.6, (t) => {
          scorch.material.color.copy(HOT_CRATER).lerp(COLD_CRATER, Math.min(1, Math.pow(t * 4, 0.6)));
          scorch.material.opacity = Math.min(1, t * 40) * (t < 0.75 ? 1 : (1 - t) / 0.25);
        });
      }
      this.impactShake = Math.max(this.impactShake, CONFIG.effects.impactShake * 0.3 * (0.4 + 0.6 * place.near));
    }
    this.audio.rockImpact(place, { blocked: r.blocked, ruined: r.ruined.length });
  }

  // A thrown rock comes down: a smaller cousin of the strike's impact.
  _rockImpact(r) {
    const groundY = Math.max(0, this.world.getGroundHeight(r.x, r.z));
    const place = this._place(r.x, r.z);
    const at = this._v.set(r.x, r.blocked ? r.y : groundY + 0.6, r.z);

    if (r.blocked) {
      // Bounces off the dome in a spray of sparks; the dome flares.
      const defender = this.perPlayer.get(r.targetId);
      if (defender) defender.domeUniforms.uFlare.value = Math.max(defender.domeUniforms.uFlare.value, 0.6);
      this._burst(at, 50, WHITE_SPARK, 10, 0.8, this.glow, 0.4, 6);
      this._burst(at, 20, DARK_SMOKE, 3, 1.2, this.dust, 1.4, 2);
    } else {
      // Rubble and dust (a puff if it fell harmlessly on your own city).
      const count = r.harmless ? 30 : 90;
      for (let i = 0; i < count; i++) {
        const a = Math.random() * Math.PI * 2;
        const out = 2 + Math.random() * (r.harmless ? 3 : 7);
        const shade = 0.15 + Math.random() * 0.15;
        this.dust.spawn({
          x: r.x, y: groundY + 0.5 + Math.random(), z: r.z,
          vx: Math.cos(a) * out, vy: 1 + Math.random() * 4, vz: Math.sin(a) * out,
          life: 1.8 + Math.random() * 1.8, size: 1.2 + Math.random(), endSize: 4 + Math.random() * 3,
          alpha: 0.7, color: this._color.setRGB(shade * 1.1, shade, shade * 0.9), gravity: -0.3, drag: 1.4,
        });
      }
      if (!r.harmless) {
        // Stone chips fly out, and a small shockwave runs along the ground.
        this._burst(at, 40, this._color.setRGB(0.35, 0.32, 0.3), 9, 1.1, this.dust, 0.5, 14);
        const ring = this._makeRing(0xffb080);
        ring.position.set(r.x, groundY + 0.3, r.z);
        this._addTransient(ring, 0.7, (t) => {
          ring.scale.setScalar(1 + t * r.radius * 3.5);
          ring.material.opacity = (1 - t) * 1.1;
        });
        this.impactShake = Math.max(this.impactShake, CONFIG.effects.impactShake * 0.35 * (0.4 + 0.6 * place.near));
      }
    }
    // A fireball bursts into flame wherever it lands.
    if (r.fire) {
      this._burst(this._v.set(r.x, groundY + 1, r.z), 70, FLAME, 10, 0.9, this.glow, 0.7, 2);
      this.audio.ignite(place);
    }
    this.audio.rockImpact(place, { blocked: r.blocked, ruined: r.ruined.length, harmless: r.harmless });
  }

  // ---------- Every frame ----------

  update(dt, time, state, hands) {
    const fx = CONFIG.effects;
    const hover = CONFIG.hand.hoverHeight;
    let chargeShake = 0;
    this.state = state;

    for (const player of state.players) {
      const v = this.perPlayer.get(player.id);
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
        chargeShake = Math.max(chargeShake, fx.chargeShake * p);
        // The aim marker on the ground below the hand.
        const radius = isStorm ? CONFIG.storm.radius : powerSettings(player).strikeRadius;
        const gy = Math.max(0, this.world.getGroundHeight(hand.worldX, hand.worldZ)) + 0.12;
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
          const dir = this._dir.randomDirection();
          const dist = 6 + Math.random() * 5;
          // Sideways push (perpendicular to the inward pull) makes it swirl.
          const tx = -dir.z * 4;
          const tz = dir.x * 4;
          this.glow.spawn({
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
      v.domeRise = Math.min(1, v.domeRise + dt / fx.shieldRiseSeconds);
      v.dome.scale.set(1, Math.max(0.02, 1 - Math.pow(1 - v.domeRise, 3)), 1);

      // ----- Nurture light -----
      const nurture = powers.nurture;
      v.beamLevel += ((nurture ? 1 : 0) - v.beamLevel) * (1 - Math.exp(-5 * dt));
      v.beam.visible = v.beamLevel > 0.01;
      v.beamUniforms.uOpacity.value = v.beamLevel;
      v.beamUniforms.uTime.value = time * 0.2;
      const charging = !!(charge && hand);
      if (nurture) {
        const gy = Math.max(0, this.world.getGroundHeight(nurture.x, nurture.z));
        v.beam.position.set(nurture.x, gy, nurture.z);
        if (!charging) v.handLight.position.set(nurture.x, gy + 4, nurture.z);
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
      // When not charging, the god's light is the nurture glow (it fades
      // out together with the golden beam, at the last nurtured spot).
      if (!charging) {
        v.handLight.color.copy(NURTURE_LIGHT);
        v.handLight.intensity = 140 * v.beamLevel;
      }
    }

    // ----- Sky darkens over any city that a charge is aimed at -----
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
    for (const [id, v] of this.perPlayer) {
      const goal = threatened.get(id) || 0;
      v.cloudLevel += (goal - v.cloudLevel) * (1 - Math.exp(-(goal > v.cloudLevel ? 8 : 1.5) * dt));
      v.cloud.visible = v.warnRing.visible = v.cloudLevel > 0.01;
      v.cloud.material.opacity = v.cloudLevel * 0.8;
      v.warnRing.material.opacity = v.cloudLevel * (0.35 + 0.25 * Math.sin(time * 8));
    }
    // ...and if it's YOUR city, a warning throb grows as the strike charges.
    this.audio.setWarning(threatened.get(this.localId) || 0);

    // ----- Fire: burning buildings and burning rocks -----
    this._updateFires(dt, state, hands);

    // ----- Things scheduled for a moment later -----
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
    const h = this.titan.renderer.getDrawingBufferSize(this._size).y;
    const scale = h / (2 * Math.tan(THREE.MathUtils.degToRad(this.titan.camera.fov) / 2));
    this.glow.update(dt, scale);
    this.dust.update(dt, scale);
  }
}
