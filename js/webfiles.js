// What the game in the page is made of, beside js/: built by scripts/build_web.py into game/. Shared by the start page,
// which fetches them ahead, and by the worker that runs them.
const at = (name) => new URL(`../game/${name}`, import.meta.url).href;

/** The files, with their sizes for the loading line; the sizes are the build's (game/files.json). */
export async function fileList() {
  const r = await fetch(at("files.json"));
  if (!r.ok) throw new Error(`game/files.json: ${r.status}`);
  return (await r.json()).map((f) => ({ ...f, url: at(f.name) }));
}

/** The games and their maps, in the order the start page shows them (python/arena/web.py FORMATS). */
export const MAPS = { "3v3": ["dual01", "dual02", "dual03"], "1v1": ["arena01", "site02", "site03"] };
