// MYSTIC's look, an arcane citadel at dusk (docs/superpowers/specs/2026-12-09-mystic-map-design.md, section 7): the
// palette scene.js applies when the hello's map is named "mystic", how its boxes are dressed by size (weathered stone,
// crates bound in iron, hedges; mysticart.js), and the decor built over the map: the walls drawn up past the game's
// height with a gold band at it, their stretches, towers, windows, plinths, quoins, rubble and ivy (mysticdetail.js),
// lanterns (a few guttering or dead) and banners stirring on the walls, a rune circle and floating crystals on each
// site, water in the fountain, and the wards across the spawn exits, which stand in the countdown and dissolve when
// the round goes live. Nothing below the game's wall height stands in open floor except flat floor marks, low rubble
// and leaves, the wards (see-through, gone once the round is live), wall-mounted lanterns and drifting motes; so
// nothing drawn suggests cover that the game does not have. No new lights: what glows is emissive or additive.
import * as THREE from "../vendor/three.module.js";
import { random } from "./mapart.js";
import { PHASE_COUNTDOWN } from "./protocol.js";
import {
  BoxBatch, MYSTIC_NORMALS, MYSTIC_TILE, SETTLE_GLSL, TRIM, addFaceEdges, floorGrime, mergeGeometries, mysticTextures, settle, settled,
  weatheredMaterial,
} from "./mysticart.js";
import { buildDetail, planSkyline } from "./mysticdetail.js";
import { innerWalls, isOuter, openFaces } from "./mysticplan.js";

export { innerWalls, openAt, openFaces } from "./mysticplan.js";

export const MYSTIC_NAME = "mystic";

/** Whether a map (a hello's) is MYSTIC. */
export function isMystic(map) {
  return map?.name === MYSTIC_NAME;
}

export const UPPER_HIDE_ABOVE = 14; // m: a camera higher than this (the top view, a high free camera) sees the walls at the game's height
// The gold band: its height, how far under the wall's top, how far it stands out (its plates up to this), the share of
// its plates gone.
const BAND = { below: 0.25, proud: 0.05, gap: 0.03, missing: 0.07 };
const SCONCE_Y = 2.9; // m: the lanterns' height on the walls
const SCONCE_SPACING = 9; // m between lanterns along a wall
// The banners: width, length (m, each its own), the rod's height, the drawn wall's least height over the rod, the
// shortest stretch of wall that gets them.
const BANNER = { width: 1.5, length: [2.7, 3.5], rod: 8.2, above: 0.4, minRun: 14 };
const DEAD_LANTERNS = 0.08; // the share of lanterns burnt out
const GUTTERING = 0.06; // the share that gutter, dimming now and then
const WARD_RISE = 0.4; // s for a ward to stand once the countdown starts
const WARD_FADE = 0.8; // s for it to dissolve once the round is live

// Site colours: A teal and B violet, apart from both team colours (amber and deep blue) and from each other.
const SITE_RUNES = [0x3fd9c4, 0xb27bff];
const LANTERN_COLOR = 0xffb45a;

/**
 * The spawn wards, as lines across each spawn band's exits (scripts/make_mystic.py's AREAS: the attackers' Moon Gate
 * band ends at z 48, the defenders' Sanctum at z -50). tests/mystic.test.js checks each lies across open floor between
 * two walls of data/maps/mystic.json.
 */
export const WARDS = [
  { team: 0, z: 48, x0: -34, x1: -24 },
  { team: 0, z: 48, x0: -16, x1: -4 },
  { team: 0, z: 48, x0: 8, x1: 22 },
  { team: 1, z: -50, x0: -28, x1: -20 },
  { team: 1, z: -50, x0: 20, x1: 30 },
];

/** The look scene.js applies on MYSTIC (its default look has the same keys, and these extras: textures, tiles, the
 * floor's texture and grime, and how a box's material and geometry are made). */
