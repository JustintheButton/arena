// Procedural textures for the effects (smoke puffs, glows, the flash's star, a tiling noise): made once from a seeded
// hash, as plain data (no canvas, no DOM), so they are the same on every machine and in Node's tests. Original art.
import * as THREE from "../vendor/three.module.js";

function hash(ix, iy, seed) {
  let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iy | 0, 668265263) ^ Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Smooth value noise in [0, 1], tiling every `period` cells. */
function valueNoise(x, y, period, seed) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const w = (v) => ((v % period) + period) % period;
  const a = hash(w(ix), w(iy), seed);
  const b = hash(w(ix + 1), w(iy), seed);
  const c = hash(w(ix), w(iy + 1), seed);
  const d = hash(w(ix + 1), w(iy + 1), seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

/** Fractal noise in about [0, 1], tiling over the unit square (u, v in 0..1). */
export function fbm(u, v, base, octaves, seed) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    const p = base << o;
    sum += amp * valueNoise(u * p, v * p, p, seed + o * 17);
    norm += amp;
    amp *= 0.5;
  }
  return sum / norm;
}

function texture(size, fill, { repeat = false } = {}) {
  const data = new Uint8Array(size * size * 4);
  const px = [0, 0, 0, 0];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      fill((x + 0.5) / size, (y + 0.5) / size, px);
      const i = (y * size + x) * 4;
      for (let k = 0; k < 4; k++) data[i + k] = Math.max(0, Math.min(255, Math.round(px[k] * 255)));
    }
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.wrapS = t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.needsUpdate = true;
  return t;
}

const smooth = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

const cache = new Map();
function once(name, make) {
  if (!cache.has(name)) cache.set(name, make());
  return cache.get(name);
}

/**
 * A soft, lumpy puff (a cauliflower-edged disc): alpha is its shape; red its detail (light and dark lumps); green a
 * light from above (1 at its top edge, 0 at its bottom), so a shader can light it as a ball.
 */
export function puffTexture() {
  return once("puff", () => texture(128, (u, v, out) => {
    const dx = u - 0.5;
    const dy = v - 0.5;
    const r = Math.hypot(dx, dy) * 2;
    const a = Math.atan2(dy, dx) / (Math.PI * 2) + 0.5;
    const edge = 0.8 + 0.3 * (fbm(a, 0.5, 7, 3, 11) - 0.5) + 0.16 * (fbm(u, v, 5, 3, 5) - 0.5);
    const shape = smooth(edge, edge - 0.22, r);
    const detail = fbm(u, v, 5, 4, 23);
    const lumps = 0.55 + 0.65 * (detail - 0.5) + 0.25 * (1 - r);
    out[0] = Math.max(0, Math.min(1, lumps));
    out[1] = Math.max(0, Math.min(1, 0.5 + 0.5 * (-dy * 2) * 0.9 + 0.2 * (detail - 0.5)));
    out[2] = detail;
    out[3] = shape * (0.7 + 0.3 * fbm(u, v, 8, 2, 31));
  }));
}

/**
 * The puff for plain sprites (a material that tints its texture): grey, lit from above (lighter at the top, shadowed
 * at the bottom), with its lumps; alpha its shape.
 */
export function puffSpriteTexture() {
  return once("puffSprite", () => {
    const src = puffTexture().image.data;
    const n = puffTexture().image.width;
    return texture(n, (u, v, out) => {
      const i = (Math.min(n - 1, Math.floor(v * n)) * n + Math.min(n - 1, Math.floor(u * n))) * 4;
      const lumps = src[i] / 255;
      const g = Math.max(0, Math.min(1, (0.55 + 0.5 * v) * (0.75 + 0.45 * lumps)));
      out[0] = out[1] = out[2] = g;
      out[3] = src[i + 3] / 255;
    });
  });
}

/** A round glow: white, alpha falling off from the centre (a quick core and a long tail). */
export function glowTexture() {
  return once("glow", () => texture(64, (u, v, out) => {
    const r = Math.hypot(u - 0.5, v - 0.5) * 2;
    const a = Math.max(0, Math.exp(-r * r * 9) * 0.75 + Math.exp(-r * 3.2) * 0.35 - 0.04 * r) * smooth(1, 0.85, r);
    out[0] = out[1] = out[2] = 1;
    out[3] = a;
  }));
}

/**
 * The flash's star: a hard round core and streaks, four long ones and many short thin ones at uneven angles, white.
 * Its edges are black and clear, for additive blending.
 */
export function starTexture() {
  return once("star", () => {
    const rays = [];
    for (let k = 0; k < 4; k++) rays.push({ angle: (k * Math.PI) / 2 + 0.35, length: 1, width: 0.012 });
    for (let k = 0; k < 4; k++) rays.push({ angle: (k * Math.PI) / 2 + 0.35 + Math.PI / 4, length: 0.55, width: 0.01 });
    for (let k = 0; k < 22; k++) {
      rays.push({ angle: hash(k, 3, 77) * Math.PI * 2, length: 0.2 + 0.4 * hash(k, 5, 77), width: 0.004 + 0.006 * hash(k, 7, 77) });
    }
    return texture(256, (u, v, out) => {
      const dx = u - 0.5;
      const dy = v - 0.5;
      const r = Math.hypot(dx, dy) * 2;
      const a = Math.atan2(dy, dx);
      let s = Math.exp(-(r * r) / 0.006) + 0.5 * Math.exp(-(r * r) / 0.05) + 0.12 * Math.exp(-r * 4);
      for (const ray of rays) {
        let d = Math.abs(a - ray.angle) % (Math.PI * 2);
        if (d > Math.PI) d = Math.PI * 2 - d;
        const across = d * Math.max(r, 0.02);
        const along = Math.max(0, 1 - r / ray.length);
        s += Math.exp(-((across / ray.width) ** 2)) * along * along * 0.9;
      }
      const v1 = Math.min(1, s) * smooth(1, 0.9, r);
      out[0] = out[1] = out[2] = v1;
      out[3] = v1;
    });
  });
}

/** A thin horizontal streak (the flash's flare), white with alpha, bright in the middle. */
export function streakTexture() {
  return once("streak", () => texture(128, (u, v, out) => {
    const x = Math.abs(u - 0.5) * 2;
    const y = Math.abs(v - 0.5) * 2;
    const a = Math.exp(-((y / (0.08 + 0.25 * (1 - x))) ** 2)) * (1 - x) ** 1.6;
    out[0] = out[1] = out[2] = 1;
    out[3] = Math.min(1, a);
  }));
}

/** Four channels of tiling fractal noise of different grain, for surfaces that churn (the smoke's column). */
export function noiseTexture() {
  return once("noise", () => texture(256, (u, v, out) => {
    out[0] = fbm(u, v, 4, 4, 101);
    out[1] = fbm(u, v, 8, 3, 202);
    out[2] = fbm(u, v, 16, 3, 303);
    out[3] = fbm(u, v, 6, 4, 404);
  }, { repeat: true }));
}
