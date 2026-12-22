// The arena's look, all made here in code (no image files): the surface textures of the floor, the walls and the
// boxes, the floor's contact shadows and painted lines, the ground around the arena and the sky. Drawing only: nothing
// here changes a size or a place, and none of it hides anything the game does not hide (scene.js puts it together).
import * as THREE from "../vendor/three.module.js";

// Metres of world one repeat of each texture covers. The textures are laid on in world coordinates (worldUvs), so
// the joints run on across neighbouring boxes and a long wall is not a stretched short one.
export const TILE = { concrete: 2, crate: 2, wood: 2, floor: 5, ground: 9 };

/** A small seeded random generator, so the textures are the same on every load. */
export function random(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth value noise over a w x h grid, periodic: cx x cy cells across, so it tiles. 0..1. */
export function noise(w, h, cx, cy, rand) {
  const lattice = new Float32Array(cx * cy);
  for (let i = 0; i < lattice.length; i++) lattice[i] = rand();
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = (y / h) * cy;
    const iy = Math.floor(fy);
    let ty = fy - iy;
    ty = ty * ty * (3 - 2 * ty);
    const r0 = (iy % cy) * cx;
    const r1 = ((iy + 1) % cy) * cx;
    for (let x = 0; x < w; x++) {
      const fx = (x / w) * cx;
      const ix = Math.floor(fx);
      let tx = fx - ix;
      tx = tx * tx * (3 - 2 * tx);
      const c0 = ix % cx;
      const c1 = (ix + 1) % cx;
      const a = lattice[r0 + c0];
      const b = lattice[r0 + c1];
      const c = lattice[r1 + c0];
      const d = lattice[r1 + c1];
      out[y * w + x] = a + (b - a) * tx + (c - a + (a - b - c + d) * tx) * ty;
    }
  }
  return out;
}

/** Fractal noise: octaves of `noise`, each twice as fine and half as strong. About 0..1. */
export function fbm(w, h, cx, cy, octaves, rand) {
  const out = new Float32Array(w * h);
  let amp = 1;
  let total = 0;
  for (let k = 0; k < octaves; k++) {
    const n = noise(w, h, cx << k, cy << k, rand);
    for (let i = 0; i < out.length; i++) out[i] += n[i] * amp;
    total += amp;
    amp *= 0.5;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

/** A tiling sRGB texture from per-pixel grey levels and a tint; rows go up the texture (row 0 at v = 0). */
function texture(size, grey, tint = [1, 1, 1], tintMask = null) {
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const g = grey[i];
    const m = tintMask ? tintMask[i] : 1;
    for (let c = 0; c < 3; c++) {
      const v = g * (1 + (tint[c] - 1) * m);
      data[i * 4 + c] = Math.max(0, Math.min(255, Math.round(v * 255)));
    }
    data[i * 4 + 3] = 255;
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8; // three clamps it to what the GPU has
  t.needsUpdate = true;
  return t;
}

/** Darkens (k < 1) or lightens a w x w grey field inside a disc, wrapping round the tile's edges. */
function disc(grey, size, cx, cy, r, k) {
  for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
    for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
      const d = Math.hypot(x - cx, y - cy);
      if (d > r) continue;
      const i = ((y + size) % size) * size + ((x + size) % size);
      grey[i] *= 1 + (k - 1) * Math.min(1, r - d + 0.5);
    }
  }
}

