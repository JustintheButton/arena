// The player figure of a game with the three weapons: the same body (every size and height is figure.js's, from the
// server) in plain flat shapes, its arms bent to whatever it holds. It shows the weapon held, the switch, the reload, a shot,
// a swing and the hands on the device, from the player's own fields and the frame's events; nothing is shown of a
// player that the figure itself does not show.
import * as THREE from "../vendor/three.module.js";
import { FALL_TIME } from "./deathpose.js";
import { Figure } from "./figure.js";
import { Spring, Springs, sampleTrack } from "./springs.js";
import { BLACK, GLOVE, Pieces, TEAM, thirdPersonModel, weaponModel } from "./weaponmodels.js";
import { KNIFE, RIFLE, SIDEARM, drawProgress, heldBy, reloadProgress, weaponRule } from "./weapons.js";

const LEG_WIDTH = 0.15;
const LEG_SPACING = 0.1;
const ARM = 0.09; // thickness
const UPPER = 0.34; // m, shoulder to elbow
const FORE = 0.36; // elbow to grip

// Where a weapon is held, from the middle of the shoulders: [x, y, z, rx, ry, rz], and its size there (the small ones
// a little larger than in one's own hands, so they read across the map; none reaches as far as the rifle).
const HOLD = [
  [0.12, -0.088, -0.3, 0, 0, 0],
  [0.045, -0.035, -0.46, 0, 0, 0],
  [0.2, -0.17, -0.33, 0.62, 0.3, 0.15],
];
const SCALE = [1, 1.3, 1.4];
const HIP = [0.25, -0.5, -0.06, -1.25, 0.1, 0]; // where a weapon comes from and goes to
const USE = [0.27, -0.44, -0.16, -1.1, 0.15, 0]; // held aside while the left hand is on the device
const GUARD = [-0.15, -0.16, -0.32]; // the left hand beside the knife
const REACH = [-0.02, -0.66, -0.46]; // ...and down at the device
const BELT = [-0.2, -0.56, -0.1]; // ...and at a fresh magazine

// The swings, in seconds: the hand's offset from HOLD[KNIFE]. The backhand is the slash mirrored.
const SLASH = [
  [0, 0.12, 0.14, -0.06, -0.2, -0.9, -0.9], [0.08, -0.36, 0.02, -0.16, -0.7, 0.9, -1.4], [0.16, -0.44, -0.08, -0.06, -0.7, 1.2, -1.2],
  [0.32, -0.3, -0.08, 0, -0.4, 0.4, -0.6], [0.55, 0, 0, 0, 0, 0, 0],
];
const BACKHAND = [
  [0, -0.4, 0.06, -0.08, -0.6, 1.0, 1.0], [0.08, 0.02, 0.06, -0.16, -0.7, -0.9, 1.4], [0.16, 0.12, -0.02, -0.04, -0.7, -1.2, 1.1],
  [0.4, 0, 0, 0, 0, 0, 0],
];
const STAB = [
  [0, -0.08, 0.06, 0.04, -0.6, -0.25, -0.6], [0.05, -0.16, 0.1, -0.34, -0.62, -0.3, -1.1], [0.15, -0.16, 0.08, -0.34, -0.6, -0.3, -1.2],
  [0.42, 0, 0, 0, 0, 0, 0],
];
const SWING_TIME = 0.55;
const DROP_TIME = 0.46; // seconds a dead player's weapon is in the air

const FORWARD = new THREE.Vector3(0, 0, -1);
const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();
const tmpC = new THREE.Vector3();
const tmpD = new THREE.Vector3();
const tmpE = new THREE.Vector3();
const target = new Float64Array(6);
const shapes = new Map();

function once(key, make) {
  let v = shapes.get(key);
  if (!v) shapes.set(key, (v = make()));
  return v;
}

