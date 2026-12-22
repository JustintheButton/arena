// The keyboard overlay: the keys a player holds, taps that have just ended, the last two seconds of
// keys, the turn of the tick and the speed. Everything above KeysPanel is pure (no DOM): the snap's
// `inputs` go into a KeyTrace, and KeyTrace.view and KeyTrace.runs say what to draw. KeysPanel at
// the end draws it into the page, writing to the DOM only what changed.

import { DEFAULT_PLAYERS, teamOf } from "./protocol.js";

/** The keys drawn, as bit numbers. Forward and back are the forward axis, A and D the right axis. */
export const KEY = { W: 0, A: 1, S: 2, D: 3, WALK: 4, CROUCH: 5, JUMP: 6, FIRE: 7, RELOAD: 8, USE: 9 };
export const KEY_COUNT = 10;
/** The rows of the history strip, top to bottom. */
export const HISTORY_KEYS = [KEY.W, KEY.A, KEY.S, KEY.D, KEY.WALK, KEY.CROUCH, KEY.JUMP, KEY.FIRE, KEY.USE];
const HISTORY_LABELS = ["W", "A", "S", "D", "walk", "crouch", "jump", "fire", "use"];

/** How bright a released key starts its fade, as a share of a held key's brightness. */
export const FADE_PEAK = 0.55;
/** A turn this big in one tick (radians; 4 degrees, 256 degrees a second) or bigger puts the dot at the edge. */
export const FULL_TURN = (4 * Math.PI) / 180;

/** The bits of the keys held in one `inputs` row (forward, right, walk, crouch, jump, fire, reload, use, dyaw, dpitch). */
export function keyBits(row) {
  let bits = 0;
  if (row[0] > 0) bits |= 1 << KEY.W;
  else if (row[0] < 0) bits |= 1 << KEY.S;
  if (row[1] > 0) bits |= 1 << KEY.D;
  else if (row[1] < 0) bits |= 1 << KEY.A;
  if (row[2]) bits |= 1 << KEY.WALK;
  if (row[3]) bits |= 1 << KEY.CROUCH;
  if (row[4]) bits |= 1 << KEY.JUMP;
  if (row[5]) bits |= 1 << KEY.FIRE;
  if (row[6] === 1) bits |= 1 << KEY.RELOAD; // above 1 it is a switch of weapon (hello.weapons), not a reload
  if (row[7]) bits |= 1 << KEY.USE;
  return bits;
}

/**
 * Where the turn dot sits for one tick's turn, in `out` ({x, y}, x to the right, y up, within the unit
 * circle). It points the way the view turned (a negative yaw turns right). Its distance from the centre
 * grows with the square root of the turn and reaches the edge at FULL_TURN, so tracking a target is
 * plainly off centre and a flick pins at the edge.
 */
export function turnDot(dyaw, dpitch, out) {
  const m = Math.hypot(dyaw, dpitch);
  if (!(m > 0)) {
    out.x = 0;
    out.y = 0;
    return out;
  }
  const r = Math.min(1, Math.sqrt(m / FULL_TURN));
  out.x = (-dyaw / m) * r;
  out.y = (dpitch / m) * r;
  return out;
}

/** Speed along the floor (m/s); y is up. */
export function horizontalSpeed(vel) {
  return Math.hypot(vel[0], vel[2]);
}

/** Whether a speed costs accuracy: above the server's move_spread_min_speed (never when it is not given). */
export function isFast(speed, threshold) {
  return typeof threshold === "number" && speed > threshold;
}

/** Whether the overlay starts shown: `?keys=1` or `?keys=0` decides; otherwise on, except for a person playing. */
export function keysDefault(param, playing) {
  if (param === "1") return true;
  if (param === "0") return false;
  return !playing;
}

/** A view to pass to KeyTrace.view, made once and filled again every frame. */
export function newKeyView() {
  return {
    present: false, // the tick has inputs; false hides the overlay
    held: new Uint8Array(KEY_COUNT), // 1 while the key is held
    level: new Float64Array(KEY_COUNT), // 1 held, FADE_PEAK down to 0 while fading after a release, else 0
    dyaw: 0,
    dpitch: 0,
    dotX: 0,
    dotY: 0,
    _dot: { x: 0, y: 0 },
  };
}