/** Board-formed concrete: 2 m x 1 m panels with fine joints, tie holes and faint rain streaks under them. */
function concrete(size, seams, seed) {
  const rand = random(seed);
  const big = fbm(size, size, 4, 4, 4, rand);
  const fine = noise(size, size, 96, 96, rand);
  const grey = new Float32Array(size * size);
  for (let i = 0; i < grey.length; i++) {
    grey[i] = 0.87 + 0.1 * (big[i] - 0.5) + 0.06 * (fine[i] - 0.5) + 0.04 * (rand() - 0.5);
  }
  const px = size / TILE.concrete; // pixels a metre
  for (let k = 0; k < 380; k++) disc(grey, size, rand() * size, rand() * size, 0.6 + rand() * 1.1, 0.8); // air pockets
  if (seams) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = y * size + x;
        const dy = Math.min(y % px, px - (y % px)); // to the nearest 1 m joint
        const dx = Math.min(x, size - x); // to the 2 m joint
        if (dy < 1.5 || dx < 1.5) grey[i] *= 0.6;
        else if (dy < 3 && y % px > px / 2) grey[i] *= 1.06; // a lit lip under each joint
      }
    }
    for (const hx of [0.3, 1.7]) {
      for (const hy of [0.25, 0.75, 1.25, 1.75]) {
        const cx = hx * px;
        const cy = hy * px;
        for (let d = 0; d < 0.45 * px; d++) { // a streak running down from the hole
          const fade = 1 - d / (0.45 * px);
          for (let w = -2; w <= 2; w++) {
            const i = (((Math.round(cy - 6 - d) % size) + size) % size) * size + Math.round(cx + w + d * 0.02);
            grey[i] *= 1 - 0.07 * fade * (1 - Math.abs(w) / 3);
          }
        }
        disc(grey, size, cx, cy, 6.5, 1.07);
        disc(grey, size, cx, cy, 4.5, 0.4);
      }
    }
  }
  return texture(size, grey, [1.0, 0.985, 0.955]);
}

/** Planks 0.2 m wide: grain, a tone a board, staggered butt joints with nail heads, the odd knot. */
function wood(size, seed) {
  const rand = random(seed);
  const grain = noise(size, size, 5, 90, rand);
  const streak = noise(size, size, 2, 30, rand);
  const fine = noise(size, size, 128, 128, rand);
  const grey = new Float32Array(size * size);
  const boardPx = (0.2 * size) / TILE.wood;
  const boards = Math.round(size / boardPx);
  const tone = Array.from({ length: boards }, () => 0.86 + 0.16 * (rand() - 0.5));
  const joint = Array.from({ length: boards }, () => rand() * size);
  for (let y = 0; y < size; y++) {
    const b = Math.floor(y / boardPx) % boards;
    const inBoard = y - b * boardPx;
    const gap = Math.min(inBoard, boardPx - inBoard);
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      let v = tone[b] * (0.9 + 0.22 * (grain[i] - 0.5) + 0.1 * (streak[i] - 0.5) + 0.06 * (fine[i] - 0.5));
      if (gap < 1.6) v *= 0.42;
      else if (gap < 3) v *= 0.82;
      const dj = ((x - joint[b] + size * 1.5) % size) - size / 2; // to the board's butt joint, round the tile
      if (Math.abs(dj) < 1.4) v *= 0.5;
      grey[i] = v;
    }
  }
  for (let b = 0; b < boards; b++) {
    for (const side of [-7, 7]) {
      for (const at of [0.28, 0.72]) disc(grey, size, joint[b] + side, (b + at) * boardPx, 1.8, 0.45);
    }
    if (rand() < 0.35) {
      const kx = rand() * size;
      const ky = (b + 0.3 + 0.4 * rand()) * boardPx;
      disc(grey, size, kx, ky, 4 + rand() * 3, 0.7);
      disc(grey, size, kx, ky, 2, 0.75);
    }
  }
  return texture(size, grey, [1.04, 0.95, 0.82]);
}

/** Ribbed sheet steel with a rail along every metre, worn paint and a little rust. */
function crate(size, seed) {
  const rand = random(seed);
  const wear = fbm(size, size, 6, 6, 4, rand);
  const fine = noise(size, size, 64, 64, rand);
  const grey = new Float32Array(size * size);
  const rust = new Float32Array(size * size);
  const px = size / TILE.crate;
  const rib = px * 0.125; // a rib every 12.5 cm
  for (let y = 0; y < size; y++) {
    const dy = Math.min(y % px, px - (y % px)); // to the rail on each metre line
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const t = (x % rib) / rib;
      // A trapezoid rib: a lit rising face, a flat crown, a shaded falling face, a flat trough.
      let v = t < 0.12 ? 1.04 : t < 0.5 ? 0.93 : t < 0.62 ? 0.72 : 0.86;
      if (dy < 0.06 * px) v = dy < 0.06 * px - 3 ? 0.95 : 0.6; // the rail, with a dark line where it meets the sheet
      v *= 0.94 + 0.08 * (fine[i] - 0.5);
      const w = wear[i];
      if (w > 0.7) {
        v *= 0.86;
        rust[i] = Math.min(0.6, (w - 0.7) * 4);
      }
      grey[i] = v;
    }
  }
  return texture(size, grey, [1.25, 0.92, 0.7], rust);
}

