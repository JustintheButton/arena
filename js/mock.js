// A synthetic game that produces the same hello and snap messages as the server.
// Pure and deterministic: the same seed gives the same messages, in Node or a browser.
//
// Four players (two a side; MockGame's teamSize gives 1 to 5 a side) run the routes of the arena01 map, turning to face where they go,
// crouching and jumping now and then. Every second or two one of them stops and fires
// a burst at an enemy it can see. Each round has a plan: one team is favored (its shots
// hit more often) or it is a standoff (every shot misses, so the clock runs out with
// equal health: a draw). The first three rounds of each match use each plan once, in a
// random order, so every outcome shows up early. A round lasts at most 30 seconds,
// and a match is first to 3 round wins.
//
// MockObjectiveGame is the objective mode (plant and defuse) on the same map with a site: scripted
// rounds in which the attackers plant, a defuse is cut short past its checkpoint, and the round is
// defused, detonates, or ends by elimination (see PLANS). MockTwoSiteGame is the same on the map
// with two sites, its rounds played at either site. MockAbilitiesGame is the first with the smoke and
// the flash on (?mock=abilities). The objective mocks are 2v2 only. MockWeaponsGame (?mock=weapons) is the last of them
// with the rifle, the sidearm and the knife, and MockWeaponsFight (?mock=weapons&team=5) the elimination game with them.

import { MOCK_MAP, MOCK_SITE, MOCK_SITES } from "./mockmap.js";
import {
  PROTOCOL_VERSION, PHASE_COUNTDOWN, PHASE_LIVE, PHASE_ROUND_OVER,
  ZONE_NONE, ZONE_HEAD, ZONE_BODY, ZONE_LEGS, MAX_TEAM_SIZE,
} from "./protocol.js";
import { bodySizes } from "./pose.js";
import { DEFAULT_ABILITIES, flashPoint, smokePoint } from "./abilities.js";
import { KNIFE, RIFLE, SIDEARM, WEAPON_NAMES } from "./weapons.js";

const TICK_RATE = 64;
const DT = 1 / TICK_RATE;
const TAU = Math.PI * 2;

const BODY = {
  half_width: 0.3,
  stand_height: 1.8, crouch_height: 1.3,
  stand_eye: 1.6, crouch_eye: 1.1,
  legs_radius: 0.22, body_radius: 0.26, head_radius: 0.13,
  stand_legs_top: 0.85, stand_body_top: 1.48, stand_head_y: 1.63,
  crouch_legs_top: 0.5, crouch_body_top: 1.0, crouch_head_y: 1.13,
};

const RULES = {
  max_health: 100, max_armor: 50, magazine: 25, reload_time: 2.5,
  round_time: 30, rounds_to_win: 3, hfov_deg: 100,
};

// The players' names: each team's slots are Runner, Anchor, Runner, ... in order (a 2v2 game: Runner, Anchor twice).
const NAMES = ["Runner", "Anchor"];

// Spawns for the third to fifth player of a side, past the map's two: spawn side 0 (south) faces north, side 1 is the
// same mirrored (x and z negated) and faces south. Clear of every box of the map.
const EXTRA_SPAWNS = [
  [{ pos: [-6, 0, 12.5], yaw: 0 }, { pos: [6, 0, 12.5], yaw: 0 }, { pos: [0, 0, 14], yaw: 0 }],
  [{ pos: [6, 0, -12.5], yaw: Math.PI }, { pos: [-6, 0, -12.5], yaw: Math.PI }, { pos: [0, 0, -14], yaw: Math.PI }],
];

/** The team of a slot in a game of `teamSize` a side: the first teamSize slots are team 0. */
function teamOfSlot(slot, teamSize) {
  return slot < teamSize ? 0 : 1;
}

const COUNTDOWN_TIME = 2;
const ROUND_OVER_TIME = 3;

const RUN_SPEED = 5.5;
const WALK_SPEED = 3.0; // footsteps are made only above this speed
const CROUCH_SPEED = 2.5;
const TURN_RATE = 8; // radians per second while running
const AIM_TURN_RATE = 16; // radians per second while aiming
const PITCH_RATE = 4;
const JUMP_SPEED = 4.9;
const GRAVITY = 20;
const STEP_INTERVAL = 0.35;
const CROUCH_RATE = 1 / 0.15;

const FIRE_INTERVAL = 0.1;
const AIM_TIME = 0.2;
const HOLD_TIME = 0.35; // the shooter stays still, facing its target, after a burst
const MAX_RANGE = 32;
const MIN_RANGE = 3; // no burst starts closer than this, and a burst stops inside CLOSE_RANGE
const CLOSE_RANGE = 2;
const MISS_ANGLE = [4 * Math.PI / 180, 8 * Math.PI / 180]; // how far a miss passes beside the target
const DAMAGE = [0, 150, 40, 32]; // by zone
const ARMOR_SHARE = 0.66;
const RECOIL_PITCH_DEG = [0, 0.5, 1.2, 2.1, 3.1, 4.1, 5.0, 5.7, 6.2, 6.5, 6.7, 6.8, 6.9, 7.0];
const HEAT_HOLD = 0.15;
const HEAT_DECAY = 30;
const DEG = Math.PI / 180;

const FAVORED_HIT = 0.8;
const UNFAVORED_HIT = 0.25;

// ---- helpers ----

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function wrapAngle(a) {
  return a - TAU * Math.floor((a + Math.PI) / TAU);
}

function turnToward(from, to, maxStep) {
  const d = wrapAngle(to - from);
  return wrapAngle(from + Math.max(-maxStep, Math.min(maxStep, d)));
}

function approach(from, to, maxStep) {
  return from + Math.max(-maxStep, Math.min(maxStep, to - from));
}

/** Yaw that looks along the horizontal direction (dx, dz). */
function yawOf(dx, dz) {
  return Math.atan2(-dx, -dz);
}

function round3(x) {
  return Math.round(x * 1000) / 1000 || 0; // "|| 0" turns -0 into 0, as JSON would
}

/** Distance along a ray (unit direction) to the first map box or the floor, or Infinity. */
function rayDistance(o, d) {
  let best = d[1] < 0 ? -o[1] / d[1] : Infinity;
  for (const b of MOCK_MAP.boxes) {
    let near = -Infinity;
    let far = Infinity;
    let miss = false;
    for (let k = 0; k < 3 && !miss; k++) {
      if (Math.abs(d[k]) < 1e-12) {
        if (o[k] < b.min[k] || o[k] > b.max[k]) miss = true;
      } else {
        const t1 = (b.min[k] - o[k]) / d[k];
        const t2 = (b.max[k] - o[k]) / d[k];
        near = Math.max(near, Math.min(t1, t2));
        far = Math.min(far, Math.max(t1, t2));
      }
    }
    if (!miss && near <= far && far >= 0) best = Math.min(best, Math.max(0, near));
  }
  return best;
}

function routesFor(team) {
  const flip = team === 0 ? 1 : -1;
  return Object.values(MOCK_MAP.routes).map((r) => r.map(([x, z]) => [x * flip, z * flip]));
}

// ---- the game ----

export class MockGame {
  /**
   * @param {number} [seed=1]
   * @param {object} [opts]
   * @param {number} [opts.teamSize=2] players a side, 1 to 5; slots are team-major (the first teamSize are team 0)
   */
  constructor(seed = 1, { teamSize = 2 } = {}) {
    if (!Number.isInteger(teamSize) || teamSize < 1 || teamSize > MAX_TEAM_SIZE) {
      throw new RangeError(`teamSize must be 1 to ${MAX_TEAM_SIZE}, got ${teamSize}`);
    }
    this.teamSize = teamSize;
    this.rand = mulberry32(seed);
    this.routes = [routesFor(0), routesFor(1)];
    this.players = Array.from({ length: 2 * teamSize }, (_, slot) => ({ slot, team: teamOfSlot(slot, teamSize) }));
    this.startMatch();
    this.startRound();
  }

  /** The hello message. */
  hello() {
    return {
      t: "hello",
      protocol: PROTOCOL_VERSION,
      mode: "spectate",
      tick_rate: TICK_RATE,
      you: null,
      map: {
        name: MOCK_MAP.name,
        bounds: { min: [...MOCK_MAP.bounds.min], max: [...MOCK_MAP.bounds.max] },
        boxes: MOCK_MAP.boxes.map((b) => ({ min: [...b.min], max: [...b.max] })),
      },
      body: { ...BODY },
      rules: { ...RULES },
      slots: this.players.map((p) => ({ team: p.team, name: NAMES[(p.slot % this.teamSize) % 2] })),
    };
  }

  /** Advances one tick and returns its snap message. */
  next() {
    this.events = [];
    this.sounds = [];
    this.hits = [];

    if (this.phase === PHASE_COUNTDOWN && this.phaseLeft <= 0) {
      this.phase = PHASE_LIVE;
      this.phaseLeft = RULES.round_time;
    } else if (this.phase === PHASE_ROUND_OVER && this.phaseLeft <= 0) {
      if (this.matchWinner !== -1) this.startMatch();
      this.startRound();
    }

    if (this.phase === PHASE_LIVE) {
      this.updateBurst();
      for (const p of this.players) if (p.alive) this.movePlayer(p);
      this.applyHits();
      this.checkElimination();
    } else if (this.phase === PHASE_ROUND_OVER) {
      for (const p of this.players) if (p.alive) this.movePlayer(p);
    }
    for (const p of this.players) this.updateWeapon(p);

    this.phaseLeft -= DT;
    if (this.phase === PHASE_LIVE && this.phaseLeft <= 0) this.clockOut();

    const snap = this.snapMessage();
    this.tick++;
    return snap;
  }

  /** The snap message of the tick just run. */
  snapMessage() {
    return {
      t: "snap",
      tick: this.tick,
      phase: this.phase,
      time_left: Math.max(0, this.phaseLeft),
      score: [...this.score],
      winner: this.phase === PHASE_ROUND_OVER ? this.roundWinner : -1,
      match_winner: this.matchWinner,
      players: this.players.map((p) => ({
        pos: p.pos.map(round3),
        vel: p.vel.map(round3),
        yaw: round3(p.yaw),
        pitch: round3(p.pitch),
        crouch: round3(p.crouch),
        health: round3(p.health),
        armor: round3(p.armor),
        ammo: p.ammo,
        reload_left: round3(p.reloadLeft),
        alive: p.alive,
        on_ground: p.onGround,
        recoil_yaw: round3(p.recoilYaw),
        recoil_pitch: round3(p.recoilPitch),
      })),
      events: this.events,
      sounds: this.sounds,
    };
  }

  /** The live round's clock ran out. */
  clockOut() {
    this.endRound(this.timeoutWinner(), "clock");
  }

  // ---- random helpers ----

  range(a, b) {
    return a + (b - a) * this.rand();
  }

  chance(p) {
    return this.rand() < p;
  }

  pick(list) {
    return list[Math.floor(this.rand() * list.length)];
  }

  // ---- rounds and matches ----

  startMatch() {
    this.tick = 0;
    this.score = [0, 0];
    this.matchWinner = -1;
    this.roundInMatch = 0;
    const opening = [{ favored: 0 }, { favored: 1 }, { favored: -1 }];
    for (let i = opening.length - 1; i > 0; i--) {
      const j = Math.floor(this.rand() * (i + 1));
      [opening[i], opening[j]] = [opening[j], opening[i]];
    }
    this.opening = opening;
  }

