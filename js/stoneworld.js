// The world of a game with the three weapons: MYSTIC's stone citadel (mystic.js; made on the branch mystic) over the
// game's own boxes, exactly their sizes and places, in one of two tones:
// - "silver": the same stone, sky and ruins without their colours, under a white moon. The only colours
//   left in the picture are the teams', the site's outline and the device's lamp;
// - "dusk" (the default): MYSTIC in its own colours, violet sky and warm lanterns, lit brighter than it was made.
// The player picks it in the settings (or with ?tone=dusk), and the browser keeps the choice.
// scene.js keeps the older games' look and calls this one when setPlain is on.
import * as THREE from "../vendor/three.module.js";
import { TILE, mapTextures, worldUvs, floorMacro, floorMaterial, groundMesh, skyDome, setSkyColors } from "./mapart.js";
import { MYSTIC_LOOK, buildMysticDecor } from "./mystic.js";

const GROUND_EXTENT = 460; // m across; past the haze's end
const SHADOW_STRENGTH = 0.7; // 1 would leave a shadow only the sky's light; less keeps what stands in one clear
const SHADOW_LAYER = 1; // the layer the moon's shadow camera draws: the map's boxes only, never a player, whose shadow could show round a corner

/** The silver tone: MYSTIC's look with white light and a grey sky; `grade` takes the colour out of the stone itself. */
const SILVER_LOOK = {
  ...MYSTIC_LOOK,
  skyColor: 0xa3a8ae,
  sky: { zenith: 0x3b3f46, horizon: 0xa3a8ae, hills: 0x6b7077, cloud: 0xd9dcdf, sun: 0xffffff, stars: 0 },
  sun: { ...MYSTIC_LOOK.sun, color: 0xf6f8fc, intensity: 1.8 },
  fill: { ...MYSTIC_LOOK.fill, color: 0xe4e8ee, intensity: 1.2 },
  hemisphere: { sky: 0xf0f2f5, ground: 0xa6a9ad, intensity: 2.4 },
  exposure: 1.12,
  grade: { tint: 0xf4f6fa, gain: 1.6 },
};
/** The dusk tone: MYSTIC's look with its colours, lit so that a player and a corner show at once (as it was made it was a night scene). */
const DUSK_LOOK = {
  ...MYSTIC_LOOK,
  skyColor: 0xa794bd,
  sky: { ...MYSTIC_LOOK.sky, zenith: 0x5a5a96, horizon: 0xa794bd, hills: 0x6a6090 },
  fogNear: 40,
  sun: { ...MYSTIC_LOOK.sun, color: 0xe6e8ff, intensity: 2.2 },
  fill: { ...MYSTIC_LOOK.fill, color: 0xffc896, intensity: 1.3 },
  hemisphere: { sky: 0xdcd8f0, ground: 0x9a8f98, intensity: 3.6 },
  exposure: 1.3,
};
export const TONES = { silver: SILVER_LOOK, dusk: DUSK_LOOK };

/** The most pixels drawn for one of the page's, each way: on a dense screen the stone costs three times the frames at 2. */
export const STONE_PIXELS = 1.25;

/** Takes the colour out of a material's result, before the haze's and the tone mapping's step: its brightness, tinted. */
function gradeMaterial(material, grade) {
  if (material.userData.graded) return;
  material.userData.graded = true;
  const before = material.onBeforeCompile;
  const key = material.customProgramCacheKey;
  const tint = new THREE.Color(grade.tint).multiplyScalar(grade.gain);
  const line = `gl_FragColor.rgb = dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722)) * vec3(${tint.toArray().map((v) => v.toFixed(4)).join(", ")});`;
  material.onBeforeCompile = function (shader, renderer) {
    before.call(this, shader, renderer);
    const at = ["#include <tonemapping_fragment>", "#include <opaque_fragment>"].find((s) => shader.fragmentShader.includes(s));
    if (at === "#include <tonemapping_fragment>") shader.fragmentShader = shader.fragmentShader.replace(at, `${line}\n${at}`);
    else if (at) shader.fragmentShader = shader.fragmentShader.replace(at, `${at}\n${line}`);
    else shader.fragmentShader = shader.fragmentShader.replace(/\}\s*$/, `${line}\n}`);
  };
  material.customProgramCacheKey = function () { return `${key.call(this)}|silver`; };
}

