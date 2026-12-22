// The three.js renderer and scene: lights, floor, map boxes; the smoke and the flash (AbilityView).
import * as THREE from "../vendor/three.module.js";
import { bodySizes } from "./pose.js";
import { abilitiesOf, sightClear, smokesToDraw } from "./abilities.js";
import { PlainDevice } from "./device.js";
import { STONE_PIXELS, StoneWorld } from "./stoneworld.js";
import { Puffs, REMNANT_TIME, THIN_TIME, columnMaterial, insideMaterial } from "./smokefx.js";
import { weaponsOf } from "./weapons.js";

/** Background color; the page background in viewer.css matches it. */
export const SKY_COLOR = 0xb9c4ce;

// The map's colours in a game without the three weapons (those are drawn in stone: stoneworld.js). Box colors by height, so heights read even from straight above: a step up to 0.6 m can be stepped
// or jumped onto, a low box up to 1.2 m is crouch-height cover, a tall one is full cover.
const SAND = {
  sky: SKY_COLOR, floor: 0xd2ccc0, grid: 0xb2ab9e, gridMajor: 0x958d7f, edge: 0x23272e, bounce: 0xc9c2b3,
  step: 0xcbb38a, low: 0xa39b8f, tall: 0x8592a3, wall: 0x7d838c,
};
const SLOW_FRAME = 1 / 45; // s
const SEE_THROUGH = 0.14; // opacity of an outer wall standing between the camera and the arena

// The objective's site (each of them on a map with two): a red outline and a light tint on the floor, apart from both
// team colours.
const SITE_COLOR = 0xd23a46;
const SITE_TINT = 0.13; // opacity of the tint: the grid and the floor show through
const SITE_TINT_STONE = 0.05; // ...and on the stone, which has a rune circle there
const BARRIER_COLOR = 0xe6ebf2; // the edges of the teams' areas before the round goes live: silver light
const BARRIER_HEIGHT = 2.6; // m
const SITE_LINE = 0.16; // m, width of the outline
// The device: a dark case with a lamp that flashes, and a ring on the floor around it so it reads from above.
const DEVICE_CASE = 0x26292f;
const DEVICE_DARK = 0x4a1418; // the lamp between flashes, and after the round
const DEVICE_LIT = 0xff3b47;

function boxColor(colors, height) {
  if (height <= 0.6) return colors.step;
  if (height <= 1.2) return colors.low;
  return colors.tall;
}

export class World {
  constructor(canvas) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(SKY_COLOR);

    // A bright bounce from the floor keeps vertical faces mid-tone in first person.
    this.light = new THREE.HemisphereLight(0xffffff, SAND.bounce, 1.9);
    this.scene.add(this.light);
    this.sun = new THREE.DirectionalLight(0xffffff, 1.4);
    this.sun.position.set(7, 20, 4); // from +X and +Z, so the four sides of a box shade differently
    this.scene.add(this.sun);
    this.tone = "dusk"; // the stone world's (stoneworld.js TONES)
    this.stone = null; // that world, in a game with the three weapons

