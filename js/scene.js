// =============================================================
// scene.js — the stage everything sits on:
// renderer, camera, lights, sky, fog, the abyss, falling ash,
// and the bloom (glow) post-processing.
// =============================================================

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { CONFIG } from '../shared/config.js';

// Colors of the sky near the horizon. The fog uses the same color so
// distant things melt seamlessly into the sky.
const HORIZON = new THREE.Color().setRGB(0.16, 0.07, 0.045);
// ...and during the LAST RITES, a sky on fire.
const BURNING_HORIZON = new THREE.Color().setRGB(0.3, 0.06, 0.03);

export class TitanScene {
  constructor(container) {
    const atmo = CONFIG.atmosphere;

    // ---------- Renderer ----------
    // (Throws an error if WebGL is unavailable; main.js catches it.)
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    this.pixelRatio = Math.min(window.devicePixelRatio, atmo.maxPixelRatio);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = atmo.exposure;
    container.appendChild(this.renderer.domElement);
    this.canvas = this.renderer.domElement;

    // ---------- Scene + fog ----------
    this.scene = new THREE.Scene();
    this.scene.background = HORIZON.clone();
    this.scene.fog = new THREE.FogExp2(HORIZON.clone(), atmo.fogDensity);

    // ---------- Camera ----------
    this.camera = new THREE.PerspectiveCamera(
      CONFIG.camera.fov, window.innerWidth / window.innerHeight, 0.5, 1200
    );
    this.cameraBase = new THREE.Vector3(0, CONFIG.camera.height, 60);
    this.cameraTarget = new THREE.Vector3();
    this.shakeAmount = 0; // used by strikes in Stage 2
    this.setCameraFacing(Math.PI / 2);
    this.burn = 0;
    this.burnTarget = 0;

    this._buildLights();
    this._buildSky();
    this._buildAbyss();
    this._buildAsh();
    this._buildPostProcessing();

    // Frame-rate bookkeeping for the automatic resolution (see _adaptResolution).
    this.perf = { fps: 60, frames: 0, since: performance.now(), last: performance.now(), slow: 0, ceiling: this.pixelRatio, slowAtMin: 0 };

    // 'high' or 'low' (see setQuality). `onAutoLow` is called if the game
    // switches itself to low quality because it runs too slowly.
    this.quality = 'high';
    this.autoLowAllowed = CONFIG.quality.autoLow;
    this.onAutoLow = null;

    window.addEventListener('resize', () => this.resize());
  }

  // ---------- Quality (L key) ----------
  // LOW turns off the glow (bloom) and the real shadows, draws less ash
  // and caps the resolution. HIGH puts it all back. (Turning shadows on
  // or off makes the graphics card rebuild its shaders once: a short hitch.)
  setQuality(level) {
    const low = level === 'low';
    const q = CONFIG.quality.low;
    const atmo = CONFIG.atmosphere;
    this.quality = low ? 'low' : 'high';

    this.bloom.enabled = !(low && !q.bloom);
    this.sun.castShadow = !(low && !q.shadows);
    const ashShown = low ? Math.floor(this.ashSpeed.length * q.ash) : this.ashSpeed.length;
    this.ash.geometry.setDrawRange(0, ashShown);
    this.ashShown = ashShown;

    // A new top resolution; the automatic resolution works below it.
    const top = Math.min(window.devicePixelRatio, low ? q.maxPixelRatio : atmo.maxPixelRatio);
    this.perf.ceiling = top;
    this.perf.slow = 0;
    this.perf.slowAtMin = 0;
    this.setPixelRatio(low ? Math.min(this.pixelRatio, top) : top);
  }

