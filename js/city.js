// =============================================================
// city.js — draws one player's city: its buildings (spires, towers,
// brutalist blocks), their glowing windows, rubble, and the shrine.
//
// It only READS the city state. Each building's `state`
// ("intact" | "damaged" | "ruined" | "rebuilding" | "unbuilt") decides how
// it looks. An "unbuilt" lot is invisible until the city grows onto it;
// a new building then rises out of a pile of building stone.
// All buildings of one kind are drawn together with "instancing",
// which is far faster than one object per building.
// =============================================================

import * as THREE from 'three';
import { CONFIG } from '../shared/config.js';

// ---------- Materials shared by every city ----------

// Values shared with the window shader (updated every frame).
const windowUniforms = {
  uTime: { value: 0 },
  uWinColor: { value: new THREE.Color(CONFIG.city.windowColor) },
  uWinChance: { value: CONFIG.city.windowLitChance },
};

// Stone material with procedural lit windows. Windows are drawn by a small
// shader addition, so they never stretch, whatever the building's size.
// A per-building value `aLit` (0..1) dims windows on damaged buildings.
function makeWindowMaterial() {
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0.05 });
  material.userData.shared = true;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, windowUniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float aLit;
        varying float vLit;
        varying vec3 vWinPos;
        varying vec3 vWinNormal;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vWinPos = (instanceMatrix * vec4(transformed, 1.0)).xyz;
          vWinNormal = mat3(instanceMatrix) * normal;
        #else
          vWinPos = transformed;
          vWinNormal = normal;
        #endif
        vLit = aLit;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uTime;
        uniform vec3 uWinColor;
        uniform float uWinChance;
        varying float vLit;
        varying vec3 vWinPos;
        varying vec3 vWinNormal;
        float winHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        {
          vec3 wn = normalize(vWinNormal);
          float side = 1.0 - step(0.6, abs(wn.y));          // only on walls
          vec2 tangent = normalize(vec2(-wn.z, wn.x) + 1e-5);
          float u = dot(vWinPos.xz, tangent);
          vec2 cell = vec2(u * 1.7, vWinPos.y * 1.25);
          vec2 id = floor(cell);
          vec2 f = fract(cell);
          float h = winHash(id + floor(wn.xz * 3.0) * 17.0);
          float mask = step(0.28, f.x) * step(f.x, 0.72) * step(0.22, f.y) * step(f.y, 0.7);
          float lit = step(1.0 - uWinChance, h) * vLit * step(1.0, vWinPos.y);
          float flicker = 0.75 + 0.25 * sin(uTime * (0.6 + h * 2.0) + h * 40.0);
          totalEmissiveRadiance += uWinColor * mask * lit * side * flicker * 2.2;
        }`);
  };
  material.customProgramCacheKey = () => 'titan-windows';
  return material;
}

const windowMaterial = makeWindowMaterial();
const stoneMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 });
stoneMaterial.userData.shared = true;

// ---------- Base shapes (base sits at y = 0) ----------
const BOX = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
const PYRAMID = new THREE.ConeGeometry(0.71, 1, 4).rotateY(Math.PI / 4).translate(0, 0.5, 0);
const SPIRE = new THREE.ConeGeometry(0.5, 1, 6).translate(0, 0.5, 0);
const RUBBLE = new THREE.DodecahedronGeometry(0.5, 0).translate(0, 0.15, 0);

const STONE_COLORS = [0x6d6660, 0x5d5753, 0x7a716a, 0x4f4a47];

// Reusable math objects for placing buildings (avoids creating garbage every frame).
const _m = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _scale = new THREE.Vector3();
const _up = new THREE.Vector3();
const _col = new THREE.Color();
const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);

// How a building looks in each state.
function visualFor(b) {
  switch (b.state) {
    case 'damaged':    return { height: 0.72, lit: 0.25, dark: 0.6, tilt: 0.12, rubble: 0.5 };
    case 'ruined':     return { height: 0, lit: 0, dark: 0.35, tilt: 0, rubble: 1 };
    case 'unbuilt':    return { height: 0, lit: 0, dark: 1, tilt: 0, rubble: 0 };
    case 'rebuilding': {
      const p = Math.max(0.05, b.progress);
      return { height: p, lit: p * 0.6, dark: 0.6 + p * 0.4, tilt: 0, rubble: 1 - p };
    }
    default:           return { height: 1, lit: 1, dark: 1, tilt: 0, rubble: 0 };
  }
}

export class City {
  constructor(player, cityState) {
    this.player = player;
    this.state = cityState;
    this.group = new THREE.Group();
    this.group.position.set(cityState.centerX, 0, cityState.centerZ);
    this.baseY = CONFIG.world.plazaHeight;

    const buildings = cityState.buildings;
    const count = (type) => buildings.filter((b) => b.type === type).length;
    const towers = count('tower');
    const bodies = count('block') + towers;
    const spires = count('spire');

    this.bodyMesh = this._makeMesh(BOX, windowMaterial, bodies, true);
    this.capMesh = this._makeMesh(PYRAMID, stoneMaterial, towers, false);
    this.spireMesh = this._makeMesh(SPIRE, windowMaterial, spires, true);
    this.rubbleMesh = this._makeMesh(RUBBLE, stoneMaterial, buildings.length, false);

    // Give each building its slot in the instanced meshes.
    let bi = 0, ci = 0, si = 0;
    this.slots = buildings.map((b, i) => ({
      body: b.type !== 'spire' ? bi++ : -1,
      cap: b.type === 'tower' ? ci++ : -1,
      spire: b.type === 'spire' ? si++ : -1,
      rubble: i,
      lastState: null,   // what was drawn last time (to skip unchanged buildings)
      lastProgress: -1,
      shown: 1,          // the height actually drawn (lags behind while collapsing)
      fallFrom: 1,       // the height a collapse started from
      wait: -1,          // seconds before a collapse starts (-1 = not collapsing)
      animating: false,
      // Base stone color, subtly tinted with the owner's color.
      color: new THREE.Color(STONE_COLORS[Math.floor(b.variant * STONE_COLORS.length)])
        .lerp(new THREE.Color(player.color), CONFIG.city.colorTint * (0.6 + b.variant * 0.8)),
    }));

    this._buildShrine();
    this._syncBuildings(0, true);
  }

  _makeMesh(geometry, material, count, withWindows) {
    const geo = geometry.clone();
    if (withWindows) {
      geo.setAttribute('aLit', new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, count)).fill(1), 1));
    }
    const mesh = new THREE.InstancedMesh(geo, material, Math.max(1, count));
    mesh.count = count;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    // Create the per-instance color buffer up front.
    for (let i = 0; i < Math.max(1, count); i++) mesh.setColorAt(i, new THREE.Color(1, 1, 1));
    this.group.add(mesh);
    return mesh;
  }

  // The shrine: the heart of the city. It always survives.
  _buildShrine() {
    const color = new THREE.Color(this.player.color);
    const stone = new THREE.MeshStandardMaterial({ color: 0x3b3633, roughness: 0.9 });
    const shrine = new THREE.Group();
    shrine.position.y = this.baseY;

    // Stepped base.
    [[3.6, 0.5], [2.8, 0.5], [2.0, 0.5]].forEach(([r, h], i) => {
      const step = new THREE.Mesh(new THREE.CylinderGeometry(r, r + 0.2, h, 8), stone);
      step.position.y = h / 2 + i * h;
      step.castShadow = step.receiveShadow = true;
      shrine.add(step);
    });
    // Obelisk.
    const obelisk = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.9, 7, 4), stone);
    obelisk.rotation.y = Math.PI / 4;
    obelisk.position.y = 1.5 + 3.5;
    obelisk.castShadow = true;
    shrine.add(obelisk);
    // Floating crystal of belief.
    this.crystal = new THREE.Mesh(
      new THREE.OctahedronGeometry(1.0, 0),
      new THREE.MeshStandardMaterial({ color: 0x000000, emissive: color, emissiveIntensity: 4, roughness: 0.3 })
    );
    this.crystal.position.y = 10.2;
    this.crystal.scale.set(0.8, 1.4, 0.8);
    shrine.add(this.crystal);
    // Slowly turning halo.
    this.halo = new THREE.Mesh(
      new THREE.TorusGeometry(2.2, 0.08, 6, 48),
      new THREE.MeshStandardMaterial({ color: 0x000000, emissive: color, emissiveIntensity: 2.5 })
    );
    this.halo.position.y = 10.2;
    this.halo.rotation.x = Math.PI / 2;
    shrine.add(this.halo);
    // Its light spills onto the nearby streets.
    const light = new THREE.PointLight(color, 60, 30, 2);
    light.position.y = 9;
    shrine.add(light);

    this.shrine = shrine;
    this.group.add(shrine);
  }

  // Updates instance transforms for buildings whose state changed, and
  // animates collapses. `force` redraws everything (first build).
  _syncBuildings(dt, force = false) {
    const cfg = CONFIG.city;
    const m = _m, pos = _pos, quat = _quat, euler = _euler, scale = _scale, col = _col;
    let changed = false;

    this.state.buildings.forEach((b, i) => {
      const slot = this.slots[i];
      const v = visualFor(b);

      // Collapses are animated: the building waits a moment (so a struck
      // district falls in a ripple, not all at once), then sinks and leans
      // into its rubble. Growing back is already gradual (rebuild progress).
      const broken = b.state === 'ruined' || b.state === 'damaged';
      if (force || !broken || v.height >= slot.shown) {
        slot.shown = v.height;
        slot.wait = -1;
      } else {
        if (slot.wait < 0) {
          slot.wait = b.variant * cfg.collapseStagger;
          slot.fallFrom = slot.shown;
        }
        if (slot.wait > 0) slot.wait = Math.max(0, slot.wait - dt);
        else slot.shown = Math.max(v.height, slot.shown - cfg.collapseSpeed * dt);
        if (slot.shown <= v.height) slot.wait = -1; // landed
      }
      const animating = slot.shown !== v.height;

      // Skip buildings that look exactly as they did last frame.
      const unchanged = b.state === slot.lastState && b.progress === slot.lastProgress;
      if (!force && unchanged && !animating && !slot.animating) return;
      slot.lastState = b.state;
      slot.lastProgress = b.progress;
      slot.animating = animating;
      changed = true;

      // How far through its fall the building is (0..1); the lean peaks midway.
      const fallSpan = slot.fallFrom - v.height;
      const fall = animating && fallSpan > 0 ? 1 - (slot.shown - v.height) / fallSpan : 0;
      const tilt = v.tilt + Math.sin(fall * Math.PI) * cfg.collapseTilt;
      const tiltDir = b.variant * Math.PI * 2;
      euler.set(Math.cos(tiltDir) * tilt, b.rot, Math.sin(tiltDir) * tilt);
      quat.setFromEuler(euler);
      col.copy(slot.color).multiplyScalar(v.dark);
      const visible = slot.shown > 0.001;
      const h = b.h * slot.shown;

      if (slot.body >= 0) {
        const bodyH = b.type === 'tower' ? h * 0.8 : h;
        pos.set(b.lx, this.baseY, b.lz);
        scale.set(b.w, Math.max(bodyH, 0.001), b.d);
        this.bodyMesh.setMatrixAt(slot.body, visible ? m.compose(pos, quat, scale) : HIDDEN);
        this.bodyMesh.setColorAt(slot.body, col);
        this.bodyMesh.geometry.attributes.aLit.setX(slot.body, v.lit);
        if (slot.cap >= 0) {
          // The cap sits on top of the tower body (offset along the tilted axis).
          const up = _up.set(0, bodyH, 0).applyQuaternion(quat);
          pos.set(b.lx + up.x, this.baseY + up.y, b.lz + up.z);
          scale.set(b.w * 0.95, Math.max(h * 0.35, 0.001), b.d * 0.95);
          this.capMesh.setMatrixAt(slot.cap, visible ? m.compose(pos, quat, scale) : HIDDEN);
          this.capMesh.setColorAt(slot.cap, col);
        }
      }
      if (slot.spire >= 0) {
        pos.set(b.lx, this.baseY, b.lz);
        scale.set(b.w, Math.max(h, 0.001), b.w);
        this.spireMesh.setMatrixAt(slot.spire, visible ? m.compose(pos, quat, scale) : HIDDEN);
        this.spireMesh.setColorAt(slot.spire, col);
        this.spireMesh.geometry.attributes.aLit.setX(slot.spire, v.lit);
      }
      // Rubble pile.
      if (v.rubble > 0) {
        pos.set(b.lx, this.baseY, b.lz);
        euler.set(0, b.rot + b.variant * 3, 0);
        quat.setFromEuler(euler);
        scale.set(b.w * 1.3 * v.rubble, 0.9 * v.rubble, b.d * 1.3 * v.rubble);
        this.rubbleMesh.setMatrixAt(slot.rubble, m.compose(pos, quat, scale));
      } else {
        this.rubbleMesh.setMatrixAt(slot.rubble, HIDDEN);
      }
      this.rubbleMesh.setColorAt(slot.rubble, col.set(0x2b2624));
    });

    if (changed) {
      for (const mesh of [this.bodyMesh, this.capMesh, this.spireMesh, this.rubbleMesh]) {
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        if (mesh.geometry.attributes.aLit) mesh.geometry.attributes.aLit.needsUpdate = true;
      }
    }
  }

  update(dt, time) {
    windowUniforms.uTime.value = time;
    this._syncBuildings(dt);
    // The shrine's crystal hovers and turns.
    this.crystal.rotation.y = time * 0.6;
    this.crystal.position.y = 10.2 + Math.sin(time * 1.2) * 0.3;
    this.halo.rotation.z = time * 0.25;
  }
}