export const MYSTIC_LOOK = {
  skyColor: 0x7a6390, // the fog and the background: violet haze (the sky's horizon too, so the ground fades into it)
  sky: { zenith: 0x161538, horizon: 0x7a6390, hills: 0x2a2447, cloud: 0xc9a0c0, sun: 0xe9edff, stars: 1 },
  fogNear: 14,
  fogSpan: 170,
  // The moon: low over the attackers' end, cool; it casts the walls' shadows.
  sun: { color: 0xc5cdff, intensity: 1.55, direction: new THREE.Vector3(0.35, 0.5, 0.8).normalize() },
  // A warm fill from the other side: the lanterns' light on the faces turned from the moon.
  fill: { color: 0xffb27a, intensity: 0.5, direction: new THREE.Vector3(-0.5, 0.45, -0.75).normalize() },
  hemisphere: { sky: 0xb3abd6, ground: 0x4c4252, intensity: 1.55 },
  exposure: 1.18,
  floor: 0xb9b0a6, // flagstones
  floorTexture: "flagstones",
  paint: 0xe2b95c, // gold inlay
  ground: 0x4a4258,
  textures: mysticTextures,
  tiles: MYSTIC_TILE,
  normals: MYSTIC_NORMALS,
  floorGrime,
  // Stone takes its colour from the light: the stone itself warm grey, the dusk making it violet. Every box is
  // weathered (mysticart.js weatheredMaterial); the covers' edges chipped, the crates' and shelves' bound in iron.
  boxes: {
    wall: { color: 0x9b9289, side: "masonry", top: "stone", roughness: 0.92, bump: 1.6, edges: false },
    solid: { color: 0x9b9289, topColor: 0x5f5a55, side: "masonry", top: "stone", roughness: 0.92, bump: 1.6, edges: false },
    pillar: { color: 0xd8cebf, side: "ashlar", top: "ashlar", roughness: 0.7, bump: 0.9, trim: TRIM.chipped },
    shelf: { color: 0x7d5538, side: "wood", top: "wood", roughness: 0.8, bump: 1.2, trim: TRIM.iron, moss: 0.4 },
    crate: { color: 0x9c7752, side: "wood", top: "wood", roughness: 0.75, bump: 1.2, trim: TRIM.iron, moss: 0.4 },
    planter: { color: 0xa99d8d, topColor: 0x86b06a, side: "ashlar", top: "hedge", roughness: 0.92, bump: 1, trim: TRIM.chipped },
    fountain: { color: 0xcfc4b4, side: "ashlar", top: "stone", roughness: 0.6, bump: 0.7, trim: TRIM.chipped },
    step: { color: 0xc7ab84, side: "stone", top: "flagstones", roughness: 0.9, bump: 1.2, trim: TRIM.chipped },
  },
  kindOf: mysticKind,
  // The walls settle (mysticart.js SETTLE): cut into cells a metre or so across so they can bend; the covers stand true.
  boxMaterial(params, floorY, kind) {
    const b = MYSTIC_LOOK.boxes[kind];
    return weatheredMaterial(params, { floorY, moss: b.moss ?? 1, streak: b.streak ?? 1, trim: b.trim ?? TRIM.none, settle: isWall(kind) ? 1 : 0 });
  },
  boxSegments: (size, kind) => (isWall(kind) ? [Math.ceil(size[0] / 1.5), Math.ceil(size[1]), Math.ceil(size[2] / 1.5)] : [1, 1, 1]),
  boxGeometry: (geometry, size) => addFaceEdges(geometry, size),
};

const isWall = (kind) => kind === "wall" || kind === "solid";

/**
 * A box's kind on MYSTIC, from its size [x, y, z] and whether it is an outer wall: the game's walls (as tall as the
 * bounds), and the covers by size: up to 1.2 m planters and hedges (one 4 m across or more, the fountain), up to 2 m
 * relic crates, taller ones pillars and statues, or bookshelves when three times as long as deep.
 */
export function mysticKind(size, outer, map) {
  if (outer) return "wall";
  const [w, h, d] = size;
  if (h >= map.bounds.max[1] - map.bounds.min[1] - 1e-6) return "solid";
  if (h <= 0.6) return "step";
  if (h <= 1.2) return Math.min(w, d) >= 4 ? "fountain" : "planter";
  if (h < 2) return "crate";
  return Math.max(w, d) >= 3 * Math.min(w, d) ? "shelf" : "pillar";
}

/** A ward's level (1 standing, 0 gone) a frame later: it rises in the countdown and dissolves in any other phase. */
export function nextWardLevel(level, phase, dt) {
  if (phase === PHASE_COUNTDOWN) return Math.min(1, level + dt / WARD_RISE);
  return Math.max(0, level - dt / WARD_FADE);
}

