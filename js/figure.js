// The player figure: an original humanoid built from boxes and spheres, facing -Z.
// Head, torso and legs follow the hitboxes in hello.body and shrink with crouching. armedfigure.js builds on it: the
// same body in plain flat shapes, with the three weapons in its hands (a game whose hello has `weapons`).
import * as THREE from "../vendor/three.module.js";
import { bodySizes, limbAngles, advanceGait, gaitDistance, stillFor, GAIT_HOLD } from "./pose.js";
import { fallAxis, fallProgress, headSnap, floorHeight, localFall, FALL_TIME } from "./deathpose.js";

export const TEAM_COLORS = [
  { main: 0xf29a2e, limb: 0xc06d1c }, // team 0: light amber
  { main: 0x2c4cb4, limb: 0x1d3076 }, // team 1: deep blue
];
const RIFLE_COLOR = 0x26292f;
const VISOR_COLOR = 0x15171b;

const FADE_DELAY = 0.5; // seconds after death before the body fades to its resting opacity
const FADE_TIME = 0.8;
const DEAD_OPACITY = 0.6;
const FLASH_TIME = 0.12; // the body brightens for this long at the moment of death
const FLASH_STRENGTH = 0.5;
const LIE_LIFT = 0.17; // the body's half thickness: how high the pivot sits when lying down
const SWAY = 0.6; // rifle sway, radians per radian of arm swing
const BOB = 0.3; // rifle bob, radians per radian of arm swing
const LEG_WIDTH = 0.15;
const LEG_SPACING = 0.1;

/** A box mesh stretched from point a to point b (both THREE.Vector3), `thick` wide. */
function limbBetween(a, b, thick, material) {
  const length = a.distanceTo(b);
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(thick, thick, length), material);
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), b.clone().sub(a).normalize());
  return mesh;
}

const HITBOX_MATERIAL = new THREE.LineBasicMaterial({ color: 0x28ff8c, depthTest: false, transparent: true, opacity: 0.9 });

/** Unit shapes as line segments: a cylinder from y 0 to 1 and a sphere of radius 1, scaled to each hitbox part. */
function buildHitbox() {
  const SEGMENTS = 24;
  const ring = (axis, y = 0) => {
    const pts = [];
    for (let i = 0; i < SEGMENTS; i++) {
      for (const k of [i, i + 1]) {
        const a = (k / SEGMENTS) * Math.PI * 2;
        const c = Math.cos(a);
        const s = Math.sin(a);
        pts.push(...(axis === "y" ? [c, y, s] : axis === "x" ? [0, c, s] : [c, s, 0]));
      }
    }
    return pts;
  };
  const lines = (pts) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    const l = new THREE.LineSegments(g, HITBOX_MATERIAL);
    l.renderOrder = 20;
    return l;
  };
  const sides = [];
  for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) sides.push(x, 0, z, x, 1, z);
  const cylinder = () => lines([...ring("y", 0), ...ring("y", 1), ...sides]);
  const group = new THREE.Group();
  group.add(cylinder(), cylinder(), lines([...ring("y"), ...ring("x"), ...ring("z")]));
  return group;
}

export class Figure {
  /**
   * @param {object} body hello.body
   * @param {number} team 0 or 1
   */
  constructor(body, team, boxes = []) {
    this.body = body;
    this.team = team;
    this.boxes = boxes; // map boxes, to find the floor under a body that dies in the air
    this.pendingDeath = null;
    this.death = null;
    this.clock = 0;
    this.deadSince = null;
    this.settleNext = true; // a viewer that joins while someone is dead sees the body lying, not falling
    this.lastPos = null; // where the figure was drawn last frame, for the gait
    this.still = GAIT_HOLD; // seconds since it last moved

    this.root = new THREE.Group(); // at the feet, turned by yaw
    this.fall = new THREE.Group(); // tips the body over when dead
    this.root.add(this.fall);

    this.hitbox = buildHitbox();
    this.hitbox.visible = false;
    this.root.add(this.hitbox);

    // Team-colored disc on the floor, so players stand out from above.
    this.discMaterial = new THREE.MeshBasicMaterial({ color: TEAM_COLORS[team].main, transparent: true, opacity: 0.45, depthWrite: false });
    this.disc = new THREE.Mesh(new THREE.CircleGeometry(0.42, 28), this.discMaterial);
    this.disc.rotation.x = -Math.PI / 2;
    this.disc.position.y = 0.012;
    this.root.add(this.disc);
    this.build(body, TEAM_COLORS[team]);
  }

