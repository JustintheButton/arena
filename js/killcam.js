// The replay of the player's death through the eyes of the bot that shot them (the friends server's match page), once the
// round is over: the round itself is never stopped for it.
//
// The server's "killcam" message says what that bot knew at each of its decisions: whether it saw the player, else where
// its team last saw them and how long ago (python/arena/server/minds.py; all of it from what the bot was given). The
// picture is the page's own: the last moments are cut out of the timeline's buffer when they are in it whole, and drawn
// again from the killer's eyes, slower at the end. The functions at the top are pure; KillCam holds the clock and the page's elements.
import * as THREE from "../vendor/three.module.js";
import { icon } from "./icons.js";
import { animate } from "./motion.js";
import { killOf, weaponLine } from "./moments.js";
import { PHASE_ROUND_OVER } from "./protocol.js";

const BEFORE = 1.8; // seconds shown before the death
const AFTER = 0.2; // ...and after it
const SLOW_FROM = 0.3; // the last seconds before the death run slowly
const SLOW = 0.4;
const FREEZE = 0.9; // the last picture stands this long, with the closing line
const WAIT = 0.6; // the round's end is seen for this long first

/** Whether a killcam message can be used for `players` players: its problems, none when it is fine. */
export function checkKillcam(msg, players) {
  const slot = (v) => Number.isInteger(v) && v >= 0 && v < players;
  const out = [];
  if (!slot(msg.killer) || !slot(msg.victim)) out.push("killer and victim must be slots");
  if (!Number.isInteger(msg.tick)) out.push("tick must be a whole number");
  if (msg.saw_at !== null && !Number.isInteger(msg.saw_at)) out.push("saw_at must be a tick or null");
  const good = (f) => Array.isArray(f) && Number.isInteger(f[0]) && typeof f[1] === "boolean"
    && (f[2] === null || (Array.isArray(f[2]) && f[2].length === 3 && f[2].every(Number.isFinite)))
    && (f[3] === null || Number.isFinite(f[3]));
  if (!Array.isArray(msg.frames) || !msg.frames.length || !msg.frames.every(good)) out.push("frames must be [tick, sees, at, age] each");
  return out;
}

/** What the killer knew at a tick: "sees", "remembers" (its team saw them before) or "nothing". */
function stateOf([, sees, at]) {
  return sees ? "sees" : at ? "remembers" : "nothing";
}

/** The killer's decision that held at `tick`: {state, at, age}. Before the first one nothing is known. */
export function knownAt(frames, tick) {
  let held = null;
  for (const f of frames) {
    if (f[0] > tick) break;
    held = f;
  }
  return held ? { state: stateOf(held), at: held[2], age: held[3] } : { state: "nothing", at: null, age: null };
}

/** The ticks the replay runs over, or null when too little is left of them. `oldest`: the buffer's first tick. */
export function planOf(msg, rate, oldest, killerDiedAt = null) {
  const start = Math.max(oldest, msg.frames[0][0], msg.tick - Math.round(BEFORE * rate));
  const end = Math.min(msg.tick + Math.round(AFTER * rate), killerDiedAt ?? Infinity);
  if (msg.tick - start < rate / 2) return null;
  return { start, end: Math.max(end, msg.tick), slowFrom: msg.tick - SLOW_FROM * rate, rate };
}

/** The replay's clock (a tick) after `dt` seconds more. */
export function step(clock, dt, plan) {
  const next = clock + dt * plan.rate * (clock >= plan.slowFrom ? SLOW : 1);
  return Math.min(plan.end, next);
}

/** The runs of one state from the plan's start to the death, for the strip: [{state, from, to}], 0 to 1. */
export function stretchesOf(frames, plan, death) {
  const place = (tick) => Math.min(1, Math.max(0, (tick - plan.start) / (death - plan.start)));
  const out = [{ state: knownAt(frames, plan.start).state, from: 0, to: 1 }];
  for (const f of frames) {
    if (f[0] <= plan.start || f[0] >= death) continue;
    const last = out[out.length - 1];
    const state = stateOf(f);
    if (state === last.state) continue;
    last.to = place(f[0]);
    out.push({ state, from: last.to, to: 1 });
  }
  return out;
}