    this.map = new THREE.Group();
    this.scene.add(this.map);
    this.walls = [];
    this.device = this.buildDevice();
    this.scene.add(this.device.root);
  }

  /** The stone world's tone (stoneworld.js TONES), now and from here on: one that is up is built again in it. */
  setTone(tone) {
    if (tone === this.tone) return;
    this.tone = tone;
    if (!this.stone) return;
    this.disposeMap();
    this.stone.show(false);
    this.stone.dispose();
    this.stone = new StoneWorld(this.scene, this.renderer, tone);
    this.stone.show(true);
    if (!this.drawn) return;
    const device = this.device.root.visible; // setMap hides it until the next snap says where it is
    this.setMap(this.drawn.map, this.drawn.sites);
    this.setBarrier(this.barrierShown ?? []);
    this.device.root.visible = device;
  }

  /** The look of a game with the three weapons (the stone world, with the device of device.js) or the older one: before setMap. */
  setPlain(on) {
    if (on === this.device instanceof PlainDevice) return;
    this.disposeMap();
    if (on) {
      this.light.removeFromParent();
      this.sun.removeFromParent();
      // Soft shadows of the map's boxes: none of them moves, so they are drawn once a map.
      this.renderer.setPixelRatio(Math.min(this.renderer.getPixelRatio(), STONE_PIXELS));
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFShadowMap;
      this.renderer.shadowMap.autoUpdate = false;
      this.stone = new StoneWorld(this.scene, this.renderer, this.tone);
      this.stone.show(true);
    } else {
      this.stone.show(false);
      this.stone.dispose();
      this.stone = null;
      this.scene.background.setHex(SKY_COLOR);
      this.scene.add(this.light, this.sun);
    }
    this.device.root.removeFromParent();
    this.device = on ? new PlainDevice() : this.buildDevice();
    this.scene.add(this.device.root);
  }

  /**
   * Replaces the map: a floor the size of the bounds and one box per map box, and each of the
   * objective's sites (objective.js sitesOf: a list of {minX, minZ, maxX, maxZ}; one site alone or
   * null also do), outlined on the floor as the group named "site<index>".
   */
  setMap(map, sites = null) {
    this.disposeMap();
    this.drawn = { map, sites };
    const colors = SAND;
    const { min, max } = map.bounds;
    const sx = max[0] - min[0];
    const sz = max[2] - min[2];
    const cx = (min[0] + max[0]) / 2;
    const cz = (min[2] + max[2]) / 2;

    if (!this.stone) {
      const floor = new THREE.Mesh(
        new THREE.PlaneGeometry(sx, sz),
        new THREE.MeshLambertMaterial({ color: colors.floor }),
      );
      floor.rotation.x = -Math.PI / 2;
      floor.position.set(cx, 0, cz);
      this.map.add(floor);
      this.map.add(this.buildGrid(min, max, colors));
    }
    const list = !sites ? [] : Array.isArray(sites) ? sites : [sites];
    list.forEach((site, k) => {
      const outline = this.buildSite(site);
      outline.name = `site${k}`;
      this.map.add(outline);
    });
    this.setDevice({ visible: false });
    if (this.stone) {
      this.walls = this.stone.build(map, list, this.map, outerSide);
      return;
    }

    const edgeMaterial = new THREE.LineBasicMaterial({ color: colors.edge });
    this.walls = [];
    for (const box of map.boxes) {
      const size = [0, 1, 2].map((k) => box.max[k] - box.min[k]);
      const center = [0, 1, 2].map((k) => (box.min[k] + box.max[k]) / 2);
      const geometry = new THREE.BoxGeometry(size[0], size[1], size[2]);
      const side = outerSide(box, map.bounds);
      const material = new THREE.MeshLambertMaterial({ color: side ? colors.wall : boxColor(colors, size[1]) });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(center[0], center[1], center[2]);
      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(geometry),
        side ? new THREE.LineBasicMaterial({ color: colors.edge, transparent: true }) : edgeMaterial,
      );
      mesh.add(edges);
      this.map.add(mesh);
      if (side) this.walls.push({ mesh, edges, side, bounds: map.bounds, faded: false });
    }
  }

  /**
   * The walls of light at the edges of the two teams' areas (objective.js barrierEdges), as the group named "barrier",
   * hidden until showBarrier(true). Part of the map: setMap clears it, so call this after it.
   */
  setBarrier(edges) {
    this.barrierShown = edges;
    if (!edges.length) return;
    const group = new THREE.Group();
    group.name = "barrier";
    group.visible = false;
    const sheet = new THREE.MeshBasicMaterial({ color: BARRIER_COLOR, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false });
    const foot = new THREE.MeshBasicMaterial({ color: BARRIER_COLOR, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false });
    for (const { x0, z0, x1, z1 } of edges) {
      const length = Math.hypot(x1 - x0, z1 - z0);
      for (const [height, material] of [[BARRIER_HEIGHT, sheet], [0.05, foot]]) {
        const mesh = new THREE.Mesh(new THREE.PlaneGeometry(length, height), material);
        mesh.position.set((x0 + x1) / 2, height / 2, (z0 + z1) / 2);
        if (x0 === x1) mesh.rotation.y = Math.PI / 2;
        group.add(mesh);
      }
    }
    this.map.add(group);
  }

  showBarrier(on) {
    const group = this.map.getObjectByName("barrier");
    if (group) group.visible = on;
  }

  buildGrid(min, max, colors) {
    const minor = [];
    const major = [];
    const y = 0.004;
    for (let x = Math.ceil(min[0]); x <= Math.floor(max[0]); x++) {
      (x % 5 === 0 ? major : minor).push(x, y, min[2], x, y, max[2]);
    }
    for (let z = Math.ceil(min[2]); z <= Math.floor(max[2]); z++) {
      (z % 5 === 0 ? major : minor).push(min[0], y, z, max[0], y, z);
    }
    const group = new THREE.Group();
    for (const [points, color, opacity] of [[minor, colors.grid, 0.55], [major, colors.gridMajor, 0.8]]) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
      group.add(new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color, transparent: true, opacity })));
    }
    return group;
  }

  /**
   * The site on the floor: a light tint under the grid lines and an outline above them, both flat on
   * the floor so players and boxes stand over them.
   */
  buildSite(site) {
    const group = new THREE.Group();
    const flat = (w, d, x, z, y, material) => {
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, d), material);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(x, y, z);
      group.add(mesh);
      return mesh;
    };
    // Lifted a few millimetres and pulled toward the camera, so they never flicker against the floor.
    const surface = { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 };
    const w = site.maxX - site.minX;
    const d = site.maxZ - site.minZ;
    const cx = (site.minX + site.maxX) / 2;
    const cz = (site.minZ + site.maxZ) / 2;
    flat(w, d, cx, cz, 0.002, new THREE.MeshBasicMaterial({ color: SITE_COLOR, opacity: this.stone ? SITE_TINT_STONE : SITE_TINT, ...surface }));
    const line = new THREE.MeshBasicMaterial({ color: SITE_COLOR, opacity: 0.9, ...surface });
    flat(w + SITE_LINE, SITE_LINE, cx, site.minZ, 0.006, line); // north and south edges, corners included
    flat(w + SITE_LINE, SITE_LINE, cx, site.maxZ, 0.006, line);
    flat(SITE_LINE, d - SITE_LINE, site.minX, cz, 0.006, line); // west and east edges between them
    flat(SITE_LINE, d - SITE_LINE, site.maxX, cz, 0.006, line);
    group.children.forEach((mesh, i) => { mesh.renderOrder = i === 0 ? 1 : 2; }); // the outline over the tint
    return group;
  }

  /** The device and its floor ring, hidden until setDevice shows them. Never disposed: it outlives maps. */
  buildDevice() {
    const root = new THREE.Group();
    root.visible = false;
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.16, 0.26), new THREE.MeshLambertMaterial({ color: DEVICE_CASE }));
    body.position.y = 0.08;
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.055, 14, 10), new THREE.MeshBasicMaterial({ color: DEVICE_DARK }));
    lamp.position.set(0.09, 0.17, 0);
    const floor = { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 };
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.46, 0.56, 40), new THREE.MeshBasicMaterial({ color: DEVICE_LIT, ...floor }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.01;
    const glow = new THREE.Mesh(new THREE.CircleGeometry(1, 40), new THREE.MeshBasicMaterial({ color: DEVICE_LIT, opacity: 0, ...floor }));
    glow.rotation.x = -Math.PI / 2;
    glow.position.y = 0.008;
    root.add(body, lamp, ring, glow);
    return { root, lamp, ring, glow, dark: new THREE.Color(DEVICE_DARK), lit: new THREE.Color(DEVICE_LIT) };
  }

  /**
   * Shows the device as objective.js deviceView describes it ({visible, pos, rate, level}): the lamp
   * and a glow on the floor flash with `level`; after the round (rate 0) it sits dark. defusing: how far a defuse is
   * (0 to 1), where the page may show it (device.js).
   */
  setDevice(view, defusing = 0) {
    const d = this.device;
    if (d instanceof PlainDevice) {
      d.show(view, defusing);
      return;
    }
    d.root.visible = view.visible;
    if (!view.visible) return;
    d.root.position.set(view.pos[0], view.pos[1], view.pos[2]);
    const level = view.level ?? 0;
    d.lamp.material.color.lerpColors(d.dark, d.lit, level);
    d.glow.material.opacity = 0.45 * level;
    d.glow.scale.setScalar(0.7 + 0.5 * level);
    d.ring.material.opacity = view.rate > 0 ? 0.9 : 0.35;
  }

  disposeMap() {
    this.stone?.disposeMap();
    this.map.traverse((o) => {
      o.geometry?.dispose();
      for (const m of [o.material ?? []].flat()) m.dispose(); // a box of stone has a material for its top
    });
    this.map.clear();
    this.walls = [];
  }

  /**
   * Makes each outer wall see-through while the camera is outside the arena on that
   * wall's side, so the wall never hides the arena.
   */
  updateWalls(cameraPosition) {
    for (const w of this.walls) {
      const { axis, sign } = w.side;
      const edge = sign < 0 ? w.bounds.min[axis] : w.bounds.max[axis];
      const outside = sign < 0 ? cameraPosition.getComponent(axis) < edge : cameraPosition.getComponent(axis) > edge;
      if (outside === w.faded) continue;
      w.faded = outside;
      for (const m of [w.mesh.material].flat()) {
        m.transparent = outside;
        m.opacity = outside ? SEE_THROUGH : 1;
        m.depthWrite = !outside;
        m.needsUpdate = true;
      }
      if (w.edges) w.edges.material.opacity = outside ? 0.3 : 1;
    }
  }

  resize(width, height) {
    this.renderer.setSize(width, height, false);
  }

  /**
   * For a slow graphics card: a frame's length (s). Two seconds of play in which most frames took longer than SLOW_FRAME
   * draw the picture at three quarters of its resolution from then on, down to one pixel a pixel of the page's.
   */
  easeResolution(dt) {
    if (!this.stone || !(dt > 0) || dt > 0.25) return; // the tab was away
    const pace = (this.pace ??= { time: 0, frames: 0, slow: 0 });
    pace.time += dt;
    pace.frames++;
    if (dt > SLOW_FRAME) pace.slow++;
    if (pace.time < 2) return;
    const now = this.renderer.getPixelRatio();
    const least = Math.min(1, window.devicePixelRatio || 1);
    if (pace.slow > pace.frames / 2 && now > least) this.renderer.setPixelRatio(Math.max(least, now * 0.75));
    this.pace = null;
  }

  /** Draws the world, and the player's own hands over it when there are any (viewmodel.js). */
  render(camera, hands = null) {
    if (this.stone) this.stone.pass(camera, () => this.renderer.render(this.scene, camera));
    else this.renderer.render(this.scene, camera);
    hands?.render(this.renderer, camera.aspect);
  }
}

