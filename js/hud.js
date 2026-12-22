// The HUD: the score bar with the clock, the rounds and who is alive; the teams' panels; the kill feed; the moments of a
// round; the first-person view's corners (hands.js) and crosshair (feedback.js); floating slot labels and the status
// line. Plain DOM; it is touched only where something changed.
//
// It is words, numbers and thin lines on the picture, nothing behind them; what moves is a short fade and a small slide.
// In an objective game it also shows the sides, the fuse, the plant and defuse bars and the prompt (objective.js
// objectiveHud); in an elimination game none of that exists. A person playing is shown nothing of the other team but who
// of them is alive. With the smoke and the flash on (a hello with `abilities`) the panels and the corner have their counts.
import { PHASE_COUNTDOWN, PHASE_ROUND_OVER, teamOf } from "./protocol.js";
import { objectiveOf } from "./objective.js";
import { keyForSlot } from "./camview.js";
import { keyFor } from "./keybinds.js";
import { abilitiesOf, playerAbilities } from "./abilities.js";
import { mapRuleOf } from "./smokemap.js";
import { icon, weaponKind, WEAPON_NAMES } from "./icons.js";
import { animate, IN } from "./motion.js";
import { Hands } from "./hands.js";
import { Feedback, markOf } from "./feedback.js";
import { killOf, MatchStory, Moments } from "./moments.js";
import { controlsList } from "./controls.js";

const KILLFEED_SIZE = 5;
const KILLFEED_SECONDS = 8;
const SMALL_PANELS_ABOVE = 3; // more players a side than this get the smaller panels

const $ = (id) => document.getElementById(id);

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

