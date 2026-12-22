// The smoke map (a hello whose abilities have smoke_map_time): held in the hands with Q, a map of the level seen from
// above, up the page toward -Z as the top-down camera has it. The mouse moves a ring of the cloud's size over it, a
// click sends the smoke there. It shows only what the player may know: the walls, the sites, its own team, its own
// team's smokes and the formed clouds, and the planted device. play.js opens it, moves the ring and sends the choice;
// the server's core decides when the smoke goes (smoke_map_time after the map was opened) and where it lands.

import { playerAbilities, smokesToDraw } from "./abilities.js";
import { sitesOf } from "./objective.js";
import { teamOf } from "./protocol.js";

/** The hello's map smoke, {time: seconds the map is held, cell: metres of a cell}, or null (none in this game). */
export function mapRuleOf(abilities) {
  const time = abilities?.smoke_map_time ?? 0;
  return time > 0 ? { time, cell: abilities.smoke_map_cell } : null;
}

/** The grid cell of (x, z), cut to the bounds: the core's smoke_map_cell (core/src/sim.cpp). */
export function mapCell(bounds, cell, x, z) {
  const columns = Math.max(1, Math.ceil((bounds.max[0] - bounds.min[0]) / cell));
  const rows = Math.max(1, Math.ceil((bounds.max[2] - bounds.min[2]) / cell));
  const at = (v, low, n) => Math.max(0, Math.min(n - 1, Math.floor((v - low) / cell)));
  return at(z, bounds.min[2], rows) * columns + at(x, bounds.min[0], columns);
}

/** The largest scale (pixels a metre) at which the bounds fit in width x height, and the drawing's size. */
export function mapSize(bounds, width, height) {
  const sx = bounds.max[0] - bounds.min[0];
  const sz = bounds.max[2] - bounds.min[2];
  const scale = Math.min(width / sx, height / sz);
  return { scale, width: Math.round(sx * scale), height: Math.round(sz * scale) };
}

// Black and silver (css/base.css), with the game showing through the floor; the teams keep their colours.
const FLOOR = "rgba(12, 13, 15, 0.86)";
const WALL = "#8a8e95";
const LOW = "#54575d"; // cover lower than a standing player's eyes
const LOW_HEIGHT = 1.7;
const SITE = "#2f3237";
const LETTER = "#f2f3f5";
const LETTERS = '"Avenir Next Condensed", "Bahnschrift", "Roboto Condensed", "Arial Narrow", sans-serif';
const DEVICE = "#ff5a64";
const RING = "#f2f3f5";

export class SmokeMap {
  /** colors: the two teams' colours as CSS strings. */
  constructor(root, colors = ["#4aa3ff", "#ff8a3c"]) {
    this.colors = colors;
    this.root = document.createElement("div");
    this.root.className = "smoke-map";
    this.root.hidden = true;
    this.canvas = document.createElement("canvas");
    this.hint = document.createElement("div");
    this.hint.className = "smoke-map-hint";
    this.root.append(this.canvas, this.hint);
    root.append(this.root);
    this.hello = null;
    this.close();
  }

  setup(hello) {
    this.hello = hello;
    this.sites = sitesOf(hello.map);
    this.close();
  }

  get isOpen() {
    return !this.root.hidden;
  }

  /** Opens it with the ring on the player. t: milliseconds, as every t here. */
  open(player, t) {
    const { bounds } = this.hello.map;
    const tall = Math.max(240, Math.min(720, window.innerHeight * 0.72));
    this.size = mapSize(bounds, window.innerWidth * 0.6, tall);
    const ratio = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(this.size.width * ratio);
    this.canvas.height = Math.round(this.size.height * ratio);
    this.canvas.style.width = `${this.size.width}px`;
    this.canvas.style.height = `${this.size.height}px`;
    this.ratio = ratio;
    this.at = player ? { x: player.pos[0], z: player.pos[2] } : { x: 0, z: 0 };
    this.openedAt = t;
    this.chosen = null;
    this.hint.textContent = "Click where you want the smoke";
    this.root.hidden = false;
    document.body.classList.add("mapping"); // a moment of the round makes room (css/play.css)
  }

  close() {
    this.root.hidden = true;
    document.body.classList.remove("mapping");
    this.at = null;
    this.chosen = null;
    this.openedAt = null;
  }

  /** The mouse moved by (dx, dy) counts: one count, one pixel of the page. Still once a point is chosen. */
  move(dx, dy) {
    if (!this.isOpen || this.chosen) return;
    const { min, max } = this.hello.map.bounds;
    this.at.x = Math.max(min[0], Math.min(max[0], this.at.x + dx / this.size.scale));
    this.at.z = Math.max(min[2], Math.min(max[2], this.at.z + dy / this.size.scale));
  }

  /** The click: the cell to send, or null when one is already chosen. */
  choose(t) {
    if (!this.isOpen || this.chosen) return null;
    this.chosen = { ...this.at, t };
    this.hint.textContent = "On its way";
    return mapCell(this.hello.map.bounds, this.hello.abilities.smoke_map_cell, this.at.x, this.at.z);
  }