  startRound() {
    const k = this.roundInMatch++;
    if (k < this.opening.length) this.plan = this.opening[k];
    else this.plan = { favored: this.chance(0.1) ? -1 : this.chance(0.5) ? 0 : 1 };

    this.phase = PHASE_COUNTDOWN;
    this.phaseLeft = COUNTDOWN_TIME;
    this.roundWinner = -1;
    this.burst = null;
    this.nextBurst = this.range(0.3, 1.2);

    const n = this.teamSize;
    for (const team of [0, 1]) {
      const side = this.spawnSide(team);
      const spawns = [...MOCK_MAP.spawns[side], ...EXTRA_SPAWNS[side]];
      // Two a side draw their order as they always have (the 2v2 mock's messages are pinned); other sizes shuffle.
      let order;
      if (n === 2) {
        order = this.chance(0.5) ? [0, 1] : [1, 0];
      } else {
        order = Array.from({ length: n }, (_, k) => k);
        for (let i = n - 1; i > 0; i--) {
          const j = Math.floor(this.rand() * (i + 1));
          [order[i], order[j]] = [order[j], order[i]];
        }
      }
      for (let k2 = 0; k2 < n; k2++) {
        this.placePlayer(this.players[team * n + k2], spawns[order[k2]]);
      }
    }
  }

  /** Which of the map's two spawn sides a team starts on this round. */
  spawnSide(team) {
    return team;
  }

  /** Puts a player at a spawn with everything reset for a new round. */
  placePlayer(p, spawn) {
    Object.assign(p, {
      pos: [...spawn.pos],
      vel: [0, 0, 0],
      vy: 0,
      yaw: wrapAngle(spawn.yaw),
      pitch: 0,
      crouch: 0,
      crouchTarget: 0,
      nextCrouch: this.range(3, 9),
      nextJump: this.range(2, 7),
      health: RULES.max_health,
      armor: RULES.max_armor,
      ammo: RULES.magazine,
      reloadLeft: 0,
      alive: true,
      onGround: true,
      stepTimer: 0,
      heat: 0,
      sinceShot: 1,
      recoilYaw: 0,
      recoilPitch: 0,
      recoilDir: this.chance(0.5) ? 1 : -1,
      aiming: false,
      holdLeft: 0,
      targeted: false,
      forward: true,
      path: this.pick(this.routes[p.team]),
      wp: 0,
    });
  }

  endRound(winner, reason) {
    this.events.push({ e: "round_end", winner, reason });
    if (winner >= 0) {
      this.score[winner]++;
      if (this.score[winner] >= RULES.rounds_to_win) this.matchWinner = winner;
    }
    this.roundWinner = winner;
    this.phase = PHASE_ROUND_OVER;
    this.phaseLeft = ROUND_OVER_TIME;
    this.endBurst();
  }

  checkElimination() {
    const alive = [0, 0];
    for (const p of this.players) if (p.alive) alive[p.team]++;
    if (alive[0] === 0 && alive[1] === 0) this.endRound(-1, "elimination");
    else if (alive[0] === 0) this.endRound(1, "elimination");
    else if (alive[1] === 0) this.endRound(0, "elimination");
  }

  /** When the clock runs out: more players alive wins, then more total health, else a draw. */
  timeoutWinner() {
    const alive = [0, 0];
    const health = [0, 0];
    for (const p of this.players) {
      if (p.alive) alive[p.team]++;
      health[p.team] += p.health;
    }
    if (alive[0] !== alive[1]) return alive[0] > alive[1] ? 0 : 1;
    if (Math.abs(health[0] - health[1]) > 1e-6) return health[0] > health[1] ? 0 : 1;
    return -1;
  }

  // ---- movement ----

  /** How fast a player runs, standing (the weapons mock: by what it holds). */
  runSpeed() {
    return RUN_SPEED;
  }

  movePlayer(p) {
    p.nextCrouch -= DT;
    if (p.nextCrouch <= 0) {
      p.crouchTarget = 1 - p.crouchTarget;
      p.nextCrouch = p.crouchTarget ? this.range(1, 2.2) : this.range(4, 9);
    }
    p.crouch = approach(p.crouch, p.crouchTarget, CROUCH_RATE * DT);

    let vx = 0;
    let vz = 0;
    const holding = p.holdLeft > 0; // a moment of stillness after a burst
    p.holdLeft = Math.max(0, p.holdLeft - DT);
    if (!p.aiming && !holding) {
      const speed = p.crouchTarget ? CROUCH_SPEED : this.runSpeed(p);
      let budget = speed * DT;
      const x0 = p.pos[0];
      const z0 = p.pos[2];
      for (let guard = 0; guard < 3 && budget > 0; guard++) {
        const w = p.path[p.wp];
        const dx = w[0] - p.pos[0];
        const dz = w[1] - p.pos[2];
        const d = Math.hypot(dx, dz);
        if (d <= budget) {
          p.pos[0] = w[0];
          p.pos[2] = w[1];
          budget -= d;
          this.nextWaypoint(p);
        } else {
          p.pos[0] += (dx / d) * budget;
          p.pos[2] += (dz / d) * budget;
          budget = 0;
        }
      }
      vx = (p.pos[0] - x0) / DT;
      vz = (p.pos[2] - z0) / DT;
      const w = p.path[p.wp];
      const dx = w[0] - p.pos[0];
      const dz = w[1] - p.pos[2];
      if (Math.hypot(dx, dz) > 0.05) p.yaw = turnToward(p.yaw, yawOf(dx, dz), TURN_RATE * DT);
      p.pitch = approach(p.pitch, 0, PITCH_RATE * DT);
    }

    if (p.onGround) {
      p.nextJump -= DT;
      if (p.nextJump <= 0 && !p.aiming && !holding && !p.targeted && p.crouchTarget === 0) {
        p.vy = JUMP_SPEED;
        p.onGround = false;
        p.nextJump = this.range(4, 10);
      }
    }
    if (!p.onGround) {
      p.vy -= GRAVITY * DT;
      p.pos[1] += p.vy * DT;
      if (p.pos[1] <= 0) {
        p.pos[1] = 0;
        p.vy = 0;
        p.onGround = true;
        this.sounds.push({ kind: "landing", source: p.slot, pos: p.pos.map(round3) });
      }
    }
    p.vel = [vx, p.vy, vz];

    if (p.onGround && Math.hypot(vx, vz) > WALK_SPEED) {
      p.stepTimer += DT;
      if (p.stepTimer >= STEP_INTERVAL) {
        p.stepTimer -= STEP_INTERVAL;
        this.sounds.push({ kind: "footstep", source: p.slot, pos: p.pos.map(round3) });
      }
    } else {
      p.stepTimer = 0;
    }
  }

  nextWaypoint(p) {
    p.wp++;
    if (p.wp < p.path.length) return;
    // At the end of a route: take a random route back the other way.
    p.forward = !p.forward;
    const route = this.pick(this.routes[p.team]);
    p.path = p.forward ? route : [...route].reverse();
    p.wp = 0;
  }

  // ---- shooting ----

  eye(p) {
    return [p.pos[0], p.pos[1] + bodySizes(BODY, p.crouch).eye, p.pos[2]];
  }

  chest(p) {
    const s = bodySizes(BODY, p.crouch);
    return [p.pos[0], p.pos[1] + (s.legsTop + s.bodyTop) / 2, p.pos[2]];
  }

  canSee(from, to) {
    const d = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
    const len = Math.hypot(d[0], d[1], d[2]);
    if (len > MAX_RANGE || len < MIN_RANGE) return false;
    return rayDistance(from, d.map((v) => v / len)) >= len;
  }

  updateBurst() {
    if (!this.burst) {
      this.nextBurst -= DT;
      if (this.nextBurst <= 0) this.startBurst();
      return;
    }
    const b = this.burst;
    const s = this.players[b.shooter];
    const t = this.players[b.target];
    const eye = this.eye(s);
    const chest = this.chest(t);
    const dx = chest[0] - eye[0];
    const dz = chest[2] - eye[2];
    if (!s.alive || !t.alive || Math.hypot(dx, dz) < CLOSE_RANGE) {
      this.endBurst();
      return;
    }
    // Face the target; the bot pulls against its own recoil so its shots stay on target.
    const aimYaw = yawOf(dx, dz) - s.recoilYaw;
    const aimPitch = Math.atan2(chest[1] - eye[1], Math.hypot(dx, dz)) - s.recoilPitch;
    s.yaw = turnToward(s.yaw, aimYaw, AIM_TURN_RATE * DT);
    s.pitch = approach(s.pitch, aimPitch, AIM_TURN_RATE * DT);

    b.aimLeft -= DT;
    if (b.aimLeft > 0) return;
    b.fireTimer -= DT;
    if (b.fireTimer <= 0 && b.shotsLeft > 0 && s.ammo > 0 && s.reloadLeft === 0) {
      this.fire(s, t);
      b.shotsLeft--;
      b.fireTimer += FIRE_INTERVAL;
    }
    if (b.shotsLeft === 0 || s.ammo === 0) this.endBurst();
  }

  startBurst() {
    const pairs = [];
    for (const s of this.players) {
      if (!s.alive || !s.onGround || s.reloadLeft > 0 || s.ammo === 0) continue;
      for (const t of this.players) {
        if (t.team === s.team || !t.alive || !t.onGround) continue;
        if (this.canSee(this.eye(s), this.chest(t))) pairs.push([s, t]);
      }
    }
    if (pairs.length === 0) {
      this.nextBurst = 0.2;
      return;
    }
    const [s, t] = this.pick(pairs);
    this.burst = {
      shooter: s.slot,
      target: t.slot,
      shotsLeft: 4 + Math.floor(this.rand() * 6),
      aimLeft: AIM_TIME,
      fireTimer: 0,
    };
    s.aiming = true;
    t.targeted = true;
  }

  endBurst() {
    const b = this.burst;
    if (!b) return;
    const s = this.players[b.shooter];
    s.aiming = false;
    s.holdLeft = HOLD_TIME;
    this.players[b.target].targeted = false;
    if (s.alive && s.ammo < 10 && s.reloadLeft === 0) s.reloadLeft = RULES.reload_time;
    this.burst = null;
    this.nextBurst = this.range(0.4, 1.2);
  }

  hitChance(team) {
    if (this.plan.favored === -1) return 0;
    return this.plan.favored === team ? FAVORED_HIT : UNFAVORED_HIT;
  }

  fire(s, t) {
    const eye = this.eye(s);
    let zone = ZONE_NONE;
    if (this.chance(this.hitChance(s.team))) {
      const r = this.rand();
      zone = r < 0.2 ? ZONE_HEAD : r < 0.8 ? ZONE_BODY : ZONE_LEGS;
    }
    const aim = zone !== ZONE_NONE ? this.zonePoint(t, zone, eye) : this.missPoint(t, eye);
    const d = [aim[0] - eye[0], aim[1] - eye[1], aim[2] - eye[2]];
    const len = Math.hypot(d[0], d[1], d[2]);
    const dir = d.map((v) => v / len);
    const wall = rayDistance(eye, dir);
    let to;
    let target = -1;
    if (zone !== ZONE_NONE && wall >= len) {
      to = aim;
      target = t.slot;
    } else {
      zone = ZONE_NONE;
      const reach = Number.isFinite(wall) ? wall : 60;
      to = eye.map((v, k) => v + dir[k] * reach);
    }
    this.events.push({ e: "shot", actor: s.slot, from: eye.map(round3), to: to.map(round3), target, zone });
    this.sounds.push({ kind: "gunshot", source: s.slot, pos: s.pos.map(round3) });
    if (target >= 0) this.hits.push({ actor: s.slot, target, zone });

    s.ammo--;
    s.heat += 1;
    s.sinceShot = 0;
    if (s.heat > 6) {
      if (this.chance(0.25)) s.recoilDir = -s.recoilDir;
      s.recoilYaw = Math.max(-3 * DEG, Math.min(3 * DEG, s.recoilYaw + s.recoilDir * DEG));
    }
    if (s.ammo === 0) s.reloadLeft = RULES.reload_time;
  }