/** Cast concrete floor tiles of 1 m with fine joints, a deeper joint every 5 m, speckle and the odd hairline crack. */
function floorTiles(size, seed) {
  const rand = random(seed);
  const big = fbm(size, size, 5, 5, 4, rand);
  const fine = noise(size, size, 160, 160, rand);
  const grey = new Float32Array(size * size);
  const px = size / TILE.floor; // pixels a metre
  const cellTone = Array.from({ length: 25 }, () => 1 + 0.05 * (rand() - 0.5));
  for (let y = 0; y < size; y++) {
    const dy = Math.min(y % px, px - (y % px));
    const ey = Math.min(y, size - y);
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const dx = Math.min(x % px, px - (x % px));
      const ex = Math.min(x, size - x);
      const cell = Math.floor(y / px) * 5 + Math.floor(x / px);
      let v = cellTone[cell] * (0.83 + 0.11 * (big[i] - 0.5) + 0.06 * (fine[i] - 0.5) + 0.05 * (rand() - 0.5));
      const e = Math.min(ex, ey);
      if (e < 3) v *= 0.5; // the 5 m joint
      else if (e < 5) v *= 0.86;
      else if (Math.min(dx, dy) < 1.4) v *= 0.8; // the 1 m joints
      else if (Math.min(dx, dy) < 2.6) v *= 0.95;
      grey[i] = v;
    }
  }
  for (let k = 0; k < 3500; k++) disc(grey, size, rand() * size, rand() * size, 0.6 + rand() * 1.0, rand() < 0.5 ? 0.88 : 1.07);
  for (let c = 0; c < 3; c++) { // hairline cracks: short wandering walks
    let x = rand() * size;
    let y = rand() * size;
    let a = rand() * Math.PI * 2;
    const steps = 80 + rand() * 160;
    for (let s = 0; s < steps; s++) {
      a += (rand() - 0.5) * 0.7;
      x += Math.cos(a);
      y += Math.sin(a);
      const i = ((Math.round(y) % size + size) % size) * size + ((Math.round(x) % size + size) % size);
      grey[i] *= 0.82;
    }
  }
  return texture(size, grey, [1.0, 0.99, 0.965]);
}

/** Packed gravel: mottled, with scattered stones. */
function gravel(size, seed) {
  const rand = random(seed);
  const big = fbm(size, size, 4, 4, 4, rand);
  const fine = noise(size, size, 128, 128, rand);
  const grey = new Float32Array(size * size);
  for (let i = 0; i < grey.length; i++) grey[i] = 0.84 + 0.08 * (big[i] - 0.5) + 0.08 * (fine[i] - 0.5) + 0.06 * (rand() - 0.5);
  for (let k = 0; k < 1800; k++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 0.7 + rand() * 1.6;
    disc(grey, size, x + 0.5, y - 0.5, r, 0.85); // its shadow
    disc(grey, size, x, y, r, 1.0 + 0.2 * (rand() - 0.3));
  }
  return texture(size, grey, [1.0, 0.96, 0.88]);
}

let shared = null;

/** The tiling textures, made once on first use and kept for every map (a map change does not remake them). */
export function mapTextures() {
  if (!shared) {
    shared = {
      concrete: concrete(512, true, 11),
      concreteCap: concrete(256, false, 12),
      wood: wood(512, 21),
      crate: crate(512, 31),
      floor: floorTiles(1024, 41),
      ground: gravel(512, 51),
    };
  }
  return shared;
}

/**
 * Texture coordinates from world positions, `tile` metres a repeat: x and -z on the floor and the tops, the
 * horizontal along each side face and height up it, seen unmirrored from outside. `offset` moves the geometry's own
 * coordinates into the world (a mesh placed at it).
 */
