// WebSocket client for the live feed: connects, parses JSON, reconnects every second.

const RETRY_MS = 1000;

const TAKEN_OVER = 4001; // the friends server's close code: the match is open in another page now

/** The feed URL: ws beside the page (/ws, or /m/<match>/ws for a friends match), with ?play=<slot> when the page has it. */
export function liveUrl(location) {
  const scheme = location.protocol === "https:" ? "wss:" : "ws:";
  const play = new URLSearchParams(location.search).get("play");
  const query = play !== null && /^\d+$/.test(play) ? `?play=${play}` : "";
  const folder = (location.pathname ?? "/").replace(/[^/]*$/, "");
  return `${scheme}//${location.host}${folder}ws${query}`;
}

/**
 * Connects to `url` and keeps reconnecting every second while the connection is down.
 * @param {string} url
 * @param {object} handlers
 * @param {(msg: any) => void} handlers.onMessage called with each parsed message
 * @param {(text: string, err: Error) => void} handlers.onBadMessage called when a frame is not JSON
 * @param {(state: "connecting" | "open" | "closed" | "taken") => void} handlers.onState "taken": another
 *   page has the match now, and this one does not connect again
 * @returns {(() => void) & {send: (msg: object) => void}} stops the client; its `send` writes a
 *   message object as JSON and does nothing while the connection is not open
 */
export function connectLive(url, { onMessage, onBadMessage, onState }) {
  let ws = null;
  let retry = null;
  let stopped = false;

  function open() {
    retry = null;
    onState("connecting");
    ws = new WebSocket(url);
    ws.onopen = () => onState("open");
    ws.onmessage = (e) => {
      if (typeof e.data !== "string") return;
      let msg;
      try {
        msg = JSON.parse(e.data);
      } catch (err) {
        onBadMessage(e.data, err);
        return;
      }
      onMessage(msg);
    };
    ws.onclose = (e) => {
      ws = null;
      if (stopped) return;
      if (e.code === TAKEN_OVER) {
        stopped = true;
        onState("taken");
        return;
      }
      onState("closed");
      retry = setTimeout(open, RETRY_MS);
    };
  }

  open();
  const stop = () => {
    stopped = true;
    if (retry !== null) clearTimeout(retry);
    if (ws) ws.close();
  };
  stop.send = (msg) => {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  };
  return stop;
}
