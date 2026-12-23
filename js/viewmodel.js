// The first-person view of the weapon and the hands: a small scene of its own, drawn over the finished picture with a
// narrower lens (so the weapon is not stretched at the picture's edge) and its own depth (so it never sinks into a
// wall). viewmotion.js says where everything is; this file holds the shapes and draws them.
//
// It keeps to the lower right, clear of the crosshair, and shows nothing about anybody else. Looking down the sights
// (sights.js) brings the weapon to the middle, its sight round the crosshair.
import * as THREE from "../vendor/three.module.js";
import { KNIFE, RIFLE, SIDEARM } from "./weapons.js";
import { REST, ViewMotion } from "./viewmotion.js";
import { BLACK, GLOVE, Pieces, SILVER, SLEEVE, STEEL, TEAM, canister, forearm, leftHand, rightHand, weaponModel } from "./weaponmodels.js";

const FOV = 50; // degrees, up and down: the lens of the hands, not of the game
const EDGE = 0x0b0c0e;
const STEADIED = 0.3; // how much of the weapon's own movement is left with it at the eye
const FLASH_TIME = 0.045; // seconds a muzzle flash stands
const TRAIL_TIME = 0.085; // seconds the blade's trail lasts behind it...
const TRAIL_POINTS = 28; // ...and the places it is drawn through
// Where the elbows are, from the eye: off the picture, below it.
const ELBOW_R = new THREE.Vector3(0.36, -0.36, -0.02);
const ELBOW_L = new THREE.Vector3(-0.2, -0.46, -0.06);
// The left hand when it is not on the weapon: beside the knife's hand, or up with a canister.
const GUARD = { pos: new THREE.Vector3(-0.16, -0.235, -0.36), turn: new THREE.Euler(0.5, -0.5, -0.5) };
const HELD_UP = { pos: new THREE.Vector3(-0.175, -0.125, -0.42), turn: new THREE.Euler(0.25, -0.35, -0.15) };
const HELD_UP_TURN = new THREE.Quaternion().setFromEuler(HELD_UP.turn);
const RAISED = { map: [0, -0.05, -0.62], plant: [0, -0.185, -0.46], defuse: [0, -0.17, -0.44] };

const Z = new THREE.Vector3(0, 0, 1);

/** Ink lines along a shape's sharp edges, as the map's boxes have them. */
function edges(geometry, material) {
  return new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 40), material);
}

/** A flat star of `points` in the XY plane, in two colours (an outer star, a smaller one on it). */
export function starGeometry(points, outer, inner, hexOut, hexIn) {
  const p = new Pieces();
  for (const [scale, hex, z] of [[1, hexOut, 0], [0.55, hexIn, 0.002]]) {
    const at = (k) => {
      const r = (k % 2 ? inner : outer) * scale;
      const a = (k / points) * Math.PI;
      return [Math.sin(a) * r, Math.cos(a) * r, z];
    };
    const v = [];
    for (let k = 0; k < 2 * points; k++) v.push(0, 0, z, ...at(k + 1), ...at(k));
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
    p.add(g, hex);
  }
  return p.build();
}

