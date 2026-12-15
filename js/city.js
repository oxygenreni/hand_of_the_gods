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
import { getBuildingShapes, merge } from './models.js';

// ---------- Materials shared by every city ----------

// Values shared with the building shader (updated every frame).
const windowUniforms = {
  uTime: { value: 0 },
  uWinColor: { value: new THREE.Color(CONFIG.city.windowColor) },
  uWinChance: { value: CONFIG.city.windowLitChance },
  uGround: { value: CONFIG.world.plazaHeight },
};

// Stone material for every building, with details drawn by a small
// shader addition (so they never stretch, whatever the building's size):
//   • stone courses: rows of slightly different stones with thin dark joints
//   • grime: walls darken toward the street
//   • windows: dark recesses, some of them lit and gently flickering
// Per building, `aLit` (0..1) dims the windows of damaged buildings.
// Per corner, `aWin` (from models.js) says if a piece may have windows at all.
function makeBuildingMaterial() {
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0.04 });
  material.userData.shared = true;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, windowUniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float aLit;
        attribute float aWin;
        varying float vLit;
        varying float vWin;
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
        vLit = aLit;
        vWin = aWin;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uTime;
        uniform vec3 uWinColor;
        uniform float uWinChance;
        uniform float uGround;
        varying float vLit;
        varying float vWin;
        varying vec3 vWinPos;
        varying vec3 vWinNormal;
        float winHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        // --- shared by the stone and the windows below ---
        vec3 tWn = normalize(vWinNormal);
        float tWall = 1.0 - step(0.6, abs(tWn.y));            // 1 on walls, 0 on roofs
        vec2 tTangent = normalize(vec2(-tWn.z, tWn.x) + 1e-5);
        float tU = dot(vWinPos.xz, tTangent);                 // across the wall
        vec2 tCell = vec2(tU * 1.7, vWinPos.y * 1.25);        // one window per cell
        vec2 tF = fract(tCell);
        float tMask = step(0.28, tF.x) * step(tF.x, 0.72) * step(0.22, tF.y) * step(tF.y, 0.7)
                    * tWall * vWin * step(uGround + 0.6, vWinPos.y);
        {
          // Stone courses: each stone a little lighter or darker...
          float row = floor(vWinPos.y * 2.5);
          float stone = winHash(vec2(floor(tU * 1.4 + row * 0.5), row) + 3.1);
          diffuseColor.rgb *= mix(1.0, 0.86 + 0.24 * stone, tWall);
          // ...with thin dark joints between the rows (faded out far away,
          // where they would only shimmer).
          float rowPos = vWinPos.y * 2.5;
          float blur = fwidth(rowPos);
          float joint = smoothstep(0.0, max(0.07, blur * 1.5), fract(rowPos));
          joint = mix(joint, 1.0, smoothstep(0.25, 0.6, blur));
          diffuseColor.rgb *= mix(1.0, 0.72 + 0.28 * joint, tWall);
          // Grime: darker toward the street.
          diffuseColor.rgb *= mix(0.55, 1.0, smoothstep(uGround, uGround + 1.6, vWinPos.y));
          // Windows are dark recesses (the lit ones glow, below).
          diffuseColor.rgb *= 1.0 - 0.6 * tMask;
        }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        {
          vec2 id = floor(tCell);
          float h = winHash(id + floor(tWn.xz * 3.0) * 17.0);
          float lit = step(1.0 - uWinChance, h) * vLit;
          float flicker = 0.75 + 0.25 * sin(uTime * (0.6 + h * 2.0) + h * 40.0);
          totalEmissiveRadiance += uWinColor * tMask * lit * flicker * 2.2;
        }`);
  };
  material.customProgramCacheKey = () => 'titan-buildings';
  return material;
}

const buildingMaterial = makeBuildingMaterial();
const rubbleMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.97, flatShading: true });
rubbleMaterial.userData.shared = true;

const STONE_COLORS = [0x6d6660, 0x5d5753, 0x7a716a, 0x4f4a47];

// Which of the three block shapes a building uses (from its random
// `variant`, mixed up so the shape doesn't follow the stone color).
function blockKind(b) {
  return Math.floor(((b.variant * 7.31) % 1) * 3);
}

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

// Prepares a three.js shape for merge(): no shared corners, no windows.
function withNormals(geometry) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  g.setAttribute('aWin', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count), 1));
  return g;
}

// The glowing runes that float above each city's shrine, one per seat
// at the table (Elder Futhark). Each is a list of straight strokes from
// [x1, y1] to [x2, y2], in a box about 1.5 wide and 2.4 tall.
const SHRINE_RUNES = [
  // ᛉ Algiz: protection
  [[[0, -1.2], [0, 1.2]], [[0, 0.15], [-0.75, 1.2]], [[0, 0.15], [0.75, 1.2]]],
  // ᛏ Tiwaz: victory
  [[[0, -1.2], [0, 1.2]], [[0, 1.2], [-0.7, 0.45]], [[0, 1.2], [0.7, 0.45]]],
  // ᛟ Othala: home and heritage
  [[[0, 1.2], [0.65, 0.45]], [[0, 1.2], [-0.65, 0.45]], [[0.65, 0.45], [-0.6, -1.2]], [[-0.65, 0.45], [0.6, -1.2]]],
  // ᚦ Thurisaz: the giant's thorn
  [[[-0.35, -1.2], [-0.35, 1.2]], [[-0.35, 0.65], [0.45, 0]], [[0.45, 0], [-0.35, -0.65]]],
];

// Builds a rune as one solid shape: every stroke is a thin bar, a little
// longer than the stroke so the corners join cleanly.
function runeGeometry(strokes, thickness = 0.26) {
  const bars = strokes.map(([[x1, y1], [x2, y2]]) => {
    const length = Math.hypot(x2 - x1, y2 - y1) + thickness;
    const bar = new THREE.BoxGeometry(thickness, length, thickness);
    bar.rotateZ(Math.atan2(y2 - y1, x2 - x1) - Math.PI / 2);
    bar.translate((x1 + x2) / 2, (y1 + y2) / 2, 0);
    return withNormals(bar);
  });
  return merge(bars);
}

export class City {
  constructor(player, cityState) {
    this.player = player;
    this.state = cityState;
    this.group = new THREE.Group();
    this.group.position.set(cityState.centerX, 0, cityState.centerZ);
    this.baseY = CONFIG.world.plazaHeight;

    // One instanced mesh per shape. Each building takes one "slot" (its
    // instance number) in the mesh of its shape.
    const shapes = getBuildingShapes();
    const buildings = cityState.buildings;
    const count = (test) => buildings.filter(test).length;
    this.blockMeshes = shapes.blocks.map((shape, k) =>
      this._makeMesh(shape, buildingMaterial, count((b) => b.type === 'block' && blockKind(b) === k)));
    this.towerMesh = this._makeMesh(shapes.towerBody, buildingMaterial, count((b) => b.type === 'tower'));
    this.capMesh = this._makeMesh(shapes.towerCap, buildingMaterial, count((b) => b.type === 'tower'));
    this.spireMesh = this._makeMesh(shapes.spire, buildingMaterial, count((b) => b.type === 'spire'));
    this.rubbleMesh = this._makeMesh(shapes.rubble, rubbleMaterial, buildings.length);
    this.meshes = [...this.blockMeshes, this.towerMesh, this.capMesh, this.spireMesh, this.rubbleMesh];

    // Give each building its slot in the instanced meshes.
    const next = new Map(); // mesh → next free slot
    const take = (mesh) => { const i = next.get(mesh) ?? 0; next.set(mesh, i + 1); return i; };
    this.slots = buildings.map((b, i) => {
      const bodyMesh = b.type === 'spire' ? this.spireMesh
        : b.type === 'tower' ? this.towerMesh
        : this.blockMeshes[blockKind(b)];
      return {
        bodyMesh,
        body: take(bodyMesh),
        cap: b.type === 'tower' ? take(this.capMesh) : -1,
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
      };
    });

    this._buildShrine();
    this._syncBuildings(0, true);
  }

  _makeMesh(geometry, material, count) {
    const n = Math.max(1, count);
    // The geometry is shared by every city; each mesh only adds its own
    // per-building "aLit" values. (An InstancedBufferAttribute lives on the
    // geometry, so a light clone is made that shares the shape's buffers.)
    const geo = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'aWin']) geo.setAttribute(name, geometry.attributes[name]);
    geo.boundingSphere = geometry.boundingSphere;
    geo.setAttribute('aLit', new THREE.InstancedBufferAttribute(new Float32Array(n).fill(1), 1));
    const mesh = new THREE.InstancedMesh(geo, material, n);
    mesh.count = count;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    // Create the per-instance color buffer up front.
    const white = new THREE.Color(1, 1, 1);
    for (let i = 0; i < n; i++) mesh.setColorAt(i, white);
    this.group.add(mesh);
    return mesh;
  }

  // The shrine: the heart of the city. It always survives.
  // All its stone is glued into ONE mesh and all its glowing parts into
  // another, so the whole shrine costs only a few draw calls.
  _buildShrine() {
    const color = new THREE.Color(this.player.color);
    const shrine = new THREE.Group();
    shrine.position.y = this.baseY;
    const ring = (n, r, start = 0) => Array.from({ length: n }, (_, i) => {
      const a = start + (i / n) * Math.PI * 2;
      return [Math.cos(a) * r, Math.sin(a) * r, a];
    });
    const place = (geometry, x, y, z, ry = 0) => {
      const g = geometry.index ? geometry.toNonIndexed() : geometry;
      if (ry) g.rotateY(ry);
      return g.translate(x, y, z);
    };

    // ---- Stone ----
    const stone = [];
    // Stepped base: three octagonal steps, each with an overhanging lip.
    [[3.6, 0.5], [2.8, 0.5], [2.0, 0.5]].forEach(([r, h], i) => {
      stone.push(place(new THREE.CylinderGeometry(r, r + 0.2, h, 8), 0, h / 2 + i * h, 0));
      stone.push(place(new THREE.CylinderGeometry(r + 0.12, r + 0.12, 0.08, 8), 0, (i + 1) * h - 0.04, 0));
    });
    // A ring of eight pillars on the top step, joined by lintels.
    const pillarR = 1.6;
    for (const [x, z] of ring(8, pillarR, Math.PI / 8)) {
      stone.push(place(new THREE.CylinderGeometry(0.12, 0.15, 2.2, 8), x, 1.5 + 1.1, z));
      stone.push(place(new THREE.BoxGeometry(0.36, 0.1, 0.36), x, 3.75, z));
    }
    const lintelLength = 2 * pillarR * Math.sin(Math.PI / 8) + 0.3;
    for (const [x, z, a] of ring(8, pillarR * Math.cos(Math.PI / 8))) {
      stone.push(place(new THREE.BoxGeometry(lintelLength, 0.16, 0.28), x, 3.88, z, -(a + Math.PI / 2)));
    }
    // The obelisk in the middle.
    stone.push(place(new THREE.CylinderGeometry(0.35, 0.9, 7, 4), 0, 1.5 + 3.5, 0, Math.PI / 4));
    // Four fire bowls on pedestals at the corners of the lowest step.
    const bowls = ring(4, 3.15, Math.PI / 4);
    for (const [x, z] of bowls) {
      stone.push(place(new THREE.CylinderGeometry(0.09, 0.13, 0.4, 6), x, 0.5 + 0.2, z));
      stone.push(place(new THREE.CylinderGeometry(0.3, 0.15, 0.22, 8), x, 0.9 + 0.11, z));
    }
    const stoneMesh = new THREE.Mesh(merge(stone.map(withNormals)),
      new THREE.MeshStandardMaterial({ color: 0x3b3633, roughness: 0.9 }));
    stoneMesh.castShadow = stoneMesh.receiveShadow = true;
    shrine.add(stoneMesh);

    // ---- Glowing parts in the owner's color ----
    // The obelisk's tip, and the flames in the fire bowls.
    const glow = [place(new THREE.ConeGeometry(0.36, 0.7, 4), 0, 8.5 + 0.35, 0, Math.PI / 4)];
    for (const [x, z] of bowls) glow.push(place(new THREE.ConeGeometry(0.16, 0.45, 5), x, 1.12 + 0.22, z));
    this.glowMaterial = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: color, emissiveIntensity: 2.2, roughness: 0.4 });
    shrine.add(new THREE.Mesh(merge(glow.map(withNormals)), this.glowMaterial));

    // A glowing rune of belief floats above the obelisk, slowly turning.
    // Each city has its own rune (by seat). It is drawn twice: a bright
    // white-hot core inside a slightly larger shell in the owner's color.
    this.crystalGroup = new THREE.Group();
    this.crystalGroup.position.y = 10.2;
    shrine.add(this.crystalGroup);
    const strokes = SHRINE_RUNES[(this.player.slot ?? 0) % SHRINE_RUNES.length];
    const runeMaterial = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: color, emissiveIntensity: 4, roughness: 0.3 });
    this.rune = new THREE.Mesh(runeGeometry(strokes, 0.3), runeMaterial);
    this.crystalGroup.add(this.rune);
    const core = new THREE.Mesh(runeGeometry(strokes, 0.16),
      new THREE.MeshBasicMaterial({ color: color.clone().lerp(new THREE.Color(1, 1, 1), 0.5).multiplyScalar(3) }));
    core.scale.z = 2.2; // pokes out of the front and back, so it shows from both sides
    this.crystalGroup.add(core);

    // Two slowly turning halos.
    const haloMaterial = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: color, emissiveIntensity: 2.5 });
    this.halo = new THREE.Mesh(new THREE.TorusGeometry(2.2, 0.08, 6, 64), haloMaterial);
    this.halo.position.y = 10.2;
    this.halo.rotation.x = Math.PI / 2;
    shrine.add(this.halo);
    this.halo2 = new THREE.Mesh(new THREE.TorusGeometry(2.6, 0.035, 4, 64), haloMaterial);
    this.halo2.position.y = 10.2;
    shrine.add(this.halo2);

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

      // The body (a block, a tower's shaft, or a spire).
      const bodyH = b.type === 'tower' ? h * 0.8 : h;
      pos.set(b.lx, this.baseY, b.lz);
      scale.set(b.w, Math.max(bodyH, 0.001), b.type === 'spire' ? b.w : b.d);
      slot.bodyMesh.setMatrixAt(slot.body, visible ? m.compose(pos, quat, scale) : HIDDEN);
      slot.bodyMesh.setColorAt(slot.body, col);
      slot.bodyMesh.geometry.attributes.aLit.setX(slot.body, v.lit);
      if (slot.cap >= 0) {
        // The cap sits on top of the tower body (offset along the tilted axis).
        const up = _up.set(0, bodyH, 0).applyQuaternion(quat);
        pos.set(b.lx + up.x, this.baseY + up.y, b.lz + up.z);
        scale.set(b.w * 0.95, Math.max(h * 0.35, 0.001), b.d * 0.95);
        this.capMesh.setMatrixAt(slot.cap, visible ? m.compose(pos, quat, scale) : HIDDEN);
        this.capMesh.setColorAt(slot.cap, col);
      }
      // Rubble pile.
      if (v.rubble > 0) {
        pos.set(b.lx, this.baseY, b.lz);
        euler.set(0, b.rot + b.variant * 3, 0);
        quat.setFromEuler(euler);
        scale.set(b.w * 1.3 * v.rubble, 1.6 * v.rubble, b.d * 1.3 * v.rubble);
        this.rubbleMesh.setMatrixAt(slot.rubble, m.compose(pos, quat, scale));
      } else {
        this.rubbleMesh.setMatrixAt(slot.rubble, HIDDEN);
      }
      this.rubbleMesh.setColorAt(slot.rubble, col.set(0x2b2624));
    });

    if (changed) {
      for (const mesh of this.meshes) {
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        mesh.geometry.attributes.aLit.needsUpdate = true;
      }
    }
  }

  update(dt, time) {
    windowUniforms.uTime.value = time;
    this._syncBuildings(dt);
    // The shrine's rune hovers and turns.
    this.crystalGroup.rotation.y = time * 0.6;
    this.crystalGroup.position.y = 10.2 + Math.sin(time * 1.2) * 0.3;
    this.halo.rotation.z = time * 0.25;
    this.halo2.rotation.x = 1.2 + Math.sin(time * 0.3) * 0.25;
    this.halo2.rotation.y = time * -0.18;
    // The flames on the shrine flicker.
    this.glowMaterial.emissiveIntensity = 2.2 + 0.35 * Math.sin(time * 7.3) + 0.2 * Math.sin(time * 12.9);
  }
}
