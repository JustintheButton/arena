// The smoke and the flash (abilities design, section 2.14): where a place lands, and what of the clouds and flashes
// to draw. Pure: no DOM, no three.js.
//
// A game with the rule on has `abilities` in its hello (the rule's numbers and `place_dist`, the distances a person
// places at: those of 5, 10, 15 and 20 m within place_range, or place_range alone below 5 m) and in every snap (each
// player's charges and blind and busy seconds, the smokes and flashes in play). The core decides every place; the viewer only shows where it will land: smokePoint and flashPoint mirror
// the core's rule (core/src/sim.cpp place_abilities) operation for operation, in float32, so given the core's own
// numbers (a player's position and yaw, the map's boxes and bounds) they give the core's point bit for bit.

export const PLACE_NONE = 0;
export const PLACE_SMOKE = 1;
export const PLACE_FLASH = 2;
export const PLACE_POINT = 4; // a smoke on a point of the smoke map (smokemap.js), a game with smoke_map_time
export const PLACE_MAP = 5; // the smoke map in the hands: dist 1 opened, 0 put away
/** A place's kind by name, as an input message's `place` numbers it. */
export const PLACE_KINDS = { smoke: PLACE_SMOKE, flash: PLACE_FLASH, point: PLACE_POINT, map: PLACE_MAP };
/** A flash stops this far short of the first box in its way, measured along its flight (core FLASH_WALL_GAP). */
export const FLASH_WALL_GAP = 0.25;
/** The distances a person places at when a hello gives none, and the first one used. */
export const PLACE_DISTANCES = [5, 10, 15, 20];
export const FIRST_DISTANCE = 10;

/** The rule's numbers of the design (data/config/objective_abilities.json), for code that has no hello. */
export const DEFAULT_ABILITIES = {
  kit_smokes: 1, kit_flashes: 1, place_range: 20, place_busy: 0.5, smoke_radius: 2.5, smoke_delay: 1, smoke_time: 10,
  flash_height: 2, flash_windup: 0.5, flash_live: 0.5, flash_blind: 1.5, flash_range: 20, place_dist: PLACE_DISTANCES,
};

/**
 * The farthest a flash goes (core flash_place_limit): the hello's flash_place_range when above 0 (the second flash rule,
 * whose hello has it), else place_range.
 */
export function flashReach(ab) {
  const near = ab?.flash_place_range ?? 0;
  return near > 0 ? near : ab?.place_range ?? DEFAULT_ABILITIES.place_range;
}

/**
 * The distances a person places a flash at: the hello's flash_place_dist under the second flash rule (each of 5, 10, 15
 * and 20 m cut to flash_place_range: 5 m alone in objective_abilities2.json), else place_dist, as a smoke's.
 */
export function flashDistances(ab) {
  return ab?.flash_place_dist ?? ab?.place_dist ?? PLACE_DISTANCES;
}

/** The hello's `abilities` (the rule on), or null (the rule off). */
export function abilitiesOf(hello) {
  return hello && hello.abilities && typeof hello.abilities === "object" ? hello.abilities : null;
}

// ---- the core's arithmetic: float32, and its own sine and cosine ----

const f32 = Math.fround;
const TINY = f32(1e-9); // core ray_box: an axis the ray does not move along

// core/include/arena/vec.h detail::det_sincos: sine and cosine of a >= 0 in double, with only +, -, *, / and floor,
// so every IEEE machine (and JavaScript) gives the same bits.
function detSinCos(a) {
  const TWO_OVER_PI = 6.36619772367581382433e-01;
  const PIO2_1 = 1.57079632673412561417e+00;
  const PIO2_1T = 6.07710050650619224932e-11;
  const k = Math.floor(a * TWO_OVER_PI + 0.5);
  const r = (a - k * PIO2_1) - k * PIO2_1T;
  const z = r * r;
  const S1 = -1.0 / 6.0;
  const S2 = 1.0 / 120.0;
  const S3 = -1.0 / 5040.0;
  const S4 = 1.0 / 362880.0;
  const S5 = -1.0 / 39916800.0;
  const S6 = 1.0 / 6227020800.0;
  const S7 = -1.0 / 1307674368000.0;
  const C1 = -1.0 / 2.0;
  const C2 = 1.0 / 24.0;
  const C3 = -1.0 / 720.0;
  const C4 = 1.0 / 40320.0;
  const C5 = -1.0 / 3628800.0;
  const C6 = 1.0 / 479001600.0;
  const C7 = -1.0 / 87178291200.0;
  const sr = r * (1.0 + z * (S1 + z * (S2 + z * (S3 + z * (S4 + z * (S5 + z * (S6 + z * S7)))))));
  const cr = 1.0 + z * (C1 + z * (C2 + z * (C3 + z * (C4 + z * (C5 + z * (C6 + z * C7))))));
  const q = k - 4.0 * Math.floor(k / 4.0);
  if (q === 0) return [sr, cr];
  if (q === 1) return [cr, -sr];
  if (q === 2) return [-sr, -cr];
  return [-cr, sr];
}

