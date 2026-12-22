// Protocol version 1: constants and message checks. Pure: no DOM, no three.js.
// The protocol is described in docs/superpowers/plans/2026-12-04-arena-viewer.md.

export const PROTOCOL_VERSION = 1;

export const PHASE_COUNTDOWN = 0;
export const PHASE_LIVE = 1;
export const PHASE_ROUND_OVER = 2;

export const ZONE_NONE = 0;
export const ZONE_HEAD = 1;
export const ZONE_BODY = 2;
export const ZONE_LEGS = 3;

/**
 * A game has 2 × team size player slots, team size 1 to MAX_TEAM_SIZE, team-major: the first half is team 0. The
 * hello's slots say how many (teamSize, playersOf) and each slot's team (teamOf); snaps and debug messages are
 * checked against that count. There is no fixed count: DEFAULT_PLAYERS is a 2v2 game's, used where no hello says.
 */
export const DEFAULT_TEAM_SIZE = 2, DEFAULT_PLAYERS = 2 * DEFAULT_TEAM_SIZE;
export const MAX_TEAM_SIZE = 5;
export const MAX_PLAYERS = 2 * MAX_TEAM_SIZE;
/** The number of slots a hello may list: 2, 4, 6, 8 or 10. */
export const PLAYER_COUNTS = [2, 4, 6, 8, 10];
/** A hello's map.sites, when it has them (a map with two sites), lists this many. */
export const MAX_SITES = 2;
export const MODES = ["spectate", "play", "replay"];
export const EVENT_KINDS = ["shot", "hit", "kill", "round_end", "plant", "defuse"];
/** Why a round ended, in a round_end event (the core's end reasons 1 to 4). */
export const END_REASONS = ["elimination", "clock", "defuse", "detonation"];
export const REPLAY_SPEEDS = [0.25, 0.5, 1, 2, 4];
export const SOUND_KINDS = ["footstep", "landing", "gunshot"];

export const BODY_FIELDS = [
  "half_width",
  "stand_height", "crouch_height",
  "stand_eye", "crouch_eye",
  "legs_radius", "body_radius", "head_radius",
  "stand_legs_top", "stand_body_top", "stand_head_y",
  "crouch_legs_top", "crouch_body_top", "crouch_head_y",
];

export const RULES_FIELDS = [
  "max_health", "max_armor", "magazine", "reload_time",
  "round_time", "rounds_to_win", "hfov_deg",
];

/**
 * The objective mode's rules, in a hello whose rules.objective is 1: seconds to plant, to defuse, the share of a
 * defuse kept once reached (0 to 1), the fuse's seconds, and how near the device a defender must be (m).
 */
export const OBJECTIVE_RULES = ["plant_time", "defuse_time", "defuse_checkpoint", "fuse_time", "use_radius"];

/**
 * The smoke and the flash (abilities design, section 2.14), only in a game with the rule on: the hello's `abilities`
 * gives these numbers (the two kits whole numbers, the rest seconds or metres) and `place_dist`, the distances a
 * person places at; every snap has `abilities`, and the events may be ABILITY_EVENT_KINDS. A game with the rule off
 * has none of it.
 */
export const ABILITY_RULES = [
  "kit_smokes", "kit_flashes", "place_range", "place_busy", "smoke_radius", "smoke_delay", "smoke_time",
  "flash_height", "flash_windup", "flash_live", "flash_blind", "flash_range",
];
/** The hello's `abilities` under the second flash rule (A15) adds these, all three or none. */
/** In a game with the map smoke (smokemap.js), both or none. */
export const SMOKE_MAP_KEYS = ["smoke_map_time", "smoke_map_cell"];
export const FLASH_RULE_KEYS = ["flash_team_safe", "flash_place_range", "flash_place_dist"];
/**
 * ...and under the third flash rule (A16) these, all three or none, with the second's three: flash_blind_mode 1 (a flash
 * blinds whoever it catches until it ends), flash_hits (above 0: a flash is shot out by that many shots passing within
 * flash_hit_radius metres of it). Only such a game has the event "flash_out".
 */
export const FLASH_RULE3_KEYS = ["flash_blind_mode", "flash_hits", "flash_hit_radius"];
export const ABILITY_EVENT_KINDS = ["smoke", "flash", "blind", "flash_out"];
/** The core's smoke and flash slots: a snap's smoke and flash `slot` is below this. */
export const MAX_ABILITY_SLOTS = 10;

