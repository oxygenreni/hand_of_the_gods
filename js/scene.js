// =============================================================
// scene.js — the stage everything sits on:
// renderer, camera, lights, sky, haze, the chasm, drifting pollen,
// and the bloom (glow) post-processing.
// =============================================================

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { CONFIG } from '../shared/config.js';
import { addRockSurface } from './rockSurface.js';
import { fbm, smoothstep } from './landscape.js';

// Color of the sky near the horizon: a pale, hazy blue. The fog uses the
// same color so distant things melt seamlessly into the sky.
const HORIZON = new THREE.Color().setRGB(0.42, 0.5, 0.58);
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
    // A soft warm light comes in low from the side (the low sun), so
    // hills, ruins and buildings get a golden edge facing it.
    if (this.riftLight) {
      this.riftLight.position.set(-dirZ * 100 - dirX * 40, 30, dirX * 100 - dirZ * 40);
    }
    // The sun's bright haze sits in the sky behind the rival city.
    if (this.skyUniforms) {
      this.skyUniforms.uGlowDir.value.set(-dirX, 0.12, -dirZ).normalize();
    }
  }

  // ---------- Lights ----------
  _buildLights() {
    // Soft daylight from all around: blue sky above, green land below.
    const hemi = new THREE.HemisphereLight(0xb8d0ea, 0x46552a, 1.0);
    this.scene.add(hemi);

    // The one strong "god light", almost straight overhead so the hand's
    // shadow falls right beneath it.
    const sun = new THREE.DirectionalLight(0xfff1dc, 2.6);
    sun.position.set(22, 140, 14);
    sun.target.position.set(0, 0, 0);
    sun.castShadow = true;
    const s = CONFIG.atmosphere.shadowMapSize;
    sun.shadow.mapSize.set(s, s);
    const extent = 100; // shadows reach this far from the middle (the cities and the stones around them)
    Object.assign(sun.shadow.camera, { left: -extent, right: extent, top: extent, bottom: -extent, near: 40, far: 280 });
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.04;
    this.scene.add(sun, sun.target);
    this.sun = sun;

    // A low, warm light from the sun near the horizon (no shadows, so it's cheap).
    const rift = new THREE.DirectionalLight(0xffd2a0, CONFIG.atmosphere.riftLight);
    rift.target.position.set(0, 0, 0);
    this.scene.add(rift, rift.target);
    this.riftLight = rift;
    this.setCameraFacing(this.facingAngle);

    // Fiery light rising from the chasm: dark normally, it only wakes in
    // the LAST RITES. (It always exists, at intensity 0 when unneeded:
    // adding or removing a light makes the graphics card rebuild shaders.)
    const abyssLight = new THREE.PointLight(0xff5a20, 0, 0, 2);
    abyssLight.position.set(0, -6, 0);
    this.scene.add(abyssLight);
    this.abyssLight = abyssLight;
  }

  // ---------- Sky dome (a wide daylight sky) ----------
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
          // Daylight: pale haze at the horizon, deepening to blue overhead.
          vec3 mid = vec3(0.3, 0.44, 0.64);
          vec3 zenith = vec3(0.11, 0.22, 0.46);
          vec3 col = mix(uHorizon, mid, smoothstep(0.0, 0.25, h));
          col = mix(col, zenith, smoothstep(0.25, 0.9, h));

          // Soft white clouds drifting slowly, warmer on the side facing the sun.
          vec2 uv = d.xz / (max(h, 0.0) + 0.25);
          float n = fbm(uv * 0.9 + vec2(uTime * 0.006, uTime * 0.004));
          float clouds = smoothstep(0.5, 0.78, n) * smoothstep(0.0, 0.2, h);
          float g = max(dot(d, uGlowDir), 0.0);
          vec3 cloudColor = mix(vec3(0.6, 0.63, 0.68), vec3(0.82, 0.77, 0.68), pow(g, 2.0));
          col = mix(col, cloudColor * (0.85 + 0.15 * n), clouds * 0.85);
          // The sun's warm haze, low in the sky behind the rival city.
          col += vec3(0.45, 0.34, 0.2) * pow(g, 8.0) * 0.6;

          // The last rites: the sky turns to fire, the clouds glow like embers.
          vec3 fire = vec3(0.16, 0.05, 0.035)
            + vec3(0.6, 0.12, 0.03) * smoothstep(0.35, 0.7, n) * smoothstep(-0.05, 0.4, h)
            + vec3(1.0, 0.42, 0.14) * pow(g, 5.0);
          col = mix(col, fire, uBurn * 0.85);

          // Below the horizon: melt into the haze.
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

  // ---------- The central chasm ----------
  // A deep rocky gorge. Its walls are a real 3D cliff: jagged, with
  // ledges of rock strata, covered in the same stone surface as the
  // boulders (see rockSurface.js), lit by the sun and casting shadows.
  // The deeper it goes, the more it fades into a cold blue-grey haze, so
  // the gorge seems to sink into mist forever. In the LAST RITES, fire
  // wakes far below (uBurn).
  _buildAbyss() {
    const w = CONFIG.world;
    const A = CONFIG.abyss;
    const rimDepth = 3; // the ground slopes down this far at the rim (see landscape.js)
    this.abyssUniforms = {
      uTime: { value: 0 },
      uBurn: { value: 0 },
      uHaze: { value: new THREE.Color(A.hazeColor) },
      uDeep: { value: new THREE.Color(A.deepColor) },
      uHazeStart: { value: A.hazeStart },
    };

    // ---- The cliff ----
    // A tube, narrowing as it goes down, with every corner pushed in or out:
    // big bulges, smaller chips, and a "sawtooth" of ledges every few units
    // (each band of rock juts out a little at its top, like layered stone).
    // The top ring is NOT moved, so the cliff meets the ground exactly.
    const height = w.abyssDepth;
    const geometry = new THREE.CylinderGeometry(w.abyssRadius, w.abyssRadius * 0.55, height, A.wallSegments, A.wallRows, true);
    const pos = geometry.attributes.position;
    const depth01 = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const fromTop = height / 2 - y;             // 0 at the rim
      const angle = Math.atan2(z, x);
      // Noise around the ring must join up where the angle wraps, so it
      // is taken on a circle (cos, sin) rather than on the angle itself.
      const cx = Math.cos(angle) * 3, cz = Math.sin(angle) * 3;
      const bulge = fbm(cx + 11, cz + y * 0.08) - 0.5;
      const chips = fbm(cx * 4 + y * 0.3, cz * 4 - 7) - 0.5;
      const band = (fromTop + (fbm(cx * 0.7, cz * 0.7) - 0.5) * 3) / A.ledgeSpacing;
      const ledge = 1 - (band - Math.floor(band));  // 1 at the top of each band, falling to 0
      const push = (bulge * 0.7 + chips * 0.35) * A.roughness + ledge * A.ledgeDepth;
      const fade = smoothstep(0, 3, fromTop);      // keep the rim fixed
      const k = 1 + push * fade / w.abyssRadius;
      pos.setXYZ(i, x * k, y, z * k);
      depth01[i] = fromTop / height;
    }
    geometry.setAttribute('aDepth', new THREE.BufferAttribute(depth01, 1));
    geometry.computeVertexNormals();
    // The tube's first and last column are the same spot (where it closes):
    // give both the same normal, so no seam shows in the lighting.
    const normals = geometry.attributes.normal;
    const cols = A.wallSegments + 1;
    for (let row = 0; row <= A.wallRows; row++) {
      const a0 = row * cols, a1 = row * cols + A.wallSegments;
      const nx = normals.getX(a0) + normals.getX(a1);
      const ny = normals.getY(a0) + normals.getY(a1);
      const nz = normals.getZ(a0) + normals.getZ(a1);
      const len = Math.hypot(nx, ny, nz) || 1;
      normals.setXYZ(a0, nx / len, ny / len, nz / len);
      normals.setXYZ(a1, nx / len, ny / len, nz / len);
    }

    const wallMat = new THREE.MeshStandardMaterial({ color: A.wallColor, roughness: 0.95, side: THREE.BackSide });
    wallMat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.abyssUniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          attribute float aDepth;
          varying float vDepth;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vDepth = aDepth;`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          uniform float uTime;
          uniform float uBurn;
          uniform vec3 uHaze;
          uniform vec3 uDeep;
          uniform float uHazeStart;
          varying float vDepth;
          float pitHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }`)
        .replace('#include <opaque_fragment>', `
          {
            // Haze: the lit rock fades into blue-grey mist, then into darkness.
            // (Clamped: pow() of a value even slightly below 0 gives NaN.)
            float d = clamp(vDepth, 0.0, 1.0);
            float haze = smoothstep(uHazeStart, uHazeStart + 0.35, d);
            outgoingLight = mix(outgoingLight, uHaze, haze);
            outgoingLight = mix(outgoingLight, uDeep, smoothstep(0.45, 0.95, d));
            // The last rites: a fiery glow rises from the deep.
            float flicker = 0.75 + 0.25 * sin(uTime * 2.0 + pitHash(floor(vViewPosition.xy)) * 6.0);
            outgoingLight += vec3(2.4, 0.75, 0.22) * pow(d, 2.6) * uBurn * flicker;
          }
          #include <opaque_fragment>`);
    };
    wallMat.customProgramCacheKey = () => 'titan-pit';
    addRockSurface(wallMat, { scale: A.textureScale, bump: 1.2 });
    const wall = new THREE.Mesh(geometry, wallMat);
    wall.position.y = -rimDepth - height / 2;
    wall.castShadow = true;    // one side of the gorge shades the other
    wall.receiveShadow = true;
    this.scene.add(wall);

    // The floor far below: lost in darkness (it glows in the last rites).
    this.abyssFloorDark = new THREE.Color(A.deepColor);
    this.abyssFloorFire = new THREE.Color().setRGB(3.0, 1.0, 0.3);
    this.abyssFloor = new THREE.Mesh(
      new THREE.CircleGeometry(w.abyssRadius * 0.62, 48),
      new THREE.MeshBasicMaterial({ color: this.abyssFloorDark.clone(), fog: false })
    );
    this.abyssFloor.rotation.x = -Math.PI / 2;
    this.abyssFloor.position.y = -rimDepth - height + 0.05;
    this.scene.add(this.abyssFloor);
  }

  // ---------- Drifting pollen and seed fluff ----------
  // (Called "ash" in the code and in CONFIG, from the older, darker world.)
  _buildAsh() {
    const count = CONFIG.atmosphere.ashCount;
    const positions = new Float32Array(count * 3);
    this.ashSpeed = new Float32Array(count);
    this.ashPhase = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 220;
      positions[i * 3 + 1] = Math.random() * 70;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 220;
      this.ashSpeed[i] = 0.15 + Math.random() * 0.45;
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
      color: 0xfff4d6,
      size: 0.3,
      map: texture,
      transparent: true,
      opacity: 0.6,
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
    this.abyssUniforms.uBurn.value = this.burn;
    this.abyssLight.intensity = 2500 * this.burn * (0.9 + 0.1 * Math.sin(time * 1.3));
    this.abyssFloor.material.color.copy(this.abyssFloorDark).lerp(this.abyssFloorFire, this.burn);

    // Pollen drifts slowly down on the breeze and loops back to the top.
    // (Only the motes that are drawn: LOW quality draws fewer.)
    const pos = this.ash.geometry.attributes.position.array;
    const shown = this.ashShown ?? this.ashSpeed.length;
    for (let i = 0; i < shown; i++) {
      const k = i * 3;
      pos[k] += (0.6 + Math.sin(time * 0.3 + this.ashPhase[i]) * 0.9) * dt;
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
