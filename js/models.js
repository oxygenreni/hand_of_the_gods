// =============================================================
// models.js — the detailed shapes of the world, built from code.
//
// Every shape here is made ONCE and then drawn many times with
// "instancing" (one draw call for all buildings of a kind), so the
// extra detail costs very little. Shapes are made of simple pieces
// (boxes, cylinders, cones) glued together into one geometry.
//
// Building shapes are "unit sized": a 1 × 1 footprint and 1 high,
// with the base at y = 0. city.js stretches them to each building's
// own width, depth and height.
//
// Each building piece also says whether it may show windows
// (`aWin` = 1) or is plain trim: ledges, pillars, roofs (`aWin` = 0).
// =============================================================

import * as THREE from 'three';

// ---------- Gluing pieces together ----------

// Prepares one piece: moves / turns / stretches it, and tags every
// corner with `win` (1 = may show windows, 0 = trim).
// Options: x, y, z (where), ry (turn around the vertical), win.
function piece(geometry, { x = 0, y = 0, z = 0, ry = 0, win = 0 } = {}) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  if (ry) g.rotateY(ry);
  g.translate(x, y, z);
  const count = g.attributes.position.count;
  g.setAttribute('aWin', new THREE.BufferAttribute(new Float32Array(count).fill(win), 1));
  return g;
}

// Glues prepared pieces into one geometry (positions, normals, aWin).
export function merge(pieces) {
  let total = 0;
  for (const p of pieces) total += p.attributes.position.count;
  const position = new Float32Array(total * 3);
  const normal = new Float32Array(total * 3);
  const win = new Float32Array(total);
  let offset = 0;
  for (const p of pieces) {
    const n = p.attributes.position.count;
    position.set(p.attributes.position.array, offset * 3);
    normal.set(p.attributes.normal.array, offset * 3);
    if (p.attributes.aWin) win.set(p.attributes.aWin.array, offset);
    offset += n;
    p.dispose();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  g.setAttribute('aWin', new THREE.BufferAttribute(win, 1));
  g.computeBoundingSphere();
  return g;
}

// A box whose BASE sits at height y0 (easier to stack than centered boxes).
function box(w, h, d, { x = 0, y0 = 0, z = 0, ry = 0, win = 0 } = {}) {
  return piece(new THREE.BoxGeometry(w, h, d), { x, y: y0 + h / 2, z, ry, win });
}
// A cylinder / cone whose base sits at y0. `sides` = 4 gives a square.
function cyl(rTop, rBottom, h, sides, { x = 0, y0 = 0, z = 0, ry = 0, win = 0 } = {}) {
  return piece(new THREE.CylinderGeometry(rTop, rBottom, h, sides), { x, y: y0 + h / 2, z, ry, win });
}

// The same small hash as the terrain: a repeatable "random" number for a point.
function hash3(x, y, z) {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
}

// Pushes every corner of a shape in or out a little, so it looks like
// rough, split stone. Corners at the same spot move the same way, so the
// surface stays closed. Then the faces get sharp "faceted" shading.
export function roughen(geometry, amount, seed = 0, flatten = 1) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  const pos = g.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    // Two layers of bumps: large lumps and small chips.
    const k = 1
      + amount * (hash3(v.x * 2.1 + seed, v.y * 2.1, v.z * 2.1 - seed) - 0.5)
      + amount * 0.45 * (hash3(v.x * 6.3 - seed, v.y * 6.3 + seed, v.z * 6.3) - 0.5);
    v.multiplyScalar(k);
    v.y *= flatten;
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals(); // non-indexed → each face keeps its own sharp normal
  return g;
}

// ---------- City buildings (unit sized, base at y = 0) ----------

// BLOCK, kind A: a stepped ziggurat — three tiers with ledges between them.
function blockStepped() {
  return merge([
    box(1.04, 0.05, 1.04),                          // plinth
    box(1, 0.55, 1, { y0: 0.05, win: 1 }),          // ground tier
    box(1.05, 0.03, 1.05, { y0: 0.6 }),             // ledge
    box(0.76, 0.25, 0.76, { y0: 0.63, win: 1 }),    // middle tier
    box(0.8, 0.025, 0.8, { y0: 0.88 }),             // ledge
    box(0.48, 0.095, 0.48, { y0: 0.905 }),          // roof house
  ]);
}

