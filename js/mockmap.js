// The arena01 map used by the mock feed. Pure data.

export const MOCK_MAP = {
  name: "arena01",
  bounds: { min: [-15, 0, -15], max: [15, 4, 15] },
  boxes: [
    { min: [-16, 0, -16], max: [-15, 4, 16] },
    { min: [15, 0, -16], max: [16, 4, 16] },
    { min: [-16, 0, -16], max: [16, 4, -15] },
    { min: [-16, 0, 15], max: [16, 4, 16] },
    { min: [-3, 0, -1.5], max: [3, 3, 1.5] },
    { min: [-10, 0, 8], max: [-2, 3, 8.5] },
    { min: [2, 0, 8], max: [10, 3, 8.5] },
    { min: [-12.5, 0, 2], max: [-11.5, 2.5, 3] },
    { min: [11, 0, 4], max: [12.2, 2.5, 5.2] },
    { min: [-9, 0, 3], max: [-7, 1, 3.6] },
    { min: [6.5, 0, 5], max: [8.5, 1, 5.6] },
    { min: [6, 0, 1], max: [8, 0.5, 2.5] },
    { min: [2, 0, -8.5], max: [10, 3, -8] },
    { min: [-10, 0, -8.5], max: [-2, 3, -8] },
    { min: [11.5, 0, -3], max: [12.5, 2.5, -2] },
    { min: [-12.2, 0, -5.2], max: [-11, 2.5, -4] },
    { min: [7, 0, -3.6], max: [9, 1, -3] },
    { min: [-8.5, 0, -5.6], max: [-6.5, 1, -5] },
    { min: [-8, 0, -2.5], max: [-6, 0.5, -1] },
  ],
  // Spawn points: team 0 at z = +12.5 facing -Z (yaw 0), team 1 at z = -12.5 facing +Z (yaw pi).
  spawns: [
    [{ pos: [-2, 0, 12.5], yaw: 0 }, { pos: [2, 0, 12.5], yaw: 0 }],
    [{ pos: [2, 0, -12.5], yaw: Math.PI }, { pos: [-2, 0, -12.5], yaw: Math.PI }],
  ],
  // Waypoints as [x, z], written for team 0. Team 1 walks the same routes with x and z negated.
  routes: {
    left: [[-2, 12.5], [-13.75, 11], [-13.75, -11], [-2, -12.5]],
    mid: [[0, 11], [0, 6.5], [-4.75, 4], [-4.75, -4], [0, -6.5], [0, -11]],
    right: [[2, 12.5], [13.75, 11], [13.75, -11], [2, -12.5]],
  },
};

// The objective mock plays on the same boxes with a site added: an 8 x 4.5 m floor rectangle in the north-east
// corner, clear of every box, as [x, z] corners (the server's map.site). As on the real site maps, the attackers
// start at spawns[0] (south) and the defenders at spawns[1] (north), whichever team attacks.
export const MOCK_SITE = { min: [4, -14], max: [12, -9.5] };

// The two-site objective mock (?mock=objective2) adds a second site: MOCK_SITE mirrored east to west (x to -x), also
// clear of every box. Site 0 is the north-east one, site 1 the north-west one (the server's map.sites, in order).
export const MOCK_SITES = [MOCK_SITE, { min: [-12, -14], max: [-4, -9.5] }];