/**
 * The inputs of the recent ticks, for every player (`players` of them: 4 in a 2v2 game), kept in fixed arrays
 * (nothing is allocated per snapshot or per frame). Fed every snapshot in order; a tick that does not follow the
 * last one (a seek, a new match) starts it again, as the timeline does.
 */
export class KeyTrace {
  /**
   * @param {object} [opts]
   * @param {number} [opts.tickRate=64]
   * @param {number} [opts.historySeconds=2] how far back the history strip reaches
   * @param {number} [opts.fadeSeconds=0.25] how long a released key takes to fade out
   * @param {number} [opts.players=DEFAULT_PLAYERS] the game's slots (the hello's), two teams of 1 to 5
   */
  constructor({ tickRate = 64, historySeconds = 2, fadeSeconds = 0.25, players = DEFAULT_PLAYERS } = {}) {
    this.players = players;
    this.history = Math.max(1, Math.round(historySeconds * tickRate));
    this.fadeTicks = Math.max(1, fadeSeconds * tickRate);
    // Room for the history behind a frame drawn some ticks behind the newest snapshot.
    this.size = 2 * this.history + 64;
    this.ticks = new Float64Array(this.size); // the tick held in each place, NaN for none
    this.has = new Uint8Array(this.size); // 1 if that snapshot had inputs
    this.bits = new Uint16Array(this.size * players);
    this.turn = new Float64Array(this.size * players * 2);
    this.clear();
  }

  clear() {
    this.ticks.fill(NaN);
    this.has.fill(0);
    this.newest = null;
  }

  /** Adds a snapshot's inputs (or their absence). A repeated tick is ignored. */
  push(snap) {
    const tick = snap.tick;
    if (this.newest !== null) {
      if (tick === this.newest) return;
      if (tick !== this.newest + 1) this.clear();
    }
    this.newest = tick;
    const i = tick % this.size;
    this.ticks[i] = tick;
    const inputs = snap.inputs;
    this.has[i] = inputs ? 1 : 0;
    if (!inputs) return;
    for (let slot = 0; slot < this.players; slot++) {
      const row = inputs[slot];
      this.bits[i * this.players + slot] = keyBits(row);
      this.turn[(i * this.players + slot) * 2] = row[8];
      this.turn[(i * this.players + slot) * 2 + 1] = row[9];
    }
  }

  /** The place of a tick's inputs, or -1 if the trace has no inputs for it. */
  _at(tick) {
    if (!(tick >= 0)) return -1;
    const i = tick % this.size;
    return this.ticks[i] === tick && this.has[i] ? i : -1;
  }

  /** The key bits of a slot on a tick, or -1 if unknown. */
  bitsAt(slot, tick) {
    const i = this._at(tick);
    return i < 0 ? -1 : this.bits[i * this.players + slot];
  }

  /**
   * Fills `out` (from newKeyView) with what to draw for a slot: `tick` is the snapshot on screen and
   * `renderTick` the render clock (tick to tick + 1), which times the fades.
   */
  view(slot, tick, renderTick, out) {
    const i = this._at(tick);
    out.present = i >= 0;
    if (i < 0) {
      out.held.fill(0);
      out.level.fill(0);
      out.dyaw = out.dpitch = out.dotX = out.dotY = 0;
      return out;
    }
    const now = this.bits[i * this.players + slot];
    const r = Math.max(renderTick, tick);
    const back = Math.ceil(this.fadeTicks) + 1;
    for (let k = 0; k < KEY_COUNT; k++) {
      const bit = 1 << k;
      if (now & bit) {
        out.held[k] = 1;
        out.level[k] = 1;
        continue;
      }
      out.held[k] = 0;
      out.level[k] = 0;
      for (let t = tick - 1; t >= tick - back; t--) {
        const b = this.bitsAt(slot, t);
        if (b < 0) break;
        if (b & bit) {
          const age = r - (t + 1); // ticks since it was let go
          out.level[k] = Math.max(0, FADE_PEAK * (1 - age / this.fadeTicks));
          break;
        }
      }
    }
    out.dyaw = this.turn[(i * this.players + slot) * 2];
    out.dpitch = this.turn[(i * this.players + slot) * 2 + 1];
    turnDot(out.dyaw, out.dpitch, out._dot);
    out.dotX = out._dot.x;
    out.dotY = out._dot.y;
    return out;
  }

