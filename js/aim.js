// The player's own view angles, applied at once from the mouse and gently reconciled
// with the server. Pure: time is passed in, never read from a clock.

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

export const MAX_PITCH = 89 * DEG;
const ERROR_LIMIT = 2 * DEG;
const SETTLE_MS = 300;

/** Wraps an angle into (-pi, pi]. */
function wrap(a) {
  return a - TAU * Math.ceil((a - Math.PI) / TAU);
}

export class LocalAim {
  constructor(yaw = 0, pitch = 0) {
    this.yaw = wrap(yaw);
    this.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, pitch));
    this._errSince = null; // when the error first went above the limit
    this._lastMove = -Infinity; // when a turn was last applied
    this._movedUntimed = false; // a turn arrived without a time; stamp it at the next reconcile
  }

  /** Adds a turn in radians. Pass the time if the caller has it. */
  apply(dyaw, dpitch, nowMs) {
    this.yaw = wrap(this.yaw + dyaw);
    this.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, this.pitch + dpitch));
    if (dyaw !== 0 || dpitch !== 0) {
      if (nowMs === undefined) this._movedUntimed = true;
      else this._lastMove = nowMs;
    }
  }

  /**
   * Compares with the server's angles for this player. If they have differed by more than
   * 2 degrees for 300 ms with no mouse movement in that time, take the server's values.
   * Returns true when it snapped.
   */
  reconcile(serverYaw, serverPitch, nowMs) {
    if (this._movedUntimed) {
      this._lastMove = nowMs;
      this._movedUntimed = false;
    }
    const err = Math.max(Math.abs(wrap(serverYaw - this.yaw)), Math.abs(serverPitch - this.pitch));
    if (err <= ERROR_LIMIT) {
      this._errSince = null;
      return false;
    }
    if (this._errSince === null) this._errSince = nowMs;
    if (nowMs - Math.max(this._errSince, this._lastMove) >= SETTLE_MS) {
      this.reset(serverYaw, serverPitch);
      return true;
    }
    return false;
  }

  /** Sets both angles outright (new round, coming back to life, a gap in ticks). */
  reset(yaw, pitch) {
    this.yaw = wrap(yaw);
    this.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, pitch));
    this._errSince = null;
    this._movedUntimed = false;
  }
}
