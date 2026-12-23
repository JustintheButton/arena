// How the game goes, in a line each, for a start page: the match itself says none of it.
import { keyFor } from "./keybinds.js";

/** [word, line] each. rounds, half, lead: the match; weapons: false without the knife; skirmish: one against one. */
export function howTo({ rounds, half = 1, lead = 1, weapons = true, skirmish = false }) {
  const run = weapons === false ? "" : "You run fastest with the knife out. ";
  return [
    ...(skirmish ? [
      ["Win", `First to ${rounds} kills. No bomb, no team.`],
    ] : [
      ["Attack", `Hold ${keyFor("use")} on A or B to plant the bomb, then keep them off it until it goes off.`],
      ["Defend", `Stop the plant. If the bomb is down, hold ${keyFor("use")} on it to defuse. Half a defuse stays done.`],
      ["Win", `First to ${rounds} rounds${lead > 1 ? `, ${lead} ahead` : ""}. You swap sides after ${half}.`],
    ]),
    ["Smoke", `Hold ${keyFor("smoke")} for the map and click a spot.`],
    ["Flash", `Hold ${keyFor("flash")} to aim, let go to throw.`],
    ...(weapons === false ? [] : [["Sights", `Hold ${keyFor("aim")} to look closer. Your shots are the same either way.`]]),
    ["Move", `${run}Walking is silent. Crouching steadies your shots.`],
  ];
}

/** Puts them into a <dl>. */
export function showHowTo(list, game) {
  list.replaceChildren(...howTo(game).flatMap(([word, line]) => [["dt", word], ["dd", line]]).map(([tag, words]) => {
    const e = document.createElement(tag);
    e.textContent = words;
    return e;
  }));
}