export class StoneWorld {
  /** @param {THREE.Scene} scene @param {THREE.WebGLRenderer|null} renderer null in tests @param {string} tone a key of TONES */
  constructor(scene, renderer, tone = "dusk") {
    this.scene = scene;
    this.renderer = renderer;
    this.look = TONES[tone] ?? DUSK_LOOK;
    this.center = new THREE.Vector3(); // the arena's middle, and how far its corners are from it
    this.radius = 0;
    this.decor = null;
    const { sun, fill, hemisphere, sky, skyColor } = this.look;
    this.root = new THREE.Group();
    this.sky = skyDome(sky, sun.direction);
    setSkyColors(this.sky, sky, sun.direction);
    this.sun = new THREE.DirectionalLight(sun.color, sun.intensity);
    this.sun.castShadow = true;
    const shadow = this.sun.shadow;
    shadow.mapSize.set(2048, 2048);
    shadow.radius = 3;
    shadow.bias = -0.0004;
    shadow.normalBias = 0.03;
    shadow.intensity = SHADOW_STRENGTH;
    shadow.camera.layers.set(SHADOW_LAYER);
    const second = new THREE.DirectionalLight(fill.color, fill.intensity);
    second.position.copy(fill.direction); // aimed at the origin: only its direction counts
    this.root.add(this.sky, this.sun, this.sun.target, second, new THREE.HemisphereLight(hemisphere.sky, hemisphere.ground, hemisphere.intensity));
    this.fog = new THREE.Fog(skyColor, this.look.fogNear, this.look.fogNear + this.look.fogSpan);
  }

  /** Puts its sky, haze and lights in the scene, or takes them out. */
  show(on) {
    if (on) this.scene.add(this.root);
    else this.root.removeFromParent();
    this.scene.fog = on ? this.fog : null;
    if (on) this.scene.background.set(this.look.skyColor);
  }

  /** Lets go of what the graphics card holds for it; the map's own goes with disposeMap. */
  dispose() {
    this.sun.shadow.dispose();
    this.sky.geometry.dispose();
    this.sky.material.dispose();
  }

  /** Builds the map into `group` (the boxes, the floor, the ground outside, the decor) and returns its outer walls for scene.js updateWalls. */
  build(map, sites, group, outerSide) {
    const look = this.look;
    const { min, max } = map.bounds;
    const textures = { ...mapTextures(), ...look.textures() };
    this.macro = floorMacro(map);
    this.grime = look.floorGrime(map, this.macro.rect);
    const floorGeometry = new THREE.PlaneGeometry(max[0] - min[0], max[2] - min[2]).rotateX(-Math.PI / 2)
      .translate((min[0] + max[0]) / 2, min[1], (min[2] + max[2]) / 2);
    const floor = new THREE.Mesh(
      worldUvs(floorGeometry, this.tileOf(look.floorTexture)),
      floorMaterial({ ...this.surface(textures, look.floorTexture, 0.8), color: look.floor, roughness: 0.9 }, this.macro, look.paint, this.grime),
    );
    floor.receiveShadow = true;
    // The ground round the arena, out to the haze, the floor cut out.
    const hole = { min: [min[0], min[2]], max: [max[0], max[2]] };
    const outline = { min: [...hole.min], max: [...hole.max] };
    for (const box of map.boxes) {
      outline.min = [Math.min(outline.min[0], box.min[0]), Math.min(outline.min[1], box.min[2])];
      outline.max = [Math.max(outline.max[0], box.max[0]), Math.max(outline.max[1], box.max[2])];
    }
    const ground = groundMesh(hole, outline, GROUND_EXTENT, { color: look.ground, map: textures.ground, bumpMap: textures.ground, bumpScale: 1, roughness: 1 }, min[1]);
    ground.receiveShadow = true;
    group.add(floor, ground);
    const walls = this.buildBoxes(map, textures, group, outerSide);
    this.placeSun(map);
    this.decor = buildMysticDecor(map, sites, textures);
    group.add(this.decor.root);
    const motes = look.grade && this.decor.root.getObjectByName("motes"); // without their colour they read as snow
    if (motes) motes.visible = false;
    if (look.grade) {
      for (const o of [floor, ground, this.decor.root, ...this.boxes]) {
        o.traverse((m) => { for (const material of [m.material ?? []].flat()) gradeMaterial(material, look.grade); });
      }
    }
    return walls;
  }

  /** A surface's texture parameters: the colour map, and its relief: a normal map if the look has one, else itself as a bump map. */
  surface(textures, name, bump) {
    const normal = this.look.normals[name];
    return normal ? { map: textures[name], normalMap: textures[normal] } : { map: textures[name], bumpMap: textures[name], bumpScale: bump };
  }

  /** Metres of world one repeat of a texture covers. */
  tileOf(name) {
    return this.look.tiles[name] ?? TILE[name];
  }

