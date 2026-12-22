// What happens in the world of a game with the three weapons: tracers, muzzle flashes, casings, dust and marks where a
// shot meets a wall, sparks in the colour of the player hit, the burst of a kill, and the plant, the defuse and the
// detonation. All of it plain and brief: few pieces in one or two solid colours that shrink away instead of glowing,
// and nothing that stays on a wall or the floor for long.
//
// Everything comes from fixed pools drawn as instances, one draw a kind and none for a kind with nothing in the air;
// nothing is allocated per shot or per frame. Who may see what is main.js's business (seen): these only draw.
import * as THREE from "../vendor/three.module.js";
import { floorHeight } from "./deathpose.js";
import { BLACK, SILVER, STEEL, TEAM } from "./weaponmodels.js";

const TRACER_LIFE = 0.085;
const TRACER_HEAD = 0.03; // seconds its front takes to the end, whatever the distance: the shot itself is instant
const TRACER_MIN_WIDTH = 0.008; // metres; the ink round it is twice as wide
const TRACER_MAX_WIDTH = 0.07;
const TRACER_WIDTH_PER_METER = 0.002; // of distance from the camera
const TRACER_COLOR = 0xffffff;
const FLASH_LIFE = 0.05;
const DUST = 0xdadcdf;
const RED = 0xff3b47; // the device only
const WHITE = 0xffffff;
const GRAVITY = 9.8;
const MARK_GAP = 0.004; // metres a mark stands off its wall
const MARK_LIFE = 2.5; // seconds a mark stays, the last of them shrinking
const MARK_FADE = 0.3;

const Z_AXIS = new THREE.Vector3(0, 0, 1);
const m4 = new THREE.Matrix4();
const pos = new THREE.Vector3();
const scl = new THREE.Vector3();
const quat = new THREE.Quaternion();
const axis = new THREE.Vector3();
const vec = new THREE.Vector3();
const col = new THREE.Color();

/** Random numbers that do not disturb anything else and give the same picture for the same order of events. */
let seed = 1;
export function reseed(value = 1) {
  seed = value;
}
function rand() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
}
const spread = (a) => (rand() * 2 - 1) * a;

function instanced(geometry, material, count) {
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.setColorAt(0, col.setHex(0xffffff)); // makes the colour buffer
  mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.count = 0;
  mesh.visible = false;
  return mesh;
}

/** Uploads only the first `count` instances. */
function upload(mesh, count) {
  mesh.count = count;
  mesh.visible = count > 0;
  if (!count) return;
  mesh.instanceMatrix.clearUpdateRanges();
  mesh.instanceMatrix.addUpdateRange(0, count * 16);
  mesh.instanceMatrix.needsUpdate = true;
  mesh.instanceColor.clearUpdateRanges();
  mesh.instanceColor.addUpdateRange(0, count * 3);
  mesh.instanceColor.needsUpdate = true;
}

/**
 * Loose pieces in the air, all of one shape: each flies, falls, spins, may lie on the floor, and shrinks away at the
 * end of its life. A full flock takes back the piece that has flown longest.
 */
class Flock {
  /** `facing`: every piece keeps its face to the camera, and only turns in the picture. */
  constructor(scene, geometry, material, capacity, facing = false) {
    this.facing = facing;
    this.mesh = instanced(geometry, material, capacity);
    scene.add(this.mesh);
    this.capacity = capacity;
    this.next = 0;
    this.live = 0;
    const f = () => new Float32Array(capacity);
    Object.assign(this, {
      x: f(), y: f(), z: f(), vx: f(), vy: f(), vz: f(), ax: f(), ay: f(), az: f(), angle: f(), spin: f(),
      size: f(), age: f().fill(Infinity), life: f(), weight: f(), drag: f(), floor: f(), swell: f(),
      r: f(), g: f(), b: f(),
    });
  }