/** The hands on something other than a weapon, one piece: the smoke map's board, the device, the tool that defuses it. */
function holding(kind, team) {
  const p = new Pieces();
  const sleeve = (x, y, z, rx, ry, rz, curled = false) => {
    const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)).setPosition(x, y, z);
    const arm = new Pieces();
    arm.rod(-0.03, 0.02, 0.03, 0.028, 6, BLACK);
    arm.rod(-0.5, -0.026, 0.06, 0.039, 6, SLEEVE);
    arm.rod(-0.066, -0.06, 0.0425, 0.042, 6, TEAM[team].main);
    arm.slab([[0.09, 0.012], [0.09, -0.012], [0.0, -0.024], [-0.01, 0.02]], 0.07, GLOVE, { bevel: 0.01 });
    const finger = curled ? [[0.108, 0.004], [0.104, -0.044], [0.05, -0.05], [0.05, -0.034], [0.082, -0.028], [0.084, 0.006]]
      : [[0.13, 0.008], [0.13, -0.009], [0.08, -0.011], [0.08, 0.01]];
    for (let i = 0; i < 4; i++) arm.slab(finger, 0.0155, BLACK, { x: -0.027 + i * 0.018, bevel: 0.005 });
    const g = arm.build();
    g.applyMatrix4(m);
    p.position.push(...g.attributes.position.array);
    p.normal.push(...g.attributes.normal.array);
    p.color.push(...g.attributes.color.array);
    g.dispose();
  };
  if (kind === "map") {
    // A board a little larger than the drawn map (viewmodel fits it to the page's canvas), a hand on each side.
    p.block([-0.5, -0.5, 0], [0.5, 0.5, 0.012], BLACK, { bevel: 0 });
  } else if (kind === "plant") {
    p.block([-0.12, -0.04, -0.07], [0.12, 0.03, 0.09], BLACK, { bevel: 0.012 });
    p.block([-0.1, 0.03, -0.055], [0.03, 0.036, 0.075], SILVER, { bevel: 0.003 });
    p.rod(0.07, 0.075, 0.004, 0.004, 5, BLACK, 0.1, 0.05);
    sleeve(-0.16, -0.045, 0.06, 0.35, -0.75, 0.3);
    sleeve(0.13, 0.055, 0.13, -0.25, 0.42, -0.15);
  } else {
    p.slab([[-0.05, 0.012], [-0.05, -0.012], [0.1, -0.012], [0.12, -0.004], [0.12, 0.004], [0.1, 0.012]], 0.03, BLACK, { x: 0.05, bevel: 0.005 });
    p.block([0.044, -0.004, 0.12], [0.056, 0.004, 0.2], SILVER, { bevel: 0.002 });
    p.block([0.042, -0.006, 0.195], [0.058, 0.006, 0.215], STEEL, { bevel: 0.002 });
    sleeve(0.075, 0.03, 0.03, 0.0, 0.25, 0.1, true);
    sleeve(-0.15, 0.02, 0.02, 0.12, -0.42, -0.1, true);
  }
  return p.build();
}

/** The hands at the map's edges, apart from its board, so the board can be any size. */
function mapHand(team, side) {
  const p = new Pieces();
  p.block([-0.03, -0.045, -0.02], [0.03, 0.045, 0.03], GLOVE, { bevel: 0.01 });
  p.block([side > 0 ? -0.05 : -0.008, -0.012, -0.045], [side > 0 ? 0.008 : 0.05, 0.022, -0.018], GLOVE, { bevel: 0.006 }); // the thumb, on the front
  p.slab([[-0.44, -0.6], [-0.36, -0.66], [0.02, -0.055], [-0.03, -0.02]], 0.08, SLEEVE, { x: side * 0.012, bevel: 0.014 });
  p.slab([[-0.055, -0.062], [0.006, -0.087], [0.012, -0.075], [-0.045, -0.052]], 0.075, TEAM[team].main, { x: side * 0.004, bevel: 0.008 });
  return p.build();
}

