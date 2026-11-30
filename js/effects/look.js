// =============================================================
// effects/look.js — the colors, shaders and procedural textures
// the effects are made of, plus small builders for the meshes that
// several effects share (the strike column, ground rings, craters).
// Everything is generated in code: no image files.
// =============================================================

import * as THREE from 'three';

// ---------- Colors ----------
// Values above 1 glow (the bloom picks them up).
export const COLORS = {
  CRIMSON: new THREE.Color().setRGB(3.2, 0.25, 0.18),
  GOLD: new THREE.Color().setRGB(2.4, 1.6, 0.55),
  ASH: new THREE.Color(0x8d8580),
  SMOKE: new THREE.Color(0x6a6060),
  DARK_SMOKE: new THREE.Color(0x4a4040),
  ORB_LIGHT: new THREE.Color(0xff2a1a),
  VIOLET: new THREE.Color().setRGB(1.4, 0.5, 2.4),   // the Comet Storm's color
  STORM_LIGHT: new THREE.Color(0xa060ff),
  FLAME: new THREE.Color().setRGB(3, 1.1, 0.25),
  DEEP_FLAME: new THREE.Color().setRGB(2.4, 0.45, 0.1),
  STEAM: new THREE.Color(0xc8c4c0),
  COMET_HEAD: new THREE.Color().setRGB(4, 2.2, 1.2),
  COMET_TAIL: new THREE.Color().setRGB(2.2, 0.8, 1.6),
  NURTURE_LIGHT: new THREE.Color(0xffc46a),
  WHITE_SPARK: new THREE.Color().setRGB(2.5, 2.2, 2),
  HOT_CRATER: new THREE.Color().setRGB(3.2, 1.1, 0.3),     // freshly burnt ground
  COLD_CRATER: new THREE.Color().setRGB(0.03, 0.02, 0.02), // ...once it has cooled
};
export const COLUMN_HEIGHT = 140; // the strike column reaches far into the sky

// ---------- Shaders for the column, dome and nurture beam ----------

export const BEAM_VERTEX = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalV;
  varying vec3 vViewDir;
  void main() {
    vUv = uv;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vNormalV = normalize(normalMatrix * normal);
    vViewDir = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }`;

// Glowing column: brightest in the middle (facing you), fading up and at the edges.
export const BEAM_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vNormalV;
  varying vec3 vViewDir;
  void main() {
    float facing = abs(dot(normalize(vNormalV), normalize(vViewDir)));
    float core = pow(facing, 1.5);
    float vertical = smoothstep(1.0, 0.15, vUv.y);
    float ripple = 0.8 + 0.2 * sin(vUv.y * 40.0 - uTime * 12.0);
    gl_FragColor = vec4(uColor * core * vertical * ripple * uOpacity, 1.0);
  }`;

// Shield dome: bright at the rim, with a hex-ish shimmer and cracks when hit.
export const DOME_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uFlare;
  uniform float uCrack;
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vNormalV;
  varying vec3 vViewDir;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
  }
  void main() {
    float facing = abs(dot(normalize(vNormalV), normalize(vViewDir)));
    float rim = pow(1.0 - facing, 2.2);
    vec2 g = vUv * vec2(48.0, 16.0);
    float cells = smoothstep(0.42, 0.5, abs(fract(g.x + 0.5 * floor(g.y)) - 0.5) + abs(fract(g.y) - 0.5) * 0.6);
    float shimmer = 0.5 + 0.5 * sin(uTime * 2.0 + vUv.y * 30.0);
    float n = noise(vUv * vec2(40.0, 14.0));
    float crack = (1.0 - smoothstep(0.0, 0.04, abs(n - 0.5))) * uCrack;
    float base = rim * 0.9 + cells * 0.12 * shimmer + 0.04;
    vec3 col = uColor * (base * (1.0 + uFlare * 3.0)) + vec3(1.0, 0.9, 0.8) * crack * 2.5;
    gl_FragColor = vec4(col * uOpacity, 1.0);
  }`;

// ---------- Procedural textures (drawn on canvases) ----------

export function radialTexture(inner, outer) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, inner);
  grad.addColorStop(1, outer);
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

// A ragged burn mark: several overlapping soft blobs. White, so the
// material's color decides how hot or cold it looks; the shape is in the alpha.
export function scorchTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  for (let i = 0; i < 14; i++) {
    const a = Math.random() * Math.PI * 2;
    const d = i === 0 ? 0 : 10 + Math.random() * 20;
    const x = 64 + Math.cos(a) * d;
    const y = 64 + Math.sin(a) * d;
    const r = i === 0 ? 40 : 14 + Math.random() * 16;
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, 'rgba(255,255,255,0.55)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
  }
  return new THREE.CanvasTexture(c);
}

// ---------- Shared mesh builders ----------

// The strike's energy column (a tall open cylinder, base at y = 0).
export function makeColumn() {
  return new THREE.Mesh(
    new THREE.CylinderGeometry(1, 1, 1, 32, 1, true).translate(0, 0.5, 0),
    new THREE.ShaderMaterial({
      uniforms: { uColor: { value: COLORS.CRIMSON.clone() }, uOpacity: { value: 0 }, uTime: { value: 0 } },
      vertexShader: BEAM_VERTEX, fragmentShader: BEAM_FRAGMENT,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    })
  );
}

// A flat glowing ring lying on the ground (shockwaves).
export function makeRing(color) {
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.82, 1, 96),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide })
  );
  ring.rotation.x = -Math.PI / 2;
  return ring;
}

// A burnt crater lying on the ground (uses the shared scorch texture).
export function makeScorch(radius, texture) {
  const scorch = new THREE.Mesh(
    new THREE.PlaneGeometry(radius * 2.6, radius * 2.6),
    new THREE.MeshBasicMaterial({
      map: texture, color: COLORS.HOT_CRATER.clone(), transparent: true, opacity: 0,
      depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4,
    })
  );
  scorch.rotation.x = -Math.PI / 2;
  scorch.rotation.z = Math.random() * Math.PI * 2;
  return scorch;
}

// How a crater looks at age t (0 → 1): white-hot, cooling to black, then fading.
export function ageScorch(scorch, t) {
  scorch.material.color.copy(COLORS.HOT_CRATER).lerp(COLORS.COLD_CRATER, Math.min(1, Math.pow(t * 4, 0.6)));
  scorch.material.opacity = Math.min(1, t * 40) * (t < 0.75 ? 1 : (1 - t) / 0.25);
}
