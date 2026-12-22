// How the weapon moves in the first-person view: a pose for every frame from what the game says (the weapon held, how
// long until it can be used, the reload, the speed) and from what happened (a shot, a swing, a landing). Pure: no DOM, no
// three.js; viewmodel.js draws it.
//
// The game's clocks set where a movement should be (tracks over the draw, the reload and the swing), springs carry the
// hands there, so a switch in the middle of a reload bends into the draw instead of jumping, and a track's last part is
// still: the weapon stands ready on the tick the server lets it be used. Nothing here moves the camera or the aim.
//
// Poses are [x, y, z, rx, ry, rz]: metres in view space (right, up, back) and radians, turned Y then X then Z; a positive
// rx lifts the muzzle, a positive ry turns it left, a positive rz rolls it left.
import { Spring, Springs, sampleTrack, smooth } from "./springs.js";
import { KNIFE, RIFLE, SIDEARM, drawProgress, reloadProgress } from "./weapons.js";

/** Where each weapon rests, from the eye. */
export const REST = [
  [0.128, -0.138, -0.35, 0.015, 0.075, 0],
  [0.098, -0.108, -0.5, 0.015, 0.05, 0],
  [0.16, -0.158, -0.44, 0.52, 0.5, 0.2],
];
/** Out of sight below: where a weapon is put away to and taken from. */
const LOW = [
  [0.05, -0.36, 0.1, -0.85, 0.5, 0.35],
  [0.03, -0.3, 0.1, -1.1, 0.25, 0.1],
  [0.05, -0.28, 0.08, -0.7, -0.2, 0],
];
const PUT_AWAY = 0.12; // seconds the old weapon takes to go down before the new one comes up...
const RISE_FROM = 0.72; // ...from this share of the way down, just out of the picture
const RISE = LOW.map((pose) => pose.map((v) => v * RISE_FROM));
const STRIDE = 3.85; // metres of two steps, as the figures' gait (pose.js)
const RUN = 5.5; // m/s, the rifle's run

// ---- the draws, over the weapon's draw time (0 to 1): the weapon's offset from rest ----
const DRAW = [
  [
    [0, ...RISE[RIFLE]], [0.1, ...RISE[RIFLE]],
    [0.31, -0.012, 0.012, 0.0, 0.035, 0.07, -0.34], [0.5, -0.014, 0.012, -0.004, 0.03, 0.07, -0.38],
    [0.62, -0.01, 0.002, 0.034, 0.02, 0.05, -0.32], [0.7, -0.004, 0.006, -0.014, 0.03, 0.01, -0.1],
    [0.86, 0, 0, 0, 0, 0, 0], [1, 0, 0, 0, 0, 0, 0],
  ],
  [
    [0, ...RISE[SIDEARM]], [0.13, ...RISE[SIDEARM]],
    [0.38, 0.0, 0.03, 0.0, 0.2, 0.05, -0.32], [0.56, -0.006, 0.026, 0.012, 0.17, 0.06, -0.46],
    [0.68, -0.006, 0.014, 0.04, 0.08, 0.04, -0.36], [0.76, -0.004, 0.008, -0.014, 0.05, 0.02, -0.08],
    [0.9, 0, 0, 0, 0, 0, 0], [1, 0, 0, 0, 0, 0, 0],
  ],
  [
    [0, ...RISE[KNIFE]], [0.16, ...RISE[KNIFE]],
    [0.46, 0.0, 0.03, -0.02, 0.12, 0.02, -0.2], [0.7, -0.004, 0.006, 0, 0.04, 0, -0.05],
    [0.88, 0, 0, 0, 0, 0, 0], [1, 0, 0, 0, 0, 0, 0],
  ],
];
// ...the left hand meanwhile, in the weapon's space: [time, from which point, x, y, z, rx, ry, rz] (LEFT_POINTS)...
const DRAW_LEFT = [
  [
    [0, "support", 0, 0, 0, 0, 0, 0], [0.3, "support", 0, 0, 0, 0, 0, 0], [0.46, "bolt", -0.03, -0.004, 0.0, 0.2, 0.2, -1.2],
    [0.53, "bolt", -0.03, -0.004, 0.0, 0.2, 0.2, -1.2], [0.63, "bolt", -0.034, -0.002, 0.078, 0.2, 0.3, -1.2],
    [0.68, "bolt", -0.06, -0.004, 0.09, 0.2, 0.3, -1.1], [0.86, "support", 0, 0, 0, 0, 0, 0], [1, "support", 0, 0, 0, 0, 0, 0],
  ],
  [
    [0, "support", 0, 0, 0, 0, 0, 0], [0.36, "support", 0, 0, 0, 0, 0, 0], [0.54, "bolt", -0.022, 0.034, 0.03, 0.1, 0.35, -1.75],
    [0.6, "bolt", -0.022, 0.034, 0.03, 0.1, 0.35, -1.75], [0.69, "bolt", -0.024, 0.036, 0.068, 0.1, 0.35, -1.75],
    [0.74, "bolt", -0.06, 0.02, 0.08, 0.1, 0.35, -1.4], [0.9, "support", 0, 0, 0, 0, 0, 0], [1, "support", 0, 0, 0, 0, 0, 0],
  ],
  null,
];
// ...and the bolt, or the slide: 0 shut, 1 all the way back.
const DRAW_BOLT = [
  [[0, 0], [0.53, 0], [0.625, 1], [0.645, 1], [0.66, 0], [1, 0]],
  [[0, 0], [0.6, 0], [0.7, 1], [0.725, 1], [0.745, 0], [1, 0]],
  [[0, 0], [1, 0]],
];
/** The knife turns once round in the fingers on its way up. */
const KNIFE_SPIN = [[0, Math.PI * 2], [0.2, Math.PI * 2], [0.74, 0], [1, 0]];