const seconds = (s) => (s < 0.95 ? `${Math.max(0.1, s).toFixed(1)} s` : `${s.toFixed(1)} s`);

/** The running line: what the bot knows now. */
export function lineFor(name, known) {
  if (known.state === "sees") return `${name} sees you`;
  if (known.state === "remembers") return `${name} last saw you ${seconds(known.age ?? 0)} ago, at the marker`;
  return `${name} hasn't seen you`;
}

/** The closing line: how the bot came to shoot. */
export function verdictOf(name, msg, rate) {
  if (msg.saw_at === null) return `${name} had lost sight of you and shot where you had been`;
  const had = seconds((msg.tick - msg.saw_at) / rate);
  const before = msg.frames.filter((f) => f[0] < msg.saw_at);
  if (!before.length) return `${name} had you in sight the whole time`;
  const last = before[before.length - 1];
  if (last[2] === null) return `${name} hadn't seen you before. It needed ${had}`;
  return `${name} had lost you for ${seconds(last[3] ?? 0)}, saw you again and needed ${had}`;
}

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

export class KillCam {
  /**
   * options.root: where its elements go; options.scene: the three.js scene; options.hold(on): asks the server to stop
   * the match while the replay runs; options.wanted(): whether the player wants replays.
   */
  constructor({ root, scene, hold, wanted }) {
    this.scene = scene;
    this.hold = hold;
    this.wanted = wanted;
    this.hello = null;
    this.waiting = null; // a killcam message whose replay has not begun
    this.film = null; // {plan, line, death}: its stretch of the match, once that is whole
    this.over = null; // the tick from which the round is seen to be over
    this.on = null; // {msg, plan, clock, handed, freeze} while it runs
    this.shown = 0; // replays begun (for tests)
    this.root = el("div", "killcam");
    this.root.hidden = true;
    this.title = el("p", "killcam-title");
    this.gun = el("p", "killcam-gun"); // what it was done with
    this.top = el("div", "killcam-top");
    this.top.append(this.title, this.gun);
    this.line = el("p", "killcam-line");
    this.strip = el("div", "killcam-strip");
    this.head = el("i", "killcam-head");
    this.foot = el("div", "killcam-foot");
    this.foot.append(this.line, el("p", "killcam-skip", "Click to skip"), this.strip);
    this.root.append(this.top, this.foot);
    this.you = el("span", "killcam-you", "You");
    this.root.append(this.you);
    root.append(this.root);
    this.ghost = null;
  }

