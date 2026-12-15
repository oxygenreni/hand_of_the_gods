// =============================================================
// rockSurface.js — a shared rocky look for the land's stone: the rock
// patches on the ground, boulders, ruins and the chasm walls.
// (The throwable rocks deliberately do NOT use it.)
//
// One small seamless "rock picture" is painted from code once:
//   red   = the stone's grain (light and dark speckles and lumps)
//   green = lichen (pale yellow-green crusts growing on the stone)
//   blue  = cracks (0 inside a crack, 1 elsewhere)
// A small shader addition then wraps it over a material:
//   • it colors the stone (grain, dark cracks, lichen)
//   • it fakes small bumps: the lighting reacts to the grain and cracks
//     as if the surface were rough (no extra triangles needed)
// Far away the bumps fade out, where they would only sparkle.
// =============================================================

import * as THREE from 'three';
import { CONFIG } from '../shared/config.js';

// ---------- The rock picture (made once) ----------

function hash2(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
// Smooth noise that wraps around at the edges, so the picture tiles without seams.
function wrapNoise(x, y, period) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const h = (i, j) => hash2(((i % period) + period) % period, ((j % period) + period) % period);
  const a = h(ix, iy), b = h(ix + 1, iy), c = h(ix, iy + 1), d = h(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
function wrapFbm(u, v, periods, offset = 0) {
  let value = 0, amp = 0.5, total = 0;
  for (const p of periods) {
    value += amp * wrapNoise(u * p + offset, v * p - offset, p);
    total += amp;
    amp *= 0.55;
  }
  return value / total;
}

let rockTexture = null;
export function getRockTexture() {
  if (rockTexture) return rockTexture;
  const size = CONFIG.rockSurface.textureSize;
  const cells = 7; // stone plates across the picture (split by cracks)

  // Random points, one per cell, for the cracks (a "Voronoi" pattern:
  // the cracks run where two points are equally close).
  const points = [];
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      points.push([(i + 0.15 + hash2(i, j + 9) * 0.7) / cells, (j + 0.15 + hash2(i + 5, j) * 0.7) / cells]);
    }
  }
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d');
  const image = g.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      // Distance to the nearest and second-nearest point (wrapping around).
      const cu = Math.floor(u * cells), cv = Math.floor(v * cells);
      let f1 = 9, f2 = 9;
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          const ci = (cu + di + cells) % cells, cj = (cv + dj + cells) % cells;
          const [px, py] = points[cj * cells + ci];
          // Past the picture's edge, use the copy of the point in the
          // neighbouring tile (that's what makes the cracks seamless).
          const sx = px + (cu + di < 0 ? -1 : cu + di >= cells ? 1 : 0);
          const sy = py + (cv + dj < 0 ? -1 : cv + dj >= cells ? 1 : 0);
          const d = Math.hypot(u - sx, v - sy);
          if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) f2 = d;
        }
      }
      // Wobble the cracks a little so they aren't ruler-straight.
      const edge = (f2 - f1) * cells + (wrapFbm(u, v, [16, 32]) - 0.5) * 0.25;
      const crack = Math.min(1, Math.max(0, (edge - 0.03) / 0.09));
      // Grain: lumps and speckles.
      const grain = wrapFbm(u, v, [8, 16, 32, 64]);
      const speck = hash2(x * 1.31, y * 2.17) > 0.9 ? 0.12 : 0;
      const bulge = 1 - Math.min(1, f1 * cells * 0.9); // plates are a bit domed
      const height = Math.min(1, Math.max(0, grain * 0.75 + bulge * 0.25 + speck));
      // Lichen grows in soft patches on the raised parts.
      const lichen = Math.min(1, Math.max(0, (wrapFbm(u, v, [4, 8, 16], 3.7) - 0.56) / 0.08)) * crack;
      const k = (y * size + x) * 4;
      image.data[k] = height * 255;
      image.data[k + 1] = lichen * 255;
      image.data[k + 2] = crack * 255;
      image.data[k + 3] = 255;
    }
  }
  g.putImageData(image, 0, 0);
  rockTexture = new THREE.CanvasTexture(canvas);
  rockTexture.colorSpace = THREE.NoColorSpace; // these are numbers, not colors
  rockTexture.wrapS = rockTexture.wrapT = THREE.RepeatWrapping;
  rockTexture.anisotropy = 4;
  return rockTexture;
}

// ---------- Wrapping the rock look over a material ----------

