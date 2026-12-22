// Snapshot buffer and render clock. Pure: no DOM, no three.js.
//
// Snapshots are drawn `delay` ticks behind the newest one. The render clock runs at
// the tick rate and is pulled gently toward that target, so small jitter in arrival
// times does not make the picture step backwards; a large error (a stall followed by
// a burst) jumps straight to the target. The clock never passes the newest snapshot,
// so a stalled feed holds its last frame.
//
// A replay changes two things. The stream runs at tickRate x speed snapshots a second, so
// the clock does too; and a seek makes the next snapshot's tick fail to follow the last one,
// which clears the buffer (push says so, and the caller clears its effects). While paused the
// clock sits exactly on the newest snapshot, so the picture holds still and a paused seek
// shows the sought frame at once.

const TAU = Math.PI * 2;

// How far the clock may drift from its target, in ticks, before it jumps.
const JUMP_TICKS = 4;
// How quickly a small drift is corrected, per second.
const CORRECT_RATE = 4;
// A render clock that advances more than this many seconds' worth of ticks in one sample means
// the page was not drawing (a hidden tab): what happened meanwhile is not replayed.
const FELL_BEHIND_SECONDS = 1; // a slow frame or a pause for garbage collection is far shorter; a hidden tab is longer
// After falling behind, only events and sounds this many ticks behind the new clock are still shown.
const KEEP_TICKS = 4;
// Most events and sounds held for a page that is not drawing; older ones are dropped.
const MAX_PENDING = 512;
// A player that moves farther than this in one tick was moved by the game (a new round), not by running.
const TELEPORT = 1;

/** Wraps an angle into [-pi, pi). */
export function wrapAngle(a) {
  return a - TAU * Math.floor((a + Math.PI) / TAU);
}

