"use strict";
// The ONLY code in Control Room that talks to a Chrome DevTools port (SPEC "Browser live view"). 🚨 A DevTools port can
// drive a signed-in browser (a business site, banks), so this module can do exactly three things:
//  - read two HTTP endpoints, /json/version (is it answering) and /json/list (its page targets),
//  - screencast one page target: Page.startScreencast, Page.screencastFrameAck, Page.stopScreencast, and
//  - The user's clicks and keys (Input.dispatchMouseEvent, Input.dispatchKeyEvent, Input.insertText), through `input` only,
//    which browsers.js calls only while the browser's entry says it waits on the user (SPEC "Browser live view › Waiting
//    on you").
// Every CDP message goes out through `send` (calls `allowed` first) or `input` (calls `allowedInput` first), each
// throwing on any other method; every HTTP read goes through `getJson`, which refuses any other path. Always 127.0.0.1, from main (never the renderer), so no
// --remote-allow-origins is passed or needed. Nothing here writes a file or logs a frame, a URL or page text.
// test/browsers.test.js scans this file and browsers.js for any other method name.

const http = require("http");
const { validTarget, isPort } = require("../lib/browsers");

const HOST = "127.0.0.1";
const METHODS = Object.freeze(["Page.startScreencast", "Page.screencastFrameAck", "Page.stopScreencast"]);
const INPUT_METHODS = Object.freeze(["Input.dispatchMouseEvent", "Input.dispatchKeyEvent", "Input.insertText"]);
const PATHS = Object.freeze(["/json/version", "/json/list"]);
const HTTP_MS = 1500, MAX_JSON = 1 << 20, READY_MS = 3000;

// The allowlist. Throws on anything else: no Runtime, Network, Storage, cookies or navigation, ever; Input only below.
function allowed(method) {
  if (!METHODS.includes(method)) throw new Error(`CDP method not allowed: ${String(method).slice(0, 60)}`);
  return method;
}
// The user's clicks and keys: the three Input methods, nothing else.
function allowedInput(method) {
  if (!INPUT_METHODS.includes(method)) throw new Error(`CDP method not allowed: ${String(method).slice(0, 60)}`);
  return method;
}

// GET one of the two read-only endpoints on 127.0.0.1:<port> → parsed JSON, or null (no answer, not JSON, too big).
function getJson(port, p, { timeoutMs = HTTP_MS } = {}) {
  if (!PATHS.includes(p)) throw new Error(`DevTools path not allowed: ${String(p).slice(0, 60)}`);
  if (!isPort(port)) return Promise.resolve(null);
  return new Promise((resolve) => {
    const req = http.get({ host: HOST, port, path: p, timeout: timeoutMs, headers: { Accept: "application/json" } }, (res) => {
      if (res.statusCode !== 200) { res.resume(); resolve(null); return; }
      const chunks = []; let n = 0;
      res.on("data", (c) => { n += c.length; if (n > MAX_JSON) { req.destroy(); resolve(null); } else chunks.push(c); });
      res.on("end", () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))); } catch { resolve(null); } });
      res.on("error", () => resolve(null));
    });
    req.on("timeout", () => { req.destroy(); resolve(null); });
    req.on("error", () => resolve(null));
  });
}

// DevToolsActivePort: line 1 the port, line 2 the browser's own path (/devtools/browser/<id>).
function activePort(text) {
  const lines = String(text || "").split(/\r?\n/);
  const first = (lines[0] || "").trim(), second = (lines[1] || "").trim();
  const port = /^[0-9]{1,5}$/.test(first) && isPort(Number(first)) ? Number(first) : null;
  return { port, browserPath: /^\/devtools\/browser\/[A-Za-z0-9-]{1,64}$/.test(second) ? second : null };
}

// Is the browser answering on that port the one that wrote DevToolsActivePort? /json/version's socket path is compared,
// never connected to. A stale file (a reused port, a later browser on the same profile) fails.
function sameBrowser(version, browserPath) {
  if (!browserPath || !version || typeof version.webSocketDebuggerUrl !== "string") return false;
  try { return new URL(version.webSocketDebuggerUrl).pathname === browserPath; } catch { return false; }
}

// A page target's DevTools socket, built here from the port and the target id (never from a URL Chrome hands back).
const pageSocketUrl = (port, targetId) => `ws://${HOST}:${port}/devtools/page/${targetId}`;

// Opens one page target. opts.socket(url) makes the socket (Node's built-in WebSocket by default; tests pass a fake).
// Returns { send(method, params), input(method, params), close(), ready: Promise<boolean> }; events reach opts.onEvent(method, params) and a
// closed socket opts.onClose(). Responses to our own sends are ignored.
function openPage(port, targetId, { socket, onEvent = () => {}, onClose = () => {}, readyMs = READY_MS } = {}) {
  if (!isPort(port) || !validTarget(targetId)) throw new Error("Bad DevTools target.");
  const make = socket || ((url) => new globalThis.WebSocket(url));
  const ws = make(pageSocketUrl(port, targetId));
  let nextId = 1, closed = false, timer = null;
  // Not open within READY_MS → given up and closed (the session retries later with a new socket, never two at once).
  const ready = new Promise((resolve) => {
    timer = setTimeout(() => { resolve(false); close(); }, readyMs);
    ws.addEventListener("open", () => { clearTimeout(timer); resolve(true); });
    ws.addEventListener("error", () => { clearTimeout(timer); resolve(false); });
    ws.addEventListener("close", () => { clearTimeout(timer); resolve(false); if (!closed) { closed = true; onClose(); } });
  });
  ws.addEventListener("message", (ev) => {
    let m;
    try { m = JSON.parse(typeof ev.data === "string" ? ev.data : Buffer.from(ev.data).toString("utf8")); } catch { return; }
    if (m && typeof m.method === "string") onEvent(m.method, m.params || {});
  });
  // The two doors out: allowed() / allowedInput() throw before anything is written.
  function write(method, params) {
    if (closed || ws.readyState !== 1) return false;
    ws.send(JSON.stringify({ id: nextId++, method, params }));
    return true;
  }
  function send(method, params = {}) { allowed(method); return write(method, params); }
  function input(method, params = {}) { allowedInput(method); return write(method, params); }
  function close() { clearTimeout(timer); if (closed) return; closed = true; try { ws.close(); } catch { /* gone */ } }
  return { send, input, close, ready };
}

module.exports = { METHODS, INPUT_METHODS, HOST, allowed, allowedInput, getJson, openPage, pageSocketUrl, activePort, sameBrowser };