/** The torso, one metre tall about its middle: the figure stretches it to the hitbox. */
function torso(width, depth, team) {
  return once(`torso${width}|${depth}|${team}`, () => {
    const w = width / 2;
    const d = depth / 2;
    return new Pieces().block([-w, -0.5, -d], [w, 0.5, d], TEAM[team].main, { bevel: 0.02 }).build();
  });
}

function head(r, team) {
  return once(`head${r}|${team}`, () => {
    const p = new Pieces();
    p.add(new THREE.IcosahedronGeometry(r, 2), TEAM[team].main);
    p.block([-r * 0.75, -r * 0.155, r * 0.53], [r * 0.75, r * 0.395, r * 1.03], BLACK, { bevel: 0.01 }); // the visor, where it was
    return p.build();
  });
}

function legs(half, team) {
  return once(`legs${half}|${team}`, () => {
    const t = TEAM[team];
    const w = LEG_WIDTH / 2;
    const thigh = new Pieces().block([-w, -half, -w - 0.01], [w, 0, w + 0.01], t.dark, { bevel: 0.014 });
    const shin = new Pieces();
    shin.block([-w + 0.01, -half + 0.05, -w], [w - 0.01, 0.02, w], t.dark, { bevel: 0.012 });
    shin.block([-w, -half, -0.07], [w, -half + 0.08, 0.19], BLACK, { bevel: 0.012 }); // boot
    return { thigh: thigh.build(), shin: shin.build() };
  });
}

/** An arm in two parts, each from its joint along -Z: the upper with the shoulder, the lower with the hand. */
function arms(team) {
  return once(`arms${team}`, () => {
    const t = TEAM[team];
    const w = ARM / 2;
    const upper = new Pieces();
    upper.block([-w, -w, 0], [w, w, UPPER], t.dark, { bevel: 0.012 });
    upper.block([-0.066, -0.066, -0.06], [0.066, 0.066, 0.075], t.main, { bevel: 0.026 }); // shoulder
    const lower = new Pieces();
    lower.block([-w, -w, -0.02], [w, w, FORE - 0.06], t.dark, { bevel: 0.012 });
    lower.block([-0.042, -0.042, FORE - 0.075], [0.042, 0.042, FORE + 0.035], GLOVE, { bevel: 0.014 }); // hand
    return { upper: upper.build(), lower: lower.build() };
  });
}

export class ArmedFigure extends Figure {
  /** weapons: the hello's. */
  constructor(body, team, boxes, { weapons }) {
    super(body, team, boxes);
    this.weapons = weapons;
    this.using = false; // main.js: the player plants or defuses now
    this.shown = -1;
    this.setWeapon(RIFLE);
    this.restAt(RIFLE);
  }

  build(body) {
    this.material = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.materials = [this.material];
    const { team } = this;
    const mesh = (geometry) => new THREE.Mesh(geometry, this.material);

    const half = body.stand_legs_top / 2;
    const { thigh, shin } = legs(half, team);
    this.hips = new THREE.Group();
    this.fall.add(this.hips);
    this.legs = [-1, 1].map((side) => {
      const hip = new THREE.Group();
      hip.position.x = side * LEG_SPACING;
      const knee = new THREE.Group();
      knee.position.y = -half;
      knee.add(mesh(shin));
      hip.add(mesh(thigh), knee);
      this.hips.add(hip);
      return { hip, knee };
    });
    this.torso = mesh(torso(body.body_radius * 1.8, body.body_radius, team));
    this.neck = mesh(once(`neck${team}`, () => new Pieces().rod(-0.5, 0.5, 0.06, 0.05, 8, TEAM[team].dark).build().rotateX(Math.PI / 2)));
    this.head = mesh(head(body.head_radius, team));
    this.aim = new THREE.Group();
    this.aim.rotation.order = "YXZ";
    this.fall.add(this.torso, this.neck, this.head, this.aim);

    this.rifle = new THREE.Group(); // the weapon in hand, whichever it is; it drops when the player falls
    this.rifle.rotation.order = "YXZ";
    this.gunMesh = mesh(undefined);
    this.magMesh = mesh(undefined);
    this.rifle.add(this.gunMesh, this.magMesh);
    this.muzzle = new THREE.Object3D();
    this.rifle.add(this.muzzle);
    this.port = new THREE.Object3D();
    this.rifle.add(this.port);
    const { upper, lower } = arms(team);
    this.arms = [-1, 1].map((side) => {
      const arm = { side, upper: mesh(upper), lower: mesh(lower), hand: new THREE.Vector3() };
      this.aim.add(arm.upper, arm.lower);
      return arm;
    });
    this.shoulder = body.body_radius * 0.9 + 0.03;
    this.aim.add(this.rifle);

    this.hold = new Springs(6);
    this.left = new Springs(3);
    this.kick = new Spring();
    this.swing = null;
    this.swingAge = Infinity;
    this.work = 0; // the clock of the hand on the device
    this.dropped = null; // the weapon's way to the floor
    this.standing = false; // the body has not hit the floor yet...
    this.landed = false; // ...and does so on this very frame
    this.inverse = new THREE.Matrix4();
    this.flat = new THREE.Quaternion();
    this.handsFrom = this.arms.map(() => new THREE.Vector3());
  }