// ---- the reloads, over the reload time ----
const RELOAD = [
  [
    [0, 0, 0, 0, 0, 0, 0], [0.1, 0.004, 0.036, -0.045, 0.02, 0.03, -0.5], [0.2, 0.0, 0.05, -0.05, 0.02, 0.02, -0.6],
    [0.42, 0.002, 0.036, -0.045, 0.02, 0.03, -0.5], [0.6, 0.0, 0.046, -0.05, 0.02, 0.02, -0.58], [0.645, 0.0, 0.062, -0.05, 0.035, 0.02, -0.58],
    [0.72, 0.0, 0.02, -0.02, 0.02, 0.05, -0.4], [0.8, -0.006, 0.014, 0.0, 0.03, 0.06, -0.36], [0.86, -0.006, 0.004, 0.036, 0.02, 0.05, -0.3],
    [0.905, -0.004, 0.006, -0.014, 0.03, 0.01, -0.08], [0.97, 0, 0, 0, 0, 0, 0], [1, 0, 0, 0, 0, 0, 0],
  ],
  [
    [0, 0, 0, 0, 0, 0, 0], [0.12, 0.006, 0.062, 0.0, 0.22, 0.04, -0.42], [0.3, 0.006, 0.058, 0.0, 0.24, 0.05, -0.46],
    [0.52, 0.006, 0.06, 0.0, 0.2, 0.05, -0.48], [0.575, 0.006, 0.08, 0.0, 0.25, 0.05, -0.48], [0.68, -0.004, 0.024, 0.02, 0.14, 0.05, -0.42],
    [0.8, -0.008, 0.008, 0.045, 0.08, 0.05, -0.32], [0.86, -0.004, 0.008, -0.012, 0.05, 0.02, -0.06], [0.95, 0, 0, 0, 0, 0, 0], [1, 0, 0, 0, 0, 0, 0],
  ],
  null,
];
const RELOAD_LEFT = [
  [
    [0, "support", 0, 0, 0, 0, 0, 0], [0.1, "mag", -0.012, -0.07, -0.01, 0.2, 0.1, -1.1], [0.15, "mag", -0.008, -0.07, -0.01, 0.2, 0.1, -1.2],
    [0.2, "mag", -0.02, -0.15, 0.01, 0.2, 0.1, -1.2], [0.31, "mag", -0.12, -0.42, 0.14, 0.4, 0.2, -1.0], [0.4, "mag", -0.12, -0.42, 0.14, 0.4, 0.2, -1.0],
    [0.55, "mag", -0.016, -0.14, 0.012, 0.2, 0.1, -1.2], [0.645, "mag", -0.008, -0.07, -0.01, 0.2, 0.1, -1.2], [0.68, "mag", -0.03, -0.07, -0.01, 0.2, 0.1, -1.1],
    [0.76, "bolt", -0.03, -0.004, 0.0, 0.2, 0.2, -1.2], [0.8, "bolt", -0.03, -0.004, 0.0, 0.2, 0.2, -1.2], [0.87, "bolt", -0.034, -0.002, 0.078, 0.2, 0.3, -1.2],
    [0.9, "bolt", -0.06, -0.004, 0.09, 0.2, 0.3, -1.1], [0.98, "support", 0, 0, 0, 0, 0, 0], [1, "support", 0, 0, 0, 0, 0, 0],
  ],
  [
    [0, "support", 0, 0, 0, 0, 0, 0], [0.16, "mag", -0.12, -0.4, 0.12, 0.3, 0.2, -0.6], [0.34, "mag", -0.12, -0.4, 0.12, 0.3, 0.2, -0.6],
    [0.48, "mag", -0.004, -0.17, 0.012, 0.2, 0.1, -0.3], [0.575, "mag", 0, -0.075, 0.012, 0.2, 0.1, -0.2], [0.62, "mag", -0.02, -0.09, 0.012, 0.2, 0.1, -0.4],
    [0.72, "bolt", -0.018, 0.026, 0.012, 0.1, 0.3, -1.6], [0.8, "bolt", -0.02, 0.028, 0.05, 0.1, 0.3, -1.6], [0.84, "bolt", -0.05, 0.02, 0.07, 0.1, 0.3, -1.4],
    [0.95, "support", 0, 0, 0, 0, 0, 0], [1, "support", 0, 0, 0, 0, 0, 0],
  ],
  null,
];
const RELOAD_BOLT = [
  [[0, 0], [0.8, 0], [0.868, 1], [0.878, 1], [0.892, 0], [1, 0]],
  [[0, 1], [0.8, 1], [0.812, 1], [0.826, 0], [1, 0]], // an empty sidearm's slide stands open until it is let go
  [[0, 0], [1, 0]],
];
/** Where the magazine is over a reload: in the left hand from `out` to `in`, out of sight from `gone` to `back`. */
const MAG = [
  { out: 0.15, gone: 0.31, back: 0.4, in: 0.645, falls: false },
  { out: 0.08, gone: 0.24, back: 0.34, in: 0.575, falls: true }, // the sidearm's old one just drops out
  null,
];

