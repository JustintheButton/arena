// Runs a match inside the page (python/arena/web.py, in Pyodide): the clock, 64 ticks a second, and the messages, the same
// ones a server would send. {start} begins it; a string is a message from the player's page.
import { fileList } from "./webfiles.js";

const RATE = 64;
const MOST = 8; // ticks in one go; a computer that has fallen further behind drops the rest
let page = null;

/** The files, reporting how much of them has come. */
async function load() {
  const files = await fileList();
  const total = files.reduce((sum, f) => sum + f.size, 0);
  let had = 0;
  const out = {};
  await Promise.all(files.map(async (f) => {
    const r = await fetch(f.url);
    if (!r.ok) throw new Error(`${f.name}: ${r.status}`);
    const reader = r.body.getReader();
    const parts = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      had += value.length;
      postMessage({ progress: Math.min(1, had / total) });
    }
    out[f.name] = await new Blob(parts).arrayBuffer();
  }));
  return { files, data: out };
}

async function start({ kind, map, seed }) {
  const { files, data } = await load();
  postMessage({ progress: 1 });
  const url = (name) => files.find((f) => f.name.endsWith(name)).url;
  const { loadPyodide } = await import(url("pyodide.mjs"));
  const py = await loadPyodide({ indexURL: url("pyodide.mjs").replace(/[^/]*$/, "") });
  const wheel = files.find((f) => f.name.endsWith(".whl"));
  py.unpackArchive(data[wheel.name], "wheel");
  py.unpackArchive(data["arena.zip"], "zip", { extractDir: "/arena" });
  py.FS.writeFile("/arena/bot.npz", new Uint8Array(data["bot.npz"]));
  py.runPython("import os, sys\nos.environ['ARENA_DATA_DIR'] = '/arena/data'\nsys.path.insert(0, '/arena/python')");
  page = py.pyimport("arena.web").Page(kind, map, seed, "/arena/bot.npz");
  postMessage({ text: page.open() });
  let begun = performance.now();
  let done = 0;
  const pump = () => {
    const due = Math.floor(((performance.now() - begun) * RATE) / 1000) - done;
    if (due > 0) {
      done += due;
      const t = performance.now();
      const text = page.ticks(Math.min(due, MOST));
      const record = page.record(); // before the text: the page stops this worker at the match's end
      if (record) postMessage({ record });
      if (text) postMessage({ text, took: performance.now() - t, ticks: Math.min(due, MOST) });
    }
    setTimeout(pump, Math.max(1, begun + ((done + 1) * 1000) / RATE - performance.now()));
  };
  pump();
}

onmessage = ({ data }) => {
  if (typeof data === "string") page?.receive(data);
  else if (data.start) start(data.start).catch((err) => postMessage({ failed: String(err?.message ?? err) }));
};
