// Body sizes and limb angles for the player figure. Pure: no DOM, no three.js.
//
// Angle conventions, for a figure facing -Z: a positive hip or shoulder angle swings
// the limb forward (toward -Z); a positive knee angle bends the shin backward.

/** Run speed in meters per second. */
export const RUN_SPEED = 5.5;

// One running cycle is two footsteps; the simulation makes a footstep every 0.35 s
// at run speed, so the cycle covers 2 * 0.35 * 5.5 meters.
const CYCLE_LENGTH = 2 * 0.35 * RUN_SPEED;

const HIP_SWING = 0.6; // radians at run speed
const KNEE_SWING = 1.1; // extra knee bend of the trailing leg, per radian of hip swing
const ARM_SWING = 0.18; // radians at run speed; the arms hold the rifle
const TUCK_HIP = 0.75; // hip angle in the air
const TUCK_KNEE = 1.35; // knee bend in the air

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function clamp01(x) {
  return Math.min(1, Math.max(0, x));
}

/**
 * Body sizes for a crouch fraction (0 standing, 1 crouched): every "stand" value
 * of hello.body interpolates toward its "crouch" value.
 */
export function bodySizes(body, crouch) {
  const c = clamp01(crouch);
  return {
    height: lerp(body.stand_height, body.crouch_height, c),
    eye: lerp(body.stand_eye, body.crouch_eye, c),
    legsTop: lerp(body.stand_legs_top, body.crouch_legs_top, c),
    bodyTop: lerp(body.stand_body_top, body.crouch_body_top, c),
    headY: lerp(body.stand_head_y, body.crouch_head_y, c),
    halfWidth: body.half_width,
    legsRadius: body.legs_radius,
    bodyRadius: body.body_radius,
    headRadius: body.head_radius,
  };
}

// A frame that moves a figure farther than this is a teleport (a new round), not running:
// a 4x replay frame covers at most about 2.2 m.
const MAX_GAIT_STEP = 3;

// Legs keep their swing this long after the last frame that moved the figure, so a frame that
// repeats a position (a late snapshot) does not straighten them for an instant.
export const GAIT_HOLD = 0.1;

/** Seconds since the figure last moved, after a frame of `dt` seconds that moved it `moved` metres. */
export function stillFor(still, moved, dt) {
  return moved > 1e-6 ? 0 : still + dt;
}

/** Advances the gait clock (radians) by a distance walked, in metres. */
export function advanceGait(clock, distance) {
  return clock + (2 * Math.PI * distance) / CYCLE_LENGTH;
}

/**
 * The horizontal distance a figure moved between two frames, for advanceGait: zero without a
 * previous position, when it did not move (a frozen world, a paused replay) or when it was teleported.
 */
export function gaitDistance(prev, pos) {
  if (!prev) return 0;
  const d = Math.hypot(pos[0] - prev[0], pos[2] - prev[2]);
  return d > MAX_GAIT_STEP ? 0 : d;
}

/**
 * Limb angles in radians for a player state {speed, clock, on_ground, crouch}, where
 * `speed` is the horizontal speed and `clock` the gait clock from advanceGait.
 * The leg is a thigh and a shin, each half of the standing legs height; crouching
 * bends the knees just enough to bring the hips down to the crouched legs top.
 */
export function limbAngles(state, body) {
  const legLength = body.stand_legs_top;
  const hipHeight = bodySizes(body, state.crouch).legsTop;
  const bend = Math.acos(clamp01(hipHeight / legLength)); // thigh tilt that lowers the hips

  if (!state.on_ground) {
    const hip = Math.max(bend, TUCK_HIP);
    const knee = Math.max(2 * bend, TUCK_KNEE);
    return { hipL: hip, hipR: hip, kneeL: knee, kneeR: knee, shoulderL: 0, shoulderR: 0 };
  }

  const amount = clamp01(state.speed / RUN_SPEED);
  const s = amount > 0 ? Math.sin(state.clock) : 0;
  const swing = HIP_SWING * amount * s;
  const trail = KNEE_SWING * HIP_SWING * amount;
  return {
    hipL: bend + swing,
    hipR: bend - swing,
    kneeL: 2 * bend + trail * Math.max(0, -s),
    kneeR: 2 * bend + trail * Math.max(0, s),
    shoulderL: -ARM_SWING * amount * s,
    shoulderR: ARM_SWING * amount * s,
  };
}