  /** A point on the surface of a hitbox zone, on the side facing the shooter's eye. */
  zonePoint(t, zone, eye) {
    const s = bodySizes(BODY, t.crouch);
    let ux = eye[0] - t.pos[0];
    let uz = eye[2] - t.pos[2];
    const ul = Math.hypot(ux, uz) || 1;
    ux /= ul;
    uz /= ul;
    let y;
    let r;
    if (zone === ZONE_HEAD) {
      y = s.headY;
      r = s.headRadius * 0.9;
    } else if (zone === ZONE_BODY) {
      y = this.range(s.legsTop + 0.08, s.bodyTop - 0.06);
      r = s.bodyRadius;
    } else {
      y = this.range(0.15, s.legsTop - 0.06);
      r = s.legsRadius;
    }
    return [t.pos[0] + ux * r, t.pos[1] + y, t.pos[2] + uz * r];
  }

  /**
   * A point beside the target, a few degrees off and always clear of its body, so the
   * shot flies past it to a wall behind.
   */
  missPoint(t, eye) {
    const c = this.chest(t);
    let px = -(c[2] - eye[2]);
    let pz = c[0] - eye[0];
    const pl = Math.hypot(px, pz) || 1;
    px /= pl;
    pz /= pl;
    const offset = Math.max(BODY.body_radius + 0.15, pl * Math.tan(this.range(MISS_ANGLE[0], MISS_ANGLE[1])));
    const side = (this.chance(0.5) ? 1 : -1) * offset;
    return [c[0] + px * side, c[1] + this.range(-0.3, 0.5), c[2] + pz * side];
  }

  applyHits() {
    for (const h of this.hits) {
      const t = this.players[h.target];
      const damage = h.damage ?? DAMAGE[h.zone];
      this.events.push({ e: "hit", actor: h.actor, target: h.target, zone: h.zone, damage });
      if (!t.alive) continue;
      const absorbed = Math.min(t.armor, ARMOR_SHARE * damage);
      t.armor -= absorbed;
      t.health -= damage - absorbed;
      if (t.health <= 0) {
        t.health = 0;
        t.alive = false;
        t.vel = [0, 0, 0];
        t.vy = 0;
        this.events.push({ e: "kill", actor: h.actor, target: h.target, zone: h.zone });
      }
    }
  }

  updateWeapon(p) {
    if (p.reloadLeft > 0 && p.alive) {
      p.reloadLeft = Math.max(0, p.reloadLeft - DT);
      if (p.reloadLeft === 0) p.ammo = RULES.magazine;
    }
    p.sinceShot += DT;
    if (p.sinceShot > HEAT_HOLD) p.heat = Math.max(0, p.heat - HEAT_DECAY * DT);
    const i = Math.min(Math.floor(p.heat), RECOIL_PITCH_DEG.length - 1);
    const j = Math.min(i + 1, RECOIL_PITCH_DEG.length - 1);
    const f = p.heat - Math.floor(p.heat);
    p.recoilPitch = (RECOIL_PITCH_DEG[i] + (RECOIL_PITCH_DEG[j] - RECOIL_PITCH_DEG[i]) * f) * DEG;
    if (p.heat < 6) p.recoilYaw *= Math.max(0, 1 - 20 * DT);
  }
}

// ---- the objective variant ----

// The objective mock's rules: the elimination mock's with the objective on. The fuse is shorter than the real 25 s,
// so a detonation does not keep the viewer waiting.
const OBJECTIVE_RULES = { objective: 1, plant_time: 3, defuse_time: 5, defuse_checkpoint: 0.5, fuse_time: 15, use_radius: 1.5 };
const PLANT_TICKS = Math.round(OBJECTIVE_RULES.plant_time * TICK_RATE);
const DEFUSE_TICKS = Math.round(OBJECTIVE_RULES.defuse_time * TICK_RATE);
const CHECKPOINT_TICKS = Math.round(OBJECTIVE_RULES.defuse_checkpoint * DEFUSE_TICKS);

// Where the scripted players go, as [x, z]: the attackers run down the east lane onto the site, the defenders hold
// near their spawn, one by the site and one farther west.
const LANE = [[13.75, 11], [13.75, -6]];
const PLANT_SPOT = [8, -12];
const PLANTER_PATH = [...LANE, [10.5, -10.5], PLANT_SPOT];
const COVER_PATH = [...LANE, [11.5, -10]];
const AFTER_PLANT = [11, -13.5];
const ANCHOR = [2.5, -11]; // the defender by the site
const BACK = [-7, -11.5]; // the defender farther away
const PEEK = [-1, -11];
const DEFUSE_SPOTS = [[7, -11.5], [7.2, -12.6]]; // within use_radius of PLANT_SPOT
const HOLD_LANE = [12, -12.5]; // a defender watching the lane's exit

// The script's points for a round at MOCK_SITE (north-east), with where the defenders face (watch*), and `east`
// (1): the side the second defender comes out toward. A round at the two-site mock's other site (north-west) uses
// them mirrored, x to -x (WEST_POINTS).
const EAST_POINTS = {
  planterPath: PLANTER_PATH, coverPath: COVER_PATH, afterPlant: AFTER_PLANT, anchor: ANCHOR, back: BACK, peek: PEEK,
  defuseSpots: DEFUSE_SPOTS, holdLane: HOLD_LANE, laneWatch: [13.75, -4], backWatch: [4, -11], siteWatch: [10, -11],
  east: 1,
};

/** A point [x, z], or a list of them, mirrored east to west. */
function mirrored(points) {
  return Array.isArray(points[0]) ? points.map(mirrored) : [-points[0], points[1]];
}

const WEST_POINTS = Object.fromEntries(Object.entries(EAST_POINTS).map(([k, v]) => [k, k === "east" ? -1 : mirrored(v)]));

// What the rounds show, in turn: a plant, a defuse cut short past the checkpoint, then the other defender wins the
// site back and defuses; the attackers caught in the lane; the same as the first until the cut-short defuse, then
// the fuse runs out; the same again, but the other defender falls too. As sides change every round, the winners
// change too and the first match goes to five rounds.
const PLANS = ["defused", "eliminated", "detonated", "wiped"];

function inMockSite(pos, site = MOCK_SITE) {
  return pos[0] >= site.min[0] && pos[0] <= site.max[0] && pos[2] >= site.min[1] && pos[2] <= site.max[1];
}

/**
 * The mock game in the objective mode: the same map with a site (mockmap.js MOCK_SITE), sides that change every
 * round (the attackers start in the south), and scripted rounds instead of random fights, so that every round shows
 * a plant, a half defuse and how a round ends (PLANS). Its snaps carry the objective field as the server's do.
 */
export class MockObjectiveGame extends MockGame {
  /** Two a side only: the scripts move four players. */
  constructor(seed = 1, { teamSize = 2 } = {}) {
    if (teamSize !== 2) throw new RangeError(`the objective mock plays 2v2 only, not ${teamSize} a side`);
    super(seed);
  }

  hello() {
    const h = super.hello();
    h.map.site = { min: [...MOCK_SITE.min], max: [...MOCK_SITE.max] };
    Object.assign(h.rules, OBJECTIVE_RULES);
    return h;
  }

  startMatch() {
    super.startMatch();
    this.firstAttacker = this.chance(0.5) ? 1 : 0;
    this.roundsPlayed ??= 0;
  }

  startRound() {
    this.attacker = (this.firstAttacker + this.roundInMatch) & 1;
    this.planted = false;
    this.device = null;
    this.half = false;
    this.useTicks = [0, 0, 0, 0];
    this.forceHit = false;
    super.startRound();
    this.script(PLANS[this.roundsPlayed++ % PLANS.length]);
  }

  spawnSide(team) {
    return team === this.attacker ? 0 : 1;
  }

  snapMessage() {
    const snap = super.snapMessage();
    const full = this.planted ? DEFUSE_TICKS : PLANT_TICKS;
    snap.objective = {
      attacker: this.attacker,
      planted: this.planted,
      device: this.planted ? [...this.device] : null,
      half: this.half,
      use: this.useTicks.map((t) => round4(Math.min(1, t / full))),
    };
    return snap;
  }

  // ---- the round's script ----

  /** Where this round's script goes (EAST_POINTS: at MOCK_SITE). */
  sitePoints() {
    return EAST_POINTS;
  }

  /** Whether a position stands on a site, where a plant counts (edges included). */
  standsOnSite(pos) {
    return inMockSite(pos);
  }

  /** Gives each player its tasks for the round, run in order: go, face, wait, until, use, shoot. */
  script(plan) {
    const att = this.attacker;
    const def = 1 - att;
    const [a1, a2] = [this.players[att * 2], this.players[att * 2 + 1]];
    const [d1, d2] = [this.players[def * 2], this.players[def * 2 + 1]];
    for (const p of this.players) {
      Object.assign(p, { tasks: [], using: false, arrived: true, path: [[p.pos[0], p.pos[2]]], wp: 0, faceAt: null });
    }
    const at = this.sitePoints();
    const planted = () => this.planted;
    if (plan === "eliminated") {
      a1.tasks = [{ go: at.planterPath }];
      a2.tasks = [{ wait: 0.9 }, { go: at.planterPath }];
      d1.tasks = [{ go: [at.holdLane] }, { face: at.laneWatch }, { until: () => a1.pos[2] < -2.5 }, { shoot: a1.slot, misses: 1 },
        { until: () => !a2.alive || a2.pos[2] < -2.5 }, { shoot: a2.slot, misses: 1 }];
      d2.tasks = [{ go: [at.back] }, { face: at.backWatch }];
      return;
    }
    const cutShort = () => this.useTicks[d1.slot] >= 0.7 * DEFUSE_TICKS;
    a1.tasks = [{ go: at.planterPath }, { use: true }, { go: [at.afterPlant] }, { face: at.anchor }];
    a2.tasks = [{ wait: 0.8 }, { go: at.coverPath }, { face: at.anchor }, { until: cutShort }, { shoot: d1.slot, misses: 1 }];
    d1.tasks = [{ go: [at.anchor] }, { face: at.siteWatch }, { until: planted }, { wait: 0.8 }, { go: [at.defuseSpots[0]] },
      { use: true }];
    const holdBack = [{ go: [at.back] }, { face: at.backWatch }, { until: () => !d1.alive }];
    if (plan === "defused") {
      d2.tasks = [...holdBack, { wait: 0.5 }, { go: [at.peek] }, { shoot: a2.slot, misses: 2 }, { shoot: a1.slot, misses: 1 },
        { go: [at.defuseSpots[1]] }, { use: true }];
    } else if (plan === "detonated") {
      d2.tasks = [...holdBack, { wait: 2 }, { go: [at.peek] }, { shoot: a2.slot, misses: 5, kill: false }, { go: [at.back] },
        { face: at.backWatch }];
    } else { // wiped: the second defender comes out (toward the site) and falls too
      d2.tasks = [...holdBack, { wait: 0.5 }, { go: [at.peek] }, { shoot: a2.slot, misses: 12, kill: false }];
      a2.tasks.push({ until: () => d2.arrived && at.east * d2.pos[0] > at.east * at.peek[0] - 0.5 }, { shoot: d2.slot, misses: 1 });
    }
  }