/** Points along a stretch every `spacing` m, centred in it: distances from its start. */
function spaced(length, spacing) {
  const n = Math.max(1, Math.floor(length / spacing));
  const first = (length - (n - 1) * spacing) / 2;
  return Array.from({ length: n }, (_, i) => first + i * spacing);
}

/** A soft round glow, white with its alpha falling off: the lanterns' and the crystals' halos. */
function glowTexture(size = 64) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const r = Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) / (size / 2);
      const a = Math.max(0, 1 - r);
      const i = 4 * (y * size + x);
      data[i] = data[i + 1] = data[i + 2] = 255;
      data[i + 3] = Math.round(255 * a * a);
    }
  }
  const t = new THREE.DataTexture(data, size, size);
  t.needsUpdate = true;
  return t;
}

// The banners' designs: cloth colour, sigil, how torn their foot is (0 to 1), faded or not.
const BANNERS = [
  { cloth: [58, 36, 102], sigil: "crescent", torn: 0.15 },
  { cloth: [22, 64, 72], sigil: "star", torn: 0.45 },
  { cloth: [92, 28, 44], sigil: "eye", torn: 0.3 },
  { cloth: [84, 70, 108], sigil: "crescent", torn: 1, faded: true },
];

/** Whether a point on a banner (metres from its middle, across and up) is in its sigil. */
function inSigil(sigil, x, y) {
  const r = Math.hypot(x, y);
  if (sigil === "crescent") return r < 0.32 && Math.hypot(x - 0.12, y + 0.03) > 0.27;
  if (sigil === "star") return r < 0.34 * (0.4 + 0.6 * Math.abs(Math.cos(4 * Math.atan2(y, x))) ** 6);
  const almond = 0.17 * (1 - (x / 0.38) ** 2); // the eye: an almond rim and a pupil
  return (Math.abs(x) < 0.38 && Math.abs(y) < almond && Math.abs(y) > almond * 0.62) || r < 0.075;
}

/**
 * The banners' cloth, one design a column (BANNERS): folds, a gold border and sigil, the foot cut in a V, ragged where
 * torn, holed on the worst, grimy toward the foot. Transparent where cut (the material cuts it with alphaTest). Rows
 * run bottom up; `length` the banner's length the sigil is drawn for (m).
 */
function bannerAtlas(w = 64, h = 192, length = 3.1) {
  const n = BANNERS.length;
  const width = w * n;
  const data = new Uint8Array(width * h * 4);
  const rand = random(81);
  const gold = [226, 185, 92];
  BANNERS.forEach((d, k) => {
    const raw = Array.from({ length: w }, () => rand());
    const rag = raw.map((_, x) => (raw[Math.max(0, x - 1)] + raw[x] + raw[Math.min(w - 1, x + 1)]) / 3);
    const holes = d.torn > 0.8 ? Array.from({ length: 4 }, () => ({ u: 0.2 + rand() * 0.6, v: 0.18 + rand() * 0.5, r: 0.025 + rand() * 0.04 })) : [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const u = (x + 0.5) / w;
        const v = (y + 0.5) / h;
        const i = 4 * (y * width + k * w + x);
        const notch = 0.1 * (1 - Math.abs(2 * u - 1));
        const cut = v < notch + d.torn * 0.08 * rag[x] || holes.some((o) => Math.hypot((u - o.u) * BANNER.width, (v - o.v) * length) < o.r * length * 0.5);
        const fold = 0.8 + 0.2 * Math.cos(u * Math.PI * 6);
        const grime = 1 - 0.4 * Math.max(0, 1 - v / 0.35);
        const border = u < 0.07 || u > 0.93 || v > 0.955 || (d.torn < 0.4 && Math.abs(v - notch - 0.035) < 0.018);
        const sigil = inSigil(d.sigil, (u - 0.5) * BANNER.width, (v - 0.6) * length);
        let c = border || sigil ? gold : d.cloth.map((q) => q * fold);
        if (d.faded) c = c.map((q, j) => 0.6 * q + 0.4 * d.cloth[j] * 1.3);
        data[i] = c[0] * grime;
        data[i + 1] = c[1] * grime;
        data[i + 2] = c[2] * grime;
        data[i + 3] = cut ? 0 : 255;
      }
    }
  });
  const t = new THREE.DataTexture(data, width, h);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/** The banners as one geometry: a plane each, hung from its rod over the wall, its design's column of the atlas and
 * its sway (a phase, and how far down the banner a point is: 0 at the rod, 1 at the foot). */
