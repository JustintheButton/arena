// Short-lived effects: bullet tracers, muzzle flashes, hit markers, sound rings and the
// objective device's bursts (plant, defuse, detonation); and the white-out of a person blinded
// by a flash (WhiteOut, a page layer rather than a scene object).
// Every effect comes from a fixed pool, so nothing is allocated per shot.
import * as THREE from "../vendor/three.module.js";
import { ZONE_HEAD, ZONE_BODY, ZONE_LEGS } from "./protocol.js";

const TRACER_LIFE = 0.1;
const TRACER_CORE = 0xfff1a6;
const SHADE = 0x1a1208; // dark outline around tracers and markers
const TRACER_MIN_WIDTH = 0.008; // meters, for the core; the dark shell is 2.4 times wider
const TRACER_MAX_WIDTH = 0.08;
const TRACER_WIDTH_PER_METER = 0.002; // of distance from the camera
const FLASH_LIFE = 0.06;
const FLASH_COLOR = 0xffd24a;
const MARKER_LIFE = 0.35;
const RING_LIFE = 0.6;
const DEATH_RING_LIFE = 1.1;
// The objective's device: a short glow where it is planted or defused, and a fireball when it detonates.
const BURSTS = {
  plant: { color: 0xff3b47, size: 1.1, life: 0.45 },
  defuse: { color: 0x4fd8ff, size: 1.6, life: 0.7 },
  detonation: { color: 0xff8a2a, size: 6.5, life: 1.1 },
};

/** Hit marker color by zone: the head stands apart from body and legs. */
export const ZONE_COLORS = {
  [ZONE_HEAD]: 0xff2d55,
  [ZONE_BODY]: 0xffd400,
  [ZONE_LEGS]: 0x4fd8ff,
};

const Z_AXIS = new THREE.Vector3(0, 0, 1);

function pool(count, make) {
  return Array.from({ length: count }, make);
}

function basic(color, extra = {}) {
  return new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false, ...extra });
}

export class Effects {
  constructor(scene) {
    this.group = new THREE.Group();
    this.rings = new THREE.Group();
    scene.add(this.group, this.rings);
    this.tmp = new THREE.Vector3();
    this.tmp2 = new THREE.Vector3();

    // Tracers: a bright core inside a dark shell, so they read on light and dark backgrounds.
    const unitBox = new THREE.BoxGeometry(1, 1, 1);
    unitBox.translate(0, 0, 0.5); // spans z 0..1, so scale.z is the length
    this.geometries = [unitBox];
    this.tracers = pool(48, () => {
      const core = new THREE.Mesh(unitBox, basic(TRACER_CORE));
      const shell = new THREE.Mesh(unitBox, basic(SHADE));
      core.renderOrder = 3;
      shell.renderOrder = 2;
      core.visible = shell.visible = false;
      this.group.add(shell, core);
      return { core, shell, age: Infinity, from: new THREE.Vector3(), to: new THREE.Vector3(), length: 0 };
    });

    // Muzzle flash: a short glowing spike along the barrel.
    const flashGeometry = new THREE.OctahedronGeometry(0.045, 0);
    flashGeometry.scale(1, 1, 2.6);
    flashGeometry.translate(0, 0, -0.06); // ahead of the muzzle
    this.geometries.push(flashGeometry);
    this.flashes = pool(8, () => {
      const mesh = new THREE.Mesh(flashGeometry, basic(FLASH_COLOR, { blending: THREE.AdditiveBlending }));
      mesh.visible = false;
      mesh.renderOrder = 4;
      this.group.add(mesh);
      return { mesh, age: Infinity, figure: null };
    });

    // Hit markers: a zone-colored diamond with a dark outline, drawn over everything.
    const markerGeometry = new THREE.OctahedronGeometry(0.12, 0);
    this.geometries.push(markerGeometry);
    this.markers = pool(24, () => {
      const mesh = new THREE.Mesh(markerGeometry, basic(0xffffff, { depthTest: false }));
      const shell = new THREE.Mesh(markerGeometry, basic(SHADE, { depthTest: false, opacity: 0.6 }));
      shell.scale.setScalar(1.45);
      shell.renderOrder = 9; // drawn just before the marker
      mesh.add(shell);
      mesh.visible = false;
      mesh.renderOrder = 10;
      this.group.add(mesh);
      return { mesh, shell, age: Infinity, size: 1 };
    });

    const ringGeometry = new THREE.RingGeometry(0.82, 1, 40);
    ringGeometry.rotateX(-Math.PI / 2);
    this.geometries.push(ringGeometry);
    this.ringPool = pool(32, () => {
      const mesh = new THREE.Mesh(ringGeometry, basic(0xffffff));
      mesh.visible = false;
      this.rings.add(mesh);
      return { mesh, age: Infinity, size: 1 };
    });

    // The device's bursts: a glowing sphere that grows and fades, seen from every camera.
    const burstGeometry = new THREE.SphereGeometry(1, 28, 18);
    this.geometries.push(burstGeometry);
    this.bursts = pool(4, () => {
      const mesh = new THREE.Mesh(burstGeometry, basic(0xffffff, { blending: THREE.AdditiveBlending }));
      mesh.visible = false;
      mesh.renderOrder = 5;
      this.group.add(mesh);
      return { mesh, age: Infinity, size: 1, life: 1 };
    });
  }