// ---- the knife, in seconds from the swing: the hit is already done, so the blade starts across at once ----
// Between two slashes the hand waits on the side it ended on; the next one comes back from there.
const SLASH = [
  [0, 0.0, 0.05, -0.05, -0.32, -0.35, -1.2], [0.07, -0.24, 0.02, -0.1, -0.5, 0.9, -1.5],
  [0.15, -0.33, -0.03, -0.05, -0.55, 1.3, -1.35], [0.36, -0.27, -0.03, -0.02, -0.25, 0.45, -0.9], [0.8, -0.27, -0.03, -0.02, -0.25, 0.45, -0.9],
  [1.12, 0, 0, 0, 0, 0, 0],
];
const BACKHAND = [
  [0, -0.25, 0.03, -0.09, -0.46, 0.7, 1.2], [0.075, 0.0, 0.03, -0.1, -0.48, -0.75, 1.35],
  [0.15, 0.08, -0.01, -0.03, -0.45, -1.15, 1.1], [0.42, 0, 0, 0, 0, 0, 0], [0.7, 0, 0, 0, 0, 0, 0],
];
const STAB = [
  [0, -0.05, 0.05, -0.04, -0.5, -0.32, -0.5], [0.05, -0.105, 0.062, -0.24, -0.46, -0.36, -1.0], [0.16, -0.105, 0.05, -0.25, -0.44, -0.34, -1.25],
  [0.24, -0.09, 0.02, -0.13, -0.35, -0.2, -1.0], [0.5, 0, 0, 0, 0, 0, 0], [0.7, 0, 0, 0, 0, 0, 0],
];
const SWINGS = { slash: SLASH, backhand: BACKHAND, stab: STAB };
const BACKHAND_WITHIN = 0.95; // a swing this soon after a slash comes back the other way