export function worldUvs(geometry, tile, offset = [0, 0, 0]) {
  const p = geometry.attributes.position;
  const n = geometry.attributes.normal;
  const uv = geometry.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i) + offset[0];
    const y = p.getY(i) + offset[1];
    const z = p.getZ(i) + offset[2];
    const nx = n.getX(i);
    const ny = n.getY(i);
    const nz = n.getZ(i);
    if (Math.abs(ny) > 0.5) uv.setXY(i, x / tile, -z / tile);
    else if (Math.abs(nx) > 0.5) uv.setXY(i, (-Math.sign(nx) * z) / tile, y / tile);
    else uv.setXY(i, (Math.sign(nz) * x) / tile, y / tile);
  }
  uv.needsUpdate = true;
  return geometry;
}

/**
 * Contact shading on a box: its faces darken toward the floor, as the floor and the box hide each other's light
 * there. `floorY` is the map's floor height.
 */
export function groundBox(material, floorY, { height = 0.7, dark = 0.45 } = {}) {
  const floor = { value: floorY };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.contactFloor = floor;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float contactFloor;\nvarying float vAboveFloor;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvAboveFloor = (modelMatrix * vec4(transformed, 1.0)).y - contactFloor;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vAboveFloor;")
      .replace("#include <map_fragment>", `#include <map_fragment>
diffuseColor.rgb *= mix(${dark.toFixed(3)}, 1.0, smoothstep(0.0, ${height.toFixed(3)}, vAboveFloor));`);
  };
  material.customProgramCacheKey = () => `groundBox:${height}:${dark}`;
  return material;
}

const MACRO_PX = 16; // macro texels a metre
const MACRO_MARGIN = 1; // metres past the bounds the macro map covers, so the walls' contact shade reaches in

/**
 * The floor's own large picture, one texel every 6 cm across the whole floor (not repeated): red holds the shade
 * (soft contact shadows round every box's foot and broad tonal patches, so the 5 m tiles do not visibly repeat),
 * green the painted lines (a border line, the corners hatched, a ring round the middle). Linear data, not colour.
 */