  /**
   * One mesh per map box, exactly its size and place, dressed by kind (mystic.js mysticKind). Inner boxes of a kind
   * share their materials; each outer wall has its own, to fade on its own.
   */
  buildBoxes(map, textures, group, outerSide) {
    const floorY = map.bounds.min[1];
    const make = (kind) => {
      const b = this.look.boxes[kind];
      const material = (name, color) => this.look.boxMaterial({ ...this.surface(textures, name, b.bump), color, roughness: b.roughness }, floorY, kind);
      const side = material(b.side, b.color);
      return b.top === b.side && b.topColor === undefined ? side : [side, material(b.top, b.topColor ?? b.color)];
    };
    // A box with its own top: three draws (two sides, the top, the other four) instead of one a face.
    const topApart = (geometry) => {
      const [px, nx, py, ny, pz, nz] = geometry.groups;
      geometry.clearGroups();
      geometry.addGroup(px.start, px.count + nx.count, 0);
      geometry.addGroup(py.start, py.count, 1);
      geometry.addGroup(ny.start, ny.count + pz.count + nz.count, 0);
    };
    const shared = {};
    const walls = [];
    this.boxes = [];
    for (const box of map.boxes) {
      const size = [0, 1, 2].map((k) => box.max[k] - box.min[k]);
      const center = [0, 1, 2].map((k) => (box.min[k] + box.max[k]) / 2);
      const side = outerSide(box, map.bounds);
      const kind = this.look.kindOf(size, side, map);
      const material = side ? make(kind) : (shared[kind] ??= make(kind));
      const geometry = worldUvs(new THREE.BoxGeometry(...size, ...this.look.boxSegments(size, kind)), this.tileOf(this.look.boxes[kind].side), center);
      this.look.boxGeometry(geometry, size, kind);
      if (Array.isArray(material)) topApart(geometry);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(...center);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.layers.enable(SHADOW_LAYER);
      group.add(mesh);
      this.boxes.push(mesh);
      if (side) walls.push({ mesh, edges: null, side, bounds: map.bounds, faded: false });
    }
    return walls;
  }

  /** Aims the moon at the arena's middle, fits its shadow to the arena and the walls, and asks for the shadows once: nothing that casts one moves. */
  placeSun(map) {
    const { min, max } = map.bounds;
    this.center.set((min[0] + max[0]) / 2, min[1], (min[2] + max[2]) / 2);
    this.radius = Math.hypot(max[0] - min[0], max[2] - min[2]) / 2;
    const reach = this.radius + 4; // the walls and the shadows they throw outward
    const away = Math.max(60, reach + 10);
    this.sun.position.copy(this.center).addScaledVector(this.look.sun.direction, away);
    this.sun.target.position.copy(this.center);
    const cam = this.sun.shadow.camera;
    cam.left = cam.bottom = -reach;
    cam.right = cam.top = reach;
    cam.near = 1;
    cam.far = away + reach + (max[1] - min[1]);
    cam.updateProjectionMatrix();
    if (this.renderer) this.renderer.shadowMap.needsUpdate = true;
  }

  /** A frame of the decor: banners stir, lanterns flicker, the upper walls hide from a high camera. */
  update(dt, phase, cameraPosition) {
    this.decor?.update(dt, phase, cameraPosition);
  }

  /**
   * Runs `draw` as the world's pass: the sky round the camera, the haze starting as much farther as the camera is
   * outside the arena (so the top view is as clear as a player's), tone mapped for this pass only.
   */
  pass(camera, draw) {
    this.sky.position.copy(camera.position);
    this.fog.near = this.look.fogNear + Math.max(0, camera.position.distanceTo(this.center) - this.radius);
    this.fog.far = this.fog.near + this.look.fogSpan;
    const r = this.renderer;
    const before = [r.toneMapping, r.toneMappingExposure];
    r.toneMapping = THREE.NeutralToneMapping;
    r.toneMappingExposure = this.look.exposure;
    const out = draw();
    [r.toneMapping, r.toneMappingExposure] = before;
    return out;
  }

  /** Builds every shader the world can need now, so that nothing's first appearance stalls a frame. */
  precompile(camera) {
    const r = this.renderer;
    const parallel = r.extensions.has("KHR_parallel_shader_compile");
    const built = this.pass(camera, () => (parallel ? r.compileAsync(this.scene, camera) : Promise.resolve(r.compile(this.scene, camera))));
    return built.then(() => { for (const program of r.info.programs) program.getUniforms(); });
  }

  /** The map's own textures and the decor's; the meshes go with the group's. */
  disposeMap() {
    this.decor?.dispose();
    this.macro?.texture.dispose();
    this.grime?.dispose();
    this.decor = this.macro = this.grime = null;
    this.boxes = [];
  }
}
