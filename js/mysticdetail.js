// MYSTIC's detail, so the citadel looks built and old rather than drawn: the walls above the game's height cut into
// stretches of their own height and finish (a coping, battlements, or broken off), towers and turrets, lit and dark
// windows, a stone plinth along every wall's foot, quoins up every free corner, rubble against the walls and heaped in
// the corners, ivy hanging down them, drifts of fallen leaves, far towers beyond the outer walls and motes drifting in
// the air. Drawing only. Below the game's wall top (4 m) nothing stands more than PROUD_MAX out from a box, and
// nothing on open floor rises more than LOW_MAX: nothing drawn suggests cover the game does not have
// (tests/mystic.test.js checks both).
import * as THREE from "../vendor/three.module.js";
import { random } from "./mapart.js";
import { BoxBatch, MYSTIC_TILE, SETTLE_GLSL, TRIM, mergeGeometries, settled, weatheredMaterial } from "./mysticart.js";
import { freeCorners, innerWalls, openAt, wallFaces } from "./mysticplan.js";

export const PROUD_MAX = 0.08; // m: the most anything drawn below the game's wall top stands out from a box
export const LOW_MAX = 0.3; // m: the tallest anything drawn lying on open floor rises (rubble, leaves)

const STONE = 0xa0978d; // the walls above the game's height
const TRIM_STONE = 0xb0a596; // plinths, quoins, copings, battlements
const SLATE = 0x3d3749;
const GOLD = 0xd9ad4f;
// The plinth's blocks: their height, length and depth out of the wall (m), the joint between them, and how far past a
// free corner they reach, so the two faces' plinths meet round it (no more than PROUD_MAX from the corner).
const PLINTH = { height: [0.42, 0.55], length: [0.55, 1.3], proud: [0.03, 0.055], gap: 0.012, wrap: 0.05 };
const QUOIN = { course: 0.5, long: 0.72, short: 0.38, proud: 0.03, from: 0.55 };
const SEGMENT = { min: 3.5, spread: 4.5 }; // m: the length of a stretch of upper wall
const WINDOW = { width: 0.62, height: 1.15 };
const MOTES = 460;
const IVY = { patches: 52 };
const ROCK_REACH = 1.5; // a rock's top over its centre, as a share of its height (rockGeometry pulls corners to 1.2), plus the third sunk

const lerp = (a, b, t) => a + (b - a) * t;

/**
 * The plan of the walls above the game's height: each inner wall cut along its length into stretches, each its own
 * height and finish ("plain" with a coping, "crenel" with battlements, or "ruin", broken off lower); towers on some
 * free ends of the thinner walls. heightAt(x, z) is the drawn top over a point on a wall (the game's top elsewhere);
 * clearAt(x, z) is false where a tower overhangs, so nothing is hung there.
 */
export function planSkyline(map, rand) {
  const top = map.bounds.max[1];
  const segments = [];
  const towers = [];
  const corners = freeCorners(map);
  const isFree = (b, x, z) => corners.some((c) => c.box === b && Math.abs(c.x - x) < 1e-6 && Math.abs(c.z - z) < 1e-6);
  for (const b of innerWalls(map)) {
    const along = b.max[0] - b.min[0] >= b.max[2] - b.min[2] ? 0 : 2;
    const across = 2 - along;
    for (let t = b.min[along]; t < b.max[along] - 1e-6;) {
      let length = SEGMENT.min + rand() * SEGMENT.spread;
      if (b.max[along] - (t + length) < 3) length = b.max[along] - t;
      const min = [...b.min];
      const max = [...b.max];
      min[along] = t;
      max[along] = t + length;
      const roll = rand();
      const kind = roll < 0.17 ? "ruin" : roll < 0.5 ? "crenel" : "plain";
      const height = kind === "ruin" ? lerp(7, 8.2, rand()) : kind === "crenel" ? lerp(8.4, 10.2, rand()) : lerp(8.6, 11.8, rand());
      segments.push({ box: b, along, min, max, kind, height });
      t += length;
    }
    // A tower on a free end of a wall no thicker than 3.6 m: the end's two corners both free.
    const thickness = b.max[across] - b.min[across];
    if (thickness > 3.6 || b.max[along] - b.min[along] < 6) continue;
    for (const end of [-1, 1]) {
      const e = end > 0 ? b.max[along] : b.min[along];
      const pt = (acrossValue) => {
        const p = [0, 0, 0];
        p[along] = e;
        p[across] = acrossValue;
        return [p[0], p[2]];
      };
      const [ax, az] = pt(b.min[across]);
      const [bx, bz] = pt(b.max[across]);
      if (!isFree(b, ax, az) || !isFree(b, bx, bz) || rand() > 0.5) continue;
      const size = thickness + 0.9;
      const min = [0, 0, 0];
      const max = [0, 0, 0];
      min[across] = b.min[across] - 0.45;
      max[across] = b.max[across] + 0.45;
      min[along] = end > 0 ? e - size + 0.45 : e - 0.45;
      max[along] = end > 0 ? e + 0.45 : e + size - 0.45;
      towers.push({ min, max, height: lerp(13, 16.5, rand()), roof: lerp(3, 4.4, rand()) });
    }
  }
  const inside = (o, x, z, m) => x >= o.min[0] - m && x <= o.max[0] + m && z >= o.min[2] - m && z <= o.max[2] + m;
  return {
    segments,
    towers,
    heightAt(x, z) {
      const s = segments.find((o) => inside(o, x, z, 0.05));
      return s ? s.height : top;
    },
    clearAt(x, z, margin = 0.8) {
      return !towers.some((o) => inside(o, x, z, margin));
    },
  };
}

