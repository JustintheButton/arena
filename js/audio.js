// Positional sound with the Web Audio API. Every kind of sound is a few short recordings (viewer/sounds, public domain),
// fetched once the context exists; while a kind's have not come, or if they never do, a synthesised voice stands in. If Web
// Audio is missing or fails, every method does nothing and the viewer stays silent.
import { HAND_SOUNDS, RECORDINGS, cutoff, pickOther, recordingNames, roomShare, soundParams } from "./audiomath.js";

const MAX_VOICES = 24;
const VOL_KEY = "arena.audio.volume";
const MUTE_KEY = "arena.audio.muted";
const VOL_DEFAULT = 60;
const MASTER_GLIDE = 0.015; // seconds
const DETUNE = 0.03; // a recording is played up to this share faster or slower
const TAIL_GLIDE = 0.025; // seconds: a player's next shot takes the place of the last one's tail
const ROOM_SECONDS = 0.9;

function el(tag, className, text) {
  const e = document.createElement(tag);
  e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

export function createAudio({ storage, root }) {
  let ctx = null;
  let master = null;
  let limiter = null;
  let meter = null;
  let meterBuf = null;
  let noise = null;
  let room = null; // the way into the shared room, or null
  const recordings = new Map(); // kind -> its decoded recordings, as they come
  const lastPick = {}; // kind -> which of them sounded last
  const shots = new Map(); // player -> the voice of their last shot
  let failed = typeof (window.AudioContext || window.webkitAudioContext) !== "function";
  let voices = 0;
  let volume = loadVolume();
  let muted = storage.getItem(MUTE_KEY) === "1";
  const played = { footstep: 0, landing: 0, gunshot: 0 };
  let last = null;
  const rows = []; // volume sliders that are kept in step

  function loadVolume() {
    const v = parseFloat(storage.getItem(VOL_KEY));
    return Number.isFinite(v) ? clamp(Math.round(v), 0, 100) : VOL_DEFAULT;
  }

  // ---- elements ----
  const button = el("button", "audio-button");
  button.type = "button";
  const speaker = el("span", "audio-icon");
  button.append(speaker);
  const compact = el("input", "audio-compact");
  compact.type = "range";
  compact.min = "0";
  compact.max = "100";
  compact.step = "1";
  compact.setAttribute("aria-label", "Volume");
  const bar = el("div", "audio-bar");
  bar.append(button, compact);
  root.append(bar);

  /** A "Volume" row (label, slider, number) for a settings box; stays in step with the others. */
  function volumeRow() {
    const wrap = el("div", "audio-row");
    const id = `audio-vol-${rows.length}`;
    const label = el("label", "play-settings-label", "Volume");
    label.htmlFor = id;
    const slider = el("input", "play-slider");
    slider.id = id;
    slider.type = "range";
    slider.min = "0";
    slider.max = "100";
    slider.step = "1";
    const readout = el("span", "play-readout");
    wrap.style.display = "contents";
    wrap.append(label, slider, readout);
    slider.addEventListener("input", () => setVolume(Number(slider.value)));
    rows.push({ slider, readout });
    showVolume();
    return wrap;
  }

  function showVolume() {
    for (const r of rows) {
      r.slider.value = String(volume);
      r.readout.textContent = String(volume);
    }
    compact.value = String(volume);
    button.title = muted ? "Sound off (M)" : "Sound on (M)";
    button.setAttribute("aria-label", button.title);
    button.classList.toggle("muted", muted);
    speaker.textContent = muted ? "\u{1F507}" : "\u{1F50A}";
  }

  function applyMaster() {
    if (!master) return;
    const target = muted ? 0 : (volume / 100) ** 2;
    // A short glide: setting the value outright clicks.
    if (ctx.state === "running") master.gain.setTargetAtTime(target, ctx.currentTime, MASTER_GLIDE);
    else master.gain.value = target;
  }

  function setVolume(v) {
    volume = clamp(Math.round(v), 0, 100);
    storage.setItem(VOL_KEY, String(volume));
    applyMaster();
    showVolume();
  }

  function setMuted(m) {
    muted = !!m;
    storage.setItem(MUTE_KEY, muted ? "1" : "0");
    applyMaster();
    showVolume();
  }

  // ---- context ----
  // master -> limiter -> destination. A compressor with a high ratio and a fast attack keeps
  // several loud shots at once from clipping. Where it is unavailable the master goes straight out.
  function connectOutput() {
    try {
      limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -10;
      limiter.knee.value = 0;
      limiter.ratio.value = 20;
      limiter.attack.value = 0.002;
      limiter.release.value = 0.12;
      master.connect(limiter);
      limiter.connect(ctx.destination);
    } catch {
      limiter = null;
      master.disconnect();
      master.connect(ctx.destination);
    }
    try {
      // A side tap before the limiter, for tests that read the level.
      meter = ctx.createAnalyser();
      meter.fftSize = 2048;
      meterBuf = new Float32Array(meter.fftSize);
      master.connect(meter);
    } catch {
      meter = null;
    }
  }

  function peak() {
    if (!meter) return 0;
    meter.getFloatTimeDomainData(meterBuf);
    let max = 0;
    for (const v of meterBuf) max = Math.max(max, Math.abs(v));
    return max;
  }

  function unlock() {
    if (failed) return;
    try {
      if (!ctx) {
        const Ctor = window.AudioContext || window.webkitAudioContext;
        ctx = new Ctor();
        master = ctx.createGain();
        master.gain.value = muted ? 0 : (volume / 100) ** 2;
        connectOutput();
        const len = ctx.sampleRate;
        noise = ctx.createBuffer(1, len, ctx.sampleRate);
        const data = noise.getChannelData(0);
        let seed = 12345;
        for (let i = 0; i < len; i++) {
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
          data[i] = seed / 2147483648 - 1;
        }
        openRoom();
        loadRecordings();
      }
      if (ctx.state === "suspended") ctx.resume().catch(() => {});
    } catch {
      failed = true;
      ctx = null;
    }
  }

  /** A small stone yard all shots share: a few early walls, then a tail that loses its treble first. */
  function openRoom() {
    try {
      const n = Math.floor(ROOM_SECONDS * ctx.sampleRate);
      const ir = ctx.createBuffer(2, n, ctx.sampleRate);
      const from = noise.getChannelData(0);
      const walls = [[0.011, 0.5], [0.017, 0.42], [0.024, 0.34], [0.033, 0.28], [0.047, 0.2]];
      for (let ch = 0; ch < 2; ch++) {
        const d = ir.getChannelData(ch);
        let low = 0;
        let rumble = 0;
        let energy = 0;
        for (let i = 0; i < n; i++) {
          const t = i / ctx.sampleRate;
          const open = 0.12 + 0.5 * Math.exp(-t / 0.12); // how much treble is left
          low += open * (from[(i + ch * 7919) % from.length] - low);
          rumble += 0.02 * (low - rumble);
          d[i] = t < 0.009 ? 0 : (low - rumble) * Math.exp(-t / 0.11) * 0.3;
        }
        for (const [at, size] of walls) d[Math.floor((at + ch * 0.0023) * ctx.sampleRate)] += size * (at > 0.02 ? -1 : 1);
        for (let i = 0; i < n; i++) energy += d[i] * d[i];
        for (let i = 0; i < n; i++) d[i] /= Math.sqrt(energy); // as loud as what goes in
      }
      const conv = ctx.createConvolver();
      conv.normalize = false;
      conv.buffer = ir;
      conv.connect(master);
      room = conv;
    } catch {
      room = null; // dry, then
    }
  }

  function decode(bytes) {
    return new Promise((done, fail) => {
      const p = ctx.decodeAudioData(bytes, done, fail); // old Safari has only the callbacks
      if (p && p.then) p.then(done, fail);
    });
  }

  /** Fetches and decodes the recordings, each on its own: one that fails leaves the others, or the synthesised voice. */
  function loadRecordings() {
    for (const kind of Object.keys(RECORDINGS)) {
      for (const name of recordingNames(kind)) {
        (async () => {
          const res = await fetch(new URL(`../sounds/${name}`, import.meta.url));
          if (!res.ok) return;
          const buffer = await decode(await res.arrayBuffer());
          if (!recordings.has(kind)) recordings.set(kind, []);
          recordings.get(kind).push(buffer);
        })().catch(() => {});
      }
    }
  }

  const gestures = ["pointerdown", "keydown", "click"];
  function onGesture() {
    unlock();
    if (ctx && ctx.state === "running") for (const g of gestures) window.removeEventListener(g, onGesture, true);
  }
  for (const g of gestures) window.addEventListener(g, onGesture, true);

  // The browser can suspend the context later (background tab, device change); wake it on the
  // next sign of life.
  function wake() {
    if (ctx && !failed && ctx.state !== "running" && ctx.state !== "closed") ctx.resume().catch(() => {});
  }
  function onVisible() {
    if (document.visibilityState === "visible") wake();
  }
  const wakers = ["pointerdown", "keydown"];
  for (const g of wakers) window.addEventListener(g, wake, true);
  document.addEventListener("visibilitychange", onVisible);

  function onKey(e) {
    if (e.code !== "KeyM" || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    const t = e.target;
    if (t && (t.tagName === "INPUT" && t.type !== "range" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
    setMuted(!muted);
  }
  window.addEventListener("keydown", onKey);
  button.addEventListener("click", () => {
    setMuted(!muted);
    button.blur(); // a focused button would take Space from the replay keys
  });
  compact.addEventListener("input", () => setVolume(Number(compact.value)));
  showVolume();

  // ---- voices ----
  /**
   * One voice: a node chain from `start(t)` to the master through pan and brightness, with `wet` of it into the room.
   * Returns a function that fades it out early.
   */
  function voice(params, duration, build, wet = 0) {
    const t = ctx.currentTime;
    const out = ctx.createGain();
    out.gain.value = params.gain;
    const tone = ctx.createBiquadFilter();
    tone.type = "lowpass";
    tone.frequency.value = cutoff(params);
    let tail = tone;
    if (ctx.createStereoPanner) {
      const pan = ctx.createStereoPanner();
      pan.pan.value = params.pan;
      tone.connect(pan);
      tail = pan;
    }
    tail.connect(out);
    out.connect(master);
    let send = null;
    if (room && wet > 0) {
      send = ctx.createGain();
      send.gain.value = wet;
      out.connect(send);
      send.connect(room);
    }
    const drop = () => {
      out.disconnect();
      if (send) send.disconnect();
    };
    const stopAt = t + duration + 0.05;
    let pending = 0;
    let counted = false;
    const started = [];
    const finish = () => {
      if (--pending === 0 && counted) {
        voices--;
        drop();
      }
    };
    try {
      build(t, tone, (src, offset = 0) => {
        pending++;
        started.push(src);
        src.onended = finish;
        src.start(t, offset);
        src.stop(stopAt);
      });
    } catch (err) {
      // A voice that did not get built takes no place in the cap.
      for (const src of started) {
        src.onended = null;
        try {
          src.stop();
        } catch {
          // already stopped
        }
      }
      drop();
      throw err;
    }
    if (pending > 0) {
      voices++;
      counted = true;
    } else {
      drop();
    }
    return () => {
      const now = ctx.currentTime;
      out.gain.setTargetAtTime(0, now, TAIL_GLIDE);
      if (now + 6 * TAIL_GLIDE > stopAt) return; // it ends by itself before that
      for (const src of started) src.stop(now + 6 * TAIL_GLIDE);
    };
  }

  /** The voice of one of a kind's recordings, or null when none has come yet. */
  function recorded(kind, params) {
    const all = recordings.get(kind);
    if (!all) return null;
    const { level, steady } = RECORDINGS[kind];
    const k = pickOther(all.length, lastPick[kind], Math.random());
    const rate = steady ? 1 : 1 + DETUNE * (2 * Math.random() - 1);
    const stop = voice({ ...params, gain: params.gain * level }, all[k].duration / rate, (t, dest, start) => {
      const s = ctx.createBufferSource();
      s.buffer = all[k];
      s.playbackRate.value = rate;
      s.connect(dest);
      start(s);
    }, roomShare(kind, params.far));
    lastPick[kind] = k;
    return stop;
  }

  // ---- synthesis: what stands in for a recording ----
  function envelope(g, t, peak, attack, decay) {
    g.gain.value = 0.0001; // still until t, which may be a moment away
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }

  function noiseSource() {
    const s = ctx.createBufferSource();
    s.buffer = noise;
    s.loop = true;
    return s;
  }

  function thump(t, dest, start) {
    return (freq, endFreq, peak, decay) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.setValueAtTime(freq, t);
      o.frequency.exponentialRampToValueAtTime(endFreq, t + decay);
      envelope(g, t, peak, 0.004, decay);
      o.connect(g);
      g.connect(dest);
      start(o);
    };
  }

  function noiseBurst(t, dest, start, { type, freq, q = 0.7, peak, attack, decay }) {
    const offset = Math.random() * 0.5; // each burst plays a different part of the noise
    const s = noiseSource();
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    envelope(g, t, peak, attack, decay);
    s.connect(f);
    f.connect(g);
    g.connect(dest);
    start(s, offset);
  }

  /** A dry click: a very short band of noise. */
  function click(t, dest, start, freq, peak, decay) {
    noiseBurst(t, dest, start, { type: "bandpass", freq: freq * (0.95 + Math.random() * 0.1), q: 2.5, peak, attack: 0.001, decay });
  }

  /** Steel ringing: two tones a little apart from a whole number. */
  function ringing(t, dest, start, freq, peak, decay) {
    for (const [ratio, share] of [[1, 1], [1.53, 0.5]]) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = freq * ratio;
      envelope(g, t, peak * share, 0.002, decay);
      o.connect(g);
      g.connect(dest);
      start(o);
    }
  }

  /** A note: `freq` Hz, or a slide to `to`. */
  function note(t, dest, start, { type = "sine", freq, to = freq, peak, attack = 0.004, decay }) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (to !== freq) o.frequency.exponentialRampToValueAtTime(to, t + attack + decay);
    envelope(g, t, peak, attack, decay);
    o.connect(g);
    g.connect(dest);
    start(o);
  }

  const synth = {
    // A short soft thump, a little different each time.
    footstep(params) {
      const v = 0.85 + Math.random() * 0.3;
      voice(params, 0.14, (t, dest, start) => {
        thump(t, dest, start)(80 * v, 45, 0.9, 0.1);
        noiseBurst(t, dest, start, { type: "lowpass", freq: 260 * v, peak: 0.5, attack: 0.004, decay: 0.07 });
      });
    },
    // Heavier and longer.
    landing(params) {
      const v = 0.9 + Math.random() * 0.2;
      voice(params, 0.3, (t, dest, start) => {
        thump(t, dest, start)(65 * v, 32, 1, 0.2);
        noiseBurst(t, dest, start, { type: "lowpass", freq: 200 * v, peak: 0.8, attack: 0.004, decay: 0.14 });
      });
    },
    // A sharp crack with a short low tail.
    gunshot(params) {
      const v = 0.92 + Math.random() * 0.16;
      return voice(params, 0.4, (t, dest, start) => {
        noiseBurst(t, dest, start, { type: "highpass", freq: 1500 * v, peak: 0.3, attack: 0.001, decay: 0.045 });
        noiseBurst(t, dest, start, { type: "bandpass", freq: 700 * v, q: 0.8, peak: 0.2, attack: 0.002, decay: 0.09 });
        noiseBurst(t, dest, start, { type: "lowpass", freq: 320, peak: 0.25, attack: 0.004, decay: 0.28 });
        thump(t, dest, start)(150 * v, 45, 0.25, 0.18);
      });
    },
    // The sidearm's: shorter and higher, with less behind it.
    sidearm(params) {
      const v = 0.94 + Math.random() * 0.12;
      return voice(params, 0.26, (t, dest, start) => {
        noiseBurst(t, dest, start, { type: "highpass", freq: 2300 * v, peak: 0.26, attack: 0.001, decay: 0.03 });
        noiseBurst(t, dest, start, { type: "bandpass", freq: 1250 * v, q: 0.9, peak: 0.24, attack: 0.001, decay: 0.055 });
        noiseBurst(t, dest, start, { type: "lowpass", freq: 520, peak: 0.14, attack: 0.003, decay: 0.14 });
        thump(t, dest, start)(230 * v, 85, 0.16, 0.08);
      });
    },
    // The player's own hands (audiomath.js HAND_SOUNDS): cloth, clicks and steel.
    switch(params) {
      voice(params, 0.16, (t, dest, start) => {
        noiseBurst(t, dest, start, { type: "bandpass", freq: 1500, q: 0.6, peak: 0.5, attack: 0.03, decay: 0.1 });
      });
    },
    rack(params) {
      voice(params, 0.2, (t, dest, start) => {
        click(t, dest, start, 1700, 0.55, 0.022);
        click(t + 0.045, dest, start, 980, 0.8, 0.045);
        thump(t + 0.045, dest, start)(210, 110, 0.35, 0.06);
      });
    },
    slide(params) {
      voice(params, 0.14, (t, dest, start) => {
        click(t, dest, start, 2500, 0.5, 0.018);
        click(t + 0.03, dest, start, 1650, 0.75, 0.03);
      });
    },
    blade(params) { // steel out of its sheath
      voice(params, 0.3, (t, dest, start) => {
        noiseBurst(t, dest, start, { type: "bandpass", freq: 5200, q: 5, peak: 0.6, attack: 0.05, decay: 0.14 });
        ringing(t + 0.05, dest, start, 3900, 0.1, 0.2);
      });
    },
    magout(params) {
      voice(params, 0.14, (t, dest, start) => {
        click(t, dest, start, 1300, 0.6, 0.02);
        noiseBurst(t + 0.02, dest, start, { type: "bandpass", freq: 900, q: 1.2, peak: 0.35, attack: 0.02, decay: 0.07 });
      });
    },
    magin(params) {
      voice(params, 0.18, (t, dest, start) => {
        click(t, dest, start, 850, 0.9, 0.035);
        click(t + 0.03, dest, start, 1900, 0.5, 0.02);
        thump(t, dest, start)(170, 80, 0.5, 0.07);
      });
    },
    swing(params) { // the air
      const v = 0.9 + Math.random() * 0.25;
      voice(params, 0.2, (t, dest, start) => {
        noiseBurst(t, dest, start, { type: "bandpass", freq: 1100 * v, q: 1.6, peak: 0.9, attack: 0.035, decay: 0.12 });
        noiseBurst(t, dest, start, { type: "bandpass", freq: 2600 * v, q: 2.2, peak: 0.3, attack: 0.02, decay: 0.08 });
      });
    },
    cut(params) { // it met somebody
      voice(params, 0.2, (t, dest, start) => {
        noiseBurst(t, dest, start, { type: "lowpass", freq: 900, peak: 0.8, attack: 0.002, decay: 0.07 });
        thump(t, dest, start)(140, 55, 0.7, 0.11);
      });
    },
    scrape(params) { // it met a wall
      voice(params, 0.22, (t, dest, start) => {
        click(t, dest, start, 3100, 0.7, 0.02);
        ringing(t, dest, start, 2750, 0.22, 0.14);
      });
    },
    // The device (devicesound.js). Planting is keys being pressed, defusing is tools: a side is told by its sound alone.
    plantstart(params) { // set down and switched on
      voice(params, 0.42, (t, dest, start) => {
        thump(t, dest, start)(150, 60, 0.8, 0.12);
        click(t + 0.02, dest, start, 1500, 0.7, 0.03);
        note(t + 0.12, dest, start, { type: "triangle", freq: 740, peak: 0.4, decay: 0.09 });
        note(t + 0.24, dest, start, { type: "triangle", freq: 1110, peak: 0.4, decay: 0.12 });
      });
    },
    planting(params) { // a key of its pad
      const key = [932, 1047, 1175, 1319][Math.floor(Math.random() * 4)];
      voice(params, 0.13, (t, dest, start) => {
        click(t, dest, start, 2100, 1.0, 0.018);
        note(t + 0.008, dest, start, { type: "triangle", freq: key, peak: 0.6, decay: 0.08 });
      });
    },
    planted(params) { // three rising notes over a low one: everybody hears it
      voice(params, 1.1, (t, dest, start) => {
        thump(t, dest, start)(110, 42, 0.9, 0.35);
        [587, 880, 1175].forEach((freq, k) => {
          const last = k === 2;
          note(t + 0.11 * k, dest, start, { type: "triangle", freq, peak: 0.42, decay: last ? 0.65 : 0.12 });
          note(t + 0.11 * k, dest, start, { freq: freq * 2, peak: 0.12, decay: last ? 0.5 : 0.1 });
        });
      });
    },
    beep(params) {
      voice(params, 0.12, (t, dest, start) => {
        note(t, dest, start, { freq: 1480, peak: 0.6, attack: 0.002, decay: 0.09 });
        note(t, dest, start, { freq: 2960, peak: 0.14, attack: 0.002, decay: 0.05 });
      });
    },
    beeplast(params) { // the last quarter of the fuse
      voice(params, 0.1, (t, dest, start) => {
        note(t, dest, start, { freq: 1976, peak: 0.6, attack: 0.002, decay: 0.07 });
        note(t, dest, start, { freq: 3952, peak: 0.16, attack: 0.002, decay: 0.04 });
      });
    },
    defusestart(params) { // the lid off and the tool spinning up: nothing else in the game sounds like it
      voice(params, 0.5, (t, dest, start) => {
        click(t, dest, start, 2700, 1.8, 0.03);
        thump(t, dest, start)(190, 90, 0.5, 0.07);
        ringing(t + 0.01, dest, start, 2300, 0.32, 0.2);
        note(t + 0.08, dest, start, { type: "sawtooth", freq: 170, to: 620, peak: 0.42, attack: 0.05, decay: 0.32 });
        noiseBurst(t + 0.08, dest, start, { type: "bandpass", freq: 3400, q: 2, peak: 0.7, attack: 0.08, decay: 0.26 });
      });
    },
    defusing(params) { // the ratchet: three quick teeth
      const v = 0.92 + Math.random() * 0.16;
      voice(params, 0.2, (t, dest, start) => {
        for (let k = 0; k < 3; k++) click(t + 0.045 * k, dest, start, (1900 + 260 * k) * v, 1.7, 0.022);
        note(t, dest, start, { type: "sawtooth", freq: 300 * v, to: 380 * v, peak: 0.28, attack: 0.02, decay: 0.13 });
      });
    },
    defusehalf(params) { // half of it stays done
      voice(params, 0.3, (t, dest, start) => {
        note(t, dest, start, { type: "triangle", freq: 988, peak: 0.6, decay: 0.08 });
        note(t + 0.09, dest, start, { type: "triangle", freq: 1319, peak: 0.6, decay: 0.15 });
      });
    },
    defused(params) { // it runs down, then a settled chord
      voice(params, 1.2, (t, dest, start) => {
        note(t, dest, start, { type: "sawtooth", freq: 620, to: 70, peak: 0.16, attack: 0.01, decay: 0.38 });
        for (const freq of [523, 784, 1047]) note(t + 0.3, dest, start, { type: "triangle", freq, peak: 0.26, attack: 0.012, decay: 0.75 });
      });
    },
    blast(params) {
      voice(params, 2.2, (t, dest, start) => {
        noiseBurst(t, dest, start, { type: "highpass", freq: 1200, peak: 0.35, attack: 0.001, decay: 0.12 });
        noiseBurst(t, dest, start, { type: "lowpass", freq: 700, peak: 0.7, attack: 0.004, decay: 0.7 });
        noiseBurst(t + 0.05, dest, start, { type: "lowpass", freq: 190, peak: 0.8, attack: 0.03, decay: 1.9 });
        thump(t, dest, start)(95, 26, 1, 0.9);
      });
    },
  };

  /**
   * Plays one sound for a listener ({pos, yaw, topDown}); `own` is true for the listener's own
   * sounds; `as` another voice for the same sound (a sidearm's "gunshot" is a "sidearm"). Does nothing when muted, out
   * of range, over the voice cap, or when audio is unavailable.
   */
  function play(sound, listener, own = false, as = sound.kind) {
    if (failed || !ctx || ctx.state !== "running" || muted || volume === 0) return;
    const fn = synth[sound.kind];
    if (!fn || voices >= MAX_VOICES) return;
    const params = soundParams(listener, sound, { own });
    if (!params) return;
    start(synth[as] ? as : sound.kind, params, own, sound.source);
  }

  /** One of the player's own hands' sounds (audiomath.js HAND_SOUNDS). The caller plays nobody else's. */
  function hands(kind) {
    if (failed || !ctx || ctx.state !== "running" || muted || volume === 0 || voices >= MAX_VOICES) return;
    if (HAND_SOUNDS[kind] === undefined) return;
    start(kind, { gain: HAND_SOUNDS[kind], pan: 0, brightness: 1 }, true);
  }

  function start(kind, params, own, source = -1) {
    try {
      const stop = recorded(kind, params) || synth[kind](params);
      if (source >= 0 && (kind === "gunshot" || kind === "sidearm")) {
        // Ten shots a second: the new one takes the place of the last one's tail, and the room keeps what it was given.
        if (shots.has(source)) shots.get(source)();
        shots.set(source, stop);
      }
    } catch {
      return;
    }
    played[kind] = (played[kind] ?? 0) + 1;
    last = { kind, gain: params.gain, pan: params.pan, brightness: params.brightness, own };
  }

  /** Test hook: one sound at full gain, centred, as bright as it gets (the loudest case). */
  function probe(kind) {
    if (failed || !ctx || ctx.state !== "running" || !synth[kind] || voices >= MAX_VOICES) return;
    start(kind, { gain: 1, pan: 0, brightness: 1 }, false);
  }

  return {
    unlock,
    play,
    hands,
    setMuted,
    toggleMute: () => setMuted(!muted),
    setVolume,
    volumeRow,
    hook: {
      get played() { return { ...played }; },
      get last() { return last; },
      state: () => ({ context: failed ? "unavailable" : ctx ? ctx.state : "none", muted, volume, voices, limiter: !!limiter, room: !!room, recorded: [...recordings.values()].reduce((n, r) => n + r.length, 0) }),
      probe,
      peak,
    },
    dispose() {
      window.removeEventListener("keydown", onKey);
      for (const g of gestures) window.removeEventListener(g, onGesture, true);
      for (const g of wakers) window.removeEventListener(g, wake, true);
      document.removeEventListener("visibilitychange", onVisible);
      bar.remove();
      if (ctx) ctx.close().catch(() => {});
    },
  };
}