/** For a box outside the bounds (an outer wall), the side it is on; otherwise null. */
function outerSide(box, bounds) {
  const eps = 1e-6;
  for (const axis of [0, 2]) {
    if (box.max[axis] <= bounds.min[axis] + eps) return { axis, sign: -1 };
    if (box.min[axis] >= bounds.max[axis] - eps) return { axis, sign: 1 };
  }
  return null;
}

// The smoke and the flash.
const CLOUD_COLOR = 0x9ea4ab;
const CLOUD_SEGMENTS = 64; // the polygon is within 3 mm of the core's circle at 2.5 m
const CLOUD_INSIDE_COLOR = 0x9ea4ab; // what a camera inside a formed cloud sees: grey, nothing else
const SPARK_COLOR = 0xfff6c8;
const SPARK_RADIUS = 0.07; // m, a flash in its wind-up
const GLARE_COLOR = 0xffffff;
// m, a live flash: at its 2 m it stays below the 2.2 m tops of the lowest walls and inside the 0.25 m a flash stops
// short of a wall, so its sphere shows little more than its point does
const GLARE_RADIUS = 0.18;
const MAX_REMNANTS = 4; // clouds that ended, still fading
const REMNANT_LEFT = 0.3; // s: a cloud that goes with more time left than this was cleared (a new round), not ended
const MARKER_COLOR = 0xf4f7fb;
const FLASH_MARKER_COLOR = 0xffe27a;
const MAX_POOL = 10; // the core's smoke and flash slots (MAX_SMOKES, MAX_FLASHES)

