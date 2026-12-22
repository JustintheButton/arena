// The objective mode (plant and defuse) in the viewer: what to draw and show, from the hello and a
// timeline frame. Pure: no DOM, no three.js. In an elimination game (rules.objective missing or 0,
// frames without `objective`) every function here says there is nothing to draw.
import { PHASE_COUNTDOWN, PHASE_LIVE, PHASE_ROUND_OVER } from "./protocol.js";
import { keyFor } from "./keybinds.js";

/**
 * The objective set-up a hello describes, or null for an elimination game: the site as
 * {minX, minZ, maxX, maxZ} (null if the map has none, or two), every site of the map as `sites`
 * (sitesOf: both on a map with two, in the map's order), the rules in seconds and meters, and `teams`:
 * each slot's team from the hello's slots, or null when the hello does not give them all (slotTeam).
 */
export function objectiveOf(hello) {
  const r = hello?.rules;
  if (!r || r.objective !== 1 || hello.skirmish) return null; // a skirmish has the rule underneath and no device
  return {
    site: siteOf(hello.map),
    sites: sitesOf(hello.map),
    roundTime: r.round_time,
    plantTime: r.plant_time,
    defuseTime: r.defuse_time,
    checkpoint: r.defuse_checkpoint,
    fuseTime: r.fuse_time,
    useRadius: r.use_radius,
    teams: Array.isArray(hello.slots) && hello.slots.every((s) => Number.isInteger(s?.team)) ? hello.slots.map((s) => s.team) : null,
  };
}

/**
 * The team of a slot in a frame: from `objective.teams` (objectiveOf, the hello's) when it is known, else by the
 * protocol's rule for a game of the frame's size: the first half of the slots is team 0, the rest team 1.
 */
export function slotTeam(frame, slot, objective = null) {
  const team = objective?.teams?.[slot];
  if (Number.isInteger(team)) return team;
  return slot < frame.players.length / 2 ? 0 : 1;
}

/** A protocol floor rectangle ({min: [x, z], max: [x, z]}) as {minX, minZ, maxX, maxZ}, or null. */
function rectOf(s) {
  if (!s) return null;
  return {
    minX: Math.min(s.min[0], s.max[0]),
    minZ: Math.min(s.min[1], s.max[1]),
    maxX: Math.max(s.min[0], s.max[0]),
    maxZ: Math.max(s.min[1], s.max[1]),
  };
}

/** A hello map's site as {minX, minZ, maxX, maxZ}, or null (also on a map with two sites: see sitesOf). */
export function siteOf(map) {
  return rectOf(map?.site);
}

/**
 * Every site of a hello map, as siteOf gives one, in the map's order: both of map.sites on a map with
 * two, [the site] on a map with one, [] on a map without.
 */
export function sitesOf(map) {
  if (Array.isArray(map?.sites)) return map.sites.map(rectOf).filter((s) => s !== null);
  const site = siteOf(map);
  return site ? [site] : [];
}

/**
 * The index in `sites` (sitesOf's list) of the site a position [x, y, z] stands on, edges included,
 * the lower one first, or -1: the core's site_at.
 */
export function siteIndexOf(sites, pos) {
  if (!sites) return -1;
  return sites.findIndex((s) => pos[0] >= s.minX && pos[0] <= s.maxX && pos[2] >= s.minZ && pos[2] <= s.maxZ);
}

/**
 * Whether a position [x, y, z] stands on a site (any of `sites`, edges included), as the core decides
 * it. `sites` is sitesOf's list; one site (siteOf's) or null also do.
 */
export function onSite(sites, pos) {
  if (!sites) return false;
  return siteIndexOf(Array.isArray(sites) ? sites : [sites], pos) >= 0;
}

/** Horizontal distance between two positions. */
export function flatDistance(a, b) {
  return Math.hypot(a[0] - b[0], a[2] - b[2]);
}

// ---- why a round ended ----

/**
 * Why the round in a frame ended: the round_end event's reason when it was seen (`seen`), else read
 * from the frame the way the core decides it (a frame sought into the pause after a round has no
 * event). null when the round is not over or the game is an elimination game. objective: objectiveOf's, for
 * the teams (slotTeam).
 */