/**
 * The rifle, the sidearm and the knife (weapons.js), only in a game with the rule on: the hello's `weapons` gives each
 * one's numbers, every player of a snap has `weapon`, `draw_left` and `sidearm_ammo`, every shot and kill the `weapon`
 * it was done with, an input may hold a switch in the reload key (2 + the weapon's id), and there may be a "swing".
 */
export const WEAPON_RULES = {
  rifle: ["speed", "draw", "magazine", "reload"],
  sidearm: ["speed", "draw", "magazine", "reload"],
  knife: ["speed", "draw", "range", "interval"],
};
export const WEAPON_EVENT_KINDS = ["swing"];
const MAX_WEAPON = 2;
const MAX_RELOAD_KEY = 4; // 0 nothing, 1 reload, 2 to 4 a switch

const PLAYER_NUMBERS = [
  "yaw", "pitch", "crouch", "health", "armor", "ammo", "reload_left", "recoil_yaw", "recoil_pitch",
];

/**
 * The team of a slot, from the hello: teamOf(hello, slot) is hello.slots[slot].team (when a slot does not give
 * one, the protocol's rule: the first half of the slots is team 0). Called with a slot alone, teamOf(slot), it is
 * a 2v2 game's team (slots 0 and 1 are team 0, slots 2 and 3 team 1), for code with no hello.
 */
export function teamOf(hello, slot) {
  if (typeof hello === "number") return hello < DEFAULT_TEAM_SIZE ? 0 : 1;
  const team = hello.slots[slot]?.team;
  if (Number.isInteger(team)) return team;
  return slot < hello.slots.length / 2 ? 0 : 1;
}

/** Players a side in the game a hello describes: half its slots. */
export function teamSize(hello) {
  return hello.slots.length / 2;
}

/** The player slots of the game a hello describes (2 × teamSize). */
export function playersOf(hello) {
  return hello.slots.length;
}

/**
 * The teammates of a slot in slot order, starting after it and going round its team: the order a dead player's
 * camera tries them in. Empty in a 1v1 game. Without a hello, a 2v2 game's (`players`: 4).
 */
export function matesOf(hello, slot, players = DEFAULT_PLAYERS) {
  const count = hello ? playersOf(hello) : players;
  const team = (s) => (hello ? teamOf(hello, s) : s < count / 2 ? 0 : 1);
  const out = [];
  for (let k = 1; k < count; k++) {
    const other = (slot + k) % count;
    if (team(other) === team(slot)) out.push(other);
  }
  return out;
}

// ---- small checkers; each pushes a readable problem onto `out` ----

function isObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function num(out, v, name) {
  if (typeof v !== "number" || !Number.isFinite(v)) out.push(`${name} must be a finite number (got ${show(v)})`);
}

function int(out, v, name, min = -Infinity, max = Infinity) {
  if (!Number.isInteger(v) || v < min || v > max) {
    const range = Number.isFinite(min) && Number.isFinite(max) ? ` from ${min} to ${max}` : Number.isFinite(min) ? ` of at least ${min}` : "";
    out.push(`${name} must be an integer${range} (got ${show(v)})`);
  }
}

function oneOf(out, v, allowed, name) {
  if (!allowed.includes(v)) out.push(`${name} must be one of ${allowed.map(show).join(", ")} (got ${show(v)})`);
}

function bool(out, v, name) {
  if (typeof v !== "boolean") out.push(`${name} must be true or false (got ${show(v)})`);
}

function str(out, v, name) {
  if (typeof v !== "string") out.push(`${name} must be a string (got ${show(v)})`);
}

function vec3(out, v, name) {
  if (!Array.isArray(v) || v.length !== 3 || !v.every((x) => typeof x === "number" && Number.isFinite(x))) {
    out.push(`${name} must be three finite numbers (got ${show(v)})`);
  }
}

function vec2(out, v, name) {
  if (!Array.isArray(v) || v.length !== 2 || !v.every((x) => typeof x === "number" && Number.isFinite(x))) {
    out.push(`${name} must be two finite numbers (got ${show(v)})`);
  }
}

function fraction(out, v, name) {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 1) out.push(`${name} must be a number from 0 to 1 (got ${show(v)})`);
}

