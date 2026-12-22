// The objective's device in a game with the three weapons: a small case with an aerial and a lamp, a ring that
// jumps off it with every beat (objective.js pulseRate: quicker as the fuse runs down), and an arc on the floor that
// closes as it is defused, drawn only for those who may know (main.js).
import * as THREE from "../vendor/three.module.js";
import { BLACK, Pieces, SILVER, STEEL } from "./weaponmodels.js";

const DARK = 0x5a1a20;
const LIT = 0xff3b47;
const ARC_PARTS = 64;

function caseShape() {
  const p = new Pieces();
  p.block([-0.18, 0, -0.13], [0.18, 0.115, 0.13], BLACK, { bevel: 0.016 });
  p.block([-0.155, 0.11, -0.105], [0.02, 0.121, 0.1], SILVER, { bevel: 0.004 });
  p.block([0.14, 0.11, -0.11], [0.152, 0.36, -0.098], STEEL, { bevel: 0.002 }); // the aerial
  return p.build();
}

export class PlainDevice {
  constructor() {
    this.root = new THREE.Group();
    this.root.visible = false;
    this.body = new THREE.Mesh(caseShape(), new THREE.MeshLambertMaterial({ vertexColors: true }));
    this.lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.044, 0.05, 8), new THREE.MeshBasicMaterial({ color: DARK }));
    this.lamp.position.set(0.1, 0.14, 0.05);
    const floor = { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 };
    const flat = (geometry, material, y) => {
      const mesh = new THREE.Mesh(geometry.rotateX(-Math.PI / 2), material);
      mesh.position.y = y;
      return mesh;
    };
    this.ring = flat(new THREE.RingGeometry(0.46, 0.53, 48), new THREE.MeshBasicMaterial({ color: LIT, ...floor }), 0.01);
    this.beat = flat(new THREE.RingGeometry(0.9, 1, 48), new THREE.MeshBasicMaterial({ color: LIT, ...floor }), 0.008);
    this.arc = flat(new THREE.RingGeometry(0.62, 0.76, ARC_PARTS, 1, Math.PI / 2, -Math.PI * 2), new THREE.MeshBasicMaterial({ color: BLACK, side: THREE.DoubleSide, ...floor }), 0.012);
    this.track = flat(new THREE.RingGeometry(0.62, 0.76, ARC_PARTS), new THREE.MeshBasicMaterial({ color: BLACK, ...floor, opacity: 0.28 }), 0.011);
    this.ring.renderOrder = this.beat.renderOrder = this.track.renderOrder = 3;
    this.arc.renderOrder = 4;
    this.root.add(this.body, this.lamp, this.ring, this.beat, this.track, this.arc);
    this.dark = new THREE.Color(DARK);
    this.lit = new THREE.Color(LIT);
    this.safe = new THREE.Color(0xffffff);
    this.done = new THREE.Color(BLACK);
  }

  /**
   * view: objective.js deviceView's; defusing: how far a defuse is (0 to 1), 0 when there is none to show, and 1 once
   * the round is over and the device is defused: its lamp turns white and its ring dark.
   */
  show(view, defusing = 0) {
    this.root.visible = view.visible;
    if (!view.visible) return;
    this.root.position.set(view.pos[0], view.pos[1], view.pos[2]);
    const level = view.level ?? 0;
    const running = view.rate > 0;
    const defused = !running && defusing >= 1;
    if (defused) this.lamp.material.color.copy(this.safe);
    else this.lamp.material.color.lerpColors(this.dark, this.lit, level);
    this.ring.material.color.copy(defused ? this.done : this.lit);
    this.lamp.scale.setScalar(1 + 0.45 * level);
    this.body.scale.set(1 + 0.02 * level, 1 + 0.05 * level, 1 + 0.02 * level);
    this.ring.material.opacity = running || defused ? 0.95 : 0.35;
    this.beat.visible = running && level > 0.02;
    this.beat.scale.setScalar(0.5 + 0.75 * (1 - level));
    this.beat.material.opacity = 0.9 * level;
    this.arc.visible = this.track.visible = running && defusing > 0;
    this.arc.geometry.setDrawRange(0, 6 * Math.round(ARC_PARTS * Math.min(1, defusing)));
  }
}
