// Keyboard and mouse mapping for play mode. Pure: no DOM.

/** KeyboardEvent.code -> logical name. The left mouse button is "fire" (handled by the caller). */
export const bindings = {
  KeyW: "forward",
  KeyS: "back",
  KeyA: "left",
  KeyD: "right",
  Space: "jump",
  ControlLeft: "crouch",
  KeyC: "crouch",
  ShiftLeft: "walk",
  KeyR: "reload",
  KeyE: "use",
};

const DEG = Math.PI / 180;

/**
 * The eight key values of an `input` message from a set (or array) of logical names.
 * The order is that of the constants in python/arena/schema.py:
 *   forward (-1, 0, 1), right (-1, 0, 1), walk, crouch, jump, fire, reload, use.
 * "back" and "left" are the negative halves of the first two; opposites cancel.
 */
export function keysFromState(held) {
  const has = held instanceof Set ? (n) => held.has(n) : (n) => held.includes(n);
  const b = (n) => (has(n) ? 1 : 0);
  return [
    b("forward") - b("back"),
    b("right") - b("left"),
    b("walk"),
    b("crouch"),
    b("jump"),
    b("fire"),
    b("reload"),
    b("use"),
  ];
}

/**
 * Mouse counts to radians. Moving right gives a negative dyaw (positive yaw turns left),
 * moving down a negative dpitch (positive pitch looks up).
 */
export function mouseToTurn(dx, dy, degPerCount) {
  const k = degPerCount * DEG;
  return { dyaw: dx ? -dx * k : 0, dpitch: dy ? -dy * k : 0 };
}

/**
 * The smoke and the flash (a game whose hello has `abilities`): the keys that place them, apart from `bindings`
 * (they are not among the eight keys of an input message; a place rides in its own `place` field). Held, a key
 * shows where it will land; released, it places there. Q and F are free in play mode: F picks the free camera and Q
 * moves it down only while spectating.
 */
export const placeBindings = {
  KeyQ: "smoke",
  KeyF: "flash",
};

/** Wheel movement (in pixels) that steps the distance once; a line counts 33 pixels, a page 300. */
export const WHEEL_STEP = 50;
const WHEEL_UNIT = [1, 33, 300]; // by WheelEvent.deltaMode: pixels, lines, pages

/**
 * The place keys' state, pure: hold a key (press) to aim, step the distance with the wheel while one is held, let go
 * (release) to place, or cancel (the right button) to drop it. The distance is one of `distances` (the hello's
 * place_dist: those of 5, 10, 15 and 20 m within the game's place_range), the last one used, 10 m at first (the largest
 * when 10 m is not offered); it stays between places and rounds. Under the second flash rule a flash has distances of
 * its own (`flashDistances`: the hello's flash_place_dist) and its own last one; without them it shares the smoke's.
 */
export class Placer {
  constructor(distances = [5, 10, 15, 20], first = 10, flashDistances = null) {
    this.setDistances(distances, first, flashDistances);
    this.holding = null; // "smoke" or "flash" while its key is held, else null
    this.wheelSum = 0;
  }

  /**
   * The distances to step through (a new hello's, rising); the current one is kept if it is one of them, else `first`
   * if offered, else the largest.
   */
  setDistances(distances, first = 10, flashDistances = null) {
    this.distances = distances.length ? [...distances] : [first];
    if (!this.distances.includes(this.dist)) {
      this.dist = this.distances.includes(first) ? first : this.distances[this.distances.length - 1];
    }
    // A flash's own distances (the second flash rule), or null: it shares the smoke's.
    this.flashDistances = flashDistances && flashDistances.length ? [...flashDistances] : null;
    if (this.flashDistances && !this.flashDistances.includes(this.flashDist)) {
      const list = this.flashDistances;
      this.flashDist = list.includes(first) ? first : list[list.length - 1];
    }
  }

  /** The distances `kind` steps through, and its current one. */
  listOf(kind) {
    return kind === "flash" && this.flashDistances ? this.flashDistances : this.distances;
  }

  distOf(kind) {
    return kind === "flash" && this.flashDistances ? this.flashDist : this.dist;
  }

  /** A place key went down: aim that kind (a second key switches to its kind). */
  press(kind) {
    if (kind !== "smoke" && kind !== "flash") return;
    this.holding = kind;
    this.wheelSum = 0;
  }

  /** A place key went up: the place to send, {kind, dist}, when it was the one held; else null. */
  release(kind) {
    if (this.holding === null || this.holding !== kind) return null;
    this.holding = null;
    return { kind, dist: this.distOf(kind) };
  }

  /** The right button: drop the place held, nothing sent. */
  cancel() {
    this.holding = null;
  }

  /**
   * A wheel turn while a key is held (ignored otherwise): away from you (deltaY < 0) steps farther, toward you
   * nearer, one step per WHEEL_STEP pixels, stopping at the first and last distance. Returns whether it changed.
   */
  wheel(deltaY, deltaMode = 0) {
    if (this.holding === null || !Number.isFinite(deltaY) || deltaY === 0) return false;
    const pixels = deltaY * (WHEEL_UNIT[deltaMode] ?? 1);
    if (Math.sign(pixels) !== Math.sign(this.wheelSum)) this.wheelSum = 0;
    this.wheelSum += pixels;
    const list = this.listOf(this.holding);
    let i = list.indexOf(this.distOf(this.holding));
    const before = i;
    while (Math.abs(this.wheelSum) >= WHEEL_STEP) {
      const step = this.wheelSum < 0 ? 1 : -1;
      this.wheelSum += step * WHEEL_STEP;
      i = Math.max(0, Math.min(list.length - 1, i + step));
    }
    if (list === this.distances) this.dist = list[i];
    else this.flashDist = list[i];
    return i !== before;
  }

  /** What is aimed now, {kind, dist}, or null. */
  aimed() {
    return this.holding === null ? null : { kind: this.holding, dist: this.distOf(this.holding) };
  }
}