  /** A burst at the device: kind "plant", "defuse" or "detonation" (objective.js deviceEffects). */
  burst(pos, kind) {
    const style = BURSTS[kind];
    if (!style) return;
    const b = oldest(this.bursts);
    b.mesh.position.set(pos[0], pos[1] + 0.25, pos[2]);
    b.mesh.material.color.setHex(style.color);
    b.size = style.size;
    b.life = style.life;
    b.age = 0;
    b.mesh.visible = true;
  }

  /** A tracer from `from` (Vector3, the muzzle) to `to` ([x, y, z]). */
  tracer(from, to) {
    const dir = this.tmp.set(to[0], to[1], to[2]).sub(from);
    const length = dir.length();
    if (length < 1e-3) return;
    dir.divideScalar(length);
    const t = oldest(this.tracers);
    t.from.copy(from);
    t.to.set(to[0], to[1], to[2]);
    t.length = length;
    for (const mesh of [t.core, t.shell]) {
      mesh.position.copy(from);
      mesh.quaternion.setFromUnitVectors(Z_AXIS, dir);
      mesh.visible = true;
    }
    t.age = 0;
  }

  /**
   * A brief flash that stays on the given figure's muzzle. It shows even when the
   * figure is hidden for the first-person camera: the shooter sees its own flash.
   */
  flash(figure) {
    const f = oldest(this.flashes);
    f.figure = figure;
    f.age = 0;
    f.mesh.visible = true;
  }

  /** A marker where a shot hit a player, colored by zone. */
  marker(at, zone) {
    const m = oldest(this.markers);
    m.mesh.position.set(at[0], at[1], at[2]);
    m.mesh.material.color.setHex(ZONE_COLORS[zone] ?? ZONE_COLORS[ZONE_BODY]);
    m.size = zone === ZONE_HEAD ? 1.5 : zone === ZONE_LEGS ? 0.85 : 1;
    m.age = 0;
    m.mesh.visible = true;
  }

  /** An expanding ring on the floor for a footstep or landing sound; kind "death" is a larger, longer one. */
  ring(pos, kind, color) {
    const r = oldest(this.ringPool);
    r.mesh.position.set(pos[0], pos[1] + 0.02, pos[2]);
    r.mesh.material.color.setHex(color);
    r.size = kind === "death" ? 3.2 : kind === "landing" ? 1.8 : 1.1;
    r.life = kind === "death" ? DEATH_RING_LIFE : RING_LIFE;
    r.age = 0;
    r.mesh.visible = true;
  }

  /** Rings show in the overview cameras only. */
  setRingsVisible(visible) {
    this.rings.visible = visible;
  }

  /**
   * Fades and grows the live effects. Each one is drawn at its current age and then
   * aged by `dt`, so a new effect shows at full strength in its first frame even when
   * frames are slow.
   */
  update(dt, cameraPosition) {
    for (const t of this.tracers) {
      if (!alive(t, TRACER_LIFE, [t.core, t.shell])) continue;
      const k = 1 - t.age / TRACER_LIFE;
      t.core.material.opacity = k;
      t.shell.material.opacity = 0.45 * k;
      this.sizeTracer(t, cameraPosition);
      t.age += dt;
    }
    for (const f of this.flashes) {
      if (!alive(f, FLASH_LIFE, [f.mesh])) continue;
      f.figure.muzzle.getWorldPosition(f.mesh.position);
      f.figure.muzzle.getWorldQuaternion(f.mesh.quaternion);
      const k = 1 - f.age / FLASH_LIFE;
      f.mesh.scale.setScalar((0.6 + 0.6 * k) * distanceScale(f.mesh.position, cameraPosition, 0.04, 3));
      f.mesh.material.opacity = k;
      f.age += dt;
    }
    for (const m of this.markers) {
      if (!alive(m, MARKER_LIFE, [m.mesh])) continue;
      const k = m.age / MARKER_LIFE;
      m.mesh.scale.setScalar(m.size * (0.8 + 0.9 * k) * distanceScale(m.mesh.position, cameraPosition, 0.07, 4));
      m.mesh.rotation.y += dt * 6;
      m.mesh.material.opacity = 1 - k * k;
      m.shell.material.opacity = 0.6 * (1 - k * k);
      m.age += dt;
    }
    for (const r of this.ringPool) {
      const life = r.life ?? RING_LIFE;
      if (!alive(r, life, [r.mesh])) continue;
      const k = r.age / life;
      r.mesh.scale.setScalar(r.size * (0.25 + 0.75 * k));
      r.mesh.material.opacity = 0.75 * (1 - k);
      r.age += dt;
    }
    for (const b of this.bursts) {
      if (!alive(b, b.life, [b.mesh])) continue;
      const k = b.age / b.life;
      b.mesh.scale.setScalar(b.size * (0.15 + 0.85 * Math.sqrt(k)));
      b.mesh.material.opacity = 0.85 * (1 - k) * (1 - k);
      b.age += dt;
    }
  }

