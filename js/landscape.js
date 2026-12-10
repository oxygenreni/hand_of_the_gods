// =============================================================
// landscape.js — the land the cities stand on:
//   • rolling grassy plains with bare rock on slopes, around the chasm
//     and in patches, and snowy peaks far away (one big bumpy mesh)
//   • worn dirt paths linking the cities
//   • thousands of grass tufts swaying in the wind
//   • broken obelisks, ruined walls, fallen blocks and boulders
//   • small bumps and grit all over (a tiny repeating "normal map")
//
// Everything is generated from code (no image files). The paths are
// painted onto a canvas that is stretched over the ground like a
// projector slide.
// =============================================================

import * as THREE from 'three';
import { CONFIG, cityOuterRadius } from '../shared/config.js';
import { addRockSurface } from './rockSurface.js';
import { groundGrid, obeliskShape, brokenWallShape, fallenBlockShape, boulderShape, grassTuftShape } from './models.js';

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
    this.occluders = []; // things standing on the ground: { x, z, r } (for contact shadows)
    this._buildRuins();
    this._buildBoulders();
    this._bakeContactShadows();
    this._buildGrass();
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
    // Rings of corners: close together where the cities and the fighting
    // are, further and further apart toward the far mountains.
    const rings = [];
    let r = w.abyssRadius;
    while (r < L.groundFineUntil) { rings.push(r); r += L.groundFineStep; }
    let step = L.groundFineStep;
    while (r < w.groundOuterRadius) { rings.push(r); step *= L.groundCoarseGrowth; r += step; }
    rings.push(w.groundOuterRadius);
    const geometry = groundGrid(rings, L.groundSegments, w.groundOuterRadius);
    const pos = geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) pos.setY(i, this.height(pos.getX(i), pos.getZ(i)));
    // The slope of the land is needed for the colors (steep = bare rock).
    geometry.computeVertexNormals();
    const normals = geometry.attributes.normal;
    const colors = new Float32Array(pos.count * 3);
    const rockiness = new Float32Array(pos.count);
    const plazaEdge = cityOuterRadius() + 1.2;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const look = this._groundLook(x, z, pos.getY(i), normals.getY(i));
      // A soft dark band where the ground meets the city platforms.
      let edge = Infinity;
      for (const c of this.cityCenters) edge = Math.min(edge, Math.hypot(x - c.x, z - c.z) - plazaEdge);
      const shade = edge > 0 ? 1 - 0.45 * (1 - smoothstep(0, 3, edge)) : 1;
      colors.set([look.color.r * shade, look.color.g * shade, look.color.b * shade], i * 3);
      rockiness[i] = look.rock;
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    // How rocky each corner is: the rock surface shader draws stone there.
    geometry.setAttribute('aRock', new THREE.BufferAttribute(rockiness, 1));
    this.groundRings = rings;

    this.groundMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: this._paintRoads(),
      normalMap: this._makeDetailNormals(),
      normalScale: new THREE.Vector2(L.detailStrength, L.detailStrength),
      roughness: 1,
      metalness: 0,
    });
    // The painted canvas is not a picture but a MASK: its red channel says
    // "dirt path here", its green channel is grit. A small shader addition
    // blends the ground's own color toward the path color where the mask
    // says so (instead of three.js's usual "multiply by the picture").
    const roadColor = new THREE.Color(L.roadColor);
    this.groundMaterial.onBeforeCompile = (shader) => {
      shader.uniforms.uRoadColor = { value: roadColor };
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec3 uRoadColor;')
        .replace('#include <map_fragment>', '')
        .replace('#include <color_fragment>', `#include <color_fragment>
          #ifdef USE_MAP
            vec4 pathMask = texture2D(map, vMapUv);
            diffuseColor.rgb = mix(diffuseColor.rgb, uRoadColor * (0.75 + 0.5 * pathMask.g), pathMask.r);
          #endif`);
    };
    this.groundMaterial.customProgramCacheKey = () => 'titan-ground';
    // Real-looking stone where the land is rocky (see rockSurface.js).
    addRockSurface(this.groundMaterial, {
      mode: 'ground', scale: CONFIG.rockSurface.groundScale, rockColor: L.rockColor,
    });
    const ground = new THREE.Mesh(geometry, this.groundMaterial);
    ground.receiveShadow = true;
    this.ground = ground;
    this.group.add(ground);
  }

  // What the land looks like at (x, z): the color of its grass (or snow),
  // and how rocky it is (0 = grass, 1 = bare rock; the stone itself is
  // drawn by the rock surface shader). `h` = height, `up` = how flat it is
  // (1 = flat, smaller = steeper).
  _groundLook(x, z, h, up) {
    const L = CONFIG.landscape;
    const w = CONFIG.world;
    const c = this._colors || (this._colors = {
      dark: new THREE.Color(L.grassDark), light: new THREE.Color(L.grassLight),
      dry: new THREE.Color(L.dryGrass), rock: new THREE.Color(L.rockColor),
      snow: new THREE.Color(L.snowColor), out: new THREE.Color(), tmp: new THREE.Color(),
    });
    // Grass: darker in hollows, lighter on rises, with yellowed dry patches.
    const shade = Math.min(1, Math.max(0, 0.45 + (fbm(x * 0.08, z * 0.08) - 0.5) * 1.3 + h * 0.04));
    c.out.copy(c.dark).lerp(c.light, shade);
    c.out.lerp(c.dry, smoothstep(0.55, 0.78, fbm(x * 0.025 + 40, z * 0.025 - 11)) * 0.7);
    // Bare rock: on steep slopes, around the lip of the chasm, and in patches.
    const steep = smoothstep(0.86, 0.72, up);
    const lip = 1 - smoothstep(w.abyssRadius + 1, w.abyssRadius + 7, Math.hypot(x, z));
    const patchFrom = 0.7 - L.rockiness * 0.35; // rockiness 0.35 → about 15% of the plain is rock
    const patch = smoothstep(patchFrom, patchFrom + 0.06, fbm(x * 0.05 + 17, z * 0.05 + 5));
    const rock = Math.max(steep, lip, patch);
    // Snow on the high peaks (not on the steepest faces); it covers the rock.
    const snow = smoothstep(L.snowHeight, L.snowHeight + 8, h + (fbm(x * 0.05, z * 0.05) - 0.5) * 10)
      * smoothstep(0.55, 0.75, up);
    c.out.lerp(c.snow, snow);
    return { color: c.out, rock: rock * (1 - snow) };
  }

  // A small, seamlessly repeating pattern of bumps and grit, stored as a
  // "normal map" (each pixel's color says which way the surface tilts).
  // The lighting then makes the flat ground look rough without any extra
  // triangles. Made once from noise; costs one texture lookup per pixel.
  _makeDetailNormals() {
    const L = CONFIG.landscape;
    const size = 256;
    // Noise that wraps around at the edges (so the tiles join without seams).
    const wrapNoise = (x, y, period) => {
      const ix = Math.floor(x), iy = Math.floor(y);
      const fx = x - ix, fy = y - iy;
      const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
      const h = (i, j) => hash2(((i % period) + period) % period, ((j % period) + period) % period);
      const a = h(ix, iy), b = h(ix + 1, iy), c = h(ix, iy + 1), d = h(ix + 1, iy + 1);
      return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
    };
    const height = new Float32Array(size * size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let v = 0, amp = 0.5;
        for (const period of [6, 12, 24, 48]) {
          v += amp * wrapNoise((x / size) * period, (y / size) * period, period);
          amp *= 0.55;
        }
        // Sharp little pebbles on top of the smooth bumps.
        const grit = hash2(x * 1.37, y * 2.11);
        if (grit > 0.93) v += (grit - 0.93) * 3;
        height[y * size + x] = v;
      }
    }
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const g = canvas.getContext('2d');
    const image = g.createImageData(size, size);
    const at = (x, y) => height[((y + size) % size) * size + ((x + size) % size)];
    const steep = 6;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        // The tilt is how fast the height changes left-right and up-down.
        const dx = (at(x + 1, y) - at(x - 1, y)) * steep;
        const dy = (at(x, y + 1) - at(x, y - 1)) * steep;
        const len = Math.hypot(dx, dy, 1);
        const k = (y * size + x) * 4;
        image.data[k] = ((-dx / len) * 0.5 + 0.5) * 255;
        image.data[k + 1] = ((dy / len) * 0.5 + 0.5) * 255;
        image.data[k + 2] = ((1 / len) * 0.5 + 0.5) * 255;
        image.data[k + 3] = 255;
      }
    }
    g.putImageData(image, 0, 0);
    const texture = this._finishTexture(canvas, THREE.NoColorSpace);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(L.detailRepeat, L.detailRepeat);
    return texture;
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

  // The path mask (see _buildGround): red = dirt path (soft at the
  // edges), green = grit, so the paths look trodden, not painted.
  _paintRoads() {
    const L = CONFIG.landscape;
    const { canvas, g, size, perUnit } = this._makeCanvas();
    g.fillStyle = 'rgb(0,128,0)';
    g.fillRect(0, 0, size, size);

    // Grit: thousands of tiny light and dark specks (green channel only).
    for (let i = 0; i < 9000; i++) {
      g.fillStyle = `rgb(0,${Math.floor(this.random() * 255)},0)`;
      g.fillRect(this.random() * size, this.random() * size, 1 + this.random() * 2, 1 + this.random() * 2);
    }

    // The paths, drawn in red ON TOP of the grit ("lighter" adds the
    // colors, so the green grit stays). A wide faint stroke makes the
    // grassy, worn edge; the narrower ones make the trodden middle.
    g.globalCompositeOperation = 'lighter';
    g.lineCap = g.lineJoin = 'round';
    const stroke = (pts, width, red) => {
      g.strokeStyle = `rgb(${red},0,0)`;
      g.lineWidth = width * perUnit;
      g.beginPath();
      pts.forEach(([x, z], i) => {
        const [px, py] = this._toPixel(x, z, size);
        if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
      });
      g.stroke();
    };
    for (const road of this.roads) {
      stroke(road, L.roadWidth * 1.5, 70);
      stroke(road, L.roadWidth, 110);
      stroke(road, L.roadWidth * 0.6, 90);
    }
    g.globalCompositeOperation = 'source-over';
    return this._finishTexture(canvas, THREE.NoColorSpace);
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
          kind: 'obelisk', x, z, w: 0.8 + rand() * 0.4, h: toppled ? h * 0.6 : h, d: 0.8 + rand() * 0.4,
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
        ? { kind: 'wall', x, z, w: 3 + rand() * 6, h: 0.8 + rand() * 2.5, d: 0.6 + rand() * 0.4, rotY: rand() * Math.PI, tilt: (rand() - 0.5) * 0.2, sink: 0.4 }
        : { kind: 'block', x, z, w: 1 + rand() * 2, h: 1 + rand() * 1.5, d: 1 + rand() * 2, rotY: rand() * Math.PI, tilt: (rand() - 0.5) * 0.6, sink: 0.3 });
    }

    // One instanced mesh per shape (obelisks, walls, blocks), each stone
    // a slightly different shade.
    const material = addRockSurface(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 }),
      { scale: CONFIG.rockSurface.boulderScale, bump: 0.8 });
    const shapes = { obelisk: obeliskShape(), wall: brokenWallShape(), block: fallenBlockShape() };
    const base = new THREE.Color(L.ruinColor);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    const col = new THREE.Color();
    for (const [kind, shape] of Object.entries(shapes)) {
      const mine = items.filter((it) => it.kind === kind);
      if (mine.length === 0) { shape.dispose(); continue; }
      const mesh = new THREE.InstancedMesh(shape, material, mine.length);
      mine.forEach((it, i) => {
        e.set(it.tilt, it.rotY, 0, 'YXZ');
        q.setFromEuler(e);
        // A toppled obelisk lies on the ground; a standing one sinks a little in.
        const lying = Math.abs(it.tilt) > 1;
        const y = this.height(it.x, it.z) + (lying ? it.d * 0.5 - 0.1 : it.h * (0.5 - it.sink * 0.1));
        p.set(it.x, y, it.z);
        s.set(it.w, it.h, it.d);
        mesh.setMatrixAt(i, m.compose(p, q, s));
        mesh.setColorAt(i, col.copy(base).multiplyScalar(0.8 + rand() * 0.4));
        // Contact shadows: a row of dark spots along its length.
        const along = kind === 'wall' ? it.w : lying ? it.h : 0;
        const dirX = kind === 'wall' ? Math.cos(it.rotY) : Math.sin(it.rotY);
        const dirZ = kind === 'wall' ? -Math.sin(it.rotY) : Math.cos(it.rotY);
        const spots = Math.max(1, Math.ceil(along / 1.5));
        for (let k = 0; k < spots; k++) {
          const t = spots === 1 ? 0 : (k / (spots - 1) - 0.5) * along * 0.9;
          this.occluders.push({ x: it.x + dirX * t, z: it.z + dirZ * t, r: Math.max(it.d, along ? 0 : it.w) * 0.6 + 0.3 });
        }
      });
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
    }
  }

  // ---------- Boulders ----------
  // Hundreds of stones half sunk into the plains, in one instanced mesh:
  // single stones, and clusters of big ones (rocky outcrops).
  _buildBoulders() {
    const L = CONFIG.landscape;
    const w = CONFIG.world;
    const rand = this.random;
    const mesh = new THREE.InstancedMesh(
      boulderShape(),
      addRockSurface(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.96, flatShading: true }),
        { scale: CONFIG.rockSurface.boulderScale }),
      L.boulderCount
    );
    const base = new THREE.Color(L.boulderColor);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    const p = new THREE.Vector3(), s = new THREE.Vector3(), col = new THREE.Color();
    let placed = 0;
    const put = (x, z, size) => {
      if (placed >= L.boulderCount || this._nearCity(x, z, 2) || Math.hypot(x, z) < w.abyssRadius + 0.5) return;
      e.set((rand() - 0.5) * 0.6, rand() * Math.PI * 2, (rand() - 0.5) * 0.6);
      q.setFromEuler(e);
      p.set(x, this.height(x, z) + size * 0.1, z);
      s.set(size * (0.8 + rand() * 0.5), size * (0.6 + rand() * 0.5), size * (0.8 + rand() * 0.5));
      mesh.setMatrixAt(placed, m.compose(p, q, s));
      mesh.setColorAt(placed, col.copy(base).multiplyScalar(0.75 + rand() * 0.5));
      this.occluders.push({ x, z, r: size * 0.5 });
      placed++;
    };
    for (let tries = 0; placed < L.boulderCount && tries < L.boulderCount * 10; tries++) {
      const a = rand() * Math.PI * 2;
      // More of them close in, where the camera looks.
      const r = w.abyssRadius + 1 + Math.pow(rand(), 1.6) * 120;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (rand() < 0.18) {
        // An outcrop: a few big stones leaning together, small ones around.
        const n = 3 + Math.floor(rand() * 4);
        for (let k = 0; k < n; k++) {
          const big = k < 2;
          put(x + (rand() - 0.5) * (big ? 2.5 : 6), z + (rand() - 0.5) * (big ? 2.5 : 6),
            big ? 1.8 + rand() * 2 : 0.4 + rand() * 0.8);
        }
      } else {
        put(x, z, rand() < 0.1 ? 1.2 + rand() * 1.2 : 0.25 + rand() * 0.7);
      }
    }
    mesh.count = placed;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  // ---------- Contact shadows ----------
  // Darkens the ground right around everything that stands on it, so stones
  // and ruins sit IN the grass instead of floating above it. Baked once
  // into the ground's colors, so it is free while playing (and still there
  // on LOW quality, where the real shadows are off).
  _bakeContactShadows() {
    const L = CONFIG.landscape;
    const w = CONFIG.world;
    const geometry = this.ground.geometry;
    const color = geometry.attributes.color;
    const pos = geometry.attributes.position;
    const segments = L.groundSegments;
    const cols = segments + 1;
    const fineRings = this.groundRings.filter((r) => r < L.groundFineUntil).length;
    const darken = (k, amount) => {
      color.setXYZ(k, color.getX(k) * amount, color.getY(k) * amount, color.getZ(k) * amount);
    };
    for (const o of this.occluders) {
      const reach = o.r * 1.8 + 0.6;
      const rc = Math.hypot(o.x, o.z);
      if (rc + reach >= L.groundFineUntil) continue; // only the fine part of the ground
      // The rings and corners close to this spot (the ground is a polar grid).
      const j0 = Math.max(0, Math.floor((rc - reach - w.abyssRadius) / L.groundFineStep));
      const j1 = Math.min(fineRings - 1, Math.ceil((rc + reach - w.abyssRadius) / L.groundFineStep));
      const ac = Math.atan2(o.z, o.x);
      const spread = reach / Math.max(rc - reach, 1);
      const i0 = Math.floor(((ac - spread) / (Math.PI * 2)) * segments);
      const i1 = Math.ceil(((ac + spread) / (Math.PI * 2)) * segments);
      for (let j = j0; j <= j1; j++) {
        for (let ii = i0; ii <= i1; ii++) {
          const i = ((ii % segments) + segments) % segments;
          const k = j * cols + i;
          const d = Math.hypot(pos.getX(k) - o.x, pos.getZ(k) - o.z);
          if (d >= reach) continue;
          const amount = 1 - 0.5 * (1 - smoothstep(o.r * 0.5, reach, d));
          darken(k, amount);
          if (i === 0) darken(j * cols + segments, amount); // the seam corner (same spot)
        }
      }
    }
    color.needsUpdate = true;
  }

  // ---------- Grass ----------
  // Thousands of grass tufts in ONE instanced mesh. They sway in the wind
  // (moved in the shader, so it costs nothing on the main processor),
  // take their color from the ground beneath them, and avoid paths, rock
  // and the cities. LOW quality draws fewer of them (see setQuality).
  _buildGrass() {
    const L = CONFIG.landscape;
    const w = CONFIG.world;
    const rand = this.random;
    this.grassUniforms = { uTime: { value: 0 }, uWind: { value: L.windStrength } };
    const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, side: THREE.DoubleSide });
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.grassUniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          uniform float uTime;
          uniform float uWind;
          attribute float aTip;
          varying float vTip;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vTip = aTip;
          #ifdef USE_INSTANCING
            vec3 root = instanceMatrix[3].xyz;
          #else
            vec3 root = vec3(0.0);
          #endif
          // Gusts roll across the plain (the phase follows the position).
          float gust = sin(uTime * 1.3 + root.x * 0.09 + root.z * 0.06)
                     + 0.4 * sin(uTime * 3.1 + root.x * 0.5 + root.z * 0.3);
          float bend = uWind * aTip * aTip;
          transformed.x += gust * bend;
          transformed.z += gust * bend * 0.5;`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vTip;')
        .replace('#include <color_fragment>', `#include <color_fragment>
          diffuseColor.rgb *= mix(0.5, 1.2, vTip); // darker at the roots, sunlit tips`);
    };
    material.customProgramCacheKey = () => 'titan-grass';

    const mesh = new THREE.InstancedMesh(grassTuftShape(), material, L.grassCount);
    const ring = Math.hypot(this.cityCenters[0].x, this.cityCenters[0].z);
    const maxR = ring + L.grassRange;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0), col = new THREE.Color();
    // Road points, to keep the paths clear.
    const roadPts = this.roads.flat();
    const roadClear = (L.roadWidth * 0.45) ** 2;
    let placed = 0;
    for (let tries = 0; placed < L.grassCount && tries < L.grassCount * 4; tries++) {
      const a = rand() * Math.PI * 2;
      // Evenly spread over the area, from the chasm's lip to maxR.
      const r0 = w.abyssRadius + 2;
      const r = Math.sqrt(r0 * r0 + rand() * (maxR * maxR - r0 * r0));
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (this._nearCity(x, z, 1.5)) continue;
      // How flat is it here? (From the height a little to each side.)
      const h = this.height(x, z);
      const dx = this.height(x + 0.5, z) - this.height(x - 0.5, z);
      const dz = this.height(x, z + 0.5) - this.height(x, z - 0.5);
      const flatness = 1 / Math.hypot(dx, 1, dz);
      const look = this._groundLook(x, z, h, flatness);
      if (look.rock > 0.45 + rand() * 0.3) continue;
      let onRoad = false;
      for (const [rx, rz] of roadPts) {
        if ((rx - x) ** 2 + (rz - z) ** 2 < roadClear) { onRoad = true; break; }
      }
      if (onRoad) continue;
      const size = L.grassHeight * (0.55 + rand() * 0.9);
      q.setFromAxisAngle(up, rand() * Math.PI * 2);
      p.set(x, h - 0.05, z);
      s.set(size * (0.8 + rand() * 0.6), size, size * (0.8 + rand() * 0.6));
      mesh.setMatrixAt(placed, m.compose(p, q, s));
      mesh.setColorAt(placed, col.copy(look.color).multiplyScalar(1.05 + rand() * 0.25));
      placed++;
    }
    this.grassPlaced = placed;
    mesh.count = placed;
    mesh.frustumCulled = false; // the tufts are spread everywhere
    mesh.receiveShadow = true;
    this.grass = mesh;
    this.group.add(mesh);
  }

  // LOW quality draws fewer grass tufts (they were scattered in random
  // order, so the first N are still spread evenly over the land).
  setQuality(level) {
    const L = CONFIG.landscape;
    const wanted = level === 'low' ? L.grassCountLow : L.grassCount;
    this.grass.count = Math.min(this.grassPlaced, wanted);
  }

  // Called every frame: the grass sways.
  update(time) {
    this.grassUniforms.uTime.value = time;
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