  // ---------- Automatic resolution ----------
  // Once a second, look at the frame rate. Two slow seconds in a row → draw
  // fewer pixels. It only climbs back up to levels that ran smoothly before
  // (the "ceiling" drops each time a level proves too slow), so it settles
  // instead of flickering between two resolutions.
  _adaptResolution() {
    const atmo = CONFIG.atmosphere;
    const p = this.perf;
    const now = performance.now();
    // A long gap means the tab was hidden: start measuring afresh.
    if (now - p.last > 250) { p.frames = 0; p.since = now; }
    p.last = now;
    p.frames++;
    if (now - p.since < 1000) return;
    p.fps = (p.frames * 1000) / (now - p.since);
    p.frames = 0;
    p.since = now;
    if (!atmo.adaptiveResolution) return;

    const step = 0.25;
    if (p.fps < atmo.targetFps) {
      p.slow++;
      if (p.slow >= 2 && this.pixelRatio > atmo.minPixelRatio) {
        p.ceiling = this.pixelRatio - step;
        this.setPixelRatio(Math.max(atmo.minPixelRatio, this.pixelRatio - step));
        p.slow = 0;
      }
      // Already at the lowest resolution and still slow: switch to LOW
      // quality by itself (only once, and never against the player's choice).
      if (this.pixelRatio <= atmo.minPixelRatio) p.slowAtMin++;
      if (p.slowAtMin >= CONFIG.quality.autoLowSlowSeconds && this.quality === 'high' && this.autoLowAllowed) {
        this.autoLowAllowed = false;
        this.setQuality('low');
        if (this.onAutoLow) this.onAutoLow();
      }
    } else {
      p.slow = 0;
      p.slowAtMin = 0;
      if (p.fps > atmo.targetFps + 8 && this.pixelRatio < p.ceiling) {
        this.setPixelRatio(Math.min(p.ceiling, this.pixelRatio + step));
      }
    }
  }

  // Turns the burning sky of the last rites on or off (it fades over a few seconds).
  setBurning(on) {
    this.burnTarget = on ? 1 : 0;
    if (this.burn === undefined) this.burn = 0;
  }

  setPixelRatio(ratio) {
    this.pixelRatio = ratio;
    this.renderer.setPixelRatio(ratio);
    this.composer.setPixelRatio(ratio); // also resizes the bloom's images
  }

  // Places the camera behind the city at `angle`, looking across the abyss,
  // so the local player's city is nearest (at the bottom of the screen).
  setCameraFacing(angle) {
    const cam = CONFIG.camera;
    const ring = CONFIG.world.cityRingRadius[2];
    const dirX = Math.cos(angle);
    const dirZ = Math.sin(angle);
    this.facingAngle = angle;
    this.cameraBase.set(dirX * (ring + cam.distanceBehind), cam.height, dirZ * (ring + cam.distanceBehind));
    this.cameraTarget.set(dirX * cam.lookOffset, 0, dirZ * cam.lookOffset);
    this.camera.position.copy(this.cameraBase);
    this.camera.lookAt(this.cameraTarget);
    // The warm rift light comes in low from the side, so ridges, ruins
    // and buildings get a fiery edge facing it.
    if (this.riftLight) {
      this.riftLight.position.set(-dirZ * 100 - dirX * 40, 30, dirX * 100 - dirZ * 40);
    }
    // The bright rupture in the sky sits behind the rival city.
    if (this.skyUniforms) {
      this.skyUniforms.uGlowDir.value.set(-dirX, 0.12, -dirZ).normalize();
    }
  }

  // ---------- Lights ----------
  _buildLights() {
    // Dim ambient light: rusty sky above, dark ground below.
    const hemi = new THREE.HemisphereLight(0x8a5a48, 0x120a08, 0.65);
    this.scene.add(hemi);

    // The one strong "god light", almost straight overhead so the hand's
    // shadow falls right beneath it.
    const sun = new THREE.DirectionalLight(0xffe2c4, 2.2);
    sun.position.set(22, 140, 14);
    sun.target.position.set(0, 0, 0);
    sun.castShadow = true;
    const s = CONFIG.atmosphere.shadowMapSize;
    sun.shadow.mapSize.set(s, s);
    const extent = 80;
    Object.assign(sun.shadow.camera, { left: -extent, right: extent, top: extent, bottom: -extent, near: 40, far: 260 });
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.04;
    this.scene.add(sun, sun.target);
    this.sun = sun;

    // A low, warm light from the burning sky (no shadows, so it's cheap).
    const rift = new THREE.DirectionalLight(0xff8a4a, CONFIG.atmosphere.riftLight);
    rift.target.position.set(0, 0, 0);
    this.scene.add(rift, rift.target);
    this.riftLight = rift;
    this.setCameraFacing(this.facingAngle);

    // Fiery light rising from the abyss.
    const abyssLight = new THREE.PointLight(0xff6a2a, 1600, 0, 2);
    abyssLight.position.set(0, -6, 0);
    this.scene.add(abyssLight);
    this.abyssLight = abyssLight;
  }

