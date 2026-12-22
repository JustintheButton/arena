// The device's sounds, from the frames in order: somebody starting to plant or to defuse it and going on with it, the plant,
// the beeps that quicken as the fuse runs down, the defuse and the blast. Pure: it only says what sounds, and where.
import { PHASE_LIVE } from "./protocol.js";
import { deviceEffects, pulsePhase, slotTeam } from "./objective.js";

const WORK_EVERY = 0.38; // seconds between two of the sounds of somebody at work on it
const JUMP = 0.5; // a step of the clock longer than this (a seek, a replay's beginning) starts nothing
const LAST = 0.25; // the share of the fuse in which the beeps are higher

/** Where a player at work has the device: at their feet, a little up. */
const atHand = (pos) => [pos[0], pos[1] + 0.3, pos[2]];

export class DeviceSounds {
  /** objective: objective.js objectiveOf (not null); rate: ticks a second. */
  constructor(objective, rate) {
    this.objective = objective;
    this.rate = rate;
    this.last = null; // the tick of the frame before
    this.work = new Map(); // slot -> the tick of its last sound of work
    this.beat = null; // the beeps so far
    this.half = false;
  }

  /** What sounds in this frame: [{kind, pos, source}], source the slot at work, or -1 for the device itself. */
  update(frame) {
    const o = frame.objective;
    const out = [];
    const step = this.last === null ? Infinity : frame.tick - this.last;
    const joined = step < 0 || step > JUMP * this.rate; // what is under way in a first picture did not begin in it
    this.last = frame.tick;
    if (!o || frame.phase !== PHASE_LIVE) {
      this.work.clear();
      this.beat = null;
      this.half = false;
    } else {
      frame.players.forEach((p, slot) => {
        if (!(o.use[slot] > 0) || !p.alive) return void this.work.delete(slot);
        const planting = slotTeam(frame, slot, this.objective) === o.attacker;
        const since = this.work.get(slot);
        if (since === undefined || frame.tick < since) {
          this.work.set(slot, frame.tick);
          if (!joined) out.push({ kind: planting ? "plantstart" : "defusestart", pos: atHand(p.pos), source: slot });
        } else if (frame.tick - since >= WORK_EVERY * this.rate) {
          this.work.set(slot, frame.tick);
          out.push({ kind: planting ? "planting" : "defusing", pos: atHand(p.pos), source: slot });
        }
      });
      if (o.planted && o.device) {
        const fuse = this.objective.fuseTime;
        const beat = Math.floor(pulsePhase(fuse - frame.time_left, fuse));
        if (!joined && this.beat !== null && beat > this.beat) {
          out.push({ kind: frame.time_left < LAST * fuse ? "beeplast" : "beep", pos: o.device, source: -1 });
        }
        this.beat = beat;
        if (o.half && !this.half && !joined) out.push({ kind: "defusehalf", pos: o.device, source: -1 });
        this.half = Boolean(o.half);
      }
    }
    for (const { kind, pos } of deviceEffects(frame)) {
      out.push({ kind: { plant: "planted", defuse: "defused", detonation: "blast" }[kind], pos, source: -1 });
    }
    return out;
  }
}
