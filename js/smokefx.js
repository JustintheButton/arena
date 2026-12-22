// How the smoke looks (in a game with the three weapons; scene.js AbilityView decides what is drawn and where; this file only paints it):
// - the formed cloud's column: an opaque material for the core's exact column (radius smoke_radius, from the bounds'
//   floor to their top) that marches a few steps through it, through drifting noise, so it churns like a thick cloud
//   while staying fully opaque: it hides exactly what the core's cloud hides;
// - puffs: soft billboards (a generated puff texture) round a cloud, always moving (animatePuffs: the side's puffs
//   rise round the column and are reborn at its foot, the whole cloud turns slowly, every puff breathes and wanders).
//   While it forms they bloom out from the canister, see-through, thickening in its last moments (FORM_THICKEN) so
//   the formed cloud does not pop in; once formed they only soften its outline, drawn outside the column alone (a
//   pixel whose line of sight meets the column is left to the column) and at most FRINGE_ALPHA, fading out over a
//   width that billows with the noise, so the column's straight edge never shows and what stands clear of the cloud
//   stays visible; after a cloud ends they thin out and fade (REMNANT_TIME), see-through. A puff close to the camera
//   fades (NEAR_FADE), so walking beside a cloud never fills the screen with flat grey;
// - the inside: a grey, churning shell round a camera inside a formed cloud, opaque, drawn over everything.
import * as THREE from "../vendor/three.module.js";
import { noiseTexture, puffTexture } from "./fxtex.js";

export const PUFFS = 72; // per cloud
export const FRINGE_ALPHA = 0.7; // the most a formed cloud's soft edge hides of what is behind it (right at its edge)
export const FRINGE_WIDTH = 0.6; // m beyond the column over which the soft edge fades out (on average: it billows)
const SURFACE_ALPHA = 0.92; // a puff painted on the column (which is opaque behind it anyway)
export const THIN_TIME = 1.6; // s before a cloud ends over which it thins (lighter, its edge fading)
export const REMNANT_TIME = 1.1; // s after a cloud ends that its see-through remnant fades
export const FORM_THICKEN = 0.3; // the last share of the forming time over which the puffs thicken toward formed
const NEAR_FADE = [0.35, 1.6]; // m from the camera: a puff off the column nearer than the first is gone, past the second whole
// The motion (m/s, rad/s): the side's puffs rise at SIDE_RISE (each 0.7..1.3 times it) and the cloud turns at SWIRL.
const SIDE_RISE = 0.16;
const SWIRL = 0.06;
const SIDE = 0;
const SKIRT = 1;
const CROWN = 2;

// Display colours of the smoke (no light from the scene: the shading is the shader's own).
const TOP = new THREE.Color().setRGB(0.82, 0.835, 0.85);
const BOTTOM = new THREE.Color().setRGB(0.5, 0.52, 0.55);

// The core's column, seen by a ray: shared by the column and the puffs.
const RAY_CYLINDER = /* glsl */ `
  // Distance along a ray (unit rd) to where it enters the column (0 from inside), or -1: and *miss, how far it passes
  // outside it (0 when it meets it).
  float rayColumn(vec3 ro, vec3 rd, out float miss) {
    vec2 oc = ro.xz - center.xz;
    vec2 d = rd.xz;
    float top = center.y + height;
    float a = dot(d, d);
    float b = dot(oc, d);
    float c = dot(oc, oc) - radius * radius;
    float t0 = 0.0;
    float t1 = 1e9;
    if (a < 1e-8) {
      if (c > 0.0) { miss = sqrt(dot(oc, oc)) - radius; return -1.0; }
    } else {
      float disc = b * b - a * c;
      float tc = max(-b / a, 0.0);
      if (disc < 0.0) { miss = length(oc + d * tc) - radius; return -1.0; }
      float sq = sqrt(disc);
      t0 = max(t0, (-b - sq) / a);
      t1 = min(t1, (-b + sq) / a);
      if (t1 < 0.0) { miss = length(oc + d * tc) - radius; return -1.0; }
    }
    // The heights the ray has inside the infinite column, against the column's floor and top.
    float y0 = ro.y + rd.y * t0;
    float y1 = ro.y + rd.y * min(t1, 1e4);
    float lo = min(y0, y1);
    float hi = max(y0, y1);
    if (hi < center.y) { miss = center.y - hi; return -1.0; }
    if (lo > top) { miss = lo - top; return -1.0; }
    miss = 0.0;
    if (abs(rd.y) > 1e-6) {
      float ta = (center.y - ro.y) / rd.y;
      float tb = (top - ro.y) / rd.y;
      t0 = max(t0, min(ta, tb));
    }
    return t0;
  }
`;

