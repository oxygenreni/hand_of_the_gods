// =============================================================
// inhabitants.js — tiny worshippers walking the streets of a city.
//
// They walk along the radial streets and the ring road. They FLEE
// from a fist hovering above them and from strike impacts, and GATHER
// beneath an open palm that is held still. How many are shown follows
// the city's population. All of them are drawn as one instanced mesh.
// =============================================================

import * as THREE from 'three';
import { CONFIG } from '../shared/config.js';
import { personShape } from './models.js';

// A tiny robed figure (see models.js), shared by every city. Each person
// gets a robe color from this list (multiplied with the material color).
const PERSON = personShape();
const personMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff });
personMaterial.userData.shared = true;
const ROBE_COLORS = ['#e6c79a', '#d9b27c', '#f0dcb8', '#c99a6b', '#e8d2a8'];

// Wraps an angle into the range -PI..PI.
function wrapAngle(a) {
  a = (a + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
}

export class Inhabitants {
  constructor(cityState) {
    const cfg = CONFIG.inhabitants;
    const c = CONFIG.city;
    this.city = cityState;
    this.cityRadius = CONFIG.world.cityRadius;
    this.baseY = CONFIG.world.plazaHeight;
    this.streetAngles = [];
    for (let i = 0; i < c.radialStreets; i++) this.streetAngles.push((i / c.radialStreets) * Math.PI * 2);

    this.count = cfg.perCity;
    // A light copy that shares the figure's buffers (world.js disposes each
    // round's geometries, and the shared figure must survive that).
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', PERSON.attributes.position);
    this.mesh = new THREE.InstancedMesh(geometry, personMaterial, this.count);
    this.mesh.frustumCulled = false;
    const robe = new THREE.Color();
    for (let i = 0; i < this.count; i++) {
      this.mesh.setColorAt(i, robe.set(ROBE_COLORS[i % ROBE_COLORS.length]));
    }
    this.mesh.position.set(cityState.centerX, 0, cityState.centerZ);
    this.dummy = new THREE.Object3D();

    // Each person: where they are, which street they're on, and what they're doing.
    this.people = [];
    for (let i = 0; i < this.count; i++) {
      const p = {
        x: 0, z: 0,
        speed: cfg.walkSpeedMin + Math.random() * (cfg.walkSpeedMax - cfg.walkSpeedMin),
        lane: (Math.random() - 0.5) * 1.3,   // offset within the street
        phase: Math.random() * 10,           // walking bob
        mode: 'street',                      // "street" | "free"
        free: { x: 0, z: 0 },                // target when walking freely
        gatherOffset: Math.random() * Math.PI * 2,
        gatherDist: 1 + Math.random() * 3.5,
      };
      this._placeOnRandomStreet(p);
      this.people.push(p);
    }

    // Per-hand tracking so we know when a palm is held still.
    this.handMemory = new Map();
    // Recent strike impacts people are running from.
    this.panics = [];
  }

  _placeOnRandomStreet(p) {
    const c = CONFIG.city;
    if (Math.random() < 0.6) {
      p.street = 'radial';
      p.k = Math.floor(Math.random() * this.streetAngles.length);
      p.r = c.shrineClearRadius + Math.random() * (this.cityRadius - c.shrineClearRadius);
    } else {
      p.street = 'ring';
      p.a = Math.random() * Math.PI * 2;
    }
    p.dir = Math.random() < 0.5 ? 1 : -1;
    this._streetPosition(p);
  }

  // Converts a person's street coordinates into x/z.
  _streetPosition(p) {
    const ringR = CONFIG.city.ringRoadRadius;
    if (p.street === 'radial') {
      const a = this.streetAngles[p.k];
      p.x = Math.cos(a) * p.r - Math.sin(a) * p.lane;
      p.z = Math.sin(a) * p.r + Math.cos(a) * p.lane;
    } else {
      const r = ringR + p.lane;
      p.x = Math.cos(p.a) * r;
      p.z = Math.sin(p.a) * r;
    }
  }

  // Normal street walking, with a chance to turn at crossings.
  _walk(p, dt) {
    const c = CONFIG.city;
    const ringR = c.ringRoadRadius;
    if (p.street === 'radial') {
      const before = p.r;
      p.r += p.dir * p.speed * dt;
      // Crossing the ring road: maybe turn onto it.
      if ((before - ringR) * (p.r - ringR) <= 0 && Math.random() < 0.35) {
        p.street = 'ring';
        p.a = this.streetAngles[p.k];
        p.dir = Math.random() < 0.5 ? 1 : -1;
      } else if (p.r < c.shrineClearRadius) {
        // Reached the shrine plaza: head out along another street.
        p.k = Math.floor(Math.random() * this.streetAngles.length);
        p.dir = 1;
        p.r = c.shrineClearRadius;
      } else if (p.r > this.cityRadius - 0.3) {
        p.dir = -1;
      }
    } else {
      const before = p.a;
      p.a = wrapAngle(p.a + (p.dir * p.speed * dt) / ringR);
      // Passing a radial street: maybe turn onto it.
      for (let k = 0; k < this.streetAngles.length; k++) {
        const d0 = wrapAngle(before - this.streetAngles[k]);
        const d1 = wrapAngle(p.a - this.streetAngles[k]);
        if (Math.abs(d0) < 0.5 && d0 * d1 <= 0 && Math.random() < 0.35) {
          p.street = 'radial';
          p.k = k;
          p.r = ringR;
          p.dir = Math.random() < 0.5 ? 1 : -1;
          break;
        }
      }
    }
    this._streetPosition(p);
  }

  // Walking freely (fleeing / gathering / returning to a street).
  _moveFree(p, tx, tz, speed, dt) {
    const dx = tx - p.x, dz = tz - p.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 0.05) {
      const step = Math.min(dist, speed * dt);
      p.x += (dx / dist) * step;
      p.z += (dz / dist) * step;
    }
    // Stay inside the city.
    const r = Math.hypot(p.x, p.z);
    const maxR = this.cityRadius;
    if (r > maxR) { p.x *= maxR / r; p.z *= maxR / r; }
    return dist;
  }

  // Finds the closest point on a street and switches the person to it.
  _rejoinStreet(p) {
    const c = CONFIG.city;
    const r = Math.max(c.shrineClearRadius, Math.min(this.cityRadius - 0.3, Math.hypot(p.x, p.z)));
    const a = Math.atan2(p.z, p.x);
    let best = 0, bestD = Infinity;
    this.streetAngles.forEach((sa, k) => {
      const d = Math.abs(wrapAngle(a - sa));
      if (d < bestD) { bestD = d; best = k; }
    });
    const radialDist = bestD * r;
    const ringDist = Math.abs(r - c.ringRoadRadius);
    if (ringDist < radialDist) { p.street = 'ring'; p.a = a; }
    else { p.street = 'radial'; p.k = best; p.r = r; }
    p.dir = Math.random() < 0.5 ? 1 : -1;
  }

  // Works out what each hand means to this city right now.
  _readHands(hands, dt) {
    const cfg = CONFIG.inhabitants;
    const result = [];
    const seen = new Set();
    for (const hand of hands) {
      seen.add(hand.playerId);
      let mem = this.handMemory.get(hand.playerId);
      if (!mem) { mem = { x: hand.worldX, z: hand.worldZ, still: 0 }; this.handMemory.set(hand.playerId, mem); }
      const speed = Math.hypot(hand.worldX - mem.x, hand.worldZ - mem.z) / Math.max(dt, 1e-4);
      mem.x = hand.worldX; mem.z = hand.worldZ;
      mem.still = speed < cfg.stillSpeed ? mem.still + dt : 0;

      const lx = hand.worldX - this.city.centerX;
      const lz = hand.worldZ - this.city.centerZ;
      if (Math.hypot(lx, lz) > this.cityRadius + cfg.fleeRadius) continue;
      if (hand.gesture === 'fist' || hand.gesture === 'point') result.push({ kind: 'flee', x: lx, z: lz });
      else if (mem.still > cfg.stillTimeToGather) result.push({ kind: 'gather', x: lx, z: lz });
    }
    for (const id of this.handMemory.keys()) if (!seen.has(id)) this.handMemory.delete(id);
    return result;
  }

  // A strike landed at world position (x, z): everyone nearby scatters.
  panic(x, z, radius) {
    this.panics.push({ x: x - this.city.centerX, z: z - this.city.centerZ, radius: radius * 3.5, time: 3 });
  }

  update(dt, time, hands) {
    const cfg = CONFIG.inhabitants;
    const influences = this._readHands(hands, dt);
    // Recent impacts count as things to flee from, too.
    this.panics = this.panics.filter((pn) => (pn.time -= dt) > 0);
    for (const pn of this.panics) influences.unshift({ kind: 'flee', x: pn.x, z: pn.z, radius: pn.radius });

    // Fewer worshippers are shown as the population falls.
    const fraction = this.city.maxPopulation > 0 ? this.city.population / this.city.maxPopulation : 1;
    this.mesh.count = Math.max(0, Math.min(this.count, Math.round(this.count * fraction)));

    for (let i = 0; i < this.mesh.count; i++) {
      const p = this.people[i];
      let moving = true;

      // Find the strongest hand influence on this person. (The influence
      // itself is reused, with its distance kept separately, so no new
      // object is made for every person every frame.)
      let action = null;
      let actionD = 0;
      for (const inf of influences) {
        const d = Math.hypot(p.x - inf.x, p.z - inf.z);
        if (inf.kind === 'flee' && d < (inf.radius ?? cfg.fleeRadius)) { action = inf; actionD = d; break; }
        if (inf.kind === 'gather' && d < cfg.gatherRadius * 1.6 && !action) { action = inf; actionD = d; }
      }

      if (action && action.kind === 'flee') {
        p.mode = 'free';
        const away = Math.max(actionD, 0.01);
        this._moveFree(p, p.x + ((p.x - action.x) / away) * 5, p.z + ((p.z - action.z) / away) * 5, cfg.fleeSpeed, dt);
        p.free.x = p.x; p.free.z = p.z;
      } else if (action && action.kind === 'gather') {
        p.mode = 'free';
        const tx = action.x + Math.cos(p.gatherOffset) * p.gatherDist;
        const tz = action.z + Math.sin(p.gatherOffset) * p.gatherDist;
        moving = this._moveFree(p, tx, tz, cfg.gatherSpeed, dt) > 0.1;
        p.free.x = p.x; p.free.z = p.z;
      } else if (p.mode === 'free') {
        // The danger (or the god) has gone: walk back to the nearest street.
        if (!p.returning) {
          this._rejoinStreet(p);
          const sx = p.x, sz = p.z;
          this._streetPosition(p);
          p.free.x = p.x; p.free.z = p.z;
          p.x = sx; p.z = sz;
          p.returning = true;
        }
        if (this._moveFree(p, p.free.x, p.free.z, p.speed * 1.5, dt) < 0.1) {
          p.mode = 'street';
          p.returning = false;
        }
      } else {
        this._walk(p, dt);
      }
      if (action) p.returning = false;

      // Draw the person (with a small walking bob).
      if (moving) p.phase += dt * 9 * (p.mode === 'free' ? 1.6 : 1);
      this.dummy.position.set(p.x, this.baseY + Math.abs(Math.sin(p.phase)) * 0.05, p.z);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