export class ViewModel {
  constructor() {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(FOV, 1, 0.02, 6);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xc4c6c8, 1.9)); // the world's light (scene.js)
    this.sun = new THREE.DirectionalLight(0xffffff, 1.5);
    this.sunAt = new THREE.Vector3(7, 20, 4).normalize();
    this.scene.add(this.sun, this.sun.target);
    this.material = new THREE.MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }); // under its ink lines
    this.lineMaterial = new THREE.LineBasicMaterial({ color: EDGE });
    this.flashMaterial = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
    this.trailMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.7, side: THREE.DoubleSide, depthWrite: false });
    this.visible = false;
    this.sights = 0;
    this.team = null;
    this.slot = null;
    this.reduced = false;
    this.motion = new ViewMotion([RIFLE, SIDEARM, KNIFE].map((id) => weaponModel(id)));

    this.rig = new THREE.Group();
    this.gun = new THREE.Group();
    this.gun.rotation.order = "YXZ";
    this.rig.add(this.gun);
    this.scene.add(this.rig);
    this.weapons = [null, null, null]; // built for the team in view
    this.hand = new THREE.Mesh(undefined, this.material);
    this.gun.add(this.hand);
    this.handL = new THREE.Mesh(undefined, this.material);
    this.armR = new THREE.Mesh(undefined, this.material);
    this.armL = new THREE.Mesh(undefined, this.material);
    this.can = new THREE.Mesh(canister("flash"), this.material);
    this.can.position.set(0, 0.03, 0);
    this.handL.add(this.can);
    this.rig.add(this.handL, this.armR, this.armL);
    this.star = new THREE.Mesh(starGeometry(7, 0.05, 0.021, STEEL, 0xffffff), this.flashMaterial);
    this.spike = new THREE.Mesh(starGeometry(2, 0.085, 0.012, STEEL, 0xffffff), this.flashMaterial); // along the barrel
    this.spike.rotation.set(Math.PI / 2, 0, 0);
    this.flash = new THREE.Group();
    this.flash.add(this.star, this.spike);
    this.flash.visible = false;
    this.gun.add(this.flash);
    this.flashAge = Infinity;
    this.trail = new Trail(this.trailMaterial);
    this.rig.add(this.trail.mesh);

    this.held = new THREE.Group(); // the map or the device, up from below
    this.heldMesh = new THREE.Mesh(undefined, this.material);
    this.mapHands = [-1, 1].map(() => new THREE.Mesh(undefined, this.material));
    this.lamp = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.008, 0.022), new THREE.MeshBasicMaterial({ color: 0xff3b47 }));
    this.lamp.position.set(0.073, 0.036, 0.01);
    this.held.add(this.heldMesh, ...this.mapHands, this.lamp);
    this.rig.add(this.held);
    this.heldKind = null;
    this.heldAge = 0;
    this.heldShapes = {};
    this.mapFit = { width: 0.4, height: 0.4, x: 0, y: 0 };

    this.a = new THREE.Vector3();
    this.b = new THREE.Vector3();
    this.c = new THREE.Vector3();
    this.q = new THREE.Quaternion();
    this.q2 = new THREE.Quaternion();
    this.e = new THREE.Euler();
    this.input = {
      weapon: RIFLE, wanted: null, drawLeft: 0, drawTime: 1, reloadLeft: 0, reloadTime: 1, empty: false, right: 0, forward: 0,
      moved: 0, onGround: true, vy: 0, crouch: 0, yaw: 0, pitch: 0, busy: false, lift: false, still: false,
    };
  }

  /** The sounds of the hands that fell in the last update (viewmotion.js cues). */
  get cues() {
    return this.motion.cues;
  }

  setTeam(team) {
    if (this.team === team) return;
    this.team = team;
    this.weapons.forEach((w) => w && this.gun.remove(w.root));
    this.weapons = [RIFLE, SIDEARM, KNIFE].map((id) => {
      const m = weaponModel(id);
      const root = new THREE.Group();
      const part = (geometry) => {
        const mesh = new THREE.Mesh(geometry, this.material);
        mesh.add(edges(geometry, this.lineMaterial));
        root.add(mesh);
        return mesh;
      };
      const w = { root, model: m, body: part(m.body), mag: m.mag && part(m.mag), bolt: m.bolt && part(m.bolt) };
      root.visible = false;
      this.gun.add(root);
      return w;
    });
    this.handL.geometry = leftHand();
    this.armR.geometry = this.armL.geometry = forearm(team);
    this.heldShapes = {};
    this.heldKind = null;
    this.mapHands.forEach((m, k) => (m.geometry = mapHand(team, k ? 1 : -1)));
  }

  /** Whose hands these are now; another player's stand still at once, with what that player holds. */
  follow(slot, team, weapon) {
    this.setTeam(team);
    if (this.slot === slot) return;
    this.slot = slot;
    this.reset(weapon);
  }

  /** Time jumped, or the round began again: at rest, nothing in progress. */
  reset(weapon = this.motion.shown) {
    this.motion.reset(weapon);
    this.trail.clear();
    this.flashAge = Infinity;
    this.heldAge = 0;
  }

  hide() {
    this.visible = false;
    this.slot = null;
  }

  fire() {
    this.motion.fire();
    this.flashAge = 0;
    const m = this.weapons[this.motion.shown].model;
    this.flash.position.set(m.muzzle[0], m.muzzle[1], m.muzzle[2] - 0.012);
    this.star.rotation.z = this.motion.side * 0.4 + this.star.rotation.z + 1.1;
    const big = this.motion.shown === SIDEARM ? 0.72 : 1;
    this.flash.scale.setScalar(big * (0.85 + 0.3 * Math.abs(Math.sin(this.star.rotation.z * 7.3))));
  }

  strike(back) {
    this.motion.strike(back);
  }

  /** Brings the weapon up from below: a round begins. */
  raise() {
    if (this.reduced) return;
    this.motion.track.list[1].set(-0.22);
    this.motion.track.list[3].set(-0.6);
  }

  /**
   * The page's map: its size, and its middle from the picture's (right, up), in shares of the picture's height. The
   * board in the hands is cut to it.
   */
  fitMap(width, height, x = 0, y = 0) {
    Object.assign(this.mapFit, { width, height, x, y });
  }

  /**
   * One frame. `s` holds viewmotion's inputs (this.input, filled by the caller); `hold`: "map", "plant", "defuse" or
   * null; `can`: "smoke", "flash" or null; `camera`: the world's, for the light; `sights`: 0 from the hip to 1 with
   * the weapon at the eye.
   */
  update(dt, hold, can, camera, sights = 0) {
    this.sights = sights;
    const s = this.input;
    const m = this.motion;
    s.busy = hold !== null;
    s.lift = can !== null && hold === null;
    s.still = this.reduced;
    // A swing is over in a tenth of a second: it is run in small steps, so its trail is a curve at any frame rate.
    const swinging = m.shown === KNIFE && m.swing !== null && m.swingAge < 0.3 && dt > 0 && !this.reduced;
    const steps = swinging ? Math.min(6, Math.ceil(dt / 0.005)) : 1;
    const moved = s.moved;
    s.moved = moved / steps;
    for (let k = 0; k < steps; k++) {
      m.update(s, dt / steps);
      if (swinging) this.trail.add(m.gun, m.swing !== null && m.swingAge < 0.19, dt / steps);
    }
    if (!swinging) this.trail.add(m.gun, false, dt);
    s.moved = moved;
    this.visible = true;

    const shown = m.lowered < 0.985;
    this.gun.visible = this.handL.visible = this.armR.visible = this.armL.visible = shown;
    if (shown) this.poseGun(m, can);
    this.poseHeld(m, hold, dt);

    this.flashAge += dt;
    this.flash.visible = shown && this.flashAge - dt < FLASH_TIME && sights < 0.5; // at the eye it would stand before the target
    this.trail.draw(m.shown === KNIFE && shown);
    // The sun stands still in the world, so the light runs over the weapon as the view turns.
    this.sun.position.copy(this.sunAt).applyQuaternion(this.q.copy(camera.quaternion).invert());
  }

  poseGun(m, can) {
    const g = this.gun;
    g.position.set(m.gun[0], m.gun[1], m.gun[2]);
    g.rotation.set(m.gun[3], m.gun[4], m.gun[5]);
    this.weapons.forEach((w, id) => (w.root.visible = id === m.shown));
    const w = this.weapons[m.shown];
    const at = w.model;
    if (this.sights > 0 && at.sight) this.toEye(g, m, at);
    if (w.mag) {
      w.mag.visible = m.magSeen;
      w.mag.position.set(at.magAt[0] + m.mag[0], at.magAt[1] + m.mag[1], at.magAt[2] + m.mag[2]);
    }
    if (w.bolt) w.bolt.position.set(at.boltAt[0], at.boltAt[1], at.boltAt[2] + m.bolt * at.boltTravel);
    w.root.rotation.x = m.shown === KNIFE ? m.spin : 0;
    this.hand.geometry = rightHand(m.shown === KNIFE);
    g.updateMatrix();

    // The left hand on the weapon, or let go of it.
    this.a.set(m.left[0], m.left[1], m.left[2]).applyMatrix4(g.matrix);
    this.q.setFromEuler(this.e.set(m.left[3], m.left[4], m.left[5], "YXZ")).premultiply(g.quaternion);
    if (m.free > 0) {
      const up = m.lift;
      this.b.copy(GUARD.pos).lerp(HELD_UP.pos, up);
      if (m.shown === KNIFE && m.swing !== null) this.b.x += 0.05 * Math.max(0, 1 - m.swingAge / 0.35);
      this.b.y += m.lowered * -0.3 + 0.15 * (m.gun[1] - REST[m.shown][1]);
      this.a.lerp(this.b, m.free);
      this.q2.setFromEuler(this.e.copy(GUARD.turn)).slerp(HELD_UP_TURN, up);
      this.q.slerp(this.q2, m.free);
    }
    this.handL.position.copy(this.a);
    this.handL.quaternion.copy(this.q);
    this.can.visible = m.lift > 0.02;
    if (can) this.can.geometry = canister(can);

    // The forearms run from the hands to the elbows.
    this.b.set(0.012, -0.075, 0.055);
    if (m.shown === KNIFE) this.b.set(0.02, 0.004, 0.06);
    this.arm(this.armR, this.b.applyMatrix4(g.matrix), ELBOW_R);
    this.b.set(0, -0.026, 0.035).applyQuaternion(this.q).add(this.a);
    this.arm(this.armL, this.b, ELBOW_L);
  }

  /** The weapon on its way to the eye: its sight in the middle of the picture, the stride and the kick much less in it. */
  toEye(g, m, { sight, eye }) {
    const k = this.sights;
    const rest = REST[m.shown];
    const moved = (i) => STEADIED * (m.gun[i] - rest[i]);
    this.a.set(moved(0) - sight[0], moved(1) - sight[1], moved(2) - eye - sight[2]);
    g.position.lerp(this.a, k);
    g.rotation.set(m.gun[3] + (moved(3) - m.gun[3]) * k, m.gun[4] + (moved(4) - m.gun[4]) * k, m.gun[5] + (moved(5) - m.gun[5]) * k);
  }

  arm(mesh, wrist, elbow) {
    mesh.position.copy(wrist);
    this.c.copy(elbow).sub(wrist).normalize();
    mesh.quaternion.setFromUnitVectors(Z, this.c);
  }

  poseHeld(m, hold, dt) {
    if (hold !== null && hold !== this.heldKind) {
      this.heldKind = hold;
      this.heldAge = 0;
      this.heldMesh.geometry = this.heldShapes[hold] ??= holding(hold, this.team);
    }
    const kind = this.heldKind;
    const up = smoothStep((m.lowered - 0.25) / 0.7);
    this.held.visible = kind !== null && up > 0;
    if (!this.held.visible) {
      if (hold === null) this.heldKind = null;
      return;
    }
    this.heldAge += dt;
    const [x, y, z] = RAISED[kind];
    const work = hold === null || this.reduced || kind === "map" ? 0 : Math.sin(this.heldAge * 17) * Math.max(0, Math.sin(this.heldAge * 2.6)) * 0.006;
    this.held.position.set(x, y - 0.5 * (1 - up) + work, z);
    this.held.rotation.set(kind === "map" ? -0.5 * (1 - up) : 0.42 - 0.5 * (1 - up), 0, 0);
    this.lamp.visible = kind === "plant" && Math.sin(this.heldAge * 12) > 0;
    const map = kind === "map";
    for (const h of this.mapHands) h.visible = map;
    this.heldMesh.scale.set(1, 1, 1);
    if (!map) return;
    const tall = 2 * Math.tan((FOV * Math.PI) / 360) * -z; // the picture's height at the board
    const w = this.mapFit.width * tall + 0.022;
    const h = this.mapFit.height * tall + 0.022;
    this.held.position.x = this.mapFit.x * tall;
    this.held.position.y = this.mapFit.y * tall - 0.5 * (1 - up);
    this.heldMesh.scale.set(w, h, 1);
    this.mapHands[0].position.set(-w / 2, -h * 0.3, 0.012);
    this.mapHands[1].position.set(w / 2, -h * 0.3, 0.012);
  }

  /** Where a point of the weapon (its muzzle or port) is in the world, as the eye sees it: `out`, at `depth` metres. */
  inWorld(point, camera, depth, out) {
    this.gun.updateMatrix();
    out.set(point[0], point[1], point[2]).applyMatrix4(this.gun.matrix);
    this.camera.updateMatrixWorld();
    out.project(this.camera);
    out.set(out.x, out.y, 0.5).unproject(camera).sub(camera.position).normalize();
    return out.multiplyScalar(depth).add(camera.position);
  }

  muzzleInWorld(camera, out) {
    return this.inWorld(this.weapons[this.motion.shown].model.muzzle, camera, 0.75, out);
  }

  portInWorld(camera, out) {
    return this.inWorld(this.weapons[this.motion.shown].model.port, camera, 0.42, out);
  }

  /** Draws it over the picture just finished. */
  render(renderer, aspect) {
    if (!this.visible) return;
    if (this.camera.aspect !== aspect) {
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
    }
    const clear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.clearDepth();
    renderer.render(this.scene, this.camera);
    renderer.autoClear = clear;
  }
}