  /** Runs the scripts (in place of the elimination mock's random bursts). */
  updateBurst() {
    for (const p of this.players) {
      while (p.alive && p.tasks.length > 0 && this.runTask(p, p.tasks[0])) p.tasks.shift();
    }
  }

  /** One tick of a task; true when it is done (the next one starts on the same tick). */
  runTask(p, t) {
    if (t.go) {
      if (!t.started) {
        t.started = true;
        p.path = t.go.map(([x, z]) => [x, z]);
        p.wp = 0;
        p.arrived = false;
        p.faceAt = null;
      }
      return p.arrived;
    }
    if (t.face) {
      p.faceAt = t.face;
      return true;
    }
    if (t.wait !== undefined) {
      t.left = (t.left ?? t.wait) - DT;
      return t.left <= 0;
    }
    if (t.until) return t.until();
    if (t.use) {
      if (!t.started) {
        if (!p.onGround) return false;
        t.started = true;
        p.using = true;
        return false;
      }
      if (this.useTicks[p.slot] > 0) return false;
      p.using = false; // done: planted or defused, or it stopped counting
      return true;
    }
    return this.shootStep(p, t);
  }

  /** A burst at a target: `misses` misses, then hits until it is dead (unless kill is false). */
  shootStep(p, t) {
    const target = this.players[t.shoot];
    const done = !target.alive || (t.kill === false && (t.fired ?? 0) >= t.misses);
    if (done) {
      p.aiming = false;
      p.holdLeft = HOLD_TIME;
      target.targeted = false;
      return true;
    }
    if (!t.started) {
      Object.assign(t, { started: true, aimLeft: AIM_TIME, fireTimer: 0, fired: 0 });
      p.aiming = true;
      target.targeted = true;
    }
    const eye = this.eye(p);
    const chest = this.chest(target);
    const dx = chest[0] - eye[0];
    const dz = chest[2] - eye[2];
    p.yaw = turnToward(p.yaw, yawOf(dx, dz) - p.recoilYaw, AIM_TURN_RATE * DT);
    p.pitch = approach(p.pitch, Math.atan2(chest[1] - eye[1], Math.hypot(dx, dz)) - p.recoilPitch, AIM_TURN_RATE * DT);
    t.aimLeft -= DT;
    if (t.aimLeft > 0) return false;
    t.fireTimer -= DT;
    if (t.fireTimer <= 0 && p.ammo > 0 && p.reloadLeft === 0) {
      this.forceHit = t.fired >= t.misses;
      this.fire(p, target);
      this.forceHit = false;
      t.fired++;
      t.fireTimer += FIRE_INTERVAL;
      // A wall in the way would make every shot miss: past a full burst the target falls anyway.
      if (t.fired > t.misses + 10) this.hits.push({ actor: p.slot, target: target.slot, zone: ZONE_HEAD });
    }
    return false;
  }

  hitChance() {
    return this.forceHit ? 1 : 0;
  }

  /** A route's end is where a scripted player stops (the elimination mock turns back instead). */
  nextWaypoint(p) {
    if (p.wp < p.path.length - 1) p.wp++;
    else p.arrived = true;
  }

  movePlayer(p) {
    if (p.using) p.holdLeft = Math.max(p.holdLeft, 1.5 * DT); // planting and defusing hold the player still
    super.movePlayer(p);
    if (p.arrived && p.faceAt && !p.aiming) {
      p.yaw = turnToward(p.yaw, yawOf(p.faceAt[0] - p.pos[0], p.faceAt[1] - p.pos[2]), TURN_RATE * DT);
    }
  }

  // ---- the rules ----

  /** Planting and defusing, then the round's end by elimination (or by the defuse). */
  checkElimination() {
    this.updateUse();
    if (this.phase !== PHASE_LIVE) return;
    const alive = [0, 0];
    for (const p of this.players) if (p.alive) alive[p.team]++;
    const att = this.attacker;
    if (!this.planted && alive[att] === 0) this.endRound(1 - att, "elimination");
    else if (alive[1 - att] === 0) this.endRound(att, "elimination");
  }

  updateUse() {
    for (const p of this.players) {
      const attacking = p.team === this.attacker;
      const counts = p.alive && p.onGround && p.using && (attacking
        ? !this.planted && this.standsOnSite(p.pos)
        : this.planted && Math.hypot(p.pos[0] - this.device[0], p.pos[2] - this.device[2]) <= OBJECTIVE_RULES.use_radius);
      const i = p.slot;
      if (!counts) this.useTicks[i] = 0;
      else if (attacking) this.useTicks[i]++;
      else {
        this.useTicks[i] = Math.max(this.useTicks[i], this.half ? CHECKPOINT_TICKS : 0) + 1;
        if (CHECKPOINT_TICKS > 0 && this.useTicks[i] >= CHECKPOINT_TICKS) this.half = true;
      }
    }
    const planter = this.players.find((p) => p.team === this.attacker && !this.planted && this.useTicks[p.slot] >= PLANT_TICKS);
    if (planter) {
      this.planted = true;
      this.device = planter.pos.map(round3);
      this.useTicks.fill(0);
      this.phaseLeft = OBJECTIVE_RULES.fuse_time + DT; // the tick's own DT is taken off below, as for the round
      this.events.push({ e: "plant", actor: planter.slot, pos: [...this.device] });
    }
    const defuser = this.players.find((p) => p.team !== this.attacker && this.planted && this.useTicks[p.slot] >= DEFUSE_TICKS);
    if (defuser) {
      this.events.push({ e: "defuse", actor: defuser.slot, pos: [...this.device] });
      this.endRound(1 - this.attacker, "defuse");
    }
  }

  /** The time to plant ran out (the defenders win) or the fuse did (the device detonates). */
  clockOut() {
    if (this.planted) this.endRound(this.attacker, "detonation");
    else this.endRound(1 - this.attacker, "clock");
  }
}

/**
 * The objective mock on the map with two sites (mockmap.js MOCK_SITES, ?mock=objective2): the hello's map.site is
 * null and map.sites gives both, as the server's does. Each round plays one of the same scripts at site 0 (north-east,
 * as MockObjectiveGame) or at site 1 (north-west, the same moves mirrored): rounds 1 to 4 at sites 0, 1, 0, 1,
 * rounds 5 to 8 at 1, 0, 1, 0, and so on, so every plan is played at both. A plant counts on either site.
 */
export class MockTwoSiteGame extends MockObjectiveGame {
  hello() {
    const h = super.hello();
    h.map.site = null;
    h.map.sites = MOCK_SITES.map((s) => ({ min: [...s.min], max: [...s.max] }));
    return h;
  }

  startRound() {
    const n = this.roundsPlayed; // set by startMatch, counted by MockObjectiveGame.startRound
    this.roundSite = (n + Math.floor(n / PLANS.length)) % 2;
    super.startRound();
  }

  sitePoints() {
    return this.roundSite === 1 ? WEST_POINTS : EAST_POINTS;
  }

  standsOnSite(pos) {
    return MOCK_SITES.some((site) => inMockSite(pos, site));
  }
}

// ---- the smoke and the flash ----

// The abilities mock's rule: the design's numbers (abilities.js DEFAULT_ABILITIES), in ticks where they are times.
const AB = DEFAULT_ABILITIES;
// The second flash rule (?mock=abilities2, MockAbilities2Game): data/config/objective_abilities2.json's two numbers and
// the flash distances its hello offers.
export const FLASH_RULE2 = { flash_team_safe: 1, flash_place_range: 5, flash_place_dist: [5] };
const AB2 = { ...AB, ...FLASH_RULE2 };
// The third flash rule (?mock=abilities3, MockAbilities3Game): data/config/objective_abilities3.json's, the second's
// with a flash live 2 s, blinding whoever it catches until it ends, and shot out by one shot passing within 0.2 m.
export const FLASH_RULE3 = { flash_live: 2, flash_blind_mode: 1, flash_hits: 1, flash_hit_radius: 0.2 };
const AB3 = { ...AB2, ...FLASH_RULE3 };
const SHOT_REACTION_TICKS = 16; // the third rule's scripted shot: this far into a flash's wind-up (0.25 s)
const abTicks = (seconds) => Math.round(seconds * TICK_RATE);
const SMOKE_DELAY_TICKS = abTicks(AB.smoke_delay);
const SMOKE_TIME_TICKS = abTicks(AB.smoke_time);
const FLASH_WINDUP_TICKS = abTicks(AB.flash_windup);
const FLASH_LIVE_TICKS = abTicks(AB.flash_live);
const FLASH_BLIND_TICKS = abTicks(AB.flash_blind);
const PLACE_BUSY_TICKS = abTicks(AB.place_busy);
const HALF_FOV = (RULES.hfov_deg / 2) * DEG;

// Where the abilities mock's players place, by name in its points (EAST_POINTS, mirrored for the other site): the
// first attacker stops short of the lane's end (laneStop) and flashes over the site, then turns his back on it until
// it is spent; the second attacker waits at the lane's start meanwhile and smokes far toward the anchor; the first
// defender smokes the lane's exit from the anchor as the round starts.
const ABILITY_POINTS = {
  laneStop: [13.75, -4.5], flashAt: [8, -11], turnAway: [13.75, 4], laneStart: [13.75, 11],
  outAt: [13.75, -14.5], // the third rule's every other round: a flash a defender sees in its wind-up (MockAbilities3Game)
};
const WEST_ABILITY_POINTS = Object.fromEntries(Object.entries(ABILITY_POINTS).map(([k, v]) => [k, mirrored(v)]));

/** Whether a formed cloud stands between two points (a vertical column of smoke_radius over the whole height). */
function cloudBetween(clouds, a, b) {
  for (const c of clouds) {
    const ex = b[0] - a[0];
    const ez = b[2] - a[2];
    const len2 = ex * ex + ez * ez;
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((c.pos[0] - a[0]) * ex + (c.pos[2] - a[2]) * ez) / len2)) : 0;
    if (Math.hypot(a[0] + t * ex - c.pos[0], a[2] + t * ez - c.pos[2]) < AB.smoke_radius) return true;
  }
  return false;
}

/**
 * The objective mock with the smoke and the flash on (?mock=abilities): the hello has `abilities` (the design's
 * numbers) and every snap the players' charges and blind and busy seconds and the clouds and flashes in play, with
 * the smoke, flash and blind events, as the server's do. The same scripted rounds (MockObjectiveGame), with places
 * added: the first attacker flashes the site from the lane and turns away, the second attacker smokes toward the
 * anchor, the first defender smokes the lane's exit. Each place lands where the core would put it (abilities.js
 * smokePoint and flashPoint on the mock map); a live flash blinds each alive player who has it within flash_range,
 * in view and with no box or formed cloud in the way, the placer and his team included. The abilities' clock runs
 * only on live ticks, as the core's. 2v2 only.
 */
