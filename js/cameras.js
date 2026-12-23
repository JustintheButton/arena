// The three.js camera: applies camview results, and handles free-camera input.
import * as THREE from "../vendor/three.module.js";
import { zoomedFov } from "./sights.js";
import { firstPersonView, topDownView, defaultFreeCamera, moveFreeCamera, lookFreeCamera } from "./camview.js";

/** Camera modes: "top", "free", or a slot number (0 to the hello's slots - 1; keys 1 to 9 and 0) for first person. */
export function isFirstPerson(mode) {
  return typeof mode === "number";
}

const MOVE_KEYS = {
  KeyW: ["forward", 1], KeyS: ["forward", -1],
  KeyD: ["right", 1], KeyA: ["right", -1],
  KeyE: ["up", 1], KeyQ: ["up", -1],
};

export class CameraRig {
  constructor(canvas) {
    this.camera = new THREE.PerspectiveCamera(60, 1, 0.05, 250);
    this.camera.rotation.order = "YXZ";
    this.mode = "top";
    this.zoom = 1; // how many times nearer a first-person picture is (sights.js)
    this.free = null;
    this.held = new Set();
    this.shift = false;
    this.dragging = null;

    window.addEventListener("keydown", (e) => {
      if (e.code in MOVE_KEYS) this.held.add(e.code);
      this.shift = e.shiftKey;
    });
    window.addEventListener("keyup", (e) => {
      this.held.delete(e.code);
      this.shift = e.shiftKey;
    });
    window.addEventListener("blur", () => {
      this.held.clear();
      this.shift = false;
    });

    // Drag to look, in the free camera.
    canvas.addEventListener("pointerdown", (e) => {
      if (this.mode !== "free" || !this.free) return;
      this.dragging = { x: e.clientX, y: e.clientY };
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!this.dragging) return;
      lookFreeCamera(this.free, e.clientX - this.dragging.x, e.clientY - this.dragging.y);
      this.dragging.x = e.clientX;
      this.dragging.y = e.clientY;
    });
    const stop = (e) => {
      this.dragging = null;
      if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    };
    canvas.addEventListener("pointerup", stop);
    canvas.addEventListener("pointercancel", stop);
  }

  setMode(mode) {
    this.mode = mode;
    this.dragging = null;
  }

  /** Puts the free camera back at its starting place for a map. */
  resetFree(bounds) {
    this.free = defaultFreeCamera(bounds);
  }

  /**
   * Places the camera for the current mode and returns the view used, with `slot` set
   * to the player shown in first person (or null).
   */
  update(dt, frame, hello, aspect) {
    let view;
    if (isFirstPerson(this.mode) && frame && frame.players[this.mode]) {
      view = firstPersonView(frame.players, this.mode, hello.body, hello.rules.hfov_deg, aspect, hello);
      view.fov = zoomedFov(view.fov, this.zoom);
    } else if (this.mode === "free" && this.free) {
      const input = { forward: 0, right: 0, up: 0, fast: this.shift };
      for (const code of this.held) {
        const [axis, sign] = MOVE_KEYS[code];
        input[axis] += sign;
      }
      moveFreeCamera(this.free, input, dt);
      view = { ...this.free, slot: null };
    } else {
      view = { ...topDownView(hello.map.bounds, aspect), slot: null };
    }
    this.apply(view, aspect);
    return view;
  }

  apply(view, aspect) {
    const c = this.camera;
    c.position.set(view.pos[0], view.pos[1], view.pos[2]);
    c.rotation.set(view.pitch, view.yaw, 0);
    if (c.fov !== view.fov || c.aspect !== aspect) {
      c.fov = view.fov;
      c.aspect = aspect;
      c.updateProjectionMatrix();
    }
  }
}