  /**
   * One piece at (x, y, z) with a speed. o: {life, size, hex, weight (share of gravity), drag (per second),
   * floor (height it comes to rest on; -Infinity: falls through), spin (radians a second), swell (seconds it takes to
   * reach its size)}.
   */
  add(x, y, z, vx, vy, vz, o) {
    const i = this.next;
    this.next = (i + 1) % this.capacity;
    this.x[i] = x;
    this.y[i] = y;
    this.z[i] = z;
    this.vx[i] = vx;
    this.vy[i] = vy;
    this.vz[i] = vz;
    axis.set(spread(1), spread(1), spread(1));
    if (axis.lengthSq() < 1e-6) axis.set(0, 1, 0);
    axis.normalize();
    this.ax[i] = axis.x;
    this.ay[i] = axis.y;
    this.az[i] = axis.z;
    this.angle[i] = this.facing ? spread(0.5) : rand() * 6.28; // a puff keeps its shade below
    this.spin[i] = o.spin ?? 0;
    this.size[i] = o.size;
    this.age[i] = 0;
    this.life[i] = o.life;
    this.weight[i] = o.weight ?? 1;
    this.drag[i] = o.drag ?? 0;
    this.floor[i] = o.floor ?? -Infinity;
    this.swell[i] = o.swell ?? 0;
    col.setHex(o.hex);
    this.r[i] = col.r;
    this.g[i] = col.g;
    this.b[i] = col.b;
    this.live++;
  }

  update(dt, camera) {
    if (!this.live) {
      if (this.mesh.visible) upload(this.mesh, 0);
      return;
    }
    let n = 0;
    const colors = this.mesh.instanceColor.array;
    for (let i = 0; i < this.capacity; i++) {
      const age = this.age[i];
      if (age === Infinity) continue;
      if (age >= this.life[i]) {
        this.age[i] = Infinity;
        continue;
      }
      // Drawn at its age, then aged: a new piece shows at once, however slow the frames.
      const left = 1 - age / this.life[i];
      let size = left < 0.35 ? left / 0.35 : 1;
      if (this.swell[i] > 0 && age < this.swell[i]) size *= 0.25 + 0.75 * (age / this.swell[i]);
      pos.set(this.x[i], this.y[i], this.z[i]);
      if (this.facing) quat.copy(camera.quaternion).multiply(quatOf(Z_AXIS, this.angle[i]));
      else quat.setFromAxisAngle(axis.set(this.ax[i], this.ay[i], this.az[i]), this.angle[i]);
      scl.setScalar(this.size[i] * size);
      m4.compose(pos, quat, scl).toArray(this.mesh.instanceMatrix.array, n * 16);
      colors[3 * n] = this.r[i];
      colors[3 * n + 1] = this.g[i];
      colors[3 * n + 2] = this.b[i];
      n++;

      this.age[i] += dt;
      const keep = Math.max(0, 1 - this.drag[i] * dt);
      this.vx[i] *= keep;
      this.vz[i] *= keep;
      this.vy[i] = this.vy[i] * keep - GRAVITY * this.weight[i] * dt;
      this.x[i] += this.vx[i] * dt;
      this.y[i] += this.vy[i] * dt;
      this.z[i] += this.vz[i] * dt;
      this.angle[i] += this.spin[i] * dt;
      if (this.y[i] < this.floor[i]) {
        this.y[i] = this.floor[i];
        const hard = this.vy[i] < -0.9;
        this.vy[i] = hard ? -0.35 * this.vy[i] : 0;
        this.vx[i] *= 0.5;
        this.vz[i] *= 0.5;
        this.spin[i] *= hard ? 0.5 : 0;
      }
    }
    this.live = n;
    upload(this.mesh, n);
  }

  clear() {
    this.age.fill(Infinity);
    this.live = 0;
    upload(this.mesh, 0);
  }
}

/** A flat star in the XY plane, `points` sharp. */
function star(points, outer, inner) {
  const v = [];
  const at = (k) => {
    const r = k % 2 ? inner : outer;
    const a = (k / points) * Math.PI;
    return [Math.sin(a) * r, Math.cos(a) * r, 0];
  };
  for (let k = 0; k < 2 * points; k++) v.push(0, 0, 0, ...at(k + 1), ...at(k));
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
  return g;
}

/**
 * The face of the map a shot stopped at: writes its outward normal to `out` and returns true, or false when the point is
 * on no face (a shot that ran out of range, or stopped in a player).
 */
export function faceAt(boxes, p, out, slack = 0.03) {
  for (const b of boxes) {
    let inside = true;
    for (let k = 0; k < 3 && inside; k++) inside = p[k] > b.min[k] - slack && p[k] < b.max[k] + slack;
    if (!inside) continue;
    let best = slack;
    let found = false;
    for (let k = 0; k < 3; k++) {
      for (const [edge, sign] of [[b.min[k], -1], [b.max[k], 1]]) {
        const d = Math.abs(p[k] - edge);
        if (d >= best) continue;
        best = d;
        found = true;
        out.set(0, 0, 0).setComponent(k, sign);
      }
    }
    if (found) return true;
  }
  if (Math.abs(p[1]) < slack) {
    out.set(0, 1, 0);
    return true;
  }
  return false;
}

