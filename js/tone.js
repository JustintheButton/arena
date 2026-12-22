// Which of the stone world's two tones (stoneworld.js TONES) this browser draws: picked in the settings or with
// ?tone=dusk, on the landing page or in a match, and kept for the next one. Pure: the caller passes the storage.

const TONES = ["dusk", "silver"]; // the first is the default (the owner's pick, 22 Dec, lit brighter for him)
const KEY = "arena.world.tone";

export function toneOf(search, storage) {
  const asked = new URLSearchParams(search).get("tone");
  if (TONES.includes(asked)) {
    keepTone(storage, asked);
    return asked;
  }
  const kept = storage.getItem(KEY);
  return TONES.includes(kept) ? kept : TONES[0];
}

export function keepTone(storage, tone) {
  storage.setItem(KEY, tone);
}