  /** The body's shapes: hips and legs, torso, neck, head, and the arms and rifle on `aim`. */
  build(body, colors) {
    this.materials = [
      new THREE.MeshLambertMaterial({ color: colors.main }),
      new THREE.MeshLambertMaterial({ color: colors.limb }),
      new THREE.MeshLambertMaterial({ color: RIFLE_COLOR }),
      new THREE.MeshBasicMaterial({ color: VISOR_COLOR }),
    ];
    const [main, limb, rifle, visor] = this.materials;

    // Legs: thigh and shin, each half the standing legs height, hanging from the hips.
    const half = body.stand_legs_top / 2;
    this.hips = new THREE.Group();
    this.fall.add(this.hips);
    this.legs = [-1, 1].map((sideX) => {
      const hip = new THREE.Group();
      hip.position.x = sideX * LEG_SPACING;
      const thigh = new THREE.Mesh(new THREE.BoxGeometry(LEG_WIDTH, half, LEG_WIDTH + 0.02), limb);
      thigh.position.y = -half / 2;
      const knee = new THREE.Group();
      knee.position.y = -half;
      const shin = new THREE.Mesh(new THREE.BoxGeometry(LEG_WIDTH - 0.02, half, LEG_WIDTH), limb);
      shin.position.y = -half / 2;
      const foot = new THREE.Mesh(new THREE.BoxGeometry(LEG_WIDTH, 0.07, 0.26), rifle);
      foot.position.set(0, -half + 0.035, -0.06); // points forward (-Z)
      knee.add(shin, foot);
      hip.add(thigh, knee);
      this.hips.add(hip);
      return { hip, knee };
    });

    // Torso: a unit-height box scaled to span the body hitbox.
    const torsoWidth = body.body_radius * 1.8;
    this.torso = new THREE.Mesh(new THREE.BoxGeometry(torsoWidth, 1, body.body_radius), main);
    this.fall.add(this.torso);
    this.neck = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 1, 10), limb);
    this.fall.add(this.neck);

    // Head: a sphere at the head hitbox, with a dark visor on its front.
    this.head = new THREE.Group();
    const r = body.head_radius;
    this.head.add(new THREE.Mesh(new THREE.SphereGeometry(r, 20, 14), main));
    const visorMesh = new THREE.Mesh(new THREE.BoxGeometry(r * 1.5, r * 0.55, r * 0.5), visor);
    visorMesh.position.set(0, r * 0.12, -r * 0.78);
    this.head.add(visorMesh);
    this.fall.add(this.head);

    // Arms and rifle pivot together at the shoulders and follow pitch.
    this.aim = new THREE.Group();
    this.aim.rotation.order = "YXZ";
    this.fall.add(this.aim);
    const sx = torsoWidth / 2 + 0.03;
    const v = (x, y, z) => new THREE.Vector3(x, y, z);
    this.rifle = new THREE.Group(); // drops beside the body when it dies
    this.aim.add(this.rifle);
    this.rifle.add(new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.11, 0.62), rifle).translateX(0.12).translateY(-0.1).translateZ(-0.36));
    this.rifle.add(new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.035, 0.3), rifle).translateX(0.12).translateY(-0.08).translateZ(-0.8));
    this.rifle.add(new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.14, 0.07), rifle).translateX(0.12).translateY(-0.2).translateZ(-0.38));
    this.muzzle = new THREE.Object3D();
    this.muzzle.position.set(0.12, -0.08, -0.96);
    this.rifle.add(this.muzzle);
    const armThick = 0.09;
    // Right arm to the grip, left arm to the front of the rifle.
    this.aim.add(limbBetween(v(sx, 0, 0), v(sx + 0.02, -0.24, -0.1), armThick, limb));
    this.aim.add(limbBetween(v(sx + 0.02, -0.24, -0.1), v(0.12, -0.13, -0.24), armThick, limb));
    this.aim.add(limbBetween(v(-sx, 0, 0), v(-0.14, -0.25, -0.26), armThick, limb));
    this.aim.add(limbBetween(v(-0.14, -0.25, -0.26), v(0.1, -0.12, -0.52), armThick, limb));
    for (const s of [-1, 1]) {
      const shoulder = new THREE.Mesh(new THREE.SphereGeometry(0.07, 12, 8), main);
      shoulder.position.set(s * sx, 0, 0);
      this.aim.add(shoulder);
    }
  }

  /** Shows or hides the figure (the first-person camera hides its own player). */
  setHidden(hidden) {
    this.root.visible = !hidden;
  }

  /**
   * Poses the figure for an interpolated player state.
   * @param {object} p player from the timeline frame
   * @param {number} dt seconds since the last frame
   * @param {number} now seconds, for the death animation
   */
  update(p, dt, now) {
    this.root.position.set(p.pos[0], p.pos[1], p.pos[2]);
    this.root.rotation.y = p.yaw;

    const sizes = bodySizes(this.body, p.crouch);
    // The legs follow the ground the figure actually covered, so a frozen world, a paused replay
    // and a stalled frame have still legs and a replay at 4x has four times the cadence.
    const moved = p.alive ? gaitDistance(this.lastPos, p.pos) : 0;
    this.lastPos = [p.pos[0], p.pos[1], p.pos[2]];
    this.still = p.alive ? stillFor(this.still, moved, dt) : GAIT_HOLD;
    const speed = this.still < GAIT_HOLD ? Math.hypot(p.vel[0], p.vel[2]) : 0;
    this.clock = advanceGait(this.clock, moved) % (2 * Math.PI);
    const a = limbAngles({ speed, clock: this.clock, on_ground: p.on_ground || !p.alive, crouch: p.crouch }, this.body);

    this.hips.position.y = sizes.legsTop;
    this.legs[0].hip.rotation.x = a.hipL;
    this.legs[0].knee.rotation.x = -a.kneeL;
    this.legs[1].hip.rotation.x = a.hipR;
    this.legs[1].knee.rotation.x = -a.kneeR;

    const torsoHeight = sizes.bodyTop - sizes.legsTop;
    this.torso.position.y = sizes.legsTop + torsoHeight / 2;
    this.torso.scale.y = torsoHeight;
    const neckBottom = sizes.bodyTop - 0.02;
    const neckTop = sizes.headY - sizes.headRadius * 0.6;
    this.neck.position.y = (neckBottom + neckTop) / 2;
    this.neck.scale.y = Math.max(0.01, neckTop - neckBottom);
    this.head.position.y = sizes.headY;
    this.aim.position.y = sizes.bodyTop - 0.08;

    if (this.hitbox.visible) this.updateHitbox(p, sizes);
    const dying = this.updateDeath(p, now);
    if (dying === null) {
      this.head.rotation.x = p.pitch;
      // The rifle follows the view plus recoil, and sways a little with the stride.
      this.aim.rotation.x = p.pitch + p.recoil_pitch + Math.abs(a.shoulderR) * BOB;
      this.aim.rotation.y = p.recoil_yaw + a.shoulderR * SWAY;
    }
    this.pose(p, dt, a, dying);
  }

  /** What another figure adds to a frame: `a` the limb angles, `dying` the fall's progress or null. Nothing here. */
  pose() {}

  /** Shows or hides the hitbox outlines (debug overlay). */
  setHitboxVisible(visible) {
    this.hitbox.visible = visible;
  }

  /** Fits the outlines to the hitboxes the simulation uses for the current crouch; a dead body has none. */
  updateHitbox(p, sizes) {
    const [legs, body, head] = this.hitbox.children;
    legs.visible = body.visible = head.visible = p.alive;
    legs.scale.set(sizes.legsRadius, sizes.legsTop, sizes.legsRadius);
    body.position.y = sizes.legsTop;
    body.scale.set(sizes.bodyRadius, sizes.bodyTop - sizes.legsTop, sizes.bodyRadius);
    head.position.y = sizes.headY;
    head.scale.setScalar(sizes.headRadius);
  }

  /**
   * Says how the next death looks: `dir` is the bullet's horizontal direction of travel
   * ([x, z] unit vector, world space), `headshot` snaps the head back. Call before update()
   * with the frame in which the kill event arrives.
   */
  startDeath({ dir, headshot }) {
    this.pendingDeath = { dir, headshot };
  }

  /**
   * Tips the figure over along the bullet's direction while dead, flashes it, drops the rifle
   * beside it and leaves it lying, a little transparent. Returns the fall progress (0 to 1),
   * or null when alive.
   */
  updateDeath(p, now) {
    if (p.alive) {
      if (this.deadSince !== null) this.revive();
      this.pendingDeath = null;
      this.settleNext = false;
      return null;
    }
    if (this.deadSince === null) {
      // After a jump in time a body that is already dead lies where it fell instead of falling again.
      const settled = this.settleNext && this.pendingDeath === null;
      this.beginDeath(p, settled ? now - 10 : now);
    }
    this.settleNext = false;
    const d = this.death;
    const t = now - this.deadSince;
    const f = fallProgress(t);

    // Body: tip about the feet along the fall direction; sink to the floor if it died in the air.
    this.fall.quaternion.setFromAxisAngle(d.axis, (Math.PI / 2) * f);
    this.fall.position.y = LIE_LIFT * f;
    this.root.position.y = d.floor + (d.y0 - d.floor) * (1 - f) ** 2;

    // Head, arms and legs: the head snaps back on a headshot; arms are thrown up over the head
    // when falling forward and drop along the body when falling backward.
    this.head.rotation.x = d.headshot ? headSnap(t) : 0;
    this.aim.rotation.x = (1.2 * Math.max(0, d.local.forward) - 1.35 * Math.max(0, -d.local.forward)) * f;
    this.aim.rotation.y = 0;
    for (const leg of this.legs) leg.knee.rotation.x = -0.7 * Math.max(0, d.local.forward) * f;

    // The rifle leaves the hands and settles on the floor beside the body.
    const r = this.rifle;
    r.position.lerpVectors(d.rifleFrom, d.rifleTo, f);
    r.position.y += Math.sin(Math.PI * Math.min(1, f)) * 0.25;
    r.quaternion.slerpQuaternions(d.rifleQFrom, d.rifleQTo, f);

    // The brightening at the instant of death.
    const flash = FLASH_STRENGTH * Math.max(0, 1 - t / FLASH_TIME);
    for (const m of this.materials.slice(0, 3)) m.emissive.setRGB(flash, flash, flash);

    const fade = Math.min(1, Math.max(0, (t - FADE_DELAY) / FADE_TIME));
    this.setOpacity(1 - (1 - DEAD_OPACITY) * fade);
    return f;
  }

  beginDeath(p, now) {
    this.deadSince = now;
    this.disc.visible = false;
    const info = this.pendingDeath ?? { dir: [Math.sin(p.yaw), Math.cos(p.yaw)], headshot: false }; // thrown backward
    this.pendingDeath = null;
    const dir = info.dir;
    const local = localFall(dir, p.yaw);
    const side = Math.abs(local.right) < 1e-6 ? 1 : Math.sign(local.right); // the rifle lands beside the body
    // In the figure's frame: x right, -z forward. The body lies along (local.right, -local.forward).
    const tx = local.right;
    const tz = -local.forward;
    const rifleTo = new THREE.Vector3(tx * 0.3 - tz * 0.55 * side, 0.05, tz * 0.3 + tx * 0.55 * side);
    // Lie flat with the barrel along the fall direction.
    const flat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(-tx, -tz));
    this.root.updateMatrixWorld(true);
    this.root.attach(this.rifle); // keeps its pose, now free of the falling body
    this.death = {
      dir,
      local,
      headshot: info.headshot,
      axis: new THREE.Vector3(...fallAxis(dir, p.yaw)),
      y0: p.pos[1],
      floor: floorHeight(this.boxes, p.pos[0], p.pos[2], p.pos[1]),
      rifleFrom: this.rifle.position.clone(),
      rifleTo,
      rifleQFrom: this.rifle.quaternion.clone(),
      rifleQTo: flat,
    };
  }

  /** Forgets the death in progress; call when time jumps (a replay seek). */
  reset() {
    this.lastPos = null;
    this.still = GAIT_HOLD;
    if (this.deadSince !== null) this.revive();
    this.pendingDeath = null;
    this.settleNext = true;
  }

  revive() {
    this.deadSince = null;
    this.death = null;
    this.fall.quaternion.identity();
    this.fall.position.y = 0;
    this.aim.add(this.rifle);
    this.rifle.position.set(0, 0, 0);
    this.rifle.quaternion.identity();
    for (const m of this.materials.slice(0, 3)) m.emissive.setRGB(0, 0, 0);
    this.disc.visible = true;
    this.setOpacity(1);
  }

  setOpacity(opacity) {
    for (const m of this.materials) {
      const transparent = opacity < 1;
      if (m.transparent !== transparent) {
        m.transparent = transparent;
        m.needsUpdate = true;
      }
      m.opacity = opacity;
    }
  }

  /** World position of the rifle's muzzle; call after update() and updateMatrixWorld(). */
  muzzlePosition(out) {
    return this.muzzle.getWorldPosition(out);
  }

  dispose() {
    this.root.traverse((o) => o.geometry?.dispose());
    for (const m of this.materials) m.dispose();
    this.discMaterial.dispose(); // HITBOX_MATERIAL is shared by every figure and lives as long as the page
  }
}