  setWeapon(id) {
    if (this.shown === id) return;
    this.shown = id;
    const m = weaponModel(id);
    const g = thirdPersonModel(id);
    this.model = m;
    this.gunMesh.geometry = g;
    this.magMesh.visible = m.mag !== null;
    if (m.mag) this.magMesh.geometry = m.mag;
    this.rifle.scale.setScalar(SCALE[id]);
    this.muzzle.position.set(...m.muzzle);
    this.port.position.set(...m.port);
  }

  /** Stands still at once with a weapon in hand. */
  restAt(id) {
    this.hold.set(HOLD[id]);
    this.left.set(this.leftRest(id, tmpA).toArray());
    this.kick.set(0);
    this.swing = null;
    this.swingAge = Infinity;
  }

  leftRest(id, out) {
    if (id === KNIFE) return out.set(...GUARD);
    const s = weaponModel(id).support;
    const h = HOLD[id];
    return out.set(h[0] + s[0] * SCALE[id], h[1] + s[1] * SCALE[id], h[2] + s[2] * SCALE[id]);
  }

  /** The figure fired. */
  fired() {
    this.kick.kick(this.shown === SIDEARM ? 1.5 : 1.1);
  }

  /** The figure swung its knife; two in a row go across and back. */
  swung(back) {
    this.swing = back ? STAB : this.swing === SLASH && this.swingAge < 0.95 ? BACKHAND : SLASH;
    this.swingAge = 0;
  }

  reset() {
    super.reset();
    this.restAt(Math.max(0, this.shown));
  }

