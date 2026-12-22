// Camera position, angles and field of view for each camera mode. Pure: no DOM, no three.js.
//
// A view is {pos: [x, y, z], yaw, pitch, fov}, with fov the vertical field of view in
// degrees. It is meant for a three.js camera with rotation order "YXZ",
// rotation.y = yaw and rotation.x = pitch: yaw 0 looks along -Z, positive yaw turns
// left, positive pitch looks up.

import { bodySizes } from "./pose.js";
import { matesOf } from "./protocol.js";

const DEG = Math.PI / 180;

/** Vertical field of view of the top-down camera, in degrees. */
export const TOP_FOV = 35;
/** Vertical field of view of the free camera, in degrees. */
export const FREE_FOV = 55;

const TOP_MARGIN = 1.1; // the top-down view shows this much more than the bounds
const PITCH_LIMIT = 89 * DEG;
const FREE_SPEED = 8; // meters per second
const FAST_FACTOR = 3.5; // with Shift held
const LOOK_SENSITIVITY = 0.004; // radians per pixel dragged

/** Vertical field of view (degrees) for a horizontal one (degrees) at an aspect ratio (width / height). */
export function vfovDeg(hfovDeg, aspect) {
  return (2 * Math.atan(Math.tan((hfovDeg * DEG) / 2) / aspect)) / DEG;
}

/** Unit vector a view looks along. */
export function forwardVector(yaw, pitch) {
  const cp = Math.cos(pitch);
  return [-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp];
}

// The number keys for the first-person cameras: 1 to 9 are players 1 to 9 (slots 0 to 8), 0 is player 10 (slot 9).
const CAMERA_KEYS = {
  Digit1: 0, Digit2: 1, Digit3: 2, Digit4: 3, Digit5: 4, Digit6: 5, Digit7: 6, Digit8: 7, Digit9: 8, Digit0: 9,
};

/**
 * The slot a number key (a KeyboardEvent code) picks in a game of `players` slots: Digit1 to Digit9 are slots 0 to 8,
 * Digit0 slot 9. undefined for any other key and for a slot the game does not have.
 */
export function slotForKey(code, players) {
  const slot = CAMERA_KEYS[code];
  return slot !== undefined && slot < players ? slot : undefined;
}

/** The key that picks a slot (slotForKey), as a button shows it: "1" to "9", and "0" for slot 9. */
export function keyForSlot(slot) {
  return String((slot + 1) % 10);
}

/**
 * A camera mode from a URL's cam= or a camera button's data-cam: "top", "free", or a player number "1" to "10" as
 * its slot (0 to 9). null for anything else. Whether the game has that slot is the caller's check (the hello's).
 */
export function parseCamera(value) {
  if (value === "top" || value === "free") return value;
  if (/^(?:[1-9]|10)$/.test(value ?? "")) return Number(value) - 1;
  return null;
}

/**
 * The slot a first-person camera on `slot` shows: `slot` while it lives, else the next living teammate in slot order
 * (going round the team), else `slot`. Teams come from `hello` (protocol.js teamOf); without one, the players are
 * two equal teams, the first half team 0.
 */
export function followSlot(players, slot, hello = null) {
  if (players[slot].alive) return slot;
  const mate = matesOf(hello, slot, players.length).find((s) => players[s].alive);
  return mate ?? slot;
}

/**
 * First-person view of a slot (or of the teammate it follows, when it is dead: followSlot): at the eye height
 * for its crouch fraction, looking along yaw + recoil_yaw and pitch + recoil_pitch.
 * `slot` in the result is the player actually shown.
 */
export function firstPersonView(players, slot, body, hfovDeg, aspect, hello = null) {
  const shown = followSlot(players, slot, hello);
  const p = players[shown];
  const eye = bodySizes(body, p.crouch).eye;
  return {
    pos: [p.pos[0], p.pos[1] + eye, p.pos[2]],
    yaw: p.yaw + p.recoil_yaw,
    pitch: p.pitch + p.recoil_pitch,
    fov: vfovDeg(hfovDeg, aspect),
    slot: shown,
  };
}

/**
 * Straight down over the middle of the bounds, high enough that the whole bounds box
 * (up to its top) is in view. Screen up is -Z, so team 0's spawn (+Z) is at the
 * bottom and -X is on the left.
 */
export function topDownView(bounds, aspect, fov = TOP_FOV) {
  const halfX = ((bounds.max[0] - bounds.min[0]) / 2) * TOP_MARGIN;
  const halfZ = ((bounds.max[2] - bounds.min[2]) / 2) * TOP_MARGIN;
  const tv = Math.tan((fov * DEG) / 2);
  const above = Math.max(halfZ / tv, halfX / (tv * aspect));
  return {
    pos: [(bounds.min[0] + bounds.max[0]) / 2, bounds.max[1] + above, (bounds.min[2] + bounds.max[2]) / 2],
    yaw: 0,
    pitch: -Math.PI / 2,
    fov,
  };
}

/** A free camera high above and behind team 0's side, looking over the arena toward -Z. */
export function defaultFreeCamera(bounds) {
  const cx = (bounds.min[0] + bounds.max[0]) / 2;
  const depth = bounds.max[2] - bounds.min[2];
  return {
    pos: [cx, bounds.max[1] + 0.65 * depth, bounds.max[2] + 0.4 * depth],
    yaw: 0,
    pitch: -40 * DEG,
    fov: FREE_FOV,
  };
}

/**
 * Moves a free camera for `dt` seconds. `input` holds forward, right and up, each -1,
 * 0 or 1, and fast. Forward follows the view direction; right is horizontal; up is world Y.
 */
export function moveFreeCamera(cam, input, dt) {
  const step = FREE_SPEED * (input.fast ? FAST_FACTOR : 1) * dt;
  const f = forwardVector(cam.yaw, cam.pitch);
  const rx = Math.cos(cam.yaw);
  const rz = -Math.sin(cam.yaw);
  cam.pos[0] += (f[0] * input.forward + rx * input.right) * step;
  cam.pos[1] += (f[1] * input.forward + input.up) * step;
  cam.pos[2] += (f[2] * input.forward + rz * input.right) * step;
  return cam;
}

/** Turns a free camera by a mouse drag of (dx, dy) pixels: right turns right, up looks up. */
export function lookFreeCamera(cam, dx, dy) {
  cam.yaw -= dx * LOOK_SENSITIVITY;
  cam.pitch = Math.min(PITCH_LIMIT, Math.max(-PITCH_LIMIT, cam.pitch - dy * LOOK_SENSITIVITY));
  return cam;
}
