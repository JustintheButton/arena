// The shapes of the rifle, the sidearm and the knife, of the hands that hold them and of what the hands can hold up: cut
// from flat profiles, like paper models, each one merged geometry with its colours in the vertices. Built once and
// shared by every figure and by the first-person view.
//
// A weapon's own space: the web of the right hand at the origin, forward along -Z, up along +Y, right along +X, metres.
import * as THREE from "../vendor/three.module.js";
import { KNIFE, RIFLE, SIDEARM } from "./weapons.js";

/** The palette: black and silver in five plain tones, and the two teams' colours for the bodies. */
export const BLACK = 0x17191c;
export const COAL = 0x33373c;
export const STEEL = 0x868b91;
export const SILVER = 0xc4c8cc;
export const BLADE = 0xeceef0;
export const GLOVE = 0x24272b;
export const SLEEVE = 0x44484e;
export const TEAM = [
  { main: 0xf29a2e, dark: 0xd98324 },
  { main: 0x2c4cb4, dark: 0x1d3076 },
];

const color = new THREE.Color();

/** A triangle soup under construction: positions, normals and colours. */
class Pieces {
  constructor() {
    this.position = [];
    this.normal = [];
    this.color = [];
  }

  /** Adds a geometry in one colour, moved by a matrix when given. */
  add(geometry, hex, matrix = null) {
    const flat = geometry.index ? geometry.toNonIndexed() : geometry;
    if (matrix) flat.applyMatrix4(matrix);
    flat.computeVertexNormals(); // no shared vertices: every face is flat
    color.setHex(hex);
    this.position.push(...flat.attributes.position.array);
    this.normal.push(...flat.attributes.normal.array);
    for (let i = 0; i < flat.attributes.position.count; i++) this.color.push(color.r, color.g, color.b);
    flat.dispose();
    geometry.dispose();
    return this;
  }

  /**
   * A flat profile cut out and given a thickness: points as [forward, up], `width` across, centred on x, its rim cut by
   * `bevel`.
   */
  slab(points, width, hex, { x = 0, bevel = 0.004, rx = 0, ry = 0, rz = 0, at = null } = {}) {
    const shape = new THREE.Shape(points.map(([f, y]) => new THREE.Vector2(f, y)));
    const b = Math.min(bevel, width * 0.45);
    const geometry = new THREE.ExtrudeGeometry(shape, {
      depth: width - 2 * b, steps: 1, bevelEnabled: b > 0, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: 1,
    });
    // The profile's plane (forward, up) with its thickness across: x = depth, y = up, z = -forward.
    const m = new THREE.Matrix4().set(0, 0, 1, x - width / 2 + b, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 0, 1);
    if (at || rx || ry || rz) {
      const [ax, ay, af] = at ?? [0, 0, 0];
      m.premultiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)).setPosition(ax, ay, -af));
    }
    return this.add(geometry, hex, m);
  }

  /** A block between two corners given as [x, up, forward]. */
  block([x0, y0, f0], [x1, y1, f1], hex, options = {}) {
    const width = Math.abs(x1 - x0);
    const lo = Math.min(f0, f1);
    const hi = Math.max(f0, f1);
    return this.slab([[lo, y0], [hi, y0], [hi, y1], [lo, y1]], width, hex, { x: (x0 + x1) / 2, ...options });
  }

  /** A tapered prism of `sides` along forward from f0 to f1 (radii r0, r1), its axis at (x, y). */
  rod(f0, f1, r0, r1, sides, hex, x = 0, y = 0, turn = 0) {
    const geometry = new THREE.CylinderGeometry(r1, r0, f1 - f0, sides, 1);
    const m = new THREE.Matrix4().makeRotationX(-Math.PI / 2); // its axis (up) to -Z
    m.multiply(new THREE.Matrix4().makeRotationY(turn));
    m.setPosition(x, y, -(f0 + f1) / 2);
    return this.add(geometry, hex, m);
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.position, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.normal, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.color, 3));
    g.computeBoundingSphere();
    return g;
  }
}

export { Pieces };

// ---- the rifle ----