  /**
   * The marks of one key in the history ending at `tick`: each run of ticks it was held, as a pair of
   * ages (ticks before `tick`; 0 is `tick` itself), older end first. Written into `out` (an Int32Array
   * with room for 2 * history numbers); returns how many runs. Ticks without inputs end a run.
   */
  runs(slot, tick, key, out) {
    const bit = 1 << key;
    let n = 0;
    let start = -1; // the older end of the run being followed, while in one
    for (let age = this.history - 1; age >= 0; age--) {
      const b = this.bitsAt(slot, tick - age);
      const on = b >= 0 && (b & bit) !== 0;
      if (on && start < 0) start = age;
      if (!on && start >= 0) {
        out[2 * n] = start;
        out[2 * n + 1] = age + 1;
        n++;
        start = -1;
      }
    }
    if (start >= 0) {
      out[2 * n] = start;
      out[2 * n + 1] = 0;
      n++;
    }
    return n;
  }
}

// ---- the panel ----

const LEVEL_STEPS = 40; // a fade is written to the page in steps this fine
const ROW_PX = 9; // history row pitch, CSS pixels: a 7 px mark and a 2 px gap
const TICK_PX = 1.5; // history width per tick, CSS pixels
const SCALE = 2; // canvas pixels per CSS pixel
const HISTORY_COLORS = { [KEY.FIRE]: "#ff6b73" };
const HISTORY_COLOR = "#e8ecf2";
const COMPACT_KEYS = [KEY.WALK, KEY.CROUCH, KEY.JUMP, KEY.FIRE, KEY.RELOAD, KEY.USE];
const COMPACT_LABELS = ["w", "c", "j", "f", "r", "e"];
const COMPACT_TITLES = ["walk", "crouch", "jump", "fire", "reload", "use"];

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** A key cap with a fill layer whose opacity is the key's level; `held` makes it solid. */
function keyCap(className, label, title) {
  const root = el("span", className);
  const fill = el("i", "kfill");
  root.append(fill, el("b", "", label));
  if (title) root.title = title;
  return { root, fill, held: -1, step: -1 };
}

function setKey(cap, held, level) {
  if (cap.held !== held) {
    cap.held = held;
    cap.root.classList.toggle("held", held === 1);
  }
  const step = held ? LEVEL_STEPS : Math.round(level * LEVEL_STEPS);
  if (cap.step !== step) {
    cap.step = step;
    cap.fill.style.opacity = String(step / LEVEL_STEPS);
  }
}

/** The W A S D cluster: an empty corner, W, an empty corner, then A S D. */
function wasd(className, labels) {
  const grid = el("span", className);
  const caps = [];
  const order = [null, KEY.W, null, KEY.A, KEY.S, KEY.D];
  for (const k of order) {
    if (k === null) {
      grid.append(el("span", "kgap"));
      continue;
    }
    const cap = keyCap("kk", labels ? "WASD"[k] : "");
    caps[k] = cap;
    grid.append(cap.root);
  }
  return { grid, caps };
}

/**
 * The overlay. In first person: the followed player's keys (W A S D, walk, crouch, jump, reload, use, the
 * mouse button for fire), the history strip, the turn dot and the speed, in the lower left corner. In
 * the overview cameras: one small cluster per player in its team colour.
 */
export class KeysPanel {
  constructor(root = document.getElementById("keys")) {
    this.root = root;
    this.view = newKeyView();
    this.runsOut = null;
    this.threshold = undefined;
    this.mode = null; // null (hidden), "full" or "compact"
    this.full = null;
    this.compact = [];
  }

