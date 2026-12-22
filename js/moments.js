// The moments of a round, in words: its start with the side you are on, the plant, the last one alive, how it ended and
// what that means for the match. Pure: Moments reads the frames in order and says what to show (hud.js draws it);
// MatchStory keeps who won which round, for the result.
import { PHASE_COUNTDOWN, PHASE_LIVE, PHASE_ROUND_OVER, ZONE_HEAD } from "./protocol.js";
import { endReason, reasonText, sideOf, siteIndexOf, slotTeam } from "./objective.js";
import { weaponKind, WEAPON_NAMES } from "./icons.js";
import { keyFor } from "./keybinds.js";

const START_SECONDS = 3.4; // the round's start stands this long
const PLANT_SECONDS = 2.8;
const ALONE_SECONDS = 2.6;
/** The two teams' names for somebody watching. */
export const TEAM_NAMES = ["Orange", "Blue"];

const NUMBERS = ["no", "one", "two", "three", "four", "five"];
const count = (n) => NUMBERS[n] ?? String(n);

/** How many of a team are alive. */
export function aliveOf(frame, team, objective = null) {
  return frame.players.filter((p, slot) => p.alive && slotTeam(frame, slot, objective) === team).length;
}

/** What to do this round, for a side ("attack" or "defend") on a map with so many sites. */
export function taskOf(side, sites) {
  const where = sites > 1 ? "A or B" : "the site";
  return side === "attack" ? `Plant the device on ${where}` : `Stop them planting on ${where}`;
}

/** Who can win the match this round, said to a team at this score; null when nobody can. winBy: the lead it takes. */
export function matchPoint(score, toWin, team, winBy = 1) {
  const near = (t) => score[t] >= toWin - 1 && score[t] - score[1 - t] >= winBy - 1;
  const mine = near(team);
  const theirs = near(1 - team);
  if (winBy > 1 && score[0] === score[1] && score[0] >= toWin - 1) return "Overtime";
  if (toWin < 2 || (!mine && !theirs)) return null;
  return mine && theirs ? "Last round of the match" : mine ? "Match point for you" : "Match point for them";
}

/** Why a round ended, said to a player of `team`; `by`: who defused, by name ("You" for the player), when it is known. */
export function endLine(frame, reason, team, by = null, objective = null) {
  const won = frame.winner === team;
  if (reason === "elimination") {
    const size = frame.players.filter((_, slot) => slotTeam(frame, slot, objective) !== frame.winner).length;
    const all = size === 1 ? "" : size === 2 ? "both" : `all ${count(size)}`;
    if (won) return size === 1 ? "You took them down" : `You took down ${all} of them`;
    return size === 1 ? "They took you down" : `They took down ${all} of you`;
  }
  if (reason === "clock") return won ? "They ran out of time to plant" : "You ran out of time to plant";
  if (reason === "defuse") return won ? `${by ?? "Your team"} defused the device` : "They defused the device";
  if (reason === "detonation") return "The device went off";
  return "";
}

/**
 * Says what moment to show, from the frames in order. A moment is {key, kind, team, title, line, was}: `team` the round's
 * winner (null while there is none), `was` the title it takes the place of (the sides were swapped). kind: "start",
 * "plant", "alone", "won", "lost" or "round" (for somebody watching).
 */
export class Moments {
  /**
   * hello, objective (objective.js objectiveOf, or null), you: the played slot or null. quiet: a word or two a moment and
   * no sentence under it (a friends match: how the game goes is told on its start page).
   */
  constructor(hello, objective, you, quiet = false) {
    this.quiet = quiet;
    this.winBy = hello.rules.win_by ?? 1;
    this.objective = objective;
    this.you = you;
    this.team = you === null ? null : hello.slots[you].team;
    this.names = hello.slots.map((s) => s.name);
    this.toWin = hello.rules.rounds_to_win;
    this.rate = hello.tick_rate;
    this.jump();
  }

  /** The stream jumped: nothing seen so far still counts. */
  jump() {
    this.side = null; // the player's side in the last round, and in this one
    this.sideBefore = null;
    this.round = -1; // rounds played before this one
    this.alone = null; // the tick since which the player is the last one alive
    this.mates = null;
    this.by = null; // who defused
    this.reason = null; // why the round ended, from its event
  }

  update(frame) {
    const moment = this.moment(frame);
    return moment && this.quiet ? { ...moment, line: moment.note ?? "" } : moment;
  }

