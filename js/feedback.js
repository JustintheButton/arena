// What the player's shots and wounds say at the crosshair: a mark for a hit, another for the head, another for a kill,
// and an arc on the side a hit on the player came from. All small, short and clear of the middle.
import { ZONE_HEAD } from "./protocol.js";
import { animate, HIT } from "./motion.js";

const HURT_MS = 1100;
const ARCS = 4;
// A thin band of the circle round the crosshair, 44 degrees wide, on the side the shot came from.
const ARC = "M-62.2 -153.9A166 166 0 0 1 62.2 -153.9L59.6 -147.4A159 159 0 0 0 -59.6 -147.4Z";
const SVG = "http://www.w3.org/2000/svg";

/** Which mark a hit of the player's earns: "kill", "head" or "hit", from the events of the same frame. */
export function markOf(hit, events) {
  if (events.some((e) => e.e === "kill" && e.actor === hit.actor && e.target === hit.target)) return "kill";
  return hit.zone === ZONE_HEAD ? "head" : "hit";
}

/**
 * Where another place lies for a player looking along `yaw`: radians clockwise from straight ahead (a quarter turn is
 * right). Yaw 0 looks along -Z and grows to the left.
 */
export function bearing(from, yaw, to) {
  const dx = to[0] - from[0];
  const dz = to[2] - from[2];
  const ahead = -dx * Math.sin(yaw) - dz * Math.cos(yaw);
  const right = dx * Math.cos(yaw) - dz * Math.sin(yaw);
  return Math.atan2(right, ahead);
}

const TIMES = { hit: 190, head: 280, kill: 460 };

export class Feedback {
  constructor(find = (id) => document.getElementById(id)) {
    this.mark = find("hitmarker");
    this.running = null;
    const hurt = find("hurt");
    this.arcs = Array.from({ length: ARCS }, () => {
      const root = document.createElement("i");
      root.hidden = true;
      const svg = document.createElementNS(SVG, "svg");
      svg.setAttribute("viewBox", "-200 -200 400 400");
      const path = document.createElementNS(SVG, "path");
      path.setAttribute("d", ARC);
      svg.append(path);
      root.append(svg);
      hurt.append(root);
      return { root, actor: -1, at: null, until: 0, angle: null };
    });
  }

  /** The player hit somebody. A kill's mark is not cut short by a hit that follows. */
  hit(kind, now) {
    if (this.running && kind !== "kill" && this.mark.dataset.kind === "kill" && now < this.running) return;
    this.running = now + TIMES[kind] / 1000;
    this.mark.hidden = false;
    this.mark.dataset.kind = kind;
    this.playing?.cancel();
    const from = kind === "kill" ? 1.35 : 1.2;
    this.playing = animate(this.mark, [
      { opacity: 1, transform: `translate(-50%, -50%) scale(${from})`, offset: 0 },
      { opacity: 1, transform: "translate(-50%, -50%) scale(1)", offset: 0.35 },
      { opacity: 1, transform: "translate(-50%, -50%) scale(1)", offset: 0.7 },
      { opacity: 0, transform: "translate(-50%, -50%) scale(1)", offset: 1 },
    ], { duration: TIMES[kind], easing: HIT });
  }

  /** `actor` hit the player from `at`: an arc on that side, which keeps to it as the player turns. */
  hurt(actor, at, now) {
    const arc = this.arcs.find((a) => a.actor === actor) ?? this.arcs.reduce((a, b) => (b.until < a.until ? b : a));
    Object.assign(arc, { actor, at: [...at], until: now + HURT_MS / 1000, angle: null });
    arc.root.hidden = false;
    arc.playing?.cancel();
    arc.playing = animate(arc.root, [{ opacity: 1 }, { opacity: 1, offset: 0.5 }, { opacity: 0 }], { duration: HURT_MS, easing: "linear" });
  }

  /** Keeps the arcs on the side the shots came from; pos and yaw are the player's now. */
  update(pos, yaw, now) {
    for (const arc of this.arcs) {
      if (arc.actor < 0) continue;
      if (now >= arc.until) {
        arc.actor = -1;
        arc.root.hidden = true;
        continue;
      }
      const angle = Math.round((bearing(pos, yaw, arc.at) * 180) / Math.PI);
      if (angle === arc.angle) continue;
      arc.angle = angle;
      arc.root.style.transform = `rotate(${angle}deg)`;
    }
  }

  clear() {
    this.playing?.cancel();
    this.mark.hidden = true;
    for (const arc of this.arcs) {
      arc.actor = -1;
      arc.root.hidden = true;
      arc.playing?.cancel();
    }
  }
}
