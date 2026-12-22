"use strict";
// The neutral page's event stream (phone pairing step 3, config phonePages): EventSource cannot send a header, and a
// token never goes in a URL, so the page reads the same /api/events stream over fetch (shim.js net(), Bearer) and
// hands it on as an EventSource-like object: addEventListener(name, fn), onerror, close(). Same event names and
// "open" as EventSource; after a drop it calls onerror and, unless closed, tries again RETRY_MS later (as EventSource
// does). A plain script in the phone page (globalThis.CRSse), required by the tests.
{
const RETRY_MS = 3000;

// One parser per stream: feed(text) → the complete events in it ({ type, data }), keeping a partial block for the next
// feed. "event:" names it (default "message"), "data:" lines join with "\n", ":" lines are comments, a blank line ends it.
function parser() {
  let buf = "", type = "", data = [];
  return function feed(text) {
    buf += String(text).replace(/\r\n?/g, "\n");
    const out = [];
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      if (line === "") {
        if (data.length) out.push({ type: type || "message", data: data.join("\n") });
        type = ""; data = [];
        continue;
      }
      if (line[0] === ":") continue;
      const at = line.indexOf(":");
      const field = at < 0 ? line : line.slice(0, at);
      let value = at < 0 ? "" : line.slice(at + 1);
      if (value[0] === " ") value = value.slice(1);
      if (field === "event") type = value;
      else if (field === "data") data.push(value);
    }
    return out;
  };
}

// start(signal) → Promise<Response> (the fetch, with its token). → the EventSource-like object.
function open(start, { retryMs = RETRY_MS, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  const fns = {};
  let closed = false, ac = null, timer = null;
  const fire = (type, e) => { (fns[type] || []).slice().forEach((fn) => { try { fn(e); } catch { /* one listener never stops the rest */ } }); };
  const es = {
    onerror: null,
    addEventListener(type, fn) { (fns[type] = fns[type] || []).push(fn); },
    removeEventListener(type, fn) { fns[type] = (fns[type] || []).filter((f) => f !== fn); },
    close() { closed = true; if (timer) { clearTimer(timer); timer = null; } if (ac) { try { ac.abort(); } catch { /* gone */ } ac = null; } },
  };
  const fail = () => {
    if (closed) return;
    try { if (typeof es.onerror === "function") es.onerror({ type: "error" }); } catch { /* the retry still runs */ }
    if (!closed && !timer) timer = setTimer(() => { timer = null; run(); }, retryMs);
  };
  async function run() {
    if (closed) return;
    ac = typeof AbortController === "function" ? new AbortController() : null;
    try {
      const r = await start(ac ? ac.signal : undefined);
      if (closed) return;
      if (!r || !r.ok || !r.body || typeof r.body.getReader !== "function") { fail(); return; }
      fire("open", { type: "open" });
      const reader = r.body.getReader(), dec = new TextDecoder(), feed = parser();
      for (;;) {
        const { done, value } = await reader.read();
        if (closed) return;
        if (done) break;
        for (const ev of feed(dec.decode(value, { stream: true }))) fire(ev.type, { type: ev.type, data: ev.data });
      }
      fail();
    } catch { fail(); }
  }
  run();
  return es;
}

const api = { parser, open, RETRY_MS };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRSse = api;
}