function buildRifle() {
  const body = new Pieces();
  // Stock: a silver skeleton, open in the middle.
  body.slab([[-0.27, 0.036], [-0.27, -0.1], [-0.245, -0.104], [-0.232, 0.004], [-0.05, 0.004], [-0.05, 0.036]], 0.03, SILVER);
  body.slab([[-0.252, -0.102], [-0.238, -0.07], [-0.07, -0.008], [-0.07, -0.03]], 0.026, SILVER);
  body.block([-0.019, -0.108, -0.284], [0.019, 0.04, -0.262], BLACK); // butt pad
  // Receiver: dark, with a step where the magazine goes in.
  body.slab([[-0.062, 0.042], [-0.062, -0.012], [-0.03, -0.034], [0.066, -0.034], [0.07, -0.056], [0.152, -0.056], [0.16, -0.028],
    [0.205, -0.02], [0.205, 0.042]], 0.046, COAL, { bevel: 0.006 });
  body.slab([[-0.05, 0.034], [-0.034, -0.002], [0.146, -0.002], [0.16, 0.012], [0.198, 0.012], [0.198, 0.034]], 0.0505, SILVER, { bevel: 0.003 }); // side plate
  body.block([0.0225, 0.004, 0.026], [0.0262, 0.017, 0.082], STEEL, { bevel: 0.001 }); // ejection port
  // Handguard: silver, long and flat, with one dark line.
  body.slab([[0.205, 0.044], [0.205, -0.022], [0.222, -0.03], [0.432, -0.024], [0.446, -0.004], [0.446, 0.036], [0.432, 0.044]], 0.044, SILVER,
    { bevel: 0.007 });
  body.slab([[0.238, 0.02], [0.226, 0.002], [0.414, 0.002], [0.426, 0.02]], 0.0465, BLACK, { bevel: 0.0015 });
  // Barrel and brake.
  body.rod(0.44, 0.6, 0.0092, 0.0092, 6, BLACK, 0, 0.012);
  body.slab([[0.592, 0.026], [0.592, -0.002], [0.648, -0.002], [0.66, 0.006], [0.66, 0.018], [0.648, 0.026]], 0.026, BLACK, { bevel: 0.005 });
  body.block([-0.0135, 0.007, 0.612], [0.0135, 0.017, 0.622], STEEL, { bevel: 0.001 });
  body.block([-0.0135, 0.007, 0.63], [0.0135, 0.017, 0.64], STEEL, { bevel: 0.001 });
  // Rail, rear block and front post.
  body.block([-0.0085, 0.042, -0.04], [0.0085, 0.05, 0.43], BLACK, { bevel: 0.002 });
  // The sight: a low block with an open frame on it, to look through (sights.js).
  body.slab([[0.0, 0.05], [0.006, 0.058], [0.094, 0.058], [0.1, 0.05]], 0.034, BLACK, { bevel: 0.002 });
  for (const x of [-0.0235, 0.0235]) body.slab([[0.05, 0.05], [0.056, 0.106], [0.072, 0.106], [0.092, 0.05]], 0.004, BLACK, { x, bevel: 0.001 });
  body.block([-0.0255, 0.102, 0.0555], [0.0255, 0.1065, 0.0725], BLACK, { bevel: 0.001 });
  body.block([-0.0255, 0.05, 0.05], [0.0255, 0.0585, 0.092], BLACK, { bevel: 0.002 });
  body.block([0.0255, 0.054, 0.06], [0.0295, 0.066, 0.072], STEEL, { bevel: 0.001 }); // its dial
  body.slab([[0.398, 0.05], [0.408, 0.062], [0.416, 0.062], [0.424, 0.05]], 0.008, BLACK, { bevel: 0.002 });
  // Grip and trigger guard.
  body.slab([[-0.052, -0.026], [0.0, -0.032], [-0.022, -0.124], [-0.03, -0.13], [-0.078, -0.122], [-0.08, -0.112]], 0.036, BLACK, { bevel: 0.007 });
  body.slab([[0.0, -0.032], [0.008, -0.064], [0.062, -0.064], [0.068, -0.056], [0.06, -0.058], [0.014, -0.058], [0.008, -0.034]], 0.012, BLACK, { bevel: 0.002 });

  const mag = new Pieces(); // its origin where its top sits in the receiver
  mag.slab([[-0.034, 0.018], [0.034, 0.018], [0.042, -0.05], [0.062, -0.128], [0.058, -0.138], [-0.006, -0.15], [-0.014, -0.142], [-0.026, -0.07]],
    0.03, SILVER, { bevel: 0.005 });
  mag.slab([[-0.02, -0.128], [0.064, -0.112], [0.068, -0.134], [-0.012, -0.156]], 0.036, BLACK, { bevel: 0.004 });
  const bolt = new Pieces(); // the handle on the left, pulled back
  bolt.block([-0.046, -0.006, -0.012], [-0.02, 0.006, 0.008], STEEL, { bevel: 0.003 });
  return {
    body: body.build(), mag: mag.build(), bolt: bolt.build(),
    sight: [0, 0.08, -0.064], eye: 0.29, muzzle: [0, 0.012, -0.665], port: [0.028, 0.012, -0.054], support: [0, -0.03, -0.315],
    magAt: [0, -0.05, -0.109], boltAt: [0, 0.03, -0.15], boltTravel: 0.075,
  };
}

