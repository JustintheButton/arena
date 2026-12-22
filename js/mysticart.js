// MYSTIC's surfaces, all made here in code (no image files): laid stone for the walls, flagstones for the floor, rough
// stone for the trim, a clipped hedge, ivy leaves; the grime over the floor (dirt, moss, standing water); and the
// weathering every stone surface gets in its shader (tone drifting across the world, rain streaks, damp and moss rising
// from the floor, moss on what faces up, chipped edges, or a crate's iron bands). Drawing only: nothing here changes a
// size or a place (mystic.js and mysticdetail.js put it together).
import * as THREE from "../vendor/three.module.js";
import { random, noise, fbm, blur } from "./mapart.js";

// Metres of world one repeat of each texture covers (laid on in world coordinates, as mapart.js's are).
export const MYSTIC_TILE = { masonry: 4, ashlar: 3, stone: 2, flagstones: 6, hedge: 1.5 };
/** The textures that have a normal map, and its name. */
export const MYSTIC_NORMALS = { masonry: "masonryNormal", ashlar: "ashlarNormal", flagstones: "flagstonesNormal" };

const FAR = 100; // m added to a face's edge distance to leave that edge unworn (addFaceEdges)

/**
 * The settling: how far the drawn walls have moved from true, a smooth pseudorandom field over the map. Each wall
 * leans (more above the game's height than below it), bows along its length and sags, so no course, coping or band
 * runs level and no face stands plumb. h is the height over the floor in the game's wall heights (4 m on MYSTIC):
 *   lean = lean1 h + lean2 u^2 / (1 + u^2 / 4), u = max(0, h - 1), across the plan by the leanX and leanZ waves;
 *   bow = bow (1 + min(h, 3)) / 2, by the bowX and bowZ waves; sag = sag h^2 / (1 + 0.15 h^2) downward or up by sag's.
 * Each wave set is three sines across the plan (amplitude, x and z wavenumbers per metre, phase), amplitudes summing
 * to 1. The vertex shaders (SETTLE_GLSL) and settle() below are made from these same numbers.
 */
export const SETTLE = {
  floor: 0,
  top: 4,
  lean1: 0.06,
  lean2: 0.1,
  bow: 0.03,
  sag: 0.05,
  across: 0.7, // the share of the lean on each axis of the plan, so the two together stay within it
  waves: {
    leanX: [[0.55, 0.083, 0.051, 1.3], [0.3, -0.061, 0.142, 4.1], [0.15, 0.211, -0.173, 2.2]],
    leanZ: [[0.55, -0.072, 0.094, 0.4], [0.3, 0.156, 0.047, 5.3], [0.15, -0.188, -0.229, 3.7]],
    bowX: [[0.5, 0.71, 0.33, 0.9], [0.3, -0.42, 0.88, 2.6], [0.2, 1.31, -0.97, 5.1]],
    bowZ: [[0.5, -0.38, 0.77, 3.4], [0.3, 0.93, -0.51, 1.1], [0.2, -1.17, -1.23, 4.4]],
    sag: [[0.5, 0.52, -0.61, 1.7], [0.3, 0.93, 0.41, 3.3], [0.2, -1.21, 0.77, 0.2]],
  },
};

function waveSum(name, x, z) {
  let v = 0;
  for (const [a, kx, kz, phase] of SETTLE.waves[name]) v += a * Math.sin(kx * x + kz * z + phase);
  return v;
}

/** How far the settling moves a point (x, y, z) of a wall: [dx, dy, dz] (m). */
export function settle(x, y, z) {
  const h = Math.max(0, y - SETTLE.floor) / (SETTLE.top - SETTLE.floor);
  const u = Math.max(0, h - 1);
  const lean = (SETTLE.lean1 * h + (SETTLE.lean2 * u * u) / (1 + 0.25 * u * u)) * SETTLE.across;
  const bow = (SETTLE.bow * (1 + Math.min(h, 3))) / 2;
  const sag = (SETTLE.sag * h * h) / (1 + 0.15 * h * h);
  return [
    waveSum("leanX", x, z) * lean + waveSum("bowX", x, z) * bow,
    waveSum("sag", x, z) * sag,
    waveSum("leanZ", x, z) * lean + waveSum("bowZ", x, z) * bow,
  ];
}

const glslFloat = (v) => (Number.isInteger(v) ? `${v}.0` : `${v}`);
const glslWaves = (name) => SETTLE.waves[name].map(([a, kx, kz, phase]) =>
  `${glslFloat(a)} * sin(${glslFloat(kx)} * p.x + ${glslFloat(kz)} * p.z + ${glslFloat(phase)})`).join(" + ");

/** settle() in GLSL: vec3 settle(vec3 worldPosition). */
export const SETTLE_GLSL = `
vec3 settle(vec3 p) {
  float h = max(0.0, p.y - ${glslFloat(SETTLE.floor)}) / ${glslFloat(SETTLE.top - SETTLE.floor)};
  float u = max(0.0, h - 1.0);
  float lean = (${glslFloat(SETTLE.lean1)} * h + ${glslFloat(SETTLE.lean2)} * u * u / (1.0 + 0.25 * u * u)) * ${glslFloat(SETTLE.across)};
  float bow = ${glslFloat(SETTLE.bow)} * (1.0 + min(h, 3.0)) / 2.0;
  float sag = ${glslFloat(SETTLE.sag)} * h * h / (1.0 + 0.15 * h * h);
  return vec3(
    (${glslWaves("leanX")}) * lean + (${glslWaves("bowX")}) * bow,
    (${glslWaves("sag")}) * sag,
    (${glslWaves("leanZ")}) * lean + (${glslWaves("bowZ")}) * bow);
}`;

