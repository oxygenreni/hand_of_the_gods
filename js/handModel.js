// =============================================================
// handModel.js — the sculpted titan hand from Blender (a .glb file).
//
// The model arrives as a plain, unrigged mesh. This file:
//   1. loads it,
//   2. gives it an invisible skeleton (one "bone" per finger segment),
//      placed inside the mesh at the joint positions listed below,
//   3. works out automatically how strongly each bone pulls on each
//      vertex of the skin ("skin weights"),
//   4. builds a stone-and-glowing-cracks material entirely in code
//      (no textures needed),
//   5. each frame, bends the skeleton to match the 21 hand landmarks.
//
// If the file is missing or fails to load, the game simply keeps the
// older hand made of spheres (titanHand.js handles that).
// =============================================================

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { CONFIG } from '../shared/config.js';

// ---------- Where the joints are INSIDE the model ----------
// Measured from the user's hand model (assets/Hand.glb), in the model's own (Blender export)
// coordinates: fingers point toward -x, the thumb is on +z, the back
// of the hand faces +y. Numbers follow the MediaPipe landmark order:
//   0 wrist · 1–4 thumb · 5–8 index · 9–12 middle · 13–16 ring · 17–20 pinky
// (base knuckle → middle joints → fingertip). If the model changes,
// these may need nudging.
const REST_POINTS = [
  [0.6, 0.3, 0.2],                                        // 0 wrist
  [-0.6, 0.1, 1.6], [-2.0, 0.0, 2.45], [-3.1, -0.05, 2.65], [-3.85, -0.1, 2.75], // thumb
  [-3.3, 0.4, 1.5], [-4.7, 0.25, 1.75], [-5.6, 0.1, 1.95], [-6.35, 0.0, 2.07],   // index
  [-3.4, 0.55, 0.45], [-5.15, 0.3, 0.57], [-6.4, 0.18, 0.66], [-7.3, 0.08, 0.76], // middle
  [-3.4, 0.55, -0.45], [-5.0, 0.38, -0.5], [-6.2, 0.12, -0.53], [-7.05, 0.0, -0.58], // ring
  [-3.2, 0.45, -1.4], [-4.4, 0.33, -1.5], [-5.25, 0.2, -1.56], [-5.85, 0.12, -1.52], // pinky
];

// The skeleton. Bone 0 is the whole palm (it stays rigid); every other
// bone is one finger segment from landmark `a` to landmark `b`.
// `chain` groups the bones of one finger (0 = palm, 1 = thumb, ...).
const BONES = [
  { a: 0, b: 9, chain: 0 },                                              // palm
  { a: 1, b: 2, chain: 1 }, { a: 2, b: 3, chain: 1 }, { a: 3, b: 4, chain: 1 },   // thumb
  { a: 5, b: 6, chain: 2 }, { a: 6, b: 7, chain: 2 }, { a: 7, b: 8, chain: 2 },   // index
  { a: 9, b: 10, chain: 3 }, { a: 10, b: 11, chain: 3 }, { a: 11, b: 12, chain: 3 }, // middle
  { a: 13, b: 14, chain: 4 }, { a: 14, b: 15, chain: 4 }, { a: 15, b: 16, chain: 4 }, // ring
  { a: 17, b: 18, chain: 5 }, { a: 18, b: 19, chain: 5 }, { a: 19, b: 20, chain: 5 }, // pinky
];
// The palm is not a single line, so its "distance" is measured to
// several lines across it.
const PALM_LINES = [[0, 5], [0, 9], [0, 13], [0, 17], [5, 9], [9, 13], [13, 17], [0, 1]];
const PALM_IDS = [0, 5, 9, 13, 17];
// The first bone of each finger (they blend into the palm at the knuckles).
const FIRST_BONES = BONES.map((b, i) => i).filter((i) => i > 0 && BONES[i - 1].chain !== BONES[i].chain);

// ---------- Small vector helpers (plain arrays, used once at load) ----------
const sub = (p, q) => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];

