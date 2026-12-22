// Sends the matches played in the page to whoever hosts it (scripts/collect/Code.gs), for players who agreed to it on the
// start page: the recording and a few facts, under this browser's random number. Where to is the build's
// (game/collect.json, scripts/build_web.py --collect); a page built without it asks nothing and sends nothing.
const TRIES = 3;
const PAUSE = 4000; // ms before trying again

/** Where the matches go and the bot they are played against: {url, bot}, or null. */
export async function collectAt(get = fetch) {
  try {
    const r = await get(new URL("../game/collect.json", import.meta.url));
    const said = r.ok ? await r.json() : {};
    return typeof said.url === "string" && said.url !== "" ? said : null;
  } catch {
    return null;
  }
}

/** One message to it: its answer, or null. Text, so the browser sends it without asking the other side first. */
export async function tell(url, msg, get = fetch) {
  try {
    const r = await get(url, { method: "POST", body: JSON.stringify(msg) });
    const said = r.ok ? await r.json() : null;
    return said && said.error === undefined ? said : null;
  } catch {
    return null;
  }
}

/**
 * Takes a match's recording after each of its rounds (each holds the ones before) and sends the newest, one at a time, so
 * that a match somebody walks out of is kept up to its last whole round. about: what the page knows of the match.
 */
export function createCollector({ url, player, about, match = newId(), get = fetch, wait = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  let next = null;
  let sending = null;
  async function send() {
    for (let tries = 0; next !== null && tries < TRIES;) {
      const sent = next;
      const { npz, ...facts } = sent;
      if (await tell(url, { t: "match", player, match, about: { ...about, ...facts }, npz }, get)) {
        if (next === sent) next = null;
        tries = 0;
      } else if (++tries < TRIES) await wait(PAUSE);
    }
  }
  return {
    take(record) {
      next = record;
      sending ??= send().finally(() => { sending = null; });
      return sending;
    },
    /** Once nothing is on its way any more. */
    done: () => sending ?? Promise.resolve(),
  };
}

function newId() {
  return [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, "0")).join("");
}