function bannerGeometry(list) {
  return mergeGeometries(list.map((b) => {
    const g = new THREE.PlaneGeometry(BANNER.width, b.length, 1, 8);
    const p = g.attributes.position;
    const uv = g.attributes.uv;
    const sway = new Float32Array(p.count * 2);
    for (let i = 0; i < p.count; i++) {
      uv.setX(i, (b.design + uv.getX(i)) / BANNERS.length);
      sway[2 * i] = b.phase;
      sway[2 * i + 1] = 0.5 - p.getY(i) / b.length;
    }
    g.setAttribute("sway", new THREE.BufferAttribute(sway, 2));
    g.rotateY(Math.atan2(b.normal[0], b.normal[1]));
    g.translate(b.x + b.normal[0] * 0.05, BANNER.rod - b.length / 2, b.z + b.normal[1] * 0.05);
    return g;
  }));
}

/** The banners' cloth, stirring: each swings out from its wall, more toward its foot. */
function bannerMaterial(map) {
  const material = new THREE.MeshStandardMaterial({ map, alphaTest: 0.5, roughness: 0.95, side: THREE.DoubleSide });
  const time = { value: 0 };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.time = time;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec2 sway;\nuniform float time;")
      .replace("#include <begin_vertex>", `#include <begin_vertex>
float swing = 0.6 * sin(time * 1.1 + sway.x) + 0.4 * sin(time * 2.3 + sway.x * 1.7 + sway.y * 2.5);
transformed += normal * swing * 0.1 * sway.y * sway.y;`);
  };
  material.userData.time = time;
  return settled(material, "banner");
}

/**
 * A lantern: a glass body between four corner posts, a pyramid cap and a foot. The glass's vertex colour is white,
 * the iron's dark, and the material's glow is scaled by it; so the glass alone glows.
 */
function lanternGeometry() {
  const iron = 0.1;
  const parts = [];
  const part = (g, shade) => {
    g.setAttribute("color", new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 3).fill(shade), 3));
    parts.push(g.index ? g.toNonIndexed() : g);
  };
  part(new THREE.BoxGeometry(0.2, 0.26, 0.2), 1);
  for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) part(new THREE.BoxGeometry(0.035, 0.3, 0.035).translate(x * 0.1, 0, z * 0.1), iron);
  part(new THREE.ConeGeometry(0.18, 0.13, 4).rotateY(Math.PI / 4).translate(0, 0.215, 0), iron);
  part(new THREE.BoxGeometry(0.24, 0.035, 0.24).translate(0, -0.15, 0), iron);
  return mergeGeometries(parts);
}

/** The lanterns' material: the glow scaled by the vertex colour (glass or iron) and the instance colour (its flame:
 * a guttering or dead one dimmer), so one material flickers each. */
function lanternMaterial() {
  const material = new THREE.MeshStandardMaterial({ color: 0x4a3420, emissive: LANTERN_COLOR, emissiveIntensity: 1.6, roughness: 0.4, vertexColors: true });
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
totalEmissiveRadiance *= vColor.rgb;
#endif`);
  };
  material.customProgramCacheKey = () => "mysticLantern";
  return settled(material, "lantern");
}

/** The fountain's water: dark, rippling, the dusk sky in it and the moon glinting. */
function waterMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { time: { value: 0 } }]),
    vertexShader: `
      varying vec2 vXZ;
      #include <fog_pars_vertex>
      void main() {
        vXZ = (modelMatrix * vec4(position, 1.0)).xz;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      uniform float time;
      varying vec2 vXZ;
      #include <fog_pars_fragment>
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      void main() {
        float n = 0.6 * vnoise(vXZ * 2.2 + vec2(time * 0.25, time * 0.18)) + 0.4 * vnoise(vXZ * 5.3 - vec2(time * 0.4, -time * 0.3));
        vec3 col = mix(vec3(0.02, 0.06, 0.08), vec3(0.3, 0.25, 0.42), 0.2 + 0.35 * n);
        col += vec3(0.85, 0.88, 1.0) * smoothstep(0.74, 0.95, n) * 0.5;
        gl_FragColor = vec4(col, 1.0);
        #include <fog_fragment>
      }`,
    fog: true,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
}

// The fog's share for an additive glow (it fades to nothing, not to the fog's colour): three's Fog uniforms.
const FOG_FADE = `
  #ifdef USE_FOG
    gl_FragColor.rgb *= 1.0 - smoothstep(fogNear, fogFar, vFogDepth);
  #endif`;