  pose(p, dt, a, dying) {
    if (dying !== null) {
      this.poseFallen(dying);
      return;
    }
    this.landed = false;
    const id = heldBy(p);
    const rule = weaponRule(this.weapons, id);
    if (id !== this.shown) {
      this.setWeapon(id);
      for (let i = 0; i < 6; i++) this.hold.list[i].set(HIP[i]); // it comes up from the hip, the old one is gone
      this.swing = null;
    }
    this.swingAge += dt;
    const draw = drawProgress(p.draw_left ?? 0, rule.draw);
    const reload = id === KNIFE ? null : reloadProgress(p.reload_left, rule.reload ?? 0);
    const rest = HOLD[id];
    for (let i = 0; i < 6; i++) target[i] = rest[i];
    let response = 0.13;
    this.leftRest(id, tmpA);
    let magOut = false;
    let magSeen = this.model.mag !== null;
    if (this.using) {
      for (let i = 0; i < 6; i++) target[i] = USE[i];
      tmpA.set(REACH[0], REACH[1] - (this.aim.position.y < 1.1 ? -0.3 : 0), REACH[2]);
      response = 0.24;
    } else if (draw < 1) {
      const k = Math.min(1, draw / 0.75);
      for (let i = 0; i < 6; i++) target[i] = HIP[i] + (rest[i] - HIP[i]) * k * k * (3 - 2 * k);
      response = 0.1;
    } else if (reload !== null) {
      const tip = Math.min(1, Math.min(reload / 0.12, (1 - reload) / 0.12));
      target[1] += 0.03 * tip;
      target[2] += 0.05 * tip;
      target[3] += 0.38 * tip;
      target[4] += 0.22 * tip;
      target[5] -= 0.35 * tip;
      if (reload > 0.12 && reload < 0.62) {
        magOut = reload > 0.18;
        magSeen = reload < 0.27 || reload > 0.45;
        if (reload > 0.2 && reload < 0.48) tmpA.set(...BELT);
        else tmpA.set(rest[0] - 0.02, rest[1] - 0.12 * SCALE[id], rest[2] - (id === RIFLE ? 0.1 : 0.02));
      }
    } else if (this.swing !== null && id === KNIFE) {
      if (this.swingAge > SWING_TIME) this.swing = null;
      else {
        sampleTrack(this.swing, this.swingAge, target);
        for (let i = 0; i < 6; i++) target[i] += rest[i];
        response = 0.05;
      }
    }
    const h = this.hold.step(target, response, 1, dt);
    const push = this.kick.step(0, 0.14, 0.75, dt);
    const pump = id === KNIFE && this.swing === null ? a.shoulderR : 0; // the knife hand runs with the arms
    this.rifle.position.set(h[0], h[1], h[2] + push + 0.75 * pump);
    this.rifle.rotation.set(h[3] + 1.4 * push, h[4], h[5]);
    this.rifle.updateMatrix();
    target[0] = tmpA.x;
    this.work = this.using ? this.work + dt * 16 : 0;
    target[1] = tmpA.y + 0.03 * Math.sin(this.work);
    target[2] = tmpA.z - 0.75 * pump;
    const l = this.left.step(target, 0.13, 1, dt);

    // Hands: the right on the grip, the left where the spring has it.
    const [left, right] = this.arms;
    right.hand.set(id === KNIFE ? 0.008 : 0.004, id === KNIFE ? 0 : -0.06, id === KNIFE ? 0.03 : 0.045).applyMatrix4(this.rifle.matrix);
    left.hand.set(l[0], l[1], l[2]);
    this.reach(right);
    this.reach(left);
    if (this.model.mag) this.poseMagazine(left.hand, magOut, magSeen);
  }

  /** The magazine in its place, or in the left hand. */
  poseMagazine(hand, out, seen) {
    this.magMesh.visible = seen;
    const at = this.model.magAt;
    if (!out) {
      this.magMesh.position.set(at[0], at[1], at[2]);
      return;
    }
    this.inverse.copy(this.rifle.matrix).invert();
    this.magMesh.position.copy(hand).applyMatrix4(this.inverse);
    this.magMesh.position.y += 0.06;
  }

  /** Bends an arm from its shoulder to its hand, the elbow down and out. */
  reach(arm) {
    const s = tmpB.set(arm.side * this.shoulder, 0, 0);
    const d = tmpC.copy(arm.hand).sub(s);
    const length = Math.max(0.05, d.length());
    d.divideScalar(length);
    const l = Math.min(length, UPPER + FORE - 0.002);
    const along = (UPPER * UPPER - FORE * FORE + l * l) / (2 * l);
    const out = Math.sqrt(Math.max(0, UPPER * UPPER - along * along));
    const bend = tmpD.set(arm.side * 0.45, -1, 0.12); // the elbow's way, square to the arm
    bend.addScaledVector(d, -bend.dot(d)).normalize();
    const elbow = tmpE.copy(s).addScaledVector(d, along).addScaledVector(bend, out);
    arm.upper.position.copy(s);
    arm.upper.quaternion.setFromUnitVectors(FORWARD, tmpD.copy(elbow).sub(s).normalize());
    arm.lower.position.copy(elbow);
    arm.lower.quaternion.setFromUnitVectors(FORWARD, tmpD.copy(arm.hand).sub(elbow).normalize());
  }