function obj(out, v, name) {
  if (!isObject(v)) {
    out.push(`${name} must be an object (got ${show(v)})`);
    return false;
  }
  return true;
}

function list(out, v, name) {
  if (!Array.isArray(v)) {
    out.push(`${name} must be a list (got ${show(v)})`);
    return false;
  }
  return true;
}

function show(v) {
  if (v === undefined) return "nothing";
  if (typeof v === "number" && !Number.isFinite(v)) return String(v);
  const s = JSON.stringify(v);
  return s.length > 40 ? `${s.slice(0, 37)}...` : s;
}

// ---- hello ----

/**
 * Problems with a hello message, as readable strings; empty when it is valid. The game's size comes from its slots:
 * 2, 4, 6, 8 or 10 of them (PLAYER_COUNTS), team-major (the first half team 0).
 */
export function checkHello(msg) {
  const out = [];
  if (!obj(out, msg, "hello")) return out;
  if (msg.t !== "hello") out.push(`t must be "hello" (got ${show(msg.t)})`);
  if (msg.protocol !== PROTOCOL_VERSION) out.push(`protocol must be ${PROTOCOL_VERSION} (got ${show(msg.protocol)})`);
  oneOf(out, msg.mode, MODES, "mode");
  num(out, msg.tick_rate, "tick_rate");
  if (typeof msg.tick_rate === "number" && !(msg.tick_rate > 0)) out.push("tick_rate must be positive");
  const players = Array.isArray(msg.slots) && PLAYER_COUNTS.includes(msg.slots.length) ? msg.slots.length : MAX_PLAYERS;
  if (msg.you !== null) int(out, msg.you, "you (a slot or null)", 0, players - 1);

  if (obj(out, msg.map, "map")) {
    str(out, msg.map.name, "map.name");
    if (obj(out, msg.map.bounds, "map.bounds")) {
      vec3(out, msg.map.bounds.min, "map.bounds.min");
      vec3(out, msg.map.bounds.max, "map.bounds.max");
    }
    if (list(out, msg.map.boxes, "map.boxes")) {
      msg.map.boxes.forEach((box, i) => {
        if (obj(out, box, `map.boxes[${i}]`)) {
          vec3(out, box.min, `map.boxes[${i}].min`);
          vec3(out, box.max, `map.boxes[${i}].max`);
        }
      });
    }
    // The site, a floor rectangle as [x, z] corners; null (or left out) on a map without one.
    if (msg.map.site !== undefined && msg.map.site !== null && obj(out, msg.map.site, "map.site")) {
      vec2(out, msg.map.site.min, "map.site.min");
      vec2(out, msg.map.site.max, "map.site.max");
    }
    // Only on a map with two sites: both, in the map's order, and then site is null.
    if (msg.map.sites !== undefined) {
      if (msg.map.site !== undefined && msg.map.site !== null) out.push(`map.site must be null on a map with sites (got ${show(msg.map.site)})`);
      if (list(out, msg.map.sites, "map.sites")) {
        if (msg.map.sites.length !== MAX_SITES) out.push(`map.sites must have ${MAX_SITES} entries (got ${msg.map.sites.length})`);
        msg.map.sites.forEach((site, i) => {
          if (obj(out, site, `map.sites[${i}]`)) {
            vec2(out, site.min, `map.sites[${i}].min`);
            vec2(out, site.max, `map.sites[${i}].max`);
          }
        });
      }
    }
  }

  if (obj(out, msg.body, "body")) {
    for (const f of BODY_FIELDS) num(out, msg.body[f], `body.${f}`);
  }
  if (obj(out, msg.rules, "rules")) {
    for (const f of RULES_FIELDS) num(out, msg.rules[f], `rules.${f}`);
    // Optional: a server from before the keyboard overlay does not send it.
    if (msg.rules.move_spread_min_speed !== undefined) num(out, msg.rules.move_spread_min_speed, "rules.move_spread_min_speed");
    // 1 in the objective mode, with its rules; 0 (or left out) otherwise.
    if (msg.rules.objective !== undefined) oneOf(out, msg.rules.objective, [0, 1], "rules.objective");
    if (msg.rules.objective === 1) {
      for (const f of OBJECTIVE_RULES) {
        num(out, msg.rules[f], `rules.${f}`);
        if (typeof msg.rules[f] === "number" && msg.rules[f] < 0) out.push(`rules.${f} must not be negative (got ${show(msg.rules[f])})`);
      }
      if (typeof msg.rules.defuse_checkpoint === "number" && msg.rules.defuse_checkpoint > 1) {
        out.push(`rules.defuse_checkpoint must be from 0 to 1 (got ${show(msg.rules.defuse_checkpoint)})`);
      }
    }
  }

  if (list(out, msg.slots, "slots")) {
    const count = msg.slots.length;
    const sized = PLAYER_COUNTS.includes(count);
    if (!sized) out.push(`slots must have ${PLAYER_COUNTS.slice(0, -1).join(", ")} or ${PLAYER_COUNTS.at(-1)} entries, two teams (got ${count})`);
    msg.slots.forEach((slot, i) => {
      if (obj(out, slot, `slots[${i}]`)) {
        int(out, slot.team, `slots[${i}].team`, 0, 1);
        const team = i < count / 2 ? 0 : 1;
        if (sized && (slot.team === 0 || slot.team === 1) && slot.team !== team) {
          out.push(`slots[${i}].team must be ${team}: the first half of the slots is team 0 (got ${slot.team})`);
        }
        str(out, slot.name, `slots[${i}].name`);
      }
    });
  }
  if (msg.mode === "replay" && obj(out, msg.replay, "replay")) {
    int(out, msg.replay.ticks, "replay.ticks", 0);
    str(out, msg.replay.recorded_on, "replay.recorded_on");
    str(out, msg.replay.this_machine, "replay.this_machine");
    bool(out, msg.replay.verified, "replay.verified");
    str(out, msg.replay.file, "replay.file");
  }
  if (msg.abilities !== undefined) checkAbilityRules(out, msg);
  if (msg.weapons !== undefined) checkWeaponRules(out, msg.weapons);
  return out;
}