/**
 * The vertex shader's lines that settle a point: after three's begin_vertex, `transformed` moved by settle() at its
 * place in the world (through the model and instance matrices, which must only turn and move), times `amount`.
 */
export function settleVertex(amount = "1.0") {
  return `
{
  vec4 settleAt = vec4(transformed, 1.0);
  mat3 settleBasis = mat3(modelMatrix);
#ifdef USE_INSTANCING
  settleAt = instanceMatrix * settleAt;
  settleBasis = settleBasis * mat3(instanceMatrix);
#endif
  settleAt = modelMatrix * settleAt;
  transformed += transpose(settleBasis) * (settle(settleAt.xyz) * ${amount});
}`;
}

/**
 * A MeshStandardMaterial settled with the walls it hangs on (lanterns, banners, ivy, roofs): its shader moves each
 * vertex by settle(). Keeps an onBeforeCompile it already has, running it first; `key` names its shader.
 */
export function settled(material, key) {
  const before = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\n${SETTLE_GLSL}`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>\n${settleVertex()}`);
  };
  material.customProgramCacheKey = () => `settled:${key}`;
  material.userData.settled = true;
  return material;
}

/** An sRGB texture from per-pixel colours (0..1, three a pixel) and an optional alpha (0..1), tiling unless `repeat` is false. */
function rgbTexture(w, h, rgb, { alpha = null, repeat = true } = {}) {
  const data = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    for (let c = 0; c < 3; c++) data[4 * i + c] = Math.max(0, Math.min(255, Math.round(rgb[3 * i + c] * 255)));
    data[4 * i + 3] = alpha ? Math.max(0, Math.min(255, Math.round(alpha[i] * 255))) : 255;
  }
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

/** Multiplies the colours in a disc by `k` (three channels), wrapping round the tile, softly at its rim. */
function tintDisc(rgb, size, cx, cy, r, k, mask = null) {
  for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
    for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
      const d = Math.hypot(x - cx, y - cy);
      if (d > r) continue;
      const i = ((y + size) % size) * size + ((x + size) % size);
      if (mask && !mask[i]) continue;
      const a = Math.min(1, r - d + 0.5);
      for (let c = 0; c < 3; c++) rgb[3 * i + c] *= 1 + (k[c] - 1) * a;
    }
  }
}

/** A crack: a wandering walk of `steps` pixels from (x, y), darkening by `k`, wrapping round the tile. */
function crack(rgb, size, x, y, angle, steps, k, rand) {
  for (let s = 0; s < steps; s++) {
    angle += (rand() - 0.5) * 0.6;
    x += Math.cos(angle);
    y += Math.sin(angle);
    const i = ((Math.round(y) % size + size) % size) * size + ((Math.round(x) % size + size) % size);
    for (let c = 0; c < 3; c++) rgb[3 * i + c] *= k;
  }
}

/**
 * Courses of blocks over a size x size tile, wrapping both ways: course heights and block lengths drawn from the
 * [min, max] ranges (m), `px` pixels a metre, each course's joints shifted at random. For every pixel: its block's
 * index and how far inside the block's outline (its corners rounded by `round` m) it is, in pixels.
 */
function courses(size, px, course, block, rand, round) {
  const rows = [];
  for (let y = 0; y < size;) {
    let h = Math.round((course[0] + rand() * (course[1] - course[0])) * px);
    if (size - (y + h) < course[0] * px) h = size - y;
    rows.push([y, y + h]);
    y += h;
  }
  const id = new Int32Array(size * size);
  const inset = new Float32Array(size * size);
  const list = [];
  const r = round * px;
  const lookup = new Int32Array(size);
  for (const [y0, y1] of rows) {
    const offset = Math.floor(rand() * size);
    const cuts = [];
    for (let x = 0; x < size;) {
      let l = Math.round((block[0] + rand() * (block[1] - block[0])) * px);
      if (size - (x + l) < block[0] * px) l = size - x;
      cuts.push([x, x + l]);
      for (let k = x; k < x + l; k++) lookup[k] = cuts.length - 1;
      x += l;
    }
    const first = list.length;
    for (const [a, b] of cuts) {
      list.push({ a, b, y0, y1, offset, tone: rand(), hue: rand(), odd: rand(), crack: rand() < 0.14 ? { u: rand(), v: rand(), angle: rand() * Math.PI } : null });
    }
    for (let y = y0; y < y1; y++) {
      const dy = Math.min(y + 0.5 - y0, y1 - y - 0.5);
      for (let x = 0; x < size; x++) {
        const lx = (((x - offset) % size) + size) % size;
        const k = lookup[lx];
        const [a, b] = cuts[k];
        const dx = Math.min(lx + 0.5 - a, b - lx - 0.5);
        const i = y * size + x;
        id[i] = first + k;
        inset[i] = dx < r && dy < r ? r - Math.hypot(r - dx, r - dy) : Math.min(dx, dy);
      }
    }
  }
  return { id, inset, list };
}