// ---- the sounds of one's own hands, each at its place in the movement ----
const DRAW_CUES = [
  [[0.02, "switch"], [0.65, "rack"]], [[0.02, "switch"], [0.735, "slide"]], [[0.02, "switch"], [0.3, "blade"]],
];
const RELOAD_CUES = [
  [[0.16, "magout"], [0.645, "magin"], [0.885, "rack"]], [[0.08, "magout"], [0.575, "magin"], [0.815, "slide"]], [],
];

/** The push of a shot on [x, y, z, rx, ry, rz], as speeds; the sideways ones change sides from shot to shot. */
const KICK = [
  [0.1, 0.12, 1.55, 1.5, 0.35, 0.9],
  [0.08, 0.35, 1.3, 5.6, 0.4, 1.1],
  [0, 0, 0, 0, 0, 0],
];

function compileLeft(rows, points) {
  return rows && rows.map(([t, at, x, y, z, rx, ry, rz]) => {
    const p = at === "mag" ? points.magAt : at === "bolt" ? points.boltAt : points.support;
    return [t, p[0] + x, p[1] + y, p[2] + z, rx, ry, rz];
  });
}

const clamp = (v, m) => (v < -m ? -m : v > m ? m : v);
const wrap = (a) => a - 2 * Math.PI * Math.floor((a + Math.PI) / (2 * Math.PI));

export class ViewMotion {
  /** points: per weapon id, the model's `support`, `magAt` and `boltAt` (weaponmodels.js), in its own space. */
  constructor(points) {
    this.points = points;
    this.drawLeft = DRAW_LEFT.map((rows, id) => compileLeft(rows, points[id]));
    this.reloadLeft = RELOAD_LEFT.map((rows, id) => compileLeft(rows, points[id]));
    // What to draw, refreshed by update().
    this.shown = RIFLE; // the weapon in sight
    this.gun = new Float64Array(6); // its pose
    this.left = new Float64Array(6); // the left hand's, in the weapon's space...
    this.free = 0; // ...and how far it has let go of the weapon (0 to 1): the knife, a canister held up
    this.lift = 0; // a canister held up (0 to 1)
    this.mag = new Float64Array(3); // the magazine's offset from its place
    this.magSeen = true;
    this.bolt = 0; // 0 shut, 1 back
    this.spin = 0; // the knife's turn in the fingers
    this.lowered = 0; // 1: the weapon is out of sight, the hands are on something else
    this.swing = null; // "slash", "backhand" or "stab" while one runs...
    this.swingAge = Infinity; // ...and its seconds
    this.cues = []; // the sounds that fell in this frame, emptied by the next update

    this.track = new Springs(6); // the draw's, reload's and swing's part
    this.leftTrack = new Springs(6);
    this.kick = new Springs(6);
    this.freeSpring = new Spring();
    this.liftSpring = new Spring();
    this.lowSpring = new Spring();
    this.magHold = new Spring(); // 1: the magazine is in the left hand
    this.sway = new Springs(4); // the view's turn: x, y, ry, rx
    this.lean = new Springs(3); // x, z, rz with the strafe and the run
    this.airSpring = new Spring();
    this.paceSpring = new Spring();
    this.boltAge = Infinity;
    this.stride = 0;
    this.side = 1;
    this.target = new Float64Array(6);
    this.leftTarget = new Float64Array(6);
    this.one = new Float64Array(1);
    this.zero = new Float64Array(6);
    this.swayTarget = new Float64Array(4);
    this.leanTarget = new Float64Array(3);
    this.magFrom = new Float64Array(3);
    this.reset();
  }