// The hello's `weapons`: every number of each weapon, above 0, the magazines whole.
function checkWeaponRules(out, weapons) {
  if (!obj(out, weapons, "weapons")) return;
  for (const [name, fields] of Object.entries(WEAPON_RULES)) {
    if (!obj(out, weapons[name], `weapons.${name}`)) continue;
    for (const f of fields) {
      const v = weapons[name][f];
      if (f === "magazine") int(out, v, `weapons.${name}.magazine`, 1);
      else {
        num(out, v, `weapons.${name}.${f}`);
        if (typeof v === "number" && !(v > 0)) out.push(`weapons.${name}.${f} must be above 0 (got ${show(v)})`);
      }
    }
  }
}

// The hello's `abilities`: only in an objective game; every number 0 or more, the kits whole; place_dist rising, above
// 0 and at most place_range. Under the second flash rule also flash_team_safe (0 or 1), flash_place_range (0 to
// place_range) and flash_place_dist (rising, above 0, at most flash_place_range when above 0), all three or none.
// Under the third also flash_blind_mode (0 or 1), flash_hits (a whole number, 0 or more) and flash_hit_radius (above
// 0), all three or none, and only with the second's three.
function checkAbilityRules(out, msg) {
  if (!obj(out, msg.abilities, "abilities")) return;
  if (msg.rules?.objective !== 1) out.push("abilities: only an objective game's hello (rules.objective 1) has it");
  const ab = msg.abilities;
  for (const f of ABILITY_RULES) {
    if (f.startsWith("kit_")) int(out, ab[f], `abilities.${f}`, 0);
    else {
      num(out, ab[f], `abilities.${f}`);
      if (typeof ab[f] === "number" && ab[f] < 0) out.push(`abilities.${f} must not be negative (got ${show(ab[f])})`);
    }
  }
  const d = ab.place_dist;
  if (!Array.isArray(d) || d.length === 0 || !d.every((x) => typeof x === "number" && Number.isFinite(x))) {
    out.push(`abilities.place_dist must be a list of finite numbers (got ${show(d)})`);
  } else if (!(d[0] > 0) || !d.every((x, i) => i === 0 || x > d[i - 1]) || (typeof ab.place_range === "number" && d[d.length - 1] > ab.place_range)) {
    out.push(`abilities.place_dist must rise from above 0 to at most place_range (got ${show(d)})`);
  }
  // The map smoke: the seconds the map is held and the metres of a cell of its grid, both or none.
  const byMap = SMOKE_MAP_KEYS.filter((f) => ab[f] !== undefined);
  if (byMap.length === 1) out.push(`abilities: ${SMOKE_MAP_KEYS.join(" and ")} come together (got ${byMap[0]})`);
  for (const f of byMap) {
    num(out, ab[f], `abilities.${f}`);
    if (typeof ab[f] === "number" && !(ab[f] > 0)) out.push(`abilities.${f} must be above 0 (got ${show(ab[f])})`);
  }
  const second = FLASH_RULE_KEYS.filter((f) => ab[f] !== undefined);
  const third = FLASH_RULE3_KEYS.filter((f) => ab[f] !== undefined);
  if (third.length > 0) {
    if (third.length !== FLASH_RULE3_KEYS.length) {
      out.push(`abilities: flash_blind_mode, flash_hits and flash_hit_radius come together (got ${third.join(", ")})`);
    } else {
      if (second.length === 0) out.push("abilities: flash_blind_mode, flash_hits and flash_hit_radius come with flash_team_safe, flash_place_range and flash_place_dist");
      oneOf(out, ab.flash_blind_mode, [0, 1], "abilities.flash_blind_mode");
      int(out, ab.flash_hits, "abilities.flash_hits", 0);
      num(out, ab.flash_hit_radius, "abilities.flash_hit_radius");
      if (typeof ab.flash_hit_radius === "number" && !(ab.flash_hit_radius > 0)) {
        out.push(`abilities.flash_hit_radius must be above 0 (got ${show(ab.flash_hit_radius)})`);
      }
    }
  }
  if (second.length === 0) return;
  if (second.length !== FLASH_RULE_KEYS.length) {
    out.push(`abilities: flash_team_safe, flash_place_range and flash_place_dist come together (got ${second.join(", ")})`);
    return;
  }
  oneOf(out, ab.flash_team_safe, [0, 1], "abilities.flash_team_safe");
  num(out, ab.flash_place_range, "abilities.flash_place_range");
  const near = ab.flash_place_range;
  if (typeof near === "number" && (near < 0 || (typeof ab.place_range === "number" && near > ab.place_range))) {
    out.push(`abilities.flash_place_range must be 0 to place_range (got ${show(near)})`);
  }
  const f = ab.flash_place_dist;
  const top = typeof near === "number" && near > 0 ? near : ab.place_range;
  if (!Array.isArray(f) || f.length === 0 || !f.every((x) => typeof x === "number" && Number.isFinite(x))) {
    out.push(`abilities.flash_place_dist must be a list of finite numbers (got ${show(f)})`);
  } else if (!(f[0] > 0) || !f.every((x, i) => i === 0 || x > f[i - 1]) || (typeof top === "number" && f[f.length - 1] > top)) {
    out.push(`abilities.flash_place_dist must rise from above 0 to at most flash_place_range (got ${show(f)})`);
  }
}