export class Bursts {
  constructor(scene) {
    this.group = new THREE.Group();
    scene.add(this.group);
    this.boxes = [];
    this.calm = false; // prefers-reduced-motion: fewer pieces, no ball where the device goes off

    this.flakes = new Flock(this.group, new THREE.PlaneGeometry(1, 1), new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), 96);
    this.puffs = new Flock(this.group, new THREE.CircleGeometry(0.5, 20), new THREE.MeshBasicMaterial(), 64, true);
    this.casings = new Flock(this.group, new THREE.BoxGeometry(0.32, 0.32, 1), new THREE.MeshLambertMaterial(), 24);

    // Tracers: a pale core in a sleeve of ink (the sleeve's inside faces only, so it is an outline from every side).
    const beam = new THREE.BoxGeometry(1, 1, 1);
    beam.translate(0, 0, 0.5);
    this.cores = instanced(beam, new THREE.MeshBasicMaterial(), 32);
    this.sleeves = instanced(beam, new THREE.MeshBasicMaterial({ side: THREE.BackSide }), 32);
    this.group.add(this.sleeves, this.cores);
    this.tracers = Array.from({ length: 32 }, () => ({ from: new THREE.Vector3(), dir: new THREE.Vector3(), turn: new THREE.Quaternion(), length: 0, age: Infinity }));

