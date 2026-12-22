// The start page of the game that runs in the page itself: which game, which map, the keys, Play.
import { safeStorage } from "./storage.js";
import { toneOf } from "./tone.js";
import { KeyBinds, useBinds } from "./keybinds.js";
import { keySettings } from "./keysettings.js";
import { showHowTo } from "./howto.js";
import { minimapLayout, paintMap } from "./minimap.js";
import { MAPS, fileList } from "./webfiles.js";
import { choices, deletedWords, keepChoices, missing, playerNumber } from "./friendsapi.js";
import { collectAt, tell } from "./webcollect.js";

const $ = (id) => document.getElementById(id);
const KEPT = "arena.web.choice";
const GAMES = { "3v3": { rounds: 7, half: 6, lead: 2 }, "1v1": { rounds: 10, skirmish: true } }; // python/arena/web.py FORMATS
const storage = safeStorage(() => window.localStorage);
const binds = new KeyBinds(storage);
useBinds(binds);
toneOf(window.location.search, storage);
const form = $("start");
let maps = null; // every map's walls, by name
let shown = null; // the game whose maps stand there
let collect = null; // where the matches go, on a page that keeps them
let asked = false; // Play was pressed: from then on what is missing is said
const say = (text) => ($("notice").textContent = text);

const kept = (() => {
  try {
    return JSON.parse(storage.getItem(KEPT) ?? "{}") ?? {};
  } catch {
    return {};
  }
})();

/** A map to choose: its picture from above and its name. */
function mapChoice(id, name, map) {
  const label = document.createElement("label");
  const input = Object.assign(document.createElement("input"), { type: "radio", name: "map", value: id });
  const canvas = document.createElement("canvas");
  const layout = minimapLayout(map.bounds, 150);
  canvas.width = 2 * layout.width;
  canvas.height = 2 * layout.height;
  const g = canvas.getContext("2d");
  g.scale(2, 2);
  paintMap(g, map, layout, "#0c0d0f");
  const word = document.createElement("span");
  word.textContent = name;
  label.append(input, canvas, word);
  return label;
}

/** The question about recording and what the player plays with, on a page that keeps the matches. */
async function askToRecord() {
  collect = await collectAt();
  if (!collect) return;
  const { device, agreed } = choices(storage);
  if (device) form.elements.device.value = device;
  $("agreed").checked = agreed;
  $("record").hidden = false;
  $("forget").hidden = !agreed;
}

async function begin() {
  await askToRecord();
  maps = await (await fetch(new URL("../game/maps.json", import.meta.url))).json();
  form.elements.kind.value = Object.hasOwn(MAPS, kept.kind ?? "") ? kept.kind : "3v3";
  show();
  if (!window.matchMedia("(any-pointer: fine)").matches) say("You need a computer, with a keyboard and a mouse.");
  // The game's files come while the page is read, so Play has less to wait for.
  for (const f of await fileList()) fetch(f.url, { priority: "low" }).then((r) => r.arrayBuffer()).catch(() => {});
}

/** The page for the game chosen: its maps, its rules, and nothing of the bomb in a game without one. */
function show() {
  const kind = form.elements.kind.value || "3v3";
  const game = GAMES[kind];
  showHowTo($("rules"), game);
  document.body.classList.toggle("skirmish", Boolean(game.skirmish));
  if (shown === kind || !maps) return;
  shown = kind;
  $("maps").querySelectorAll("label").forEach((label) => label.remove());
  $("maps").append(...MAPS[kind].map((id, k) => mapChoice(id, `Map ${k + 1}`, game.skirmish ? { ...maps[id], site: null, sites: [] } : maps[id])));
  form.elements.map.value = MAPS[kind].includes(kept[kind]) ? kept[kind] : MAPS[kind][0];
}
$("how").append(keySettings(binds, show, { fold: false }));

form.addEventListener("change", () => {
  if (asked && collect) say(missing(form, $("agreed")) ?? "");
  show();
  kept.kind = form.elements.kind.value;
  kept[kept.kind] = form.elements.map.value;
  storage.setItem(KEPT, JSON.stringify(kept));
});
form.addEventListener("submit", (e) => {
  e.preventDefault();
  asked = true;
  if (collect) {
    const words = missing(form, $("agreed"));
    if (words) {
      say(words);
      (form.elements.device.value ? $("agreed") : form.elements.device[0]).focus();
      return;
    }
    keepChoices(storage, { device: form.elements.device.value, agreed: true });
  }
  document.body.classList.add("leaving");
  const { kind, map } = form.elements;
  setTimeout(() => window.location.assign(`play.html?web=${kind.value}&map=${map.value}&play=0&friends=1`), 180);
});
window.addEventListener("pageshow", () => document.body.classList.remove("leaving"));

$("forget").addEventListener("click", async () => {
  const said = await tell(collect.url, { t: "forget", player: playerNumber(storage) });
  say(said ? deletedWords(said.deleted) : "That did not work. Check your connection, then try again.");
});

begin().catch(() => say("The game could not be loaded. Reload the page."));
