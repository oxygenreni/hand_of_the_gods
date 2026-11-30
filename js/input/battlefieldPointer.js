// =============================================================
// battlefieldPointer.js — turns a point on the SCREEN into a spot
// on the BATTLEFIELD, at the height where the titan hand hovers.
//
// Shared by mouse mode (the cursor) and webcam mode (your palm's
// position in the camera image), so both aim exactly the same way.
// =============================================================

import * as THREE from 'three';
import { CONFIG } from '../../shared/config.js';

export class BattlefieldPointer {
  constructor(camera, world) {
    this.camera = camera;
    this.world = world;
    this.raycaster = new THREE.Raycaster();
    // An invisible flat plane at hover height. We shoot a ray from the
    // camera through the screen point and see where it hits this plane.
    this.hoverPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -CONFIG.hand.hoverHeight);
    this._hit = new THREE.Vector3();
    this._ndc = new THREE.Vector2();
    this.result = { x: 0, z: 0 };
  }

  // screenX / screenY: -1..1 (left→right, bottom→top), like three.js.
  // Returns { x, z } on the battlefield (kept within reach), or null.
  toWorld(screenX, screenY) {
    this._ndc.set(screenX, screenY);
    this.raycaster.setFromCamera(this._ndc, this.camera);
    if (!this.raycaster.ray.intersectPlane(this.hoverPlane, this._hit)) return null;
    // Keep the hand within reach of the battlefield.
    const maxR = this.world.getReachRadius();
    const r = Math.hypot(this._hit.x, this._hit.z);
    const s = r > maxR ? maxR / r : 1;
    this.result.x = this._hit.x * s;
    this.result.z = this._hit.z * s;
    return this.result;
  }
}
