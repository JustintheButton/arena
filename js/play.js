// Play mode controller: pointer lock, keyboard and mouse, the 64 Hz input sender,
// local aim, death state and the settings box. It touches the page only through the
// elements it is given and the ones it creates itself. No camera, no HUD.
//
// createPlay(options) -> controller
//   options.canvas   the element that takes pointer lock
//   options.root     an element the controller appends its overlay elements to
//   options.send     send(msg): one message object to the server (caller serialises it)
//   options.storage  { getItem, setItem }
//   options.settingsExtras  elements appended to the settings box (the audio volume row)
//   options.now      () -> milliseconds; defaults to performance.now
//   options.quiet    few words on the picture (a friends match): whom a player who is out watches, by name alone
//   options.onLock   onLock(locked): called when the mouse is taken or let go (a friends match pauses with it)
//   controller: onHello, onSnap, active, slot, view(), watching(), placing(), wantedWeapon(), feedMouse, setHeld,
//     pressPlace, releasePlace, wheelPlace, cancelPlace, pressWeapon, wheelWeapon, setHint, dispose
//
// The smoke and the flash (a hello with `abilities`): hold Q (smoke) or F (flash) to aim, the wheel steps the
// distance through the hello's place_dist, let go to place, the right button cancels (input.js Placer). The place
// goes out at once, in the `place` field of an input message ([kind, dist]); the server's core decides whether it
// lands. A game without the rule never sends the field.
//
// In a game with the map smoke (the hello's smoke_map_time) Q holds a map of the level instead (smokemap.js): the mouse
// moves its ring and not the view, a click sends the smoke to that point, letting go or the right button puts it away.
//
// The three weapons (a hello with `weapons`): 1, 2 and 3 take the rifle, the sidearm and the knife in hand, and so does
// the wheel while no place key is held (weapons.js). The switch rides in the reload key of the messages until a snap
// shows it done. With the smoke map in the hands it is left alone, as the core leaves it.

import { keysFromState, mouseToTurn, Placer } from "./input.js";
import { KeyBinds, WEAPON_OF } from "./keybinds.js";
import { keySettings } from "./keysettings.js";
import { LocalAim } from "./aim.js";
import { PHASE_ROUND_OVER, matesOf } from "./protocol.js";
import { SmokeMap, mapRuleOf } from "./smokemap.js";
import { WeaponSwitch, WeaponWheel, weaponsOf } from "./weapons.js";
import { FIRST_DISTANCE, PLACE_DISTANCES, PLACE_KINDS, abilitiesOf, playerAbilities } from "./abilities.js";

const SEND_HZ = 64;
const KEEP_ALIVE_MS = 250;
const MAX_TURN = (45 * Math.PI) / 180;
const SENS_MIN = 0.01;
const SENS_MAX = 0.3;
const SENS_DEFAULT = 0.05;
const SENS_KEY = "arena.play.sensitivity";
const TAKEN_SHOWN_MS = 8000;

const AIM_HINT = "Hold Q (smoke) or F (flash) to aim, the wheel sets 5 to 20 m, let go to place, right button cancels";
const MAP_HINT = "Hold Q for the smoke map and click where you want it. Hold F to aim a flash, let go to throw it";

const WEAPON_HINT = "1 rifle, 2 sidearm, 3 knife, or turn the wheel";

