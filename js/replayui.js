// The replay bar: play/pause, a seek slider, the time and the speed buttons, plus the keys
// that drive them. The logic (time text, key to command, seek rate limit) is plain functions
// and a small class that need no DOM; ReplayBar at the end is the only part that touches the page.
import { REPLAY_SPEEDS } from "./protocol.js";

const SEEK_SECONDS = 5; // Left and Right jump this far
const SEEKS_PER_SECOND = 15; // most seeks sent while dragging the slider
const OPTIMISTIC_SECONDS = 0.6; // how long a sought position is shown before the stream confirms it

/** "m:ss" for a tick at a tick rate (whole seconds, rounded down). */
export function formatTime(tick, rate) {
  const s = Math.max(0, Math.floor(tick / rate + 1e-9));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** The next allowed speed up (dir 1) or down (dir -1) from `speed`; the end of the range stays put. */
export function stepSpeed(speed, dir) {
  const i = REPLAY_SPEEDS.indexOf(speed);
  const j = Math.min(REPLAY_SPEEDS.length - 1, Math.max(0, (i === -1 ? REPLAY_SPEEDS.indexOf(1) : i) + dir));
  return REPLAY_SPEEDS[j];
}

/**
 * The command a key sends, or null.
 * @param {string} code KeyboardEvent.code
 * @param {{paused: boolean, speed: number, tick: number, ticks: number, rate: number}} state
 *   tick is the position shown now; rate is ticks per second at normal speed
 */
export function keyCommand(code, { paused, speed, tick, ticks, rate }) {
  const seek = (delta) => ({ t: "replay", cmd: "seek", tick: Math.min(ticks, Math.max(0, Math.round(tick + delta))) });
  const faster = (dir) => {
    const next = stepSpeed(speed, dir);
    return next === speed ? null : { t: "replay", cmd: "speed", speed: next };
  };
  switch (code) {
    case "Space": return { t: "replay", cmd: paused ? "play" : "pause" };
    case "ArrowLeft": return seek(-SEEK_SECONDS * rate);
    case "ArrowRight": return seek(SEEK_SECONDS * rate);
    case "Comma": return faster(-1);
    case "Period": return faster(1);
    default: return null;
  }
}

/**
 * Whether a key press drives the replay. A held key repeats only for seeking (a repeated Space
 * would flicker between play and pause), and Space on a focused button belongs to that button.
 */
export function keyAccepted({ code, repeat, onButton }) {
  if (repeat && code !== "ArrowLeft" && code !== "ArrowRight") return false;
  return !(onButton && code === "Space");
}

/**
 * Limits the seeks sent while a slider is dragged: the first goes out at once, later ones at
 * most `perSecond` a second with the latest value, and release sends one final seek.
 */
export class SeekThrottle {
  constructor(send, { perSecond = SEEKS_PER_SECOND, now = () => performance.now(), setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
    this.send = send;
    this.gap = 1000 / perSecond;
    this.now = now;
    this.setTimer = setTimer;
    this.clearTimer = clearTimer;
    this.lastSent = -Infinity;
    this.timer = null;
    this.latest = 0;
  }

  /** The slider moved to `tick` while dragging. */
  drag(tick) {
    this.latest = tick;
    if (this.timer !== null) return; // the pending send will carry the latest value
    const wait = this.lastSent + this.gap - this.now();
    if (wait <= 0) this.emit();
    else this.timer = this.setTimer(() => { this.timer = null; this.emit(); }, wait);
  }

  /** The slider was let go at `tick`: one final seek. */
  release(tick) {
    if (this.timer !== null) {
      this.clearTimer(this.timer);
      this.timer = null;
    }
    this.latest = tick;
    this.emit();
    this.lastSent = -Infinity;
  }

  emit() {
    this.lastSent = this.now();
    this.send(this.latest);
  }
}

/**
 * Seeks for a held Left or Right key, which repeats faster than the server can re-simulate:
 * the first press goes out at once and the rest at the slider's rate, each press moving the
 * target on from the last even before a seek has gone out.
 */
export class KeySeeker {
  constructor(send, opts) {
    this.pending = null;
    this.throttle = new SeekThrottle((tick) => {
      this.pending = null;
      send(tick);
    }, opts);
  }

  /** The key moved the target by `delta` ticks from where `shown` is (or from the last target not yet sent). */
  press(shown, delta, ticks) {
    this.pending = Math.min(ticks, Math.max(0, Math.round((this.pending ?? shown) + delta)));
    this.throttle.drag(this.pending);
  }
}

const $ = (id) => document.getElementById(id);

function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

/** The bar along the bottom and the key handling. Hidden until setup() with a replay hello. */
export class ReplayBar {
  /** @param {(msg: object) => void} send writes a message to the server */
  constructor(send) {
    this.send = send;
    this.bar = $("replaybar");
    this.playButton = $("rp-play");
    this.slider = $("rp-seek");
    this.time = $("rp-time");
    this.warning = $("replay-warning");
    this.speedButtons = [...this.bar.querySelectorAll("[data-speed]")];
    this.active = false;
    this.rate = 64;
    this.ticks = 0;
    this.paused = false;
    this.speed = 1;
    this.shown = 0; // the position on display
    this.dragging = false;
    this.dragMoved = false;
    this.soughtTo = null;
    this.haveFrame = false; // a snapshot has been drawn
    this.soughtUntil = 0;
    this.throttle = new SeekThrottle((tick) => this.command({ t: "replay", cmd: "seek", tick }));
    this.keySeeker = new KeySeeker((tick) => this.command({ t: "replay", cmd: "seek", tick }));

    this.playButton.addEventListener("click", () => {
      this.command({ t: "replay", cmd: this.paused ? "play" : "pause" });
      this.playButton.blur();
    });
    for (const b of this.speedButtons) {
      b.addEventListener("click", () => {
        this.command({ t: "replay", cmd: "speed", speed: Number(b.dataset.speed) });
        b.blur();
      });
    }
    this.slider.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return; // only the primary button drags; a right-click must not leave the slider stuck
      this.dragging = true;
      this.dragMoved = false;
    });
    this.slider.addEventListener("input", () => {
      if (!this.dragging) { // the slider was moved without a pointer (a key): treat each move as final
        this.command({ t: "replay", cmd: "seek", tick: Number(this.slider.value) });
        return;
      }
      this.dragMoved = true;
      this.soughtTo = Number(this.slider.value);
      this.throttle.drag(this.soughtTo);
    });
    const release = () => {
      if (!this.dragging) return;
      this.dragging = false;
      if (this.dragMoved) this.throttle.release(Number(this.slider.value)); // a click that moved nothing seeks nowhere
      this.slider.blur();
    };
    this.slider.addEventListener("change", release);
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release); // a drag the browser took away must not leave the slider stuck
    window.addEventListener("keydown", (e) => this.onKey(e));
  }

  /** Shows the bar for a replay hello; `now` in seconds. */
  setup(hello) {
    this.active = true;
    this.rate = hello.tick_rate;
    this.ticks = hello.replay.ticks;
    this.haveFrame = false;
    this.shown = 0;
    this.slider.max = String(this.ticks);
    this.bar.hidden = false;
    document.body.classList.add("replay");
    const r = hello.replay;
    this.warning.hidden = r.verified;
    if (!r.verified) {
      this.warning.textContent = `This replay does not reproduce exactly on this machine (recorded on ${r.recorded_on}, this is ${r.this_machine}). What you see may differ from the original game.`;
    }
    this.render();
  }

  /** Hides the bar (a hello of another mode). */
  teardown() {
    this.active = false;
    this.bar.hidden = true;
    this.warning.hidden = true;
    document.body.classList.remove("replay");
  }

  /** A replay_state message. */
  setState(msg) {
    this.paused = msg.paused;
    this.speed = msg.speed;
    this.ticks = msg.ticks;
    this.slider.max = String(msg.ticks);
    if (!this.haveFrame) this.shown = msg.tick; // joined a paused replay: no snap yet, but the position is known
    this.render();
  }

  /** The stream jumped (a seek landed): the sought position has been reached. */
  onJump() {
    this.soughtTo = null;
  }

  /** The tick on screen, once per frame; `now` in seconds. */
  update(tick, now) {
    if (!this.active) return;
    this.haveFrame = true;
    if (this.soughtTo !== null && !this.dragging && now > this.soughtUntil) this.soughtTo = null;
    this.shown = this.soughtTo ?? tick;
    this.render();
  }

  command(msg) {
    if (msg.cmd === "seek") {
      this.soughtTo = msg.tick;
      this.soughtUntil = performance.now() / 1000 + OPTIMISTIC_SECONDS;
      this.shown = msg.tick;
      this.render();
    }
    this.send(msg);
  }

  onKey(e) {
    if (!this.active || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if (!keyAccepted({ code: e.code, repeat: e.repeat, onButton: e.target instanceof HTMLButtonElement })) return;
    const msg = keyCommand(e.code, { paused: this.paused, speed: this.speed, tick: this.shown, ticks: this.ticks, rate: this.rate });
    if (e.code === "Space" || e.code === "ArrowLeft" || e.code === "ArrowRight") e.preventDefault();
    if (msg?.cmd === "seek") {
      // Seeks from the keys go out at the slider's rate, however fast the key repeats.
      this.keySeeker.press(this.shown, (e.code === "ArrowLeft" ? -1 : 1) * SEEK_SECONDS * this.rate, this.ticks);
    } else if (msg) {
      this.command(msg);
    }
  }

  render() {
    if (!this.dragging) this.slider.value = String(this.shown);
    const at = this.dragging ? Number(this.slider.value) : this.shown;
    setText(this.time, `${formatTime(at, this.rate)} / ${formatTime(this.ticks, this.rate)}`);
    setText(this.playButton, this.paused ? "▶" : "❚❚");
    this.playButton.title = this.paused ? "Play (Space)" : "Pause (Space)";
    for (const b of this.speedButtons) b.classList.toggle("active", Number(b.dataset.speed) === this.speed);
  }
}