// ---- replay_state ----

/** Problems with a replay_state message, as readable strings; empty when it is valid. */
export function checkReplayState(msg) {
  const out = [];
  if (!obj(out, msg, "replay_state")) return out;
  if (msg.t !== "replay_state") out.push(`t must be "replay_state" (got ${show(msg.t)})`);
  bool(out, msg.paused, "paused");
  oneOf(out, msg.speed, REPLAY_SPEEDS, "speed");
  int(out, msg.ticks, "ticks", 0);
  int(out, msg.tick, "tick", 0, Number.isInteger(msg.ticks) ? msg.ticks : Infinity);
  return out;
}

// ---- debug ----

export const OBS_GROUPS = ["self", "enemies", "mate", "sightings", "sounds", "round"];

// The columns the debug panel reads; the other columns and groups are carried but unused.
const DEBUG_COLUMNS = {
  self: ["ready", "heat"],
  enemies: ["visible", "dist", "exposed_head", "exposed_body", "exposed_legs"],
  sounds: ["present", "type_footstep", "type_landing", "type_gunshot", "dir_sin", "dir_cos", "band", "age"],
  round: ["time_left"],
};

/**
 * Problems with a debug message of a game of `players` slots (playersOf its hello; a 2v2 game's by default), as
 * readable strings; empty when it is valid.
 */