/**
 * The smoke and the flash in the scene (abilities design, section 2.14), from a frame's `abilities`:
 * - a formed cloud: an opaque grey column of exactly the core's size (radius smoke_radius, from the bounds' floor to
 *   their top), its inside faces drawn too, so it hides what the core hides and no more; a camera inside one sees only
 *   grey (the core: an eye in a cloud sees nobody);
 * - a forming cloud: a dashed ring of the cloud's radius on the floor, in its team's colour; in play mode only the
 *   player's own team's (viewerTeam), in spectating and replays every one;
 * - a flash: a small bright point in its wind-up, a larger glare while live, both hidden by boxes and clouds: depth
 *   tested, and not drawn at all when the camera has no clear sight of the flash's point (the core's sight test, which
 *   decides who a flash blinds), so no part of one shows around a wall's edge or out of a cloud where its point does
 *   not;
 * - the marker while a place key is held: a ring of the cloud's radius on the floor for a smoke, a small sphere at the
 *   flash's point for a flash, drawn through walls.
 * Every object comes from a fixed pool of ten (the core's slots); nothing is allocated per frame.
 */
export class AbilityView {
  constructor(scene) {
    this.root = new THREE.Group();
    this.root.visible = false;
    scene.add(this.root);
    this.ab = null;
    this.map = null; // the hello's, for the sight test of the flashes
    this.radius = 0;
    this.height = 0;
    this.floor = 0;
    this.cloudGeometry = null;
    this.ringGeometry = null;
    this.cloudMaterial = new THREE.MeshLambertMaterial({
      color: CLOUD_COLOR, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    });
    this.clouds = Array.from({ length: MAX_POOL }, () => {
      const mesh = new THREE.Mesh(undefined, this.cloudMaterial);
      mesh.visible = false;
      mesh.renderOrder = 1;
      this.root.add(mesh);
      return mesh;
    });
    this.rings = Array.from({ length: MAX_POOL }, () => {
      const line = new THREE.LineLoop(undefined, new THREE.LineDashedMaterial({ color: 0xffffff, dashSize: 0.35, gapSize: 0.25 }));
      line.visible = false;
      this.root.add(line);
      return line;
    });
    const sparkGeometry = new THREE.SphereGeometry(SPARK_RADIUS, 12, 8);
    const glareGeometry = new THREE.SphereGeometry(GLARE_RADIUS, 20, 14);
    this.sharedGeometries = [sparkGeometry, glareGeometry];
    this.sparks = Array.from({ length: MAX_POOL }, () => {
      const mesh = new THREE.Mesh(sparkGeometry, new THREE.MeshBasicMaterial({ color: SPARK_COLOR }));
      mesh.visible = false;
      mesh.renderOrder = 6;
      this.root.add(mesh);
      return mesh;
    });
    this.glares = Array.from({ length: MAX_POOL }, () => {
      const mesh = new THREE.Mesh(glareGeometry, new THREE.MeshBasicMaterial({
        color: GLARE_COLOR, transparent: true, opacity: 0.92, depthWrite: false, blending: THREE.AdditiveBlending,
      }));
      mesh.visible = false;
      mesh.renderOrder = 7;
      this.root.add(mesh);
      return mesh;
    });
    // The markers: drawn over everything (depthTest false), so a point behind a wall still shows.
    const over = { transparent: true, depthTest: false, depthWrite: false };
    this.smokeMarker = new THREE.Mesh(undefined, new THREE.MeshBasicMaterial({ color: MARKER_COLOR, opacity: 0.85, side: THREE.DoubleSide, ...over }));
    this.smokeMarker.renderOrder = 40;
    this.flashMarker = new THREE.Mesh(new THREE.SphereGeometry(0.12, 14, 10), new THREE.MeshBasicMaterial({ color: FLASH_MARKER_COLOR, opacity: 0.95, ...over }));
    this.flashMarker.renderOrder = 41;
    this.smokeMarker.visible = this.flashMarker.visible = false;
    // A camera inside a formed cloud: a grey shell around it, drawn last over everything.
    this.inside = new THREE.Mesh(new THREE.SphereGeometry(0.2, 16, 10), new THREE.MeshBasicMaterial({ color: CLOUD_INSIDE_COLOR, side: THREE.BackSide, depthTest: false, depthWrite: false }));
    this.inside.renderOrder = 100;
    this.inside.frustumCulled = false;
    this.inside.visible = false;
    this.root.add(this.smokeMarker, this.flashMarker, this.inside);
    this.colors = [0xffffff, 0xffffff];
    this.state = { clouds: [], rings: [], sparks: [], glares: [], marker: null, inside: false };
    this.plain = false; // a game with the three weapons: plain soft clouds, a flash that winds up and bursts
    this.seen = new Map(); // that look's formed clouds in the last frame, by slot: {pos, left}
    this.remnants = []; // {pos, start}: its clouds that ended, fading
    this.lastTime = 0;
    this.lit = new Set(); // the flashes that were live in the last frame
    this.popped = []; // ...and where one has just gone live in sight of the camera, for its burst
  }

