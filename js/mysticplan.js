// Where MYSTIC's walls are and what they face, read from the hello's map: the walls (the boxes as tall as the bounds),
// open floor, the stretches of wall that face it and the walls' free corners. mystic.js and mysticdetail.js place the
// decor by these, so nothing is drawn where the game has floor to walk on.

const EPS = 1e-6;

/** Whether a box lies outside the bounds (an outer wall). */
export function isOuter(box, bounds) {
  return box.max[0] <= bounds.min[0] + EPS || box.min[0] >= bounds.max[0] - EPS ||
    box.max[2] <= bounds.min[2] + EPS || box.min[2] >= bounds.max[2] - EPS;
}

/** The walls: the boxes as tall as the bounds, the outer ones too unless `inner`. */
export function walls(map, { inner = true } = {}) {
  const top = map.bounds.max[1];
  return map.boxes.filter((b) => b.max[1] >= top - EPS && !(inner && isOuter(b, map.bounds)));
}

/** The game's inner walls: the boxes as tall as the bounds, outer walls left out. */
export function innerWalls(map) {
  return walls(map);
}

/** Whether a floor point (x, z) is open: inside the bounds and in no box. */
export function openAt(map, x, z) {
  const { min, max } = map.bounds;
  if (!(x > min[0] && x < max[0] && z > min[2] && z < max[2])) return false;
  return !map.boxes.some((b) => x > b.min[0] && x < b.max[0] && z > b.min[2] && z < b.max[2]);
}

/**
 * The stretches of wall that face open floor, each at least `minRun` long: { box, start [x, z] (the stretch's first
 * point on the face), dir [x, z] (along the face), normal [x, z] (out of it), length, fromCorner and toCorner (whether
 * each end is the box's own corner; an end that is not stops where something stands against the face) }. A stretch is
 * found by testing the floor `out` metres in front of the face every `step` metres.
 */
export function wallFaces(map, { minRun = 6, step = 0.5, out = 0.3, inner = true } = {}) {
  const runs = [];
  for (const b of walls(map, { inner })) {
    const sides = [
      { start: [b.max[0], b.min[2]], dir: [0, 1], normal: [1, 0], length: b.max[2] - b.min[2] },
      { start: [b.min[0], b.max[2]], dir: [0, -1], normal: [-1, 0], length: b.max[2] - b.min[2] },
      { start: [b.max[0], b.max[2]], dir: [-1, 0], normal: [0, 1], length: b.max[0] - b.min[0] },
      { start: [b.min[0], b.min[2]], dir: [1, 0], normal: [0, -1], length: b.max[0] - b.min[0] },
    ];
    for (const s of sides) {
      let from = null;
      const close = (to) => {
        if (from !== null && to - from >= minRun) {
          runs.push({
            box: b,
            start: [s.start[0] + s.dir[0] * from, s.start[1] + s.dir[1] * from],
            dir: s.dir,
            normal: s.normal,
            length: to - from,
            fromCorner: from < EPS,
            toCorner: to > s.length - EPS,
          });
        }
        from = null;
      };
      for (let t = step / 2; t < s.length; t += step) {
        const x = s.start[0] + s.dir[0] * t + s.normal[0] * out;
        const z = s.start[1] + s.dir[1] * t + s.normal[1] * out;
        if (openAt(map, x, z)) from ??= Math.max(0, t - step / 2);
        else close(t - step / 2);
      }
      close(s.length);
    }
  }
  return runs;
}

/** The inner walls' stretches facing open floor, at least 6 m long (where lanterns and banners hang). */
export function openFaces(map, step = 0.5, out = 0.3) {
  return wallFaces(map, { step, out });
}

/**
 * The inner walls' free corners: { box, x, z, sx, sz }, (sx, sz) the diagonal out of the corner, where the floor is
 * open past both faces and round the corner.
 */
export function freeCorners(map, out = 0.3) {
  const corners = [];
  for (const b of innerWalls(map)) {
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const x = sx > 0 ? b.max[0] : b.min[0];
        const z = sz > 0 ? b.max[2] : b.min[2];
        if (openAt(map, x + sx * out, z + sz * out) && openAt(map, x + sx * out, z - sz * out) && openAt(map, x - sx * out, z + sz * out)) {
          corners.push({ box: b, x, z, sx, sz });
        }
      }
    }
  }
  return corners;
}