export function checkDebug(msg, players = DEFAULT_PLAYERS) {
  const out = [];
  if (!obj(out, msg, "debug")) return out;
  if (msg.t !== "debug") out.push(`t must be "debug" (got ${show(msg.t)})`);
  int(out, msg.tick, "tick", 0);
  int(out, msg.slot, "slot", 0, players - 1);

  if (obj(out, msg.obs, "obs")) {
    for (const name of OBS_GROUPS) {
      const g = msg.obs[name];
      if (!obj(out, g, `obs.${name}`)) continue;
      const hasColumns = list(out, g.columns, `obs.${name}.columns`);
      if (hasColumns && !g.columns.every((c) => typeof c === "string")) out.push(`obs.${name}.columns must be strings`);
      if (list(out, g.rows, `obs.${name}.rows`)) {
        g.rows.forEach((row, i) => {
          if (!Array.isArray(row) || !row.every((x) => typeof x === "number" && Number.isFinite(x))) {
            out.push(`obs.${name}.rows[${i}] must be a list of finite numbers (got ${show(row)})`);
          } else if (hasColumns && row.length !== g.columns.length) {
            out.push(`obs.${name}.rows[${i}] must have ${g.columns.length} numbers (got ${row.length})`);
          }
        });
      }
      if (hasColumns) {
        for (const c of DEBUG_COLUMNS[name] ?? []) {
          if (!g.columns.includes(c)) out.push(`obs.${name}.columns must include "${c}"`);
        }
      }
    }
  }

  if (obj(out, msg.depth, "depth")) {
    int(out, msg.depth.w, "depth.w", 1);
    int(out, msg.depth.h, "depth.h", 1);
    num(out, msg.depth.cap, "depth.cap");
    if (typeof msg.depth.cap === "number" && !(msg.depth.cap > 0)) out.push("depth.cap must be positive");
    if (list(out, msg.depth.values, "depth.values")) {
      if (!msg.depth.values.every((x) => typeof x === "number" && Number.isFinite(x))) {
        out.push("depth.values must be finite numbers");
      } else if (Number.isInteger(msg.depth.w) && Number.isInteger(msg.depth.h) && msg.depth.values.length !== msg.depth.w * msg.depth.h) {
        out.push(`depth.values must have w * h = ${msg.depth.w * msg.depth.h} numbers (got ${msg.depth.values.length})`);
      }
    }
  }

  if (list(out, msg.believed, "believed")) {
    msg.believed.forEach((b, i) => {
      if (!obj(out, b, `believed[${i}]`)) return;
      int(out, b.slot, `believed[${i}].slot`, 0, players - 1);
      if (b.pos !== null) vec3(out, b.pos, `believed[${i}].pos`);
    });
  }
  return out;
}

// ---- snap ----

function checkPlayer(out, p, name, weapons = false) {
  if (!obj(out, p, name)) return;
  vec3(out, p.pos, `${name}.pos`);
  vec3(out, p.vel, `${name}.vel`);
  for (const f of PLAYER_NUMBERS) num(out, p[f], `${name}.${f}`);
  bool(out, p.alive, `${name}.alive`);
  bool(out, p.on_ground, `${name}.on_ground`);
  if (!weapons) return;
  int(out, p.weapon, `${name}.weapon`, 0, MAX_WEAPON);
  num(out, p.draw_left, `${name}.draw_left`);
  int(out, p.sidearm_ammo, `${name}.sidearm_ammo`, 0);
}