// options:
//   scale    — world units per repeat of the picture
//   bump     — how rough the lighting makes it look
//   mode     — 'ground': projected from above, only where the land is
//              rocky (the ground's per-corner `aRock` value). The picture
//              is laid at a random angle in each area of the land, so its
//              repeats never line up into a grid;
//              'triplanar': projected from all three sides (for boulders,
//              ruins and rocks of any shape)
//   local    — true: the pattern sticks to the object (a rock you throw
//              takes its pattern with it); false: fixed in the world
//   rockColor — (ground only) the color of bare rock
export function addRockSurface(material, { scale = 4, bump = 1, mode = 'triplanar', local = false, rockColor = null } = {}) {
  const R = CONFIG.rockSurface;
  const ground = mode === 'ground';
  const uniforms = {
    uRockMap: { value: getRockTexture() },
    uRockScale: { value: 1 / scale },
    uRockBump: { value: bump * R.bump },
    uRockFade: { value: new THREE.Vector2(R.bumpFadeNear, R.bumpFadeFar) },
    uLichen: { value: new THREE.Color(R.lichenColor) },
    uLichenAmount: { value: R.lichen },
    uGroundCell: { value: R.groundCellSize },
    uRockColor: { value: new THREE.Color(rockColor ?? '#ffffff') },
  };
  const before = material.onBeforeCompile; // keep any shader changes made earlier
  const beforeKey = Object.prototype.hasOwnProperty.call(material, 'customProgramCacheKey')
    ? material.customProgramCacheKey() : '';
  material.onBeforeCompile = (shader, renderer) => {
    if (before) before(shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        varying vec3 vRockPos;
        varying vec3 vRockNormal;
        ${ground ? 'attribute float aRock;\nvarying float vRockMask;' : ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        {
          ${local ? `
          vRockPos = transformed;
          vRockNormal = objectNormal;` : `
          vec4 rockWorld = vec4(transformed, 1.0);
          vec3 rockN = objectNormal;
          #ifdef USE_INSTANCING
            rockWorld = instanceMatrix * rockWorld;
            rockN = mat3(instanceMatrix) * rockN;
          #endif
          vRockPos = (modelMatrix * rockWorld).xyz;
          vRockNormal = mat3(modelMatrix) * rockN;`}
          ${ground ? 'vRockMask = aRock;' : ''}
        }`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D uRockMap;
        uniform float uRockScale;
        uniform float uRockBump;
        uniform vec2 uRockFade;
        uniform vec3 uLichen;
        uniform float uLichenAmount;
        uniform float uGroundCell;
        uniform vec3 uRockColor;
        varying vec3 vRockPos;
        varying vec3 vRockNormal;
        ${ground ? 'varying float vRockMask;' : ''}
        // Smooth value noise (for the wavy areas the ground rock is laid in).
        float rockHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float rockNoise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(mix(rockHash(i), rockHash(i + vec2(1.0, 0.0)), u.x),
                     mix(rockHash(i + vec2(0.0, 1.0)), rockHash(i + vec2(1.0, 1.0)), u.x), u.y);
        }
        // The rock picture, projected from the side the surface faces most.
        vec3 rockSample(vec3 p, vec3 n) {
          ${ground ? `
          // The land is split into wavy areas about uGroundCell across.
          // In each area the rock picture is turned and shifted at random,
          // so no two areas match and the repeat can't be seen. Where areas
          // meet, they blend over a short distance.
          vec2 w = p.xz;
          vec2 g = w / uGroundCell + (vec2(rockNoise(w * 0.07), rockNoise(w * 0.07 + 5.3)) - 0.5) * 0.7 - 0.5;
          vec2 c = floor(g), f = g - c;
          vec3 total = vec3(0.0);
          float totalWeight = 0.0;
          for (int j = 0; j < 2; j++) {
            for (int i = 0; i < 2; i++) {
              vec2 cell = c + vec2(float(i), float(j));
              float a = rockHash(cell) * 6.2832;
              vec2 off = vec2(rockHash(cell + 17.1), rockHash(cell + 3.7));
              mat2 turn = mat2(cos(a), sin(a), -sin(a), cos(a));
              vec3 t = texture2D(uRockMap, turn * w * uRockScale + off).rgb;
              float near = (i == 0 ? 1.0 - f.x : f.x) * (j == 0 ? 1.0 - f.y : f.y);
              float k = exp((near - 1.0) * 30.0); // the nearest area counts most (short blend)
              total += t * k;
              totalWeight += k;
            }
          }
          return total / totalWeight;` : `
          vec3 w = pow(abs(normalize(n)), vec3(4.0));
          w /= (w.x + w.y + w.z + 1e-4);
          return texture2D(uRockMap, p.zy * uRockScale).rgb * w.x
               + texture2D(uRockMap, p.xz * uRockScale + 0.37).rgb * w.y
               + texture2D(uRockMap, p.xy * uRockScale + 0.71).rgb * w.z;`}
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 rockTex = rockSample(vRockPos, vRockNormal);
        ${ground
          // On the ground, rock shows where the land is rocky, with ragged
          // edges that follow the grain instead of a soft blur.
          ? 'float rockMask = smoothstep(0.4, 0.6, vRockMask + (rockTex.r - 0.5) * 0.7);\nvec3 rockBase = uRockColor;'
          : 'float rockMask = 1.0;\nvec3 rockBase = diffuseColor.rgb;'}
        {
          vec3 stone = rockBase * (0.55 + 0.8 * rockTex.r) * mix(0.35, 1.0, rockTex.b);
          stone = mix(stone, uLichen * (0.75 + 0.4 * rockTex.r), rockTex.g * uLichenAmount);
          diffuseColor.rgb = mix(diffuseColor.rgb, stone, rockMask);
        }
        float rockHeight = rockTex.r * 0.6 + rockTex.b * 0.4;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          // Fake bumps: tilt the surface the way the grain and cracks slope
          // on screen (the same idea as three.js's bump maps).
          float fade = 1.0 - smoothstep(uRockFade.x, uRockFade.y, length(vViewPosition));
          vec2 dH = vec2(dFdx(rockHeight), dFdy(rockHeight)) * uRockBump * rockMask * fade;
          vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
          vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
          float det = dot(sx, r1) * faceDirection;
          vec3 grad = sign(det) * (dH.x * r1 + dH.y * r2);
          normal = normalize(abs(det) * normal - grad);
        }`);
  };
  material.customProgramCacheKey = () => `${beforeKey}|rock-${mode}-${local ? 'l' : 'w'}`;
  return material;
}