  /** Everything at rest with a weapon in hand: another player's eyes, a jump in time. */
  reset(weapon = RIFLE) {
    this.shown = weapon;
    this.away = 0; // seconds the old weapon has been going down
    this.track.set(this.zero);
    const s = this.points[weapon].support;
    this.leftTarget.set([s[0], s[1], s[2], 0, 0, 0]);
    this.leftTrack.set(this.leftTarget);
    this.kick.set(this.zero);
    this.freeSpring.set(weapon === KNIFE ? 1 : 0);
    this.liftSpring.set(0);
    this.lowSpring.set(0);
    this.magHold.set(0);
    this.sway.set([0, 0, 0, 0]);
    this.lean.set([0, 0, 0]);
    this.airSpring.set(0);
    this.paceSpring.set(0);
    this.boltAge = Infinity;
    this.swing = null;
    this.swingAge = Infinity;
    this.lastDraw = 1;
    this.lastReload = null;
    this.lastYaw = null;
    this.lastPitch = 0;
    this.wasGrounded = true;
    this.fallSpeed = 0;
    this.fresh = true; // the first update sounds no cue for what was already under way
    this.cues.length = 0;
  }

  /** A shot from the weapon in hand. */
  fire() {
    const k = KICK[this.shown];
    this.side = -this.side;
    for (let i = 0; i < 6; i++) this.kick.list[i].kick(i === 0 || i >= 4 ? k[i] * this.side : k[i]);
    this.boltAge = 0;
  }

  /** A swing of the knife; `back`: it struck from behind. Two in a row go across and back. */
  strike(back) {
    const again = this.swing === "slash" && this.swingAge < BACKHAND_WITHIN;
    this.swing = back ? "stab" : again ? "backhand" : "slash";
    this.swingAge = 0;
  }

  /**
   * One frame. `s`: {weapon, wanted (asked for, not yet held, or null), drawLeft, drawTime, reloadLeft, reloadTime (the
   * held weapon's), empty (nothing in the magazine), right, forward (m/s), moved (metres since the last frame),
   * onGround, vy, crouch, yaw, pitch (the view), busy (the hands are on the map or the device), lift (a canister held
   * up), still (reduced motion)}.
   */
  update(s, dt) {
    this.cues.length = 0;
    const goal = s.wanted ?? s.weapon;
    this.choose(goal, dt);
    const settled = this.shown === s.weapon;
    const putAway = this.shown !== goal;

    // Where the game's clocks say the weapon should be.
    const draw = putAway ? 0 : settled ? drawProgress(s.drawLeft, s.drawTime) : 0;
    const reload = settled && !putAway && this.shown !== KNIFE ? reloadProgress(s.reloadLeft, s.reloadTime) : null;
    this.swingAge += dt;
    this.boltAge += dt;
    this.sound(settled && !putAway, draw, reload);
    let response = 0.085;
    this.bolt = 0;
    this.spin = 0;
    if (putAway) {
      this.target.set(LOW[this.shown]);
      response = 0.24;
      this.swing = null;
    } else if (draw < 1) {
      sampleTrack(DRAW[this.shown], s.still ? smooth(draw) * 0.88 : draw, this.target);
      this.bolt = sampleTrack(DRAW_BOLT[this.shown], draw, this.one)[0];
      if (this.shown === KNIFE && !s.still) this.spin = sampleTrack(KNIFE_SPIN, draw, this.one)[0];
      this.swing = null;
    } else if (reload !== null) {
      sampleTrack(RELOAD[this.shown], reload, this.target);
      this.bolt = sampleTrack(RELOAD_BOLT[this.shown], reload, this.one)[0];
    } else if (this.swing !== null && this.shown === KNIFE) {
      sampleTrack(SWINGS[this.swing], this.swingAge, this.target);
      response = 0.045;
      const rows = SWINGS[this.swing];
      if (this.swingAge > rows[rows.length - 1][0]) this.swing = null;
    } else {
      this.target.fill(0);
      if (this.shown === SIDEARM && s.empty) this.bolt = 1; // it stands open on an empty magazine
    }
    // A shot throws the bolt back and lets it shut.
    if (this.boltAge < 0.07) this.bolt = Math.max(this.bolt, 1 - smooth((this.boltAge - 0.02) / 0.05));
    this.track.step(this.target, response, 1, dt);

    this.moveLeft(s, settled && !putAway, draw, reload, dt);
    this.moveMagazine(settled && !putAway, putAway, reload, dt);
    this.compose(s, dt);
    this.fresh = false;
  }