/** A rock: an icosahedron with its corners pulled in and out, faceted. */
function rockGeometry(rand) {
  const g = new THREE.IcosahedronGeometry(1, 0);
  const p = g.attributes.position;
  const pull = new Map();
  for (let i = 0; i < p.count; i++) {
    const key = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
    if (!pull.has(key)) pull.set(key, 0.65 + rand() * 0.55);
    const k = pull.get(key);
    p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k);
  }
  g.computeVertexNormals();
  g.computeBoundingBox();
  return g;
}

/** Quads (one leaf cluster each) as one geometry: positions, normals, texture coordinates and a colour. */
class QuadBatch {
  constructor() {
    this.position = [];
    this.normal = [];
    this.uv = [];
    this.color = [];
  }

  /** A quad centred at `c`, spanned by `e1` and `e2` (each a half side), facing `n`, tinted `color`. */
  add(c, e1, e2, n, color) {
    const corner = (s, t) => [c[0] + e1[0] * s + e2[0] * t, c[1] + e1[1] * s + e2[1] * t, c[2] + e1[2] * s + e2[2] * t];
    const quad = [[-1, -1, 0, 0], [1, -1, 1, 0], [1, 1, 1, 1], [-1, -1, 0, 0], [1, 1, 1, 1], [-1, 1, 0, 1]];
    // Wound to face n: flip when e1 x e2 points away from it.
    const cross = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const flip = cross[0] * n[0] + cross[1] * n[1] + cross[2] * n[2] < 0;
    const order = flip ? [0, 2, 1, 3, 5, 4] : [0, 1, 2, 3, 4, 5];
    for (const k of order) {
      const [s, t, u, v] = quad[k];
      this.position.push(...corner(s, t));
      this.normal.push(...n);
      this.uv.push(u, v);
      this.color.push(...color);
    }
  }

  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.position, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.normal, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.color, 3));
    g.computeBoundingSphere();
    return g;
  }
}

/** The windows: an arch of glass, warm and flickering where lit, dark where not, with its mullions; fogged. */
function windowMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { time: { value: 0 } }]),
    vertexShader: `
      attribute vec2 glow;
      varying vec2 vUv;
      varying vec2 vGlow;
      #include <fog_pars_vertex>
      ${SETTLE_GLSL}
      void main() {
        vUv = uv;
        vGlow = glow;
        vec4 mvPosition = modelViewMatrix * vec4(position + settle(position), 1.0); // in its wall, which settles
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      uniform float time;
      varying vec2 vUv;
      varying vec2 vGlow;
      #include <fog_pars_fragment>
      void main() {
        vec2 p = vec2(vUv.x - 0.5, vUv.y);
        float spring = 0.7;
        float inside = p.y < spring ? step(abs(p.x), 0.44) : step(length(vec2(p.x, (p.y - spring) * 1.25)), 0.44);
        if (inside < 0.5) discard;
        float d = p.y < spring ? 0.44 - abs(p.x) : 0.44 - length(vec2(p.x, (p.y - spring) * 1.25));
        d = min(d, p.y);
        float mullion = max(step(abs(p.x), 0.025), step(abs(p.y - 0.42), 0.02));
        float flicker = 0.85 + 0.1 * sin(time * 3.1 + vGlow.y * 17.0) + 0.05 * sin(time * 7.3 + vGlow.y * 5.0);
        vec3 lit = mix(vec3(1.0, 0.55, 0.22), vec3(1.0, 0.78, 0.45), smoothstep(0.0, 0.8, 1.0 - p.y)) * 1.5 * flicker;
        vec3 dark = mix(vec3(0.03, 0.025, 0.05), vec3(0.1, 0.08, 0.16), p.y);
        vec3 col = mix(dark, lit, vGlow.x);
        col *= 1.0 - mullion * 0.92;
        col *= smoothstep(0.0, 0.05, d) * 0.7 + 0.3;
        gl_FragColor = vec4(col, 1.0);
        #include <fog_fragment>
      }`,
    fog: true,
    side: THREE.DoubleSide,
  });
}