// ---- the sidearm ----

function buildSidearm() {
  const body = new Pieces();
  body.slab([[-0.036, -0.004], [-0.036, -0.018], [-0.024, -0.03], [0.05, -0.03], [0.056, -0.022], [0.142, -0.022], [0.146, -0.004]], 0.026, BLACK, { bevel: 0.004 });
  body.slab([[-0.036, -0.018], [0.024, -0.026], [0.004, -0.118], [-0.006, -0.124], [-0.058, -0.116], [-0.06, -0.106]], 0.03, BLACK, { bevel: 0.006 });
  body.slab([[-0.02, -0.044], [0.006, -0.046], [-0.012, -0.1], [-0.044, -0.096]], 0.0325, COAL, { bevel: 0.002 }); // the grip's panel
  body.slab([[0.022, -0.028], [0.03, -0.062], [0.074, -0.062], [0.082, -0.052], [0.08, -0.024], [0.073, -0.024], [0.074, -0.05], [0.07, -0.055],
    [0.036, -0.055], [0.03, -0.028]], 0.01, BLACK, { bevel: 0.002 });
  const slide = new Pieces(); // its origin at the frame's top
  slide.slab([[-0.044, 0], [0.156, 0], [0.16, 0.006], [0.158, 0.026], [0.148, 0.034], [-0.034, 0.034], [-0.044, 0.024]], 0.028, SILVER, { bevel: 0.005 });
  for (let i = 0; i < 4; i++) slide.slab([[-0.034 + i * 0.011, 0.004], [-0.03 + i * 0.011, 0.004], [-0.026 + i * 0.011, 0.029], [-0.03 + i * 0.011, 0.029]], 0.0295, STEEL, { bevel: 0.0008 });
  slide.block([0.0115, 0.013, 0.036], [0.0148, 0.031, 0.072], BLACK, { bevel: 0.001 }); // ejection port
  slide.block([-0.0025, 0.034, 0.142], [0.0025, 0.041, 0.15], BLACK, { bevel: 0.0008 });
  slide.block([-0.009, 0.034, -0.036], [0.009, 0.042, -0.026], BLACK, { bevel: 0.002 });
  slide.rod(0.15, 0.167, 0.0075, 0.0075, 6, BLACK, 0, 0.016);
  const mag = new Pieces();
  mag.slab([[-0.026, 0.05], [0.004, 0.046], [-0.012, -0.046], [-0.044, -0.042]], 0.018, SILVER, { bevel: 0.002 });
  mag.slab([[-0.052, -0.044], [-0.006, -0.05], [-0.008, -0.06], [-0.056, -0.054]], 0.03, BLACK, { bevel: 0.003 });
  return {
    body: body.build(), mag: mag.build(), bolt: slide.build(),
    sight: [0, 0.0405, 0.03], eye: 0.42, muzzle: [0, 0.014, -0.172], port: [0.018, 0.022, -0.054], support: [-0.018, -0.062, 0.006],
    magAt: [0, -0.066, 0.0], boltAt: [0, -0.004, 0], boltTravel: 0.034,
  };
}