function checkEvent(out, ev, name, players, abilities = false, weapons = false) {
  if (!obj(out, ev, name)) return;
  const slot = (v, f) => int(out, v, `${name}.${f}`, 0, players - 1);
  const zone = (v) => int(out, v, `${name}.zone`, ZONE_NONE, ZONE_LEGS);
  if (abilities && ABILITY_EVENT_KINDS.includes(ev.e)) {
    // A placer (and for a blind, the flash's placer and the player blinded), the cloud's centre or the flash's
    // point, the flash placer's feet, and the smoke's or flash's slot. A flash shot out (the third flash rule): the
    // shooter as the actor, the flash's placer as the target, the flash's point and the shot's origin.
    slot(ev.actor, "actor");
    if (ev.e === "blind" || ev.e === "flash_out") slot(ev.target, "target");
    vec3(out, ev.pos, `${name}.pos`);
    if (ev.e === "flash" || ev.e === "flash_out") vec3(out, ev.from, `${name}.from`);
    int(out, ev.slot, `${name}.slot`, 0, MAX_ABILITY_SLOTS - 1);
    return;
  }
  if (weapons && ev.e === "swing") { // the knife: from the eye to the end of its reach, whom it met, and whether from behind
    slot(ev.actor, "actor");
    vec3(out, ev.from, `${name}.from`);
    vec3(out, ev.to, `${name}.to`);
    int(out, ev.target, `${name}.target`, -1, players - 1);
    zone(ev.zone);
    bool(out, ev.back, `${name}.back`);
    return;
  }
  if (weapons && (ev.e === "shot" || ev.e === "kill")) int(out, ev.weapon, `${name}.weapon`, 0, MAX_WEAPON);
  switch (ev.e) {
    case "shot":
      slot(ev.actor, "actor");
      vec3(out, ev.from, `${name}.from`);
      vec3(out, ev.to, `${name}.to`);
      int(out, ev.target, `${name}.target`, -1, players - 1);
      zone(ev.zone);
      break;
    case "hit":
      slot(ev.actor, "actor");
      slot(ev.target, "target");
      zone(ev.zone);
      num(out, ev.damage, `${name}.damage`);
      break;
    case "kill":
      slot(ev.actor, "actor");
      slot(ev.target, "target");
      zone(ev.zone);
      break;
    case "round_end":
      int(out, ev.winner, `${name}.winner`, -1, 1);
      oneOf(out, ev.reason, END_REASONS, `${name}.reason`);
      break;
    case "plant": // who planted or defused the device, and where it is
    case "defuse":
      slot(ev.actor, "actor");
      vec3(out, ev.pos, `${name}.pos`);
      break;
    default:
      oneOf(out, ev.e, EVENT_KINDS, `${name}.e`);
  }
}

function checkSound(out, s, name, players) {
  if (!obj(out, s, name)) return;
  oneOf(out, s.kind, SOUND_KINDS, `${name}.kind`);
  int(out, s.source, `${name}.source`, 0, players - 1);
  vec3(out, s.pos, `${name}.pos`);
}

// A snap's optional `inputs`: per slot forward and right (-1, 0 or 1), walk, crouch, jump, fire, reload
// and use (0 or 1), then the turn of the tick in yaw and pitch (radians).
export const INPUT_FIELDS = ["forward", "right", "walk", "crouch", "jump", "fire", "reload", "use", "dyaw", "dpitch"];
/** Keys per player in an `input` message and an `inputs` row: the fields before the two turns. */
export const KEYS_PER_PLAYER = INPUT_FIELDS.length - 2;

function checkInputs(out, inputs, players, weapons = false) {
  if (!list(out, inputs, "inputs")) return;
  if (inputs.length !== players) out.push(`inputs must have ${players} entries (got ${inputs.length})`);
  inputs.forEach((row, i) => {
    if (!Array.isArray(row) || row.length !== INPUT_FIELDS.length) {
      out.push(`inputs[${i}] must be ${INPUT_FIELDS.length} numbers (got ${show(row)})`);
      return;
    }
    row.forEach((v, k) => {
      const name = `inputs[${i}][${k}] (${INPUT_FIELDS[k]})`;
      if (k < 2) int(out, v, name, -1, 1);
      else if (weapons && INPUT_FIELDS[k] === "reload") int(out, v, name, 0, MAX_RELOAD_KEY);
      else if (k < KEYS_PER_PLAYER) int(out, v, name, 0, 1);
      else num(out, v, name);
    });
  });
}

// A snap's `objective`, in every snap of an objective game and in none of an elimination game: the attacking team,
// whether the device is planted and where (null before the plant), whether a defuse has reached the checkpoint, and
// each slot's plant (before the plant) or defuse (after it) progress from 0 to 1.
function checkObjective(out, o, players) {
  if (!obj(out, o, "objective")) return;
  int(out, o.attacker, "objective.attacker", 0, 1);
  bool(out, o.planted, "objective.planted");
  bool(out, o.half, "objective.half");
  if (o.device !== null) vec3(out, o.device, "objective.device");
  if (typeof o.planted === "boolean" && o.planted !== (o.device !== null)) {
    out.push(`objective.device must be a position exactly when planted (got ${show(o.device)} with planted ${o.planted})`);
  }
  if (!Array.isArray(o.use) || o.use.length !== players) {
    out.push(`objective.use must be ${players} numbers (got ${show(o.use)})`);
  } else {
    o.use.forEach((v, i) => fraction(out, v, `objective.use[${i}]`));
  }
}