export function floorMacro(map, seed = 7) {
  const { min, max } = map.bounds;
  const x0 = min[0] - MACRO_MARGIN;
  const z0 = min[2] - MACRO_MARGIN;
  const sx = max[0] - min[0] + 2 * MACRO_MARGIN;
  const sz = max[2] - min[2] + 2 * MACRO_MARGIN;
  const w = Math.min(2048, Math.ceil(sx * MACRO_PX));
  const h = Math.min(2048, Math.ceil(sz * MACRO_PX));
  const pxX = w / sx;
  const pxZ = h / sz;
  // Contact shadows: each box's footprint filled, then blurred (three box blurs make a near-Gaussian).
  const occ = new Float32Array(w * h);
  for (const box of map.boxes) {
    if (box.min[1] > min[1] + 0.05) continue; // a box off the floor casts no contact shade
    const strength = Math.min(1, 0.75 + 0.25 * (box.max[1] - box.min[1]));
    const c0 = Math.max(0, Math.round((box.min[0] - x0) * pxX));
    const c1 = Math.min(w, Math.round((box.max[0] - x0) * pxX));
    const r0 = Math.max(0, Math.round((box.min[2] - z0) * pxZ));
    const r1 = Math.min(h, Math.round((box.max[2] - z0) * pxZ));
    for (let r = r0; r < r1; r++) for (let c = c0; c < c1; c++) occ[r * w + c] = Math.max(occ[r * w + c], strength);
  }
  // Spread about 0.35 m (three box blurs make a near-Gaussian).
  const radius = Math.max(1, Math.round(0.32 * MACRO_PX));
  let spread = occ;
  for (let pass = 0; pass < 3; pass++) spread = blur(blur(spread, w, h, radius, true), w, h, radius, false);
  const rand = random(seed);
  const patches = fbm(w, h, 3, 3, 4, rand);
  const scuff = noise(w, h, 40, 40, rand);
  const data = new Uint8Array(w * h * 4);
  const cx = (min[0] + max[0]) / 2;
  const cz = (min[2] + max[2]) / 2;
  const ring = 0.18 * Math.min(max[0] - min[0], max[2] - min[2]);
  const aa = 1 / MACRO_PX;
  const line = (d, halfWidth) => Math.max(0, Math.min(1, (halfWidth - Math.abs(d)) / aa + 0.5));
  for (let r = 0; r < h; r++) {
    const z = z0 + (r + 0.5) / pxZ;
    for (let c = 0; c < w; c++) {
      const x = x0 + (c + 0.5) / pxX;
      const i = r * w + c;
      // Linear light, so strong: about 0.45 at a box's foot, 0.65 at 20 cm, 0.8 at 40 cm, gone by 70 cm.
      const shade = (1 - Math.pow(Math.min(1, spread[i]), 0.7)) * (1 - 0.07 * (patches[i] - 0.5) * 2);
      // Paint, all inside the bounds.
      const ex = Math.min(x - min[0], max[0] - x);
      const ez = Math.min(z - min[2], max[2] - z);
      let paint = 0;
      if (ex > 0 && ez > 0) {
        paint = Math.max(paint, line(Math.min(ex, ez) - 0.8, 0.05)); // the border line
        if (ex < 2.4 && ez < 2.4 && ex > 0.95 && ez > 0.95) { // the corners, hatched
          const s = ((x + z) / 0.45) % 1;
          paint = Math.max(paint, (s + 1) % 1 < 0.42 ? 0.85 : 0);
        }
        paint = Math.max(paint, line(Math.hypot(x - cx, z - cz) - ring, 0.06)); // the ring round the middle
        paint *= scuff[i] > 0.72 ? 0.35 : 0.88 + 0.12 * scuff[i]; // worn by feet
      }
      data[i * 4] = Math.round(Math.max(0, Math.min(1, shade)) * 255);
      data[i * 4 + 1] = Math.round(paint * 255);
      data[i * 4 + 2] = 0;
      data[i * 4 + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return { texture: t, rect: new THREE.Vector4(x0, z0, sx, sz) };
}

/** A box blur of a w x h field along one axis, `r` texels each way, clamped at the edges. */
export function blur(src, w, h, r, horizontal) {
  const out = new Float32Array(w * h);
  const n = 2 * r + 1;
  if (horizontal) {
    for (let y = 0; y < h; y++) {
      let sum = 0;
      const row = y * w;
      for (let k = -r; k <= r; k++) sum += src[row + Math.min(w - 1, Math.max(0, k))];
      for (let x = 0; x < w; x++) {
        out[row + x] = sum / n;
        sum += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
      }
    }
  } else {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += src[Math.min(h - 1, Math.max(0, k)) * w + x];
      for (let y = 0; y < h; y++) {
        out[y * w + x] = sum / n;
        sum += src[Math.min(h - 1, y + r + 1) * w + x] - src[Math.max(0, y - r) * w + x];
      }
    }
  }
  return out;
}

/**
 * The floor's material: the tiles, then the macro map over them (the painted lines in `paint`, then the shade).
 * The floor geometry must be in world coordinates (a mesh at the origin). `grime` (MYSTIC's, mysticart.js floorGrime)
 * is a second picture over the same rect as the macro map: red dirt, green moss, blue standing water.
 */
export function floorMaterial(params, macro, paint, grime = null) {
  const material = new THREE.MeshStandardMaterial(params);
  const uniforms = { macroMap: { value: macro.texture }, macroRect: { value: macro.rect }, paintColor: { value: new THREE.Color(paint) } };
  if (grime) uniforms.grimeMap = { value: grime };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nuniform vec4 macroRect;\nvarying vec2 vMacroUv;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvMacroUv = (transformed.xz - macroRect.xy) / macroRect.zw;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\nuniform sampler2D macroMap;\nuniform vec3 paintColor;\nvarying vec2 vMacroUv;${grime ? "\nuniform sampler2D grimeMap;" : ""}`)
      .replace("#include <map_fragment>", `#include <map_fragment>
vec4 macroTexel = texture2D(macroMap, vMacroUv);
diffuseColor.rgb = mix(diffuseColor.rgb, paintColor * (0.45 + 0.6 * sampledDiffuseColor.g), macroTexel.g * 0.9);
diffuseColor.rgb *= macroTexel.r;${grime ? GRIME_FLOOR : ""}`);
    if (grime) {
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.12, floorWet);")
        .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(0.05, 0.045, 0.08) * floorWet;");
    }
  };
  material.customProgramCacheKey = () => (grime ? "arenaFloorGrime" : "arenaFloor");
  return material;
}

// The grime over a floor (floorMaterial's `grime`): dirt darkens, moss greens (most in the joints, which the tiles
// draw dark), standing water darkens and turns glossy, catching the sky (the emissive term) and the lights.
const GRIME_FLOOR = `
vec4 grimeTexel = texture2D(grimeMap, vMacroUv);
float floorJoint = 1.0 - smoothstep(0.18, 0.4, sampledDiffuseColor.g);
diffuseColor.rgb *= 1.0 - 0.48 * grimeTexel.r;
float floorMoss = clamp(grimeTexel.g * (0.65 + 0.7 * floorJoint), 0.0, 1.0);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.13, 0.17, 0.08) * (0.8 + 0.5 * sampledDiffuseColor.g), floorMoss * 0.8);
float floorWet = grimeTexel.b;
diffuseColor.rgb *= 1.0 - 0.55 * floorWet;`;

/**
 * The ground outside the arena: a square `extent` metres across with the floor (`hole`: {min, max} in x and z) cut
 * out, so it runs on under the outer walls (seen through a faded one); gravel, broadly mottled so its repeats do not
 * show, darkening toward the walls' feet (`outline`, the walls' outer edge). In world coordinates.
 */
export function groundMesh(hole, outline, extent, params, floorY) {
  const cx = (hole.min[0] + hole.max[0]) / 2;
  const cz = (hole.min[1] + hole.max[1]) / 2;
  const e = extent / 2;
  // Shape coordinates are (x, -z): rotated onto the floor below.
  const shape = new THREE.Shape([
    new THREE.Vector2(cx - e, -(cz + e)), new THREE.Vector2(cx + e, -(cz + e)),
    new THREE.Vector2(cx + e, -(cz - e)), new THREE.Vector2(cx - e, -(cz - e)),
  ]);
  shape.holes.push(new THREE.Path([
    new THREE.Vector2(hole.min[0], -hole.min[1]), new THREE.Vector2(hole.min[0], -hole.max[1]),
    new THREE.Vector2(hole.max[0], -hole.max[1]), new THREE.Vector2(hole.max[0], -hole.min[1]),
  ]));
  const geometry = new THREE.ShapeGeometry(shape);
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, floorY, 0);
  worldUvs(geometry, TILE.ground);
  const material = new THREE.MeshStandardMaterial(params);
  const rect = { value: new THREE.Vector4(outline.min[0], outline.min[1], outline.max[0], outline.max[1]) };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.wallRect = rect;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vGroundXZ;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvGroundXZ = transformed.xz;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>
uniform vec4 wallRect;
varying vec2 vGroundXZ;
float groundHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float groundNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(groundHash(i), groundHash(i + vec2(1.0, 0.0)), f.x), mix(groundHash(i + vec2(0.0, 1.0)), groundHash(i + vec2(1.0, 1.0)), f.x), f.y);
}`)
      .replace("#include <map_fragment>", `#include <map_fragment>
float patches = 0.6 * groundNoise(vGroundXZ / 17.0) + 0.4 * groundNoise(vGroundXZ / 5.3 + 11.0);
diffuseColor.rgb *= 0.86 + 0.26 * patches;
vec2 outside = max(max(wallRect.xy - vGroundXZ, vGroundXZ - wallRect.zw), 0.0);
diffuseColor.rgb *= mix(0.55, 1.0, smoothstep(0.0, 1.1, length(outside)));`);
  };
  material.customProgramCacheKey = () => "arenaGround";
  return new THREE.Mesh(geometry, material);
}