  // ---- the fall: figure.js tips the body and fades it; here the knees give, the arms fly and the weapon tumbles ----

  beginDeath(p, now) {
    this.kick.set(0);
    super.beginDeath(p, now);
    const d = this.death;
    const from = this.rifle.position;
    const far = 0.55 + 0.25 * Math.abs(Math.sin(p.pos[0] * 7.1 + p.pos[2] * 3.3)); // not every weapon lands in the same spot
    const side = Math.sign(d.rifleTo.x * -d.local.forward + d.rifleTo.z * -d.local.right) || 1;
    this.dropped = {
      x0: from.x, y0: from.y, z0: from.z,
      x1: from.x + d.local.right * far * 0.7 + side * 0.3,
      z1: from.z - d.local.forward * far * 0.7,
      q0: this.rifle.quaternion.clone(),
    };
    this.flat.setFromEuler(new THREE.Euler(0, 2.2 + 2 * Math.abs(Math.sin(p.pos[2] * 5.7)), Math.PI / 2, "YXZ")); // on its side
    this.standing = true;
    this.arms.forEach((arm, k) => this.handsFrom[k].copy(arm.hand));
  }

  poseFallen(f) {
    const d = this.death;
    const back = Math.max(0, -d.local.forward);
    const front = Math.max(0, d.local.forward);
    // The knees give way at once and stay a little bent, one more than the other.
    const buckle = Math.sin(Math.PI * Math.min(1, f)) * 0.5;
    this.legs.forEach((leg, k) => {
      leg.hip.rotation.x = (buckle + (k ? 0.5 : 0.12) * f) * (back > 0.3 ? 1 : 0.4);
      leg.knee.rotation.x = -(buckle * 1.6 + (k ? 0.95 : 0.2) * f) * (back > 0.3 ? 1 : 0.7) - 0.5 * front * f;
    });
    // The arms leave the weapon and end up spread.
    this.aim.rotation.set(0, 0, 0);
    this.arms.forEach((arm, k) => {
      const s = arm.side;
      tmpA.set(s * (0.62 - 0.12 * k), back > 0.3 ? 0.3 - 0.35 * k : 0.34, back > 0.3 ? 0.06 : -0.12);
      arm.hand.copy(this.handsFrom[k]).lerp(tmpA, f);
      this.reach(arm);
    });
  }

  updateDeath(p, now) {
    const f = super.updateDeath(p, now);
    if (f === null) return null;
    const t = now - this.deadSince;
    this.landed = this.standing && t >= FALL_TIME * 0.7 && t < 1;
    if (t >= FALL_TIME * 0.7) this.standing = false;
    // The weapon: thrown up and along, one bounce, flat on the floor.
    const w = this.dropped;
    const k = Math.min(1, t / DROP_TIME);
    const ease = 1 - (1 - k) * (1 - k);
    const floor = this.death.floor + 0.045 - this.root.position.y;
    const hop = Math.min(1, Math.max(0, (t - DROP_TIME) / 0.16));
    const arc = 0.95 * k * (1 - k) + 0.07 * Math.sin(Math.PI * hop);
    this.rifle.position.set(w.x0 + (w.x1 - w.x0) * ease, w.y0 + (floor - w.y0) * k * k + arc, w.z0 + (w.z1 - w.z0) * ease);
    this.rifle.quaternion.slerpQuaternions(w.q0, this.flat, k);
    return f;
  }

  revive() {
    super.revive();
    this.dropped = null;
    this.standing = false;
    this.restAt(Math.max(0, this.shown));
  }

  portPosition(out) {
    return this.port.getWorldPosition(out);
  }

  dispose() {
    // The shapes are shared by every figure and live as long as the page: only what is this figure's own goes.
    this.hitbox.traverse((o) => o.geometry?.dispose());
    this.disc.geometry.dispose();
    for (const m of this.materials) m.dispose();
    this.discMaterial.dispose();
  }
}