  /** The weapon in sight goes down first; the new one comes up in its place. */
  choose(goal, dt) {
    if (this.shown === goal) {
      this.away = 0;
      return;
    }
    this.away += dt;
    if (this.away < PUT_AWAY && this.track.x[1] > LOW[this.shown][1] * RISE_FROM) return;
    this.shown = goal;
    this.away = 0;
    this.track.set(RISE[goal]);
    this.magHold.set(0);
    this.freeSpring.set(goal === KNIFE ? 1 : 0);
    const p = this.points[goal].support;
    this.leftTarget.set([p[0], p[1], p[2], 0, 0, 0]);
    this.leftTrack.set(this.leftTarget);
    this.boltAge = Infinity;
  }

  /** The cues the draw or the reload has passed since the last frame. */
  sound(current, draw, reload) {
    if (!current) {
      this.lastDraw = 0;
      this.lastReload = null;
      return;
    }
    if (!this.fresh) {
      if (draw < 1 || this.lastDraw < 1) this.passed(DRAW_CUES[this.shown], draw < this.lastDraw ? 0 : this.lastDraw, draw);
      if (reload !== null) this.passed(RELOAD_CUES[this.shown], this.lastReload === null || reload < this.lastReload ? 0 : this.lastReload, reload);
      if (draw >= 1 && this.lastDraw < 1) this.kick.list[2].kick(-0.35); // ready: it is pushed home
    }
    this.lastDraw = draw;
    this.lastReload = reload;
  }

  passed(cues, from, to) {
    for (const [at, kind] of cues) if (at > from && at <= to) this.cues.push(kind);
  }

  moveLeft(s, current, draw, reload, dt) {
    const id = this.shown;
    const rows = !current ? null : draw < 1 ? this.drawLeft[id] : reload !== null ? this.reloadLeft[id] : null;
    if (rows) sampleTrack(rows, draw < 1 ? draw : reload, this.leftTarget);
    else {
      const p = this.points[id].support;
      this.leftTarget[0] = p[0];
      this.leftTarget[1] = p[1];
      this.leftTarget[2] = p[2];
      this.leftTarget[3] = this.leftTarget[4] = this.leftTarget[5] = 0;
    }
    this.leftTrack.step(this.leftTarget, 0.075, 1, dt);
    for (let i = 0; i < 6; i++) this.left[i] = this.leftTrack.x[i];
    this.lift = this.liftSpring.step(s.lift ? 1 : 0, 0.24, 0.82, dt);
    this.free = Math.min(1, Math.max(this.freeSpring.step(id === KNIFE ? 1 : 0, 0.18, 1, dt), this.lift, 0));
  }

  /**
   * The magazine rides in the left hand while it is out. A reload cut short by a switch leaves it where it was: the
   * weapon goes down like that.
   */
  moveMagazine(current, putAway, reload, dt) {
    const rule = MAG[this.shown];
    if (!rule) return;
    if (putAway) return;
    const out = current && reload !== null && reload >= rule.out && reload < rule.in;
    this.magSeen = !(out && reload >= rule.gone && reload < rule.back);
    const p = this.points[this.shown].magAt;
    if (out && rule.falls && reload < rule.back) {
      const t = (reload - rule.out) / (rule.gone - rule.out);
      this.mag[0] = -0.02 * t;
      this.mag[1] = -0.62 * t * t - 0.08 * t;
      this.mag[2] = 0.05 * t;
      this.magHold.set(1);
      return;
    }
    const hold = out ? 1 : 0;
    const k = Math.min(1, Math.max(0, this.magHold.step(hold, out ? 0.04 : 0.05, 1, dt)));
    // Held where the hand closes on it: 7 cm down its side for the rifle, under its foot for the sidearm.
    const grab = this.shown === RIFLE ? -0.07 : -0.075;
    this.mag[0] = clamp((this.left[0] - p[0] + 0.008) * k, 1);
    this.mag[1] = (this.left[1] - p[1] - grab) * k;
    this.mag[2] = (this.left[2] - p[2] + (this.shown === RIFLE ? 0.01 : -0.012)) * k;
    if (this.mag[1] > 0) this.mag[1] = 0;
  }