// Distance from point p to the line segment a–b.
function distToSegment(p, a, b) {
  const ab = sub(b, a);
  const t = Math.min(1, Math.max(0, dot(sub(p, a), ab) / (dot(ab, ab) || 1e-9)));
  const dx = p[0] - (a[0] + ab[0] * t);
  const dy = p[1] - (a[1] + ab[1] * t);
  const dz = p[2] - (a[2] + ab[2] * t);
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

// The model's axes → the hand's axes used in titanHand.js
// (x = right, y = up from the back of the hand, z = toward the wrist).
// Model fingers point -x and its thumb is on +z, so:
//   hand x = -model z,  hand y = model y,  hand z = model x.
function modelToHand([x, y, z]) {
  return [-z, y, x];
}

// ---------- Loading + preparing (done once, shared by every hand) ----------

let loading = null;

// Returns a promise of { geometry, restPoints } (in hand space), or null
// if the model could not be loaded.
export function loadHandModel() {
  if (!loading) {
    loading = new GLTFLoader().loadAsync(CONFIG.hand.model.url)
      .then((gltf) => prepare(gltf))
      .catch((err) => {
        console.warn('Hand model could not be loaded, using the classic hand instead.', err);
        return null;
      });
  }
  return loading;
}

function prepare(gltf) {
  // Take the mesh named in the config (as it's called in Blender's
  // Outliner), or the first mesh in the file if no name is given.
  const wanted = CONFIG.hand.model.meshName;
  let source = null;
  let first = null;
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    if (!first) first = o;
    if (wanted && !source && o.name === wanted) source = o;
  });
  if (!source) {
    if (wanted && first) console.warn(`No mesh called "${wanted}" in the hand model, using "${first.name}" instead.`);
    source = first;
  }
  if (!source) throw new Error('No mesh found in the hand model file.');
  source.updateWorldMatrix(true, false);
  const geometry = source.geometry.clone();
  geometry.applyMatrix4(source.matrixWorld); // bake any Blender object transform

  // 1. Turn the model's axes into the hand's axes and scale it so the
  //    wrist → middle-knuckle distance equals CONFIG.hand.size, exactly
  //    like the landmark hand. Center it on the palm like titanHand.js.
  let rest = REST_POINTS.map(modelToHand);
  const palmLen = Math.hypot(...sub(rest[9], rest[0]));
  const s = CONFIG.hand.size / palmLen;
  const center = [0, 0, 0];
  for (const i of PALM_IDS) for (let k = 0; k < 3; k++) center[k] += rest[i][k] / PALM_IDS.length;
  rest = rest.map((p) => [(p[0] - center[0]) * s, (p[1] - center[1]) * s, (p[2] - center[2]) * s]);

  const m = new THREE.Matrix4().set(
    0, 0, -1, 0,
    0, 1, 0, 0,
    1, 0, 0, 0,
    0, 0, 0, 1,
  );
  geometry.applyMatrix4(m);
  geometry.translate(-center[0], -center[1], -center[2]);
  geometry.scale(s, s, s);

  // 2. Skin weights: each vertex is pulled by the bones closest to it.
  computeSkinWeights(geometry, rest);

  return { geometry, restPoints: rest };
}

// For every vertex, find the nearest bones and weigh them by
// 1 / distance^sharpness (closer = much stronger pull). A vertex only
// listens to bones of ITS OWN finger plus the palm, so neighbouring
// fingers never drag each other along.
function computeSkinWeights(geometry, rest) {
  const sharp = CONFIG.hand.model.weightSharpness;
  const pos = geometry.attributes.position;
  const n = pos.count;
  const skinIndex = new Uint16Array(n * 4);
  const skinWeight = new Float32Array(n * 4);
  const dist = new Float32Array(BONES.length);
  const p = [0, 0, 0];

  for (let v = 0; v < n; v++) {
    p[0] = pos.getX(v); p[1] = pos.getY(v); p[2] = pos.getZ(v);

    // Distance to every bone.
    let nearest = 0;
    for (let i = 0; i < BONES.length; i++) {
      if (i === 0) {
        let d = Infinity;
        for (const [a, b] of PALM_LINES) d = Math.min(d, distToSegment(p, rest[a], rest[b]));
        dist[0] = d;
      } else {
        dist[i] = distToSegment(p, rest[BONES[i].a], rest[BONES[i].b]);
      }
      if (dist[i] < dist[nearest]) nearest = i;
    }

    // Which bones may move this vertex?
    const chain = BONES[nearest].chain;
    const allowed = [];
    for (let i = 0; i < BONES.length; i++) {
      if (i === 0 || BONES[i].chain === chain || (chain === 0 && FIRST_BONES.includes(i))) allowed.push(i);
    }

    // Weigh them, keep the strongest four, make them add up to 1.
    const list = allowed
      .map((i) => ({ i, w: 1 / (Math.pow(dist[i], sharp) + 1e-6) }))
      .sort((x, y) => y.w - x.w)
      .slice(0, 4);
    const total = list.reduce((sum, e) => sum + e.w, 0);
    list.forEach((e, k) => {
      skinIndex[v * 4 + k] = e.i;
      skinWeight[v * 4 + k] = e.w / total;
    });
  }
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndex, 4));
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeight, 4));
}