const COLUMN_VERTEX = /* glsl */ `
  varying vec3 vWorld;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;

const NOISE = /* glsl */ `
  uniform sampler2D noiseMap;
  uniform float time;
  // Pseudo-3D churning density, 0..1: three drifting 2D projections of a tiling noise.
  float smokeDensity(vec3 q) {
    float a = time * 0.12 + q.y * 0.07;
    float c = cos(a);
    float s = sin(a);
    vec2 xz = vec2(c * q.x - s * q.z, s * q.x + c * q.z);
    float n1 = texture2D(noiseMap, vec2(xz.x, q.y) * 0.11 + vec2(0.0, -time * 0.035)).r;
    float n2 = texture2D(noiseMap, vec2(xz.y, q.y) * 0.13 + vec2(time * 0.02, -time * 0.055)).g;
    float n3 = texture2D(noiseMap, xz * 0.16 + vec2(-time * 0.03, q.y * 0.2 - time * 0.02)).b;
    return n1 * 0.4 + n2 * 0.35 + n3 * 0.25;
  }
`;

const COLUMN_FRAGMENT = /* glsl */ `
  uniform vec3 center;
  uniform float radius;
  uniform float height;
  uniform float thin;
  uniform vec3 colTop;
  uniform vec3 colBottom;
  varying vec3 vWorld;
  ${NOISE}
  // The body of the cloud between its puffs (they are painted over it): a shadowed grey that churns, two looks into
  // it along the eye's ray, so it shifts with the view like something deep.
  void main() {
    vec3 q = vWorld - center;
    vec3 rd = normalize(vWorld - cameraPosition);
    float h = clamp(q.y / height, 0.0, 1.0);
    vec3 base = mix(colBottom, colTop, pow(h, 0.75));
    float n = gl_FrontFacing ? 0.6 * smokeDensity(q + rd * 0.5) + 0.4 * smokeDensity(q + rd * 1.6) : 0.5;
    // Seen edge-on the noise would crowd into streaks: there it fades to the plain shade.
    float onCap = step(height - 1e-3, q.y);
    float facing = mix(abs(dot(normalize(q.xz + 1e-5), normalize(rd.xz + 1e-5))), 1.0, onCap);
    n = mix(0.5, n, smoothstep(0.05, 0.55, facing));
    vec3 col = base * (0.62 + 0.5 * n) * (1.0 + 0.25 * thin);
    gl_FragColor = vec4(min(col, vec3(1.0)), 1.0);
  }
`;

/**
 * The formed cloud's material: opaque, depth writing, both sides drawn (an eye inside sees grey), pulled a hair
 * toward the camera (its foot never flickers against the floor). One per cloud: its uniforms place it.
 */
export function columnMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      center: { value: new THREE.Vector3() },
      radius: { value: 1 },
      height: { value: 1 },
      time: { value: 0 },
      thin: { value: 0 },
      noiseMap: { value: noiseTexture() },
      colTop: { value: TOP.clone() },
      colBottom: { value: BOTTOM.clone() },
    },
    vertexShader: COLUMN_VERTEX,
    fragmentShader: COLUMN_FRAGMENT,
    side: THREE.DoubleSide,
    polygonOffset: true, // a constant nudge only: a slope one would pull edge-on faces in front of the puffs on them
    polygonOffsetFactor: 0,
    polygonOffsetUnits: -2,
  });
}

const PUFF_VERTEX = /* glsl */ `
  attribute vec4 puff; // offset from the cloud's foot (x, y, z) and size (m), as animatePuffs moved it this frame
  attribute vec4 seed; // spin, phase, brightness, fade
  uniform vec3 center;
  uniform float time;
  varying vec2 vUv;
  varying vec3 vWorld;
  varying float vSpin;
  varying float vBright;
  varying float vFade;
  void main() {
    vec3 c0 = center + puff.xyz;
    vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    vec3 w = c0 + (right * position.x + up * position.y) * puff.w;
    vUv = uv;
    vWorld = w;
    vSpin = seed.y * 6.2831 + time * (seed.x - 0.5) * 0.5;
    vBright = seed.z;
    vFade = seed.w;
    gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
  }