// ---- the knife ----

function buildKnife() {
  const body = new Pieces();
  // The blade in two flat halves, so its edge catches the light on its own.
  body.slab([[0.03, 0.012], [0.226, 0.014], [0.2, 0.026], [0.09, 0.026], [0.078, 0.021], [0.03, 0.021]], 0.0062, SILVER, { bevel: 0.0012 });
  body.slab([[0.03, -0.019], [0.168, -0.019], [0.208, -0.008], [0.238, 0.0105], [0.232, 0.0145], [0.03, 0.0135]], 0.0052, BLADE, { bevel: 0.0024 });
  body.slab([[0.014, 0.03], [0.014, -0.032], [0.02, -0.038], [0.03, -0.03], [0.032, 0.028], [0.024, 0.034]], 0.024, BLACK, { bevel: 0.004 }); // guard
  body.slab([[0.016, 0.014], [0.016, -0.016], [-0.03, -0.021], [-0.088, -0.018], [-0.092, 0.01], [-0.04, 0.016]], 0.024, BLACK, { bevel: 0.006 });
  body.slab([[-0.012, 0.0165], [-0.012, -0.0205], [-0.02, -0.0215], [-0.02, 0.0165]], 0.0255, STEEL, { bevel: 0.002 });
  body.slab([[-0.062, 0.0145], [-0.062, -0.0205], [-0.07, -0.0205], [-0.07, 0.0145]], 0.0255, STEEL, { bevel: 0.002 });
  body.slab([[-0.086, 0.015], [-0.086, -0.022], [-0.104, -0.018], [-0.108, 0.006], [-0.1, 0.014]], 0.027, STEEL, { bevel: 0.005 });
  return {
    body: body.build(), mag: null, bolt: null,
    muzzle: [0, 0.004, -0.236], port: [0, 0, 0], support: [0, 0, 0], magAt: [0, 0, 0], boltAt: [0, 0, 0], boltTravel: 0,
  };
}

const BUILD = { [RIFLE]: buildRifle, [SIDEARM]: buildSidearm, [KNIFE]: buildKnife };
const cache = new Map();

function once(key, make) {
  let v = cache.get(key);
  if (!v) cache.set(key, (v = make()));
  return v;
}

/**
 * A weapon: geometries `body`, `mag` and `bolt` (the rifle's handle, the sidearm's slide; null for
 * the knife) and points in its own space: `muzzle` (the knife's: its tip), `port`, `support` (the left hand's place),
 * `magAt`, `boltAt`, `sight` (what the eye looks through, `eye` metres from it; not the knife's), and `boltTravel`, how far the bolt runs back. Shared: never dispose of them.
 */
export function weaponModel(id) {
  return once(`w${id}`, () => BUILD[id]());
}

/** The weapon in one piece but for its magazine, for the figures: one geometry, one draw. */
export function thirdPersonModel(id) {
  return once(`whole${id}`, () => {
    const m = weaponModel(id);
    if (!m.bolt) return m.body;
    const at = m.bolt.clone().translate(m.boltAt[0], m.boltAt[1], m.boltAt[2]);
    const g = new THREE.BufferGeometry();
    for (const name of ["position", "normal", "color"]) {
      const a = m.body.attributes[name].array;
      const b = at.attributes[name].array;
      const all = new Float32Array(a.length + b.length);
      all.set(a);
      all.set(b, a.length);
      g.setAttribute(name, new THREE.BufferAttribute(all, 3));
    }
    at.dispose();
    g.computeBoundingSphere();
    return g;
  });
}

// ---- hands and arms ----