  compose(s, dt) {
    const rest = REST[this.shown];
    const low = this.lowSpring.step(s.busy ? 1 : 0, 0.26, 1, dt);
    this.lowered = Math.min(1, Math.max(0, low));
    const kick = this.kick.step(this.zero, this.shown === RIFLE ? 0.13 : 0.17, 0.72, dt);
    const g = this.gun;
    const t = this.track.x;
    for (let i = 0; i < 6; i++) g[i] = rest[i] + t[i] + kick[i] + this.lowered * LOW[this.shown][i];
    this.life(s, dt, g);
  }

  /** The body behind the weapon: the stride, the strafe, the turn of the view, a jump and its landing. */
  life(s, dt, g) {
    if (s.onGround && !this.wasGrounded && !s.still) this.kick.list[1].kick(-clamp(this.fallSpeed * 0.16, 0.85));
    this.wasGrounded = s.onGround;
    this.fallSpeed = s.onGround ? 0 : Math.max(0, -s.vy);
    const turn = this.lastYaw === null || !(dt > 0) ? 0 : wrap(s.yaw - this.lastYaw) / dt;
    const nod = this.lastYaw === null || !(dt > 0) ? 0 : (s.pitch - this.lastPitch) / dt;
    this.lastYaw = s.yaw;
    this.lastPitch = s.pitch;
    if (s.still) return;

    const w = this.swayTarget; // the hands follow the view a little late; the shot does not care
    w[0] = clamp(turn * 0.0022, 0.012);
    w[1] = clamp(-nod * 0.0022, 0.01);
    w[2] = clamp(-turn * 0.011, 0.05);
    w[3] = clamp(-nod * 0.011, 0.045);
    const sway = this.sway.step(w, 0.2, 0.85, dt);
    const e = this.leanTarget;
    e[0] = clamp(-s.right * 0.0013, 0.009);
    e[1] = clamp(-s.forward * 0.0016, 0.011);
    e[2] = clamp(-s.right * 0.0075, 0.045);
    const lean = this.lean.step(e, 0.3, 0.9, dt);
    const air = this.airSpring.step(s.onGround ? 0 : clamp(-s.vy * 0.0034, 0.017), 0.16, 1, dt);

    const speed = Math.hypot(s.right, s.forward);
    const pace = this.paceSpring.step(s.onGround ? Math.min(1.3, speed / RUN) : 0, 0.22, 1, dt);
    this.stride = (this.stride + (2 * Math.PI * s.moved) / STRIDE) % (2 * Math.PI);
    const c = Math.sin(this.stride);
    const d = Math.cos(2 * this.stride);
    const busyHands = this.track.x[1] < -0.02 ? 0.5 : 1;
    const wide = this.shown === KNIFE ? 1.9 : 1;
    const b = pace * busyHands;
    g[0] += sway[0] + lean[0] + b * wide * 0.0072 * c;
    g[1] += sway[1] + air + b * wide * 0.0042 * d - b * 0.004 - s.crouch * 0.004;
    g[2] += -lean[1] + (this.shown === KNIFE ? 0.012 * b * c : 0);
    g[3] += sway[3] + b * 0.006 * d - air * 1.6;
    g[4] += sway[2] + b * wide * 0.006 * c;
    g[5] += lean[2] + b * wide * 0.012 * c + s.crouch * 0.05;
  }
}