function smoothStep(k) {
  const t = Math.min(1, Math.max(0, k));
  return t * t * (3 - 2 * t);
}

/** What the blade leaves behind it in a swing: a flat ribbon between its tip and its middle, thinning to nothing. */
class Trail {
  constructor(material) {
    const g = new THREE.BufferGeometry();
    this.position = new THREE.BufferAttribute(new Float32Array(TRAIL_POINTS * 6), 3).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute("position", this.position);
    const index = [];
    for (let k = 0; k < TRAIL_POINTS - 1; k++) index.push(2 * k, 2 * k + 1, 2 * k + 2, 2 * k + 1, 2 * k + 3, 2 * k + 2);
    g.setIndex(index);
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.frustumCulled = false;
    this.points = Array.from({ length: TRAIL_POINTS }, () => ({ tip: new THREE.Vector3(), mid: new THREE.Vector3(), age: Infinity }));
    this.count = 0;
    this.matrix = new THREE.Matrix4();
    this.turn = new THREE.Quaternion();
    this.euler = new THREE.Euler();
    this.at = new THREE.Vector3();
    this.one = new THREE.Vector3(1, 1, 1);
    this.clear();
  }

  clear() {
    this.count = 0;
    this.mesh.visible = false;
  }

  /** The knife is at `gun` (viewmotion's pose) after `dt` more seconds; `on`: its blade is cutting. */
  add(gun, on, dt) {
    for (let k = 0; k < this.count; k++) this.points[k].age += dt;
    while (this.count > 0 && this.points[this.count - 1].age > TRAIL_TIME) this.count--;
    if (!on) return;
    const p = this.points.pop(); // the oldest place becomes the newest
    this.points.unshift(p);
    this.count = Math.min(TRAIL_POINTS, this.count + 1);
    this.turn.setFromEuler(this.euler.set(gun[3], gun[4], gun[5], "YXZ"));
    this.matrix.compose(this.at.set(gun[0], gun[1], gun[2]), this.turn, this.one);
    p.tip.set(0, 0.006, -0.236).applyMatrix4(this.matrix);
    p.mid.set(0, 0.006, -0.12).applyMatrix4(this.matrix);
    p.age = 0;
  }

  draw(seen) {
    this.mesh.visible = seen && this.count > 1;
    if (!this.mesh.visible) return;
    const a = this.position.array;
    for (let k = 0; k < this.count; k++) {
      const p = this.points[k];
      const thin = Math.min(1, p.age / TRAIL_TIME);
      const i = 6 * k;
      a[i] = p.tip.x;
      a[i + 1] = p.tip.y;
      a[i + 2] = p.tip.z;
      a[i + 3] = p.mid.x + (p.tip.x - p.mid.x) * thin;
      a[i + 4] = p.mid.y + (p.tip.y - p.mid.y) * thin;
      a[i + 5] = p.mid.z + (p.tip.z - p.mid.z) * thin;
    }
    this.position.needsUpdate = true;
    this.mesh.geometry.setDrawRange(0, 6 * (this.count - 1));
  }
}