/** core det_sin of a float32. */
export function detSin(x) {
  const a = f32(x);
  const [s] = detSinCos(a < 0 ? -a : a);
  return f32(a < 0 ? -s : s);
}

/** core det_cos of a float32. */
export function detCos(x) {
  const a = f32(x);
  return f32(detSinCos(a < 0 ? -a : a)[1]);
}

/** core forward_dir(yaw, 0): the horizontal unit direction a yaw faces (yaw 0 looks along -z), as [x, y, z]. */
export function forwardDir(yaw) {
  // det_cos(0) is exactly 1 and det_sin(0) exactly 0, so the pitch drops out.
  return [f32(-detSin(yaw)), 0, f32(-detCos(yaw))];
}

function clampf(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/** core ray_box: the distance along the ray to a box (0 from inside), or -1 when it misses. All float32. */
function rayBox(o, d, lo, hi) {
  let t0 = 0;
  let t1 = Infinity;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < TINY) {
      if (o[i] < lo[i] || o[i] > hi[i]) return -1;
    } else {
      const inv = f32(1 / d[i]);
      let a = f32(f32(lo[i] - o[i]) * inv);
      let b = f32(f32(hi[i] - o[i]) * inv);
      if (a > b) [a, b] = [b, a];
      if (a > t0) t0 = a;
      if (b < t1) t1 = b;
      if (t0 > t1) return -1;
    }
  }
  return t0;
}

/** core raycast_map: the distance to the first box or the floor along a unit ray, at most maxT. */
function raycastMap(boxes, o, d, maxT) {
  let best = maxT;
  if (d[1] < -TINY && o[1] > 0) {
    const t = f32(-o[1] / d[1]);
    if (t < best) best = t;
  }
  for (const b of boxes) {
    const t = rayBox(o, d, b.min, b.max);
    if (t >= 0 && t < best) best = t;
  }
  return best;
}

/** The map as the core holds it: float32 bounds and boxes. */
function coreMap(map) {
  const v = (p) => p.map(f32);
  return { min: v(map.bounds.min), max: v(map.bounds.max), boxes: map.boxes.map((b) => ({ min: v(b.min), max: v(b.max) })) };
}

/** core finite_or_zero then clamp to [0, reach] (a smoke's: place_range). */
function placeDistance(dist, ab, reach = ab.place_range ?? DEFAULT_ABILITIES.place_range) {
  const d = Number.isFinite(dist) ? f32(dist) : 0;
  return clampf(d, 0, f32(reach));
}

/**
 * Where a smoke placed `dist` metres ahead lands (core place_abilities): from the feet along the yaw, behind walls too
 * (no line test), clamped into the map's bounds. `map` is the hello's ({bounds, boxes}); `pos` the player's [x, y, z];
 * `ab` the hello's abilities (place_range). Returns [x, 0, z], the cloud's centre on the floor (as the smoke event's
 * pos).
 */
export function smokePoint(map, pos, yaw, dist, ab = DEFAULT_ABILITIES) {
  const m = coreMap(map);
  const d = placeDistance(dist, ab);
  const ahead = forwardDir(yaw);
  const x = clampf(f32(f32(pos[0]) + f32(d * ahead[0])), m.min[0], m.max[0]);
  const z = clampf(f32(f32(pos[2]) + f32(d * ahead[2])), m.min[2], m.max[2]);
  return [x, 0, z];
}

/**
 * Where a flash placed `dist` metres ahead goes (core place_abilities): it flies level at flash_height (an absolute
 * height, 2 m) from above the player's feet along the yaw, over every box lower than that; at the first box in its way
 * (the core's ray against the boxes) it stops FLASH_WALL_GAP short of it, measured along the flight (at the player
 * when the box is nearer than that); clouds do not stop it. The point is then clamped, axis by axis, into the bounds
 * less FLASH_WALL_GAP. `ab`: the hello's abilities (flash_height, place_range; under the second flash rule
 * flash_place_range, which then limits the distance instead: flashReach). Returns [x, flash_height, z], as the flash
 * event's pos.
 */
export function flashPoint(map, pos, yaw, dist, ab = DEFAULT_ABILITIES) {
  const m = coreMap(map);
  const d = placeDistance(dist, ab, flashReach(ab));
  const ahead = forwardDir(yaw);
  const from = [f32(pos[0]), f32(ab.flash_height ?? DEFAULT_ABILITIES.flash_height), f32(pos[2])];
  const wall = raycastMap(m.boxes, from, ahead, d);
  const gone = wall < d ? (wall > FLASH_WALL_GAP ? f32(wall - FLASH_WALL_GAP) : 0) : d;
  const x = clampf(f32(from[0] + f32(gone * ahead[0])), f32(m.min[0] + FLASH_WALL_GAP), f32(m.max[0] - FLASH_WALL_GAP));
  const z = clampf(f32(from[2] + f32(gone * ahead[2])), f32(m.min[2] + FLASH_WALL_GAP), f32(m.max[2] - FLASH_WALL_GAP));
  return [x, from[1], z];
}

