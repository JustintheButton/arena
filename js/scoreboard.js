// The scoreboard of a friends match, up while Tab is held: the rounds, and every player's kills and deaths. The counts are
// the server's ("tally" messages, python/arena/server/friends.py), so a page loaded again has them all.
import { teamOf } from "./protocol.js";

/** The problems of a tally message for `players` players: none when it is fine. */
export function checkTally(msg, players) {
  const good = (v) => Array.isArray(v) && v.length === players && v.every((n) => Number.isInteger(n) && n >= 0);
  return ["kills", "deaths"].filter((k) => !good(msg[k])).map((k) => `${k} must be a count a player`);
}

/** The two teams' rows, the player's own team first, the most kills first in each: [[{slot, name, kills, deaths, me}]]. */
export function boardRows(hello, tally, you) {
  const mine = you === null ? 0 : teamOf(hello, you);
  return [mine, 1 - mine].map((team) => hello.slots
    .map((slot, i) => ({ slot: i, name: slot.name, kills: tally?.kills[i] ?? 0, deaths: tally?.deaths[i] ?? 0, me: i === you }))
    .filter((row) => teamOf(hello, row.slot) === team)
    .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || a.slot - b.slot));
}

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

export class Scoreboard {
  constructor(root) {
    this.root = el("div", "board");
    this.root.hidden = true;
    root.append(this.root);
    this.hello = this.tally = null;
    this.you = null;
    this.key = "";
  }

  setup(hello, you) {
    this.hello = hello;
    this.you = you;
    this.key = "";
  }

  show(on) {
    this.root.hidden = !on || !this.hello;
  }

  /** The counts or the picture changed: writes the board again when it is up and something on it is new. */
  update(frame) {
    if (this.root.hidden) return;
    const alive = frame.players.map((p) => p.alive);
    const key = JSON.stringify([this.tally, frame.score, alive]);
    if (key === this.key) return;
    this.key = key;
    this.root.replaceChildren(...boardRows(this.hello, this.tally, this.you).map((rows, k) => {
      const team = teamOf(this.hello, rows[0].slot);
      const side = el("section", `board-side team${team}`);
      const head = el("div", "board-row board-head");
      head.append(el("b", "", this.hello.skirmish ? (k ? "The bot" : "You") : k ? "The bots" : "Your team"), el("b", "board-score", String(frame.score[team])), el("span", "", "Kills"), el("span", "", "Deaths"));
      side.append(head, ...rows.map((row) => {
        const line = el("div", `board-row${row.me ? " me" : ""}${alive[row.slot] ? "" : " dead"}`);
        line.append(el("span", "board-name", row.name), el("span"), el("b", "", String(row.kills)), el("b", "", String(row.deaths)));
        return line;
      }));
      return side;
    }));
  }
}