  /** Builds the panel for a hello: the history length follows the tick rate; the speed colour, its rules. */
  setup(hello, trace) {
    this.threshold = hello.rules.move_spread_min_speed;
    this.runsOut = new Int32Array(2 * trace.history + 2);
    this.root.replaceChildren();
    this.mode = null;
    this.root.hidden = true;

    // ---- first person ----
    const full = el("div", "keys-full");
    full.title = "Keys the player holds (bright), keys just let go (fading), the last two seconds (strip), "
      + "the turn of this tick (dot) and the speed (K hides it)";
    const top = el("div", "keys-top");
    const cluster = wasd("keys-wasd", true);
    const mods = el("span", "keys-mods");
    const modCaps = [];
    for (const [k, label] of [[KEY.WALK, "walk"], [KEY.CROUCH, "crouch"], [KEY.JUMP, "jump"], [KEY.RELOAD, "reload"], [KEY.USE, "use"]]) {
      const cap = keyCap("kk ksmall", label);
      modCaps[k] = cap;
      mods.append(cap.root);
    }
    const mouse = el("span", "keys-mouse");
    mouse.title = "fire (left mouse button)";
    const fire = keyCap("kbtn", "");
    mouse.append(fire.root, el("span", "kbtn-r"));
    const turn = el("span", "keys-turn");
    turn.title = "turn of this tick";
    const dot = el("i", "kdot");
    turn.append(dot);
    const speed = el("span", "keys-speed");
    const speedNum = el("b", "", "0.0");
    speed.append(speedNum, el("span", "", "m/s"));
    if (typeof this.threshold === "number") speed.title = `m/s along the floor; red above ${this.threshold} m/s, where moving costs accuracy`;
    const aim = el("span", "keys-aim");
    aim.append(turn, speed);
    top.append(cluster.grid, mods, mouse, aim);

    const strip = el("div", "keys-history");
    const labels = el("span", "keys-labels");
    for (const name of HISTORY_LABELS) labels.append(el("span", "", name));
    const canvas = el("canvas", "keys-canvas");
    canvas.width = Math.round(trace.history * TICK_PX * SCALE);
    canvas.height = HISTORY_KEYS.length * ROW_PX * SCALE;
    canvas.style.width = `${canvas.width / SCALE}px`;
    canvas.style.height = `${canvas.height / SCALE}px`;
    strip.append(labels, canvas);
    full.append(top, strip);

    const caps = cluster.caps.slice();
    for (const k of [KEY.WALK, KEY.CROUCH, KEY.JUMP, KEY.RELOAD, KEY.USE]) caps[k] = modCaps[k];
    caps[KEY.FIRE] = fire;
    this.full = { root: full, caps, dot, dotKey: "", speedNum, speed, speedKey: "", fast: null, canvas, ctx: canvas.getContext("2d"), drawn: "" };

    // ---- overview: one cluster per player ----
    const row = el("div", "keys-compact");
    this.compact = hello.slots.map((_, slot) => {
      const box = el("span", `kc team${teamOf(hello, slot)}`);
      box.title = `Player ${slot + 1}: keys held (solid), just let go (faint)`;
      const pad = wasd("kc-wasd", false);
      const marks = el("span", "kc-marks");
      const caps2 = pad.caps.slice();
      COMPACT_KEYS.forEach((k, j) => {
        const cap = keyCap(k === KEY.FIRE ? "kk kc-mark kc-fire" : "kk kc-mark", COMPACT_LABELS[j], COMPACT_TITLES[j]);
        caps2[k] = cap;
        marks.append(cap.root);
      });
      const speedNum2 = el("span", "kc-speed", "0.0");
      box.append(el("span", "kc-slot", String(slot + 1)), pad.grid, marks, speedNum2);
      row.append(box);
      return { root: box, caps: caps2, speedNum: speedNum2, speedKey: "", fast: null, dead: null };
    });
    this.root.append(full, row);
    this.compactRoot = row;
  }