/** Interpolates from angle a to angle b the shorter way round. */
export function lerpAngle(a, b, t) {
  return wrapAngle(a + wrapAngle(b - a) * t);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function lerpPlayer(a, b, t) {
  // A step this long is the spawn teleport of a new round: show the new place at once.
  const dx = b.pos[0] - a.pos[0];
  const dy = b.pos[1] - a.pos[1];
  const dz = b.pos[2] - a.pos[2];
  if (t > 0 && dx * dx + dy * dy + dz * dz > TELEPORT * TELEPORT) t = 1;
  const out = {
    pos: [lerp(a.pos[0], b.pos[0], t), lerp(a.pos[1], b.pos[1], t), lerp(a.pos[2], b.pos[2], t)],
    vel: [a.vel[0], a.vel[1], a.vel[2]],
    yaw: lerpAngle(a.yaw, b.yaw, t),
    pitch: lerp(a.pitch, b.pitch, t),
    crouch: lerp(a.crouch, b.crouch, t),
    health: a.health,
    armor: a.armor,
    ammo: a.ammo,
    reload_left: a.reload_left,
    alive: a.alive,
    on_ground: a.on_ground,
    recoil_yaw: lerp(a.recoil_yaw, b.recoil_yaw, t),
    recoil_pitch: lerp(a.recoil_pitch, b.recoil_pitch, t),
  };
  if (a.weapon !== undefined) { // a game with the sidearm and the knife (hello.weapons)
    out.weapon = a.weapon;
    out.draw_left = a.draw_left;
    out.sidearm_ammo = a.sidearm_ammo;
  }
  return out;
}

export class Timeline {
  /**
   * @param {object} [opts]
   * @param {number} [opts.tickRate=64] snapshots per second
   * @param {number} [opts.delay=1] how many ticks behind the newest snapshot to draw
   * @param {number} [opts.capacity=128] most snapshots kept
   */
  constructor({ tickRate = 64, delay = 1, capacity = 128 } = {}) {
    this.tickRate = tickRate;
    this.paused = false;
    this.speed = 1;
    this.delay = delay;
    this.capacity = Math.max(2, capacity);
    this.clear();
  }

  /** Sets the playback state from a replay_state message (a live feed stays paused: false, speed: 1). */
  setPlayback({ paused, speed }) {
    this.paused = paused;
    this.speed = speed;
  }

  /** Forgets every snapshot and restarts the render clock. */
  clear() {
    this._snaps = [];
    this._newestAt = 0;
    this._clock = null;
    this._lastSampleAt = 0;
    this._delivered = -Infinity; // highest tick whose events were handed out
    this._pendingEvents = []; // events of snapshots dropped before delivery
    this._pendingSounds = [];
  }

  /** Number of buffered snapshots. */
  get size() {
    return this._snaps.length;
  }

  /** Tick of the newest buffered snapshot, or null. */
  get newestTick() {
    const n = this._snaps.length;
    return n ? this._snaps[n - 1].tick : null;
  }

  /** Tick of the oldest buffered snapshot, or null. */
  get oldestTick() {
    return this._snaps.length ? this._snaps[0].tick : null;
  }

  /** The {events, sounds} of the buffered snapshots after tick `from`, up to `to`: for drawing a stretch again. */
  happened(from, to) {
    const out = { events: [], sounds: [] };
    for (const s of this._snaps) {
      if (s.tick <= from) continue;
      if (s.tick > to) break;
      out.events.push(...s.events);
      out.sounds.push(...s.sounds);
    }
    return out;
  }

  /** The buffered snapshots from tick `from` to `to` as a line of their own: they stay when this one drops them. */
  cut(from, to) {
    const out = new Timeline({ tickRate: this.tickRate, capacity: this.capacity });
    out._snaps = this._snaps.filter((s) => s.tick >= from && s.tick <= to);
    return out;
  }

  /** The tick at which `slot` was killed, after tick `from`, or null (not in the buffer). */
  killOf(slot, from) {
    const at = this._snaps.find((s) => s.tick > from && s.events.some((e) => e.e === "kill" && e.target === slot));
    return at ? at.tick : null;
  }

  /** How `slot` died on `tick`: {kill: the event, events: all of that tick}, or null (not in the buffer). */
  deathOf(slot, tick) {
    const events = this._snaps.find((s) => s.tick === tick)?.events ?? [];
    const kill = events.find((e) => e.e === "kill" && e.target === slot);
    return kill ? { kill, events } : null;
  }

  /**
   * Adds a snapshot received at time `now` (seconds). A tick that does not directly follow
   * the newest one (a new match, a seek) clears the buffer first, and push returns true so
   * the caller can clear what it drew; otherwise false. A repeated tick is ignored.
   */
  push(snap, now) {
    const newest = this.newestTick;
    let jumped = false;
    if (newest !== null) {
      if (snap.tick === newest) return false;
      if (snap.tick !== newest + 1) {
        this.clear();
        jumped = true;
      }
    }
    if (this._snaps.length === 0) this._delivered = snap.tick - 1;
    this._snaps.push(snap);
    this._newestAt = now;
    while (this._snaps.length > this.capacity) {
      const dropped = this._snaps.shift();
      if (dropped.tick > this._delivered) {
        for (const e of dropped.events) this._pendingEvents.push(e);
        for (const s of dropped.sounds) this._pendingSounds.push(s);
        this._delivered = dropped.tick;
      }
    }
    if (this._pendingEvents.length > MAX_PENDING) this._pendingEvents.splice(0, this._pendingEvents.length - MAX_PENDING);
    if (this._pendingSounds.length > MAX_PENDING) this._pendingSounds.splice(0, this._pendingSounds.length - MAX_PENDING);
    return jumped;
  }

  /**
   * The frame at a render tick, without handing out events. Positions, pitch, crouch
   * and recoil are interpolated, yaw the short way round; everything else comes from
   * the earlier of the two snapshots around the render tick, the objective (null in an
   * elimination game) included.
   */
  frameAt(renderTick) {
    const snaps = this._snaps;
    const n = snaps.length;
    if (n === 0) return null;
    let i = n - 1;
    while (i > 0 && snaps[i].tick > renderTick) i--;
    const a = snaps[i];
    const b = i + 1 < n ? snaps[i + 1] : a;
    let t = b.tick > a.tick ? (renderTick - a.tick) / (b.tick - a.tick) : 0;
    t = Math.min(1, Math.max(0, t));
    return {
      tick: a.tick,
      renderTick,
      phase: a.phase,
      time_left: a.time_left,
      hold_left: a.hold_left ?? 0, // seconds until the teams' areas open (attack_barrier 3), else 0
      score: a.score,
      winner: a.winner,
      match_winner: a.match_winner,
      players: a.players.map((p, k) => lerpPlayer(p, b.players[k], t)),
      objective: a.objective ?? null,
      abilities: a.abilities ?? null, // the smoke and the flash (a game with the rule on), else null
      events: [],
      sounds: [],
    };
  }

  /**
   * The frame to draw at time `now` (seconds), or null before any snapshot. Its
   * `events` and `sounds` are those whose tick the render time has passed since the
   * previous call, each handed out exactly once, in order.
   */
  sample(now) {
    const n = this._snaps.length;
    if (n === 0) return null;
    const oldest = this._snaps[0].tick;
    const newest = this._snaps[n - 1].tick;
    const clamp = (x) => Math.min(newest, Math.max(oldest, x));
    const rate = this.tickRate * this.speed;
    const delay = this.delay * Math.max(1, this.speed);
    const target = this.paused ? newest : clamp(newest - delay + (now - this._newestAt) * rate);

    const before = this._clock;
    if (this._clock === null || this.paused) {
      this._clock = target;
    } else {
      const dt = Math.max(0, now - this._lastSampleAt);
      let clock = this._clock + dt * rate;
      const err = target - clock;
      if (Math.abs(err) > JUMP_TICKS * Math.max(1, this.speed)) clock = target;
      else clock += err * Math.min(1, dt * CORRECT_RATE);
      this._clock = clamp(clock);
    }
    this._lastSampleAt = now;
    const fellBehind = before === null
      ? this._pendingEvents.length + this._pendingSounds.length > 0 // first sample, after snapshots were dropped unseen
      : !this.paused && this._clock - before > FELL_BEHIND_SECONDS * rate;
    if (fellBehind) { // the page was not drawing: forget what was missed, keep only the last few ticks
      this._pendingEvents.length = 0;
      this._pendingSounds.length = 0;
      this._delivered = Math.max(this._delivered, Math.floor(this._clock) - KEEP_TICKS);
    }

    const frame = this.frameAt(this._clock);
    frame.jumped = fellBehind;
    for (const e of this._pendingEvents) frame.events.push(e);
    for (const s of this._pendingSounds) frame.sounds.push(s);
    this._pendingEvents.length = 0;
    this._pendingSounds.length = 0;
    for (const s of this._snaps) {
      if (s.tick <= this._delivered) continue;
      if (s.tick > this._clock) break;
      for (const e of s.events) frame.events.push(e);
      for (const x of s.sounds) frame.sounds.push(x);
      this._delivered = s.tick;
    }
    return frame;
  }
}
