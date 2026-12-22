// The debug overlay's panel: what one player's observation looks like. The helpers at the top
// (depth greys, direction names, a summary of a debug message, which player to watch) are plain
// functions that need no DOM; DebugPanel at the end draws them into the page.

import { matesOf } from "./protocol.js";

const STALE_TICKS = 8; // a debug message this far from the frame on screen is out of date
const SOUND_KINDS = [["type_footstep", "footstep"], ["type_landing", "landing"], ["type_gunshot", "gunshot"]];
const DIRECTIONS = ["ahead", "ahead left", "left", "behind left", "behind", "behind right", "right", "ahead right"];

/**
 * One grey (0 to 255) per depth value: light when near (0 m), black at `cap` and beyond; non-numbers
 * count as far. The square root spends most of the range on the first half of the distance, where
 * the fights are: a straight line leaves everything within 10 m nearly white.
 */
export function depthGreys(values, cap) {
  return values.map((v) => {
    const f = typeof v === "number" && Number.isFinite(v) ? Math.min(1, Math.max(0, v / cap)) : 1;
    return Math.round(255 * (1 - Math.sqrt(f)));
  });
}

/** RGBA pixels (opaque greys) for a debug message's depth grid, row by row, top row first. */
export function depthRgba({ values, cap }) {
  const px = new Uint8ClampedArray(values.length * 4);
  depthGreys(values, cap).forEach((g, i) => {
    px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = g;
    px[i * 4 + 3] = 255;
  });
  return px;
}

/** An observation group as a list of objects keyed by column name, one per row. */
export function rowsAsObjects({ columns, rows }) {
  return rows.map((row) => Object.fromEntries(columns.map((c, i) => [c, row[i]])));
}

/** A name for the direction of a sound from its sine and cosine; positive angles are to the left, cosine is ahead. */
export function directionLabel(sin, cos) {
  const angle = Math.atan2(sin, cos); // 0 ahead, +pi/2 left
  const index = ((Math.round(angle / (Math.PI / 4)) % 8) + 8) % 8;
  return DIRECTIONS[index];
}

function bandName(band) {
  return band < 0.25 ? "near" : band < 0.75 ? "middle" : "far";
}

/**
 * The panel's content for a debug message. Sound `age` stays a fraction of the sound memory
 * (the memory length is not sent); the subject's time left is turned into seconds with
 * `roundTime`, which assumes the observation's time_left is a fraction of the round. The enemies
 * are the observation's enemy rows (enemies, then more_enemies when the message has them), one per
 * believed entry: every enemy of a game of any size.
 */
export function describeDebug(msg, { roundTime }) {
  const obs = (name) => rowsAsObjects(msg.obs[name]);
  const self = obs("self")[0];
  let rows = obs("enemies");
  if (msg.obs.more_enemies) rows = rows.concat(obs("more_enemies"));
  if (rows.length > msg.believed.length) rows = rows.slice(0, msg.believed.length);
  const enemies = rows.map((e, k) => ({
    slot: msg.believed[k]?.slot ?? -1,
    visible: e.visible > 0.5,
    head: e.exposed_head > 0.5,
    body: e.exposed_body > 0.5,
    legs: e.exposed_legs > 0.5,
    dist: e.dist,
  }));
  const sounds = obs("sounds")
    .filter((s) => s.present > 0.5)
    .map((s) => ({
      kind: (SOUND_KINDS.find(([col]) => s[col] > 0.5) ?? [null, "sound"])[1],
      direction: directionLabel(s.dir_sin, s.dir_cos),
      band: bandName(s.band),
      age: s.age,
    }));
  return {
    tick: msg.tick,
    slot: msg.slot,
    self: { ready: self.ready > 0.5, heat: self.heat, timeLeft: obs("round")[0].time_left * roundTime },
    enemies,
    sounds,
  };
}

/**
 * The slot to watch: a Shift+number choice, else when playing the next teammate (protocol.js matesOf, from `hello`;
 * the player itself in a 1v1 game), else the first-person camera's player, else slot 0.
 */
export function chooseSubject({ override, cameraMode, playSlot, hello = null }) {
  if (override !== null) return override;
  if (playSlot !== null) return matesOf(hello, playSlot)[0] ?? playSlot;
  return typeof cameraMode === "number" ? cameraMode : 0;
}

