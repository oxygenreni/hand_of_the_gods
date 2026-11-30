// =============================================================
// world.js — arranges the 2, 3 or 4 cities in a ring around the
// abyss, builds the ash plains they stand on, and owns each city's
// visuals and inhabitants.
// =============================================================

import * as THREE from 'three';
import { CONFIG, cityOuterRadius } from '../shared/config.js';
import { City } from './city.js';
import { Inhabitants } from './inhabitants.js';
import { Landscape } from './landscape.js';


export class World {
  constructor(scene, gameState) {
    this.scene = scene;
    this.group = new THREE.Group();   // cities, plazas, people (rebuilt every round)
    scene.add(this.group);
    this.landscape = null;            // the land (only rebuilt if the layout changes)
    this.landscapeKey = '';
    this.build(gameState);
  }

  // (Re)builds everything for a new round / layout.
  build(gameState) {
    this.dispose();
    this.gameState = gameState;
    this.cityCenters = Object.values(gameState.cities).map((c) => ({ x: c.centerX, z: c.centerZ }));

    this._buildLand();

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
      if (Math.hypot(x - c.x, z - c.z) < cityOuterRadius() + 1.2) return w.plazaHeight;
    }
    return this._terrainHeight(x, z);
  }

  _terrainHeight(x, z) {
    return this.landscape.height(x, z);
  }

  _buildLand() {
    const w = CONFIG.world;
    // The land depends only on where the cities are, so it is kept
    // between rounds and rebuilt only when the layout changes.
    const key = this.cityCenters.map((c) => `${c.x.toFixed(2)},${c.z.toFixed(2)}`).join('|');
    if (key !== this.landscapeKey) {
      if (this.landscape) {
        this.scene.remove(this.landscape.group);
        this.landscape.dispose();
      }
      this.landscape = new Landscape(this.cityCenters);
      this.scene.add(this.landscape.group);
      this.landscapeKey = key;
    }

    // A raised stone platform beneath each city (wide enough for its growth ring).
    for (const player of this.gameState.players) {
      const c = this.gameState.cities[player.id];
      const tint = new THREE.Color(0x2a2522).lerp(new THREE.Color(player.color), 0.06);
      const plaza = new THREE.Mesh(
        // Deep enough that its sides reach into the ground, even where the
        // land slopes down toward the abyss.
        new THREE.CylinderGeometry(cityOuterRadius() + 1.2, cityOuterRadius() + 2.4, 5, 72),
        new THREE.MeshStandardMaterial({ color: tint, roughness: 0.95 })
      );
      plaza.position.set(c.centerX, w.plazaHeight - 2.5, c.centerZ);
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
    return ring + cityOuterRadius() + CONFIG.hand.reachPadding;
  }

  // Reacts to rule results (e.g. people scatter from a strike).
  handleResults(results) {
    for (const r of results) {
      if ((r.type === 'strike' || r.type === 'rockImpact') && !r.blocked && r.targetId) {
        this.inhabitants.get(r.targetId)?.panic(r.x, r.z, r.radius);
      }
    }
  }

  // Called every frame. `hands` is the list of hand-data objects.
  update(dt, time, hands) {
    this.landscape.update(time);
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
