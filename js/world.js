// =============================================================
// world.js — arranges the 2, 3 or 4 cities in a ring around the
// abyss, builds the ash plains they stand on, and owns each city's
// visuals and inhabitants.
// =============================================================

import * as THREE from 'three';
import { CONFIG } from './config.js';
import { City } from './city.js';
import { Inhabitants } from './inhabitants.js';

// ---------- Small smooth-noise helper for the terrain ----------
function hash2(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
function valueNoise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy), b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
function fbm(x, y) {
  let v = 0, amp = 0.5;
  for (let i = 0; i < 4; i++) { v += amp * valueNoise(x, y); x *= 2.03; y *= 2.03; amp *= 0.5; }
  return v;
}
function smoothstep(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

export class World {
  constructor(scene, gameState) {
    this.scene = scene;
    this.group = new THREE.Group();
    scene.add(this.group);
    this.build(gameState);
  }

  // (Re)builds everything for a new round / layout.
  build(gameState) {
    this.dispose();
    this.gameState = gameState;
    this.cityCenters = Object.values(gameState.cities).map((c) => ({ x: c.centerX, z: c.centerZ }));

    this._buildGround();

    this.cities = new Map();
    this.inhabitants = new Map();
    for (const player of gameState.players) {
      const cityState = gameState.cities[player.id];
      const city = new City(player, cityState);
      this.group.add(city.group);
      this.cities.set(player.id, city);

      const people = new Inhabitants(cityState);
      this.group.add(people.mesh);
      this.inhabitants.set(player.id, people);
    }
  }

  // Height of the land at a world position (used to place the hand's
  // shadow on the ground). Over the abyss it returns -Infinity.
  getGroundHeight(x, z) {
    const w = CONFIG.world;
    const r = Math.hypot(x, z);
    if (r < w.abyssRadius) return -Infinity;
    for (const c of this.cityCenters) {
      if (Math.hypot(x - c.x, z - c.z) < w.cityRadius + 1.2) return w.plazaHeight;
    }
    return this._terrainHeight(x, z);
  }

  _terrainHeight(x, z) {
    const w = CONFIG.world;
    const r = Math.hypot(x, z);
    let h = (fbm(x * 0.045, z * 0.045) - 0.5) * w.groundRoughness * 2;
    // Flatten the land under and around each city.
    let flat = 1;
    for (const c of this.cityCenters) {
      const d = Math.hypot(x - c.x, z - c.z);
      flat = Math.min(flat, smoothstep(w.cityRadius + 1, w.cityRadius + 9, d));
    }
    h *= flat;
    // The rim slopes down into the abyss.
    const rim = smoothstep(w.abyssRadius, w.abyssRadius + 6, r);
    h = h * rim - (1 - rim) * 3;
    // Jagged ridges far away, fading into the fog.
    h += smoothstep(105, 200, r) * (0.4 + fbm(x * 0.02 + 9, z * 0.02 - 4)) * w.mountainHeight;
    return h;
  }

  _buildGround() {
    const w = CONFIG.world;
    const geometry = new THREE.RingGeometry(w.abyssRadius, w.groundOuterRadius, 180, 90);
    geometry.rotateX(-Math.PI / 2);
    const pos = geometry.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const low = new THREE.Color(0x1c1714);
    const high = new THREE.Color(0x4a403a);
    const tmp = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const h = this._terrainHeight(x, z);
      pos.setY(i, h);
      const shade = Math.min(1, Math.max(0, 0.35 + h * 0.05 + (fbm(x * 0.2, z * 0.2) - 0.5) * 0.6));
      tmp.copy(low).lerp(high, shade);
      colors.set([tmp.r, tmp.g, tmp.b], i * 3);
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.computeVertexNormals();
    const ground = new THREE.Mesh(
      geometry,
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 })
    );
    ground.receiveShadow = true;
    this.group.add(ground);

    // A raised stone platform beneath each city.
    for (const player of this.gameState.players) {
      const c = this.gameState.cities[player.id];
      const tint = new THREE.Color(0x2a2522).lerp(new THREE.Color(player.color), 0.06);
      const plaza = new THREE.Mesh(
        new THREE.CylinderGeometry(w.cityRadius + 1.2, w.cityRadius + 2.4, 1.2, 72),
        new THREE.MeshStandardMaterial({ color: tint, roughness: 0.95 })
      );
      plaza.position.set(c.centerX, w.plazaHeight - 0.6, c.centerZ);
      plaza.receiveShadow = true;
      this.group.add(plaza);
    }
  }

  // The angle (around the abyss) of a player's city.
  getCityAngle(playerId) {
    return this.gameState.cities[playerId]?.angle ?? Math.PI / 2;
  }

  getCityCenter(playerId) {
    const c = this.gameState.cities[playerId];
    return c ? { x: c.centerX, z: c.centerZ } : { x: 0, z: 0 };
  }

  // How far from the abyss center any hand may reach.
  getReachRadius() {
    const w = CONFIG.world;
    const ring = w.cityRingRadius[this.gameState.players.length] ?? w.cityRingRadius[2];
    return ring + w.cityRadius + CONFIG.hand.reachPadding;
  }

  // Reacts to rule results (e.g. people scatter from a strike).
  handleResults(results) {
    for (const r of results) {
      if (r.type === 'strike' && !r.blocked && r.targetId) {
        this.inhabitants.get(r.targetId)?.panic(r.x, r.z, r.radius);
      }
    }
  }

  // Called every frame. `hands` is the list of hand-data objects.
  update(dt, time, hands) {
    for (const city of this.cities.values()) city.update(dt, time);
    for (const people of this.inhabitants.values()) people.update(dt, time, hands);
  }

  // Frees GPU memory from the previous round's world.
  dispose() {
    if (!this.group) return;
    this.group.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material && !obj.material.userData.shared) {
        (Array.isArray(obj.material) ? obj.material : [obj.material]).forEach((m) => m.dispose());
      }
    });
    this.group.clear();
  }
}