  /** That look's own shapes, made when a game first needs them. */
  setPlain(on) {
    this.plain = on;
    if (on && !this.puffs) {
      this.columns = this.clouds.map(() => columnMaterial());
      this.puffs = Array.from({ length: MAX_POOL + MAX_REMNANTS }, () => new Puffs());
      this.root.add(...this.puffs.map((p) => p.mesh));
      this.plainInside = this.inside.material;
      this.churning = insideMaterial();
      const flash = (color) => new THREE.MeshBasicMaterial({ color });
      this.windShape = new THREE.OctahedronGeometry(1, 0);
      this.liveShape = flashStar();
      this.winds = Array.from({ length: MAX_POOL }, () => new THREE.Mesh(this.windShape, flash(0xffffff)));
      this.lives = Array.from({ length: MAX_POOL }, () => new THREE.Mesh(this.liveShape, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide })));
      for (const mesh of [...this.winds, ...this.lives]) {
        mesh.visible = false;
        mesh.renderOrder = 6;
        this.root.add(mesh);
      }
    }
    this.flashMarker.material.color.setHex(on ? 0xffffff : FLASH_MARKER_COLOR);
    this.clouds.forEach((mesh, k) => { mesh.material = on ? this.columns[k] : this.cloudMaterial; });
    if (this.puffs) this.inside.material = on ? this.churning : this.plainInside;
  }

  /**
   * A new game: the clouds' size from the hello (its abilities' smoke_radius, its map's bounds), the teams' colours
   * (by team, 0xRRGGBB). With no abilities in the hello (the rule off) nothing is ever drawn. fresh: the new look.
   */
  setup(hello, colors = this.colors, fresh = weaponsOf(hello) !== null) {
    this.ab = abilitiesOf(hello);
    this.map = hello?.map ?? null;
    this.colors = colors;
    this.root.visible = this.ab !== null;
    this.lit.clear();
    this.seen.clear();
    this.remnants = [];
    this.setPlain(fresh);
    this.cloudGeometry?.dispose();
    this.ringGeometry?.dispose();
    this.smokeMarker.geometry?.dispose();
    this.cloudGeometry = this.ringGeometry = null;
    this.hideAll();
    if (!this.ab) return;
    const { min, max } = hello.map.bounds;
    this.radius = this.ab.smoke_radius;
    this.floor = min[1];
    this.height = max[1] - min[1];
    this.cloudGeometry = new THREE.CylinderGeometry(this.radius, this.radius, this.height, CLOUD_SEGMENTS, 1, false);
    const points = [];
    for (let k = 0; k < CLOUD_SEGMENTS; k++) {
      const a = (k / CLOUD_SEGMENTS) * Math.PI * 2;
      points.push(new THREE.Vector3(Math.cos(a) * this.radius, 0, Math.sin(a) * this.radius));
    }
    this.ringGeometry = new THREE.BufferGeometry().setFromPoints(points);
    for (const mesh of this.clouds) mesh.geometry = this.cloudGeometry;
    if (this.plain) {
      for (const { uniforms: u } of this.columns) [u.radius.value, u.height.value] = [this.radius, this.height];
      for (const p of this.puffs) p.setSize(this.radius, this.height);
    }
    for (const line of this.rings) {
      line.geometry = this.ringGeometry;
      line.computeLineDistances();
    }
    this.smokeMarker.geometry = new THREE.RingGeometry(Math.max(0, this.radius - 0.09), this.radius, CLOUD_SEGMENTS);
    this.smokeMarker.geometry.rotateX(-Math.PI / 2);
  }

  hideAll() {
    for (const list of [this.clouds, this.rings, this.sparks, this.glares]) for (const o of list) o.visible = false;
    for (const p of this.puffs ?? []) p.mesh.visible = false;
    if (this.winds) for (const list of [this.winds, this.lives]) for (const o of list) o.visible = false;
    this.smokeMarker.visible = this.flashMarker.visible = this.inside.visible = false;
    this.state = { clouds: [], rings: [], sparks: [], glares: [], marker: null, inside: false };
  }

  /**
   * Draws a frame's abilities. viewerTeam: the played player's team in play mode (forming clouds of the other team
   * are not drawn), null when watching. marker: {kind: "smoke"|"flash", point: [x, y, z]} while a place key is held,
   * else null. cameraPosition: a THREE.Vector3, to tell when the camera is inside a formed cloud and which flashes it
   * has a clear sight of (without it every flash is drawn, depth tested). facing: the camera's THREE.Quaternion, time:
   * the game's seconds, both for the look of a game with the three weapons.
   */
  update(frame, { viewerTeam = null, marker = null, cameraPosition = null, facing = null, time = 0 } = {}) {
    this.popped.length = 0;
    if (!this.ab) return;
    this.hideAll();
    const abilities = frame?.abilities ?? null;
    if (this.plain) this.drawPuffs(abilities, viewerTeam, cameraPosition, time);
    let cloud = 0;
    let ring = 0;
    for (const s of smokesToDraw(abilities, viewerTeam)) {
      if (s.style === "cloud") {
        const mesh = this.clouds[cloud++];
        if (!mesh) continue;
        mesh.position.set(s.pos[0], this.floor + this.height / 2, s.pos[2]);
        mesh.visible = true;
        this.state.clouds.push({ slot: s.slot, pos: [s.pos[0], s.pos[2]] });
        if (cameraPosition && Math.hypot(cameraPosition.x - s.pos[0], cameraPosition.z - s.pos[2]) < this.radius
          && cameraPosition.y >= this.floor && cameraPosition.y <= this.floor + this.height) this.state.inside = true;
      } else {
        const line = this.rings[ring++];
        if (!line) continue;
        line.position.set(s.pos[0], this.floor + 0.03, s.pos[2]);
        line.material.color.setHex(this.colors[s.team] ?? 0xffffff);
        line.visible = true;
        this.state.rings.push({ slot: s.slot, team: s.team, pos: [s.pos[0], s.pos[2]] });
      }
    }
    if (this.state.inside && cameraPosition) {
      this.inside.position.copy(cameraPosition);
      if (this.plain) this.churning.uniforms.time.value = time;
      this.inside.visible = true;
    }
    let spark = 0;
    let glare = 0;
    const eye = cameraPosition ? [cameraPosition.x, cameraPosition.y, cameraPosition.z] : null;
    const formed = this.state.clouds.map((c) => c.pos);
    for (const f of abilities?.flashes ?? []) {
      if (eye && !sightClear(this.map, eye, f.pos, formed, this.radius)) continue;
      const mesh = this.plain ? (f.live ? this.lives[glare++] : this.winds[spark++]) : f.live ? this.glares[glare++] : this.sparks[spark++];
      if (!mesh) continue;
      mesh.position.set(f.pos[0], f.pos[1], f.pos[2]);
      mesh.visible = true;
      if (this.plain) this.poseFlash(mesh, f, facing, time);
      (f.live ? this.state.glares : this.state.sparks).push({ slot: f.slot, pos: [...f.pos] });
    }
    if (this.plain) {
      this.lit.clear();
      for (const f of abilities?.flashes ?? []) if (f.live) this.lit.add(f.slot);
    }
    if (marker) {
      const m = marker.kind === "smoke" ? this.smokeMarker : this.flashMarker;
      m.position.set(marker.point[0], marker.kind === "smoke" ? this.floor + 0.04 : marker.point[1], marker.point[2]);
      m.visible = true;
      this.state.marker = { kind: marker.kind, point: [...marker.point] };
    }
  }

  /**
   * The smoke of a game with the three weapons (smokefx.js): the column churns, soft puffs lie on it and round its
   * edge, bloom out while it forms, and thin and fade as it ends. The column itself is the core's, as before.
   */
  drawPuffs(abilities, viewerTeam, eye, time) {
    if (time < this.lastTime) { // time ran back (a replay): nothing was seen ending
      this.seen.clear();
      this.remnants = [];
    }
    this.lastTime = time;
    const left = new Map((abilities?.smokes ?? []).map((s) => [s.slot, s.time_left ?? 0]));
    let puff = 0;
    let column = 0;
    const formed = new Set();
    for (const s of smokesToDraw(abilities, viewerTeam)) {
      const t = left.get(s.slot) ?? 0;
      if (s.style !== "cloud") {
        this.puffs[puff++]?.set(s.pos[0], this.floor, s.pos[2], time, "forming", 1 - Math.min(1, t / Math.max(1e-3, this.ab.smoke_delay)), eye);
        continue;
      }
      const thin = 1 - Math.min(1, t / THIN_TIME);
      const u = this.columns[column++]?.uniforms;
      if (u) {
        u.center.value.set(s.pos[0], this.floor, s.pos[2]);
        u.time.value = time;
        u.thin.value = thin;
      }
      this.puffs[puff++]?.set(s.pos[0], this.floor, s.pos[2], time, "formed", thin, eye);
      formed.add(s.slot);
      this.seen.set(s.slot, { pos: s.pos, left: t });
    }
    for (const [slot, s] of this.seen) {
      if (formed.has(slot)) continue;
      this.seen.delete(slot);
      if (s.left <= REMNANT_LEFT) this.remnants.push({ pos: s.pos, start: time });
    }
    this.remnants = this.remnants.filter((r) => time - r.start < REMNANT_TIME).slice(-MAX_REMNANTS);
    for (const r of this.remnants) this.puffs[puff++]?.set(r.pos[0], this.floor, r.pos[2], time, "remnant", (time - r.start) / REMNANT_TIME, eye);
  }

  /**
   * A flash in a game with the three weapons: in its wind-up a small cut stone that grows and spins ever faster, live a flat star. Never
   * larger than the plain look's glare, so it stays as well hidden by a wall as its point is.
   */
  poseFlash(mesh, f, facing, time) {
    if (f.live) {
      if (facing) mesh.quaternion.copy(facing);
      mesh.rotateZ(time * 2.2 + f.slot);
      mesh.scale.setScalar(GLARE_RADIUS * (0.9 + 0.1 * Math.sin(time * 21)));
      if (!this.lit.has(f.slot)) this.popped.push(f.pos);
      return;
    }
    const k = 1 - Math.min(1, f.time_left / Math.max(1e-3, this.ab.flash_windup));
    mesh.scale.setScalar(SPARK_RADIUS * (0.8 + 0.9 * k));
    mesh.rotation.set(0.4, time * 9 + 22 * k * k, 0);
  }

  /** For tests: the size of the cloud mesh, as drawn. */
  cloudSize() {
    const p = this.cloudGeometry?.parameters;
    return p ? { radiusTop: p.radiusTop, radiusBottom: p.radiusBottom, height: p.height, floor: this.floor } : null;
  }

  dispose() {
    this.root.removeFromParent();
    this.cloudGeometry?.dispose();
    this.ringGeometry?.dispose();
    this.root.traverse((o) => {
      if (o.geometry && o.geometry !== this.cloudGeometry && o.geometry !== this.ringGeometry) o.geometry.dispose();
      o.material?.dispose();
    });
  }
}

