// =============================================================
// landscape.js — the land the cities stand on:
//   • the ash plains and distant ridges (one big bumpy mesh)
//   • glowing fissures cracking outward from the abyss
//   • worn pilgrim roads linking the cities
//   • broken obelisks and ruined walls scattered across the plain
//
// Everything is generated from code (no image files). The fissures
// and roads are painted onto two small canvases that are stretched
// over the ground like a projector slide.
// =============================================================

import * as THREE from 'three';
import { CONFIG, cityOuterRadius } from '../shared/config.js';

// ---------- Small smooth-noise helpers ----------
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
export function fbm(x, y) {
  let v = 0, amp = 0.5;
  for (let i = 0; i < 4; i++) { v += amp * valueNoise(x, y); x *= 2.03; y *= 2.03; amp *= 0.5; }
  return v;
}
export function smoothstep(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// A tiny random-number generator that gives the same numbers every
// time for the same seed, so the land looks the same every round.
function seededRandom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Height of the bare land at (x, z). `cityCenters` = [{x, z}, ...].
export function terrainHeight(x, z, cityCenters) {
  const w = CONFIG.world;
  const r = Math.hypot(x, z);
  let h = (fbm(x * 0.045, z * 0.045) - 0.5) * w.groundRoughness * 2;
  // Flatten the land under and around each city.
  let flat = 1;
  for (const c of cityCenters) {
    const d = Math.hypot(x - c.x, z - c.z);
    flat = Math.min(flat, smoothstep(cityOuterRadius() + 1, cityOuterRadius() + 9, d));
  }
  h *= flat;
  // The rim slopes down into the abyss.
  const rim = smoothstep(w.abyssRadius, w.abyssRadius + 6, r);
  h = h * rim - (1 - rim) * 3;
  // Jagged ridges far away.
  h += smoothstep(105, 200, r) * (0.4 + fbm(x * 0.02 + 9, z * 0.02 - 4)) * w.mountainHeight;
  return h;
}

export class Landscape {
  constructor(cityCenters) {
    this.cityCenters = cityCenters;
    this.group = new THREE.Group();
    this.textures = [];
    this.random = seededRandom(CONFIG.landscape.seed);

    // The roads are planned first so the ruins can line them.
    this.roads = this._planRoads();

    this._buildGround();
    this._buildRuins();
  }

  height(x, z) {
    return terrainHeight(x, z, this.cityCenters);
  }

  // Is (x, z) on (or right next to) a city platform?
  _nearCity(x, z, margin) {
    const R = cityOuterRadius();
    return this.cityCenters.some((c) => Math.hypot(x - c.x, z - c.z) < R + margin);
  }

  // ---------- Roads ----------
  // Returns a list of roads; each road is a list of [x, z] points.
  //   • a processional road running around the abyss from city to city
  //   • a road from each city out toward the mountains
  //   • a short path from each city down to the edge of the pit
  _planRoads() {
    const w = CONFIG.world;
    const roads = [];
    const angles = this.cityCenters.map((c) => Math.atan2(c.z, c.x)).sort((a, b) => a - b);
    const ring = Math.hypot(this.cityCenters[0].x, this.cityCenters[0].z);
    const wobble = (t, k) => (fbm(t * 3 + k * 7.1, k * 2.3) - 0.5) * 4;

    // Around the abyss between neighbouring cities.
    for (let i = 0; i < angles.length; i++) {
      const a0 = angles[i];
      let a1 = angles[(i + 1) % angles.length];
      if (a1 <= a0) a1 += Math.PI * 2;
      const pts = [];
      const steps = 60;
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const a = a0 + (a1 - a0) * t;
        // The road bulges a little outward halfway between cities.
        const r = ring + Math.sin(t * Math.PI) * 10 + wobble(t, i);
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        if (!this._nearCity(x, z, 1)) pts.push([x, z]);
      }
      roads.push(pts);
    }

    // Out toward the mountains, and down to the pit.
    this.cityCenters.forEach((c, k) => {
      const a = Math.atan2(c.z, c.x);
      const outward = [];
      for (let r = ring + cityOuterRadius() + 1; r < ring + 95; r += 2) {
        const bend = wobble(r * 0.01, k + 10);
        const x = Math.cos(a + bend * 0.04) * r, z = Math.sin(a + bend * 0.04) * r;
        outward.push([x, z]);
      }
      roads.push(outward);
      const inward = [];
      for (let r = ring - cityOuterRadius() - 1; r > w.abyssRadius + 1; r -= 1) {
        inward.push([Math.cos(a) * r, Math.sin(a) * r]);
      }
      roads.push(inward);
    });
    return roads.filter((pts) => pts.length > 1);
  }

  // ---------- The ground mesh ----------
  _buildGround() {
    const w = CONFIG.world;
    const L = CONFIG.landscape;
    const geometry = new THREE.RingGeometry(w.abyssRadius, w.groundOuterRadius, 200, 120);
    geometry.rotateX(-Math.PI / 2);
    const pos = geometry.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const low = new THREE.Color(L.groundLow);
    const high = new THREE.Color(L.groundHigh);
    const tmp = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const h = this.height(x, z);
      pos.setY(i, h);
      const shade = Math.min(1, Math.max(0, 0.35 + h * 0.03 + (fbm(x * 0.2, z * 0.2) - 0.5) * 0.6));
      tmp.copy(low).lerp(high, shade);
      colors.set([tmp.r, tmp.g, tmp.b], i * 3);
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.computeVertexNormals();

    this.groundMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: this._paintRoads(),
      emissive: 0xffffff,
      emissiveMap: this._paintFissures(),
      emissiveIntensity: L.fissureGlow,
      roughness: 1,
      metalness: 0,
    });
    const ground = new THREE.Mesh(geometry, this.groundMaterial);
    ground.receiveShadow = true;
    this.group.add(ground);
  }

  // The canvases cover the whole ground disc. This turns a world
  // position into a pixel position on them. (The ground's texture
  // coordinates run from -outerRadius to +outerRadius on both axes.)
  _toPixel(x, z, size) {
    const R = CONFIG.world.groundOuterRadius;
    return [((x / R + 1) / 2) * size, ((z / R + 1) / 2) * size];
  }

  _makeCanvas() {
    const size = CONFIG.landscape.textureSize;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    return { canvas, g: canvas.getContext('2d'), size, perUnit: size / (2 * CONFIG.world.groundOuterRadius) };
  }

  _finishTexture(canvas, colorSpace) {
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = colorSpace;
    texture.anisotropy = 4;
    this.textures.push(texture);
    return texture;
  }

  // The "map" texture is MULTIPLIED with the ground's own colors:
  // the plain is a darker grey, the roads are near white, so roads
  // read as pale, worn stone. A little speckle adds grit.
  _paintRoads() {
    const L = CONFIG.landscape;
    const { canvas, g, size, perUnit } = this._makeCanvas();
    g.fillStyle = 'rgb(165,165,165)';
    g.fillRect(0, 0, size, size);

    // Grit: thousands of tiny light and dark specks.
    for (let i = 0; i < 9000; i++) {
      const v = 120 + Math.floor(this.random() * 90);
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.fillRect(this.random() * size, this.random() * size, 1 + this.random() * 2, 1 + this.random() * 2);
    }

    g.lineCap = g.lineJoin = 'round';
    const stroke = (pts, width, style) => {
      g.strokeStyle = style;
      g.lineWidth = width * perUnit;
      g.beginPath();
      pts.forEach(([x, z], i) => {
        const [px, py] = this._toPixel(x, z, size);
        if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
      });
      g.stroke();
    };
    for (const road of this.roads) {
      stroke(road, L.roadWidth * 1.6, 'rgb(115,115,115)'); // dark worn verge
      stroke(road, L.roadWidth, 'rgb(250,248,244)');        // pale paving
    }
    return this._finishTexture(canvas, THREE.NoColorSpace);
  }

  // The "emissive" texture glows by itself: black = no glow,
  // orange = molten light. Fissures crawl outward from the pit and
  // branch as they go, thinning out and cooling with distance.
  _paintFissures() {
    const L = CONFIG.landscape;
    const w = CONFIG.world;
    const { canvas, g, size, perUnit } = this._makeCanvas();
    g.fillStyle = '#000';
    g.fillRect(0, 0, size, size);
    g.lineCap = g.lineJoin = 'round';

    const cracks = [];
    const grow = (x, z, angle, length, width, depth) => {
      const pts = [[x, z]];
      let a = angle;
      for (let travelled = 0; travelled < length; travelled += 1.5) {
        a += (this.random() - 0.5) * 0.5;
        x += Math.cos(a) * 1.5;
        z += Math.sin(a) * 1.5;
        if (this._nearCity(x, z, 2)) break; // cracks stop at the city platforms
        pts.push([x, z]);
        if (depth < 2 && this.random() < 0.035) {
          grow(x, z, a + (this.random() < 0.5 ? -1 : 1) * (0.5 + this.random() * 0.6),
            length * 0.45, width * 0.6, depth + 1);
        }
      }
      cracks.push({ pts, width });
    };
    for (let i = 0; i < L.fissureCount; i++) {
      const a = (i / L.fissureCount) * Math.PI * 2 + this.random() * 0.4;
      const r = w.abyssRadius + 0.5;
      grow(Math.cos(a) * r, Math.sin(a) * r, a + (this.random() - 0.5) * 0.6,
        L.fissureLength * (0.5 + this.random() * 0.7), L.fissureWidth, 0);
    }

    // Each crack is drawn twice: a wide dim glow, then a thin hot core.
    // The color cools from yellow-orange near the pit to deep red far out.
    const drawCrack = ({ pts, width }, widthScale, alpha) => {
      for (let i = 1; i < pts.length; i++) {
        const [x0, z0] = pts[i - 1];
        const [x1, z1] = pts[i];
        const heat = 1 - smoothstep(w.abyssRadius, w.abyssRadius + L.fissureLength, Math.hypot(x1, z1));
        const taper = 1 - i / pts.length;
        const red = 255;
        const green = Math.floor(60 + heat * 120);
        const blue = Math.floor(10 + heat * 30);
        g.strokeStyle = `rgba(${red},${green},${blue},${alpha * (0.35 + heat * 0.65)})`;
        g.lineWidth = Math.max(1, width * widthScale * (0.3 + taper * 0.7) * perUnit);
        const [px0, py0] = this._toPixel(x0, z0, size);
        const [px1, py1] = this._toPixel(x1, z1, size);
        g.beginPath();
        g.moveTo(px0, py0);
        g.lineTo(px1, py1);
        g.stroke();
      }
    };
    for (const c of cracks) drawCrack(c, 4, 0.12);
    for (const c of cracks) drawCrack(c, 1, 0.9);

    // A ring of heat around the lip of the pit.
    const [cx, cy] = this._toPixel(0, 0, size);
    const inner = w.abyssRadius * perUnit;
    const glow = g.createRadialGradient(cx, cy, inner, cx, cy, inner + 6 * perUnit);
    glow.addColorStop(0, 'rgba(255,120,30,0.55)');
    glow.addColorStop(1, 'rgba(255,60,10,0)');
    g.fillStyle = glow;
    g.fillRect(0, 0, size, size);

    return this._finishTexture(canvas, THREE.SRGBColorSpace);
  }

  // ---------- Broken obelisks and ruined walls ----------
  // All drawn as stretched boxes in ONE instanced mesh (fast).
  _buildRuins() {
    const L = CONFIG.landscape;
    const w = CONFIG.world;
    const rand = this.random;
    const items = []; // { x, z, w, h, d, rotY, tilt, sink }

    // Obelisks line the processional roads, some toppled.
    for (const road of this.roads) {
      for (let i = 3; i < road.length - 1; i += L.obeliskSpacing) {
        const [x0, z0] = road[i - 1];
        const [x1, z1] = road[i];
        const dirA = Math.atan2(z1 - z0, x1 - x0);
        const side = rand() < 0.5 ? -1 : 1;
        const off = L.roadWidth * 0.9 + 1;
        const x = x1 + Math.cos(dirA + Math.PI / 2) * off * side;
        const z = z1 + Math.sin(dirA + Math.PI / 2) * off * side;
        if (this._nearCity(x, z, 3) || Math.hypot(x, z) < w.abyssRadius + 3) continue;
        const toppled = rand() < L.toppledChance;
        const h = 3 + rand() * 5;
        items.push({
          x, z, w: 0.8 + rand() * 0.4, h: toppled ? h * 0.6 : h, d: 0.8 + rand() * 0.4,
          rotY: rand() * Math.PI, tilt: toppled ? 1.45 + rand() * 0.15 : (rand() - 0.5) * 0.15,
          sink: toppled ? 0.4 : 0.6,
        });
      }
    }

    // Ruined walls and fallen blocks scattered over the plains.
    const total = items.length + L.ruinCount;
    let tries = 0;
    while (items.length < total && tries++ < 4000) {
      const a = rand() * Math.PI * 2;
      const r = w.abyssRadius + 6 + rand() * 90;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (this._nearCity(x, z, 4)) continue;
      const isWall = rand() < 0.55;
      items.push(isWall
        ? { x, z, w: 3 + rand() * 6, h: 0.8 + rand() * 2.5, d: 0.6 + rand() * 0.4, rotY: rand() * Math.PI, tilt: (rand() - 0.5) * 0.2, sink: 0.4 }
        : { x, z, w: 1 + rand() * 2, h: 1 + rand() * 1.5, d: 1 + rand() * 2, rotY: rand() * Math.PI, tilt: (rand() - 0.5) * 0.6, sink: 0.3 });
    }

    const mesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ color: L.ruinColor, roughness: 0.95 }),
      items.length
    );
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    items.forEach((it, i) => {
      e.set(it.tilt, it.rotY, 0, 'YXZ');
      q.setFromEuler(e);
      // A toppled obelisk lies on the ground; a standing one sinks a little in.
      const lying = Math.abs(it.tilt) > 1;
      const y = this.height(it.x, it.z) + (lying ? it.d * 0.5 - 0.1 : it.h * (0.5 - it.sink * 0.1));
      p.set(it.x, y, it.z);
      s.set(it.w, it.h, it.d);
      m.compose(p, q, s);
      mesh.setMatrixAt(i, m);
    });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  // Called every frame: the fissures breathe slowly.
  update(time) {
    const L = CONFIG.landscape;
    this.groundMaterial.emissiveIntensity =
      L.fissureGlow * (1 - L.fissurePulse + L.fissurePulse * Math.sin(time * 0.9));
  }

  dispose() {
    this.group.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) obj.material.dispose();
    });
    for (const t of this.textures) t.dispose();
    this.group.clear();
  }
}