    // Flat stars that face the camera: muzzle flashes, a flash going off. Two instances each, the inner one pale.
    this.stars = instanced(star(7, 1, 0.42), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), 24);
    this.group.add(this.stars);
    this.starList = Array.from({ length: 12 }, () => ({ at: new THREE.Vector3(), figure: null, size: 1, turn: 0, life: 1, age: Infinity, color: new THREE.Color() }));

    // Marks: a plain dark dot, or a thin line for the knife.
    this.marks = instanced(new THREE.CircleGeometry(0.5, 12), new THREE.MeshBasicMaterial({ polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), 40);
    this.group.add(this.marks);
    this.markList = Array.from({ length: 40 }, () => ({ at: new THREE.Vector3(), turn: new THREE.Quaternion(), length: 0, size: 0, age: Infinity }));

    // Rings on the floor: a plant, a defuse, a start.
    const ring = new THREE.RingGeometry(0.9, 1, 96);
    ring.rotateX(-Math.PI / 2);
    this.rings = Array.from({ length: 8 }, () => {
      const mesh = new THREE.Mesh(ring, new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
      mesh.visible = false;
      mesh.renderOrder = 3;
      this.group.add(mesh);
      return { mesh, from: 0, to: 1, life: 1, age: Infinity };
    });
  }

  /** The map of a new game. */
  setup(hello) {
    this.boxes = hello.map.boxes;
    this.clear();
  }

  floorUnder(p) {
    return floorHeight(this.boxes, p[0], p[2], p[1]);
  }

  // ---- shots ----

  /** A shot's way through the air, from a point (Vector3) to where it stopped ([x, y, z]). */
  tracer(from, to) {
    const t = oldest(this.tracers);
    t.dir.set(to[0], to[1], to[2]).sub(from);
    t.length = t.dir.length();
    if (t.length < 0.05) return;
    t.dir.divideScalar(t.length);
    t.from.copy(from);
    t.turn.setFromUnitVectors(Z_AXIS, t.dir);
    t.age = 0;
  }

  /** A muzzle flash that stays on a figure's weapon. */
  muzzle(figure, big) {
    this.addStar(null, figure, big ? 0.11 : 0.085, FLASH_LIFE, STEEL);
  }

  addStar(at, figure, size, life, hex) {
    const s = oldest(this.starList);
    if (at) s.at.set(at[0], at[1], at[2]);
    s.figure = figure;
    s.size = size * (0.85 + 0.3 * rand());
    s.turn = rand() * 6.28;
    s.life = life;
    s.color.setHex(hex);
    s.age = 0;
  }

  /**
   * An empty case thrown out to the right of a weapon at `at` (Vector3) that points along `yaw`; `near`: past the eye
   * that looks along it, where it is drawn smaller to stay out of the picture's way.
   */
  casing(at, yaw, small = false, near = false) {
    const right = 1.5 + rand() * 0.9;
    const back = 0.2 + rand() * 0.5;
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    this.casings.add(at.x, at.y, at.z, c * right + s * back, 1.2 + rand() * 0.7, -s * right + c * back, {
      life: 0.7, size: (small ? 0.02 : 0.03) * (near ? 0.6 : 1), hex: SILVER, floor: this.floorUnder([at.x, at.y, at.z]) + 0.006, spin: 12 + rand() * 8, drag: 0.4,
    });
  }

  /** Where a shot met the map: a puff of dust, a chip or two and a mark. `blade`: a knife's scratch. */
  impact(from, to, blade = false) {
    if (!faceAt(this.boxes, to, vec)) return;
    const n = vec;
    if (!blade) {
      const v = 0.6 + rand() * 0.5;
      this.puffs.add(to[0] + n.x * 0.04, to[1] + n.y * 0.04, to[2] + n.z * 0.04, n.x * v, n.y * v + 0.25, n.z * v,
        { life: 0.18 + rand() * 0.05, size: 0.065 + rand() * 0.02, hex: SILVER, weight: 0, drag: 5, swell: 0.05 });
    }
    for (let k = 0; k < (this.calm || blade ? 1 : 2); k++) {
      const v = 1.2 + rand() * 1.4;
      this.flakes.add(to[0] + n.x * 0.02, to[1] + n.y * 0.02, to[2] + n.z * 0.02, n.x * v + spread(1.1), n.y * v + 0.5 + spread(0.9), n.z * v + spread(1.1),
        { life: 0.22 + rand() * 0.12, size: 0.022 + rand() * 0.014, hex: DUST, spin: 14 });
    }
    this.mark(to, n, blade ? 0.016 : 0.055, blade ? 0.26 : null);
  }

  /** A mark on a face; `length` stretches it into a cut. */
  mark(p, n, size, length = null) {
    const m = oldest(this.markList);
    m.at.set(p[0] + n.x * MARK_GAP, p[1] + n.y * MARK_GAP, p[2] + n.z * MARK_GAP);
    m.turn.setFromUnitVectors(Z_AXIS, n);
    if (length) m.turn.multiply(quatOf(Z_AXIS, 0.5 + spread(0.3)));
    m.length = length ?? size;
    m.size = size;
    m.age = 0;
  }

  /** A hit: a few sparks in the victim's colour, most of them back toward the shooter. */
  hit(at, team, dir, heavy = false) {
    const hex = TEAM[team].main;
    const n = this.calm ? 2 : heavy ? 6 : 4;
    for (let k = 0; k < n; k++) {
      const v = 1.0 + rand() * 1.8;
      const away = k % 3 ? -0.55 : 0.8;
      this.flakes.add(at[0], at[1], at[2], dir[0] * v * away + spread(1.2), 0.8 + spread(1.2), dir[1] * v * away + spread(1.2),
        { life: 0.2 + rand() * 0.12, size: 0.034 + rand() * 0.02, hex: k ? hex : WHITE, weight: 0.9, spin: 18, drag: 1.5 });
    }
  }

  /** A kill: one short burst of black and silver. */
  kill(feet, height, dir) {
    for (let k = 0; k < (this.calm ? 4 : 12); k++) {
      const a = (k / 12) * 6.28 + rand() * 0.4;
      const v = 0.8 + rand() * 1.4;
      this.flakes.add(feet[0], feet[1] + height * (0.45 + 0.4 * rand()), feet[2],
        Math.cos(a) * v + dir[0] * 1.3, 0.9 + rand() * 1.5, Math.sin(a) * v + dir[1] * 1.3,
        { life: 0.4 + rand() * 0.2, size: 0.045 + rand() * 0.025, hex: k % 2 ? BLACK : SILVER, weight: 0.75, spin: 10, drag: 1.4 });
    }
  }

  /** Dust from the floor: a foot at a run, a landing, a body. */
  dust(at, count, size, out = 0.7) {
    const floor = this.floorUnder(at);
    const from = rand() * 6.28;
    for (let k = 0; k < (this.calm ? 1 : count); k++) {
      const a = from + (k / count) * 6.28;
      this.puffs.add(at[0] + Math.cos(a) * 0.08, floor + size * 0.4, at[2] + Math.sin(a) * 0.08, Math.cos(a) * out, 0.2, Math.sin(a) * out,
        { life: 0.2 + rand() * 0.08, size: size * (0.8 + 0.4 * rand()), hex: DUST, weight: 0, drag: 4, swell: 0.05 });
    }
  }

  // ---- the device, the flash, the round ----

  ring(at, hex, from, to, life) {
    const r = oldest(this.rings);
    r.mesh.position.set(at[0], at[1] + 0.015, at[2]);
    r.mesh.material.color.setHex(hex);
    r.from = from;
    r.to = to;
    r.life = life;
    r.age = 0;
  }

  plant(at) {
    this.ring(at, RED, 0.2, 1.3, 0.4);
  }

  defuse(at) {
    this.ring(at, BLACK, 0.3, 2.2, 0.55);
  }

  /** The device goes off: a pale disc for an instant, one ring, a ball of silver that turns black, a few scraps. */
  detonation(at) {
    this.ring(at, WHITE, 0.5, 6, 0.6);
    if (this.calm) return;
    for (const [n, v, size, hex, life] of [[1, 0, 3.4, WHITE, 0.12], [7, 4.2, 1.5, SILVER, 0.4], [7, 3, 1.3, BLACK, 0.7]]) {
      for (let k = 0; k < n; k++) {
        const a = (k / n) * 6.28 + rand();
        const lift = 0.15 + 0.7 * rand();
        const s = v * (0.7 + 0.4 * rand());
        this.puffs.add(at[0], at[1] + (v ? 0.4 : 1), at[2], Math.cos(a) * s, lift * s + 0.5, Math.sin(a) * s,
          { life: life * (0.85 + 0.3 * rand()), size: size * (0.75 + 0.5 * rand()), hex, weight: 0, drag: 3.4, swell: 0.07, floor: at[1] + 0.2 });
      }
    }
    for (let k = 0; k < 14; k++) {
      const a = rand() * 6.28;
      const v = 2.5 + rand() * 4;
      this.flakes.add(at[0], at[1] + 0.4, at[2], Math.cos(a) * v, 2 + rand() * 4, Math.sin(a) * v,
        { life: 0.7 + rand() * 0.3, size: 0.08 + rand() * 0.05, hex: k % 2 ? SILVER : BLACK, weight: 0.9, spin: 10, drag: 0.8 });
    }
  }

  /** A flash goes live at a point the camera sees. */
  pop(at) {
    this.addStar(at, null, 0.4, 0.08, WHITE);
  }

  /** A player stands on its spawn as a round begins: one ring. */
  spawn(feet) {
    this.ring(feet, WHITE, 0.2, 1.0, 0.4);
  }

  // ---- every frame ----

  update(dt, camera) {
    this.updateTracers(dt, camera.position);
    this.updateStars(dt, camera);
    this.flakes.update(dt);
    this.puffs.update(dt, camera);
    this.casings.update(dt);
    this.updateMarks(dt);
    for (const r of this.rings) {
      if (r.age === Infinity) continue;
      if (r.age >= r.life) {
        r.age = Infinity;
        r.mesh.visible = false;
        continue;
      }
      const k = r.age / r.life;
      const ease = 1 - (1 - k) * (1 - k) * (1 - k);
      r.mesh.visible = true;
      r.mesh.scale.setScalar(r.from + (r.to - r.from) * ease);
      r.mesh.material.opacity = 0.95 * Math.min(1, (1 - k) * 2);
      r.age += dt;
    }
  }

  updateTracers(dt, eye) {
    let n = 0;
    for (const t of this.tracers) {
      if (t.age === Infinity) continue;
      if (t.age >= TRACER_LIFE) {
        t.age = Infinity;
        continue;
      }
      const head = Math.min(1, 0.45 + (0.55 * t.age) / TRACER_HEAD);
      const tail = Math.min(0.97, Math.max(0, (t.age - 0.012) / (TRACER_LIFE - 0.012)) ** 1.4);
      const k = 1 - t.age / TRACER_LIFE;
      // As wide as reads from where the camera is, at the nearest point of its way.
      const along = Math.min(t.length, Math.max(0, vec.copy(eye).sub(t.from).dot(t.dir)));
      const near = vec.copy(t.from).addScaledVector(t.dir, along).distanceTo(eye);
      const width = Math.min(TRACER_MAX_WIDTH, Math.max(TRACER_MIN_WIDTH, near * TRACER_WIDTH_PER_METER)) * (0.4 + 0.6 * k);
      pos.copy(t.from).addScaledVector(t.dir, tail * t.length);
      const length = Math.max(0.05, (head - tail) * t.length);
      m4.compose(pos, t.turn, scl.set(width, width, length)).toArray(this.cores.instanceMatrix.array, n * 16);
      m4.compose(pos, t.turn, scl.set(width * 2.1, width * 2.1, length)).toArray(this.sleeves.instanceMatrix.array, n * 16);
      col.setHex(TRACER_COLOR).toArray(this.cores.instanceColor.array, n * 3);
      col.setHex(BLACK).toArray(this.sleeves.instanceColor.array, n * 3);
      n++;
      t.age += dt;
    }
    if (n || this.cores.visible) {
      upload(this.cores, n);
      upload(this.sleeves, n);
    }
  }

  updateMarks(dt) {
    let n = 0;
    for (const m of this.markList) {
      if (m.age === Infinity) continue;
      if (m.age >= MARK_LIFE) {
        m.age = Infinity;
        continue;
      }
      const k = Math.min(1, (MARK_LIFE - m.age) / MARK_FADE);
      m4.compose(m.at, m.turn, scl.set(m.length * k, m.size * k, 1)).toArray(this.marks.instanceMatrix.array, n * 16);
      col.setHex(BLACK).toArray(this.marks.instanceColor.array, n * 3);
      n++;
      m.age += dt;
    }
    if (n || this.marks.visible) upload(this.marks, n);
  }

  updateStars(dt, camera) {
    let n = 0;
    for (const s of this.starList) {
      if (s.age === Infinity) continue;
      if (s.age >= s.life) {
        s.age = Infinity;
        s.figure = null;
        continue;
      }
      if (s.figure) s.figure.muzzlePosition(s.at);
      const k = s.age / s.life;
      const far = s.figure ? Math.min(3, Math.max(1, s.at.distanceTo(camera.position) * 0.05)) : 1;
      const size = s.size * far * (0.7 + 0.5 * Math.sin(Math.PI * Math.min(1, 0.25 + 0.75 * k)));
      quat.copy(camera.quaternion).multiply(quatOf(Z_AXIS, s.turn));
      vec.set(0, 0, 0.02 * size).applyQuaternion(camera.quaternion);
      m4.compose(s.at, quat, scl.setScalar(size)).toArray(this.stars.instanceMatrix.array, n * 16);
      s.color.toArray(this.stars.instanceColor.array, n * 3);
      n++;
      pos.copy(s.at).add(vec);
      m4.compose(pos, quat, scl.setScalar(size * 0.56)).toArray(this.stars.instanceMatrix.array, n * 16);
      col.setHex(WHITE).toArray(this.stars.instanceColor.array, n * 3);
      n++;
      s.age += dt;
    }
    if (n || this.stars.visible) upload(this.stars, n);
  }

  /** Nothing in the air and no marks: a new map, a jump in time, a new round. */
  clear() {
    for (const flock of [this.flakes, this.puffs, this.casings]) flock.clear();
    for (const t of this.tracers) t.age = Infinity;
    for (const s of this.starList) s.age = Infinity;
    for (const r of this.rings) {
      r.age = Infinity;
      r.mesh.visible = false;
    }
    for (const m of this.markList) m.age = Infinity;
    for (const mesh of [this.cores, this.sleeves, this.stars, this.marks]) upload(mesh, 0);
  }

  /** What is on screen now, for tests. */
  get state() {
    const count = (list) => list.filter((e) => e.age !== Infinity).length;
    return {
      flakes: this.flakes.live, puffs: this.puffs.live, casings: this.casings.live, marks: count(this.markList),
      tracers: count(this.tracers), stars: count(this.starList), rings: count(this.rings),
    };
  }
}

const turnOf = new THREE.Quaternion();
function quatOf(about, angle) {
  return turnOf.setFromAxisAngle(about, angle);
}

/** The pool entry that has been in use longest (or is free). */
function oldest(list) {
  let best = list[0];
  for (const e of list) if (e.age > best.age) best = e;
  return best;
}
