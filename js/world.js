// =============================================================
// world.js — arranges the 2, 3 or 4 cities in a ring around the
// abyss, builds the grassy plains they stand on, and owns each city's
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
    this.quality = 'high';            // 'high' or 'low' (LOW draws less grass)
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
      this.landscape.setQuality(this.quality);
      this.scene.add(this.landscape.group);
      this.landscapeKey = key;
    }

    // A raised stone platform beneath each city (wide enough for its growth ring).
    for (const player of this.gameState.players) {
      this.group.add(makePlaza(this.gameState.cities[player.id], player.color));
    }
  }

  // LOW quality draws less grass (the rest of the land is cheap already).
  setQuality(level) {
    this.quality = level;
    this.landscape?.setQuality(level);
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


// ---------- The stone platform under each city ----------
// Its top is paved: rings of flagstones, the pale ring road and radial
// streets (painted once onto a canvas and shared by every city), with a
// row of low kerb stones around the edge.

let plazaTexture = null; // painted once, kept for the whole game

function paintPlaza(radius) {
  const c = CONFIG.city;
  const size = CONFIG.landscape.plazaTextureSize;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d');
  const perUnit = size / (2 * radius);
  const mid = size / 2;
  // Repeatable random numbers, so the paving looks the same every time.
  let seed = 12345;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

  g.fillStyle = 'rgb(95,95,95)'; // the joints between the stones
  g.fillRect(0, 0, size, size);

  // Flagstones in rings around the shrine.
  const gap = Math.max(1, perUnit * 0.07);
  for (let r = c.shrineClearRadius; r < radius; r += 1.05) {
    const stones = Math.ceil((Math.PI * 2 * (r + 0.5)) / 1.4);
    const turn = rand() * Math.PI * 2;
    for (let k = 0; k < stones; k++) {
      const a0 = turn + (k / stones) * Math.PI * 2;
      const a1 = turn + ((k + 1) / stones) * Math.PI * 2;
      const v = 125 + Math.floor(rand() * 50);
      g.fillStyle = `rgb(${v},${v - 2},${v - 5})`;
      g.beginPath();
      g.arc(mid, mid, (r + 1.05) * perUnit - gap / 2, a0, a1 - gap / ((r + 1) * perUnit));
      g.arc(mid, mid, r * perUnit + gap / 2, a1 - gap / ((r + 1) * perUnit), a0, true);
      g.closePath();
      g.fill();
    }
  }
  // The shrine's own plaza: pale concentric rings.
  for (let r = c.shrineClearRadius; r > 0.4; r -= 0.6) {
    const v = 160 + Math.floor(rand() * 30);
    g.fillStyle = `rgb(${v},${v - 2},${v - 6})`;
    g.beginPath();
    g.arc(mid, mid, r * perUnit - gap / 2, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = 'rgb(110,108,104)';
    g.lineWidth = gap * 0.7;
    g.stroke();
  }

  // Streets: a dark kerb line, then pale worn paving with cross joints.
  g.lineCap = 'butt';
  const street = (draw, halfWidth) => {
    g.strokeStyle = 'rgb(80,78,75)';
    g.lineWidth = (halfWidth * 2 + 0.3) * perUnit;
    draw();
    g.strokeStyle = 'rgb(205,200,192)';
    g.lineWidth = halfWidth * 2 * perUnit;
    draw();
  };
  const radials = [];
  for (let i = 0; i < c.radialStreets; i++) radials.push((i / c.radialStreets) * Math.PI * 2);
  for (const a of radials) {
    street(() => {
      g.beginPath();
      g.moveTo(mid + Math.cos(a) * c.shrineClearRadius * perUnit, mid + Math.sin(a) * c.shrineClearRadius * perUnit);
      g.lineTo(mid + Math.cos(a) * radius * perUnit, mid + Math.sin(a) * radius * perUnit);
      g.stroke();
    }, c.streetHalfWidth);
  }
  street(() => {
    g.beginPath();
    g.arc(mid, mid, c.ringRoadRadius * perUnit, 0, Math.PI * 2);
    g.stroke();
  }, c.ringRoadHalfWidth);
  // Cross joints in the street paving.
  g.strokeStyle = 'rgba(120,116,110,0.8)';
  g.lineWidth = Math.max(1, perUnit * 0.05);
  for (const a of radials) {
    const nx = -Math.sin(a) * c.streetHalfWidth * perUnit, nz = Math.cos(a) * c.streetHalfWidth * perUnit;
    for (let r = c.shrineClearRadius + 0.8; r < radius; r += 0.8) {
      const x = mid + Math.cos(a) * r * perUnit, z = mid + Math.sin(a) * r * perUnit;
      g.beginPath(); g.moveTo(x - nx, z - nz); g.lineTo(x + nx, z + nz); g.stroke();
    }
  }

  // Grit, and a darker band of weathering at the platform's edge.
  for (let i = 0; i < 7000; i++) {
    const v = 90 + Math.floor(rand() * 110);
    g.fillStyle = `rgba(${v},${v},${v},0.5)`;
    g.fillRect(rand() * size, rand() * size, 1 + rand() * 2, 1 + rand() * 2);
  }
  const edge = g.createRadialGradient(mid, mid, (radius - 2.5) * perUnit, mid, mid, radius * perUnit);
  edge.addColorStop(0, 'rgba(0,0,0,0)');
  edge.addColorStop(1, 'rgba(0,0,0,0.4)');
  g.fillStyle = edge;
  g.fillRect(0, 0, size, size);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.NoColorSpace; // multiplied with the stone color, like the roads
  texture.anisotropy = 4;
  return texture;
}

function makePlaza(cityState, ownerColor) {
  const w = CONFIG.world;
  const radius = cityOuterRadius() + 1.2;
  if (!plazaTexture) plazaTexture = paintPlaza(radius);
  const group = new THREE.Group();
  group.position.set(cityState.centerX, 0, cityState.centerZ);

  // The sides: deep enough to reach into the ground, even where the land
  // slopes down toward the abyss.
  const sideTint = new THREE.Color(0x2a2522).lerp(new THREE.Color(ownerColor), 0.06);
  const side = new THREE.Mesh(
    new THREE.CylinderGeometry(radius, radius + 1.2, 5, 96, 1, true),
    new THREE.MeshStandardMaterial({ color: sideTint, roughness: 0.95 })
  );
  side.position.y = w.plazaHeight - 2.5;
  side.receiveShadow = true;
  group.add(side);

  // The paved top. Its texture coordinates follow the canvas painting.
  const top = new THREE.CircleGeometry(radius, 96).rotateX(-Math.PI / 2);
  const pos = top.attributes.position, uv = top.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    uv.setXY(i, pos.getX(i) / (2 * radius) + 0.5, 0.5 - pos.getZ(i) / (2 * radius));
  }
  const topMesh = new THREE.Mesh(top, new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x524a43).lerp(new THREE.Color(ownerColor), 0.06),
    map: plazaTexture,
    roughness: 0.92,
  }));
  topMesh.position.y = w.plazaHeight;
  topMesh.receiveShadow = true;
  group.add(topMesh);

  // Kerb stones around the edge, slightly uneven (one instanced mesh).
  const n = Math.round((Math.PI * 2 * radius) / 1.45);
  const kerb = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ color: sideTint.clone().multiplyScalar(1.5), roughness: 0.95 }),
    n
  );
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const jitter = Math.sin(i * 12.9898) * 0.5 + 0.5; // repeatable 0..1
    const h = 0.28 + jitter * 0.14;
    p.set(Math.cos(a) * (radius - 0.3), w.plazaHeight + h / 2, Math.sin(a) * (radius - 0.3));
    q.setFromAxisAngle(up, -a + (jitter - 0.5) * 0.08);
    s.set(0.5, h, 1.25);
    kerb.setMatrixAt(i, m.compose(p, q, s));
  }
  kerb.receiveShadow = true;
  group.add(kerb);
  return group;
}