// ---------- Bone frames ----------
// A bone's "frame" is its position plus three directions: along the
// bone, and two across it. Comparing a bone's frame in the rest pose
// with its frame now tells the skin how to move.

const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();

// Palm frame from the wrist and the knuckles.
function palmFrame(out, P) {
  const across = _z.copy(P[17]).sub(P[5]);          // index → pinky
  const forward = _x.copy(P[9]).sub(P[0]).normalize(); // wrist → middle knuckle
  across.addScaledVector(forward, -across.dot(forward)).normalize();
  const up = _y.crossVectors(across, forward);       // out of the back of the hand
  out.makeBasis(across, up, forward.negate());       // (right-handed)
  out.setPosition(P[0]);
  return out;
}

// Frame of one finger segment starting at `origin`, pointing along `dir`.
// `ref` is a direction that stays roughly across the bone (the palm's
// sideways axis for fingers, the back-of-hand axis for the thumb), so
// the frame never spins around the bone unexpectedly.
function segmentFrame(out, origin, dir, ref, fallback) {
  _x.copy(dir);
  _z.copy(Math.abs(ref.dot(dir)) > 0.95 ? fallback : ref);
  _z.addScaledVector(_x, -_z.dot(_x)).normalize();
  _y.crossVectors(_z, _x);
  out.makeBasis(_x, _y, _z);
  out.setPosition(origin);
  return out;
}

// ---------- The stone + glowing cracks material ----------

const SHADER_NOISE = /* glsl */ `
  varying vec3 vRest;
  uniform float uStoneScale;
  uniform float uCrackScale;
  uniform float uCrackWidth;

  float hash13(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y) * p.z);
  }
  vec3 hash33(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.xxy + p.yxx) * p.zyx);
  }
  float vnoise(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash13(i), hash13(i + vec3(1,0,0)), u.x),
                   mix(hash13(i + vec3(0,1,0)), hash13(i + vec3(1,1,0)), u.x), u.y),
               mix(mix(hash13(i + vec3(0,0,1)), hash13(i + vec3(1,0,1)), u.x),
                   mix(hash13(i + vec3(0,1,1)), hash13(i + vec3(1,1,1)), u.x), u.y), u.z);
  }
  float fbm3(vec3 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 4; i++) { v += a * vnoise(p); p *= 2.02; a *= 0.5; }
    return v;
  }
  // A cheaper, softer version (2 layers instead of 4) for large, smooth
  // shapes where the fine detail would never be seen anyway.
  float fbm2(vec3 p) {
    return 0.667 * vnoise(p) + 0.333 * vnoise(p * 2.02);
  }
  // Distance to the border between the two nearest random cells.
  // Small value = we are right on a crack line.
  float cellEdge(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    float d1 = 8.0, d2 = 8.0;
    for (int x = -1; x <= 1; x++)
    for (int y = -1; y <= 1; y++)
    for (int z = -1; z <= 1; z++) {
      vec3 g = vec3(float(x), float(y), float(z));
      vec3 r = g + hash33(i + g) - f;
      float d = dot(r, r);
      if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) { d2 = d; }
    }
    return sqrt(d2) - sqrt(d1);
  }
`;

function makeHandMaterial(color) {
  const H = CONFIG.hand.model;
  const material = new THREE.MeshStandardMaterial({
    color: H.stoneColor,
    roughness: 0.82,
    metalness: 0.35,
    emissive: new THREE.Color(color),
    emissiveIntensity: CONFIG.hand.crackGlow,
  });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uStoneScale = { value: H.stoneScale };
    shader.uniforms.uCrackScale = { value: H.crackScale };
    shader.uniforms.uCrackWidth = { value: H.crackWidth };

    // Remember each point's position on the UNBENT hand, so the stone
    // pattern sticks to the skin as the fingers move.
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRest;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRest = position;');

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + SHADER_NOISE)
      .replace('#include <color_fragment>', /* glsl */ `
        #include <color_fragment>
        // Weathered stone: blotches of lighter and darker rock.
        float hStone = fbm3(vRest * uStoneScale);
        float hGrain = vnoise(vRest * uStoneScale * 9.0);
        diffuseColor.rgb *= 0.55 + 0.75 * hStone + 0.12 * hGrain;

        // Cracks: cell borders, warped by noise so they wander, and only
        // in some areas so the stone isn't covered in a perfect web.
        vec3 hCp = vRest * uCrackScale + (fbm2(vRest * 0.8) - 0.5) * 1.6;
        float hEdge = cellEdge(hCp);
        float hRegion = smoothstep(0.38, 0.6, fbm2(vRest * 0.35 + 4.0));
        float hWidth = uCrackWidth * (0.5 + hRegion);
        float hCrack = (1.0 - smoothstep(0.0, hWidth, hEdge)) * (0.25 + 0.75 * hRegion);
        float hCrevice = 1.0 - smoothstep(0.0, hWidth * 3.0, hEdge);
        diffuseColor.rgb *= 1.0 - 0.55 * hCrevice;   // dark rim around each crack
      `)
      .replace('#include <roughnessmap_fragment>', /* glsl */ `
        #include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor * (0.75 + 0.5 * hStone), 0.0, 1.0);
      `)
      .replace('#include <emissivemap_fragment>', /* glsl */ `
        #include <emissivemap_fragment>
        totalEmissiveRadiance *= hCrack;           // only the cracks glow
      `);
  };
  return material;
}