/** The rune circle on a site's floor, in its colour: rings, a turning band of glyph strokes and a six-point star. */
function runeMaterial(color) {
  return new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { color: { value: new THREE.Color(color) }, time: { value: 0 } }]),
    vertexShader: `
      varying vec2 vUv;
      #include <fog_pars_vertex>
      void main() {
        vUv = uv * 2.0 - 1.0;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      uniform vec3 color;
      uniform float time;
      varying vec2 vUv;
      #include <fog_pars_fragment>
      float line(float d, float w) { return 1.0 - smoothstep(0.0, w, abs(d)); }
      float hash(float n) { return fract(sin(n) * 43758.5453); }
      void main() {
        float r = length(vUv);
        if (r > 1.0) discard;
        float a = atan(vUv.y, vUv.x);
        float ink = line(r - 0.97, 0.012) + line(r - 0.86, 0.008) + line(r - 0.62, 0.01) + 0.6 * line(r - 0.16, 0.01);
        // Glyph strokes between the outer rings, the band turning slowly.
        float seg = 48.0;
        float t = (a + time * 0.05) / 6.2831853 * seg;
        float cell = floor(t);
        float f = fract(t);
        float h = hash(cell * 7.13);
        float band = step(0.875, r) * step(r, 0.955);
        float stroke = band * (line(f - 0.5, 0.06) * step(0.3, h) + line(r - mix(0.89, 0.935, h), 0.006) * step(h, 0.6));
        ink += stroke;
        // A six-point star: two triangles, inscribed in the ring at 0.62.
        float star = 0.0;
        for (int k = 0; k < 6; k++) {
          float th = float(k) * 1.0471976 + 0.5235988;
          vec2 n = vec2(cos(th), sin(th));
          star = max(star, line(dot(vUv, n) - 0.31, 0.008) * step(length(vUv), 0.62));
        }
        ink += star;
        float pulse = 0.8 + 0.2 * sin(time * 1.3);
        gl_FragColor = vec4(color * clamp(ink, 0.0, 1.2) * 0.75 * pulse + color * 0.05 * (1.0 - r), 1.0);
        ${FOG_FADE}
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
    fog: true,
  });
}

/** The wards: a gold lattice over a violet sheen, brighter at the edges, shimmering; `level` dissolves them. */
function wardMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { time: { value: 0 }, level: { value: 0 } }]),
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vWorld;
      #include <fog_pars_vertex>
      ${SETTLE_GLSL}
      void main() {
        vUv = uv;
        vec3 at = position + settle((modelMatrix * vec4(position, 1.0)).xyz); // with the walls it spans
        vWorld = (modelMatrix * vec4(at, 1.0)).xyz;
        vec4 mvPosition = modelViewMatrix * vec4(at, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      uniform float time;
      uniform float level;
      varying vec2 vUv;
      varying vec3 vWorld;
      #include <fog_pars_fragment>
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      void main() {
        vec2 p = vec2(vWorld.x + vWorld.z, vWorld.y);
        float n = vnoise(p * 1.7) * 0.7 + vnoise(p * 4.1) * 0.3;
        if (n > level) discard;
        // A hexagonal lattice, 0.6 m across.
        vec2 q = p / 0.6;
        q.x *= 1.1547;
        q.y += mod(floor(q.x), 2.0) * 0.5;
        vec2 g = abs(fract(q) - 0.5);
        float hex = 1.0 - smoothstep(0.0, 0.06, abs(max(g.x * 1.5 + g.y, g.y * 2.0) - 1.0) * 0.5);
        float edge = 1.0 - smoothstep(0.0, 0.08, min(min(vUv.x, 1.0 - vUv.x), vUv.y));
        float shimmer = 0.6 + 0.4 * vnoise(vec2(p.x * 0.8, p.y * 0.6 - time * 0.7));
        vec3 gold = vec3(1.0, 0.78, 0.42);
        vec3 violet = vec3(0.55, 0.38, 1.0);
        vec3 col = violet * 0.22 * shimmer + gold * (0.32 * hex * shimmer + 0.7 * edge);
        // The dissolving rim: bright where the noise meets the level.
        col += gold * 1.4 * (1.0 - smoothstep(0.0, 0.07, level - n)) * step(level, 0.999);
        // Fading toward the top, so it reads as a field, not a pane.
        col *= mix(1.0, 0.35, smoothstep(0.4, 1.0, vUv.y));
        gl_FragColor = vec4(col, 1.0);
        ${FOG_FADE}
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    fog: true,
  });
}

/**
 * The decor over a MYSTIC map: { root, upper (hidden from high cameras), ward, sconces, banners, crystals, detail,
 * wardLevel, update(dt, phase, cameraPosition), dispose() }. `sites` are objective.js's {minX, minZ, maxX, maxZ};
 * `textures` mapart.js's mapTextures() and mysticart.js's mysticTextures() together.
 */
export function buildMysticDecor(map, sites, textures) {
  const root = new THREE.Group();
  root.name = "mystic";
  const upper = new THREE.Group();
  upper.name = "mystic-upper";
  root.add(upper);
  const own = []; // textures made here, disposed with the decor
  const top = map.bounds.max[1];
  const floorY = map.bounds.min[1];
  const walls = innerWalls(map);
  const rand = random(17);
  const plan = planSkyline(map, rand);

  // The gold band at the game's top: tarnished plates of uneven length, each sitting a little differently, the odd
  // one gone.
  const gold = weatheredMaterial({ color: 0xd9ad4f, roughness: 0.38, metalness: 0.3, emissive: 0x3a2400, vertexColors: true }, { floorY, moss: 0.3, streak: 0.8, cracks: 0 });
  const plates = new BoxBatch(1);
  for (const b of walls) {
    for (const axis of [0, 2]) {
      const across = 2 - axis;
      for (const face of [b.min[across], b.max[across]]) {
        const out = face === b.max[across] ? 1 : -1;
        for (let t = b.min[axis] - BAND.proud; t < b.max[axis] + BAND.proud - 0.05;) {
          const length = Math.min(1.2 + rand() * 1.4, b.max[axis] + BAND.proud - t);
          if (rand() > BAND.missing) {
            const proud = BAND.proud * (0.7 + 0.3 * rand());
            const sag = (rand() - 0.5) * 0.02;
            const lo = [0, 0, 0];
            const hi = [0, 0, 0];
            lo[axis] = t;
            hi[axis] = t + length - 0.02;
            lo[across] = Math.min(face - out * 0.02, face + out * proud);
            hi[across] = Math.max(face - out * 0.02, face + out * proud);
            plates.add(lo[0], top - BAND.below - BAND.gap + sag, lo[2], hi[0], top - BAND.gap + sag, hi[2], { bottom: true, sides: true, shade: 0.7 + rand() * 0.4 });
          }
          t += length;
        }
      }
    }
  }
  const lowBand = new THREE.Mesh(plates.geometry(), gold);
  lowBand.name = "gold-band";
  lowBand.receiveShadow = true;
  root.add(lowBand);

  // Lanterns along the walls that face open floor; banners on the drawn walls above, between lanterns, where the
  // wall is drawn high enough and no tower overhangs.
  const sconces = [];
  const banners = [];
  for (const f of openFaces(map)) {
    const at = spaced(f.length, SCONCE_SPACING);
    at.forEach((t, i) => {
      sconces.push({ x: f.start[0] + f.dir[0] * t, z: f.start[1] + f.dir[1] * t, normal: f.normal });
      if (f.length < BANNER.minRun || i + 1 >= at.length || i % 2 !== 0) return;
      const m = (t + at[i + 1]) / 2;
      const x = f.start[0] + f.dir[0] * m;
      const z = f.start[1] + f.dir[1] * m;
      if (plan.heightAt(x, z) < BANNER.rod + BANNER.above || !plan.clearAt(x, z)) return;
      const design = Math.floor(rand() * BANNERS.length);
      banners.push({ x, z, normal: f.normal, design, length: BANNER.length[0] + rand() * (BANNER.length[1] - BANNER.length[0]), phase: rand() * 10 });
    });
  }
  const matrix = new THREE.Matrix4();
  const place = (mesh, out, y, askew = 0) => {
    const q = new THREE.Quaternion();
    const tilt = new THREE.Quaternion();
    sconces.forEach((s, i) => {
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(s.normal[0], s.normal[1]));
      tilt.setFromAxisAngle(new THREE.Vector3(s.normal[0], 0, s.normal[1]), askew * s.askew);
      matrix.compose(new THREE.Vector3(s.x + s.normal[0] * out, y, s.z + s.normal[1] * out), tilt.multiply(q), new THREE.Vector3(1, 1, 1));
      mesh.setMatrixAt(i, matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    return mesh;
  };
  for (const s of sconces) {
    const r = rand();
    s.state = r < DEAD_LANTERNS ? "dead" : r < DEAD_LANTERNS + GUTTERING ? "guttering" : "lit";
    s.phase = rand() * 50;
    s.askew = rand() - 0.5; // hung a little crooked
  }
  const bracket = place(new THREE.InstancedMesh(new THREE.BoxGeometry(0.12, 0.5, 0.3),
    settled(new THREE.MeshStandardMaterial({ color: 0x2c2533, roughness: 0.6, metalness: 0.4 }), "bracket"), sconces.length), 0.15, SCONCE_Y - 0.1);
  bracket.name = "lantern-brackets";
  const lantern = place(new THREE.InstancedMesh(lanternGeometry(), lanternMaterial(), sconces.length), 0.34, SCONCE_Y, 0.25);
  lantern.name = "lanterns";
  root.add(bracket, lantern);
  const bannerMap = bannerAtlas();
  own.push(bannerMap);
  const bannerMesh = new THREE.Mesh(bannerGeometry(banners), bannerMaterial(bannerMap));
  bannerMesh.name = "banners";
  upper.add(bannerMesh);

  // Halos: one additive point per lantern (warm, following its flame) and per crystal (its site's colour).
  const glow = glowTexture();
  own.push(glow);
  const halo = (count, size) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(3 * count), 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(3 * count), 3));
    return new THREE.Points(geometry, new THREE.PointsMaterial({
      size, map: glow, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
  };
  const lanternHalo = halo(sconces.length, 2.2);
  lanternHalo.name = "lantern-halos";
  const warm = new THREE.Color(LANTERN_COLOR).multiplyScalar(0.55);
  sconces.forEach((s, i) => {
    const [x, y, z] = [s.x + s.normal[0] * 0.4, SCONCE_Y, s.z + s.normal[1] * 0.4];
    const d = settle(x, y, z); // with its lantern
    lanternHalo.geometry.attributes.position.setXYZ(i, x + d[0], y + d[1], z + d[2]);
  });
  lanternHalo.geometry.computeBoundingSphere();
  root.add(lanternHalo);

  // Each site: its rune circle on the floor and crystals floating above, high over everyone's head.
  const crystals = [];
  const runes = [];
  sites.forEach((site, k) => {
    const color = SITE_RUNES[k % SITE_RUNES.length];
    const radius = 0.46 * Math.min(site.maxX - site.minX, site.maxZ - site.minZ);
    const cx = (site.minX + site.maxX) / 2;
    const cz = (site.minZ + site.maxZ) / 2;
    const rune = new THREE.Mesh(new THREE.PlaneGeometry(2 * radius, 2 * radius).rotateX(-Math.PI / 2), runeMaterial(color));
    rune.position.set(cx, floorY + 0.012, cz);
    rune.renderOrder = 3;
    rune.name = `rune${k}`;
    runes.push(rune);
    root.add(rune);
    crystals.push({ x: cx, z: cz, y: 8, scale: 1.1, color });
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + k;
      crystals.push({ x: cx + Math.cos(a) * radius * 0.8, z: cz + Math.sin(a) * radius * 0.8, y: 6 + 0.4 * i, scale: 0.55, color });
    }
  });
  const crystalMeshes = [...new Set(crystals.map((c) => c.color))].map((color) => {
    const list = crystals.filter((c) => c.color === color);
    const mesh = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.5, 0).scale(1, 1.9, 1),
      new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.9, roughness: 0.15, metalness: 0.1, flatShading: true }), list.length);
    mesh.name = "crystals";
    mesh.frustumCulled = false; // they move every frame
    upper.add(mesh);
    return { mesh, list };
  });
  const crystalHalo = halo(crystals.length, 3.2);
  crystalHalo.name = "crystal-halos";
  crystalHalo.frustumCulled = false;
  crystals.forEach((c, i) => {
    const col = new THREE.Color(c.color).multiplyScalar(0.5);
    crystalHalo.geometry.attributes.color.setXYZ(i, col.r, col.g, col.b);
  });
  upper.add(crystalHalo);

  const kindOf = (b) => mysticKind([0, 1, 2].map((k) => b.max[k] - b.min[k]), isOuter(b, map.bounds), map);

  // Water in the fountain, brim-full inside its rim.
  const waters = map.boxes.filter((b) => kindOf(b) === "fountain")
    .map((b) => {
      const rim = 0.3;
      const water = new THREE.Mesh(new THREE.PlaneGeometry(b.max[0] - b.min[0] - 2 * rim, b.max[2] - b.min[2] - 2 * rim).rotateX(-Math.PI / 2), waterMaterial());
      water.position.set((b.min[0] + b.max[0]) / 2, b.max[1] + 0.003, (b.min[2] + b.max[2]) / 2);
      water.name = "water";
      root.add(water);
      return water;
    });

  // The detail: the walls drawn above the game's height and all the wear (mysticdetail.js).
  const detail = buildDetail(map, textures, { plan, sconces, banners, kindOf });
  root.add(detail.low);
  upper.add(detail.high);

  // The wards: see-through fields across the spawn exits, the game's wall height tall; only MYSTIC has them (the other
  // maps drawn in its look have none).
  const wards = isMystic(map) ? WARDS : [];
  const ward = new THREE.Mesh(
    wards.length > 0
      ? mergeGeometries(wards.map((w) => new THREE.PlaneGeometry(w.x1 - w.x0, top - floorY).translate((w.x0 + w.x1) / 2, (floorY + top) / 2, w.z)))
      : new THREE.BufferGeometry(),
    wardMaterial(),
  );
  ward.name = "wards";
  ward.material.userData.settled = true;
  ward.renderOrder = 4;
  ward.visible = false;
  root.add(ward);

  let time = 0;
  let wardLevel = 0;
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const pos = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const flame = new THREE.Color();
  const animate = () => {
    for (const rune of runes) rune.material.uniforms.time.value = time;
    let n = 0;
    for (const { mesh, list } of crystalMeshes) {
      list.forEach((c, i) => {
        const bob = 0.25 * Math.sin(time * 0.8 + (c.x + c.z) * 0.37);
        pos.set(c.x, c.y + bob, c.z);
        q.setFromAxisAngle(up, time * 0.45 + c.x);
        mesh.setMatrixAt(i, matrix.compose(pos, q, scale.setScalar(c.scale)));
        crystalHalo.geometry.attributes.position.setXYZ(n++, pos.x, pos.y, pos.z);
      });
      mesh.instanceMatrix.needsUpdate = true;
    }
    crystalHalo.geometry.attributes.position.needsUpdate = true;
    // Each flame flickers on its own; a guttering one dims now and then; a dead one shows only its cold glass.
    const colors = lanternHalo.geometry.attributes.color;
    sconces.forEach((s, i) => {
      let level = s.state === "dead" ? 0.05 : 0.86 + 0.08 * Math.sin(time * 9.1 + s.phase * 13) + 0.06 * Math.sin(time * 23.7 + s.phase * 7);
      if (s.state === "guttering") level *= Math.sin(time * 1.3 + s.phase) > 0.55 ? 0.25 + 0.2 * Math.sin(time * 31 + s.phase) : 1;
      lantern.setColorAt(i, flame.setScalar(level));
      colors.setXYZ(i, warm.r * level, warm.g * level, warm.b * level);
    });
    if (lantern.instanceColor) lantern.instanceColor.needsUpdate = true; // none on a map with no lantern
    colors.needsUpdate = true;
    bannerMesh.material.userData.time.value = time;
    for (const w of waters) w.material.uniforms.time.value = time;
    detail.update(time);
    ward.material.uniforms.time.value = time;
    ward.material.uniforms.level.value = wardLevel;
    ward.visible = wardLevel > 0 && wards.length > 0;
  };
  animate();
  crystalHalo.geometry.computeBoundingSphere();

  return {
    root,
    upper,
    ward,
    sconces,
    banners,
    crystals,
    detail,
    get wardLevel() { return wardLevel; },
    /** A frame: `dt` s on, in the frame's phase, from a camera at `cameraPosition`. */
    update(dt, phase, cameraPosition) {
      time += dt;
      wardLevel = nextWardLevel(wardLevel, phase, dt);
      upper.visible = !(cameraPosition && cameraPosition.y > UPPER_HIDE_ABOVE);
      animate();
    },
    dispose() {
      for (const t of own) t.dispose();
    },
  };
}