/**
 * Laid stone: courses of blocks of varied length and height, each its own tone and a warmer or cooler grey, the odd
 * one darker or paler; chipped, pillowed edges in deep joints, pocked faces, cracks and lichen. Returns { map, normal }:
 * the colours, and a normal map of the stone's relief, each block set at its own slight tilt (up to `tilt`, a slope),
 * its edges rounded down into the joints. `joint` the joint's width (m); `rough` how pitted the faces are.
 */
function laidStone(size, tile, seed, { course, block, joint = 0.016, round = 0.035, rough = 1, lichen = 260, cracks = 10, mortar = [0.3, 0.29, 0.27], tilt = 0.08 }) {
  const rand = random(seed);
  const px = size / tile;
  const { id, inset, list } = courses(size, px, course, block, rand, round);
  const big = fbm(size, size, 4, 4, 4, rand);
  const mid = noise(size, size, 24, 24, rand);
  const fine = noise(size, size, 128, 128, rand);
  const chip = fbm(size, size, 32, 32, 2, rand);
  const rgb = new Float32Array(size * size * 3);
  const stone = new Uint8Array(size * size);
  const height = new Float32Array(size * size); // m
  const half = (joint / 2) * px;
  for (let i = 0; i < size * size; i++) {
    const b = list[id[i]];
    const x = i % size;
    const y = Math.floor(i / size);
    const lx = (((x - b.offset) % size) + size) % size;
    let edge = inset[i] - half - Math.max(0, chip[i] - 0.45) * 0.06 * px;
    if (b.crack) {
      const cx = b.a + (b.b - b.a) * b.crack.u;
      const cy = b.y0 + (b.y1 - b.y0) * b.crack.v;
      const d = Math.abs((lx - cx) * Math.sin(b.crack.angle) - (y - cy) * Math.cos(b.crack.angle)) + (fine[i] - 0.5) * 3;
      edge = Math.min(edge, d - 0.7);
    }
    if (edge < 0) {
      const v = 0.85 + 0.3 * fine[i];
      rgb[3 * i] = mortar[0] * v;
      rgb[3 * i + 1] = mortar[1] * v;
      rgb[3 * i + 2] = mortar[2] * v;
      height[i] = -0.014 + 0.004 * fine[i];
      continue;
    }
    stone[i] = 1;
    const pillow = Math.min(1, edge / (0.04 * px));
    // Each block's own tilt, from its own draws (so adding it moved no block).
    const tx = tilt * ((b.tone * 7.31) % 1 - 0.5) * 2;
    const ty = tilt * ((b.hue * 5.17) % 1 - 0.5) * 2;
    height[i] = 0.012 * Math.sqrt(pillow) + (tx * (lx - (b.a + b.b) / 2) + ty * (y - (b.y0 + b.y1) / 2)) / px +
      0.003 * rough * (mid[i] - 0.5) + 0.0015 * rough * (fine[i] - 0.5);
    let v = 0.7 + 0.24 * b.tone + (b.odd < 0.07 ? -0.17 : b.odd > 0.95 ? 0.1 : 0);
    v *= 0.88 + 0.22 * (big[i] - 0.5) + 0.12 * rough * (mid[i] - 0.5) + 0.1 * rough * (fine[i] - 0.5);
    v *= 0.78 + 0.22 * Math.sqrt(pillow);
    const warm = 1 - b.hue;
    rgb[3 * i] = v * (0.97 + 0.05 * warm);
    rgb[3 * i + 1] = v * (0.98 + 0.01 * warm);
    rgb[3 * i + 2] = v * (1.01 - 0.06 * warm);
  }
  for (let k = 0; k < 700 * rough; k++) tintDisc(rgb, size, rand() * size, rand() * size, 0.6 + rand() * 1.6, [0.8, 0.8, 0.8], stone);
  for (let k = 0; k < lichen; k++) {
    const x = rand() * size;
    const y = rand() * size;
    const pale = rand() < 0.6;
    for (let s = 0; s < 4; s++) {
      tintDisc(rgb, size, x + (rand() - 0.5) * 8, y + (rand() - 0.5) * 8, 1 + rand() * 2.5, pale ? [1.14, 1.15, 0.92] : [0.82, 0.92, 0.7], stone);
    }
  }
  for (let k = 0; k < cracks; k++) crack(rgb, size, rand() * size, rand() * size, rand() * Math.PI * 2, 30 + rand() * 90, 0.62, rand);
  return { map: rgbTexture(size, size, rgb), normal: normalTexture(size, height, px) };
}