`;

const PUFF_FRAGMENT = /* glsl */ `
  uniform mat4 projectionMatrix;
  uniform sampler2D puffMap;
  uniform sampler2D noiseMap;
  uniform float time;
  uniform vec3 center;
  uniform float radius;
  uniform float height;
  uniform float alpha;
  uniform float fringe; // 1: a formed cloud's edge (only outside the column, at most FRINGE_ALPHA); 0: free
  uniform vec3 colTop;
  uniform vec3 colBottom;
  varying vec2 vUv;
  varying vec3 vWorld;
  varying float vSpin;
  varying float vBright;
  varying float vFade;
  ${RAY_CYLINDER}
  void main() {
    float c = cos(vSpin);
    float s = sin(vSpin);
    vec2 p = vUv - 0.5;
    vec4 t = texture2D(puffMap, vec2(c * p.x - s * p.y, s * p.x + c * p.y) + 0.5);
    float a = t.a * alpha * vFade;
    // A puff right by the camera thins out: it would fill the view with one flat grey, its edge cut by the near plane.
    // On the column only the near plane matters (the column is opaque behind it), so there it stays almost to the eye
    // and the column's surface keeps its lumps up close.
    float near = distance(vWorld, cameraPosition);
    float nearFade = smoothstep(${NEAR_FADE[0].toFixed(3)}, ${NEAR_FADE[1].toFixed(3)}, near);
    // At the depth where the eye's ray passes nearest the cloud's axis, the same for every puff: a wall through the
    // smoke cuts it once, not once a puff.
    vec3 rd = normalize(vWorld - cameraPosition);
    float past = max(-dot(cameraPosition.xz - center.xz, rd.xz) / max(dot(rd.xz, rd.xz), 1e-6), ${NEAR_FADE[0].toFixed(3)});
    vec4 side = projectionMatrix * viewMatrix * vec4(cameraPosition + rd * past, 1.0);
    gl_FragDepth = clamp(side.z / side.w * 0.5 + 0.5, 0.0, 1.0);
    if (fringe > 0.5) {
      float miss;
      float enter = rayColumn(cameraPosition, rd, miss);
      if (enter >= 0.0) {
        // On the column: painted on its surface, at its depth, so it never covers what stands in front of the cloud
        // (and never shows a puff's flat edge cutting into the column).
        vec4 clip = projectionMatrix * viewMatrix * vec4(cameraPosition + rd * max(enter - 0.03, 0.0), 1.0);
        gl_FragDepth = clamp(clip.z / clip.w * 0.5 + 0.5, 0.0, 1.0);
        a *= ${SURFACE_ALPHA.toFixed(3)} * smoothstep(0.08, 0.45, near);
      } else {
        a *= nearFade;
        // Off the column: strongest at its edge, gone within a width that billows round the cloud and drifts up, so
        // the edge is a moving, lumpy outline rather than the column's straight one.
        vec2 q = vWorld.xz - center.xz;
        float n = texture2D(noiseMap, vec2(atan(q.y, q.x) / 6.2831853 * 3.0 + time * 0.02, vWorld.y * 0.22 - time * 0.05)).a;
        float w = ${FRINGE_WIDTH.toFixed(3)} * (0.35 + 1.3 * n);
        a *= ${FRINGE_ALPHA.toFixed(3)} * pow(1.0 - smoothstep(0.0, w, miss), 1.6);
      }
    } else {
      a *= nearFade;
    }
    if (a < 0.004) discard;
    float h = clamp((vWorld.y - center.y) / max(height, 0.5), 0.0, 1.0);
    vec3 base = mix(colBottom, colTop, pow(h, 0.7));
    // A ball of smoke lit from above: bright on top, shadowed under, its lumps in its texture.
    float light = mix(0.56, 1.12, smoothstep(0.1, 0.9, vUv.y)) * (0.78 + 0.44 * t.r) * (0.94 + 0.12 * vBright);
    gl_FragColor = vec4(base * light, a);
  }