export function endReason(frame, seen = null, objective = null) {
  const o = frame.objective;
  if (!o || frame.phase !== PHASE_ROUND_OVER || frame.winner < 0) return null;
  if (seen) return seen;
  const alive = (team) => frame.players.filter((p, slot) => slotTeam(frame, slot, objective) === team && p.alive).length;
  if (!o.planted && alive(o.attacker) === 0) return "elimination";
  if (alive(1 - o.attacker) === 0) return "elimination";
  if (!o.planted) return "clock";
  return frame.winner === o.attacker ? "detonation" : "defuse";
}

// ---- the device ----

const PULSE_SLOW = 1; // pulses a second with the whole fuse left
const PULSE_FAST = 8; // with none left

/** Pulses a second for the share of the fuse left (1 at the plant, 0 at the end): quicker as it runs down. */
export function pulseRate(fuseLeft) {
  const used = 1 - Math.min(1, Math.max(0, fuseLeft));
  return PULSE_SLOW + (PULSE_FAST - PULSE_SLOW) * used * used;
}

/**
 * Beats since the plant after `elapsed` seconds of a fuse of `fuse` seconds: the integral of pulseRate,
 * so the beat follows the game's clock (a paused replay holds still, a seek lands on the same beat).
 */
export function pulsePhase(elapsed, fuse) {
  const u = Math.min(Math.max(elapsed, 0), fuse);
  return u + ((PULSE_FAST - PULSE_SLOW) * u * u * u) / (3 * fuse * fuse);
}

/** The lamp's brightness, 0 to 1, at a pulse phase (whole numbers are beats): a flash that fades. */
export function pulseLevel(phase) {
  return Math.exp(-5 * (phase - Math.floor(phase)));
}

/**
 * How the device is drawn in a frame: {visible: false}, or {visible: true, pos, rate, level} where
 * rate is pulses a second and level the lamp's brightness now (both 0: dark, after the round ended).
 * It shows from the plant to the end of the round, stays dark after a defuse or when the round ended
 * otherwise, and is gone once it has detonated and in the next round. reason: the round's end reason
 * (endReason).
 */
export function deviceView(frame, objective, reason = null) {
  const o = frame.objective;
  if (!objective || !o || !o.planted || !o.device) return { visible: false };
  if (frame.phase === PHASE_ROUND_OVER) {
    return reason === "detonation" ? { visible: false } : { visible: true, pos: o.device, rate: 0, level: 0 };
  }
  const fuse = objective.fuseTime;
  return {
    visible: true,
    pos: o.device,
    rate: pulseRate(frame.time_left / fuse),
    level: pulseLevel(pulsePhase(fuse - frame.time_left, fuse)),
  };
}

/**
 * The short effects a frame's events start: a plant, a defuse, and the detonation (on the round_end
 * whose reason is detonation, at the device). Each is {kind: "plant" | "defuse" | "detonation", pos}.
 */
export function deviceEffects(frame) {
  const out = [];
  for (const e of frame.events) {
    if (e.e === "plant" || e.e === "defuse") out.push({ kind: e.e, pos: e.pos });
    else if (e.e === "round_end" && e.reason === "detonation" && frame.objective?.device) {
      out.push({ kind: "detonation", pos: frame.objective.device });
    }
  }
  return out;
}

// ---- the HUD ----

const SIDE_BIG_SECONDS = 2; // the played player's side label is large this long into a round

/**
 * "attack" or "defend": the side of a slot's team in this frame's round, or null in an elimination game.
 * objective: objectiveOf's, for the teams (slotTeam).
 */
export function sideOf(frame, slot, objective = null) {
  const o = frame.objective;
  if (!o) return null;
  return slotTeam(frame, slot, objective) === o.attacker ? "attack" : "defend";
}

/** Each team's side, [team 0's, team 1's], or null in an elimination game. */
export function teamSides(frame) {
  const o = frame.objective;
  if (!o) return null;
  return o.attacker === 0 ? ["attack", "defend"] : ["defend", "attack"];
}

/**
 * The played player's side label: {side, text: "ATTACK" | "DEFEND", big}, big during the countdown and
 * the first two seconds of the live round. null without a played slot or in an elimination game.
 */