// BLOCK, kind B: a hall held up by heavy corner piers and wall buttresses,
// with a low parapet around the flat roof.
function blockButtressed() {
  const parts = [
    box(1.02, 0.04, 1.02),                          // plinth
    box(0.86, 0.9, 0.86, { y0: 0.04, win: 1 }),     // walls
    box(0.86, 0.02, 0.86, { y0: 0.94 }),            // roof
  ];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    parts.push(box(0.18, 1, 0.18, { x: sx * 0.43, z: sz * 0.43 }));            // corner piers
  }
  for (const [x, z] of [[0.45, 0], [-0.45, 0], [0, 0.45], [0, -0.45]]) {
    parts.push(cyl(0.035, 0.075, 0.7, 4, { x, z, ry: Math.PI / 4 }));          // sloped buttresses
  }
  // Parapet: four thin walls around the roof edge.
  parts.push(box(0.86, 0.05, 0.05, { y0: 0.95, z: 0.405 }), box(0.86, 0.05, 0.05, { y0: 0.95, z: -0.405 }));
  parts.push(box(0.05, 0.05, 0.86, { y0: 0.95, x: 0.405 }), box(0.05, 0.05, 0.86, { y0: 0.95, x: -0.405 }));
  return merge(parts);
}

// BLOCK, kind C: brutalist slab — a recessed ground floor, a heavy
// cantilevered top floor and a little machine house on the roof.
function blockBrutalist() {
  return merge([
    box(0.86, 0.14, 0.86, { win: 1 }),              // recessed ground floor
    box(1, 0.58, 1, { y0: 0.14, win: 1 }),          // main body
    box(1.03, 0.03, 1.03, { y0: 0.72 }),            // band
    box(1.08, 0.2, 0.94, { y0: 0.75, x: 0.02, win: 1 }), // overhanging top floor
    box(0.3, 0.05, 0.4, { y0: 0.95, x: -0.2 }),     // roof machine house
  ]);
}

// TOWER body (its pointed cap is a separate shape): a shaft with corner
// piers, two stone bands and a cornice.
function towerBody() {
  const parts = [
    box(1.06, 0.04, 1.06),                          // plinth
    box(0.9, 0.93, 0.9, { y0: 0.04, win: 1 }),      // shaft
    box(0.97, 0.025, 0.97, { y0: 0.36 }),           // lower band
    box(0.97, 0.025, 0.97, { y0: 0.7 }),            // upper band
    box(1.0, 0.03, 1.0, { y0: 0.97 }),              // cornice
  ];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    parts.push(box(0.15, 0.97, 0.15, { x: sx * 0.45, z: sz * 0.45 }));         // corner piers
  }
  return merge(parts);
}

// TOWER cap: an overhanging slab, a four-sided pyramid and a needle.
function towerCap() {
  return merge([
    box(1.05, 0.08, 1.05),
    cyl(0, 0.71, 0.78, 4, { y0: 0.08, ry: Math.PI / 4 }),
    cyl(0.01, 0.07, 0.22, 4, { y0: 0.82, ry: Math.PI / 4 }),
  ]);
}

// SPIRE: a six-sided base hall, a drum, then a tall ribbed cone,
// with six little pinnacles around its foot.
function spire() {
  const parts = [
    cyl(0.5, 0.53, 0.22, 6, { win: 1 }),            // base hall
    cyl(0.55, 0.55, 0.025, 6, { y0: 0.22 }),        // band
    cyl(0.4, 0.43, 0.2, 6, { y0: 0.245, win: 1 }),  // drum
    cyl(0.44, 0.44, 0.02, 6, { y0: 0.445 }),        // band
    cyl(0.03, 0.4, 0.5, 6, { y0: 0.465 }),          // cone
    cyl(0.12, 0.12, 0.02, 6, { y0: 0.78 }),         // ring high on the cone
    cyl(0, 0.02, 0.06, 4, { y0: 0.965 }),           // tip
  ];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
    parts.push(cyl(0, 0.05, 0.16, 4, { x: Math.cos(a) * 0.45, z: Math.sin(a) * 0.45, y0: 0.245 }));
  }
  return merge(parts);
}

// RUBBLE: a heap of broken stone chunks (about 0.5 high, 1 wide).
function rubbleHeap() {
  const chunks = [
    [0, 0.12, 0, 0.32], [0.28, 0.07, 0.12, 0.2], [-0.25, 0.06, 0.18, 0.18],
    [0.08, 0.06, -0.3, 0.2], [-0.2, 0.05, -0.2, 0.16], [0.3, 0.04, -0.22, 0.13],
    [0.05, 0.28, 0.05, 0.17],
  ];
  return merge(chunks.map(([x, y, z, r], i) => {
    const g = roughen(new THREE.IcosahedronGeometry(r, 0), 0.5, i * 3.7, 0.7);
    return piece(g, { x, y, z, ry: i * 1.3 });
  }));
}

// All the building shapes, made once and shared by every city.
let buildingShapes = null;
export function getBuildingShapes() {
  if (!buildingShapes) {
    buildingShapes = {
      blocks: [blockStepped(), blockButtressed(), blockBrutalist()],
      towerBody: towerBody(),
      towerCap: towerCap(),
      spire: spire(),
      rubble: rubbleHeap(),
    };
  }
  return buildingShapes;
}