/** A live flash: a flat star of eight points, white with a thin silver edge, one across. */
function flashStar() {
  const v = [];
  const c = [];
  const color = new THREE.Color();
  for (const [scale, z, hex] of [[1, 0, 0xaeb3b8], [0.8, 0.05, 0xffffff]]) {
    color.setHex(hex);
    const at = (k) => {
      const r = scale * (k % 2 ? 0.5 : 1);
      return [Math.sin((k * Math.PI) / 8) * r, Math.cos((k * Math.PI) / 8) * r, z];
    };
    for (let k = 0; k < 16; k++) {
      v.push(0, 0, z, ...at(k + 1), ...at(k));
      for (let i = 0; i < 3; i++) c.push(color.r, color.g, color.b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(c, 3));
  return g;
}

/**
 * Debug overlay: where a player believes the enemies are. Each believed position gets a
 * translucent body-sized ghost in the enemy's team colour and a thin line from the real
 * figure's body center to it.
 */
export class Ghosts {
  /**
   * @param {THREE.Scene} scene
   * @param {object} body hello.body
   * @param {number[]} teams team of each slot
   * @param {number[]} colors team colours (0xRRGGBB), by team
   */
  constructor(scene, body, teams, colors) {
    this.body = body;
    this.root = new THREE.Group();
    this.root.visible = false;
    scene.add(this.root);
    // The believed position is the middle of the torso, so the standing body hangs from it.
    this.torsoMiddle = 0.5 * (body.stand_legs_top + body.stand_body_top);
    this.entries = teams.map((team) => {
      const color = colors[team];
      const mesh = new THREE.Mesh(
        new THREE.CylinderGeometry(body.body_radius, body.body_radius, body.stand_height, 20),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.35, depthWrite: false }),
      );
      mesh.renderOrder = 15;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(6), 3));
      const line = new THREE.Line(geometry, new THREE.LineBasicMaterial({ color, depthTest: false }));
      line.renderOrder = 16;
      line.frustumCulled = false;
      mesh.visible = line.visible = false;
      this.root.add(mesh, line);
      return { mesh, line };
    });
  }

  /**
   * @param {{slot: number, pos: number[]|null}[]|null} believed the latest debug message's list, or null to hide all
   * @param {object[]} players the frame's players (the real positions)
   */
  update(believed, players) {
    for (const e of this.entries) e.mesh.visible = e.line.visible = false;
    if (!believed) return;
    for (const b of believed) {
      const e = this.entries[b.slot];
      if (!e || !b.pos) continue;
      const real = players[b.slot];
      const sizes = bodySizes(this.body, real.crouch);
      const realMiddle = 0.5 * (sizes.legsTop + sizes.bodyTop);
      e.mesh.visible = e.line.visible = true;
      e.mesh.position.set(b.pos[0], b.pos[1] + this.body.stand_height / 2 - this.torsoMiddle, b.pos[2]);
      const a = e.line.geometry.attributes.position;
      a.setXYZ(0, real.pos[0], real.pos[1] + realMiddle, real.pos[2]);
      a.setXYZ(1, b.pos[0], b.pos[1], b.pos[2]);
      a.needsUpdate = true;
    }
  }

  setVisible(visible) {
    this.root.visible = visible;
  }

  dispose() {
    this.root.removeFromParent();
    this.root.traverse((o) => {
      o.geometry?.dispose();
      o.material?.dispose();
    });
  }
}