  setup(hello) {
    this.cancel();
    this.hello = hello;
    if (this.ghost) this.scene.remove(this.ghost);
    const { body_radius: r, stand_height: h } = hello.body;
    const material = new THREE.MeshBasicMaterial({ color: 0xf29a2e, transparent: true, opacity: 0.45, depthTest: false, depthWrite: false });
    this.ghost = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 24, 1, true), material);
    this.ghost.material.side = THREE.DoubleSide;
    this.ghost.renderOrder = 30;
    this.ghost.visible = false;
    this.scene.add(this.ghost);
  }

  onMessage(msg) {
    if (!this.wanted()) return;
    this.waiting = msg;
    this.film = this.over = null;
  }

  get active() {
    return this.on !== null;
  }

  /** Forgets the replay, running or waiting; the match goes on. */
  cancel() {
    this.waiting = this.film = this.over = null;
    if (!this.on) return;
    this.on = null;
    this.root.hidden = true;
    if (this.ghost) this.ghost.visible = false;
    document.body.classList.remove("in-killcam");
    this.hold(false);
  }

  /** Keeps the waiting replay's stretch, and starts it once the round is over and has been seen to be. True on the frame it starts. */
  begin(timeline, liveFrame) {
    if (this.on || !this.waiting || !this.hello || !liveFrame) return false;
    const rate = this.hello.tick_rate;
    const msg = this.waiting;
    if (liveFrame.players[msg.victim]?.alive && liveFrame.tick > msg.tick) { // a new round came first
      this.waiting = null;
      return false;
    }
    if (!this.film) {
      if (liveFrame.renderTick < msg.tick + AFTER * rate + 1) return false;
      const plan = planOf(msg, rate, timeline.oldestTick, timeline.killOf(msg.killer, msg.tick));
      if (!plan) {
        this.waiting = null;
        return false;
      }
      this.film = { plan, line: timeline.cut(plan.start, plan.end), death: timeline.deathOf(msg.victim, msg.tick) };
    }
    if (liveFrame.phase !== PHASE_ROUND_OVER) return false;
    this.over ??= liveFrame.renderTick;
    if (liveFrame.renderTick < this.over + WAIT * rate) return false;
    const { plan, line, death } = this.film;
    this.waiting = this.film = this.over = null;
    const name = this.hello.slots[msg.killer].name;
    this.on = { msg, plan, line, clock: plan.start, handed: plan.start, freeze: 0, name, verdict: verdictOf(name, msg, rate) };
    this.shown++;
    this.title.textContent = name;
    const how = killOf(death?.kill ?? { zone: 0 }, death?.events);
    this.gun.replaceChildren(el("span", "", weaponLine(how)), icon(how.weapon));
    this.strip.replaceChildren(...stretchesOf(msg.frames, plan, msg.tick).map((s) => {
      const part = el("span", s.state);
      part.style.flexGrow = String(s.to - s.from);
      return part;
    }), this.head);
    this.root.hidden = false;
    this.root.classList.remove("done");
    animate(this.root, [{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: "linear" });
    document.body.classList.add("in-killcam");
    this.hold(true);
    return true;
  }

  /** The replay's picture now: {frame, killer, victim, dt} (dt: the time that passed in it), or null when it is over. */
  frame(dt) {
    const { on } = this;
    if (!on) return null;
    const timeline = on.line;
    const before = on.clock;
    on.clock = step(on.clock, dt, on.plan);
    if (on.clock >= on.plan.end) on.freeze += dt;
    const frame = on.freeze > FREEZE ? null : timeline.frameAt(on.clock);
    if (!frame) {
      this.cancel();
      return null;
    }
    Object.assign(frame, timeline.happened(on.handed, frame.tick));
    on.handed = Math.max(on.handed, frame.tick);
    const known = knownAt(on.msg.frames, on.clock);
    const done = on.clock >= on.msg.tick;
    if (done && !on.done) { // the shot: the verdict takes the line's place
      on.done = true;
      this.root.classList.add("done");
      animate(this.line, [{ opacity: 0, transform: "translateX(-8px)" }, { opacity: 1, transform: "none" }], { duration: 180 });
    }
    const line = done ? on.verdict : lineFor(on.name, known);
    if (this.line.textContent !== line) this.line.textContent = line;
    const at = Math.min(1, (on.clock - on.plan.start) / (on.msg.tick - on.plan.start));
    this.head.style.transform = `translateX(${(100 * at).toFixed(2)}%)`;
    const ghost = !done && known.state === "remembers";
    this.ghost.visible = ghost;
    if (ghost) this.ghost.position.set(known.at[0], this.hello.body.stand_height / 2, known.at[2]);
    return { frame, killer: on.msg.killer, victim: on.msg.victim, dt: (on.clock - before) / on.plan.rate };
  }

  /** Puts the "You" tag over the player: a point in CSS pixels, or null when they are not in the picture. */
  tag(point) {
    this.you.hidden = !point;
    if (point) this.you.style.transform = `translate(${Math.round(point.x)}px, ${Math.round(point.y - 6)}px) translate(-50%, -100%)`;
  }
}
