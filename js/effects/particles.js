// =============================================================
// effects/particles.js — a pool of soft glowing particles
// (embers, sparks, dust, smoke, ash).
//
// Particles are recycled (oldest first) so the count never exceeds
// `max`. `density` (0..1) thins them out on LOW quality: that share of
// spawn calls actually creates a particle, the rest are skipped.
// =============================================================

import * as THREE from 'three';

export class ParticlePool {
  constructor(scene, max, additive) {
    this.max = max;
    this.next = 0;
    this.density = 1;
    this.pos = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3);
    this.size = new Float32Array(max);
    this.alpha = new Float32Array(max);
    this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max);     // seconds lived
    this.maxLife = new Float32Array(max);  // 0 = dead
    this.size0 = new Float32Array(max);
    this.size1 = new Float32Array(max);
    this.alpha0 = new Float32Array(max);
    this.gravity = new Float32Array(max);
    this.drag = new Float32Array(max);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1));
    this.uniforms = { uScale: { value: 500 } };
    const material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      vertexShader: /* glsl */ `
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aAlpha;
        uniform float uScale;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vColor = aColor;
          vAlpha = aAlpha;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * uScale / max(-mv.z, 0.1);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          float a = smoothstep(0.5, 0.0, d) * vAlpha;
          if (a < 0.005) discard;
          gl_FragColor = vec4(vColor, a);
        }`,
    });
    this.points = new THREE.Points(geo, material);
    this.points.frustumCulled = false;
    scene.add(this.points);
  }

  // o = { x,y,z, vx,vy,vz, life, size, endSize, alpha, color:THREE.Color, gravity, drag }
  // The color is copied, so the same Color object can be reused for many spawns.
  spawn(o) {
    if (this.density < 1 && Math.random() > this.density) return; // low quality: fewer particles
    const i = this.next;
    this.next = (this.next + 1) % this.max;
    const k = i * 3;
    this.pos[k] = o.x; this.pos[k + 1] = o.y; this.pos[k + 2] = o.z;
    this.vel[k] = o.vx || 0; this.vel[k + 1] = o.vy || 0; this.vel[k + 2] = o.vz || 0;
    this.col[k] = o.color.r; this.col[k + 1] = o.color.g; this.col[k + 2] = o.color.b;
    this.colorsChanged = true;
    this.alive = true;
    this.life[i] = 0;
    this.maxLife[i] = o.life;
    this.size0[i] = o.size;
    this.size1[i] = o.endSize ?? o.size;
    this.alpha0[i] = o.alpha ?? 1;
    this.gravity[i] = o.gravity || 0;
    this.drag[i] = o.drag || 0;
  }

  update(dt, scale) {
    this.uniforms.uScale.value = scale;
    // Nothing alive: nothing to move, upload or draw.
    if (!this.alive) { this.points.visible = false; return; }
    this.points.visible = true;
    let anyAlive = false;
    for (let i = 0; i < this.max; i++) {
      if (this.maxLife[i] <= 0) continue;
      this.life[i] += dt;
      const t = this.life[i] / this.maxLife[i];
      if (t >= 1) { this.maxLife[i] = 0; this.alpha[i] = 0; this.size[i] = 0; continue; }
      anyAlive = true;
      const k = i * 3;
      const damp = Math.exp(-this.drag[i] * dt);
      this.vel[k] *= damp; this.vel[k + 1] = this.vel[k + 1] * damp - this.gravity[i] * dt; this.vel[k + 2] *= damp;
      this.pos[k] += this.vel[k] * dt; this.pos[k + 1] += this.vel[k + 1] * dt; this.pos[k + 2] += this.vel[k + 2] * dt;
      this.size[i] = this.size0[i] + (this.size1[i] - this.size0[i]) * t;
      // Quick fade in, slow fade out.
      this.alpha[i] = this.alpha0[i] * Math.min(1, t * 8) * (1 - t);
    }
    const attrs = this.points.geometry.attributes;
    attrs.position.needsUpdate = attrs.aSize.needsUpdate = attrs.aAlpha.needsUpdate = true;
    if (this.colorsChanged) { attrs.aColor.needsUpdate = true; this.colorsChanged = false; }
    this.alive = anyAlive; // (one last upload above hides the particles that just died)
  }
}