export class MockAbilitiesGame extends MockObjectiveGame {
  /** Whether it plays the second flash rule (MockAbilities2Game); a getter, so it holds in the base's constructor. */
  get flashRule2() {
    return false;
  }

  /** Whether it plays the third flash rule (MockAbilities3Game, with the second's two numbers too). */
  get flashRule3() {
    return false;
  }

  /** A flash's live ticks: flash_live's (2 s under the third flash rule). */
  get flashLiveTicks() {
    return this.flashRule3 ? abTicks(AB3.flash_live) : FLASH_LIVE_TICKS;
  }

  hello() {
    const h = super.hello();
    h.abilities = { ...AB, place_dist: [...AB.place_dist] };
    if (this.flashRule2) Object.assign(h.abilities, { ...FLASH_RULE2, flash_place_dist: [...FLASH_RULE2.flash_place_dist] });
    if (this.flashRule3) Object.assign(h.abilities, FLASH_RULE3);
    return h;
  }

  startRound() {
    this.roundsStarted = (this.roundsStarted ?? 0) + 1;
    this.abilityTick = 0; // live ticks this round
    this.kits = this.players.map(() => [AB.kit_smokes, AB.kit_flashes]);
    this.blindUntil = this.players.map(() => 0);
    this.busyUntil = this.players.map(() => 0);
    this.smokes = []; // {slot, owner, team, pos, placed}
    this.flashes = []; // {slot, owner, team, pos, placed, blinded: Set}
    super.startRound();
  }

  script(plan) {
    super.script(plan);
    const att = this.attacker;
    const def = 1 - att;
    const [a1, a2] = [this.players[att * 2], this.players[att * 2 + 1]];
    const d1 = this.players[def * 2];
    const at = this.sitePoints();
    const ab = at === EAST_POINTS ? ABILITY_POINTS : WEST_ABILITY_POINTS;
    const flashSpent = () => this.flashes.some((f) => f.owner === a1.slot && this.flashPhase(f) === "spent") || !a1.alive;
    // a1: down the lane to laneStop, flash, back to the site until it is spent, then on (the rest of its path).
    const path = at.planterPath;
    if (this.flashRule2) {
      // The second rule: his own flash cannot blind him: he flashes 5 m toward the site and goes straight on. Under
      // the third, every other round (the first, third, ...) toward the anchor instead, where a defender sees it in
      // its wind-up and shoots it out (shootScripted).
      const toward = this.flashRule3 && this.roundsStarted % 2 === 1 ? ab.outAt : ab.flashAt;
      a1.tasks.splice(0, 1, { go: [path[0], ab.laneStop] }, { place: "flash", at: toward, dist: 5 }, { go: path.slice(1) });
    } else {
      a1.tasks.splice(0, 1,
        { go: [path[0], ab.laneStop] }, { place: "flash", at: ab.flashAt, dist: 10 }, { face: ab.turnAway }, { until: flashSpent },
        { go: path.slice(1) });
    }
    // a2: to the lane's start (after its wait), smoke toward the anchor at the farthest distance, on once a1's flash is spent.
    const go = a2.tasks.findIndex((t) => t.go);
    const rest = a2.tasks[go].go;
    a2.tasks.splice(go, 1, { go: [ab.laneStart] }, { place: "smoke", at: at.anchor, dist: 20 }, { until: flashSpent }, { go: rest.slice(1) });
    // d1: from the anchor, smoke the lane's exit (not when it holds the lane to shoot down it: "eliminated").
    if (plan !== "eliminated") d1.tasks.splice(1, 0, { place: "smoke", at: at.planterPath[1], dist: 10 });
  }

  runTask(p, t) {
    if (!t.place) return super.runTask(p, t);
    // Turn toward the point, then place on the yaw, as a person does: the core decides where it lands.
    const want = yawOf(t.at[0] - p.pos[0], t.at[1] - p.pos[2]);
    p.yaw = turnToward(p.yaw, want, TURN_RATE * DT);
    if (Math.abs(wrapAngle(want - p.yaw)) > 1e-3 || !p.onGround) return false;
    this.place(p, t.place, t.dist);
    return true;
  }

  /** A player places a smoke or a flash `dist` metres ahead, if it has one left and is not busy from its last place. */
  place(p, kind, dist) {
    const k = kind === "smoke" ? 0 : 1;
    if (this.kits[p.slot][k] <= 0 || this.abilityTick < this.busyUntil[p.slot]) return;
    this.kits[p.slot][k]--;
    this.busyUntil[p.slot] = this.abilityTick + PLACE_BUSY_TICKS;
    const feet = p.pos.map(round3);
    if (kind === "smoke") {
      const pos = smokePoint(MOCK_MAP, feet, p.yaw, dist, AB).map(round3);
      const slot = this.smokes.length;
      this.smokes.push({ slot, owner: p.slot, team: p.team, pos, placed: this.abilityTick });
      this.events.push({ e: "smoke", actor: p.slot, pos: [...pos], slot });
    } else {
      const pos = flashPoint(MOCK_MAP, feet, p.yaw, dist, this.flashRule2 ? AB2 : AB).map(round3);
      const slot = this.flashes.length;
      this.flashes.push({ slot, owner: p.slot, team: p.team, pos, placed: this.abilityTick, blinded: new Set() });
      this.events.push({ e: "flash", actor: p.slot, pos: [...pos], from: feet, slot });
    }
  }

  /** The abilities' clock runs on live ticks only (this runs the scripts, which may place). */
  updateBurst() {
    this.abilityTick++;
    super.updateBurst();
  }

  /** A flash's phase on this live tick: "windup", "live" or "spent" (past its live time, or shot out). */
  flashPhase(f) {
    const age = this.abilityTick - f.placed;
    if (f.out !== undefined && this.abilityTick >= f.out) return "spent";
    if (age < FLASH_WINDUP_TICKS) return "windup";
    return age < FLASH_WINDUP_TICKS + this.flashLiveTicks ? "live" : "spent";
  }

  /**
   * The third flash rule: a shot from `from` to `to` (its line up to where it stopped) shoots out each flash in its
   * wind-up or live whose point it passes within flash_hit_radius (flash_hits 1), as the core's shoot_flashes: the
   * event "flash_out", and those it caught see again on this tick unless another live flash caught them.
   */
  shootFlashes(shooter, from, to) {
    if (!this.flashRule3) return;
    const line = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
    const len2 = line[0] * line[0] + line[1] * line[1] + line[2] * line[2];
    for (const f of this.flashes) {
      if (this.flashPhase(f) === "spent") continue;
      const t = len2 > 0 ? Math.max(0, Math.min(1, ((f.pos[0] - from[0]) * line[0] + (f.pos[1] - from[1]) * line[1] + (f.pos[2] - from[2]) * line[2]) / len2)) : 0;
      const near = [from[0] + t * line[0] - f.pos[0], from[1] + t * line[1] - f.pos[1], from[2] + t * line[2] - f.pos[2]];
      if (Math.hypot(near[0], near[1], near[2]) > AB3.flash_hit_radius) continue;
      f.out = this.abilityTick;
      this.events.push({ e: "flash_out", actor: shooter.slot, target: f.owner, pos: [...f.pos], from: from.map(round3), slot: f.slot });
      for (const slot of f.blinded) {
        const others = this.flashes.filter((g) => g !== f && g.blinded.has(slot) && this.flashPhase(g) === "live");
        this.blindUntil[slot] = Math.max(this.abilityTick, ...others.map((g) => g.placed + FLASH_WINDUP_TICKS + this.flashLiveTicks));
      }
    }
  }

  fire(s, t) {
    const before = this.events.length;
    super.fire(s, t);
    const shot = this.events.slice(before).find((e) => e.e === "shot");
    if (shot) this.shootFlashes(s, shot.from, shot.to);
  }

  formedClouds() {
    return this.smokes.filter((s) => {
      const age = this.abilityTick - s.placed;
      return age >= SMOKE_DELAY_TICKS && age < SMOKE_DELAY_TICKS + SMOKE_TIME_TICKS;
    });
  }

  /** After movement on a live tick: every live flash blinds the alive players who see it, then the round's rules. */
  checkElimination() {
    const clouds = this.formedClouds();
    if (this.flashRule3) this.shootScripted(clouds);
    for (const f of this.flashes) {
      if (this.flashPhase(f) !== "live") continue;
      // The third rule: one it catches is blind until it ends, whatever he looks at.
      const until = this.flashRule3 ? f.placed + FLASH_WINDUP_TICKS + this.flashLiveTicks : this.abilityTick + 1 + FLASH_BLIND_TICKS;
      for (const p of this.players) {
        if (this.flashRule2 && p.team === f.team) continue; // the second rule: never the placer's own team
        if (this.flashRule3 && f.blinded.has(p.slot)) continue;
        if (!p.alive || !this.seesFlash(p, f.pos, clouds)) continue;
        this.blindUntil[p.slot] = Math.max(this.blindUntil[p.slot], until);
        if (!f.blinded.has(p.slot)) {
          f.blinded.add(p.slot);
          this.events.push({ e: "blind", actor: f.owner, target: p.slot, pos: [...f.pos], slot: f.slot });
        }
      }
    }
    super.checkElimination();
  }

  /**
   * The third rule's scripted shot: in every other round (the first, third, ...) the first alive player of the other
   * team with a clear line to an enemy flash SHOT_REACTION_TICKS into its wind-up turns to it and shoots it out, once
   * a round; in the others nobody does, so it goes live and blinds for its 2 s.
   */
  shootScripted(clouds) {
    if (this.roundsStarted % 2 !== 1 || this.shotThisRound === this.roundsStarted) return;
    for (const f of this.flashes) {
      if (this.flashPhase(f) !== "windup" || this.abilityTick - f.placed < SHOT_REACTION_TICKS) continue;
      const p = this.players.find((q) => q.alive && q.team !== f.team && this.seesFlash(q, f.pos, clouds, false));
      if (!p) continue;
      const eye = this.eye(p);
      p.yaw = yawOf(f.pos[0] - eye[0], f.pos[2] - eye[2]);
      const to = f.pos.map((v, k) => round3(eye[k] + (v - eye[k]) * 1.5));
      this.events.push({ e: "shot", actor: p.slot, from: eye.map(round3), to, target: -1, zone: ZONE_NONE });
      this.sounds.push({ kind: "gunshot", source: p.slot, pos: p.pos.map(round3) });
      this.shootFlashes(p, eye, to);
      this.shotThisRound = this.roundsStarted;
      return;
    }
  }

  /** Within flash_range of the eye, inside the view's width (unless inView is false), no box and no formed cloud in
   * the way. */
  seesFlash(p, point, clouds, inView = true) {
    const eye = this.eye(p);
    const d = [point[0] - eye[0], point[1] - eye[1], point[2] - eye[2]];
    const len = Math.hypot(d[0], d[1], d[2]);
    if (len > AB.flash_range) return false;
    if (len > 1e-6) {
      if (inView && Math.abs(wrapAngle(yawOf(d[0], d[2]) - p.yaw)) > HALF_FOV) return false;
      if (rayDistance(eye, d.map((v) => v / len)) < len) return false;
    }
    return !cloudBetween(clouds, eye, point);
  }