  /** The share of the wait that is over, 0 to 1. */
  progress(t) {
    return Math.max(0, Math.min(1, (t - this.openedAt) / (1000 * this.hello.abilities.smoke_map_time)));
  }

  /** Draws the level as the player of `slot` may know it in `snap`, facing `yaw` (its own view). */
  draw(snap, slot, yaw, t) {
    if (!this.isOpen || !snap) return;
    const g = this.canvas.getContext("2d");
    const { min } = this.hello.map.bounds;
    const { scale, width, height } = this.size;
    const X = (x) => (x - min[0]) * scale;
    const Z = (z) => (z - min[2]) * scale;
    const team = teamOf(this.hello, slot);
    const radius = this.hello.abilities.smoke_radius * scale;
    g.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    // A flash blinds a player looking at its map too.
    const blind = (playerAbilities(snap.abilities, slot)?.blind ?? 0) > 0;
    g.clearRect(0, 0, width, height);
    g.fillStyle = blind ? "#ffffff" : FLOOR;
    g.fillRect(0, 0, width, height);
    if (blind) return;

    this.sites.forEach((s) => {
      g.fillStyle = SITE;
      g.fillRect(X(s.minX), Z(s.minZ), (s.maxX - s.minX) * scale, (s.maxZ - s.minZ) * scale);
    });
    // Low cover first, so a wall drawn over it stays whole.
    for (const high of [false, true]) {
      g.fillStyle = high ? WALL : LOW;
      for (const b of this.hello.map.boxes) {
        if (b.max[1] > LOW_HEIGHT !== high) continue;
        g.fillRect(X(b.min[0]), Z(b.min[2]), (b.max[0] - b.min[0]) * scale, (b.max[2] - b.min[2]) * scale);
      }
    }
    if (this.sites.length > 1) { // the letters over the cover that stands on the sites
      g.fillStyle = LETTER;
      g.font = `900 ${Math.round(4.6 * scale)}px ${LETTERS}`;
      g.textAlign = "center";
      g.textBaseline = "middle";
      this.sites.forEach((s, k) => g.fillText("AB"[k], X((s.minX + s.maxX) / 2), Z((s.minZ + s.maxZ) / 2)));
    }
    for (const s of smokesToDraw(snap.abilities, team)) {
      g.beginPath();
      g.arc(X(s.pos[0]), Z(s.pos[2]), radius, 0, 2 * Math.PI);
      if (s.formed) {
        g.fillStyle = "rgba(243, 246, 248, 0.72)";
        g.fill();
      }
      g.setLineDash(s.formed ? [] : [5, 4]);
      g.strokeStyle = this.colors[s.team];
      g.lineWidth = 2;
      g.stroke();
      g.setLineDash([]);
    }
    const device = snap.objective?.planted ? snap.objective.device : null;
    if (device) {
      g.fillStyle = DEVICE;
      g.fillRect(X(device[0]) - 6, Z(device[2]) - 6, 12, 12);
    }
    snap.players.forEach((p, k) => {
      if (!p.alive || teamOf(this.hello, k) !== team) return;
      const own = k === slot;
      const angle = own ? yaw : p.yaw; // yaw 0 faces -Z (up), positive turns left
      g.save();
      g.translate(X(p.pos[0]), Z(p.pos[2]));
      g.rotate(-angle);
      g.beginPath();
      const size = own ? 1.4 : 1;
      g.moveTo(0, -9 * size);
      g.lineTo(6 * size, 7 * size);
      g.lineTo(0, 4 * size);
      g.lineTo(-6 * size, 7 * size);
      g.closePath();
      g.fillStyle = this.colors[team];
      g.fill();
      if (own) { // you: larger, with a silver edge
        g.strokeStyle = RING;
        g.lineWidth = 2;
        g.stroke();
      }
      g.restore();
    });

    const at = this.chosen ?? this.at;
    g.beginPath();
    g.arc(X(at.x), Z(at.z), radius, 0, 2 * Math.PI);
    g.fillStyle = this.chosen ? "rgba(255, 255, 255, 0.4)" : "rgba(255, 255, 255, 0.16)";
    g.fill();
    g.strokeStyle = RING;
    g.lineWidth = 2;
    g.stroke();
    // How much of the wait is over, round the ring.
    g.beginPath();
    g.arc(X(at.x), Z(at.z), radius + 5, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * this.progress(t));
    g.strokeStyle = RING;
    g.lineWidth = 4;
    g.stroke();
    g.beginPath();
    g.arc(X(at.x), Z(at.z), 2, 0, 2 * Math.PI);
    g.fillStyle = RING;
    g.fill();
  }

  /** What the tests read. */
  get state() {
    return this.isOpen ? { at: { ...this.at }, chosen: this.chosen ? { ...this.chosen } : null } : null;
  }

  dispose() {
    this.root.remove();
  }
}