/**
 * The sky: a dome that follows the camera, blue overhead paling to a warm haze at the horizon (the fog's colour, so
 * the ground fades into it), a glow round the sun, thin high cloud, and a low line of far hills in the haze; with
 * `colors.stars` above 0 (MYSTIC's dusk), stars overhead, that many times as bright, where no cloud covers them.
 */
export function skyDome(colors, sunDirection, radius = 200) {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      zenith: { value: new THREE.Color(colors.zenith) },
      horizon: { value: new THREE.Color(colors.horizon) },
      hills: { value: new THREE.Color(colors.hills) },
      cloud: { value: new THREE.Color(colors.cloud) },
      sunColor: { value: new THREE.Color(colors.sun) },
      sunDir: { value: sunDirection.clone().normalize() },
      stars: { value: colors.stars ?? 0 },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        // On the far plane, a hair inside it: behind everything else whatever the dome's radius, so a camera farther
        // from the map than the radius (the top view of a big map) still sees the map, not the dome in front of it.
        gl_Position.z = gl_Position.w * 0.999999;
      }`,
    fragmentShader: `
      uniform vec3 zenith;
      uniform vec3 horizon;
      uniform vec3 hills;
      uniform vec3 cloud;
      uniform vec3 sunColor;
      uniform vec3 sunDir;
      uniform float stars;
      varying vec3 vDir;
      float hash(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }
      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      // Periodic in t over n cells, so the hills close round the horizon.
      float ridge(float t, float n) {
        float i = floor(t);
        float f = fract(t);
        f = f * f * (3.0 - 2.0 * f);
        return mix(hash(vec2(mod(i, n), n)), hash(vec2(mod(i + 1.0, n), n)), f);
      }
      void main() {
        vec3 d = normalize(vDir);
        float up = max(d.y, 0.0);
        vec3 col = mix(horizon, zenith, pow(up, 0.5));
        // High cloud: noise on a plane far above, thinning toward the horizon.
        vec2 q = d.xz / (d.y + 0.18) * 1.6;
        float c = vnoise(q) * 0.55 + vnoise(q * 2.3 + 7.0) * 0.3 + vnoise(q * 5.1 + 3.0) * 0.15;
        float cover = smoothstep(0.52, 0.82, c) * smoothstep(0.02, 0.3, d.y);
        col = mix(col, cloud, cover * 0.55);
        if (stars > 0.0) {
          // One star in some cells of a grid on a plane above, each off its cell's centre, fading toward the horizon.
          vec2 sq = d.xz / (d.y + 0.35) * 70.0;
          vec2 cell = floor(sq);
          vec2 at = vec2(hash(cell + 1.7), hash(cell + 3.1)) - 0.5;
          float star = step(0.975, hash(cell)) * (1.0 - smoothstep(0.03, 0.09, length(fract(sq) - 0.5 - at * 0.6)));
          col += vec3(0.95, 0.93, 1.0) * star * stars * (0.5 + 0.5 * hash(cell + 9.2)) * smoothstep(0.12, 0.45, d.y) * (1.0 - cover);
        }
        float s = max(dot(d, sunDir), 0.0);
        col += sunColor * (0.18 * pow(s, 6.0) + 0.5 * pow(s, 60.0) + 3.0 * pow(s, 900.0));
        // Far hills: a ragged line a few degrees high, hazed toward their feet.
        float a = atan(d.z, d.x) / 6.2831853 + 0.5;
        float top = 0.018 + 0.03 * ridge(a * 9.0, 9.0) + 0.012 * ridge(a * 29.0, 29.0) + 0.004 * ridge(a * 97.0, 97.0);
        if (d.y < top) col = mix(hills, horizon, 0.25 + 0.75 * smoothstep(top, -0.01, d.y));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(radius, 48, 24), material);
  // After the ordinary opaque things (renderOrder 0), so it is shaded only where none stands in front of it, and
  // before anything ordered later (a cloud, the grey round a camera inside one), so it never paints over those.
  dome.renderOrder = 0.5;
  dome.frustumCulled = false;
  return dome;
}

/** Repaints a skyDome in other colours (the same keys as skyDome's) and with its sun in another direction. */
export function setSkyColors(dome, colors, sunDirection) {
  const u = dome.material.uniforms;
  for (const key of ["zenith", "horizon", "hills", "cloud"]) u[key].value.set(colors[key]);
  u.sunColor.value.set(colors.sun);
  u.sunDir.value.copy(sunDirection).normalize();
  u.stars.value = colors.stars ?? 0;
}