// ---------- The land between the cities (centered on the origin) ----------

// An obelisk: a tapering square shaft with a small pyramid on top,
// standing on a plinth. Unit sized, centered (so it can lie toppled).
export function obeliskShape() {
  return merge([
    box(1.3, 0.06, 1.3),
    cyl(0.5, 0.71, 0.84, 4, { y0: 0.06, ry: Math.PI / 4 }),
    cyl(0, 0.5, 0.1, 4, { y0: 0.9, ry: Math.PI / 4 }),
  ]).translate(0, -0.5, 0);
}

// A broken wall: masonry of uneven height with a jagged top.
export function brokenWallShape() {
  const heights = [0.95, 1, 0.8, 0.55, 0.7, 0.4, 0.25];
  const n = heights.length;
  const parts = heights.map((h, i) =>
    box(1 / n + 0.002, h, i % 2 ? 0.95 : 1, { x: -0.5 + (i + 0.5) / n }));
  parts.push(box(0.36, 0.05, 1.12, { x: -0.32, y0: 0.95 }));           // a bit of coping left on top
  return merge(parts).translate(0, -0.5, 0);
}

// A fallen block of rough-hewn stone.
export function fallenBlockShape() {
  return piece(roughen(new THREE.BoxGeometry(1, 1, 1, 2, 2, 2), 0.18, 4.2));
}

// A boulder (small stones scattered on the plains).
export function boulderShape() {
  return piece(roughen(new THREE.IcosahedronGeometry(0.5, 1), 0.45, 1.9, 0.65));
}

// A grass tuft: five thin blades leaning outward, each made of three
// triangles. Every corner points its normal straight UP, so the tuft is
// lit just like the ground it grows from. `aTip` (0 at the root, 1 at
// the tip) tells the shader how far each corner sways in the wind.
export function grassTuftShape() {
  const blades = [[0.0, 1.0, 0.18], [1.3, 0.8, 0.3], [2.5, 0.92, 0.22], [3.8, 0.7, 0.34], [5.0, 0.85, 0.26]];
  const position = [], tip = [];
  for (const [angle, height, lean] of blades) {
    const dx = Math.cos(angle), dz = Math.sin(angle);   // the way it leans
    const sx = -dz, sz = dx;                            // across the blade
    const corner = (across, up, out) => [sx * across + dx * out, up, sz * across + dz * out];
    const bl = corner(-0.05, 0, 0), br = corner(0.05, 0, 0);
    const ml = corner(-0.035, height * 0.5, lean * 0.35), mr = corner(0.035, height * 0.5, lean * 0.35);
    const top = corner(0, height, lean);
    for (const [v, t] of [[bl, 0], [br, 0], [mr, 0.5], [bl, 0], [mr, 0.5], [ml, 0.5], [ml, 0.5], [mr, 0.5], [top, 1]]) {
      position.push(...v);
      tip.push(t * height);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  const normal = new Float32Array(position.length);
  for (let i = 1; i < normal.length; i += 3) normal[i] = 1;
  g.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  g.setAttribute('aTip', new THREE.Float32BufferAttribute(tip, 1));
  return g;
}

// ---------- Inhabitants ----------

// A tiny robed worshipper: a robe, shoulders and a hooded head.
export function personShape() {
  return merge([
    cyl(0.055, 0.12, 0.27, 6),                      // robe
    cyl(0.07, 0.06, 0.05, 6, { y0: 0.25 }),         // shoulders
    piece(new THREE.SphereGeometry(0.06, 6, 4), { y: 0.345 }), // head
  ]);
}

// ---------- The ground ----------

// A ring-shaped grid for the ground: fine near the cities, where you look,
// and coarser far away, where nobody can tell. `rings` is a list of radii.
// Texture coordinates match the painted canvases (see landscape.js _toPixel).
export function groundGrid(rings, segments, outerRadius) {
  const cols = segments + 1;
  const position = new Float32Array(rings.length * cols * 3);
  const uv = new Float32Array(rings.length * cols * 2);
  rings.forEach((r, j) => {
    for (let i = 0; i < cols; i++) {
      const a = (i / segments) * Math.PI * 2;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const k = j * cols + i;
      position.set([x, 0, z], k * 3);
      uv.set([(x / outerRadius + 1) / 2, (1 - z / outerRadius) / 2], k * 2);
    }
  });
  const index = [];
  for (let j = 0; j < rings.length - 1; j++) {
    for (let i = 0; i < segments; i++) {
      const a = j * cols + i, b = a + 1, c = a + cols, d = c + 1;
      index.push(a, b, c, b, d, c); // wound so the faces point UP
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(position, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(index);
  return g;
}
