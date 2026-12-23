// The controls as a plain list of keys and words, as the player set them: on the friends start page and on the pause screen of a match.
import { keyFor } from "./keybinds.js";

/**
 * The controls of a game, [key, what it does] each. options: weapons (the sidearm and the knife), abilities (the smoke
 * and the flash), map (a smoke is sent from a map), objective (there is a device), board (Tab has a scoreboard).
 */
export function controlRows({ weapons = true, abilities = true, map = true, objective = true, board = false } = {}) {
  return [
    [["forward", "left", "back", "right"].map(keyFor).join(" "), "Move"],
    ["Mouse", keyFor("fire") === "Click" ? "Look, click to shoot" : `Look (${keyFor("fire")} shoots)`],
    ...(weapons ? [[keyFor("aim"), "Hold to look down the sights"]] : []),
    ...(weapons ? [[["rifle", "sidearm", "knife"].map(keyFor).join(" "), "Rifle, sidearm, knife: lighter runs faster"]] : []),
    [keyFor("reload"), "Reload"],
    [keyFor("jump"), "Jump"],
    [keyFor("crouch"), "Crouch, for a steadier shot"],
    [keyFor("walk"), "Walk, so nobody hears you"],
    ...(abilities ? [
      [keyFor("smoke"), map ? "Hold for the smoke map, click a spot" : "Hold to aim a smoke, let go to throw"],
      [keyFor("flash"), "Hold to aim a flash, let go to throw"],
    ] : []),
    ...(objective ? [[keyFor("use"), "Hold to plant or defuse the device"]] : []),
    ...(board ? [[keyFor("board"), "Hold for the scoreboard"]] : []),
  ];
}

/** The list itself. */
export function controlsList(options) {
  const list = document.createElement("dl");
  list.className = "controls";
  for (const row of controlRows(options)) {
    row.forEach((words, k) => {
      const e = document.createElement(k ? "dd" : "dt");
      e.textContent = words;
      list.append(e);
    });
  }
  return list;
}