/** True when a debug message's tick is too far from the frame on screen to describe it. */
export function isStale(debugTick, frameTick) {
  return debugTick !== null && Math.abs(debugTick - frameTick) > STALE_TICKS;
}

// ---- the panel ----

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

function mark(on, text, label) {
  const m = el("span", `dbg-mark${on ? " on" : ""}`, text);
  m.title = `${label}: ${on ? "yes" : "no"}`;
  return m;
}

/** The panel at the right of the page; hidden until show(true). */
export class DebugPanel {
  constructor() {
    this.root = document.getElementById("debugpanel");
    this.title = el("div", "dbg-title");
    this.canvas = el("canvas", "dbg-depth");
    this.canvas.title = "Depth as the observation sees it: light is near, black is the cap";
    this.caption = el("div", "dbg-caption");
    this.enemies = el("div", "dbg-enemies");
    this.sounds = el("div", "dbg-sounds");
    this.state = el("div", "dbg-state");
    this.root.append(this.title, this.canvas, this.caption, this.enemies, this.sounds, this.state);
    this.ctx = this.canvas.getContext("2d");
    this.image = null;
    this.key = "";
  }

  show(on) {
    this.root.hidden = !on;
    if (!on) this.key = "";
  }

  /**
   * @param {object|null} msg the latest debug message for the subject, or null
   * @param {number} slot the subject
   * @param {{names: string[], roundTime: number, stale: boolean, dead: boolean}} ctx
   *   dead: the subject is dead on the frame shown, so its observation is empty (all zeros)
   */
  update(msg, slot, { names, roundTime, stale, dead }) {
    const key = `${slot}|${msg ? `${msg.slot}:${msg.tick}` : "none"}|${stale}|${dead}`;
    if (key === this.key) return;
    this.key = key;
    this.root.classList.toggle("stale", stale || dead);
    const who = `Player ${slot + 1} · ${names[slot] ?? ""}`;
    if (!msg || msg.slot !== slot) {
      this.title.textContent = `${who} · waiting for data`;
      return;
    }
    const d = describeDebug(msg, { roundTime });
    this.title.textContent = `${who} · tick ${msg.tick}${dead ? " · dead, sees nothing" : stale ? " · stale" : ""}`;

    const { w, h, cap } = msg.depth;
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.canvas.style.aspectRatio = `${w} / ${h}`;
      this.image = new ImageData(w, h);
    }
    this.image.data.set(depthRgba(msg.depth));
    this.ctx.putImageData(this.image, 0, 0);
    this.caption.textContent = `depth ${w} × ${h} · light near, black ≥ ${cap} m`;

    this.enemies.replaceChildren(el("div", "dbg-head", "Enemies"));
    for (const e of d.enemies) {
      const line = el("div", "dbg-enemy");
      line.append(
        el("span", "dbg-who", `P${e.slot + 1}`),
        mark(e.visible, "seen", "visible"),
        mark(e.head, "H", "head exposed"),
        mark(e.body, "B", "body exposed"),
        mark(e.legs, "L", "legs exposed"),
        el("span", "dbg-dist", e.visible ? `${e.dist.toFixed(1)} m` : "–"),
      );
      this.enemies.append(line);
    }

    this.sounds.replaceChildren(el("div", "dbg-head", "Sounds heard"));
    if (!d.sounds.length) this.sounds.append(el("div", "dbg-none", "none"));
    for (const s of d.sounds) {
      const row = el("div", "dbg-sound");
      row.append(el("span", "", s.kind), el("span", "", s.direction), el("span", "", s.band), el("span", "dbg-age", `${Math.round(s.age * 100)}%`));
      this.sounds.append(row);
    }
    if (d.sounds.length) {
      const head = el("div", "dbg-sound dbg-cols");
      head.append(el("span", "", "kind"), el("span", "", "direction"), el("span", "", "band"), el("span", "dbg-age", "age"));
      this.sounds.children[0].after(head);
    }

    this.state.replaceChildren(
      mark(d.self.ready, "ready", "can shoot next tick"),
      el("span", "", `heat ${d.self.heat.toFixed(2)}`),
      el("span", "", `time left ${d.self.timeLeft.toFixed(1)} s`),
    );
  }
}