  snapMessage() {
    const snap = super.snapMessage();
    const now = this.abilityTick;
    const left = (until) => round4(Math.max(0, until - now) / TICK_RATE);
    snap.abilities = {
      players: this.players.map((p, i) => [this.kits[i][0], this.kits[i][1], p.alive ? left(this.blindUntil[i]) : 0,
        p.alive ? left(this.busyUntil[i]) : 0]),
      smokes: this.smokes.flatMap((s) => {
        const age = now - s.placed;
        if (age >= SMOKE_DELAY_TICKS + SMOKE_TIME_TICKS) return [];
        const formed = age >= SMOKE_DELAY_TICKS;
        const until = s.placed + SMOKE_DELAY_TICKS + (formed ? SMOKE_TIME_TICKS : 0);
        return [{ slot: s.slot, pos: [...s.pos], formed, time_left: left(until), team: s.team }];
      }),
      flashes: this.flashes.flatMap((f) => {
        const phase = this.flashPhase(f);
        if (phase === "spent") return [];
        const live = phase === "live";
        const until = f.placed + FLASH_WINDUP_TICKS + (live ? this.flashLiveTicks : 0);
        return [{ slot: f.slot, pos: [...f.pos], live, time_left: left(until), team: f.team }];
      }),
    };
    return snap;
  }
}

// ---- the rifle, the sidearm and the knife ----

/** The weapons mock's rule: the hello's `weapons` (the server's defaults). */
export const MOCK_WEAPONS = {
  rifle: { speed: RUN_SPEED, draw: 1.0, magazine: RULES.magazine, reload: RULES.reload_time },
  sidearm: { speed: 5.85, draw: 0.75, magazine: 12, reload: 1.75 },
  knife: { speed: 6.9, draw: 0.6, range: 2.0, interval: 0.7 },
};
const SIDEARM_DAMAGE = [0, 78, 26, 22]; // by zone
const SIDEARM_INTERVAL = 0.148;
const KNIFE_DAMAGE = 50;
const KNIFE_BACK_DAMAGE = 150;
const BACK_ANGLE = 60 * DEG; // a knife from within this of straight behind

/**
 * A mock game with the three weapons: its hello has `weapons`, every player of a snap what it holds, every shot and kill
 * its weapon, and there are swings. `Game` is the mock to add them to. A player's `weapon` changes at once, may be used
 * when drawLeft is 0, and a switch ends a reload, as on the server.
 */
function withWeapons(Game) {
  return class extends Game {
    hello() {
      const h = super.hello();
      h.weapons = Object.fromEntries(Object.entries(MOCK_WEAPONS).map(([name, rule]) => [name, { ...rule }]));
      return h;
    }

    placePlayer(p, spawn) {
      super.placePlayer(p, spawn);
      Object.assign(p, { weapon: RIFLE, drawLeft: 0, sidearmAmmo: MOCK_WEAPONS.sidearm.magazine, sinceSwing: 9, next: null });
    }

    runSpeed(p) {
      return MOCK_WEAPONS[WEAPON_NAMES[p.weapon]].speed;
    }

    /** A switch; on the tick of a shot or a swing it waits for the next one, as in the core. */
    take(p, weapon) {
      const used = this.events.some((e) => (e.e === "shot" || e.e === "swing") && e.actor === p.slot);
      p.next = used ? weapon : null;
      if (used || p.weapon === weapon) return;
      p.weapon = weapon;
      p.drawLeft = MOCK_WEAPONS[WEAPON_NAMES[weapon]].draw;
      p.reloadLeft = 0;
    }

    startReload(p) {
      if (p.weapon !== KNIFE && p.reloadLeft === 0) p.reloadLeft = MOCK_WEAPONS[WEAPON_NAMES[p.weapon]].reload;
    }

    /** A shot at a player, with whatever gun is in the hand. */
    fire(s, t) {
      if (s.drawLeft > 0) return;
      const rifleAmmo = s.ammo;
      const hitsBefore = this.hits.length;
      const eventsBefore = this.events.length;
      super.fire(s, t);
      for (const e of this.events.slice(eventsBefore)) if (e.e === "shot") e.weapon = s.weapon;
      if (s.weapon !== SIDEARM) return;
      s.ammo = rifleAmmo;
      s.reloadLeft = 0;
      for (const h of this.hits.slice(hitsBefore)) h.damage = SIDEARM_DAMAGE[h.zone];
      this.spend(s);
    }

    /** One round of the gun in the hand gone; an empty one is loaded again. */
    spend(p) {
      if (p.weapon === SIDEARM) p.sidearmAmmo = Math.max(0, p.sidearmAmmo - 1);
      else p.ammo = Math.max(0, p.ammo - 1);
      if ((p.weapon === SIDEARM ? p.sidearmAmmo : p.ammo) === 0) this.startReload(p);
    }

    /** A shot at a place [x, y, z], up to the first wall. */
    fireAt(p, at) {
      const eye = this.eye(p);
      const dir = normalize([at[0] - eye[0], at[1] - eye[1], at[2] - eye[2]]);
      const reach = Math.min(60, rayDistance(eye, dir));
      const to = eye.map((v, k) => v + dir[k] * reach);
      this.events.push({ e: "shot", actor: p.slot, from: eye.map(round3), to: to.map(round3), target: -1, zone: ZONE_NONE, weapon: p.weapon });
      this.sounds.push({ kind: "gunshot", source: p.slot, pos: p.pos.map(round3) });
      p.heat += 1;
      p.sinceShot = 0;
      this.spend(p);
    }

    /** A swing of the knife along the player's own aim: whom it meets within reach, from behind or not. */
    swing(p) {
      const eye = this.eye(p);
      const cp = Math.cos(p.pitch);
      const dir = [-Math.sin(p.yaw) * cp, Math.sin(p.pitch), -Math.cos(p.yaw) * cp];
      let reach = Math.min(MOCK_WEAPONS.knife.range, rayDistance(eye, dir));
      let target = -1;
      for (const t of this.players) {
        if (t.team === p.team || !t.alive) continue;
        const dx = t.pos[0] - eye[0];
        const dz = t.pos[2] - eye[2];
        const ahead = dx * dir[0] + dz * dir[2];
        if (ahead <= 0 || ahead > reach || Math.abs(dx * dir[2] - dz * dir[0]) > BODY.body_radius) continue;
        reach = ahead - BODY.body_radius * 0.8;
        target = t.slot;
      }
      const t = target >= 0 ? this.players[target] : null;
      const back = t !== null && Math.abs(wrapAngle(yawOf(p.pos[0] - t.pos[0], p.pos[2] - t.pos[2]) - t.yaw)) > Math.PI - BACK_ANGLE;
      const to = eye.map((v, k) => round3(v + dir[k] * reach));
      this.events.push({ e: "swing", actor: p.slot, target, zone: t ? ZONE_BODY : ZONE_NONE, from: eye.map(round3), to, back });
      if (t) this.hits.push({ actor: p.slot, target, zone: ZONE_BODY, damage: back ? KNIFE_BACK_DAMAGE : KNIFE_DAMAGE });
      p.sinceSwing = 0;
    }

    applyHits() {
      super.applyHits();
      const done = new Map(); // what each player struck with on this tick
      for (const e of this.events) if (e.e === "shot" || e.e === "swing") done.set(e.actor, e.weapon ?? KNIFE);
      for (const e of this.events) if (e.e === "kill") e.weapon = done.get(e.actor) ?? this.players[e.actor].weapon;
    }

    updateWeapon(p) {
      if (p.next !== null) this.take(p, p.next);
      const loading = p.reloadLeft > 0 && p.weapon === SIDEARM && p.alive;
      const rifleAmmo = p.ammo;
      super.updateWeapon(p);
      if (loading) {
        p.ammo = rifleAmmo;
        if (p.reloadLeft === 0) p.sidearmAmmo = MOCK_WEAPONS.sidearm.magazine;
      }
      p.sinceSwing += DT;
      if (this.phase !== PHASE_COUNTDOWN && p.drawLeft > 0) p.drawLeft = Math.max(0, p.drawLeft - DT);
    }

    snapMessage() {
      const snap = super.snapMessage();
      snap.players.forEach((out, k) => {
        const p = this.players[k];
        out.weapon = p.weapon;
        out.draw_left = round3(p.drawLeft);
        out.sidearm_ammo = p.sidearmAmmo;
      });
      return snap;
    }
  };
}

const KNIFE_AT = 1.35; // metres from its target at which a scripted knife strikes

/**
 * The weapons mock (?mock=weapons): the second flash rule's mock (MockAbilities2Game) in which everybody runs with the
 * knife and takes a gun out before the fight. The defender who waits far from the site shows the weapons meanwhile:
 * the sidearm fired empty at a wall and loaded again, the knife's two slashes, a reload of the rifle cut short by a
 * switch. In the round that is defused he takes the site back with the sidearm, and the last attacker with the knife,
 * from behind.
 */
export class MockWeaponsGame extends withWeapons(MockAbilitiesGame) {
  get flashRule2() {
    return true;
  }

  script(plan) {
    super.script(plan);
    const att = this.attacker;
    const def = 1 - att;
    const [a1, a2] = [this.players[att * 2], this.players[att * 2 + 1]];
    const [d1, d2] = [this.players[def * 2], this.players[def * 2 + 1]];
    // The attackers and the near defender run with the knife, and take the rifle before their first place, plant or shot.
    for (const p of [a1, a2, d1]) {
      const at = p.tasks.findIndex((t) => t.place || t.use || t.shoot !== undefined || t.face);
      p.tasks.splice(at < 0 ? p.tasks.length : at, 0, { weapon: RIFLE });
      p.tasks.unshift({ weapon: KNIFE });
    }
    // The far defender's display, at his post, facing the wall behind him (x, y, z at 2.5 m or so from it).
    const x = this.sitePoints().back[0];
    const wall = [x, 1.5, -15];
    const near = [x, -14];
    const show = [
      { go: [near] }, { weapon: SIDEARM }, { face: [x, -20] }, { fireAt: wall, shots: MOCK_WEAPONS.sidearm.magazine }, { until: () => d2.reloadLeft === 0 },
      { weapon: KNIFE }, { swings: 3 }, { weapon: RIFLE }, { fireAt: wall, shots: 8 }, { reload: true }, { wait: 1.1 },
      { weapon: SIDEARM }, { until: () => d2.drawLeft === 0 },
    ];
    if (plan === "eliminated") d2.tasks = show;
    else {
      const until = d2.tasks.findIndex((t) => t.until); // "until the near defender is dead": the display stops there
      d2.tasks.splice(until, 0, ...show.map((t) => ({ ...t, unless: () => !d1.alive })), { weapon: SIDEARM });
    }
    if (plan === "defused") { // the second attacker falls to the sidearm; the first is stabbed in the back
      const k = d2.tasks.findIndex((t) => t.shoot === a1.slot);
      d2.tasks.splice(k, 1, { weapon: KNIFE }, { stab: a1.slot });
      a1.tasks.push({ face: [14, -14.5] });
    }
  }

  runTask(p, t) {
    if (t.unless?.()) {
      p.arrived = true;
      p.aiming = false;
      return true;
    }
    if (t.weapon !== undefined) {
      this.take(p, t.weapon);
      return true;
    }
    if (t.reload) {
      this.startReload(p);
      return true;
    }
    if (t.fireAt) return this.fireAtStep(p, t);
    if (t.swings) {
      if (p.drawLeft > 0 || p.sinceSwing < MOCK_WEAPONS.knife.interval) return false;
      this.swing(p);
      t.done = (t.done ?? 0) + 1;
      return t.done >= t.swings;
    }
    if (t.stab !== undefined) return this.stabStep(p, t);
    return super.runTask(p, t);
  }