/** The right hand closed round a grip at the origin of a weapon's space (the knife's handle lies along the hand). */
export function rightHand(knife = false) {
  return once(`rh${knife}`, () => {
    const p = new Pieces();
    if (knife) {
      p.slab([[0.012, 0.024], [0.012, -0.012], [-0.066, -0.014], [-0.072, 0.02], [-0.05, 0.034], [-0.006, 0.034]], 0.046, GLOVE, { x: 0.02, bevel: 0.01 });
      for (let i = 0; i < 4; i++) {
        p.slab([[0.013 - i * 0.021, 0.012], [0.013 - i * 0.021, -0.03], [-0.006 - i * 0.021, -0.03], [-0.006 - i * 0.021, 0.012]], 0.05, BLACK, { x: 0.002, bevel: 0.007 });
      }
      p.slab([[0.03, 0.012], [0.03, 0.03], [-0.04, 0.038], [-0.046, 0.018]], 0.02, GLOVE, { x: -0.013, bevel: 0.006 }); // thumb
    } else {
      p.slab([[0.0, -0.024], [-0.022, -0.112], [-0.074, -0.108], [-0.1, -0.07], [-0.092, -0.022], [-0.06, 0.002], [-0.03, -0.006]], 0.056, GLOVE, { x: 0.012, bevel: 0.011 });
      for (let i = 0; i < 3; i++) { // three fingers round the front, down the grip
        const y = -0.05 - i * 0.022;
        const f = 0.014 - i * 0.0055;
        p.slab([[f, y + 0.0095], [f, y - 0.0105], [f - 0.05, y - 0.0105], [f - 0.05, y + 0.0095]], 0.052, BLACK, { x: 0.001, bevel: 0.007 });
      }
      p.slab([[0.052, -0.026], [0.05, -0.044], [-0.02, -0.044], [-0.03, -0.024]], 0.017, BLACK, { x: 0.026, bevel: 0.006 }); // the trigger finger, along the side
      p.slab([[0.03, -0.006], [0.028, -0.024], [-0.05, -0.022], [-0.056, 0.0]], 0.018, GLOVE, { x: -0.024, bevel: 0.006 }); // thumb
    }
    return p.build();
  });
}

/** The left hand, open from below: it holds up the rifle's handguard, a magazine or a canister. Origin: what it holds. */
export function leftHand() {
  return once("lh", () => {
    const p = new Pieces();
    p.slab([[0.046, -0.002], [0.044, -0.03], [-0.03, -0.042], [-0.052, -0.03], [-0.046, -0.002]], 0.06, GLOVE, { bevel: 0.01 });
    for (let i = 0; i < 4; i++) { // fingers up the far side
      const f = 0.045 - i * 0.0235;
      p.slab([[f, -0.028], [f, 0.03], [f - 0.02, 0.03], [f - 0.02, -0.028]], 0.017, BLACK, { x: 0.031, bevel: 0.006 });
    }
    p.slab([[0.026, -0.022], [0.034, 0.026], [0.008, 0.028], [-0.022, -0.02]], 0.017, GLOVE, { x: -0.031, bevel: 0.006 }); // thumb
    return p.build();
  });
}

/** A forearm in a dark sleeve with a thin line of the team's colour: from the wrist at the origin back along +Z, `length` long. */
export function forearm(team, length = 0.5) {
  return once(`fa${team}|${length}`, () => {
    const p = new Pieces();
    p.rod(-0.035, 0.012, 0.031, 0.029, 6, BLACK, 0, 0, Math.PI / 6); // the glove's cuff
    p.rod(-length, -0.03, 0.062, 0.039, 6, SLEEVE, 0, 0, Math.PI / 6);
    p.rod(-0.066, -0.06, 0.0425, 0.042, 6, TEAM[team].main, 0, 0, Math.PI / 6);
    return p.build();
  });
}

/** A smoke (dark with a silver band) or a flash (silver with a dark one) canister, upright on the origin. */
export function canister(kind) {
  return once(`can${kind}`, () => {
    const p = new Pieces();
    const drum = (y0, y1, r, hex) => {
      const g = new THREE.CylinderGeometry(r, r, y1 - y0, 8, 1);
      p.add(g, hex, new THREE.Matrix4().makeTranslation(0, (y0 + y1) / 2, 0));
    };
    drum(-0.055, 0.045, 0.026, kind === "smoke" ? COAL : SILVER);
    drum(-0.02, 0.012, 0.0268, kind === "smoke" ? SILVER : BLACK);
    drum(0.045, 0.06, 0.014, BLACK);
    p.block([-0.006, 0.05, -0.012], [0.006, 0.068, 0.03], STEEL, { bevel: 0.002 });
    return p.build();
  });
}
