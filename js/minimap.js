// The minimap, top left in a friends match: the map from above as the top camera shows it (+X to the right, +Z down): the
// walls and the covers in silver, the sites' letters, the player an arrow the way they face, the team-mates alive as dots,
// the planted device in red. The other team is never on it. The map is drawn once a hello, the players every frame.
// (Made from the minimap of the branch ab-play-look, smaller and in the black and silver of this page.)
import { sitesOf } from "./objective.js";
import { teamOf } from "./protocol.js";

export const LONG_SIDE = 132; // design pixels (base.css --s): the map's longer side
const PAD = 3;
const TEAM = ["#f29a2e", "#6f8dff"]; // base.css --you, and a lighter --them: it stands on black here

/** Where a map's bounds fall: {width, height, scale, at(x, z) -> [px, py]}, the longer side `longSide` pixels, PAD round it. */
export function minimapLayout(bounds, longSide = LONG_SIDE) {
  const w = bounds.max[0] - bounds.min[0];
  const d = bounds.max[2] - bounds.min[2];
  const scale = longSide / Math.max(w, d);
  return {
    width: Math.round(w * scale) + 2 * PAD,
    height: Math.round(d * scale) + 2 * PAD,
    scale,
    at: (x, z) => [PAD + (x - bounds.min[0]) * scale, PAD + (z - bounds.min[2]) * scale],
  };
}

/** The angle on the canvas (0 to the right, clockwise) a player with this yaw faces; yaw 0 faces -Z, up the map. */
export function heading(yaw) {
  return Math.atan2(-Math.cos(yaw), -Math.sin(yaw));
}

/** Who is on it for the player in `slot`: the living of their own team, [{slot, me}], the player last (on top). */
export function shownPlayers(players, hello, slot) {
  const team = teamOf(hello, slot);
  const out = [];
  players.forEach((p, i) => {
    if (p.alive && teamOf(hello, i) === team) out.push({ slot: i, me: i === slot });
  });
  return out.sort((a, b) => Number(a.me) - Number(b.me));
}

/** Draws a map from above into `g`: walls, covers, the sites' letters. layout: minimapLayout's. ground: what is behind it. */
export function paintMap(g, map, { at, width, height }, ground = "rgba(12, 13, 15, 0.62)") {
  g.fillStyle = ground;
  g.fillRect(0, 0, width, height);
  const [floor, top] = [map.bounds.min[1], map.bounds.max[1]];
  g.save();
  g.beginPath();
  g.rect(PAD, PAD, width - 2 * PAD, height - 2 * PAD); // the outer walls stand outside the bounds
  g.clip();
  for (const tall of [false, true]) { // the walls over the covers
    g.fillStyle = tall ? "rgba(201, 204, 209, 0.9)" : "rgba(201, 204, 209, 0.38)";
    for (const box of map.boxes) {
      if ((box.max[1] - floor >= 0.9 * (top - floor)) !== tall) continue;
      const [x0, y0] = at(box.min[0], box.min[2]);
      const [x1, y1] = at(box.max[0], box.max[2]);
      g.fillRect(x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0));
    }
  }
  g.restore();
  g.font = '700 13px "Avenir Next Condensed", "Arial Narrow", sans-serif';
  g.textAlign = "center";
  g.textBaseline = "middle";
  sitesOf(map).forEach((s, i) => {
    const [x0, y0] = at(s.minX, s.minZ);
    const [x1, y1] = at(s.maxX, s.maxZ);
    g.strokeStyle = "rgba(242, 243, 245, 0.7)";
    g.lineWidth = 1;
    g.strokeRect(x0, y0, x1 - x0, y1 - y0);
    g.lineWidth = 3;
    g.strokeStyle = "#0c0d0f";
    g.strokeText("AB"[i] ?? "", (x0 + x1) / 2, (y0 + y1) / 2 + 1);
    g.fillStyle = "#f2f3f5";
    g.fillText("AB"[i] ?? "", (x0 + x1) / 2, (y0 + y1) / 2 + 1);
  });
}

export class Minimap {
  constructor(root) {
    this.canvas = document.createElement("canvas");
    this.canvas.id = "minimap";
    this.canvas.hidden = true;
    root.append(this.canvas);
    this.ctx = this.canvas.getContext("2d");
    this.base = null;
    this.hello = null;
  }

  setup(hello) {
    this.hello = hello;
    this.layout = minimapLayout(hello.map.bounds);
    this.ratio = 2 * Math.min(2, window.devicePixelRatio || 1); // sharp at the largest --s too
    for (const [name, value] of [["--mw", this.layout.width], ["--mh", this.layout.height]]) document.body.style.setProperty(name, String(value));
    this.canvas.width = this.layout.width * this.ratio;
    this.canvas.height = this.layout.height * this.ratio;
    this.base = this.drawMap(hello.map);
  }

  drawMap(map) {
    const base = document.createElement("canvas");
    base.width = this.canvas.width;
    base.height = this.canvas.height;
    const g = base.getContext("2d");
    g.scale(this.ratio, this.ratio);
    paintMap(g, map, this.layout);
    return base;
  }

  /** Draws a frame for the player in `slot`; null hides it. */
  update(frame, slot) {
    this.canvas.hidden = slot === null || !this.base;
    if (this.canvas.hidden) return;
    const g = this.ctx;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.canvas.width, this.canvas.height);
    g.drawImage(this.base, 0, 0);
    g.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    g.strokeStyle = "#0c0d0f";
    g.lineWidth = 1.2;
    const dot = (x, y, r, color) => {
      g.fillStyle = color;
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
      g.stroke();
    };
    const o = frame.objective;
    if (o?.planted && o.device) dot(...this.layout.at(o.device[0], o.device[2]), 3.6, "#ff3b47");
    const color = TEAM[teamOf(this.hello, slot)];
    for (const { slot: i, me } of shownPlayers(frame.players, this.hello, slot)) {
      const p = frame.players[i];
      const [x, y] = this.layout.at(p.pos[0], p.pos[2]);
      if (!me) {
        dot(x, y, 3.2, color);
        continue;
      }
      g.save();
      g.translate(x, y);
      g.rotate(heading(p.yaw));
      g.fillStyle = "#ffffff";
      g.beginPath();
      g.moveTo(6.5, 0);
      g.lineTo(-4.5, 4.4);
      g.lineTo(-2.2, 0);
      g.lineTo(-4.5, -4.4);
      g.closePath();
      g.fill();
      g.stroke();
      g.restore();
    }
  }
}