  fireAtStep(p, t) {
    const eye = this.eye(p);
    const [dx, dy, dz] = t.fireAt.map((v, k) => v - eye[k]);
    p.yaw = turnToward(p.yaw, yawOf(dx, dz), AIM_TURN_RATE * DT);
    p.pitch = approach(p.pitch, Math.atan2(dy, Math.hypot(dx, dz)), PITCH_RATE * DT);
    p.holdLeft = 0.1;
    if (p.drawLeft > 0 || p.reloadLeft > 0 || Math.abs(wrapAngle(yawOf(dx, dz) - p.yaw)) > 0.02) return false;
    t.left = (t.left ?? 0) - DT;
    if (t.left > 0) return false;
    t.left += p.weapon === SIDEARM ? SIDEARM_INTERVAL : FIRE_INTERVAL;
    const wide = 0.12 * Math.sin(5 * (t.fired ?? 0));
    this.fireAt(p, [t.fireAt[0] + wide, t.fireAt[1] + 0.02 * (t.fired ?? 0), t.fireAt[2]]);
    t.fired = (t.fired ?? 0) + 1;
    return t.fired >= t.shots;
  }

  /** Runs up to a player, on the side away from its face, and strikes until it is dead. */
  stabStep(p, t) {
    const target = this.players[t.stab];
    if (!target.alive) {
      p.aiming = false;
      return true;
    }
    const dx = target.pos[0] - p.pos[0];
    const dz = target.pos[2] - p.pos[2];
    if (Math.hypot(dx, dz) > KNIFE_AT) {
      p.aiming = false;
      p.path = [[target.pos[0], target.pos[2]]];
      p.wp = 0;
      p.arrived = false;
      return false;
    }
    p.arrived = true;
    p.aiming = true;
    p.vel = [0, 0, 0];
    p.yaw = turnToward(p.yaw, yawOf(dx, dz), AIM_TURN_RATE * DT);
    if (p.drawLeft === 0 && p.sinceSwing >= MOCK_WEAPONS.knife.interval && Math.abs(wrapAngle(yawOf(dx, dz) - p.yaw)) < 0.05) this.swing(p);
    return false;
  }
}

/**
 * The elimination mock with the three weapons, 1 to 5 a side (?mock=weapons&team=N): players run with the knife while
 * nobody is near and take the rifle or the sidearm for a burst.
 */
export class MockWeaponsFight extends withWeapons(MockGame) {
  startBurst() {
    super.startBurst();
    const b = this.burst;
    if (!b) return;
    const s = this.players[b.shooter];
    if (s.weapon === KNIFE) this.take(s, (this.tick >> 6) % 3 === 0 ? SIDEARM : RIFLE);
    b.aimLeft = Math.max(b.aimLeft, s.drawLeft + 0.05);
  }

  endBurst() {
    const s = this.burst ? this.players[this.burst.shooter] : null;
    super.endBurst();
    if (s?.alive && s.reloadLeft === 0 && s.slot % 2 === 0) this.take(s, KNIFE);
  }
}

// ---- the debug feed ----

const DEBUG_W = 32;
const DEBUG_H = 18;
const DEBUG_CAP = 60;
const BELIEF_LAG = 12; // ticks: the perception delay
const SOUND_MEMORY = 2; // seconds
const BAND_NEAR = 8;
const BAND_MID = 20;

function round4(x) {
  return Math.round(x * 10000) / 10000 || 0;
}

function wrap(a) {
  return a - TAU * Math.floor((a + Math.PI) / TAU);
}