  moment(frame) {
    const { objective: ob, you, team } = this;
    const played = frame.score[0] + frame.score[1];
    const live = frame.phase === PHASE_LIVE;
    for (const e of frame.events) {
      if (e.e === "defuse") this.by = e.actor;
      else if (e.e === "round_end") this.reason = e.reason;
    }
    if (frame.phase === PHASE_ROUND_OVER) return this.over(frame);
    this.by = this.reason = null;
    const side = you === null ? null : sideOf(frame, you, ob);
    if (played !== this.round) {
      this.sideBefore = this.round >= 0 && played > this.round ? this.side : null;
      this.round = played;
      this.mates = null;
      this.alone = null;
    }
    this.side = side;

    if (you !== null && live) {
      const mates = aliveOf(frame, team, ob) - (frame.players[you].alive ? 1 : 0);
      if (mates === 0 && this.mates > 0 && frame.players[you].alive) this.alone = frame.tick;
      if (mates > 0 || !frame.players[you].alive) this.alone = null;
      this.mates = mates;
    }
    const o = frame.objective;
    if (live && ob && o?.planted) {
      if (ob.fuseTime - frame.time_left < PLANT_SECONDS) return this.planted(frame, side);
    } else if (ob && you !== null && (frame.phase === PHASE_COUNTDOWN || ob.roundTime - frame.time_left < START_SECONDS)) {
      const note = matchPoint(frame.score, this.toWin, team, this.winBy);
      return {
        key: `start${played}`, kind: "start", team: null, title: side === "attack" ? "Attack" : "Defend", note,
        was: this.sideBefore && this.sideBefore !== side ? (side === "attack" ? "Defend" : "Attack") : null,
        line: [note, taskOf(side, ob.sites.length)].filter(Boolean).join(". "),
      };
    }
    if (this.alone !== null && frame.tick - this.alone < ALONE_SECONDS * this.rate) {
      const left = aliveOf(frame, 1 - team, ob);
      if (left > 0) {
        const line = `${left === 1 ? "One" : left === 2 ? "Two" : left} of them left`;
        return { key: `alone${played}`, kind: "alone", team: null, title: this.quiet ? `1 v ${left}` : "Only you left", line, was: null };
      }
    }
    return null;
  }

  planted(frame, side) {
    const { objective: ob } = this;
    const site = ob.sites.length > 1 ? siteIndexOf(ob.sites, frame.objective.device) : -1;
    const line = side === "attack" ? `Keep them off it for ${Math.round(ob.fuseTime)} seconds`
      : side === "defend" ? `Get there and hold ${keyFor("use")} to defuse it` : `${Math.round(ob.fuseTime)} seconds to defuse it`;
    return {
      key: `plant${frame.score.join()}`, kind: "plant", team: null,
      title: site >= 0 ? `Planted on ${"AB"[site]}` : "Device planted", line, was: null,
    };
  }

  /** The pause after a round, or the end of the match. */
  over(frame) {
    const { you, team, objective: ob } = this;
    const reason = endReason(frame, this.reason, ob);
    const last = frame.match_winner !== -1;
    const key = `over${frame.score.join()}|${frame.winner}|${reason}|${last}`;
    const base = { key, was: null };
    if (frame.winner === -1 && !last) return { ...base, team: null, kind: "round", title: "Draw", line: "Nobody wins the round" };
    const winner = last ? frame.match_winner : frame.winner;
    if (you === null) {
      const title = `${TEAM_NAMES[winner]} wins the ${last ? "match" : "round"}`;
      return { ...base, team: winner, kind: "round", title, line: reasonText(frame, reason) ?? `${frame.score[0]} to ${frame.score[1]}` };
    }
    const won = winner === team;
    const by = this.by === null ? null : this.by === you ? "You" : this.names[this.by];
    const line = endLine(frame, reason, team, by, ob) || `${frame.score[team]} to ${frame.score[1 - team]}`;
    return { ...base, team: winner, kind: won ? "won" : "lost", title: `${last ? "Match" : "Round"} ${won ? "won" : "lost"}`, line };
  }
}

/**
 * What a kill was made with, from the events of its tick: {weapon, head, behind}. Only the knife's swing says whether it
 * came from behind.
 */
export function killOf(e, events = []) {
  const swing = events.find((s) => s.e === "swing" && s.actor === e.actor && s.target === e.target);
  return { weapon: weaponKind(e.weapon), head: e.zone === ZONE_HEAD, behind: Boolean(swing?.back) };
}

/** The same in words: "Rifle", "Sidearm, headshot", "Knife, from behind". */
export function weaponLine({ weapon, head, behind }) {
  return `${WEAPON_NAMES[weapon]}${head ? ", headshot" : behind ? ", from behind" : ""}`;
}

/** Who won each round of a match, in order, for its result. */
export class MatchStory {
  constructor(you) {
    this.you = you;
    this.rounds = [];
  }

  /** The events of a frame, each once; `score` is the frame's. */
  note(events, score) {
    if (score[0] + score[1] < this.rounds.length) this.rounds = []; // the next match
    for (const e of events) if (e.e === "round_end") this.rounds.push(e.winner);
  }
}

/**
 * The winners of the rounds behind a score, first to last: the story's when it saw them all, else (the page was loaded
 * again on the way) as many for each team, the teams in turn.
 */
export function roundsOf(score, story = null) {
  const seen = story?.rounds ?? [];
  if ([0, 1].every((team) => seen.filter((winner) => winner === team).length === score[team])) return seen.filter((winner) => winner >= 0);
  const out = [];
  for (let k = 0; k < Math.max(...score); k++) {
    for (const team of [0, 1]) if (k < score[team]) out.push(team);
  }
  return out;
}