  /**
   * Draws a frame. fpSlot: the player seen in first person, or null for an overview camera. on: the
   * overlay is wanted. Hidden when off, before setup, or when the frame's tick has no inputs.
   */
  update(trace, frame, fpSlot, on) {
    let mode = null;
    if (on && this.full && trace && frame) mode = fpSlot !== null ? "full" : "compact";
    if (mode !== null && trace.bitsAt(0, frame.tick) < 0) mode = null; // no inputs: an older server or recording
    if (mode !== this.mode) {
      this.mode = mode;
      this.root.hidden = mode === null;
      if (this.full) {
        this.full.root.hidden = mode !== "full";
        this.compactRoot.hidden = mode !== "compact";
      }
    }
    if (mode === "full") this.drawFull(trace, frame, fpSlot);
    else if (mode === "compact") for (let s = 0; s < this.compact.length; s++) this.drawCompact(trace, frame, s);
  }

  drawCaps(caps, v) {
    for (let k = 0; k < KEY_COUNT; k++) if (caps[k]) setKey(caps[k], v.held[k], v.level[k]);
  }

  drawSpeed(part, p, digitsOnly) {
    const speed = horizontalSpeed(p.vel);
    const tenths = Math.round(speed * 10);
    if (part.speedKey !== tenths) {
      part.speedKey = tenths;
      part.speedNum.textContent = (tenths / 10).toFixed(1);
    }
    const fast = isFast(speed, this.threshold);
    if (part.fast !== fast) {
      part.fast = fast;
      (digitsOnly ? part.speedNum : part.speed).classList.toggle("fast", fast);
    }
  }

  drawFull(trace, frame, slot) {
    const f = this.full;
    const v = trace.view(slot, frame.tick, frame.renderTick ?? frame.tick, this.view);
    this.drawCaps(f.caps, v);
    const dx = Math.round(v.dotX * 13);
    const dy = Math.round(-v.dotY * 13);
    const dotKey = dx * 100 + dy;
    if (f.dotKey !== dotKey) {
      f.dotKey = dotKey;
      f.dot.style.transform = `translate(${dx}px, ${dy}px)`;
    }
    this.drawSpeed(f, frame.players[slot], false);
    const drawn = slot * 1e9 + frame.tick;
    if (f.drawn !== drawn) {
      f.drawn = drawn;
      this.drawHistory(trace, slot, frame.tick);
    }
  }

  drawHistory(trace, slot, tick) {
    const { ctx, canvas } = this.full;
    const w = canvas.width;
    const step = TICK_PX * SCALE;
    const pitch = ROW_PX * SCALE;
    const bar = pitch - 2 * SCALE;
    ctx.clearRect(0, 0, w, canvas.height);
    ctx.fillStyle = "rgba(255, 255, 255, 0.06)";
    for (let r = 0; r < HISTORY_KEYS.length; r++) ctx.fillRect(0, r * pitch, w, bar);
    for (let r = 0; r < HISTORY_KEYS.length; r++) {
      const key = HISTORY_KEYS[r];
      const n = trace.runs(slot, tick, key, this.runsOut);
      ctx.fillStyle = HISTORY_COLORS[key] ?? HISTORY_COLOR;
      for (let j = 0; j < n; j++) {
        const older = this.runsOut[2 * j];
        const newer = this.runsOut[2 * j + 1];
        const x0 = w - (older + 1) * step;
        ctx.fillRect(x0, r * pitch, (older - newer + 1) * step, bar);
      }
    }
  }

  drawCompact(trace, frame, slot) {
    const c = this.compact[slot];
    const p = frame.players[slot];
    const v = trace.view(slot, frame.tick, frame.renderTick ?? frame.tick, this.view);
    this.drawCaps(c.caps, v);
    this.drawSpeed(c, p, true);
    if (c.dead !== !p.alive) {
      c.dead = !p.alive;
      c.root.classList.toggle("dead", c.dead);
    }
  }
}