  /**
   * Tracer width grows with the distance to the camera, so a tracer is a thin line
   * next to the shooter's own camera and still a visible line from far above.
   */
  sizeTracer(t, cameraPosition) {
    const seg = this.tmp.copy(t.to).sub(t.from);
    const k = Math.min(1, Math.max(0, this.tmp2.copy(cameraPosition).sub(t.from).dot(seg) / (t.length * t.length)));
    const nearest = this.tmp2.copy(t.from).addScaledVector(seg, k);
    const width = Math.min(TRACER_MAX_WIDTH, Math.max(TRACER_MIN_WIDTH, nearest.distanceTo(cameraPosition) * TRACER_WIDTH_PER_METER));
    t.core.scale.set(width, width, t.length);
    t.shell.scale.set(width * 2.4, width * 2.4, t.length);
  }

  /** Hides every effect (for a new map or match). */
  clear() {
    for (const t of this.tracers) {
      t.age = Infinity;
      t.core.visible = t.shell.visible = false;
    }
    for (const list of [this.flashes, this.markers, this.ringPool, this.bursts]) {
      for (const e of list) {
        e.age = Infinity;
        e.mesh.visible = false;
      }
    }
  }
}

/** Extra size for small effects seen from far away: 1 up close, growing with distance up to `max`. */
function distanceScale(position, cameraPosition, perMeter, max) {
  return Math.min(max, Math.max(1, position.distanceTo(cameraPosition) * perMeter));
}

/** False (and the meshes hidden) once an effect has outlived `life`. */
function alive(effect, life, meshes) {
  if (effect.age === Infinity) return false;
  if (effect.age < life) return true;
  effect.age = Infinity;
  for (const mesh of meshes) mesh.visible = false;
  return false;
}

/**
 * Seconds the white-out takes to fade once a blindness ends: about the bots' perception delay (0.19 s). Under the
 * third flash rule's flash_blind_mode 1 none: the screen clears on the tick the flash that caught the player ends.
 */
export const WHITE_OUT_FADE = 0.2;

/**
 * The white-out of a person blinded by a flash (abilities design, section 2.14): a white layer over the 3D view,
 * under the HUD (which stays readable: teammates, the objective, the sounds, as a blind bot keeps them). At full
 * opacity while the player is blind; once the blindness ends, it fades out over WHITE_OUT_FADE seconds of game time,
 * so a person never sees what a bot could not. Hidden at once when it should not show at all (`shown` false: not
 * playing, dead, or outside the live phase, when the game's clock stands still and the core's blindness is frozen).
 *
 * update({shown, blind, fade}, time) takes the game time in seconds (a frame's renderTick / tick rate) and returns
 * the opacity (fade: the seconds of the fade, WHITE_OUT_FADE unless given; 0 clears at once); the element, when
 * given, is a full-screen layer placed right after `after` (the canvas), so the HUD is drawn over it.
 */
export class WhiteOut {
  constructor({ after = null } = {}) {
    this.element = null;
    if (after && typeof document !== "undefined") {
      const e = document.createElement("div");
      e.className = "white-out";
      Object.assign(e.style, { position: "fixed", inset: "0", background: "#fff", pointerEvents: "none", opacity: "0" });
      e.hidden = true;
      after.after(e);
      this.element = e;
    }
    this.reset();
  }

  /** Forgets any blindness (a new hello, a jump in time). */
  reset() {
    this.blind = false;
    this.endedAt = null; // game time the last blindness ended, while fading
    this.opacity = 0;
    this.show(0);
  }

  update({ shown, blind, fade = WHITE_OUT_FADE }, time) {
    let level = 0;
    if (!shown) {
      this.blind = false;
      this.endedAt = null;
    } else if (blind) {
      this.blind = true;
      this.endedAt = null;
      level = 1;
    } else if (this.blind && !(fade > 0)) {
      this.blind = false; // no fade: clear on the tick the blindness ends
    } else if (this.blind) {
      this.blind = false;
      this.endedAt = time;
      level = 1;
    } else if (this.endedAt !== null) {
      const k = time >= this.endedAt && fade > 0 ? (time - this.endedAt) / fade : Infinity; // time ran back: gone
      level = k >= 1 - 1e-9 ? 0 : 1 - k;
      if (level === 0) this.endedAt = null;
    }
    this.opacity = level;
    this.show(level);
    return level;
  }

  show(level) {
    if (!this.element) return;
    this.element.hidden = level <= 0;
    this.element.style.opacity = String(level);
  }
}

/** The pool entry that has been in use longest (or is free). */
function oldest(list) {
  let best = list[0];
  for (const e of list) if (e.age > best.age) best = e;
  return best;
}