const ZERO_KEYS = [0, 0, 0, 0, 0, 0, 0, 0];
const RELOAD_KEY = 6; // the reload key's place among the eight: a switch goes there too

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function el(tag, className, text) {
  const e = document.createElement(tag);
  e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

export function createPlay(options) {
  const { canvas, root, send, storage } = options;
  const now = options.now || (() => performance.now());
  const binds = options.binds ?? new KeyBinds(storage);

  const aim = new LocalAim();
  const held = new Set(); // logical names
  const down = new Set(); // key codes physically down
  let sens = loadSensitivity();

  let playMode = false;
  let slot = null;
  let names = [];
  let teams = null; // the hello, when every slot in it names its team (matesOf); null: two equal teams by slot order
  let locked = false;
  let aiming = false; // the button for the sights is down
  let lookScale = 1; // the picture's nearness slows the mouse as much (setLookScale)
  let clickMenu = false; // the left button went down with Ctrl: on a Mac that raises a context menu
  let driven = false; // a test hook is feeding input, standing in for pointer lock
  let dead = false;
  let mate = null; // the teammate's slot while we are dead, else null
  let lastTick = null;
  let lastPhase = null;
  let pendingYaw = 0;
  let pendingPitch = 0;
  let lastKeys = ZERO_KEYS.join();
  let lastSend = 0;
  let timer = null;
  let takenTimer = null;
  let disposed = false;
  let skipMove = false; // the first movement after a lock can be a spurious jump
  let abilities = null; // the hello's abilities (the smoke and the flash on), else null
  const placer = new Placer(PLACE_DISTANCES, FIRST_DISTANCE);
  let pendingPlace = null; // {kind, dist} let go and not yet sent
  let charges = null; // own {smokes, flashes, blind, busy} from the last snap
  let placesSent = 0; // places sent (read by the test hook)
  let mapRule = null; // the map smoke's {time, cell}, else null (a smoke is aimed)
  let lastSnap = null;
  let weapons = null; // the hello's weapons (the three of them in the game), else null
  const change = new WeaponSwitch();
  const wheel = new WeaponWheel();

  // ---- elements ----
  const overlay = el("div", "play-overlay");
  const retryLine = el("div", "play-overlay-retry", "Try again in a moment");
  retryLine.hidden = true;
  // The keys line; in an objective game the page names what E does for the player's side (setHint).
  const keysHint = el("div", "play-overlay-hint", "W A S D move, Space jump, Shift walk, R reload, E use, click to fire");
  // Shown only in a game with the smoke and the flash.
  const placeHint = el("div", "play-overlay-hint", AIM_HINT);
  placeHint.hidden = true;
  const weaponHint = el("div", "play-overlay-hint", WEAPON_HINT); // only in a game with the three weapons
  weaponHint.hidden = true;
  const overlayTitle = el("div", "play-overlay-title", "Click to play");
  overlay.append(
    overlayTitle,
    retryLine,
    keysHint,
    weaponHint,
    placeHint,
    el("div", "play-overlay-hint", "C crouches (Ctrl also works, but a browser may take Ctrl+W for closing the tab, so C is safer)"),
    el("div", "play-overlay-hint", "Esc releases the mouse, O opens the settings, K shows your keys"),
  );
  const outLine = el("div", "play-line play-out");
  const smokeMap = new SmokeMap(root, options.teamColors);
  const takenLine = el("div", "play-line play-taken", "That player cannot be played here. Watching instead.");
  const gear = el("button", "play-gear", "⚙");
  gear.type = "button";
  gear.title = "Settings (O)";
  gear.setAttribute("aria-label", "Settings");
  const settings = el("div", "play-settings");
  const sliderId = "play-sens-slider";
  const label = el("label", "play-settings-label", "Mouse sensitivity");
  label.htmlFor = sliderId;
  const slider = el("input", "play-slider");
  slider.id = sliderId;
  slider.type = "range";
  slider.min = String(SENS_MIN);
  slider.max = String(SENS_MAX);
  slider.step = "0.01";
  const readout = el("span", "play-readout");
  const unit = el("div", "play-settings-unit", "degrees per count");
  settings.append(label, slider, readout, unit, ...(options.settingsExtras || []), keySettings(binds, () => {
    releaseAll();
    options.onBinds?.();
  }));
  for (const e of [overlay, outLine, takenLine, gear, settings]) e.hidden = true;
  root.append(overlay, outLine, takenLine, gear, settings);
  showSensitivity();

  function loadSensitivity() {
    const v = parseFloat(storage.getItem(SENS_KEY));
    return Number.isFinite(v) ? clamp(v, SENS_MIN, SENS_MAX) : SENS_DEFAULT;
  }

  function showSensitivity() {
    slider.value = String(sens);
    readout.textContent = sens.toFixed(2);
  }

  function refreshOverlay() {
    overlay.hidden = !(playMode && !locked);
  }

  // ---- sending ----
  function engaged() {
    return playMode && (locked || driven);
  }

  function sendNow(force) {
    const t = now();
    const keys = dead ? ZERO_KEYS : keysFromState(held);
    if (weapons && !dead) keys[RELOAD_KEY] = change.value(t, keys[RELOAD_KEY]);
    const id = keys.join();
    const dyaw = clamp(pendingYaw, -MAX_TURN, MAX_TURN);
    const dpitch = clamp(pendingPitch, -MAX_TURN, MAX_TURN);
    const changed = id !== lastKeys || pendingYaw !== 0 || pendingPitch !== 0 || pendingPlace !== null;
    if (!force && !changed && t - lastSend < KEEP_ALIVE_MS) return;
    // Whatever was clamped off never reaches the server, so take it back out of the local view.
    if (pendingYaw !== dyaw || pendingPitch !== dpitch) aim.apply(dyaw - pendingYaw, dpitch - pendingPitch, t);
    pendingYaw = 0;
    pendingPitch = 0;
    lastKeys = id;
    lastSend = t;
    const msg = { t: "input", keys, dyaw, dpitch };
    // Only a game with the smoke and the flash gets a place, and only on the message that carries it.
    if (pendingPlace !== null && abilities && !dead) {
      msg.place = [PLACE_KINDS[pendingPlace.kind], pendingPlace.dist];
      placesSent++;
    }
    pendingPlace = null;
    send(msg);
  }

  // ---- the three weapons ----
  /** 1, 2, 3 or the wheel: the switch goes out with the next message and stays in it until it is done. */
  function wantWeapon(id) {
    if (!weapons || !playMode || dead || lastPhase === PHASE_ROUND_OVER || smokeMap.isOpen) return;
    change.want(id, now());
  }

  function turnWheel(deltaY, deltaMode) {
    if (!weapons || smokeMap.isOpen) return;
    const id = wheel.turn(deltaY, deltaMode, change.current(now()), now());
    if (id !== null) wantWeapon(id);
  }

  // ---- the smoke and the flash ----
  /** Whether a place key may aim now: the rule on, playing, alive, between round ends, and a charge of it held. */
  function mayPlace(kind) {
    if (!abilities || !playMode || dead || lastPhase === PHASE_ROUND_OVER) return false;
    if (charges === null) return true; // no snap yet: the server decides
    return (kind === "smoke" ? charges.smokes : charges.flashes) > 0;
  }

  function pressPlace(kind) {
    if (!mayPlace(kind) || smokeMap.isOpen) return;
    if (kind === "smoke" && mapRule) {
      placer.cancel();
      smokeMap.open(lastSnap?.players[slot] ?? null, now());
      sendPlace({ kind: "map", dist: 1 });
      drawMap();
    } else {
      placer.press(kind);
    }
  }

  function sendPlace(place) {
    pendingPlace = place;
    if (engaged()) sendNow(true);
  }

  /** The click on the smoke map: the smoke goes to the ring; the map stays until it is on its way. */
  function chooseOnMap() {
    const cell = smokeMap.choose(now());
    if (cell !== null) sendPlace({ kind: "point", dist: cell });
    drawMap();
  }

  /** Puts the smoke map away; the server is told unless a point was chosen (that smoke still goes). */
  function closeMap() {
    if (!smokeMap.isOpen) return;
    const chosen = smokeMap.state.chosen !== null;
    smokeMap.close();
    if (!chosen && !dead) sendPlace({ kind: "map", dist: 0 });
  }

  function drawMap() {
    smokeMap.draw(lastSnap, slot, aim.yaw, now());
  }

  function releasePlace(kind) {
    if (kind === "smoke" && smokeMap.isOpen) {
      if (smokeMap.state.chosen === null) closeMap(); // a chosen smoke is on its way: the map closes with it
      return;
    }
    const place = placer.release(kind);
    if (place === null || !mayPlace(kind)) return;
    pendingPlace = place;
    if (engaged()) sendNow(true);
  }

  function tick() {
    if (engaged()) sendNow(false);
  }

  // The keep-alive clock starts when control starts, so the first message is the first change.
  function beforeEngaging() {
    if (!engaged()) lastSend = now();
  }

  // ---- input ----
  function onMouse(dx, dy) {
    if (dead || !playMode) return;
    if (lastPhase === PHASE_ROUND_OVER) return; // the game ignores input between rounds: the view holds still with it
    if (smokeMap.isOpen) { // the hands are on the map: the view holds still
      smokeMap.move(dx, dy);
      drawMap();
      return;
    }
    const { dyaw, dpitch } = mouseToTurn(dx, dy, sens * lookScale);
    aim.apply(dyaw, dpitch, now());
    pendingYaw += dyaw;
    pendingPitch += dpitch;
  }

  function releaseAll() {
    held.clear();
    down.clear();
    aiming = false;
    placer.cancel();
    closeMap();
    options.onBoard?.(false); // the key's own letting go may never be heard
  }

  function setHeld(list) {
    beforeEngaging();
    driven = true;
    releaseAll();
    for (const n of list) held.add(n);
  }

  function feedMouse(dx, dy) {
    beforeEngaging();
    driven = true;
    onMouse(dx, dy);
  }

  function onKeyDown(e) {
    if (e.code === "KeyO" && playMode && !e.repeat) {
      toggleSettings();
      e.preventDefault();
      return;
    }
    if (locked && press(e.code, e.repeat)) e.preventDefault();
  }

  function onKeyUp(e) {
    if (locked && letGo(e.code)) e.preventDefault();
  }

  /** A key or a button went down. True when it does something in this game (keybinds.js says what). */
  function press(code, repeat = false) {
    const action = binds.of(code);
    if (action === null) return false;
    if (action === "board") options.onBoard?.(true);
    else if (action === "smoke" || action === "flash") {
      if (!abilities) return false;
      if (!repeat) pressPlace(action);
    } else if (action in WEAPON_OF) {
      if (!weapons) return false;
      if (!repeat) wantWeapon(WEAPON_OF[action]);
    } else if (action === "aim") {
      if (!weapons) return false;
      aiming = true; // the page's own picture (sights.js): the game is not told
    } else if (action === "fire" && smokeMap.isOpen) {
      if (!repeat) chooseOnMap();
    } else {
      down.add(code);
      held.add(action);
    }
    return true;
  }

  function letGo(code) {
    const action = binds.of(code);
    if (action === null) return false;
    if (action === "board") options.onBoard?.(false);
    else if (action === "aim") aiming = false;
    else if (action === "smoke" || action === "flash") {
      if (!abilities) return false;
      releasePlace(action);
    } else {
      // Two keys can share an action (crouch); let it go only when neither is still down.
      down.delete(code);
      if (![...down].some((c) => binds.of(c) === action)) held.delete(action);
    }
    return true;
  }

  function onMouseDown(e) {
    if (!locked) return;
    clickMenu = e.button === 0 && e.ctrlKey;
    if (e.button === 2 && (smokeMap.isOpen || placer.holding !== null)) { // the right button drops a smoke or flash being aimed
      placer.cancel();
      if (smokeMap.isOpen && smokeMap.state.chosen === null) closeMap();
    } else if (e.button === 0 && smokeMap.isOpen) chooseOnMap(); // a click on the map, whatever shoots
    else press(`Mouse${e.button}`);
    // The middle button would start the browser's autoscroll, a side button leave the page.
    if (e.button !== 2) e.preventDefault();
  }

  // The wheel steps the distance while a place key is held; otherwise it goes through the weapons, in a game with them.
  function onWheel(e) {
    if (!locked) return;
    if (placer.holding !== null) placer.wheel(e.deltaY, e.deltaMode);
    else if (weapons) turnWheel(e.deltaY, e.deltaMode);
    else return;
    e.preventDefault();
  }

  // The context menu of a Ctrl+click on a Mac can swallow the mouseup, so fire is let go when one is raised. The right
  // button's own leaves the shooting alone: it is held to look down the sights.
  function onContextMenu(e) {
    if (!locked) return;
    e.preventDefault();
    if (clickMenu) letGo("Mouse0");
  }

  // Ctrl+W (crouch while walking) closes a tab and the browser does not let a page cancel it;
  // asking first is the most a page can do. Installed only while the pointer is locked.
  function onBeforeUnload(e) {
    e.preventDefault();
    e.returnValue = "";
  }

  function onMouseUp(e) {
    clickMenu = false;
    letGo(`Mouse${e.button}`);
  }

  function onMouseMove(e) {
    if (!locked) return;
    if (skipMove) {
      skipMove = false;
      return;
    }
    onMouse(e.movementX || 0, e.movementY || 0);
  }

  function onBlur() {
    if (held.size === 0 && down.size === 0) return;
    releaseAll();
    if (engaged()) sendNow(true);
  }

  function onLockChange() {
    const now_ = document.pointerLockElement === canvas;
    if (now_ === locked) return;
    if (now_) beforeEngaging();
    locked = now_;
    if (locked) {
      skipMove = true;
      retryLine.hidden = true;
      closeSettings();
      window.addEventListener("beforeunload", onBeforeUnload);
    } else {
      window.removeEventListener("beforeunload", onBeforeUnload);
      const wasEngaged = playMode;
      releaseAll();
      if (wasEngaged) sendNow(true);
    }
    refreshOverlay();
    options.onLock?.(locked);
  }

  function requestLock() {
    if (!playMode || locked) return;
    if (!canvas.requestPointerLock) return;
    // Raw mouse input first; a browser that rejects or does not know the option gets the plain call.
    const plain = () => attempt(() => canvas.requestPointerLock(), () => (retryLine.hidden = false));
    attempt(() => canvas.requestPointerLock({ unadjustedMovement: true }), plain);
  }

  function attempt(request, onFail) {
    let r;
    try {
      r = request();
    } catch {
      onFail();
      return;
    }
    if (r && typeof r.catch === "function") r.catch(onFail);
  }

  function onLockError() {
    if (playMode && !locked) retryLine.hidden = false;
  }

  // ---- settings ----
  function openSettings() {
    settings.hidden = false;
    if (document.pointerLockElement) document.exitPointerLock();
  }

  function closeSettings() {
    settings.hidden = true;
  }

  function toggleSettings() {
    if (settings.hidden) openSettings();
    else closeSettings();
  }

  function onSlider() {
    const v = parseFloat(slider.value);
    if (!Number.isFinite(v)) return;
    sens = clamp(v, SENS_MIN, SENS_MAX);
    readout.textContent = sens.toFixed(2);
    storage.setItem(SENS_KEY, String(sens));
  }

  // ---- listeners ----
  const on = [
    [window, "keydown", onKeyDown],
    [window, "keyup", onKeyUp],
    [window, "mousedown", onMouseDown],
    [window, "mouseup", onMouseUp],
    [window, "mousemove", onMouseMove],
    [window, "wheel", onWheel, { passive: false }],
    [window, "blur", onBlur],
    [window, "contextmenu", onContextMenu],
    [document, "pointerlockchange", onLockChange],
    [document, "pointerlockerror", onLockError],
    [overlay, "click", requestLock],
    [gear, "click", toggleSettings],
    [slider, "input", onSlider],
  ];
  for (const [target, type, fn, opts] of on) target.addEventListener(type, fn, opts);

  // ---- messages from the server ----
  function onHello(hello) {
    if (disposed) return;
    names = (hello.slots || []).map((s) => s.name);
    teams = Array.isArray(hello.slots) && hello.slots.length && hello.slots.every((s) => Number.isInteger(s.team)) ? hello : null;
    // Every hello starts a fresh connection: nothing from the old one carries over.
    lastTick = null;
    lastPhase = null;
    dead = false;
    mate = null;
    pendingYaw = 0;
    pendingPitch = 0;
    lastKeys = ZERO_KEYS.join(); // the new connection knows no keys: the first message carries the ones held
    abilities = abilitiesOf(hello);
    placer.setDistances(abilities?.place_dist ?? PLACE_DISTANCES, FIRST_DISTANCE, abilities?.flash_place_dist ?? null);
    placer.cancel();
    mapRule = mapRuleOf(abilities);
    lastSnap = null;
    smokeMap.setup(hello);
    pendingPlace = null;
    charges = null;
    weapons = weaponsOf(hello);
    weaponHint.hidden = weapons === null;
    change.reset();
    placeHint.hidden = abilities === null;
    placeHint.textContent = mapRule ? MAP_HINT : AIM_HINT;
    outLine.hidden = true;
    if (takenTimer !== null) clearTimeout(takenTimer);
    takenTimer = null;
    // The controller exists only because the page asked to play, so a hello that does not give
    // a slot (the server sends a spectator hello when the slot is taken) means "taken".
    if (hello.mode === "play" && Number.isInteger(hello.you)) {
      playMode = true;
      slot = hello.you;
      takenLine.hidden = true;
      gear.hidden = false;
      refreshOverlay();
      if (timer === null) timer = setInterval(tick, 1000 / SEND_HZ); // a reconnect sends a new hello
    } else {
      playMode = false;
      slot = null;
      releaseAll();
      if (timer !== null) clearInterval(timer);
      timer = null;
      closeSettings();
      gear.hidden = true;
      refreshOverlay();
      if (document.pointerLockElement === canvas) document.exitPointerLock();
      // The hello does not say why (the slot may be in use or not a human slot), except in a replay.
      takenLine.textContent = hello.mode === "replay"
        ? "A replay is playing; nobody can play in it. Watching instead."
        : "That player cannot be played here. Watching instead.";
      takenLine.hidden = false;
      takenTimer = setTimeout(() => {
        takenLine.hidden = true;
      }, TAKEN_SHOWN_MS);
    }
  }

  function setDead(p) {
    dead = true;
    change.reset();
    pendingYaw = 0;
    pendingPitch = 0;
    placer.cancel();
    smokeMap.close();
    pendingPlace = null;
    // The next living teammate in slot order, going round the team (camview.js followSlot does the same).
    const m = matesOf(teams, slot, p.players.length).find((s) => p.players[s] && p.players[s].alive) ?? null;
    if (m !== null) {
      outLine.textContent = options.quiet ? names[m] ?? "" : `You are out. Watching ${names[m] ?? `player ${m}`}.`;
    } else {
      outLine.textContent = options.quiet ? "" : "You are out. Watching from above.";
    }
    outLine.hidden = false;
    mate = m;
  }

  function onSnap(snap) {
    if (!playMode || disposed) return;
    const p = snap.players[slot];
    if (!p) return;
    const t = now();
    const gap = lastTick !== null && snap.tick !== lastTick + 1;
    // A round starts when the pause after the last one ends, with or without a countdown: the player is at a spawn again.
    const newRound = lastPhase === PHASE_ROUND_OVER && snap.phase !== PHASE_ROUND_OVER;
    const first = lastTick === null;
    lastTick = snap.tick;
    lastPhase = snap.phase;
    lastSnap = snap;
    charges = abilities ? playerAbilities(snap.abilities, slot) : null;
    if (lastPhase === PHASE_ROUND_OVER) { // the game ignores input between rounds
      placer.cancel();
      smokeMap.close();
    }
    if (smokeMap.isOpen) {
      const { chosen } = smokeMap.state;
      // The chosen smoke has gone (its charge is spent), or the server never took it: the hands are free again.
      if (chosen && (!(charges?.smokes > 0) || t - chosen.t > 1000 * (mapRule.time + 1))) smokeMap.close();
      else drawMap();
    }

    if (!p.alive) {
      setDead(snap);
      return;
    }
    if (weapons) change.seen(p.weapon, t);
    const revived = dead;
    if (dead) {
      dead = false;
      mate = null;
      outLine.hidden = true;
    }
    if (first || gap || newRound || revived) {
      aim.reset(p.yaw, p.pitch);
      pendingYaw = 0;
      pendingPitch = 0;
    } else {
      aim.reconcile(p.yaw, p.pitch, t);
    }
  }

  return {
    onHello,
    onSnap,
    get active() {
      return playMode && !dead;
    },
    get slot() {
      return playMode ? slot : null;
    },
    view() {
      return { yaw: aim.yaw, pitch: aim.pitch };
    },
    watching() {
      if (!playMode || !dead) return null;
      return mate === null ? { slot: null } : { slot: mate, name: names[mate] };
    },
    /** The smoke or flash being aimed, {kind, dist}, or null (none held, or not playing, or dead). */
    placing() {
      return playMode && !dead && abilities ? placer.aimed() : null;
    },
    /** Whether the player holds the button for the sights with the hands free for it. */
    get aiming() {
      return playMode && !dead && aiming && !smokeMap.isOpen && placer.holding === null;
    },
    /** The turn of a mouse move, as a share of the usual one: less while the picture is nearer. */
    setLookScale(share) {
      lookScale = share;
    },
    /** The weapon asked for and not yet in the hand (its id), or null. */
    wantedWeapon() {
      if (!weapons || !playMode || dead) return null;
      const id = change.wanted(now());
      return id === change.held ? null : id;
    },
    /** Places sent so far (each an input message with `place`). */
    get placesSent() {
      return placesSent;
    },
    feedMouse,
    setHeld,
    /** Test hooks standing in for Q / F down and up, the wheel and the right button (no pointer lock needed). */
    pressPlace(kind) {
      beforeEngaging();
      driven = true;
      pressPlace(kind);
    },
    releasePlace(kind) {
      beforeEngaging();
      driven = true;
      releasePlace(kind);
    },
    wheelPlace(deltaY, deltaMode = 0) {
      return placer.wheel(deltaY, deltaMode);
    },
    cancelPlace() {
      placer.cancel();
      closeMap();
    },
    /** ...for the button of the sights, */
    pressAim(on) {
      beforeEngaging();
      driven = true;
      aiming = on;
    },
    /** ...and for 1, 2 and 3 (a weapon's id) and the wheel through the weapons. */
    pressWeapon(id) {
      beforeEngaging();
      driven = true;
      wantWeapon(id);
    },
    wheelWeapon(deltaY, deltaMode = 0) {
      beforeEngaging();
      driven = true;
      if (placer.holding !== null) placer.wheel(deltaY, deltaMode);
      else turnWheel(deltaY, deltaMode);
    },
    /** The smoke map: {at, chosen} while it is open, else null; and a click on it (a test hook, as the ones above). */
    get smokeMap() {
      return smokeMap.state;
    },
    chooseOnMap,
    /** Replaces the overlay's title. */
    setTitle(text) {
      overlayTitle.textContent = text;
    },
    /** Replaces the overlay's keys line (objective.js playHint). */
    setHint(text) {
      if (keysHint.textContent !== text) keysHint.textContent = text;
    },
    dispose() {
      disposed = true;
      window.removeEventListener("beforeunload", onBeforeUnload);
      for (const [target, type, fn] of on) target.removeEventListener(type, fn);
      if (timer !== null) clearInterval(timer);
      if (takenTimer !== null) clearTimeout(takenTimer);
      for (const e of [overlay, outLine, takenLine, gear, settings, smokeMap]) (e.dispose ?? e.remove).call(e);
    },
  };
}