function clock(seconds) {
  const s = Math.max(0, Math.ceil(seconds - 1e-6));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

// Sets an element's text only when it differs, to keep layout work low.
function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

export class Hud {
  constructor() {
    this.scorebar = $("scorebar");
    this.score = [$("score0"), $("score1")];
    this.aliveBoxes = [$("alive0"), $("alive1")];
    this.pipBoxes = [$("pips0"), $("pips1")];
    this.clock = $("clock");
    this.timer = $("timer");
    this.phase = $("phase");
    this.banner = $("banner");
    this.message = $("message");
    this.killfeed = $("killfeed");
    this.crosshair = $("crosshair");
    this.fpstats = $("fpstats");
    this.fpwho = $("fpwho");
    this.status = $("status");
    this.labelsBox = $("labels");
    this.cams = $("cams");
    this.camButtons = [...this.cams.querySelectorAll("button")];
    this.cameraMode = null;
    this.side = $("side");
    this.progress = $("progress");
    this.progressLabel = this.progress.querySelector(".pg-label");
    this.progressFill = this.progress.querySelector(".pg-fill");
    this.progressMark = this.progress.querySelector(".pg-mark");
    this.prompt = $("prompt");
    this.clock.prepend(icon("device"));
    this.hands = new Hands();
    this.feedback = new Feedback();
    this.hello = null;
    this.slots = [];
    this.panels = [];
    this.figures = []; // per slot, its small figure in the score bar
    this.pips = [[], []]; // per team, a mark a round
    this.labels = [];
    this.sideTags = []; // objective games: one per team, over its panels
    this.useBars = []; // objective games: one per slot, in its label
    this.kills = [];
    this.moments = null;
    this.momentKey = "";
    this.leaving = null; // the animation of a moment on its way out
    this.story = null; // what the result of a match tells (moments.js MatchStory), for a person playing
    this.you = null; // the played slot
    this.abilities = null; // the hello's abilities (the rule on), else null
    this.fpabl = null; // the first-person counts, built on the first hello with abilities
    this.friends = false; // a friends match: the names stand without numbers
    this.waiting = null; // watches the "Click to play" screen
  }

  /**
   * Builds the player panels, labels and first-person camera buttons for a hello's slots: up to five panels a
   * side, smaller ones above three; the body's class size<N> (N players a side, 3 to 5) moves the kill feed and
   * the debug panel below them. A person playing has only their team-mates' panels: who of the others is alive is in the
   * score bar, and the rest is not theirs to know.
   */
  setup(hello) {
    this.hello = hello;
    this.slots = hello.slots;
    this.rules = hello.rules;
    this.you = hello.mode === "play" && Number.isInteger(hello.you) ? hello.you : null;
    const teamSize = hello.slots.length / 2;
    for (const n of [3, 4, 5]) document.body.classList.toggle(`size${n}`, teamSize === n);
    const mine = this.you === null ? null : teamOf(hello, this.you);
    for (const team of [0, 1]) {
      const box = $(`panels${team}`);
      box.replaceChildren();
      box.classList.toggle("small", teamSize > SMALL_PANELS_ABOVE);
      box.hidden = mine !== null && team !== mine;
    }
    this.setupCameras(hello.slots.length);
    this.labelsBox.replaceChildren();
    this.killfeed.replaceChildren();
    this.kills = [];
    const objective = hello.rules.objective === 1;
    document.body.classList.toggle("objective", objective); // the kill feed and debug panel make room for the side tags
    this.sideTags = objective
      ? [0, 1].map((team) => {
          const tag = el("div", "side-tag");
          tag.hidden = true;
          $(`panels${team}`).append(tag);
          return tag;
        })
      : [];
    this.panels = hello.slots.map((slot, i) => this.buildPanel(slot, i));
    this.setupScore(hello);
    this.setupAbilities(hello);
    this.hands.setup(hello, this.you !== null);
    this.feedback.clear();
    this.labels = hello.slots.map((_, i) => {
      const label = el("span", `team${teamOf(hello, i)}-name`, String(i + 1));
      this.labelsBox.append(label);
      return label;
    });
    this.useBars = objective
      ? this.labels.map((label) => {
          const bar = el("i", "use");
          const fill = el("i");
          bar.append(fill);
          bar.hidden = true;
          label.append(bar);
          return { bar, fill, key: "" };
        })
      : [];
    this.updateObjective(null);
    const kept = this.story && this.you !== null && this.story.you === this.you; // a lost connection came back
    if (!kept) this.story = this.you === null ? null : new MatchStory(this.you);
    this.moments = new Moments(hello, objectiveOf(hello), this.you, this.friends);
    this.momentKey = "";
    this.banner.hidden = true; // a moment of the last round does not outlive a new hello
    this.showMessage(null);
    if (this.you !== null) this.showControls(hello);
  }

  buildPanel(slot, i) {
    const team = teamOf(this.hello, i);
    const root = el("div", `pp team${team}`);
    root.hidden = i === this.you; // your own numbers are in the corners
    const body = el("div", "body");
    const top = el("div", "top");
    const name = el("span", "name");
    if (!this.friends) name.append(el("span", "slot", String(i + 1)));
    name.append(slot.name);
    const state = el("span", "state", "");
    const weapon = el("span", "gun"); // what is in hand, in a game with the sidearm and the knife
    weapon.hidden = !this.hello.weapons;
    const abl = abilityCounts("abl"); // the smoke and flash counts, between the name and the state
    abl.root.hidden = true;
    top.append(name, state, abl.root, weapon);
    const bar = el("span", "thin"); // the health
    const fill = el("i");
    bar.append(fill);
    const nums = el("div", "nums");
    const health = el("b", "", "0");
    const armor = el("b", "", "0");
    const ammo = el("b", "", "0");
    nums.append(icon("health", "Health"), health, icon("armor", "Armour"), armor, icon("rifle", "Rifle ammunition"), ammo);
    body.append(top, bar, nums);
    root.append(body);
    $(`panels${team}`).append(root);
    return { root, state, fill, health, armor, ammo, weapon, abl, key: "", kind: "" };
  }

  /** The score bar's marks: a figure a player, a mark a round to win. */
  setupScore(hello) {
    this.figures = [];
    for (const team of [0, 1]) {
      this.aliveBoxes[team].replaceChildren();
      this.pipBoxes[team].replaceChildren();
      this.pips[team] = Array.from({ length: hello.rules.rounds_to_win }, () => el("i"));
      this.pipBoxes[team].append(...this.pips[team]);
    }
    hello.slots.forEach((_, i) => {
      const figure = el("i", "fig");
      figure.append(icon("person"));
      this.aliveBoxes[teamOf(hello, i)].append(figure);
      this.figures.push({ root: figure, alive: null });
    });
    this.scoreKey = "";
    this.over = null; // whether the last frame stood after a round's end
  }

  /** The keys of this game on the "Click to play" screen, in place of its plain lines (css/play.css). */
  showControls(hello) {
    const overlay = document.querySelector(".play-overlay");
    if (!overlay) return;
    if (!this.waiting) { // the page knows when that screen is up: the settings and the sound are at hand then
      const mark = () => document.body.classList.toggle("waiting", !overlay.hidden);
      this.waiting = new MutationObserver(mark);
      this.waiting.observe(overlay, { attributes: true, attributeFilter: ["hidden"] });
      mark();
    }
    overlay.querySelector(".controls")?.remove();
    overlay.classList.add("charted");
    if (this.friends) return; // they are on the start page and in the settings
    overlay.append(controlsList({
      board: this.friends,
      weapons: Boolean(hello.weapons),
      abilities: abilitiesOf(hello) !== null,
      map: mapRuleOf(abilitiesOf(hello)) !== null,
      objective: hello.rules.objective === 1,
    }));
  }

  /** The first-person counts (built once, beside the weapon), shown only in a game with abilities. */
  setupAbilities(hello) {
    this.abilities = abilitiesOf(hello);
    if (!this.fpabl && this.abilities) {
      this.fpabl = abilityCounts("fpabl");
      this.fpabl.root.id = "fpabl";
      this.fpabl.dist = el("span", "dist");
      this.fpabl.root.append(this.fpabl.dist);
      $("hands").querySelector(".hd-kit").prepend(this.fpabl.root);
    }
    if (this.fpabl) {
      this.fpabl.root.hidden = true;
      this.fpabl.key = "";
    }
  }

  /**
   * The smoke and flash counts. `fpSlot`: the player in first person, or null; `viewerTeam`: the person's team in play
   * mode (only that team's counts and blindness are shown) or null (spectating: everyone's); `placing`: the place key
   * held, {kind, dist}, or null. Does nothing visible in a game without abilities.
   */
  updateAbilities(frame, { fpSlot = null, viewerTeam = null, placing = null } = {}) {
    const ab = this.abilities ? frame.abilities ?? null : null;
    this.panels.forEach((panel, slot) => {
      const own = ab && (viewerTeam === null || teamOf(this.hello, slot) === viewerTeam)
        ? playerAbilities(ab, slot) : null;
      const alive = Boolean(frame.players[slot]?.alive);
      const key = own ? `${own.smokes}|${own.flashes}|${alive && own.blind > 0}` : "";
      if (key === panel.abl.key) return;
      panel.abl.key = key;
      panel.abl.root.hidden = own === null;
      panel.root.classList.toggle("blind", Boolean(own && alive && own.blind > 0));
      if (own) setCounts(panel.abl, own);
    });
    if (!this.fpabl) return;
    const own = ab && fpSlot !== null ? playerAbilities(ab, fpSlot) : null;
    const held = own ? placing : null;
    const key = own ? `${own.smokes}|${own.flashes}|${held?.kind ?? ""}|${held?.dist ?? ""}` : "";
    if (key === this.fpabl.key) return;
    this.fpabl.key = key;
    this.fpabl.root.hidden = own === null;
    if (!own) return;
    setCounts(this.fpabl, own);
    this.fpabl.smoke.classList.toggle("held", held?.kind === "smoke");
    this.fpabl.flash.classList.toggle("held", held?.kind === "flash");
    this.fpabl.dist.hidden = !held;
    setText(this.fpabl.dist, held ? `${held.dist} m` : "");
  }

  /** A centered message such as "Connecting…", or null to hide it. */
  showMessage(text) {
    this.message.hidden = text === null;
    if (text !== null) setText(this.message, text);
  }

  setStatus(text) {
    if (!this.friends) setText(this.status, text); // not shown there
  }

  /**
   * One first-person camera button per slot after Top and Free: "P<n>" with its key (camview.js keyForSlot; 0 for
   * player 10). The page's own P1 to P4 buttons are replaced by the same ones for a 2v2 game.
   */
  setupCameras(players) {
    for (const b of this.camButtons) if (/^\d+$/.test(b.dataset.cam ?? "")) b.remove();
    for (let slot = 0; slot < players; slot++) {
      const b = el("button");
      b.type = "button";
      b.dataset.cam = String(slot + 1);
      b.title = `First person, player ${slot + 1}`;
      b.append(`P${slot + 1} `, el("kbd", "", keyForSlot(slot)));
      this.cams.append(b);
    }
    this.camButtons = [...this.cams.querySelectorAll("button")];
    this.setActiveCamera(this.cameraMode);
  }

  setActiveCamera(mode) {
    // Buttons name first-person cameras by player number (1 to 10); modes use the slot (0 to 9).
    this.cameraMode = mode;
    const wanted = typeof mode === "number" ? String(mode + 1) : mode;
    for (const b of this.camButtons) b.classList.toggle("active", b.dataset.cam === wanted);
  }

  /**
   * Updates everything that follows the game state, and what the frame's events say to a person playing.
   * @param {object} frame timeline frame
   * @param {number|null} fpSlot the player shown in first person, or null
   * @param {number|null} fpRequested the slot the first-person camera was asked for
   * @param {object|null} ob the objective's HUD state (objective.js objectiveHud), null in an elimination game
   */
  update(frame, fpSlot, fpRequested, now, ob = null) {
    this.updateScore(frame);
    this.updateClock(frame, ob);
    frame.players.forEach((p, i) => {
      this.updateFigure(this.figures[i], p.alive);
      if (this.you === null || (i !== this.you && teamOf(this.hello, i) === teamOf(this.hello, this.you))) this.updatePanel(this.panels[i], p);
    });
    this.story?.note(frame.events, frame.score);
    this.updateMoment(this.moments.update(frame));
    const over = frame.phase === PHASE_ROUND_OVER;
    if (over !== this.over && !over) this.hands.showSlots(); // a round begins
    this.over = over;
    this.updateFirstPerson(frame, fpSlot, fpRequested);
    this.updateWounds(frame, now);
    this.updateObjective(ob);
    this.expireKills(now);
  }

  updateScore(frame) {
    const key = frame.score.join();
    if (key === this.scoreKey) return;
    this.scoreKey = key;
    for (const team of [0, 1]) {
      setText(this.score[team], String(frame.score[team]));
      this.pips[team].forEach((pip, k) => pip.classList.toggle("won", k < frame.score[team]));
    }
  }

  updateClock(frame, ob) {
    const waiting = frame.hold_left > 0; // the teams keep to their areas: the seconds until they open
    setText(this.timer, clock(waiting ? frame.hold_left : frame.time_left));
    const fuse = Boolean(ob?.fuse); // the fuse in the round clock's place
    if (this.clock.classList.contains("fuse") !== fuse) this.clock.classList.toggle("fuse", fuse);
    if (!this.friends) setText(this.phase, ob?.half ? "Half defused" : waiting ? "Stay in your area" : frame.phase === PHASE_COUNTDOWN ? "Get ready" : "");
  }

  /** A player's figure in the score bar, dim once they are out. */
  updateFigure(figure, alive) {
    if (figure.alive === alive) return;
    figure.alive = alive;
    figure.root.classList.toggle("dead", !alive);
  }

  /** The side under the clock, the side tags over the panels, the centre progress bar and the prompt. */
  updateObjective(ob) {
    const side = ob?.side?.side ?? null;
    setHidden(this.side, side === null);
    if (side) setText(this.side, side === "attack" ? "Attacking" : "Defending");
    this.sideTags.forEach((tag, team) => {
      const s = this.you === null ? ob?.sides?.[team] ?? null : null; // one's own side is under the clock
      setHidden(tag, !s);
      if (s) setText(tag, s === "attack" ? "Attacking" : "Defending");
    });
    const pg = ob?.progress ?? null;
    setHidden(this.progress, pg === null);
    if (pg) {
      setText(this.progressLabel, pg.label);
      setClass(this.progress, pg.label === "Planting" ? "plant" : "defuse");
      this.progressFill.style.transform = `scaleX(${pg.value.toFixed(3)})`;
      setHidden(this.progressMark, pg.mark === null);
      if (pg.mark !== null) this.progressMark.style.left = `${100 * pg.mark}%`;
    }
    const prompt = ob?.prompt ?? null;
    setHidden(this.prompt, prompt === null);
    if (prompt) this.showPrompt(prompt, ob.use);
  }

  /** The sentence, or in a friends match the key and a word. */
  showPrompt(prompt, use) {
    if (!this.friends) return setText(this.prompt, prompt);
    const key = `${keyFor("use")}|${use}`;
    if (this.promptKey === key) return;
    this.promptKey = key;
    this.prompt.replaceChildren(el("kbd", "", keyFor("use")), use === "plant" ? "Plant" : "Defuse");
  }

  updatePanel(panel, p) {
    const health = Math.ceil(p.health);
    const armor = Math.ceil(p.armor);
    const reloading = p.alive && p.reload_left > 0;
    const key = `${p.alive}|${health}|${armor}|${p.ammo}|${reloading}|${p.weapon ?? 0}`;
    if (key === panel.key) return;
    panel.key = key;
    panel.root.classList.toggle("dead", !p.alive);
    panel.state.textContent = !p.alive ? "Out" : reloading ? "Reloading" : "";
    panel.fill.style.transform = `scaleX(${Math.max(0, Math.min(1, p.health / this.rules.max_health)).toFixed(3)})`;
    panel.health.textContent = String(health);
    panel.armor.textContent = String(armor);
    panel.ammo.textContent = String(p.ammo);
    const kind = weaponKind(p.weapon);
    if (this.hello.weapons && panel.kind !== kind) {
      panel.kind = kind;
      panel.weapon.replaceChildren(icon(kind, WEAPON_NAMES[kind]));
    }
  }

  // ---- the moments of a round ----

  updateMoment(view) {
    const key = view?.key ?? "";
    if (key === this.momentKey) return;
    this.momentKey = key;
    if (view) this.showMoment(view);
    else this.dropMoment();
  }

  /** One line of lettering, in the colour of the round's winner, and a sentence under it. */
  showMoment(view) {
    this.leaving?.cancel();
    this.leaving = null;
    this.banner.className = `${view.kind}${view.team === null ? "" : ` team${view.team}`}`;
    const title = el("p", "mo-title", view.title);
    this.banner.replaceChildren(title, el("p", "mo-line", view.line ?? ""));
    this.banner.hidden = false;
    animate(this.banner, [{ opacity: 0, transform: "translateY(-8px)" }, { opacity: 1, transform: "none" }], { duration: 180 });
    if (!view.was) return;
    // The sides were swapped: the old one goes as the new one comes.
    const was = el("span", "mo-was", view.was);
    was.setAttribute("aria-hidden", "true");
    title.replaceChildren(was, el("span", "", view.title));
    animate(was, [{ opacity: 1 }, { opacity: 0 }], { delay: 380, duration: 140, fill: "backwards", easing: "linear" });
    animate(title.lastChild, [{ opacity: 0 }, { opacity: 1 }], { delay: 480, duration: 180, fill: "backwards", easing: "linear" });
  }

  dropMoment() {
    if (this.banner.hidden) return;
    const gone = () => {
      this.banner.hidden = true;
      this.leaving = null;
    };
    this.leaving = animate(this.banner, [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(-8px)" }], { duration: 130, easing: IN });
    if (this.leaving) this.leaving.onfinish = gone;
    else gone();
  }

  // ---- the first-person view ----

  updateFirstPerson(frame, fpSlot, fpRequested) {
    const on = fpSlot !== null;
    setHidden(this.crosshair, !on);
    setHidden(this.fpstats, !on);
    if (!on) return;
    const p = frame.players[fpSlot];
    setHidden(this.fpwho, this.friends || fpSlot === this.you);
    const name = (s) => `${this.slots[s].name}, player ${s + 1}`;
    setText(this.fpwho, fpSlot === fpRequested
      ? `${name(fpSlot)}${p.alive ? "" : " (dead)"}`
      : `Player ${fpRequested + 1} is dead, following ${name(fpSlot)}`);
    this.hands.update(p, fpSlot);
  }

  /** A person playing: the side each hit on them came from. */
  updateWounds(frame, now) {
    if (this.you === null) return;
    const me = frame.players[this.you];
    if (!me.alive) {
      if (this.wounded) this.feedback.clear();
      this.wounded = false;
      return;
    }
    for (const e of frame.events) {
      if (e.e !== "hit" || e.target !== this.you || e.actor === this.you) continue;
      this.feedback.hurt(e.actor, frame.players[e.actor].pos, now);
      this.wounded = true;
    }
    if (this.wounded) this.feedback.update(me.pos, me.yaw, now);
  }

  /** The mark at the crosshair for a hit the player made; `events`: its frame's, which say whether it killed. */
  flashHit(e = {}, events = []) {
    this.feedback.hit(markOf(e, events), performance.now() / 1000);
  }

  // ---- the kill feed ----

  /** Adds a kill to the kill feed; `events`: its frame's (a knife's swing says whether it came from behind). */
  addKill(e, now, events = []) {
    const { weapon, head, behind } = killOf(e, events);
    const how = el("span", "how");
    how.append(el("span", "read", " → "), icon(weapon, WEAPON_NAMES[weapon]));
    if (head) how.append(icon("headshot", "Headshot"));
    if (behind) how.append(icon("behind", "From behind"));
    const mine = this.you !== null && (e.actor === this.you || e.target === this.you);
    this.pushFeed([this.nameTag(e.actor), how, this.nameTag(e.target)], now, mine ? "mine" : "");
  }

  /** Adds a plant or defuse line (objective.js feedLine) to the kill feed, with the device's mark. */
  addFeedLine(line, now, kind) {
    const how = el("span", "how");
    how.append(icon(kind === "defuse" ? "defused" : "device"), el("span", "what", line.text));
    this.pushFeed([this.nameTag(line.actor), how], now, `use ${kind}${line.actor === this.you ? " mine" : ""}`);
  }

  nameTag(slot) {
    const { name } = this.slots[slot];
    return el("span", `team${teamOf(this.hello, slot)}-name`, this.friends ? name : `${slot + 1} ${name}`);
  }

  pushFeed(parts, now, className) {
    const entry = el("li", className);
    entry.append(...parts);
    this.killfeed.append(entry);
    animate(entry, [{ opacity: 0, transform: "translateX(10px)" }, { opacity: 1, transform: "none" }], { duration: 160 });
    this.kills.push({ entry, at: now });
    while (this.kills.length > KILLFEED_SIZE) this.kills.shift().entry.remove();
  }

  /** Time jumped: empties the kill feed, and forgets the moment and the marks on screen. */
  clearKills() {
    this.killfeed.replaceChildren();
    this.kills = [];
    this.feedback.clear();
    this.moments?.jump();
  }

  expireKills(now) {
    while (this.kills.length && now - this.kills[0].at > KILLFEED_SECONDS) this.kills.shift().entry.remove();
  }

  /**
   * Positions the slot labels. `points` holds, per slot, {x, y} in CSS pixels or null
   * to hide the label; each label sits `lift` pixels above its point. `bars` (objective games: per
   * slot, objective.js useBars) puts a small plant or defuse bar over a label.
   */
  updateLabels(points, players, lift, bars = null) {
    points.forEach((pt, i) => {
      const label = this.labels[i];
      if (!label) return;
      if (!pt) {
        setHidden(label, true);
        return;
      }
      setHidden(label, false);
      label.style.transform = `translate(${Math.round(pt.x)}px, ${Math.round(pt.y - lift)}px) translate(-50%, -100%)`;
      label.classList.toggle("dead", !players[i].alive);
      const use = this.useBars[i];
      if (use) {
        const b = bars?.[i] ?? null;
        const key = b ? `${b.kind}|${b.value.toFixed(3)}` : "";
        if (key === use.key) return;
        use.key = key;
        use.bar.hidden = b === null;
        if (!b) return;
        use.bar.className = `use ${b.kind}`;
        use.fill.style.transform = `scaleX(${b.value.toFixed(3)})`;
      }
    });
  }
}

// Hides or shows an element only when that is a change: writing the same again would still cost the page a look.
function setHidden(node, hidden) {
  if (node.hidden !== hidden) node.hidden = hidden;
}

// Sets an element's class only when it differs.
function setClass(node, className) {
  if (node.className !== className) node.className = className;
}

// A smoke icon and a flash icon, each with its count: {root, smoke, flash, smokes, flashes, key}.
function abilityCounts(className) {
  const root = el("span", className);
  const part = (kind, title) => {
    const box = el("span", `ab ${kind}`);
    const count = el("b", "", "0");
    box.append(icon(kind, title), count);
    root.append(box);
    return [box, count];
  };
  const [smoke, smokes] = part("smoke", "Smokes left");
  const [flash, flashes] = part("flash", "Flashes left");
  return { root, smoke, flash, smokes, flashes, key: "" };
}

// A single one needs no number: its icon is there, or dim.
function setCounts(view, own) {
  for (const [box, count, left] of [[view.smoke, view.smokes, own.smokes], [view.flash, view.flashes, own.flashes]]) {
    setText(count, left > 1 ? String(left) : "");
    box.classList.toggle("none", left <= 0);
  }
}