  // ---------- Sky dome (Beksiński / John Martin mood) ----------
  _buildSky() {
    this.skyUniforms = {
      uTime: { value: 0 },
      uHorizon: { value: HORIZON.clone() },
      uGlowDir: { value: new THREE.Vector3(0, 0.12, -1).normalize() },
      uBurn: { value: 0 }, // 0 = normal, 1 = the last rites (the sky burns)
    };
    const material = new THREE.ShaderMaterial({
      uniforms: this.skyUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uHorizon;
        uniform vec3 uGlowDir;
        uniform float uBurn;
        varying vec3 vDir;

        float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float noise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x),
                     mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
        }
        float fbm(vec2 p) {
          float v = 0.0, a = 0.5;
          for (int i = 0; i < 5; i++) { v += a * noise(p); p *= 2.03; a *= 0.5; }
          return v;
        }

        void main() {
          vec3 d = normalize(vDir);
          float h = d.y;
          vec3 mid = vec3(0.07, 0.035, 0.03);
          vec3 zenith = vec3(0.012, 0.008, 0.012);
          vec3 col = mix(uHorizon, mid, smoothstep(0.0, 0.22, h));
          col = mix(col, zenith, smoothstep(0.22, 0.85, h));

          // Heavy, slowly churning cloud masses.
          vec2 uv = d.xz / (max(h, 0.0) + 0.3);
          float n = fbm(uv * 1.3 + vec2(uTime * 0.008, uTime * 0.005));
          float clouds = smoothstep(0.42, 0.75, n) * smoothstep(-0.05, 0.25, h);
          col = mix(col, col * 0.3, clouds);

          // A burning rupture in the sky behind the rival city.
          float g = max(dot(d, uGlowDir), 0.0);
          col += vec3(1.0, 0.42, 0.14) * pow(g, 14.0 - uBurn * 9.0) * (0.9 + uBurn * 0.6);
          // The last rites: the clouds themselves glow like embers.
          col += vec3(0.5, 0.08, 0.02) * uBurn * smoothstep(0.35, 0.7, n) * smoothstep(-0.05, 0.4, h);
          col += vec3(0.55, 0.18, 0.07) * pow(g, 3.0) * 0.35;
          // Cloud edges catch the fire.
          col += vec3(0.8, 0.32, 0.1) * pow(g, 5.0) * smoothstep(0.45, 0.62, n) * 0.4;

          // Below the horizon: melt into the fog.
          col = mix(uHorizon, col, smoothstep(-0.08, 0.02, h));
          gl_FragColor = vec4(col, 1.0);
        }`,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(600, 48, 24), material);
    this.sky.renderOrder = -1;
    this.sky.frustumCulled = false;
    this.scene.add(this.sky);
    this.setCameraFacing(this.facingAngle);
  }

  // ---------- The central abyss ----------
  _buildAbyss() {
    const w = CONFIG.world;
    const rimDepth = 3; // the ground slopes down this far at the rim (see world.js)
    this.abyssUniforms = { uTime: { value: 0 } };

    // The pit walls: dark at the top, blazing at the bottom.
    const wallMat = new THREE.ShaderMaterial({
      uniforms: this.abyssUniforms,
      side: THREE.BackSide,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        varying vec2 vUv;
        float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float noise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x),
                     mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
        }
        void main() {
          // 0 at rim, 1 at the bottom. Clamped: pow() of a value even slightly
          // below 0 gives NaN ("not a number"), which the bloom spreads into
          // a big black square.
          float depth = clamp(1.0 - vUv.y, 0.0, 1.0);
          float swirl = noise(vec2(vUv.x * 24.0 + uTime * 0.15, vUv.y * 6.0 - uTime * 0.4));
          vec3 hot = vec3(2.4, 0.75, 0.22);
          vec3 col = mix(vec3(0.0), hot, pow(depth, 2.6));
          col *= 0.7 + 0.6 * swirl;
          gl_FragColor = vec4(col, 1.0);
        }`,
    });
    const wall = new THREE.Mesh(
      new THREE.CylinderGeometry(w.abyssRadius, w.abyssRadius * 0.55, w.abyssDepth, 64, 1, true),
      wallMat
    );
    wall.position.y = -rimDepth - w.abyssDepth / 2;
    this.scene.add(wall);

    // The blazing floor far below.
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(w.abyssRadius * 0.56, 48),
      new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(3.0, 1.0, 0.3), fog: false })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -rimDepth - w.abyssDepth + 0.05;
    this.scene.add(floor);

    // A faint haze of light rising out of the pit.
    const hazeMat = new THREE.ShaderMaterial({
      uniforms: this.abyssUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        varying vec2 vUv;
        void main() {
          float fade = pow(clamp(1.0 - vUv.y, 0.0, 1.0), 2.0); // clamped: see wall shader
          float flicker = 0.85 + 0.15 * sin(uTime * 0.7 + vUv.x * 18.0);
          gl_FragColor = vec4(vec3(0.5, 0.16, 0.05) * fade * flicker * 0.35, 1.0);
        }`,
    });
    const haze = new THREE.Mesh(
      new THREE.CylinderGeometry(w.abyssRadius * 1.35, w.abyssRadius * 0.95, 34, 48, 1, true),
      hazeMat
    );
    haze.position.y = -rimDepth + 17;
    this.scene.add(haze);
  }

  // ---------- Falling ash ----------
  _buildAsh() {
    const count = CONFIG.atmosphere.ashCount;
    const positions = new Float32Array(count * 3);
    this.ashSpeed = new Float32Array(count);
    this.ashPhase = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 220;
      positions[i * 3 + 1] = Math.random() * 70;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 220;
      this.ashSpeed[i] = 1 + Math.random() * 1.6;
      this.ashPhase[i] = Math.random() * Math.PI * 2;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));

    // A soft round dot drawn on a small canvas (no image files needed).
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    const texture = new THREE.CanvasTexture(c);

    const material = new THREE.PointsMaterial({
      color: 0xa09088,
      size: 0.55,
      map: texture,
      transparent: true,
      opacity: 0.75,
      depthWrite: false,
    });
    this.ash = new THREE.Points(geometry, material);
    this.ash.frustumCulled = false;
    this.scene.add(this.ash);
  }

  // ---------- Bloom ----------
  _buildPostProcessing() {
    const atmo = CONFIG.atmosphere;
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    // A multisampled render target gives smooth (anti-aliased) edges.
    const target = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(this.renderer, target);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      atmo.bloomStrength, atmo.bloomRadius, atmo.bloomThreshold
    );
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
  }

  // Called every frame.
  update(dt, time) {
    const cam = CONFIG.camera;
    this._adaptResolution();

    // Slow, subtle cinematic drift (+ optional shake from strikes).
    const t = time * cam.driftSpeed;
    const a = cam.driftAmount;
    const shake = this.shakeAmount;
    this.camera.position.set(
      this.cameraBase.x + Math.sin(t * 1.1) * a + (Math.random() - 0.5) * shake,
      this.cameraBase.y + Math.sin(t * 0.8) * a * 0.6 + (Math.random() - 0.5) * shake,
      this.cameraBase.z + Math.cos(t * 0.9) * a * 0.8 + (Math.random() - 0.5) * shake
    );
    this.camera.lookAt(this.cameraTarget);
    this.sky.position.copy(this.camera.position);

    this.skyUniforms.uTime.value = time;
    this.abyssUniforms.uTime.value = time;
    // The last rites: ease the sky, fog and abyss toward fire (and back).
    this.burn += ((this.burnTarget || 0) - (this.burn || 0)) * (1 - Math.exp(-0.8 * dt));
    this.skyUniforms.uBurn.value = this.burn;
    this.scene.fog.color.copy(HORIZON).lerp(BURNING_HORIZON, this.burn);
    this.scene.background.copy(this.scene.fog.color);
    this.skyUniforms.uHorizon.value.copy(this.scene.fog.color);
    this.abyssLight.intensity = 1600 * (0.9 + 0.1 * Math.sin(time * 1.3)) * (1 + this.burn * 0.6);

    // Ash drifts down and loops back to the top.
    // (Only the flakes that are drawn: LOW quality draws fewer.)
    const pos = this.ash.geometry.attributes.position.array;
    const shown = this.ashShown ?? this.ashSpeed.length;
    for (let i = 0; i < shown; i++) {
      const k = i * 3;
      pos[k] += Math.sin(time * 0.3 + this.ashPhase[i]) * 0.6 * dt;
      pos[k + 1] -= this.ashSpeed[i] * dt;
      pos[k + 2] += Math.cos(time * 0.25 + this.ashPhase[i]) * 0.5 * dt;
      if (pos[k + 1] < -2) {
        pos[k] = (Math.random() - 0.5) * 220;
        pos[k + 1] = 70;
        pos[k + 2] = (Math.random() - 0.5) * 220;
      }
    }
    this.ash.geometry.attributes.position.needsUpdate = true;
  }

  render() {
    this.composer.render();
  }
}