export function sideLabel(frame, slot, objective) {
  if (slot === null || slot === undefined || !objective || !frame.objective) return null;
  const side = sideOf(frame, slot, objective);
  const big = frame.phase === PHASE_COUNTDOWN
    || (frame.phase === PHASE_LIVE && !frame.objective.planted && objective.roundTime - frame.time_left < SIDE_BIG_SECONDS);
  return { side, text: side === "attack" ? "ATTACK" : "DEFEND", big };
}

/** Which clock time_left is: "fuse" while a planted round is live, else "round" (the round, countdown or pause). */
export function clockMode(frame) {
  return frame.objective?.planted && frame.phase === PHASE_LIVE ? "fuse" : "round";
}

/** Whether to show "half defused": a live defuse past the checkpoint with nobody on it. */
export function halfMark(frame) {
  const o = frame.objective;
  return Boolean(o && o.planted && o.half && frame.phase === PHASE_LIVE && o.use.every((u) => u === 0));
}

/**
 * The centre progress bar for a player (the followed or played one): {label: "Planting" | "Defusing",
 * value 0..1, mark: the checkpoint on a defuse, else null}, or null when that player is not using.
 */
export function progressView(frame, slot, objective) {
  const o = frame.objective;
  if (slot === null || slot === undefined || !objective || !o || frame.phase !== PHASE_LIVE) return null;
  const value = o.use[slot];
  if (!(value > 0)) return null;
  if (!o.planted) return { label: "Planting", value, mark: null };
  return { label: "Defusing", value, mark: objective.checkpoint > 0 ? objective.checkpoint : null };
}

/** Per slot, the small bar over a player who is using: {value, kind: "plant" | "defuse"} or null. */
export function useBars(frame) {
  const o = frame.objective;
  return frame.players.map((_, slot) => {
    if (!o || frame.phase !== PHASE_LIVE || !(o.use[slot] > 0)) return null;
    return { value: o.use[slot], kind: o.planted ? "defuse" : "plant" };
  });
}

/**
 * The prompt for the played player: "Hold E to plant" for an attacker on a site before the plant,
 * "Hold E to defuse" for a defender within use_radius of the device after it; only while the round is
 * live, the player alive, on the ground and not already using (the progress bar shows then). Else null.
 */
export function usePrompt(frame, slot, objective) {
  const use = useWanted(frame, slot, objective);
  return use && `Hold ${keyFor("use")} to ${use}`;
}

/** What that key would do for the player now: "plant", "defuse" or null. */
export function useWanted(frame, slot, objective) {
  const o = frame.objective;
  if (slot === null || slot === undefined || !objective || !o || frame.phase !== PHASE_LIVE) return null;
  const p = frame.players[slot];
  if (!p.alive || !p.on_ground || o.use[slot] > 0) return null;
  const side = sideOf(frame, slot, objective);
  if (side === "attack" && !o.planted && onSite(objective.sites ?? objective.site, p.pos)) return "plant";
  if (side === "defend" && o.planted && o.device && flatDistance(p.pos, o.device) <= objective.useRadius) return "defuse";
  return null;
}

/** The banner's line for each round-end reason (the elimination one depends on who was eliminated). */
export const REASON_TEXTS = {
  attackers: "Attackers eliminated",
  defenders: "Defenders eliminated",
  clock: "Time ran out",
  defuse: "Device defused",
  detonation: "Device detonated",
};

/** Why the round ended in words, from its reason (endReason); null when there is none. */
export function reasonText(frame, reason) {
  const o = frame.objective;
  if (!o || !reason) return null;
  if (reason === "elimination") return frame.winner === o.attacker ? REASON_TEXTS.defenders : REASON_TEXTS.attackers;
  return REASON_TEXTS[reason] ?? null;
}

/**
 * The banner: {key, team, title, subs}; key "" means no banner. The match banner gives the score, the
 * round banner the winner; `reason` (reasonText, null in an elimination game) adds why, above the score.
 */
export function bannerView(frame, reason, names = ["Team 0", "Team 1"]) {
  const subs = reason ? [reason] : [];
  if (frame.match_winner !== -1) {
    const team = frame.match_winner;
    return { key: `match${team}${reason ? `|${reason}` : ""}`, team, title: `${names[team]} wins the match`, subs: [...subs, `${frame.score[0]} : ${frame.score[1]}`] };
  }
  if (frame.phase === PHASE_ROUND_OVER) {
    const team = frame.winner;
    return { key: `round${team}${reason ? `|${reason}` : ""}`, team, title: team === -1 ? "Draw" : `${names[team]} wins the round`, subs };
  }
  return { key: "", team: -1, title: "", subs: [] };
}