/** A tangent-space normal map (x along the texture's u, y along v) of a tiling height field (m), `px` texels a metre. */
function normalTexture(size, height, px) {
  const data = new Uint8Array(size * size * 4);
  const step = 2 / px;
  for (let y = 0; y < size; y++) {
    const up = ((y + 1) % size) * size;
    const down = ((y - 1 + size) % size) * size;
    for (let x = 0; x < size; x++) {
      const nx = -(height[y * size + ((x + 1) % size)] - height[y * size + ((x - 1 + size) % size)]) / step;
      const ny = -(height[up + x] - height[down + x]) / step;
      const k = 1 / Math.hypot(nx, ny, 1);
      const i = 4 * (y * size + x);
      data[i] = Math.round((nx * k * 0.5 + 0.5) * 255);
      data[i + 1] = Math.round((ny * k * 0.5 + 0.5) * 255);
      data[i + 2] = Math.round((k * 0.5 + 0.5) * 255);
      data[i + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

/** Rough stone with no joints, for blocks drawn one by one (plinths, quoins, coping, merlons, fallen stone). */
function roughStone(size, seed) {
  const rand = random(seed);
  const big = fbm(size, size, 4, 4, 4, rand);
  const fine = noise(size, size, 96, 96, rand);
  const grain = noise(size, size, 192, 192, rand);
  const rgb = new Float32Array(size * size * 3);
  for (let i = 0; i < size * size; i++) {
    const v = 0.8 + 0.16 * (big[i] - 0.5) + 0.12 * (fine[i] - 0.5) + 0.08 * (grain[i] - 0.5);
    rgb[3 * i] = v;
    rgb[3 * i + 1] = v * 0.985;
    rgb[3 * i + 2] = v * 0.955;
  }
  for (let k = 0; k < 900; k++) tintDisc(rgb, size, rand() * size, rand() * size, 0.6 + rand() * 1.4, [0.78, 0.78, 0.78]);
  for (let k = 0; k < 160; k++) tintDisc(rgb, size, rand() * size, rand() * size, 1 + rand() * 2.2, rand() < 0.6 ? [1.14, 1.15, 0.92] : [0.84, 0.93, 0.72]);
  for (let k = 0; k < 5; k++) crack(rgb, size, rand() * size, rand() * size, rand() * Math.PI * 2, 20 + rand() * 50, 0.65, rand);
  return rgbTexture(size, size, rgb);
}

/** A clipped hedge seen from above: overlapping small leaves, lit on one side, in a dark tangle. */
function hedge(size, seed) {
  const rand = random(seed);
  const base = fbm(size, size, 6, 6, 3, rand);
  const rgb = new Float32Array(size * size * 3);
  for (let i = 0; i < size * size; i++) {
    const v = 0.16 + 0.14 * base[i];
    rgb[3 * i] = v * 0.55;
    rgb[3 * i + 1] = v;
    rgb[3 * i + 2] = v * 0.42;
  }
  for (let k = 0; k < 2600; k++) {
    const cx = rand() * size;
    const cy = rand() * size;
    const a = rand() * Math.PI;
    const len = 3 + rand() * 4;
    const wid = len * (0.45 + rand() * 0.15);
    const g = 0.32 + rand() * 0.35;
    const col = [g * (0.48 + rand() * 0.2), g, g * (0.3 + rand() * 0.15)];
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    for (let y = Math.floor(cy - len); y <= cy + len; y++) {
      for (let x = Math.floor(cx - len); x <= cx + len; x++) {
        const s = ((x - cx) * ca + (y - cy) * sa) / len;
        const t = (-(x - cx) * sa + (y - cy) * ca) / wid;
        if (s * s + t * t > 1) continue;
        const i = ((y + size) % size) * size + ((x + size) % size);
        const lit = (0.75 + 0.35 * (0.5 - 0.5 * t)) * (Math.abs(t) < 0.1 ? 1.15 : 1); // lit on one side, a pale midrib
        for (let c = 0; c < 3; c++) rgb[3 * i + c] = col[c] * lit;
      }
    }
  }
  return rgbTexture(size, size, rgb);
}

/**
 * Ivy: a cluster of pointed leaves on a transparent ground, filling the texture's disc; greens of several shades, a
 * pale vein, the lit side lighter. The ivy on the walls and the leaves lying on the floor are quads of it (tinted).
 */
function ivy(size, seed) {
  const rand = random(seed);
  const rgb = new Float32Array(size * size * 3);
  const alpha = new Float32Array(size * size);
  const leaves = 34;
  for (let k = 0; k < leaves; k++) {
    const r = 0.36 * size * Math.sqrt(rand());
    const at = rand() * Math.PI * 2;
    const cx = size / 2 + Math.cos(at) * r;
    const cy = size / 2 + Math.sin(at) * r;
    const len = size * (0.08 + rand() * 0.06);
    const wid = len * (0.62 + rand() * 0.15);
    const a = at + (rand() - 0.5) * 1.6;
    const g = 0.75 + rand() * 0.4;
    const col = [0.2 * g * (0.8 + rand() * 0.5), 0.36 * g, 0.12 * g];
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    for (let y = Math.floor(cy - len - 2); y <= cy + len + 2; y++) {
      for (let x = Math.floor(cx - len - 2); x <= cx + len + 2; x++) {
        if (x < 0 || y < 0 || x >= size || y >= size) continue;
        const s = ((x - cx) * ca + (y - cy) * sa) / len;
        const t = (-(x - cx) * sa + (y - cy) * ca) / wid;
        if (s < -1 || s > 1) continue;
        // An egg tapering to a point at s = 1, notched at the stalk (s = -1).
        const half = Math.sqrt(Math.max(0, 1 - s * s)) * (1 - 0.45 * Math.max(0, s)) + (s < -0.75 ? 0.25 * (s + 0.75) : 0);
        const outline = Math.abs(t) - half;
        if (outline > 0.08) continue;
        const i = y * size + x;
        if (outline > 0) { // a dark rim, so leaves part from the ones under them
          if (!alpha[i]) for (let c = 0; c < 3; c++) rgb[3 * i + c] = col[c] * 0.35;
          alpha[i] = 1;
          continue;
        }
        const vein = Math.abs(t) < 0.05 && s > -0.9 ? 1.35 : 1;
        const lit = 0.75 + 0.4 * (0.5 + 0.5 * t) * (1 - 0.3 * s);
        for (let c = 0; c < 3; c++) rgb[3 * i + c] = Math.min(1, col[c] * lit * vein);
        alpha[i] = 1;
      }
    }
  }
  return rgbTexture(size, size, rgb, { alpha, repeat: false });
}

let shared = null;

/** MYSTIC's textures, made once on first use and kept for every later load of the map. A laid stone's normal map is
 * named after it ("masonryNormal"); MYSTIC_NORMALS says which. */
export function mysticTextures() {
  if (!shared) {
    const masonry = laidStone(1024, MYSTIC_TILE.masonry, 61, { course: [0.36, 0.72], block: [0.55, 1.7], mortar: [0.36, 0.35, 0.33], tilt: 0.1 });
    const ashlar = laidStone(512, MYSTIC_TILE.ashlar, 62, { course: [0.5, 0.75], block: [0.7, 1.5], joint: 0.008, round: 0.015, rough: 0.5, lichen: 60, cracks: 4, mortar: [0.42, 0.41, 0.38], tilt: 0.04 });
    const flagstones = laidStone(1024, MYSTIC_TILE.flagstones, 63, { course: [0.55, 1.05], block: [0.5, 1.5], joint: 0.02, round: 0.05, rough: 0.8, lichen: 180, cracks: 16, mortar: [0.2, 0.2, 0.15], tilt: 0.05 });
    shared = {
      masonry: masonry.map,
      masonryNormal: masonry.normal,
      ashlar: ashlar.map,
      ashlarNormal: ashlar.normal,
      flagstones: flagstones.map,
      flagstonesNormal: flagstones.normal,
      stone: roughStone(512, 64),
      hedge: hedge(256, 65),
      ivy: ivy(256, 66),
    };
  }
  return shared;
}

/**
 * The grime over MYSTIC's floor, the same rect as its macro map (mapart.js floorMacro's): red dirt drifted against the
 * walls and covers, green moss in patches (thicker by the walls and in corners), blue standing water in shallow
 * puddles. Linear data, 6 texels a metre.
 */
export function floorGrime(map, rect, seed = 71) {
  const PX = 6;
  const [x0, z0, sx, sz] = [rect.x, rect.y, rect.z, rect.w];
  const w = Math.ceil(sx * PX);
  const h = Math.ceil(sz * PX);
  const occ = new Float32Array(w * h);
  const floorY = map.bounds.min[1];
  for (const box of map.boxes) {
    if (box.min[1] > floorY + 0.05) continue;
    const c0 = Math.max(0, Math.round((box.min[0] - x0) * PX));
    const c1 = Math.min(w, Math.round((box.max[0] - x0) * PX));
    const r0 = Math.max(0, Math.round((box.min[2] - z0) * PX));
    const r1 = Math.min(h, Math.round((box.max[2] - z0) * PX));
    for (let r = r0; r < r1; r++) for (let c = c0; c < c1; c++) occ[r * w + c] = 1;
  }
  let near = occ;
  for (let pass = 0; pass < 3; pass++) near = blur(blur(near, w, h, 5, true), w, h, 5, false); // about 1.5 m
  let wide = occ;
  for (let pass = 0; pass < 3; pass++) wide = blur(blur(wide, w, h, 14, true), w, h, 14, false); // about 4 m
  const rand = random(seed);
  const patches = fbm(w, h, 10, 10, 4, rand);
  const blotch = fbm(w, h, 40, 40, 3, rand);
  const wetShape = fbm(w, h, 60, 60, 2, rand);
  const puddles = Array.from({ length: 46 }, () => ({ x: rand() * w, y: rand() * h, r: (0.8 + rand() * 2.0) * PX }));
  const data = new Uint8Array(w * h * 4);
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) {
      const i = r * w + c;
      if (occ[i]) continue;
      const dirt = Math.min(1, 1.6 * near[i] + 0.25 * wide[i]) * (0.6 + 0.6 * blotch[i]) + 0.12 * Math.max(0, patches[i] - 0.55);
      const moss = smooth(0.42, 0.72, patches[i] + 0.6 * near[i] + 0.35 * wide[i] - 0.18 + 0.3 * (blotch[i] - 0.5));
      let wet = 0;
      for (const p of puddles) {
        const d = Math.hypot(c - p.x, r - p.y) / p.r + (wetShape[i] - 0.5) * 1.2;
        if (d < 1) wet = Math.max(wet, smooth(1, 0.7, d));
      }
      data[4 * i] = Math.round(255 * Math.min(1, dirt));
      data[4 * i + 1] = Math.round(255 * moss);
      data[4 * i + 2] = Math.round(255 * wet);
      data[4 * i + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

function smooth(e0, e1, x) {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/**
 * Each vertex of a box (a BoxGeometry centred on the origin, `size` [x, y, z]) told where it lies on its face:
 * faceEdge = (along, up, face width, face height) in metres, so the shader knows how far a point is from the face's
 * edges. An edge not to be worn (the foot always; the sides unless `sides`; the top unless `top`) is pushed FAR away.
 */
export function addFaceEdges(geometry, size, { top = true, sides = true } = {}) {
  const p = geometry.attributes.position;
  const n = geometry.attributes.normal;
  const out = new Float32Array(p.count * 4);
  for (let i = 0; i < p.count; i++) {
    const at = [p.getX(i) + size[0] / 2, p.getY(i) + size[1] / 2, p.getZ(i) + size[2] / 2];
    const ny = n.getY(i);
    const flat = Math.abs(ny) > 0.5;
    const u = flat ? 0 : Math.abs(n.getX(i)) > 0.5 ? 2 : 0;
    const v = flat ? 2 : 1;
    const [mu, lu] = edgeOf(at[u], size[u], flat ? top : sides, flat ? top : sides);
    const [mv, lv] = edgeOf(at[v], size[v], flat ? top : false, top);
    out.set([mu, mv, lu, lv], 4 * i);
  }
  geometry.setAttribute("faceEdge", new THREE.BufferAttribute(out, 4));
  return geometry;
}

function edgeOf(m, length, low, high) {
  return [m + (low ? 0 : FAR), length + (low ? 0 : FAR) + (high ? 0 : FAR)];
}

// The faces of a box: the axis across it, its sign, the axes along it (u) and up it (v).
const FACES = [
  { axis: 0, sign: 1, u: 2, v: 1 }, { axis: 0, sign: -1, u: 2, v: 1 },
  { axis: 1, sign: 1, u: 0, v: 2 }, { axis: 1, sign: -1, u: 0, v: 2 },
  { axis: 2, sign: 1, u: 0, v: 1 }, { axis: 2, sign: -1, u: 0, v: 1 },
];
const CROSS = [-1, -1, 1]; // the sign of (u axis) x (v axis) along each face's axis

/**
 * Many boxes as one geometry, built straight into arrays: positions, normals, texture coordinates in world metres
 * (`tile` a repeat, as mapart.js worldUvs lays them), faceEdge (as addFaceEdges) and a grey vertex colour, a shade
 * for each box. Bottom faces are left out unless asked for.
 */
export class BoxBatch {
  constructor(tile, cell = Infinity) {
    this.tile = tile;
    this.cell = cell; // m: no face cell longer than this, so a settled face bends (SETTLE)
    this.position = [];
    this.normal = [];
    this.uv = [];
    this.edge = [];
    this.color = [];
    this.count = 0;
  }

  add(x0, y0, z0, x1, y1, z1, { top = true, sides = false, bottom = false, shade = 1 } = {}) {
    const lo = [x0, y0, z0];
    const hi = [x1, y1, z1];
    for (const f of FACES) {
      if (f.axis === 1 && f.sign < 0 && !bottom) continue;
      const flat = f.axis === 1;
      const n = [0, 0, 0];
      n[f.axis] = f.sign;
      const order = CROSS[f.axis] * f.sign > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
      const nu = Math.max(1, Math.ceil((hi[f.u] - lo[f.u]) / this.cell - 1e-9));
      const nv = Math.max(1, Math.ceil((hi[f.v] - lo[f.v]) / this.cell - 1e-9));
      const at = (axis, k, n) => lo[axis] + ((hi[axis] - lo[axis]) * k) / n;
      for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) for (const k of order) {
        const p = [0, 0, 0];
        p[f.axis] = f.sign > 0 ? hi[f.axis] : lo[f.axis];
        p[f.u] = at(f.u, k === 1 || k === 2 ? i + 1 : i, nu);
        p[f.v] = at(f.v, k === 2 || k === 3 ? j + 1 : j, nv);
        this.position.push(p[0], p[1], p[2]);
        this.normal.push(n[0], n[1], n[2]);
        const t = this.tile;
        if (flat) this.uv.push(p[0] / t, -p[2] / t);
        else if (f.axis === 0) this.uv.push((-f.sign * p[2]) / t, p[1] / t);
        else this.uv.push((f.sign * p[0]) / t, p[1] / t);
        const [mu, lu] = edgeOf(p[f.u] - lo[f.u], hi[f.u] - lo[f.u], flat ? top : sides, flat ? top : sides);
        const [mv, lv] = edgeOf(p[f.v] - lo[f.v], hi[f.v] - lo[f.v], flat ? top : false, top);
        this.edge.push(mu, mv, lu, lv);
        this.color.push(shade, shade, shade);
      }
    }
    this.count++;
  }

  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.position, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.normal, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute("faceEdge", new THREE.Float32BufferAttribute(this.edge, 4));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.color, 3));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

export const TRIM = { none: 0, chipped: 1, iron: 2 };

/**
 * A weathered surface: a MeshStandardMaterial (`params`) whose colour drifts in tone and hue across the world, with
 * rain streaks down its faces, damp and moss rising from the floor and moss on what faces up (`moss`, `streak` scale
 * them), darkening at its foot like mapart.js groundBox; and, on a geometry with faceEdge, its edges chipped
 * (TRIM.chipped) or bound in riveted iron (TRIM.iron); cracks wandering across it, in patches, never repeating
 * (`cracks` scales them); and, unless `settle` is 0, settled with the walls (SETTLE). All its parameters are uniforms,
 * so every weathered surface shares one shader.
 */
export function weatheredMaterial(params, { floorY = 0, moss = 1, streak = 1, trim = TRIM.none, cracks = 1, settle: settleAmount = 1 } = {}) {
  const material = new THREE.MeshStandardMaterial(params);
  const uniforms = {
    contactFloor: { value: floorY },
    weatherMoss: { value: moss },
    weatherStreak: { value: streak },
    weatherTrim: { value: trim },
    weatherCracks: { value: cracks },
    settleAmount: { value: settleAmount },
  };
  material.userData.settled = settleAmount > 0;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>
attribute vec4 faceEdge;
uniform float settleAmount;
varying vec4 vFaceEdge;
varying vec3 vWeatherPos;
varying vec3 vWeatherNormal;
${SETTLE_GLSL}`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>
${settleVertex("settleAmount")}
vec4 weatherWorld = vec4(transformed, 1.0);
vec3 weatherNormal = objectNormal;
#ifdef USE_INSTANCING
weatherWorld = instanceMatrix * weatherWorld;
weatherNormal = mat3(instanceMatrix) * weatherNormal;
#endif
vWeatherPos = (modelMatrix * weatherWorld).xyz;
vWeatherNormal = mat3(modelMatrix) * weatherNormal;
vFaceEdge = faceEdge;`);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>
${WEATHER_COMMON}`)
      .replace("#include <map_fragment>", `#include <map_fragment>
${WEATHER_FRAGMENT}`)
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.5, weatherIron);")
      .replace("#include <metalnessmap_fragment>", "#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, 0.7, weatherIron);");
  };
  material.customProgramCacheKey = () => "mysticWeathered";
  return material;
}

const WEATHER_COMMON = `
uniform float contactFloor;
uniform float weatherMoss;
uniform float weatherStreak;
uniform float weatherTrim;
uniform float weatherCracks;
varying vec4 vFaceEdge;
varying vec3 vWeatherPos;
varying vec3 vWeatherNormal;
float weatherHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float weatherNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(weatherHash(i), weatherHash(i + vec2(1.0, 0.0)), f.x), mix(weatherHash(i + vec2(0.0, 1.0)), weatherHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
// A crack family: where a jagged, wandering noise crosses one half, scale its wavenumber (per metre).
float crackField(vec2 q, float scale, float seed) {
  vec2 w = q + 0.3 * vec2(weatherNoise(q * 2.7 + seed), weatherNoise(q * 2.7 + seed + 7.0)) + 0.06 * vec2(weatherNoise(q * 11.0 + seed), weatherNoise(q * 11.0 + seed + 3.0));
  return weatherNoise(w * scale + seed * 1.3);
}
// How much of a pixel at q (metres on the face) a crack covers: the field's distance to its half, over its slope, is
// the distance to the crack in metres; the crack is a few millimetres wide, and only in patches.
float crackCover(vec2 q, float scale, float seed, float width, float sparse) {
  float n = crackField(q, scale, seed);
  float e = 0.01;
  vec2 g = vec2(crackField(q + vec2(e, 0.0), scale, seed) - n, crackField(q + vec2(0.0, e), scale, seed) - n) / e;
  float dist = abs(n - 0.5) / max(length(g), 0.05);
  float mask = smoothstep(sparse, sparse + 0.15, weatherNoise(q * 0.11 + seed * 3.1));
  float w = width * (0.35 + 0.65 * weatherNoise(q * 0.8 + seed)) * mask;
  float px = max(length(fwidth(q)), 1e-4);
  return clamp((w + 0.5 * px - dist) / px, 0.0, 1.0) * clamp(1.6 * w / px, 0.0, 1.0);
}`;

const WEATHER_FRAGMENT = `
float weatherIron = 0.0;
{
  vec3 wp = vWeatherPos;
  vec3 wn = normalize(vWeatherNormal);
  float wy = wp.y - contactFloor;
  float upward = step(0.5, wn.y);
  float vertical = 1.0 - step(0.5, abs(wn.y));
  float along = abs(wn.x) > 0.5 ? wp.z : wp.x;
  // Tone and hue drifting across the world, so no two stretches of stone match.
  vec2 face = vertical > 0.5 ? vec2(along, wy) : wp.xz;
  float drift = 0.65 * weatherNoise(face * 0.11 + wp.xz * 0.03) + 0.35 * weatherNoise(face * 0.37 + 5.0);
  diffuseColor.rgb *= 0.78 + 0.4 * drift;
  diffuseColor.rgb *= mix(vec3(1.04, 1.0, 0.94), vec3(0.95, 0.98, 1.04), weatherNoise(face * 0.23 + 17.0));
  // Rain streaks down the faces, from every ledge.
  float streak = smoothstep(0.55, 0.88, weatherNoise(vec2(along * 2.6, wy * 0.08 + along * 0.05)));
  streak *= 0.55 + 0.45 * weatherNoise(vec2(along * 0.9, wy * 0.7));
  diffuseColor.rgb *= 1.0 - 0.34 * streak * vertical * weatherStreak;
  // Damp rising from the floor, mossy in patches; moss on what faces up.
  float dampNoise = 0.6 * weatherNoise(vec2(along * 0.8, wy * 0.9) + 7.0) + 0.4 * weatherNoise(vec2(along * 3.3, wy * 2.7));
  float damp = (1.0 - smoothstep(0.0, 1.6, wy - (dampNoise - 0.5) * 1.8)) * vertical * weatherMoss;
  diffuseColor.rgb *= mix(vec3(1.0), vec3(0.6, 0.64, 0.52), damp);
  float topNoise = 0.7 * weatherNoise(wp.xz * 1.3 + 3.0) + 0.3 * weatherNoise(wp.xz * 5.0);
  float moss = damp * smoothstep(0.5, 0.7, dampNoise) + upward * smoothstep(0.58, 0.78, topNoise) * 0.7 * weatherMoss;
  vec3 mossColor = vec3(0.1, 0.14, 0.06) * (0.7 + 0.7 * weatherNoise(wp.xz * 9.0 + wy * 9.0));
  diffuseColor.rgb = mix(diffuseColor.rgb, mossColor, clamp(moss, 0.0, 1.0) * 0.8);
  // Cracks: a wide-spaced family and a finer one branching about it, each in its own patches.
  if (weatherCracks > 0.0) {
    float crack = max(crackCover(face, 0.5, 1.0, 0.009, 0.5), 0.8 * crackCover(face, 1.4, 9.0, 0.004, 0.56));
    diffuseColor.rgb *= 1.0 - 0.8 * crack * weatherCracks;
  }
  // Darker at the foot, where the floor and the stone hide each other's light.
  diffuseColor.rgb *= mix(0.45, 1.0, smoothstep(0.0, 0.7, wy));
  // The edges: chipped stone, or a crate's iron bands.
  float ex = min(vFaceEdge.x, vFaceEdge.z - vFaceEdge.x);
  float ey = min(vFaceEdge.y, vFaceEdge.w - vFaceEdge.y);
  float ed = min(ex, ey);
  float eAlong = ex < ey ? vFaceEdge.y : vFaceEdge.x;
  if (weatherTrim > 1.5) {
    float band = 1.0 - smoothstep(0.07, 0.075, ed);
    vec2 r = vec2(mod(eAlong + 0.11, 0.22) - 0.11, ed - 0.036);
    float rivet = band * (1.0 - smoothstep(0.009, 0.013, length(r)));
    float rust = weatherNoise(vec2(eAlong * 5.0, ed * 30.0));
    diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.07, 0.07, 0.075), vec3(0.2, 0.09, 0.04), smoothstep(0.55, 0.8, rust)), band);
    diffuseColor.rgb += vec3(0.1) * rivet;
    diffuseColor.rgb *= 1.0 - 0.5 * (1.0 - smoothstep(0.0, 0.008, abs(ed - 0.075)));
    weatherIron = band * (1.0 - smoothstep(0.55, 0.8, rust));
  } else if (weatherTrim > 0.5) {
    float chipNoise = 0.65 * weatherNoise(vec2(eAlong * 6.0, 1.3)) + 0.35 * weatherNoise(vec2(eAlong * 23.0, 4.1));
    float depth = 0.006 + 0.075 * chipNoise * chipNoise * chipNoise;
    float chip = 1.0 - smoothstep(depth - 0.004, depth, ed);
    float rim = (1.0 - smoothstep(0.0, 0.005, abs(ed - depth))) * step(0.015, depth);
    diffuseColor.rgb *= mix(1.0, 0.6, chip);
    diffuseColor.rgb *= 1.0 + 0.3 * rim + 0.14 * (1.0 - smoothstep(0.0, 0.025, ed)) * (1.0 - chip);
  }
}`;

/** One geometry from several, each already in world coordinates, with every attribute the first one has. */
export function mergeGeometries(geometries) {
  const parts = geometries.map((g) => (g.index ? g.toNonIndexed() : g));
  const out = new THREE.BufferGeometry();
  if (parts.length === 0) return out; // nothing to draw (a small map may have no banner, say)
  for (const name of Object.keys(parts[0].attributes)) {
    const size = parts[0].attributes[name].itemSize;
    const array = new Float32Array(parts.reduce((n, g) => n + g.attributes[name].array.length, 0));
    let offset = 0;
    for (const g of parts) {
      array.set(g.attributes[name].array, offset);
      offset += g.attributes[name].array.length;
    }
    out.setAttribute(name, new THREE.BufferAttribute(array, size));
  }
  for (const g of new Set([...geometries, ...parts])) g.dispose();
  out.computeBoundingSphere();
  return out;
}
