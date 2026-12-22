// What a player has, in the corners of the first-person view: health and armour at the left; at the right the weapon in
// hand with its ammunition. The three weapons with their keys (a hello with `weapons`) show for a moment after a switch
// and at a round's start. The draw and the reload run on the server's own draw_left and reload_left, so they end on the
// tick it says. The DOM is touched only where something changed.
import { animate } from "./motion.js";
import { icon, weaponKind, WEAPON_KINDS, WEAPON_NAMES } from "./icons.js";
import { keyFor } from "./keybinds.js";

const SLOTS_MS = 1500; // the three weapons stand this long
export const LOW_HEALTH = 25;

/**
 * What to show of the weapon in a player's hands: {kind, ammo, magazine (null for the knife), ready: 0..1 of the draw
 * (1: it can be used), reload: 0..1 of a reload or null, empty}. In a game without `weapons`: the rifle.
 */
export function handsView(p, hello) {
  const kind = weaponKind(p.weapon);
  const rule = hello.weapons?.[kind];
  const magazine = kind === "knife" ? null : rule?.magazine ?? hello.rules.magazine;
  const ammo = kind === "knife" ? null : kind === "sidearm" ? p.sidearm_ammo : p.ammo;
  const share = (left, whole) => (whole > 0 ? Math.min(1, Math.max(0, 1 - left / whole)) : 1);
  const reloading = p.alive && magazine !== null && p.reload_left > 0;
  return {
    kind,
    ammo,
    magazine,
    ready: p.alive && p.draw_left > 0 ? share(p.draw_left, rule?.draw) : 1,
    reload: reloading ? share(p.reload_left, rule?.reload ?? hello.rules.reload_time) : null,
    empty: magazine !== null && !reloading && ammo === 0,
  };
}

function el(tag, className, ...inside) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  e.append(...inside);
  return e;
}

export class Hands {
  /** The elements are the page's own (index.html). */
  constructor(find = (id) => document.getElementById(id)) {
    this.vitals = find("vitals");
    this.health = find("fphealth");
    this.armor = find("fparmor");
    this.left = this.vitals.querySelector(".vt-left");
    this.lost = this.vitals.querySelector(".vt-lost");
    this.box = find("hands");
    this.slots = this.box.querySelector(".hd-slots");
    this.art = this.box.querySelector(".hd-art");
    this.ammo = find("fpammo");
    this.line = this.box.querySelector(".hd-line");
    this.crosshair = find("crosshair");
    this.need = find("need"); // the ammunition prompt under the crosshair
    this.hello = null;
    this.armor.before(icon("armor", "Armour"));
    this.count = el("b", "", "0");
    this.whole = el("i", "", " / 0");
    this.ammo.replaceChildren(this.count, this.whole);
  }

  setup(hello, playing) {
    this.hello = hello;
    this.playing = playing;
    this.shown = null; // the slot on screen; a change of player moves nothing
    this.seen = {}; // the last value of each part
    this.tabs = !hello.weapons ? [] : WEAPON_KINDS.map((kind, k) => el("span", "hd-slot", el("b", "", String(k + 1)), icon(kind, WEAPON_NAMES[kind])));
    this.slots.replaceChildren(...this.tabs);
    this.slots.hidden = true;
  }

  /** The three weapons with their keys, for a moment. */
  showSlots() {
    if (!this.tabs?.length) return;
    this.slots.hidden = false;
    this.standing?.cancel();
    this.standing = animate(this.slots, [{ opacity: 0 }, { opacity: 1, offset: 0.05 }, { opacity: 1, offset: 0.88 }, { opacity: 0 }], { duration: SLOTS_MS, easing: "linear" });
    if (this.standing) this.standing.onfinish = () => (this.slots.hidden = true);
  }

  /** Whether a part's value is new; remembers it. */
  changed(part, value) {
    if (this.seen[part] === value) return false;
    this.seen[part] = value;
    return true;
  }

  /** The player of `slot` in a frame. */
  update(p, slot) {
    const same = this.shown === slot;
    this.shown = slot;
    this.updateVitals(p);
    this.updateWeapon(p, same);
  }

  updateVitals(p) {
    const health = Math.ceil(p.health);
    if (this.changed("health", health)) {
      this.health.textContent = String(health);
      const share = `scaleX(${Math.max(0, Math.min(1, p.health / this.hello.rules.max_health)).toFixed(3)})`;
      this.left.style.transform = share;
      this.lost.style.transform = share; // follows after a moment (css/viewer.css .vt-lost): what a hit took stays in sight
      this.vitals.classList.toggle("low", health <= LOW_HEALTH);
    }
    const armor = Math.ceil(p.armor);
    if (this.changed("armor", armor)) {
      this.armor.textContent = String(armor);
      this.armor.parentElement.classList.toggle("none", armor <= 0);
    }
  }

  updateWeapon(p, same) {
    const view = handsView(p, this.hello);
    const before = this.seen.kind;
    if (this.changed("kind", view.kind)) {
      this.crosshair.dataset.hand = view.kind;
      this.box.dataset.hand = view.kind;
      this.art.replaceChildren(icon(view.kind, WEAPON_NAMES[view.kind]));
      this.tabs.forEach((tab, k) => tab.classList.toggle("on", WEAPON_KINDS[k] === view.kind));
      if (same && before) this.showSlots();
    }
    const ready = view.ready >= 1;
    if (this.changed("ready", ready)) {
      this.box.classList.toggle("drawing", !ready);
      this.crosshair.classList.toggle("waiting", !ready);
    }
    const reloading = view.reload !== null;
    if (this.changed("reloading", reloading)) this.box.classList.toggle("reloading", reloading);
    // The line: the draw or the reload while one runs, else what is left in the magazine.
    const share = !ready ? view.ready : reloading ? view.reload : view.magazine === null ? 0 : view.ammo / view.magazine;
    if (this.changed("line", share)) this.line.style.transform = `scaleX(${share.toFixed(4)})`;
    if (this.changed("ammo", view.ammo) && view.ammo !== null) this.count.textContent = String(view.ammo);
    if (this.changed("magazine", view.magazine) && view.magazine !== null) this.whole.textContent = ` / ${view.magazine}`;
    const need = this.playing && p.alive && ready && view.empty ? keyFor("reload") : null;
    if (this.changed("need", need)) {
      this.need.hidden = need === null;
      if (need !== null) this.need.replaceChildren(Object.assign(document.createElement("kbd"), { textContent: need }), "Reload");
    }
  }
}