/** core ray_cylinder: the distance along the ray into an upright column (0 from inside), or -1 when it misses. */
function rayCylinder(o, d, cx, cz, radius, y0, y1) {
  let t0 = 0;
  let t1 = Infinity;
  if (Math.abs(d[1]) < TINY) {
    if (o[1] < y0 || o[1] > y1) return -1;
  } else {
    const inv = f32(1 / d[1]);
    let a = f32(f32(y0 - o[1]) * inv);
    let b = f32(f32(y1 - o[1]) * inv);
    if (a > b) [a, b] = [b, a];
    if (a > t0) t0 = a;
    if (b < t1) t1 = b;
    if (t0 > t1) return -1;
  }
  const ox = f32(o[0] - cx);
  const oz = f32(o[2] - cz);
  const A = f32(f32(d[0] * d[0]) + f32(d[2] * d[2]));
  const B = f32(f32(ox * d[0]) + f32(oz * d[2]));
  const C = f32(f32(f32(ox * ox) + f32(oz * oz)) - f32(radius * radius));
  if (A < 1e-12) {
    if (C > 0) return -1;
  } else {
    const disc = f32(f32(B * B) - f32(A * C));
    if (disc < 0) return -1;
    const sq = f32(Math.sqrt(disc));
    const a = f32(f32(-B - sq) / A);
    const b = f32(f32(-B + sq) / A);
    if (a > t0) t0 = a;
    if (b < t1) t1 = b;
    if (t0 > t1) return -1;
  }
  return t0;
}

const coreMaps = new WeakMap(); // a hello's map as the core holds it, made once

/**
 * Whether the line from `a` to `b` (each [x, y, z]) is clear as the core's sight test sees it (sight_clear, which
 * decides who a flash blinds and who sees it): no box in the way (segment_clear) and no formed cloud (clouds_clear;
 * `clouds` their [x, z] centres, each a column of `radius` from the bounds' floor to their top), and never from inside
 * one. `map`: the hello's. In float32 like the core, though not promised bit for bit.
 */
export function sightClear(map, a, b, clouds = [], radius = DEFAULT_ABILITIES.smoke_radius) {
  let m = coreMaps.get(map);
  if (!m) coreMaps.set(map, (m = coreMap(map)));
  const o = a.map(f32);
  const delta = [f32(f32(b[0]) - o[0]), f32(f32(b[1]) - o[1]), f32(f32(b[2]) - o[2])];
  const len = f32(Math.sqrt(f32(f32(f32(delta[0] * delta[0]) + f32(delta[1] * delta[1])) + f32(delta[2] * delta[2]))));
  const dir = len < 1e-6 ? [0, 0, 0] : delta.map((v) => f32(v * f32(1 / len)));
  if (len >= 1e-6 && raycastMap(m.boxes, o, dir, len) < f32(len - 1e-3)) return false;
  const r = f32(radius);
  for (const [x, z] of clouds) {
    const enter = rayCylinder(o, dir, f32(x), f32(z), r, m.min[1], m.max[1]);
    if (enter >= 0 && enter <= len) return false;
  }
  return true;
}

// ---- what to draw ----

/**
 * The clouds to draw from a frame's `abilities`: each smoke in play as {slot, pos, team, formed, style}, style
 * "cloud" for a formed one (everyone knows where formed clouds are) and "ring" for a forming one. A forming cloud of
 * the other team is left out when `viewerTeam` is a team (play mode: a person is told only of his own team's), and
 * shown when it is null (spectating and replays show everything).
 */
export function smokesToDraw(abilities, viewerTeam = null) {
  if (!abilities) return [];
  const out = [];
  for (const s of abilities.smokes) {
    if (!s.formed && viewerTeam !== null && s.team !== viewerTeam) continue;
    out.push({ slot: s.slot, pos: s.pos, team: s.team, formed: s.formed, style: s.formed ? "cloud" : "ring" });
  }
  return out;
}

/**
 * A player's abilities in a frame: {smokes, flashes, blind, busy} (charges, then seconds), or null when the frame
 * has none (the rule off) or no row for the slot.
 */
export function playerAbilities(abilities, slot) {
  const row = abilities?.players?.[slot];
  if (!row) return null;
  return { smokes: row[0], flashes: row[1], blind: row[2], busy: row[3] };
}

/** Whether a player is blind in a frame: blind seconds left, in the live phase (the clock stops between rounds), alive. */
/**
 * Whether a game's flash blinds whoever it catches until the flash ends (the third flash rule's flash_blind_mode 1 in
 * the hello's abilities): then the white-out clears on the tick it ends, with no fade.
 */
export function blindsUntilEnd(ab) {
  return ab?.flash_blind_mode === 1;
}

export function isBlind(frame, slot, livePhase) {
  const own = playerAbilities(frame?.abilities, slot);
  const p = frame?.players?.[slot];
  return Boolean(own && own.blind > 0 && frame.phase === livePhase && p && p.alive);
}
