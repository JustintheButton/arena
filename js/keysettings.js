// The controls, in the settings box and on the friends start page: a row an action with the key that does it. Click the key, press another: done.
import { ACTIONS } from "./keybinds.js";

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** The element. binds: a KeyBinds; changed(): called after every change; fold: closed at first, under the word "Controls". */
export function keySettings(binds, changed = () => {}, { fold = true } = {}) {
  const root = el(fold ? "details" : "div", "play-settings-keys");
  const list = el("div", "play-keys");
  const said = el("p", "play-keys-said", "Click a key, then press the new one.");
  said.setAttribute("role", "status");
  const reset = el("button", "play-keys-reset", "Reset the controls");
  reset.type = "button";
  root.append(...(fold ? [el("summary", "", "Controls")] : []), list, said, reset);
  const buttons = new Map();
  let waiting = null; // the action whose new key is awaited

  const show = () => {
    for (const [action, button] of buttons) {
      button.textContent = action === waiting ? "Press a key" : binds.name(action);
      button.classList.toggle("waiting-key", action === waiting);
    }
  };
  const stop = () => {
    waiting = null;
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("mousedown", onMouse, true);
    show();
  };
  const take = (code) => {
    const [action, other] = [waiting, binds.of(code)];
    if (!binds.free(code)) {
      said.textContent = "That one is taken by the page. Press another.";
      return;
    }
    binds.bind(action, code);
    const label = (a) => ACTIONS.find(([id]) => id === a)[1];
    said.textContent = other && other !== action ? `${label(action)} is ${binds.name(action)} now, and ${label(other)} is ${binds.name(other)}.` : `${label(action)} is ${binds.name(action)} now.`;
    stop();
    changed();
  };
  // Before anything else on the page hears it: the key is only being chosen, not used.
  const onKey = (e) => {
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.code === "Escape") {
      said.textContent = "Nothing changed.";
      stop();
    } else if (!e.repeat && e.code) take(e.code);
  };
  const onMouse = (e) => {
    e.preventDefault();
    e.stopImmediatePropagation();
    take(`Mouse${e.button}`);
    // The click that goes with this press must not open the next row or start the game, nor a side button leave the page;
    // the next click is the player's own again (a middle or side button makes none).
    const drop = (c) => { c.preventDefault(); c.stopImmediatePropagation(); };
    for (const type of ["mouseup", "click", "auxclick", "contextmenu"]) window.addEventListener(type, drop, true);
    const done = () => setTimeout(() => { for (const type of ["mouseup", "click", "auxclick", "contextmenu"]) window.removeEventListener(type, drop, true); }, 0);
    window.addEventListener("pointerup", done, { capture: true, once: true });
  };

  for (const [action, label] of ACTIONS) {
    const button = el("button", "play-key");
    button.type = "button";
    button.setAttribute("aria-label", `Change the key for ${label}`);
    button.addEventListener("click", () => {
      if (waiting) stop();
      waiting = action;
      said.textContent = `Press the new key for ${label}. Esc leaves it.`;
      window.addEventListener("keydown", onKey, true);
      window.addEventListener("mousedown", onMouse, true);
      button.blur();
      show();
    });
    buttons.set(action, button);
    const row = el("div", "play-keys-row");
    row.dataset.action = action;
    row.append(el("span", "", label), button);
    list.append(row);
  }
  reset.addEventListener("click", () => {
    if (waiting) stop();
    binds.reset();
    said.textContent = "The controls are as they were at first.";
    show();
    changed();
  });
  root.addEventListener("toggle", () => { if (!root.open && waiting) stop(); }); // folded away while waiting
  show();
  return root;
}
