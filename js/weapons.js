// The rifle, the sidearm and the knife (a hello with `weapons`): what the page needs to know of the rule, the switch as a
// person asks for it, and the wheel. Pure: no DOM, no three.js.
//
// Everybody carries all three. A switch travels in the reload column of the keys (0 nothing, 1 reload, 2 + the weapon's
// id); the server decides, and every snap says what each player holds (`weapon`), how long until it can be used
// (`draw_left`) and the sidearm's ammunition. A game without hello.weapons has none of this.

export const RIFLE = 0;
export const SIDEARM = 1;
export const KNIFE = 2;
export const WEAPON_NAMES = ["rifle", "sidearm", "knife"];
/** Added to a weapon's id in the reload column of the keys (core KEY_SWITCH). */
export const KEY_SWITCH = 2;

/** KeyboardEvent.code -> the weapon it takes in hand. */
export const weaponBindings = { Digit1: RIFLE, Digit2: SIDEARM, Digit3: KNIFE };

/** The hello's `weapons` (the rule on), or null (the rule off). */
export function weaponsOf(hello) {
  return hello && hello.weapons && typeof hello.weapons === "object" ? hello.weapons : null;
}

const RIFLE_ONLY = { rifle: {}, sidearm: {}, knife: {} };

/**
 * What the page draws its players and their hands from: the hello's weapons, or, in a friends match without that rule,
 * the rifle alone, so that match has the same look. null: the older look. Never the rule itself: ask weaponsOf for that.
 */
export function drawnWeapons(hello, friends) {
  return weaponsOf(hello) ?? (hello && friends ? RIFLE_ONLY : null);
}

/** What a player holds: a weapon's id; the rifle in a game without the rule. */
export function heldBy(p) {
  const w = p?.weapon;
  return w === SIDEARM || w === KNIFE ? w : RIFLE;
}

/** The hello's numbers for a weapon id ({speed, draw, magazine, reload, ...}), or an empty object. */
export function weaponRule(weapons, id) {
  return weapons?.[WEAPON_NAMES[id]] ?? {};
}

/** How far a draw is, 0 (just switched) to 1 (ready). */
export function drawProgress(drawLeft, drawTime) {
  if (!(drawLeft > 0) || !(drawTime > 0)) return 1;
  return Math.max(0, 1 - drawLeft / drawTime);
}

/** How far a reload is, 0 to 1, or null when there is none. */
export function reloadProgress(reloadLeft, reloadTime) {
  if (!(reloadLeft > 0) || !(reloadTime > 0)) return null;
  return Math.max(0, Math.min(1, 1 - reloadLeft / reloadTime));
}

/** Milliseconds a switch is asked for when no snap shows it held. */
export const SWITCH_MS = 250;

/**
 * The switch a person asked for. want() on the key; value() is what the reload column of the keys carries, the same on
 * every message until a snap shows the weapon held (seen) or SWITCH_MS pass, so a tap between two messages is not lost.
 * Two switches in quick succession: the snaps may still show the first weapon because the server has not read the
 * first switch yet, so the second one is then asked for its whole time.
 */
export class WeaponSwitch {
  constructor(ms = SWITCH_MS) {
    this.ms = ms;
    this.reset();
  }

  /** A new game, a new round, a death: nothing asked for. */
  reset() {
    this.asked = null; // the id being asked for, else null
    this.until = 0;
    this.held = null; // what the last snap showed
    this.open = false; // the last one asked for has not been seen in the hand yet...
    this.askedAt = -Infinity; // ...and when it was asked for
    this.sure = false; // the first snap that shows it held settles it
  }

  /** A key or the wheel asks for a weapon at time t (ms). Returns whether there is now something to send. */
  want(id, t) {
    const busy = this.open && t - this.askedAt < 2 * this.ms;
    if (!busy && this.held === id) return false; // in the hand already
    this.sure = !busy;
    this.asked = id;
    this.until = t + this.ms;
    this.open = true;
    this.askedAt = t;
    return true;
  }

  /** A snap shows the player holding `id`. */
  seen(id, t) {
    this.held = id;
    if (this.wanted(t) === null || !this.sure || this.asked !== id) return;
    this.asked = null;
    this.open = false;
  }

  /** The weapon asked for and not yet held, or null. */
  wanted(t) {
    if (this.asked !== null && t >= this.until) {
      this.asked = null;
      if (!this.sure) this.open = false; // asked for its whole time: what the snaps show now is the answer
    }
    return this.asked;
  }

  /** What goes in the reload column: the switch, else `reload` (0 or 1): a switch wins over a reload. */
  value(t, reload = 0) {
    const id = this.wanted(t);
    return id === null ? reload : KEY_SWITCH + id;
  }

  /** The weapon the next step of the wheel starts from: the one asked for, else the one held. */
  current(t) {
    return this.wanted(t) ?? this.held ?? RIFLE;
  }
}

const WHEEL_STEP = 50; // pixels of the wheel that change the weapon once
const WHEEL_UNIT = [1, 33, 300]; // by WheelEvent.deltaMode: pixels, lines, pages
const WHEEL_REST = 180; // ms after a change in which the wheel does nothing: a trackpad glides on for a while
const WHEEL_FORGET = 250; // ms after which a half step is forgotten

/** The mouse wheel through the three weapons: toward you the next one, away the one before, round and round. */
export class WeaponWheel {
  constructor() {
    this.sum = 0;
    this.changedAt = -Infinity;
    this.turnedAt = -Infinity;
  }

  /** A turn of the wheel at time t (ms) with `current` in hand: the weapon to take, or null. */
  turn(deltaY, deltaMode, current, t) {
    if (!Number.isFinite(deltaY) || deltaY === 0) return null;
    if (t - this.changedAt < WHEEL_REST) return null;
    const pixels = deltaY * (WHEEL_UNIT[deltaMode] ?? 1);
    if (t - this.turnedAt > WHEEL_FORGET || Math.sign(pixels) !== Math.sign(this.sum)) this.sum = 0;
    this.turnedAt = t;
    this.sum += pixels;
    if (Math.abs(this.sum) < WHEEL_STEP) return null;
    const step = this.sum > 0 ? 1 : 2;
    this.sum = 0;
    this.changedAt = t;
    return (current + step) % WEAPON_NAMES.length;
  }
}
