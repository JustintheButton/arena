// Direction and timing of a death fall. Pure: no DOM, no three.js.
//
// The body falls along the bullet's direction of travel: hit from the front it is thrown
// backward, hit from behind it falls forward onto its face, hit from the side it falls away
// from the shooter. All three are the same rule. Directions are horizontal [x, z] unit
// vectors in world space; yaw 0 faces -Z and positive yaw turns left, so a victim facing yaw
// looks along (-sin yaw, -cos yaw) and has its right hand along (cos yaw, -sin yaw).

/** Seconds from upright to lying down, including the settle. */
export const FALL_TIME = 0.35;
const MAIN_TIME = 0.26; // time of the main, ease-out part of the fall
const SETTLE_DEPTH = 0.05; // how far the body backs off (as a fraction of the fall) before it rests

function norm2(x, z) {
  const l = Math.hypot(x, z);
  return l < 1e-6 ? null : [x / l, z / l];
}

/**
 * The bullet's horizontal direction of travel for a kill event.
 * @param {object} kill the kill event ({actor, target})
 * @param {object[]} events the events delivered together with it
 * @param {{pos: number[], yaw: number}[]} players the players at that moment
 */
export function bulletDirection(kill, events, players) {
  let shot = null;
  for (const e of events) {
    if (e.e === "shot" && e.actor === kill.actor && e.target === kill.target) shot = e; // the latest one
  }
  if (shot) {
    const d = norm2(shot.to[0] - shot.from[0], shot.to[2] - shot.from[2]);
    if (d) return d;
  }
  const a = players[kill.actor].pos;
  const v = players[kill.target].pos;
  const d = norm2(v[0] - a[0], v[2] - a[2]);
  if (d) return d;
  // Nothing to go by (shooter straight above or below): thrown backward.
  const yaw = players[kill.target].yaw;
  return [Math.sin(yaw), Math.cos(yaw)];
}

/** A world direction in the victim's frame: how far along its facing and along its right hand. */
export function localFall(dir, yaw) {
  return {
    forward: dir[0] * -Math.sin(yaw) + dir[1] * -Math.cos(yaw),
    right: dir[0] * Math.cos(yaw) + dir[1] * -Math.sin(yaw),
  };
}

/**
 * The axis, in the figure's own frame (x right, y up, -z forward), about which a +90 degree
 * rotation tips an upright body toward the world direction `dir`.
 */
export function fallAxis(dir, yaw) {
  const l = localFall(dir, yaw);
  return [-l.forward, 0, -l.right];
}

/** How far down the body is, 0 upright to 1 flat, at `t` seconds after death. Never above 1. */
export function fallProgress(t) {
  if (t <= 0) return 0;
  if (t < MAIN_TIME) {
    const k = 1 - t / MAIN_TIME;
    return 1 - k * k * k; // starts fast
  }
  if (t < FALL_TIME) return 1 - SETTLE_DEPTH * Math.sin((Math.PI * (t - MAIN_TIME)) / (FALL_TIME - MAIN_TIME));
  return 1;
}

/** Radians the head is thrown back at `t` seconds after a headshot: a quick snap that relaxes. */
export function headSnap(t) {
  const PEAK = 0.7;
  if (t <= 0) return 0;
  if (t < 0.05) return PEAK * (t / 0.05);
  return 0.1 + (PEAK - 0.1) * Math.exp(-(t - 0.05) / 0.12);
}

/**
 * The height of the surface under (x, z) for a body at height y: the top of the highest box
 * that covers that spot and whose top is not above the body, or 0 for the floor.
 */
export function floorHeight(boxes, x, z, y) {
  let h = 0;
  for (const b of boxes) {
    if (x < b.min[0] || x > b.max[0] || z < b.min[2] || z > b.max[2]) continue;
    const top = b.max[1];
    if (top <= y + 0.1 && top > h) h = top;
  }
  return h;
}
