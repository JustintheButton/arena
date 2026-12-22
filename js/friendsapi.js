// What the landing page and the match page of the friends server share: this browser's random player number, what it plays
// with, the link's code, and the calls (python/arena/server/friends.py). Nothing here says who the player is.

const PLAYER_KEY = "arena.friends.player";
const DEVICE_KEY = "arena.friends.device";
const AGREED_KEY = "arena.friends.agreed";
const CODE_KEY = "arena.friends.code";

/** The server's root for a page's path: "/m/<match>/" and "/" both give "/" (or the folder the server is under). */
export function rootOf(pathname) {
  return pathname.replace(/m\/[^/]+\/[^/]*$/, "").replace(/[^/]*$/, "");
}

/** The player's number: 32 hex digits the browser makes up once. */
export function playerNumber(storage, random = (n) => crypto.getRandomValues(new Uint8Array(n))) {
  const kept = storage.getItem(PLAYER_KEY);
  if (/^[0-9a-f]{32}$/.test(kept ?? "")) return kept;
  const made = [...random(16)].map((b) => b.toString(16).padStart(2, "0")).join("");
  storage.setItem(PLAYER_KEY, made);
  return made;
}

export function choices(storage) {
  return {
    device: storage.getItem(DEVICE_KEY),
    agreed: storage.getItem(AGREED_KEY) === "1",
    code: storage.getItem(CODE_KEY) ?? "",
  };
}

export function keepChoices(storage, { device, agreed, code }) {
  if (device !== undefined) storage.setItem(DEVICE_KEY, device);
  if (agreed !== undefined) storage.setItem(AGREED_KEY, agreed ? "1" : "0");
  if (code !== undefined) storage.setItem(CODE_KEY, code);
}

const UNREACHED = "The game can't be reached. Check your connection, then try again.";

/** Asks the server: {ok, ...its answer}, or {ok: false, error} with words for the player. */
export async function ask(root, path, body) {
  try {
    const r = await fetch(`${root}api/${path}`, body === undefined ? {} : {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const said = await r.json().catch(() => ({}));
    return r.ok ? { ok: true, ...said } : { ok: false, error: said.error ?? UNREACHED };
  } catch {
    return { ok: false, error: UNREACHED };
  }
}

/** Starts a match with the kept choices: {url} of its page, or {error}. */
export async function startMatch(root, storage) {
  const { device, agreed, code } = choices(storage);
  const said = await ask(root, "start", { k: code, player: playerNumber(storage), device, agreed });
  return said.ok ? { url: `${root}m/${said.match}/?play=0&friends=1` } : { error: said.error };
}

/** What Play still needs, in words, or null. form: with the choice of device; agreed: the box about recording. */
export function missing(form, agreed) {
  const device = form.elements.device.value !== "";
  if (device && agreed.checked) return null;
  if (agreed.checked) return "Choose mouse or trackpad first.";
  return device ? "Tick the box about recording first." : "Choose mouse or trackpad and tick the box about recording first.";
}

/** What the player is told once their matches are deleted. */
export function deletedWords(count) {
  return count === 0 ? "There are no matches of yours here." : `Deleted ${count === 1 ? "1 match" : `${count} matches`}.`;
}