/** A kill-feed line for a plant or a defuse: {actor, text}, or null for any other event. */
export function feedLine(e) {
  if (e.e === "plant") return { actor: e.actor, text: "planted the device" };
  if (e.e === "defuse") return { actor: e.actor, text: "defused the device" };
  return null;
}

/**
 * The play overlay's first hint line: what E does for the player's side ("attack", "defend", or null).
 * siteCount: the map's sites (objective.sites.length); with two the attacker plants "on a site".
 */
export function playHint(side, siteCount = 1) {
  const use = side === "attack" ? `hold E on ${siteCount > 1 ? "a" : "the"} site to plant`
    : side === "defend" ? "hold E by the device to defuse"
      : "E use";
  return `W A S D move, Space jump, Shift walk, R reload, ${use}, click to fire`;
}

/**
 * Everything the HUD shows of the objective in a frame, or null in an elimination game. fpSlot: the
 * player shown in first person (or null); playSlot: the played player (or null); reason: endReason's.
 */
export function objectiveHud(frame, objective, { fpSlot, playSlot, reason }) {
  if (!objective || !frame.objective) return null;
  return {
    sides: teamSides(frame),
    side: sideLabel(frame, playSlot, objective),
    fuse: clockMode(frame) === "fuse",
    half: halfMark(frame),
    progress: progressView(frame, fpSlot, objective),
    bars: useBars(frame),
    prompt: usePrompt(frame, playSlot, objective),
    use: useWanted(frame, playSlot, objective),
    reason: reasonText(frame, reason),
  };
}

const WALL_HEIGHT = 2.6; // m: scene.js draws the edges this high

/**
 * The outer edges of each team's area (map.setup_areas, sent in a game whose teams keep to their areas before the round
 * goes live), as walls to draw while they do: {x0, z0, x1, z1} each, along x or z. An edge two rectangles of one area
 * share, or a part of one inside the other, is no edge of the area and is left out, and so is what runs along or
 * through a wall (a box of WALL_HEIGHT or more), where the wall is what stops a player. [] for a map without areas.
 */
export function barrierEdges(map) {
  const out = [];
  const walls = (map?.boxes ?? []).filter((b) => b.max[1] >= WALL_HEIGHT);
  const walled = (x, z) => walls.some((b) => x >= b.min[0] - 1e-3 && x <= b.max[0] + 1e-3 && z >= b.min[2] - 1e-3 && z <= b.max[2] + 1e-3);
  for (const side of map?.setup_areas ?? []) {
    const rects = side.map(rectOf);
    const inside = (x, z) => rects.some((r) => x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ);
    const xs = [...new Set([...rects.flatMap((r) => [r.minX, r.maxX]), ...walls.flatMap((b) => [b.min[0], b.max[0]])])].sort((a, b) => a - b);
    const zs = [...new Set([...rects.flatMap((r) => [r.minZ, r.maxZ]), ...walls.flatMap((b) => [b.min[2], b.max[2]])])].sort((a, b) => a - b);
    const near = 1e-3;
    const seen = new Set();
    const add = (x0, z0, x1, z1) => {
      const key = `${x0}|${z0}|${x1}|${z1}`;
      if (!seen.has(key)) out.push({ x0, z0, x1, z1 });
      seen.add(key);
    };
    for (const r of rects) {
      for (const z of [r.minZ, r.maxZ]) {
        for (let k = 0; k + 1 < xs.length; k++) {
          const mid = (xs[k] + xs[k + 1]) / 2;
          if (mid < r.minX || mid > r.maxX) continue;
          if (!walled(mid, z) && inside(mid, z - near) !== inside(mid, z + near)) add(xs[k], z, xs[k + 1], z);
        }
      }
      for (const x of [r.minX, r.maxX]) {
        for (let k = 0; k + 1 < zs.length; k++) {
          const mid = (zs[k] + zs[k + 1]) / 2;
          if (mid < r.minZ || mid > r.maxZ) continue;
          if (!walled(x, mid) && inside(x - near, mid) !== inside(x + near, mid)) add(x, zs[k], x, zs[k + 1]);
        }
      }
    }
  }
  return out;
}