// ---------- One posable hand ----------

export class SkinnedHand {
  constructor({ geometry, restPoints }, color) {
    this.material = makeHandMaterial(color);
    this.rest = restPoints.map((p) => new THREE.Vector3(...p));

    // Bones (we set their matrices directly, every frame).
    this.bones = BONES.map(() => {
      const bone = new THREE.Bone();
      bone.matrixAutoUpdate = false;
      return bone;
    });
    this.restFrames = BONES.map(() => new THREE.Matrix4());
    this._buildRestFrames();
    const inverses = this.restFrames.map((m) => m.clone().invert());

    this.mesh = new THREE.SkinnedMesh(geometry, this.material);
    this.mesh.castShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.add(...this.bones);
    this.mesh.bind(new THREE.Skeleton(this.bones, inverses), new THREE.Matrix4());

    // Reusable math objects.
    this._palm = new THREE.Matrix4();
    this._skin = new THREE.Matrix4();
    this._restPalmInv = this.restFrames[0].clone().invert();
    this._joints = Array.from({ length: 21 }, () => new THREE.Vector3());
    this._dir = new THREE.Vector3();
    this._across = new THREE.Vector3();
    this._up = new THREE.Vector3();
  }

  _buildRestFrames() {
    const R = this.rest;
    palmFrame(this.restFrames[0], R);
    const across = new THREE.Vector3().subVectors(R[17], R[5]).normalize();
    const up = new THREE.Vector3(0, 1, 0);
    const dir = new THREE.Vector3();
    BONES.forEach((bone, i) => {
      if (i === 0) return;
      dir.subVectors(R[bone.b], R[bone.a]).normalize();
      const thumb = bone.chain === 1;
      segmentFrame(this.restFrames[i], R[bone.a], dir, thumb ? up : across, thumb ? across : up);
    });
  }

  // `points` = the 21 landmarks already in hand space (see titanHand.js).
  // The palm follows their palm; each finger segment points the way the
  // landmarks point, but keeps the MODEL's own finger lengths.
  pose(points) {
    // Palm: rigid, oriented like the landmark palm.
    palmFrame(this._palm, points);
    this.bones[0].matrix.copy(this._palm);
    this._skin.multiplyMatrices(this._palm, this._restPalmInv); // rest → now, for the palm

    // The palm's current sideways and up directions (for the finger frames).
    this._across.subVectors(points[17], points[5]).normalize();
    this._up.setFromMatrixColumn(this._palm, 1);

    // Each finger starts where the palm carries its rest knuckle.
    BONES.forEach((bone, i) => {
      if (i === 0) return;
      const first = BONES[i - 1].chain !== bone.chain;
      const start = this._joints[bone.a];
      if (first) start.copy(this.rest[bone.a]).applyMatrix4(this._skin);

      this._dir.subVectors(points[bone.b], points[bone.a]);
      if (this._dir.lengthSq() < 1e-10) this._dir.set(0, 0, -1);
      this._dir.normalize();
      const length = this.rest[bone.b].distanceTo(this.rest[bone.a]);
      this._joints[bone.b].copy(start).addScaledVector(this._dir, length);

      const thumb = bone.chain === 1;
      segmentFrame(this.bones[i].matrix, start, this._dir,
        thumb ? this._up : this._across, thumb ? this._across : this._up);
    });
    for (const bone of this.bones) bone.matrixWorldNeedsUpdate = true;
  }

  dispose() {
    // The geometry is shared by every hand, so only the material is freed.
    this.material.dispose();
  }
}