`;

/**
 * Where a cloud's puffs start (once per cloud size): the side's in rings up the column near its surface, a skirt
 * rolling on the floor, a crown over the top. Each: its kind, angle, distance from the axis, height, size, and four
 * numbers 0..1 (spin, phase, brightness, and its own pace).
 */
export function puffLayout(radius, height) {
  const L = {
    radius, height,
    kind: new Uint8Array(PUFFS), angle: new Float32Array(PUFFS), dist: new Float32Array(PUFFS),
    y: new Float32Array(PUFFS), size: new Float32Array(PUFFS),
    spin: new Float32Array(PUFFS), phase: new Float32Array(PUFFS), bright: new Float32Array(PUFFS), pace: new Float32Array(PUFFS),
  };
  let k = 0;
  const rnd = mulberry(7);
  const put = (kind, a, r, y, size) => {
    L.kind[k] = kind;
    L.angle[k] = a;
    L.dist[k] = r;
    L.y[k] = y;
    L.size[k] = size;
    L.spin[k] = rnd();
    L.phase[k] = rnd();
    L.bright[k] = rnd();
    L.pace[k] = rnd();
    k++;
  };
  const sides = 46;
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2 * 5.0 + rnd() * 0.6;
    const r = radius * (0.78 + 0.32 * rnd()); // some on the very edge, so its outline is lumpy too
    const y = 0.45 + (height - 0.6) * ((i + rnd()) / sides);
    put(SIDE, a, r, y, 1.9 + 1.0 * rnd());
  }
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2 + rnd() * 0.4;
    put(SKIRT, a, radius * (0.9 + 0.18 * rnd()), 0.25 + 0.2 * rnd(), 1.6 + 0.6 * rnd()); // over the column's foot
  }
  while (k < PUFFS) {
    const a = rnd() * Math.PI * 2;
    const r = radius * 1.02 * Math.sqrt(rnd());
    put(CROWN, a, r, height - 0.4 + 0.45 * rnd(), 2.2 + 1.0 * rnd());
  }
  return L;
}

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const fract = (x) => x - Math.floor(x);

/**
 * Every puff's place this frame, at game time `time` (a pure function of it, so a paused replay holds still): into
 * out (PUFFS × [x, y, z, size, fade], from the cloud's foot). bloom 0..1 (out of the canister), rise (m, the whole
 * cloud lifting as it thins), grow (its puffs' scale).
 * - the side's puffs rise round the column at SIDE_RISE and turn with it; each grows as it rises, fades out near the
 *   top and is reborn, fading in, at the foot;
 * - the skirt rolls out and back along the floor; the crown heaves up and down; the whole cloud turns at SWIRL;
 * - every puff breathes (its size) and wanders a little.
 */
export function animatePuffs(L, time, bloom, rise, grow, out) {
  const lo = 0.35;
  const span = Math.max(0.5, L.height - 0.75);
  for (let i = 0; i < PUFFS; i++) {
    const ph = L.phase[i] * Math.PI * 2;
    const pace = L.pace[i] - 0.5;
    let a = L.angle[i];
    let r = L.dist[i];
    let y = L.y[i];
    let size = L.size[i];
    let fade = 1;
    if (L.kind[i] === SIDE) {
      const life = fract((y - lo) / span + (time * SIDE_RISE * (1 + 0.6 * pace)) / span);
      y = lo + life * span;
      fade = smooth(0, 0.12, life) * (1 - smooth(0.82, 1, life));
      size *= 0.86 + 0.26 * life;
      a += time * (SWIRL + 0.08 * pace);
      r *= 1 + 0.05 * Math.sin(time * 0.8 + ph);
    } else if (L.kind[i] === SKIRT) {
      a += time * (SWIRL * 0.6 + 0.1 * pace);
      r *= 1 + 0.08 * Math.sin(time * 0.55 + ph);
      y += 0.05 * Math.sin(time * 0.9 + ph);
    } else {
      a += time * (SWIRL * 0.8 + 0.06 * pace);
      r *= 1 + 0.06 * Math.sin(time * 0.7 + ph * 1.3);
      y += 0.16 * Math.sin(time * 0.5 + ph);
    }
    size *= 1 + 0.08 * Math.sin(time * 1.1 + ph * 2);
    let x = Math.cos(a) * r + 0.1 * Math.sin(time * 0.6 + ph * 1.1);
    let z = Math.sin(a) * r + 0.1 * Math.cos(time * 0.5 + ph * 0.8);
    y += 0.08 * Math.sin(time * 0.45 + ph * 0.5);
    // Blooming: out of the canister, up and out, growing.
    x *= 0.12 + 0.88 * bloom;
    z *= 0.12 + 0.88 * bloom;
    y = (0.18 + 0.12 * y) * (1 - bloom) + y * bloom + rise * (0.6 + L.bright[i]);
    size *= (0.28 + 0.72 * bloom) * grow;
    const o = i * 5;
    out[o] = x;
    out[o + 1] = y;
    out[o + 2] = z;
    out[o + 3] = size;
    out[o + 4] = fade;
  }
  return out;
}

function makePuffGeometry() {
  const g = new THREE.InstancedBufferGeometry();
  const quad = new THREE.PlaneGeometry(1, 1);
  g.index = quad.index;
  g.setAttribute("position", quad.getAttribute("position"));
  g.setAttribute("uv", quad.getAttribute("uv"));
  g.setAttribute("puff", new THREE.InstancedBufferAttribute(new Float32Array(PUFFS * 4), 4).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute("seed", new THREE.InstancedBufferAttribute(new Float32Array(PUFFS * 4), 4).setUsage(THREE.DynamicDrawUsage));
  g.instanceCount = PUFFS;
  quad.dispose();
  return g;
}

function mulberry(a) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A cloud's puffs: one draw call. Placed and timed with set(). */
export class Puffs {
  constructor() {
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        center: { value: new THREE.Vector3() },
        radius: { value: 1 },
        height: { value: 1 },
        time: { value: 0 },
        alpha: { value: 1 },
        fringe: { value: 1 },
        puffMap: { value: puffTexture() },
        noiseMap: { value: noiseTexture() },
        colTop: { value: TOP.clone() },
        colBottom: { value: BOTTOM.clone() },
      },
      vertexShader: PUFF_VERTEX,
      fragmentShader: PUFF_FRAGMENT,
      transparent: true,
      depthWrite: false,
    });
    this.mesh = new THREE.Mesh(undefined, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = 2;
    this.layout = null;
  }

  /** The cloud's size (from the hello): its puffs are laid out for it. */
  setSize(radius, height) {
    this.mesh.geometry?.dispose();
    this.mesh.geometry = makePuffGeometry();
    this.material.uniforms.radius.value = radius;
    this.material.uniforms.height.value = height;
    this.layout = puffLayout(radius, height);
    this.now = new Float32Array(PUFFS * 5); // this frame's places (animatePuffs)
    // Blended, so drawn farthest first: the order to draw them in this frame.
    this.order = Array.from({ length: PUFFS }, (_, i) => i);
    this.far = new Float32Array(PUFFS);
    this.byFar = (a, b) => this.far[b] - this.far[a];
  }

  /** Moves the puffs to game time `time` and writes them in the order to draw them from `eye` (farthest first). */
  place(time, bloom, rise, grow, eye) {
    if (!this.layout) return;
    const now = animatePuffs(this.layout, time, bloom, rise, grow, this.now);
    if (eye) {
      const c = this.material.uniforms.center.value;
      for (let i = 0; i < PUFFS; i++) {
        const o = i * 5;
        this.far[i] = (c.x + now[o] - eye.x) ** 2 + (c.y + now[o + 1] - eye.y) ** 2 + (c.z + now[o + 2] - eye.z) ** 2;
      }
      this.order.sort(this.byFar);
    }
    const puff = this.mesh.geometry.getAttribute("puff");
    const seed = this.mesh.geometry.getAttribute("seed");
    const L = this.layout;
    for (let k = 0; k < PUFFS; k++) {
      const i = this.order[k];
      const o = i * 5;
      puff.array.set([now[o], now[o + 1], now[o + 2], now[o + 3]], k * 4);
      seed.array.set([L.spin[i], L.phase[i], L.bright[i], now[o + 4]], k * 4);
    }
    puff.needsUpdate = seed.needsUpdate = true;
  }

  /**
   * Shows the puffs of a cloud whose foot is at (x, floor, z), at game time `time`: mode "forming" (k 0..1 of its
   * forming time), "formed" (thin 0..1 in its last THIN_TIME), or "remnant" (k 0..1 after it ended).
   */
  set(x, floor, z, time, mode, k, eye = null) {
    const u = this.material.uniforms;
    u.center.value.set(x, floor, z);
    // Only for the renderer's back-to-front order of the clouds' puffs (the shader places them from `center`).
    this.mesh.position.set(x, floor + (u.height.value || 0) / 2, z);
    u.time.value = time;
    let bloom = 1;
    let rise = 0;
    let grow = 1;
    if (mode === "forming") {
      bloom = 1 - (1 - k) ** 2.2;
      // See-through while it blooms, thickening in its last FORM_THICKEN toward the formed cloud it becomes.
      u.alpha.value = 0.14 + 0.24 * bloom + 0.42 * smooth(1 - FORM_THICKEN, 1, k);
      u.fringe.value = 0;
    } else if (mode === "formed") {
      grow = 1 + 0.12 * k;
      rise = 0.2 * k;
      u.alpha.value = 1 - 0.55 * k;
      u.fringe.value = 1;
    } else {
      grow = 1.12 + 0.35 * k;
      rise = 0.2 + 0.5 * k;
      u.alpha.value = 0.36 * (1 - k) ** 1.6;
      u.fringe.value = 0;
    }
    this.place(time, bloom, rise, grow, eye);
    this.mesh.visible = true;
  }

  dispose() {
    this.mesh.geometry?.dispose();
    this.material.dispose();
  }
}

/**
 * The inside of a formed cloud, round a camera in it: an opaque grey that churns, lighter above, the same in every
 * direction (its noise is read in space, not round a circle, so it has no seam) and passing by as the camera walks.
 * `transparent` puts it in the list of the see-through things, where its renderOrder makes it the last: as an opaque one
 * it was drawn before the cloud's own puffs, which then hung before the eye and turned over one another.
 */
export function insideMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      time: { value: 0 },
      noiseMap: { value: noiseTexture() },
      colTop: { value: TOP.clone() },
      colBottom: { value: BOTTOM.clone() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vDir = w.xyz - cameraPosition;
        gl_Position = projectionMatrix * viewMatrix * w;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 colTop;
      uniform vec3 colBottom;
      varying vec3 vDir;
      ${NOISE}
      void main() {
        vec3 d = normalize(vDir);
        float n = 0.65 * smokeDensity(cameraPosition + d * 1.6) + 0.35 * smokeDensity(cameraPosition * 1.7 + d * 4.0);
        vec3 base = mix(colBottom, colTop, 0.5 + 0.3 * d.y);
        gl_FragColor = vec4(base * (0.92 + 0.55 * (n - 0.5)), 1.0);
      }
    `,
    side: THREE.BackSide,
    depthTest: false,
    depthWrite: false,
    transparent: true,
  });
}