function normalize(v) {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

/** A player's eye for a crouch fraction. */
function eyeOf(p) {
  const s = bodySizes(BODY, p.crouch);
  return [p.pos[0], p.pos[1] + s.eye, p.pos[2]];
}

/**
 * The debug message for one player, derived from the snapshots alone, so the live mock and the
 * replay mock answer alike. `history` is the recent snapshots, oldest first, ending with the
 * current one. The observation is a plausible stand-in for the real one: line of sight decides
 * `visible` and the exposed flags, the depth grid is ray-cast against the map boxes, and
 * `believed` is the enemy's body center 12 ticks ago (the perception delay). The game's size is the snapshots'
 * (half their players a side): the enemy and mate rows past the first group's go in more_enemies and more_mates
 * (three rows each, the server's) when the game has more than two a side, and `believed` has one entry per enemy.
 */
export function mockDebug(history, slot) {
  const snap = history[history.length - 1];
  const past = history[Math.max(0, history.length - 1 - BELIEF_LAG)];
  const me = snap.players[slot];
  const eye = eyeOf(me);
  const teamSize = snap.players.length / 2;
  const team = teamOfSlot(slot, teamSize);
  const cp = Math.cos(me.pitch);
  const sp = Math.sin(me.pitch);
  const fwd = [-Math.sin(me.yaw) * cp, sp, -Math.cos(me.yaw) * cp];
  const right = [Math.cos(me.yaw), 0, -Math.sin(me.yaw)];
  const up = [Math.sin(me.yaw) * sp, cp, Math.cos(me.yaw) * sp];

  // Depth: one ray per cell through a pinhole with the game's horizontal field of view.
  const tanH = Math.tan((RULES.hfov_deg * DEG) / 2);
  const tanV = (tanH * DEBUG_H) / DEBUG_W;
  const values = [];
  for (let r = 0; r < DEBUG_H; r++) {
    const v = 1 - ((r + 0.5) / DEBUG_H) * 2;
    for (let c = 0; c < DEBUG_W; c++) {
      const u = ((c + 0.5) / DEBUG_W) * 2 - 1;
      const dir = normalize([0, 1, 2].map((k) => fwd[k] + right[k] * u * tanH + up[k] * v * tanV));
      values.push(Math.round(Math.min(DEBUG_CAP, rayDistance(eye, dir)) * 100) / 100);
    }
  }

  const clear = (target) => {
    const d = [target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]];
    const dist = Math.hypot(...d);
    return dist < 1e-6 || rayDistance(eye, [d[0] / dist, d[1] / dist, d[2] / dist]) >= dist - 1e-3;
  };
  const angles = (target) => {
    const dx = target[0] - eye[0];
    const dy = target[1] - eye[1];
    const dz = target[2] - eye[2];
    return [wrap(yawOf(dx, dz) - me.yaw), Math.atan2(dy, Math.hypot(dx, dz)) - me.pitch];
  };

  const teamSlots = (t) => Array.from({ length: teamSize }, (_, k) => t * teamSize + k);
  const enemySlots = teamSlots(1 - team);
  const enemyRows = [];
  const believed = [];
  for (const e of enemySlots) {
    const now = snap.players[e];
    const s = bodySizes(BODY, now.crouch);
    const at = (y) => [now.pos[0], now.pos[1] + y, now.pos[2]];
    const head = at(s.headY);
    const body = at(0.5 * (s.legsTop + s.bodyTop));
    const legs = at(0.5 * s.legsTop);
    const exposed = [head, body, legs].map((t) => (now.alive && clear(t) ? 1 : 0));
    const visible = exposed.some((x) => x === 1) ? 1 : 0;
    const [hy, hp] = angles(head);
    const [by, bp] = angles(body);
    const faced = wrap(now.yaw - yawOf(eye[0] - now.pos[0], eye[2] - now.pos[2]));
    enemyRows.push(visible
      ? [1, hy, hp, by, bp, Math.hypot(body[0] - eye[0], body[1] - eye[1], body[2] - eye[2]), now.crouch, Math.sin(faced), Math.cos(faced), ...exposed]
      : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const old = past.players[e];
    const os = bodySizes(BODY, old.crouch);
    believed.push({ slot: e, pos: visible ? [old.pos[0], old.pos[1] + 0.5 * (os.legsTop + os.bodyTop), old.pos[2]].map(round4) : null });
  }

  // The teammates in slot order; none in a 1v1 game (a row of zeros).
  const mateRows = teamSlots(team).filter((k) => k !== slot).map((k) => {
    const mate = snap.players[k];
    const dm = [mate.pos[0] - me.pos[0], mate.pos[1] - me.pos[1], mate.pos[2] - me.pos[2]];
    const mateFacing = wrap(mate.yaw - me.yaw);
    return [
      mate.alive ? 1 : 0,
      dm[0] * right[0] + dm[2] * right[2], dm[1], -(dm[0] * Math.sin(me.yaw) + dm[2] * Math.cos(me.yaw)),
      Math.sin(mateFacing), Math.cos(mateFacing), mate.health / RULES.max_health, mate.armor / RULES.max_armor,
    ];
  });

  // Sounds from the other team within the sound memory, newest first.
  const soundRows = [];
  for (let i = history.length - 1; i >= 0 && soundRows.length < 4; i--) {
    const age = (snap.tick - history[i].tick) / TICK_RATE;
    if (age > SOUND_MEMORY) break;
    for (const so of history[i].sounds) {
      if (soundRows.length >= 4 || teamOfSlot(so.source, teamSize) === team) continue;
      const rel = wrap(yawOf(so.pos[0] - me.pos[0], so.pos[2] - me.pos[2]) - me.yaw);
      const dist = Math.hypot(so.pos[0] - me.pos[0], so.pos[1] - me.pos[1], so.pos[2] - me.pos[2]);
      soundRows.push([1, so.kind === "footstep" ? 1 : 0, so.kind === "landing" ? 1 : 0, so.kind === "gunshot" ? 1 : 0,
        Math.sin(rel), Math.cos(rel), dist < BAND_NEAR ? 0 : dist < BAND_MID ? 0.5 : 1, age / SOUND_MEMORY]);
    }
  }
  while (soundRows.length < 4) soundRows.push([0, 0, 0, 0, 0, 0, 0, 0]);

  const bounds = MOCK_MAP.bounds;
  const norm = (x, k) => ((x - bounds.min[k]) / (bounds.max[k] - bounds.min[k])) * 2 - 1;
  const ready = me.alive && me.reload_left === 0 && me.ammo > 0 ? 1 : 0;
  const selfRow = [
    me.health / RULES.max_health, me.armor / RULES.max_armor, me.ammo / RULES.magazine, me.reload_left / RULES.reload_time,
    me.vel[0] * right[0] + me.vel[2] * right[2], me.vel[1], -(me.vel[0] * Math.sin(me.yaw) + me.vel[2] * Math.cos(me.yaw)),
    me.on_ground ? 1 : 0, me.crouch, norm(me.pos[0], 0), norm(me.pos[1], 1), norm(me.pos[2], 2),
    Math.sin(me.yaw), Math.cos(me.yaw), me.pitch, Math.min(14, (me.recoil_pitch / (7 * DEG)) * 14), me.recoil_pitch, me.recoil_yaw, ready,
    0, 0, // turn_rate_yaw, turn_rate_pitch
  ];

  const aliveShare = (slots) => slots.filter((k) => snap.players[k].alive).length / slots.length;
  const ownSlots = teamSlots(team);
  const group = (columns, rows) => ({ columns, rows: rows.map((r) => r.map(round4)) });
  // Rows `from` to `from + count` of a list, the missing ones zeros of `width`.
  const rowsFrom = (list, from, count, width) => Array.from({ length: count }, (_, k) => list[from + k] ?? new Array(width).fill(0));
  const ENEMY_COLUMNS = ["visible", "head_yaw", "head_pitch", "body_yaw", "body_pitch", "dist", "crouch", "facing_sin", "facing_cos", "exposed_head", "exposed_body", "exposed_legs"];
  const MATE_COLUMNS = ["alive", "rel_right", "rel_up", "rel_fwd", "facing_sin", "facing_cos", "health", "armor"];
  const SIGHTING_COLUMNS = ["flag", "rel_right", "rel_fwd"];
  const obs = {
    self: group(["health", "armor", "ammo", "reload", "vel_right", "vel_up", "vel_fwd", "on_ground", "crouch", "pos_x", "pos_y", "pos_z", "yaw_sin", "yaw_cos", "pitch", "heat", "recoil_pitch", "recoil_yaw", "ready", "turn_rate_yaw", "turn_rate_pitch"], [selfRow]),
    enemies: group(ENEMY_COLUMNS, rowsFrom(enemyRows, 0, 2, 12)),
    mate: group(MATE_COLUMNS, rowsFrom(mateRows, 0, 1, 8)),
    sightings: group(SIGHTING_COLUMNS, [[0, 0, 0], [0, 0, 0]]),
    sounds: group(["present", "type_footstep", "type_landing", "type_gunshot", "dir_sin", "dir_cos", "band", "age"], soundRows),
    round: group(["time_left", "own_alive", "enemy_alive"], [[snap.time_left / RULES.round_time, aliveShare(ownSlots), aliveShare(enemySlots)]]),
  };
  if (teamSize > 2) {
    obs.more_enemies = group(ENEMY_COLUMNS, rowsFrom(enemyRows, 2, 3, 12));
    obs.more_mates = group(MATE_COLUMNS, rowsFrom(mateRows, 1, 3, 8));
    obs.more_sightings = group(SIGHTING_COLUMNS, rowsFrom([], 0, 3, 3));
  }
  return {
    t: "debug",
    tick: snap.tick,
    slot,
    obs,
    depth: { w: DEBUG_W, h: DEBUG_H, cap: DEBUG_CAP, values },
    believed,
  };
}

const DEBUG_EVERY = 4; // ticks between debug messages, as on the server

/**
 * The slot a debug subscription asks for in a game of `players` slots, or null to stop (an invalid slot also stops:
 * the mock keeps no old one).
 */
function debugSubject(msg, players) {
  return Number.isInteger(msg.slot) && msg.slot >= 0 && msg.slot < players ? msg.slot : null;
}

const REPLAY_SECONDS = 60;
const OBJECTIVE_REPLAY_SECONDS = 90; // the objective mock's first three rounds
const REPLAY_SPEEDS = [0.25, 0.5, 1, 2, 4];
const STATE_EVERY = 1; // seconds between replay_state messages while playing

/**
 * A 60 second recording of the mock game (90 seconds of the objective mock with `objective`) that obeys the
 * server's replay commands (python/arena/server/playback.py): position `tick` runs 0 to `ticks`, and the snap for a
 * position carries "tick": position (0 is the state before the first tick). `teamSize` (1 to 5) is the elimination
 * mock's; the objective mock is 2v2 only.
 */
export class MockReplay {
  constructor(seed = 1, { verified = true, objective = false, teamSize = 2 } = {}) {
    const game = objective ? new MockObjectiveGame(seed, { teamSize }) : new MockGame(seed, { teamSize });
    this.players = 2 * teamSize;
    this.verified = verified;
    this.base = game.hello();
    this.ticks = (objective ? OBJECTIVE_REPLAY_SECONDS : REPLAY_SECONDS) * TICK_RATE;
    this.snaps = [];
    for (let k = 0; k <= this.ticks; k++) this.snaps.push({ ...game.next(), tick: k });
    this.tick = 0;
    this.paused = false;
    this.speed = 1;
    this.pending = null; // the snap of a position sought while paused
  }

  hello() {
    return {
      ...this.base,
      mode: "replay",
      replay: { ticks: this.ticks, recorded_on: "mock", this_machine: "this mock", verified: this.verified, file: "mock-replay" },
    };
  }

  /** The debug message for a player at a position of the recording. */
  debug(tick, slot) {
    return mockDebug(this.snaps.slice(Math.max(0, tick - 64), tick + 1), slot);
  }

  /** Messages a second to send: the tick rate times the speed. */
  rate() {
    return TICK_RATE * this.speed;
  }

  stateMessage() {
    return { t: "replay_state", paused: this.paused, speed: this.speed, tick: this.tick, ticks: this.ticks };
  }

  /** The next snap to send, or null while paused or finished. */
  advance() {
    if (this.pending) {
      const msg = this.pending;
      this.pending = null;
      return msg;
    }
    if (this.paused || this.tick >= this.ticks) return null;
    this.tick++;
    if (this.tick >= this.ticks) this.paused = true;
    return this.snaps[this.tick];
  }

  /** Applies a replay command; false (and nothing changed) if it is malformed. */
  control(msg) {
    if (msg === null || typeof msg !== "object" || msg.t !== "replay") return false;
    switch (msg.cmd) {
      case "play":
        if (this.tick >= this.ticks) this.seek(0);
        this.paused = this.tick >= this.ticks;
        return true;
      case "pause":
        this.paused = true;
        return true;
      case "seek":
        if (!Number.isInteger(msg.tick)) return false;
        this.seek(msg.tick);
        return true;
      case "speed":
        if (!REPLAY_SPEEDS.includes(msg.speed)) return false;
        this.speed = msg.speed;
        return true;
      default:
        return false;
    }
  }

  seek(tick) {
    this.tick = Math.min(Math.max(tick, 0), this.ticks);
    if (this.tick >= this.ticks) this.paused = true;
    this.pending = this.paused ? this.snaps[this.tick] : null;
  }
}

/**
 * Runs the replay mock in real time: the hello and the state, then snaps at the playback rate.
 * Returns a function that stops it; its `send` takes the viewer's replay commands. `objective`
 * records the objective mock instead; `teamSize` plays 1 to 5 a side (MockGame).
 */
export function startMockReplay(onMessage, { seed = 1, verified = true, objective = false, teamSize = 2 } = {}) {
  const replay = new MockReplay(seed, { verified, objective, teamSize });
  let timer = null;
  let last = 0;
  let owed = 0; // snaps due but not yet sent
  let subject = null;
  const send = (msg) => {
    onMessage(msg);
    // As on the server: every 4th tick, and every frame shown while paused (each seek).
    if (subject !== null && msg.t === "snap" && (msg.tick % DEBUG_EVERY === 0 || replay.paused)) onMessage(replay.debug(msg.tick, subject));
  };
  let stateAt = 0;
  const sendState = () => {
    stateAt = performance.now();
    onMessage(replay.stateMessage());
  };
  const boot = setTimeout(() => {
    onMessage(replay.hello());
    sendState();
    last = performance.now();
    timer = setInterval(() => {
      const now = performance.now();
      owed = Math.min(owed + ((now - last) / 1000) * replay.rate(), 32);
      last = now;
      const wasPaused = replay.paused;
      for (;;) {
        const pending = replay.pending !== null;
        if (!pending && owed < 1) break;
        const snap = replay.advance();
        if (snap === null) break;
        if (!pending) owed -= 1;
        send(snap);
      }
      if (replay.paused && !wasPaused) sendState(); // playback reached the end
      else if (!replay.paused && now - stateAt >= STATE_EVERY * 1000) sendState();
    }, 1000 / TICK_RATE);
  }, 0);
  const stop = () => {
    clearTimeout(boot);
    clearInterval(timer);
  };
  stop.send = (msg) => {
    if (msg?.t === "debug") {
      subject = debugSubject(msg, replay.players);
      // A new subscription or subject while paused is answered at once, for the frame on screen.
      if (subject !== null && replay.paused) onMessage(replay.debug(replay.tick, subject));
      return;
    }
    if (replay.control(msg)) {
      owed = 0;
      sendState();
    }
  };
  return stop;
}

/**
 * Runs the mock in real time: calls onMessage with the hello, then with one snap per
 * tick (64 a second). Returns a function that stops it. `objective` plays the objective
 * mock, `twoSites` the objective mock on the map with two sites (MockTwoSiteGame) and `abilities` the objective
 * mock with the smoke and the flash on (MockAbilitiesGame; with `flashRule2` too, MockAbilities2Game, the second flash
 * rule), all 2v2 only; `teamSize` plays the elimination mock
 * with 1 to 5 a side (MockGame). `weapons` plays the mock with the three weapons: MockWeaponsGame, or with another
 * team size than 2 the elimination one (MockWeaponsFight).
 */
export function startMockFeed(onMessage, { seed = 1, objective = false, twoSites = false, abilities = false, flashRule2 = false, flashRule3 = false, weapons = false, teamSize = 2 } = {}) {
  const game = weapons ? new (teamSize === 2 ? MockWeaponsGame : MockWeaponsFight)(seed, { teamSize })
    : abilities ? new (flashRule3 ? MockAbilities3Game : flashRule2 ? MockAbilities2Game : MockAbilitiesGame)(seed, { teamSize })
    : twoSites ? new MockTwoSiteGame(seed, { teamSize })
    : objective ? new MockObjectiveGame(seed, { teamSize }) : new MockGame(seed, { teamSize });
  let timer = null;
  let subject = null; // the slot of the viewer's debug subscription
  const history = [];
  const boot = setTimeout(() => {
    onMessage(game.hello());
    const start = performance.now();
    let sent = 0;
    timer = setInterval(() => {
      const due = Math.floor(((performance.now() - start) / 1000) * TICK_RATE);
      if (due - sent > 32) sent = due - 32; // after a long pause, skip ahead instead of flooding
      while (sent < due) {
        const snap = game.next();
        onMessage(snap);
        history.push(snap);
        if (history.length > 65) history.shift();
        if (subject !== null && snap.tick % DEBUG_EVERY === 0) onMessage(mockDebug(history, subject));
        sent++;
      }
    }, 1000 / TICK_RATE);
  }, 0);
  const stop = () => {
    clearTimeout(boot);
    clearInterval(timer);
  };
  stop.send = (msg) => {
    if (msg?.t === "debug") subject = debugSubject(msg, game.players.length);
  };
  return stop;
}

/**
 * The abilities mock under the second flash rule (?mock=abilities2; data/config/objective_abilities2.json): the hello's
 * abilities add flash_team_safe 1, flash_place_range 5 and flash_place_dist [5]; a flash goes at most 5 m (flashPoint
 * with those numbers) and blinds only the other team, so the first attacker flashes 5 m toward the site and walks on
 * without turning his back on it. Everything else is MockAbilitiesGame's.
 */
export class MockAbilities2Game extends MockAbilitiesGame {
  get flashRule2() {
    return true;
  }
}

/**
 * The abilities mock under the third flash rule (?mock=abilities3; data/config/objective_abilities3.json): the second
 * rule's mock with the hello's abilities adding flash_live 2, flash_blind_mode 1, flash_hits 1 and flash_hit_radius
 * 0.2. A flash is live 2 s; one it catches is blind until it ends (the white-out clears on that tick); a shot passing
 * within 0.2 m of a flash in its wind-up or live shoots it out (the event "flash_out"; it is no longer drawn, and those
 * it caught see again at once), and in every other round an enemy shoots the first attacker's flash out in its wind-up
 * (shootScripted). Everything else is MockAbilities2Game's.
 */
export class MockAbilities3Game extends MockAbilitiesGame {
  get flashRule2() {
    return true;
  }

  get flashRule3() {
    return true;
  }
}
