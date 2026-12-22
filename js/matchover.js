// The end of a friends match: the result, or why there is none, and the way to the next one. The one loud thing in the
// game: a screen of silver for the player's win, of black for the bots', and the rounds set down one after another.
import { rootOf, startMatch } from "./friendsapi.js";
import { animate, lessMotion } from "./motion.js";
import { roundsOf } from "./moments.js";

const ROUND_MS = 120; // between two rounds' marks

/** The panel's words for a "match_over" message: {title, score, line}. */
export function resultOf(msg, against = "The bots") {
  const kills = msg.kills === 0 ? "no kills" : msg.kills === 1 ? "1 kill" : `${msg.kills} kills`;
  const deaths = msg.deaths === 0 ? "never died" : msg.deaths === 1 ? "died once" : `died ${msg.deaths} times`;
  const shots = `You got ${kills} and ${deaths}.`;
  if (msg.why === "played") return { title: msg.won ? "You won" : `${against} won`, score: msg.score, line: shots, won: msg.won };
  if (msg.why === "idle") return { title: "The match was stopped", score: null, line: "Nobody touched it for three minutes." };
  if (msg.why === "elsewhere") return { title: "This match moved", score: null, line: "It's open in another tab now." };
  if (msg.why === "closed") return { title: "The match was stopped", score: null, line: "The server is closing. Try again in a few minutes." };
  return { title: "This match is over", score: null, line: "Start a new one whenever you like." };
}

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** The two sides' rows: a mark for each round in the order they were played, filled where that side won it. */
function scoreBoard(score, story, against) {
  const rounds = roundsOf(score, story);
  const root = el("div", "mv-score");
  const numbers = [];
  const marks = [[], []];
  ["You", against].forEach((name, team) => {
    const row = el("div", "mv-team");
    const line = el("span", "mv-marks");
    marks[team] = rounds.map((winner) => el("i", winner === team ? "took" : ""));
    line.append(...marks[team]);
    numbers.push(el("b", "mv-number", String(score[team])));
    row.append(el("span", "mv-name", name), line, numbers[team]);
    root.append(row);
  });
  return { root, rounds, marks, numbers };
}

/** The rounds one by one, the numbers counting with them. */
function tell({ rounds, marks, numbers }, score) {
  if (lessMotion()) return;
  const counts = [0, 0];
  const show = () => numbers.forEach((number, team) => (number.textContent = String(counts[team])));
  show();
  rounds.forEach((winner, k) => {
    const delay = 420 + ROUND_MS * k;
    animate(marks[winner][k], [{ opacity: 0, transform: "scale(0.4)" }, { opacity: 1, transform: "none" }], { duration: 140, delay, fill: "backwards" });
    setTimeout(() => {
      counts[winner]++;
      show();
    }, delay);
  });
  setTimeout(() => numbers.forEach((number, team) => (number.textContent = String(score[team]))), 480 + ROUND_MS * rounds.length);
}

/**
 * Shows the result over the page. `story`: who won which round as the page saw it (moments.js MatchStory), or null.
 * against: the other side's name. again: starts another match in place of the server's ({url} or {error}, or nothing
 * when it has left the page).
 */
export function showResult({ root, storage, msg, story = null, against = "The bots", again: start = null }) {
  const home = rootOf(window.location.pathname);
  const said = resultOf(msg, against);
  const panel = el("div", `match-over${said.won === undefined ? "" : said.won ? " won" : " lost"}`);
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", said.title);
  const title = el("h1", "", said.title);
  const board = said.score ? scoreBoard(said.score, story, against) : null;
  panel.append(title, ...(board ? [board.root] : []), el("p", "match-over-line", said.line));
  const error = el("p", "match-over-error");
  error.setAttribute("role", "alert");
  const again = el("button", "match-over-again", "Play again");
  again.type = "button";
  again.addEventListener("click", async () => {
    again.disabled = true;
    error.textContent = "";
    const next = await (start ?? (() => startMatch(home, storage)))();
    if (!next) return;
    if (next.url) window.location.assign(next.url);
    else {
      error.textContent = next.error;
      again.disabled = false;
    }
  });
  const back = el("a", "match-over-home", "Back to the start page");
  back.href = home;
  panel.append(again, back, error);
  root.append(panel);
  animate(panel, [{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: "linear" });
  animate(title, [{ transform: "translateY(16px)" }, { transform: "none" }], { duration: 420 });
  if (board) tell(board, said.score);
  again.focus({ preventScroll: true });
  return panel;
}