// A snap's `abilities` (a game with the smoke and the flash on): per slot [smoke_left, flash_left, blind_left,
// busy_left] (charges, then seconds), the smokes in play {slot, pos, formed, time_left, team} and the flashes in play
// {slot, pos, live, time_left, team}, each slot once.
function checkAbilities(out, ab, players) {
  if (!obj(out, ab, "abilities")) return;
  if (!Array.isArray(ab.players) || ab.players.length !== players) {
    out.push(`abilities.players must be ${players} rows (got ${show(ab.players)})`);
  } else {
    ab.players.forEach((row, i) => {
      const name = `abilities.players[${i}]`;
      if (!Array.isArray(row) || row.length !== 4) {
        out.push(`${name} must be [smoke_left, flash_left, blind_left, busy_left] (got ${show(row)})`);
        return;
      }
      int(out, row[0], `${name}[0] (smoke_left)`, 0);
      int(out, row[1], `${name}[1] (flash_left)`, 0);
      for (const k of [2, 3]) {
        num(out, row[k], `${name}[${k}]`);
        if (typeof row[k] === "number" && row[k] < 0) out.push(`${name}[${k}] must not be negative (got ${show(row[k])})`);
      }
    });
  }
  for (const [part, flag] of [["smokes", "formed"], ["flashes", "live"]]) {
    if (!list(out, ab[part], `abilities.${part}`)) continue;
    const seen = new Set();
    ab[part].forEach((s, i) => {
      const name = `abilities.${part}[${i}]`;
      if (!obj(out, s, name)) return;
      int(out, s.slot, `${name}.slot`, 0, MAX_ABILITY_SLOTS - 1);
      if (seen.has(s.slot)) out.push(`${name}.slot ${show(s.slot)} is listed twice`);
      seen.add(s.slot);
      vec3(out, s.pos, `${name}.pos`);
      bool(out, s[flag], `${name}.${flag}`);
      num(out, s.time_left, `${name}.time_left`);
      if (typeof s.time_left === "number" && s.time_left < 0) out.push(`${name}.time_left must not be negative (got ${show(s.time_left)})`);
      int(out, s.team, `${name}.team`, 0, 1);
    });
  }
}

/**
 * Problems with a snap message of a game of `players` slots (playersOf its hello; a 2v2 game's by default), as
 * readable strings; empty when it is valid. `inputs` and `objective` may be left out. `abilities`: the game has the
 * smoke and the flash on (its hello has `abilities`): then the snap must have `abilities`, and its events may be
 * ABILITY_EVENT_KINDS; without it those events are unknown kinds. `weapons`: the same for a game whose hello has
 * `weapons` (WEAPON_RULES).
 */
export function checkSnap(msg, players = DEFAULT_PLAYERS, abilities = false, weapons = false) {
  const out = [];
  if (!obj(out, msg, "snap")) return out;
  if (msg.t !== "snap") out.push(`t must be "snap" (got ${show(msg.t)})`);
  int(out, msg.tick, "tick", 0);
  int(out, msg.phase, "phase", PHASE_COUNTDOWN, PHASE_ROUND_OVER);
  num(out, msg.time_left, "time_left");
  if (!Array.isArray(msg.score) || msg.score.length !== 2 || !msg.score.every((x) => Number.isInteger(x))) {
    out.push(`score must be two integers (got ${show(msg.score)})`);
  }
  int(out, msg.winner, "winner", -1, 1);
  int(out, msg.match_winner, "match_winner", -1, 1);

  if (list(out, msg.players, "players")) {
    if (msg.players.length !== players) out.push(`players must have ${players} entries (got ${msg.players.length})`);
    msg.players.forEach((p, i) => checkPlayer(out, p, `players[${i}]`, weapons));
  }
  if (list(out, msg.events, "events")) {
    msg.events.forEach((ev, i) => checkEvent(out, ev, `events[${i}]`, players, abilities, weapons));
  }
  if (list(out, msg.sounds, "sounds")) {
    msg.sounds.forEach((s, i) => checkSound(out, s, `sounds[${i}]`, players));
  }
  if (msg.inputs !== undefined) checkInputs(out, msg.inputs, players, weapons);
  if (msg.objective !== undefined) checkObjective(out, msg.objective, players);
  if (abilities) checkAbilities(out, msg.abilities, players);
  return out;
}