/** Drifting motes: warm specks (and a few violet and teal) wandering slowly, twinkling; additive, fading in the haze. */
function moteMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { time: { value: 0 } }]),
    vertexShader: `
      attribute float phase;
      attribute vec3 tint;
      uniform float time;
      varying vec3 vTint;
      varying float vTwinkle;
      #include <fog_pars_vertex>
      void main() {
        vec3 p = position + vec3(sin(time * 0.21 + phase) * 0.9, sin(time * 0.37 + phase * 1.7) * 0.45, cos(time * 0.17 + phase * 0.6) * 0.9);
        vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        gl_PointSize = clamp(48.0 / -mvPosition.z, 1.5, 7.0);
        vTint = tint;
        vTwinkle = 0.55 + 0.45 * sin(time * (1.3 + fract(phase) * 1.7) + phase * 3.0);
        #include <fog_vertex>
      }`,
    fragmentShader: `
      varying vec3 vTint;
      varying float vTwinkle;
      #include <fog_pars_fragment>
      void main() {
        float r = length(gl_PointCoord - 0.5) * 2.0;
        float a = smoothstep(1.0, 0.0, r);
        gl_FragColor = vec4(vTint * a * a * vTwinkle, 1.0);
        #ifdef USE_FOG
          gl_FragColor.rgb *= 1.0 - smoothstep(fogNear, fogFar, vFogDepth);
        #endif
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: true,
  });
}

/** Shade for one block: a little lighter or darker than the next. */
const blockShade = (rand) => 0.84 + rand() * 0.24;

/** The upper walls' stretches into `wall` (masonry) and their copings and battlements into `trim`. */
function addSkyline(plan, top, rand, wall, trim) {
  for (const s of plan.segments) {
    const [x0, , z0] = s.min;
    const [x1, , z1] = s.max;
    const h = s.height;
    const across = 2 - s.along;
    const thickness = s.max[across] - s.min[across];
    if (s.kind === "ruin") { // broken off: stones of uneven height along it, some with only one face left
      wall.add(x0, top, z0, x1, h, z1, { shade: blockShade(rand) });
      let rise = rand() * 1.2;
      for (let t = s.min[s.along]; t < s.max[s.along] - 0.05;) {
        const w = Math.min(0.3 + rand() * 0.6, s.max[s.along] - t);
        rise = Math.max(0, Math.min(1.9, rise + (rand() - 0.5) * 1.1));
        if (rise > 0.15) {
          const min = [...s.min];
          const max = [...s.max];
          min[s.along] = t;
          max[s.along] = t + w;
          if (rand() < 0.4) {
            if (rand() < 0.5) max[across] = min[across] + thickness * lerp(0.4, 0.7, rand());
            else min[across] = max[across] - thickness * lerp(0.4, 0.7, rand());
          }
          wall.add(min[0], h - 0.01, min[2], max[0], h + rise, max[2], { sides: true, shade: blockShade(rand) });
        }
        t += w;
      }
      continue;
    }
    wall.add(x0, top, z0, x1, h, z1, { top: false, shade: blockShade(rand) });
    const lip = s.kind === "crenel" ? 0.05 : 0.08;
    const coping = s.kind === "crenel" ? 0.16 : 0.22;
    trim.add(x0 - lip, h, z0 - lip, x1 + lip, h + coping, z1 + lip, { bottom: true, shade: blockShade(rand) });
    if (s.kind !== "crenel") continue;
    const depth = Math.min(0.6, thickness / 2);
    const rows = thickness < 1.3 ? [[s.min[across] - 0.04, s.max[across] + 0.04]] :
      [[s.min[across] - 0.04, s.min[across] + depth], [s.max[across] - depth, s.max[across] + 0.04]];
    for (let t = s.min[s.along] + 0.2 + rand() * 0.3; t < s.max[s.along] - 0.6; t += 1.3) {
      for (const [a, b] of rows) {
        if (rand() < 0.1) continue; // a merlon fallen
        const min = [0, 0, 0];
        const max = [0, 0, 0];
        min[s.along] = t;
        max[s.along] = t + 0.72;
        min[across] = a;
        max[across] = b;
        const height = rand() < 0.12 ? 0.35 + rand() * 0.3 : 0.82 + rand() * 0.14;
        trim.add(min[0], h + coping, min[2], max[0], h + coping + height, max[2], { sides: true, shade: blockShade(rand) });
      }
    }
  }
}

/** A pyramid roof over a square (its centre, half its side) from height y, and a gold finial on it. */
function addRoof(roofs, finials, cx, cz, half, y, height) {
  const g = new THREE.ConeGeometry(half * Math.SQRT2, height, 4, 1);
  g.rotateY(Math.PI / 4);
  g.translate(cx, y + height / 2, cz);
  roofs.push(g);
  const f = new THREE.ConeGeometry(0.1, 0.9, 6);
  f.translate(cx, y + height + 0.4, cz);
  finials.push(f);
}

/** The towers: corbels from 5.5 m, a shaft, a coping, a roof; a window on each face over open floor. */
function addTowers(map, plan, rand, parts) {
  for (const t of plan.towers) {
    const [x0, , z0] = t.min;
    const [x1, , z1] = t.max;
    parts.trim.add(x0 + 0.22, 5.5, z0 + 0.22, x1 - 0.22, 5.8, z1 - 0.22, { bottom: true, shade: blockShade(rand) });
    parts.trim.add(x0, 5.8, z0, x1, 6.1, z1, { bottom: true, shade: blockShade(rand) });
    parts.wall.add(x0, 6.1, z0, x1, t.height, z1, { top: false, sides: true, shade: blockShade(rand) });
    parts.trim.add(x0 - 0.1, t.height, z0 - 0.1, x1 + 0.1, t.height + 0.25, z1 + 0.1, { bottom: true, shade: blockShade(rand) });
    addRoof(parts.roofs, parts.finials, (x0 + x1) / 2, (z0 + z1) / 2, (x1 - x0) / 2 + 0.15, t.height + 0.25, t.roof);
    for (const [nx, nz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = nx ? (nx > 0 ? x1 : x0) : (x0 + x1) / 2;
      const z = nz ? (nz > 0 ? z1 : z0) : (z0 + z1) / 2;
      if (openAt(map, x + nx * 1.5, z + nz * 1.5)) parts.windows.push({ x, z, normal: [nx, nz], y: t.height - 2.4, lit: rand() < 0.75 });
    }
  }
}

/** Windows on the upper walls' faces over open floor, clear of the banners and the towers, each with a sill. */
function addWallWindows(map, plan, banners, rand, parts) {
  const nearBanner = (x, z, n) => banners.some((b) => b.normal[0] === n[0] && b.normal[1] === n[1] &&
    Math.abs((b.x - x) * n[0] + (b.z - z) * n[1]) < 0.3 && Math.hypot(b.x - x, b.z - z) < 1.4);
  for (const s of plan.segments) {
    if (s.kind === "ruin" || s.height < 8) continue;
    const across = 2 - s.along;
    for (const side of [-1, 1]) {
      const n = across === 0 ? [side, 0] : [0, side];
      for (let t = s.min[s.along] + 1.2; t < s.max[s.along] - 1.2; t += 4 + rand() * 3) {
        if (rand() > 0.42) continue;
        const p = [0, 0, 0];
        p[s.along] = t;
        p[across] = side > 0 ? s.max[across] : s.min[across];
        const [x, z] = [p[0], p[2]];
        if (!openAt(map, x + n[0] * 0.8, z + n[1] * 0.8) || !plan.clearAt(x, z) || nearBanner(x, z, n)) continue;
        parts.windows.push({ x, z, normal: n, y: lerp(5.9, Math.min(s.height - 1.5, 7.6), rand()), lit: rand() < 0.62 });
      }
    }
  }
  for (const w of parts.windows) { // the sills
    const hw = WINDOW.width / 2 + 0.1;
    const along = [-w.normal[1], w.normal[0]];
    const a = [w.x + along[0] * hw, w.z + along[1] * hw];
    const b = [w.x - along[0] * hw + w.normal[0] * 0.1, w.z - along[1] * hw + w.normal[1] * 0.1];
    const y = w.y - WINDOW.height / 2;
    parts.trim.add(Math.min(a[0], b[0]), y - 0.09, Math.min(a[1], b[1]), Math.max(a[0], b[0]), y, Math.max(a[1], b[1]), { bottom: true, sides: true, shade: blockShade(rand) });
  }
}

/** Far towers beyond the outer walls, in the haze: the rest of the citadel, some windows lit. */
function addFarTowers(map, rand, parts) {
  const { min, max } = map.bounds;
  const floorY = min[1];
  for (let k = 0; k < 13; k++) {
    const a = (k / 13) * Math.PI * 2 + rand() * 0.3;
    const ring = 1.25 + rand() * 0.5;
    const cx = (min[0] + max[0]) / 2 + (Math.cos(a) * (max[0] - min[0]) / 2) * ring;
    const cz = (min[2] + max[2]) / 2 + (Math.sin(a) * (max[2] - min[2]) / 2) * ring;
    if (cx > min[0] - 18 && cx < max[0] + 18 && cz > min[2] - 18 && cz < max[2] + 18) continue;
    const half = 2.5 + rand() * 2.5;
    const height = 16 + rand() * 20;
    parts.far.add(cx - half, floorY - 1, cz - half, cx + half, height, cz + half, { top: false, shade: 0.8 + rand() * 0.2 });
    if (rand() < 0.5) { // a narrower upper stage
      const h2 = height + 5 + rand() * 6;
      parts.far.add(cx - half * 0.6, height, cz - half * 0.6, cx + half * 0.6, h2, cz + half * 0.6, { top: false, shade: 0.85 });
      addRoof(parts.roofs, parts.finials, cx, cz, half * 0.6 + 0.3, h2, 4 + rand() * 4);
    } else {
      addRoof(parts.roofs, parts.finials, cx, cz, half + 0.4, height, 5 + rand() * 5);
    }
    const toward = [Math.cos(a) > 0 ? -1 : 1, Math.sin(a) > 0 ? -1 : 1];
    for (let w = 0; w < 4; w++) {
      const onX = rand() < 0.5;
      const n = onX ? [toward[0], 0] : [0, toward[1]];
      const x = onX ? cx + n[0] * half : cx + (rand() - 0.5) * half * 1.2;
      const z = onX ? cz + (rand() - 0.5) * half * 1.2 : cz + n[1] * half;
      parts.windows.push({ x, z, normal: n, y: 6 + rand() * (height - 9), lit: rand() < 0.7, scale: 1.6 });
    }
  }
}

/** A stone plinth along every wall's foot, its blocks of uneven length, height and depth, round the free corners. */
function addPlinth(runs, floorY, rand, trim) {
  for (const r of runs) {
    const reach0 = r.fromCorner ? -PLINTH.wrap : -0.05;
    const reach1 = r.length + (r.toCorner ? PLINTH.wrap : 0.05);
    for (let t = reach0; t < reach1 - 0.05;) {
      const length = Math.min(lerp(PLINTH.length[0], PLINTH.length[1], rand()), reach1 - t);
      const proud = lerp(PLINTH.proud[0], PLINTH.proud[1], rand());
      const height = lerp(PLINTH.height[0], PLINTH.height[1], rand());
      const end = t + length - PLINTH.gap;
      const a = [r.start[0] + r.dir[0] * t - r.normal[0] * 0.02, r.start[1] + r.dir[1] * t - r.normal[1] * 0.02];
      const b = [r.start[0] + r.dir[0] * end + r.normal[0] * proud, r.start[1] + r.dir[1] * end + r.normal[1] * proud];
      trim.add(Math.min(a[0], b[0]), floorY, Math.min(a[1], b[1]), Math.max(a[0], b[0]), floorY + height, Math.max(a[1], b[1]), { sides: true, shade: blockShade(rand) });
      t += length;
    }
  }
}

/**
 * Mouldings on the covers, each a few centimetres proud: a pillar's base and cap, a stone rim round the fountain's
 * water and round a planter's hedge. A rim's top stands 4 mm over the box's, so the two never fight.
 */
function addCoverTrim(map, kindOf, rand, trim) { // into its own batch: the covers do not settle
  const frame = (b, width, proud, y0, y1) => { // four sides round the top, `width` in from the box's edge
    const [x0, , z0] = b.min;
    const [x1, , z1] = b.max;
    const sides = [
      [x0 - proud, z0 - proud, x1 + proud, z0 + width],
      [x0 - proud, z1 - width, x1 + proud, z1 + proud],
      [x0 - proud, z0 + width, x0 + width, z1 - width],
      [x1 - width, z0 + width, x1 + proud, z1 - width],
    ];
    for (const [a, c, d, e] of sides) trim.add(a, y0, c, d, y1, e, { sides: true, shade: blockShade(rand) });
  };
  for (const b of map.boxes) {
    const kind = kindOf(b);
    const top = b.max[1];
    const [x0, y0, z0] = b.min;
    const [x1, , z1] = b.max;
    if (kind === "pillar") {
      trim.add(x0 - 0.035, y0, z0 - 0.035, x1 + 0.035, y0 + 0.28, z1 + 0.035, { sides: true, shade: blockShade(rand) });
      trim.add(x0 - 0.035, top - 0.16, z0 - 0.035, x1 + 0.035, top + 0.004, z1 + 0.035, { sides: true, bottom: true, shade: blockShade(rand) });
    } else if (kind === "fountain") {
      frame(b, 0.3, 0.05, top - 0.12, top + 0.004);
      trim.add(x0 - 0.03, y0, z0 - 0.03, x1 + 0.03, y0 + 0.18, z1 + 0.03, { sides: true, shade: blockShade(rand) });
    } else if (kind === "planter") {
      frame(b, 0.12, 0.035, top - 0.1, top + 0.004);
    }
  }
}

/** Quoins up every free corner of the inner walls to the drawn top, long and short by turns; split at the game's top. */
function addQuoins(map, plan, rand, low, high) {
  const top = map.bounds.max[1];
  for (const c of freeCorners(map)) {
    const b = c.box;
    const height = plan.heightAt(c.x, c.z);
    let course = 0;
    for (let y = map.bounds.min[1] + QUOIN.from; y < height - 0.1; y += QUOIN.course, course++) {
      const y1 = Math.min(y + QUOIN.course, height) - 0.012;
      const alongZ = Math.min(course % 2 ? QUOIN.short : QUOIN.long, b.max[2] - b.min[2] - 0.05);
      const alongX = Math.min(course % 2 ? QUOIN.long : QUOIN.short, b.max[0] - b.min[0] - 0.05);
      const xs = [c.x - c.sx * alongX, c.x + c.sx * QUOIN.proud];
      const zs = [c.z - c.sz * alongZ, c.z + c.sz * QUOIN.proud];
      const box = (batch, y0, y2, opts) => batch.add(Math.min(...xs), y0, Math.min(...zs), Math.max(...xs), y2, Math.max(...zs), { sides: true, shade: blockShade(rand), ...opts });
      if (y1 <= top + 1e-6) box(low, y, y1);
      else if (y >= top - 1e-6) box(high, y, y1);
      else { // across the game's top: in two, so nothing above it stays when the upper decor hides
        box(low, y, top, { top: false });
        box(high, top, y1);
      }
    }
  }
}

/** Where the rubble lies: along the walls' feet, heaped where something stands against a wall, under broken walls. */
function rubbleSpots(map, runs, plan, rand) {
  const list = [];
  const stone = (x, z, size) => {
    if (!openAt(map, x, z)) return;
    const squash = lerp(0.5, 0.8, rand());
    list.push({ x, z, s: Math.min(size, LOW_MAX / (ROCK_REACH * squash)), squash, stretch: lerp(0.9, 1.3, rand()), turn: rand() * Math.PI * 2, tilt: (rand() - 0.5) * 0.3, tone: 0.7 + rand() * 0.45 });
  };
  for (const r of runs) {
    const at = (t, d) => [r.start[0] + r.dir[0] * t + r.normal[0] * d, r.start[1] + r.dir[1] * t + r.normal[1] * d];
    for (let t = 0.1; t < r.length - 0.1; t += 0.3) {
      const clump = 0.5 + 0.5 * Math.sin(t * 0.7 + r.start[0] * 0.3) * Math.sin(t * 0.23 + r.start[1]);
      if (rand() > clump * 0.55) continue;
      for (let k = 1 + Math.floor(rand() * 2); k > 0; k--) {
        const [x, z] = at(t + (rand() - 0.5) * 0.3, 0.06 + 0.5 * rand() ** 2.2);
        stone(x, z, 0.035 + 0.11 * rand() ** 2.5);
      }
    }
    for (const [isCorner, end, sign] of [[r.fromCorner, 0, 1], [r.toCorner, r.length, -1]]) {
      if (isCorner) continue; // something stands against the wall here: a heap in the corner
      for (let k = 0; k < 10 + rand() * 9; k++) {
        const d = rand() ** 1.5 * 0.9;
        const [x, z] = at(end + sign * (0.08 + rand() * 0.9 * (1 - d)), 0.06 + d);
        stone(x, z, 0.06 + 0.2 * (1 - d) * rand());
      }
    }
  }
  for (const s of plan.segments) {
    if (s.kind !== "ruin") continue;
    for (const r of runs) {
      if (r.box !== s.box) continue;
      for (let k = 0; k < 26; k++) {
        const t = rand() * r.length;
        const x = r.start[0] + r.dir[0] * t;
        const z = r.start[1] + r.dir[1] * t;
        if (x < s.min[0] - 0.5 || x > s.max[0] + 0.5 || z < s.min[2] - 0.5 || z > s.max[2] + 0.5) continue;
        const d = 0.06 + 1.3 * rand() ** 2;
        stone(x + r.normal[0] * d, z + r.normal[1] * d, 0.05 + 0.22 * rand() * (1 - d / 1.5));
      }
    }
  }
  return list;
}

/** The rubble as two instanced rocks, each lying a third sunk in the floor. */
function rubbleMeshes(spots, floorY, textures, rand) {
  const material = new THREE.MeshStandardMaterial({ color: TRIM_STONE, map: textures.stone, roughness: 0.95, flatShading: true });
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const color = new THREE.Color();
  return [rockGeometry(rand), rockGeometry(rand)].map((geometry, v) => {
    const list = spots.filter((_, i) => i % 2 === v);
    const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, list.length));
    mesh.count = list.length;
    list.forEach((r, i) => {
      const height = r.s * r.squash;
      q.setFromEuler(e.set(r.tilt, r.turn, r.tilt * 0.5));
      m.compose(new THREE.Vector3(r.x, floorY + height * 0.3, r.z), q, new THREE.Vector3(r.s * r.stretch, height, r.s));
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, color.setScalar(r.tone));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.name = "rubble";
    mesh.receiveShadow = true;
    return mesh;
  });
}

/**
 * Ivy hanging from the drawn tops of the inner walls: patches of strands of leaf clusters, of uneven length, clear of
 * the lanterns, banners and windows; flat to the wall below the game's top. Into `low` and `high` (QuadBatch), and a
 * few leaves fallen under each patch into `fallen`.
 */
function addIvy(map, plan, runs, sconces, banners, windows, rand, { low, high, fallen }) {
  const top = map.bounds.max[1];
  const floorY = map.bounds.min[1];
  const inner = new Set(innerWalls(map));
  const faces = runs.filter((r) => r.length >= 2.5 && inner.has(r.box));
  if (faces.length === 0) return; // a map with no inner walls has no ivy
  const total = faces.reduce((n, r) => n + r.length, 0);
  const pick = () => {
    let x = rand() * total;
    for (const r of faces) if ((x -= r.length) <= 0) return r;
    return faces[faces.length - 1];
  };
  const clear = (list, x, z, y, n, reach, y0, y1) => !list.some((o) => o.normal[0] === n[0] && o.normal[1] === n[1] &&
    Math.abs((o.x - x) * n[0] + (o.z - z) * n[1]) < 0.3 && Math.hypot(o.x - x, o.z - z) < reach && y > o.y + y0 && y < o.y + y1);
  const lamps = sconces.map((s) => ({ ...s, y: 2.9 }));
  const flags = banners.map((b) => ({ ...b, y: 0 }));
  for (let p = 0; p < IVY.patches; p++) {
    const r = pick();
    const width = 0.8 + rand() * 2.6;
    const t0 = width / 2 + rand() * Math.max(0, r.length - width);
    const mx = r.start[0] + r.dir[0] * t0;
    const mz = r.start[1] + r.dir[1] * t0;
    if (!plan.clearAt(mx, mz, 0.5)) continue;
    const yTop = plan.heightAt(mx, mz) - 0.05;
    const reach = lerp(1.5, yTop - 0.3, rand() ** 0.8);
    const autumn = rand() < 0.22;
    const tint = autumn ? [1.9, 0.95, 0.55] : [0.85 + rand() * 0.3, 0.9 + rand() * 0.25, 0.85 + rand() * 0.3];
    const strands = 3 + Math.floor(width * 2.4);
    const n3 = [r.normal[0], 0, r.normal[1]];
    const a3 = [r.dir[0], 0, r.dir[1]];
    for (let k = 0; k < strands; k++) {
      const off = (k / Math.max(1, strands - 1) - 0.5) * width;
      let lateral = t0 + off;
      const length = reach * (1 - 0.65 * ((2 * off) / width) ** 2) * lerp(0.6, 1.1, rand());
      for (let y = yTop; y > yTop - length && y > floorY + 0.15; y -= 0.14) {
        lateral += (rand() - 0.5) * 0.09;
        if (lateral < 0.1 || lateral > r.length - 0.1) break;
        const x = r.start[0] + r.dir[0] * lateral;
        const z = r.start[1] + r.dir[1] * lateral;
        if (!clear(lamps, x, z, y, r.normal, 0.55, -0.6, 0.6) || !clear(flags, x, z, y, r.normal, 1.0, 4.5, 8.8) ||
          !clear(windows, x, z, y, r.normal, 0.75, -0.9, 1.3)) continue;
        // Below the game's top (and just over it) a leaf lies nearly flat on the wall: at most PROUD_MAX out.
        const flat = y < top + 0.35;
        const half = ((0.26 + rand() * 0.14) * (y < yTop - length + 0.5 ? 0.7 : 1)) / 2;
        const turn = rand() * Math.PI * 2;
        const lean = flat ? rand() * 0.1 : rand() * 0.45;
        const out = (flat ? 0.012 + rand() * 0.02 : 0.015 + rand() * 0.05) + half * Math.sin(lean);
        const e1 = [a3[0] * Math.cos(turn), Math.sin(turn), a3[2] * Math.cos(turn)];
        const e2 = [-a3[0] * Math.sin(turn), Math.cos(turn), -a3[2] * Math.sin(turn)];
        const e2l = e2.map((v, i) => (v * Math.cos(lean) + n3[i] * Math.sin(lean)) * half);
        const nl = n3.map((v, i) => v * Math.cos(lean) - e2[i] * Math.sin(lean));
        const g = 0.8 + rand() * 0.4;
        (y < top ? low : high).add([x + n3[0] * out, y, z + n3[2] * out], e1.map((v) => v * half), e2l, nl, tint.map((v) => v * g));
      }
      if (rand() < 0.5) {
        const d = 0.15 + rand() * 0.5;
        fallen.push({ x: r.start[0] + r.dir[0] * (t0 + off) + r.normal[0] * d, z: r.start[1] + r.dir[1] * (t0 + off) + r.normal[1] * d, autumn });
      }
    }
  }
}

/** Fallen leaves, lying flat: drifts along the walls' feet and under the ivy, mostly turned. */
function leafMesh(map, runs, fallen, textures, rand) {
  const floorY = map.bounds.min[1];
  for (const r of runs) {
    for (let t = 0.3; t < r.length - 0.3; t += 0.8) {
      if (rand() > 0.16) continue;
      const d = 0.12 + rand() ** 1.6 * 1.3;
      fallen.push({ x: r.start[0] + r.dir[0] * t + r.normal[0] * d, z: r.start[1] + r.dir[1] * t + r.normal[1] * d, autumn: rand() < 0.75 });
    }
  }
  const list = fallen.filter((f) => openAt(map, f.x, f.z));
  const tints = [[1.9, 0.9, 0.5], [2.2, 1.2, 0.45], [1.4, 1.0, 0.6], [1.0, 0.85, 0.7]];
  const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ map: textures.ivy, alphaTest: 0.5, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    Math.max(1, list.length));
  mesh.count = list.length;
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const color = new THREE.Color();
  list.forEach((f, i) => {
    const size = 0.35 + rand() * 0.45;
    q.setFromAxisAngle(up, rand() * Math.PI * 2);
    m.compose(new THREE.Vector3(f.x, floorY + 0.006 + (i % 7) * 0.0006, f.z), q, new THREE.Vector3(size, 1, size));
    mesh.setMatrixAt(i, m);
    const tint = f.autumn ? tints[Math.floor(rand() * tints.length)] : [0.8, 0.85, 0.7];
    mesh.setColorAt(i, color.setRGB(tint[0], tint[1], tint[2]));
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingSphere();
  mesh.name = "fallen-leaves";
  mesh.receiveShadow = true;
  return { mesh, list };
}

/** The windows as one geometry: a quad each, a hair off its wall, with its glow (lit, flicker phase). */
function windowGeometry(windows, rand) {
  const pos = [];
  const uv = [];
  const glow = [];
  for (const w of windows) {
    const k = w.scale ?? 1;
    const hw = (WINDOW.width / 2) * k;
    const hh = (WINDOW.height / 2) * k;
    const along = [-w.normal[1], w.normal[0]];
    const cx = w.x + w.normal[0] * 0.012;
    const cz = w.z + w.normal[1] * 0.012;
    const phase = rand();
    // Wound to face out of the wall: along x up = the normal for (along = (-nz, nx)).
    for (const [s, t] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) {
      pos.push(cx - along[0] * hw * s, w.y + hh * t, cz - along[1] * hw * s);
      uv.push((s + 1) / 2, (t + 1) / 2);
      glow.push(w.lit ? 1 : 0, phase);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute("glow", new THREE.Float32BufferAttribute(glow, 2));
  g.computeBoundingSphere();
  return g;
}

/** Motes over the open floor, 0.5 to 5.5 m up: mostly warm, some violet, a few teal. */
function moteGeometry(map, rand) {
  const { min, max } = map.bounds;
  const pos = [];
  const phase = [];
  const tint = [];
  const colors = [[1.0, 0.72, 0.35], [1.0, 0.8, 0.5], [0.7, 0.5, 1.0], [0.35, 0.9, 0.8]];
  for (let tries = 0; pos.length < MOTES * 3 && tries < MOTES * 20; tries++) {
    const x = lerp(min[0], max[0], rand());
    const z = lerp(min[2], max[2], rand());
    if (!openAt(map, x, z)) continue;
    pos.push(x, min[1] + 0.5 + rand() ** 1.5 * 5, z);
    phase.push(rand() * 100);
    const c = colors[rand() < 0.72 ? (rand() < 0.5 ? 0 : 1) : rand() < 0.6 ? 2 : 3];
    const k = 0.35 + rand() * 0.5;
    tint.push(c[0] * k, c[1] * k, c[2] * k);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("phase", new THREE.Float32BufferAttribute(phase, 1));
  g.setAttribute("tint", new THREE.Float32BufferAttribute(tint, 3));
  g.computeBoundingSphere();
  g.boundingSphere.radius += 2; // they wander
  return g;
}

/**
 * Builds the detail: { low (the game's height and under), high (above it: hidden from a high camera with the rest of
 * the upper decor), rubble, leaves, windows, update(time) }. `plan` is planSkyline's; `sconces` and `banners`
 * mystic.js's (ivy and windows keep clear of them); `kindOf(box)` mystic.js's kind of a box (its covers get their
 * mouldings by it); `textures` mysticart.js's mysticTextures(). Its textures are
 * shared (mysticTextures'); its geometries and materials go with the map's.
 */
export function buildDetail(map, textures, { plan, sconces, banners, kindOf = () => null, seed = 9 }) {
  const rand = random(seed);
  const top = map.bounds.max[1];
  const floorY = map.bounds.min[1];
  const low = new THREE.Group();
  low.name = "mystic-detail";
  const high = new THREE.Group();
  high.name = "mystic-detail-upper";
  // Cut into cells so the walls can settle (mysticart.js SETTLE), all but the covers' mouldings.
  const parts = {
    lowTrim: new BoxBatch(MYSTIC_TILE.stone, 1.5),
    coverTrim: new BoxBatch(MYSTIC_TILE.stone),
    trim: new BoxBatch(MYSTIC_TILE.stone, 1.5),
    wall: new BoxBatch(MYSTIC_TILE.masonry, 1.5),
    far: new BoxBatch(MYSTIC_TILE.masonry, 3),
    roofs: [],
    finials: [],
    windows: [],
  };
  const runs = wallFaces(map, { minRun: 0.2, step: 0.1, inner: false });
  addSkyline(plan, top, rand, parts.wall, parts.trim);
  addTowers(map, plan, rand, parts);
  addWallWindows(map, plan, banners, rand, parts);
  addFarTowers(map, rand, parts);
  addPlinth(runs, floorY, rand, parts.lowTrim);
  addQuoins(map, plan, rand, parts.lowTrim, parts.trim);
  addCoverTrim(map, kindOf, rand, parts.coverTrim);
  const ivy = { low: new QuadBatch(), high: new QuadBatch(), fallen: [] };
  addIvy(map, plan, runs, sconces, banners, parts.windows, rand, ivy);

  const wallMaterial = weatheredMaterial({ color: STONE, map: textures.masonry, normalMap: textures.masonryNormal, roughness: 0.92, vertexColors: true },
    { floorY, moss: 0.8, streak: 1.3, trim: TRIM.chipped });
  const trimMaterial = weatheredMaterial({ color: TRIM_STONE, map: textures.stone, bumpMap: textures.stone, bumpScale: 1.2, roughness: 0.9, vertexColors: true },
    { floorY, moss: 1, streak: 0.8, trim: TRIM.chipped });
  const coverTrimMaterial = weatheredMaterial({ color: TRIM_STONE, map: textures.stone, bumpMap: textures.stone, bumpScale: 1.2, roughness: 0.9, vertexColors: true },
    { floorY, moss: 1, streak: 0.8, trim: TRIM.chipped, settle: 0 });
  const ivyMaterial = settled(new THREE.MeshStandardMaterial({ map: textures.ivy, alphaTest: 0.5, vertexColors: true, roughness: 0.8, side: THREE.DoubleSide }), "ivy");
  const add = (group, name, geometry, material) => {
    const m = new THREE.Mesh(geometry, material);
    m.name = name;
    m.receiveShadow = true;
    group.add(m);
    return m;
  };
  add(low, "plinth-and-quoins", parts.lowTrim.geometry(), trimMaterial);
  add(low, "cover-mouldings", parts.coverTrim.geometry(), coverTrimMaterial);
  add(high, "upper-walls", parts.wall.geometry(), wallMaterial);
  add(high, "upper-trim", parts.trim.geometry(), trimMaterial);
  add(high, "far-towers", parts.far.geometry(), wallMaterial);
  add(high, "roofs", mergeGeometries(parts.roofs), settled(new THREE.MeshStandardMaterial({ color: SLATE, roughness: 0.72, metalness: 0.05, flatShading: true }), "roof"));
  add(high, "finials", mergeGeometries(parts.finials), settled(new THREE.MeshStandardMaterial({ color: GOLD, roughness: 0.35, metalness: 0.4, emissive: 0x3a2400 }), "finial"));
  add(low, "ivy", ivy.low.geometry(), ivyMaterial);
  add(high, "ivy-upper", ivy.high.geometry(), ivyMaterial);
  const rubble = rubbleSpots(map, runs, plan, rand);
  low.add(...rubbleMeshes(rubble, floorY, textures, rand));
  const leaves = leafMesh(map, runs, ivy.fallen, textures, rand);
  low.add(leaves.mesh);
  const windows = new THREE.Mesh(windowGeometry(parts.windows, rand), windowMaterial());
  windows.name = "windows";
  windows.material.userData.settled = true;
  high.add(windows);
  const motes = new THREE.Points(moteGeometry(map, rand), moteMaterial());
  motes.name = "motes";
  low.add(motes);

  return {
    low,
    high,
    rubble,
    leaves: leaves.list,
    windows: parts.windows,
    update(time) {
      windows.material.uniforms.time.value = time;
      motes.material.uniforms.time.value = time;
    },
  };
}
