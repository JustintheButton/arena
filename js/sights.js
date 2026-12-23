// Looking down the sights: what the player's own picture does while they hold the button for it. The picture alone: the
// game is not told, so the shots, the speed and the spread are what they are without it. Pure: no DOM, no three.js.
import { KNIFE, RIFLE, SIDEARM } from "./weapons.js";

/** How much nearer the picture is, by weapon. */
export const ZOOM = { [RIFLE]: 1.25, [SIDEARM]: 1.15 };
const UP = 0.16; // seconds to bring the weapon up to the eye...
const DOWN = 0.12; // ...and to let it down again

export class Sights {
  constructor() {
    this.share = 0; // 0: from the hip, 1: at the eye
    this.weapon = RIFLE;
  }

  /**
   * One frame. held: the button is down and the hands are free for it; p: the player ({weapon, draw_left, reload_left,
   * alive}) or null when the picture is not their own; still: without the movement (prefers-reduced-motion).
   */
  update(dt, held, p, still = false) {
    const weapon = p?.weapon ?? RIFLE;
    const ready = Boolean(p?.alive) && weapon !== KNIFE && !(p.draw_left > 0) && !(p.reload_left > 0);
    if (!p?.alive) this.share = 0; // another's eyes, or none: no zoom left over from before
    else if (held && ready) {
      this.weapon = weapon;
      this.share = still ? 1 : Math.min(1, this.share + dt / UP);
    } else this.share = still ? 0 : Math.max(0, this.share - dt / DOWN);
    return this;
  }

  /** How far up the weapon is, eased: 0 to 1. */
  get up() {
    return this.share * this.share * (3 - 2 * this.share);
  }

  /** How many times nearer the picture is. A mouse move turns the view by so much less: on the screen it goes as far as ever. */
  get zoom() {
    return 1 + (ZOOM[this.weapon] - 1) * this.up;
  }
}

/** The field of view (degrees, up and down) with the picture `zoom` times nearer. */
export function zoomedFov(fov, zoom) {
  return zoom === 1 ? fov : (Math.atan(Math.tan((fov * Math.PI) / 360) / zoom) * 360) / Math.PI;
}
