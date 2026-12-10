"use strict";
// Browser live view (SPEC "Browser live view"): the registry entry rules, the CDP allowlist (by call and by a scan of
// the source), and main's watch lifecycle against a throwaway registry folder and a fake DevTools socket. Nothing here
// opens a real browser.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const B = require("../src/lib/browsers");
const cdp = require("../src/main/cdp");
const { createBrowsers } = require("../src/main/browsers");
const { createStateApi } = require("../src/main/state-api");

const SRC = path.join(__dirname, "..", "src");
const KEYS = ["A", "B", "C", "D", "E", "F", "G", "Integrator", "Researcher", "Assistant", "Fixer"];
const entry = (o = {}) => JSON.stringify({ login: "ledgerly", profileDir: "/tmp/p", pid: 4242, startedAt: 1, viewOff: false, lane: "C", ...o });

// ---------- the registry entry ----------

test("an entry has exactly one owner (lane, robot or agent) and a <pid>-<login>.json name", () => {
  const e = B.parseEntry(entry(), "4242-ledgerly.json");
  assert.equal(e.id, "4242-ledgerly"); assert.equal(e.lane, "C"); assert.equal(e.pid, 4242); assert.equal(e.viewOff, false);
  assert.equal(B.parseEntry(entry({ lane: undefined, robot: "com.example.hvac-nightly" }), "7-hvac.json").robot, "com.example.hvac-nightly");
  assert.equal(B.parseEntry(entry({ lane: undefined, agent: "terminal" }), "7-x.json").agent, "terminal");
  assert.equal(B.parseEntry(entry({ robot: "com.example.x" }), "7-x.json"), null, "two owners");
  assert.equal(B.parseEntry(entry({ lane: undefined, robot: "com.example.x" }), "7-x.json", "com.example.").robot, "com.example.x");
  assert.equal(B.parseEntry(entry({ lane: undefined, robot: "com.other.x" }), "7-x.json", "com.example."), null, "outside the prefix");
  assert.equal(B.parseEntry(entry({ lane: undefined }), "7-x.json"), null, "no owner");
  assert.equal(B.parseEntry(entry({ lane: "Z" }), "7-x.json").lane, "Z", "any roster letter's shape; laneKeyOf drops one not in the roster");
  assert.equal(B.parseEntry(entry({ lane: "A-1" }), "7-x.json"), null);
  assert.equal(B.parseEntry(entry({ lane: undefined, robot: "com.other.x" }), "7-x.json").robot, "com.other.x", "no prefix set: any launchd label");
  assert.equal(B.parseEntry(entry({ lane: undefined, robot: "bad/label" }), "7-x.json"), null);
  assert.equal(B.parseEntry(entry(), "4242.json"), null, "the old name shape");
  assert.equal(B.parseEntry(entry(), "../4242-x.json"), null);
  assert.equal(B.parseEntry("{not json", "7-x.json"), null);
  assert.equal(B.parseEntry(entry({ profileDir: "relative" }), "7-x.json"), null);
});

test("the view is off unless viewOff is a real false (entries start true)", () => {
  assert.equal(B.parseEntry(entry({ viewOff: undefined }), "7-x.json").viewOff, true);
  assert.equal(B.parseEntry(entry({ viewOff: "false" }), "7-x.json").viewOff, true);
  assert.equal(B.parseEntry(entry({ viewOff: true }), "7-x.json").viewOff, true);
});

test("which chat shows it, and the owner in words", () => {
  const p = (o) => B.parseEntry(entry({ lane: undefined, ...o }), "7-x.json");
  assert.equal(B.chatKeyOf(B.parseEntry(entry(), "7-x.json"), KEYS), "C");
  assert.equal(B.chatKeyOf(p({ agent: "integrator" }), KEYS), "Integrator");
  assert.equal(B.chatKeyOf(p({ agent: "terminal" }), KEYS), null);
  assert.equal(B.chatKeyOf(p({ agent: "nightly-sync" }), KEYS), null);
  assert.equal(B.chatKeyOf(p({ robot: "com.example.hvac-nightly" }), KEYS), null);
  assert.equal(B.ownerWords(p({ agent: "terminal" })), "Your terminal");
  assert.equal(B.ownerWords(p({ agent: "nightly-sync" })), "nightly-sync");
});

test("the port is DevToolsActivePort's first line", () => {
  assert.equal(B.portFrom("53211\n/devtools/browser/abc\n"), 53211);
  assert.equal(B.portFrom(""), null);
  assert.equal(B.portFrom("0\n"), null);
  assert.equal(B.portFrom("70000"), null);
  assert.equal(B.portFrom("12ab"), null);
});

test("a page sees a host, never a path or query", () => {
  assert.equal(B.hostOf("https://acme.ledgerly.example/owners/123?token=secret#x"), "acme.ledgerly.example");
  assert.equal(B.hostOf("http://127.0.0.1:3000/a?b=c"), "127.0.0.1");
  assert.equal(B.hostOf("about:blank"), "Blank page");
  assert.equal(B.hostOf("chrome://newtab/"), "New tab");
  assert.equal(B.hostOf("file:///Users/x/secret.pdf"), "");
  assert.equal(B.hostOf("data:text/html,hello"), "");
  const t = B.pageTargets([
    { id: "AAA", type: "page", url: "https://bank.example.com/acct?n=1" },
    { id: "BBB", type: "service_worker", url: "https://x.com/sw.js" },
    { id: "CCC", type: "page", url: "devtools://devtools/inspector.html" },
    { id: "../x", type: "page", url: "https://evil.com" },
    { id: "DDD", type: "page", url: "chrome-extension://abc/page.html" },
  ]);
  assert.deepEqual(t, [{ id: "AAA", host: "bank.example.com" }]);
  assert.equal(JSON.stringify(t).includes("acct"), false);
});

// ---------- 🚨 the allowlist ----------

test("only screencast start, ack and stop may be sent; everything else throws", () => {
  assert.deepEqual([...cdp.METHODS].sort(), ["Page.screencastFrameAck", "Page.startScreencast", "Page.stopScreencast"]);
  for (const m of cdp.METHODS) assert.equal(cdp.allowed(m), m);
  for (const m of ["Runtime.evaluate", "Input.dispatchMouseEvent", "Input.insertText", "Network.getCookies", "Network.getAllCookies",
    "Storage.getCookies", "Page.navigate", "Page.reload", "Target.createTarget", "Target.attachToTarget", "Target.getTargets",
    "Page.captureScreenshot", "DOM.getDocument", "Fetch.enable", "Browser.close", "page.startScreencast", "", undefined]) {
    assert.throws(() => cdp.allowed(m), /not allowed/, String(m));
  }
});

test("input() takes the three Input methods only; send() never does", async () => {
  assert.deepEqual([...cdp.INPUT_METHODS].sort(), ["Input.dispatchKeyEvent", "Input.dispatchMouseEvent", "Input.insertText"]);
  for (const m of cdp.INPUT_METHODS) { assert.equal(cdp.allowedInput(m), m); assert.throws(() => cdp.allowed(m), /not allowed/); }
  for (const m of [...cdp.METHODS, "Runtime.evaluate", "Input.dispatchTouchEvent", "Input.setIgnoreInputEvents", "Page.navigate", "", undefined]) {
    assert.throws(() => cdp.allowedInput(m), /not allowed/, String(m));
  }
  const sock = fakeSocket();
  const c = cdp.openPage(53211, "AAA", { socket: () => sock });
  assert.equal(await c.ready, true);
  assert.throws(() => c.input("Runtime.evaluate", {}), /not allowed/);
  assert.throws(() => c.input("Page.startScreencast", {}), /not allowed/);
  assert.deepEqual(sock.sent, []);
  assert.equal(c.input("Input.insertText", { text: "1" }), true);
  assert.deepEqual(sock.sent.map((m) => m.method), ["Input.insertText"]);
});

test("inputEvents: a click, a scroll, text and named keys, nothing else", () => {
  const meta = { w: 1000, h: 500 };
  assert.deepEqual(B.inputEvents({ kind: "click", x: 0.5, y: 0.2 }, meta).map(([m, p]) => [m, p.type, p.x, p.y]),
    [["Input.dispatchMouseEvent", "mouseMoved", 500, 100], ["Input.dispatchMouseEvent", "mousePressed", 500, 100], ["Input.dispatchMouseEvent", "mouseReleased", 500, 100]]);
  assert.deepEqual(B.inputEvents({ kind: "wheel", x: 0, y: 1, dy: 99999 }, meta), [["Input.dispatchMouseEvent", { type: "mouseWheel", x: 0, y: 500, deltaX: 0, deltaY: 2000 }]]);
  assert.deepEqual(B.inputEvents({ kind: "text", text: "123456" }), [["Input.insertText", { text: "123456" }]]);
  assert.equal(B.inputEvents({ kind: "key", key: "Enter" })[0][1].text, "\r");
  assert.equal(B.inputEvents({ kind: "key", key: "Tab" })[0][1].type, "rawKeyDown");
  for (const [ev, m] of [[{ kind: "click", x: 1.2, y: 0 }, meta], [{ kind: "click", x: 0.5, y: 0.5 }, null], [{ kind: "click", x: "0.5", y: 0.5 }, meta],
    [{ kind: "text", text: "" }], [{ kind: "text", text: "x".repeat(257) }], [{ kind: "text", text: "a\nb" }], [{ kind: "key", key: "F12" }],
    [{ kind: "key", key: "constructor" }], [{ kind: "eval", text: "x" }], [null], [[]]]) {
    assert.equal(B.inputEvents(ev, m), null, JSON.stringify(ev));
  }
});

test("waitingSince parses only on a viewable entry", () => {
  const prof = { login: "x", profileDir: "/p", pid: 4242, viewOff: false, lane: "C" };
  assert.equal(B.parseEntry(JSON.stringify({ ...prof, waitingSince: "2026-11-11T19:00:00.000Z" }), "4242-x.json").waiting, Date.parse("2026-11-11T19:00:00.000Z"));
  assert.equal(B.parseEntry(JSON.stringify({ ...prof, viewOff: true, waitingSince: "2026-11-11T19:00:00.000Z" }), "4242-x.json").waiting, null);
  assert.equal(B.parseEntry(JSON.stringify({ ...prof, waitingSince: "soon" }), "4242-x.json").waiting, null);
  assert.equal(B.parseEntry(JSON.stringify(prof), "4242-x.json").waiting, null);
});

test("only /json/version and /json/list may be read over HTTP", () => {
  for (const p of ["/json/new?https://x.com", "/json/activate/AAA", "/json/close/AAA", "/json", "/json/protocol", "/devtools/page/AAA"]) {
    assert.throws(() => cdp.getJson(9222, p), /not allowed/, p);
  }
});

test("a page socket is always 127.0.0.1 and refuses a target id that is not one", () => {
  assert.equal(cdp.pageSocketUrl(53211, "AAA"), "ws://127.0.0.1:53211/devtools/page/AAA");
  for (const id of ["../browser/x", "a/b", "", "x".repeat(65), null]) assert.throws(() => cdp.openPage(53211, id, { socket: () => fakeSocket() }));
  assert.throws(() => cdp.openPage(0, "AAA", { socket: () => fakeSocket() }));
});

test("send() refuses a forbidden method before anything is written", async () => {
  const sock = fakeSocket();
  const c = cdp.openPage(53211, "AAA", { socket: () => sock });
  assert.equal(await c.ready, true);
  assert.throws(() => c.send("Runtime.evaluate", { expression: "document.cookie" }), /not allowed/);
  assert.throws(() => c.send("Input.dispatchKeyEvent", {}), /not allowed/);
  assert.deepEqual(sock.sent, []);
  assert.equal(c.send("Page.stopScreencast"), true);
  assert.deepEqual(sock.sent.map((m) => m.method), ["Page.stopScreencast"]);
});

// A scan of the source: no other CDP method name, DevTools path or socket anywhere in the app.
const codeOf = (file) => fs.readFileSync(file, "utf8").split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
function srcFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) return d.name === "vendor" ? [] : srcFiles(p);
    return /\.(js|mjs|html)$/.test(d.name) ? [p] : [];
  });
}

test("the source names no CDP method but the three, and talks to Chrome from cdp.js only", () => {
  const cdpSrc = codeOf(path.join(SRC, "main", "cdp.js")), mainSrc = codeOf(path.join(SRC, "main", "browsers.js"));
  const DOMAINS = "Page|Runtime|Input|Network|Storage|Target|DOM|Fetch|Browser|Emulation|Debugger|Security|IO|Overlay|Tracing|Log|Console|CSS|Memory|Profiler|ServiceWorker|SystemInfo|Accessibility|Audits|Animation|Cast|DeviceAccess|Extensions|FedCm|HeadlessExperimental|IndexedDB|LayerTree|Media|Performance|Preload|PWA|Tethering|WebAudio|WebAuthn|Autofill|BackgroundService|CacheStorage|DOMDebugger|DOMSnapshot|DOMStorage|EventBreakpoints|HeapProfiler|Inspector|Schema";
  const re = new RegExp(`["'\`]((?:${DOMAINS})\\.[A-Za-z]+)["'\`]`, "g");
  for (const [name, s] of [["cdp.js", cdpSrc], ["browsers.js", mainSrc]]) {
    const named = [...s.matchAll(re)].map((m) => m[1]);
    // The one event read back (a frame arriving) is the only other name allowed, and only as a received event.
    // His clicks and keys: named in cdp.js's allowlist only (browsers.js passes on what lib/browsers.js inputEvents built).
    for (const m of named) assert.ok(cdp.METHODS.includes(m) || m === "Page.screencastFrame" || (name === "cdp.js" && cdp.INPUT_METHODS.includes(m)), `${name} names ${m}`);
  }
  // Received events are matched by name, never sent: Page.screencastFrame appears only in an equality check.
  assert.ok(!/send\(\s*["'`]Page\.screencastFrame["'`]/.test(mainSrc));
  assert.match(mainSrc, /method !== "Page\.screencastFrame"/);
  // One write to the socket in the whole module, in write(), which only send() (after allowed) and input() (after
  // allowedInput) call.
  const sends = cdpSrc.match(/ws\.send\(/g) || [];
  assert.equal(sends.length, 1);
  assert.equal((cdpSrc.match(/write\(method, params\)/g) || []).length, 3);
  assert.match(cdpSrc, /function send\(method, params = \{\}\) \{ allowed\(method\); return write\(method, params\); \}/);
  assert.match(cdpSrc, /function input\(method, params = \{\}\) \{ allowedInput\(method\); return write\(method, params\); \}/);
  // Input reaches Chrome from browsers.js's input() only.
  assert.equal((mainSrc.match(/conn\.input\(/g) || []).length, 1);
  // browsers.js reaches Chrome only through the connection cdp.js hands it (conn.send), never a socket of its own.
  assert.ok(!/WebSocket|ws:\/\/|\.send\(JSON/.test(mainSrc));
  for (const f of srcFiles(SRC)) {
    const s = codeOf(f), rel = path.relative(SRC, f);
    if (rel === path.join("main", "cdp.js") || /^addons[\\/][^\\/]+[\\/][^\\/]+-pipe\.mjs$/.test(rel)) continue; // an add-on's pipe helper (a child process of its own)
    // lib/unlisted.js names the remote-debugging FLAG to recognise an automation Chrome in ps text; it requires nothing
    // and does no I/O (asserted below), so it cannot talk to DevTools.
    if (rel === path.join("lib", "unlisted.js")) { assert.ok(!/require\(|import |fetch\(|WebSocket|\/json\//.test(s), "unlisted.js stays pure"); continue; }
    assert.ok(!/devtools\/(page|browser)|\/json\/(new|activate|close)|remote-debugging|webSocketDebuggerUrl/.test(s), `${rel} talks to DevTools`);
    // The two read-only endpoints are named only where they are read, through cdp.js's getJson (which refuses the rest).
    if (rel !== path.join("main", "browsers.js")) assert.ok(!/\/json\/(list|version)/.test(s), `${rel} reads DevTools`);
    assert.ok(!/remote-allow-origins/.test(s), `${rel} passes --remote-allow-origins`);
    if (rel !== path.join("main", "browsers.js")) assert.ok(!/require\(["']\.\/cdp["']\)/.test(s), `${rel} uses cdp.js`);
    if (!rel.startsWith("renderer") && !rel.startsWith("phone")) assert.ok(!/new (globalThis\.)?WebSocket\(/.test(s), `${rel} opens a WebSocket`);
  }
  assert.ok(!/remote-allow-origins/.test(cdpSrc));
});

// ---------- main's lifecycle, against fakes ----------

function fakeSocket() {
  const ls = {};
  const s = {
    url: null, sent: [], readyState: 0, closed: false,
    addEventListener: (ev, fn) => { (ls[ev] = ls[ev] || []).push(fn); },
    send: (text) => { s.sent.push(JSON.parse(text)); },
    close: () => { if (s.closed) return; s.closed = true; s.readyState = 3; (ls.close || []).forEach((f) => f({})); },
    emit: (method, params) => (ls.message || []).forEach((f) => f({ data: JSON.stringify({ method, params }) })),
  };
  setImmediate(() => { s.readyState = 1; (ls.open || []).forEach((f) => f({})); });
  return s;
}

function rig(t, files = {}, extra = null) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-browsers-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const prof = path.join(dir, "profile");
  fs.mkdirSync(prof);
  fs.writeFileSync(path.join(prof, "DevToolsActivePort"), "53211\n/devtools/browser/zz\n");
  for (const [n, body] of Object.entries(files)) fs.writeFileSync(path.join(dir, n), typeof body === "string" ? body : JSON.stringify({ profileDir: prof, ...body }));
  const r = { dir, prof, live: new Set([4242, 5151, 6161]), clock: 1000, sockets: [], gets: [], changes: 0, extra };
  r.b = createBrowsers({
    dir, keys: KEYS, alive: (pid) => r.live.has(pid), now: () => r.clock, ackMs: 5, settleMs: 1e6, oddMs: 1e6, leaseMs: 1500, onChange: () => { r.changes++; },
    getJson: async (port, p) => { r.gets.push([port, p]); if (port !== 53211) return null;
      return p === "/json/version" ? { Browser: "Chrome/142", webSocketDebuggerUrl: "ws://127.0.0.1:53211/devtools/browser/zz" } : [{ id: "T1", type: "page", url: "https://acme.ledgerly.example/x?y=1" }, { id: "T2", type: "page", url: "https://example.com/" }]; },
    socket: (url) => { const s = fakeSocket(); s.url = url; r.sockets.push(s); return s; },
    ...(r.extra || {}),
  });
  t.after(() => r.b.stop());
  r.write = (n, body) => fs.writeFileSync(path.join(dir, n), JSON.stringify({ profileDir: prof, ...body }));
  r.allSent = () => r.sockets.flatMap((s) => s.sent.map((m) => m.method));
  return r;
}
const wait = (ms) => new Promise((res) => setTimeout(res, ms));
const base = { login: "ledgerly", pid: 4242, startedAt: 1, viewOff: false, lane: "C" };

test("view: each entry's name comes from nameOf (main's: the config's login words), else the plain login", async (t) => {
  const r = rig(t, { "4242-ledgerly.json": base }, { nameOf: (login) => (login === "ledgerly" ? "Ledgerly" : "?") });
  await r.b.scan();
  assert.equal(r.b.view()[0].name, "Ledgerly");
});

test("a scan shows live entries, deletes only dead-pid ones, and leaves anything else alone", async (t) => {
  const r = rig(t, {
    "4242-ledgerly.json": base,
    "9999-dead.json": { ...base, pid: 9999 },
    "5151-signin.json": { ...base, pid: 5151, viewOff: true, lane: undefined, agent: "terminal", profileDir: "/nonexistent/other" },
    "6161-noport.json": { ...base, pid: 6161, lane: undefined, robot: "com.example.hvac-nightly", profileDir: "/nonexistent/profile" },
    "7777-junk.json": "{ not json",
    "notes.txt": "hello",
  });
  await r.b.scan();
  const v = Object.fromEntries(r.b.view().map((x) => [x.id, x]));
  assert.deepEqual(Object.keys(v).sort(), ["4242-ledgerly", "5151-signin", "6161-noport"]);
  const { tabList, ...rest } = v["4242-ledgerly"];
  assert.deepEqual(rest, { id: "4242-ledgerly", chat: "C", robot: null, owner: "Lane C", login: "ledgerly", name: "Ledgerly", startedAt: 1,
    off: false, noview: false, waiting: false, reason: "", host: "acme.ledgerly.example", tabs: 2 });
  assert.equal(tabList.length, 2); // one tile per lane: target id + host only, never a URL
  for (const t of tabList) assert.deepEqual(Object.keys(t).sort(), ["host", "id"]);
  assert.deepEqual(v["5151-signin"].tabList, []);
  assert.equal(v["5151-signin"].off, true); assert.equal(v["5151-signin"].host, ""); assert.equal(v["5151-signin"].owner, "Your terminal");
  assert.equal(v["5151-signin"].chat, null);
  assert.equal(v["6161-noport"].noview, true); assert.equal(v["6161-noport"].robot, "com.example.hvac-nightly");
  assert.deepEqual(fs.readdirSync(r.dir).sort(), ["4242-ledgerly.json", "5151-signin.json", "6161-noport.json", "7777-junk.json", "notes.txt", "profile"]);
  // The tab list is never read while the view is off (only the one live entry's).
  assert.equal(r.gets.filter(([, p]) => p === "/json/list").length, 1);
  assert.ok(r.changes >= 1);
});

test("nothing streams until someone asks; a frame comes back in memory; acks are held; a lapsed lease stops it", async (t) => {
  const r = rig(t, { "4242-ledgerly.json": base });
  await r.b.scan();
  assert.equal(r.sockets.length, 0, "no socket before anyone looks");
  let a = await r.b.frame("4242-ledgerly", "viewer0001", "thumb", null, -1);
  assert.equal(a.state, "starting"); assert.equal(a.host, "acme.ledgerly.example"); assert.deepEqual(a.tabs.map((x) => x.id), ["T1", "T2"]);
  assert.equal(r.sockets.length, 1);
  assert.equal(r.sockets[0].url, "ws://127.0.0.1:53211/devtools/page/T1");
  assert.deepEqual(r.sockets[0].sent, [{ id: 1, method: "Page.startScreencast", params: { format: "jpeg", quality: 80, maxWidth: 640, maxHeight: 640, everyNthFrame: 1 } }]);
  r.sockets[0].emit("Page.screencastFrame", { data: "QUJD", sessionId: 7, metadata: {} });
  assert.equal(r.sockets[0].sent.length, 1, "the ack waits");
  await wait(20);
  assert.deepEqual(r.sockets[0].sent[1], { id: 2, method: "Page.screencastFrameAck", params: { sessionId: 7 } });
  a = await r.b.frame("4242-ledgerly", "viewer0001", "thumb", null, -1);
  assert.equal(a.state, "live"); assert.equal(a.frame, "data:image/jpeg;base64,QUJD"); assert.equal(a.seq, 1);
  a = await r.b.frame("4242-ledgerly", "viewer0001", "thumb", null, 1);
  assert.equal(a.frame, null, "nothing new since seq 1");
  // The enlarged view (a second viewer) sharpens the same stream.
  await r.b.frame("4242-ledgerly", "viewer0002", "large", null, -1);
  assert.deepEqual(r.sockets[0].sent.slice(2).map((m) => [m.method, m.params.maxWidth]), [["Page.stopScreencast", undefined], ["Page.startScreencast", 1600]]);
  // Nobody asks for 1.5 s → stopped on the next tick (within 2 s), socket closed, frame gone.
  r.clock += 1600;
  await r.b.tick();
  assert.equal(r.b.watching(), 0);
  assert.equal(r.sockets[0].sent.at(-1).method, "Page.stopScreencast");
  assert.equal(r.sockets[0].closed, true);
  for (const m of r.allSent()) assert.ok(cdp.METHODS.includes(m), m);
});

test("another tab: its own stream; the viewer's old one stops at once", async (t) => {
  const r = rig(t, { "4242-ledgerly.json": base });
  await r.b.scan();
  await r.b.frame("4242-ledgerly", "viewer0002", "large", null, -1);
  const a = await r.b.frame("4242-ledgerly", "viewer0002", "large", "T2", -1);
  assert.equal(a.target, "T2"); assert.equal(a.host, "example.com");
  assert.equal(r.sockets[0].closed, true);
  assert.equal(r.sockets[1].url, "ws://127.0.0.1:53211/devtools/page/T2");
  const bad = await r.b.frame("4242-ledgerly", "viewer0002", "large", "../../browser", -1);
  assert.equal(bad.target, "T1", "an unknown target falls back to the active tab");
});

test("viewOff flipping on stops the stream at once and drops the frame; entry gone or pid dead reads closed", async (t) => {
  const r = rig(t, { "4242-ledgerly.json": base });
  await r.b.scan();
  await r.b.frame("4242-ledgerly", "viewer0001", "thumb", null, -1);
  r.sockets[0].emit("Page.screencastFrame", { data: "QUJD", sessionId: 1 });
  r.write("4242-ledgerly.json", { ...base, viewOff: true });
  await r.b.tick();
  assert.equal(r.b.watching(), 0);
  assert.equal(r.sockets[0].closed, true);
  const off = await r.b.frame("4242-ledgerly", "viewer0001", "thumb", null, -1);
  assert.equal(off.state, "off"); assert.equal(off.frame, undefined); assert.equal(r.sockets.length, 1, "no new stream while off");
  assert.equal(r.b.view()[0].off, true);
  // Back on (sign-in done): the next scan shows it again.
  r.write("4242-ledgerly.json", base);
  await r.b.scan();
  await r.b.frame("4242-ledgerly", "viewer0001", "thumb", null, -1);
  assert.equal(r.sockets.length, 2);
  r.live.delete(4242);
  await r.b.tick();
  assert.equal(r.b.watching(), 0);
  assert.equal((await r.b.frame("4242-ledgerly", "viewer0001", "thumb", null, -1)).state, "closed");
  await r.b.scan();
  assert.deepEqual(fs.readdirSync(r.dir).sort(), ["profile"], "the dead pid's entry was removed");
});

test("no DevToolsActivePort (or no answer) means no live view, never a socket", async (t) => {
  const r = rig(t, { "4242-ledgerly.json": { ...base, profileDir: "/nonexistent/p" } });
  await r.b.scan();
  assert.equal(r.b.view()[0].noview, true);
  assert.equal((await r.b.frame("4242-ledgerly", "viewer0001", "thumb", null, -1)).state, "noview");
  assert.equal(r.sockets.length, 0);
});

test("frames are never logged or written", async (t) => {
  const logged = [];
  const orig = { log: console.log, error: console.error, warn: console.warn };
  for (const k of Object.keys(orig)) console[k] = (...a) => logged.push(a.join(" "));
  t.after(() => Object.assign(console, orig));
  const r = rig(t, { "4242-ledgerly.json": base });
  await r.b.scan();
  await r.b.frame("4242-ledgerly", "viewer0001", "thumb", null, -1);
  r.sockets[0].emit("Page.screencastFrame", { data: "U0VDUkVURlJBTUU=", sessionId: 1 });
  await r.b.frame("4242-ledgerly", "viewer0001", "thumb", null, -1);
  r.sockets[0].close();
  await r.b.tick();
  assert.ok(!logged.join("\n").includes("U0VDUkVURlJBTUU"));
  const all = fs.readdirSync(r.dir, { recursive: true }).map(String);
  assert.deepEqual(all.sort(), ["4242-ledgerly.json", "profile", path.join("profile", "DevToolsActivePort")].sort());
  const browsersSrc = codeOf(path.join(SRC, "main", "browsers.js"));
  assert.ok(!/writeFile|appendFile|createWriteStream|store\.set|console\.(log|error|warn)\([^)]*(frame|data)/.test(browsersSrc))
  // Take control's marker writes a time only, and is handed nothing but an id and a time.
  const ctlSrc = fs.readFileSync(path.join(SRC, "main", "browser-control.js"), "utf8");
  assert.ok(!/frame|data|seq/.test(ctlSrc.replace(/\/\/.*$/gm, "")));
  assert.match(ctlSrc, /JSON\.stringify\(\{ at: new Date\(at\)\.toISOString\(\) \}\)/);;
});

test("the doors check ids and viewers; the Mac's IPC answers the app window only", async () => {
  const calls = [];
  const api = createStateApi({ browsers: { frame: async (...a) => { calls.push(a); return { ok: true, state: "live" }; }, unwatch: (...a) => calls.push(["un", ...a]) } });
  assert.equal((await api.browserFrame("../etc", "viewer0001", "thumb", null, -1)).state, "closed");
  assert.equal((await api.browserFrame("4242-ledgerly", "x", "thumb", null, -1)).state, "closed");
  assert.equal((await api.browserFrame("4242-ledgerly", "viewer0001", "huge", 5, "z")).state, "live");
  assert.deepEqual(calls, [["4242-ledgerly", "viewer0001", "thumb", null, -1]]);
  const handlers = {};
  require("../src/main/state-api").registerStateIpc({ handle: (c, f) => { handlers[c] = f; }, on: (c, f) => { handlers[c] = f; } }, api, { fromApp: (e) => e.fromApp });
  assert.deepEqual(await handlers["cr:browser-frame"]({ fromApp: false }, "4242-ledgerly", "viewer0001", "thumb", null, -1), { ok: false, error: "Not from the app window." });
  assert.equal(calls.length, 1);
});

test("getJson reads 127.0.0.1 only and returns null for no answer", async (t) => {
  const srv = http.createServer((req, res) => {
    if (req.url === "/json/version") { res.writeHead(200, { "Content-Type": "application/json" }); res.end('{"Browser":"Chrome/142"}'); return; }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  t.after(() => srv.close());
  const port = srv.address().port;
  assert.deepEqual(await cdp.getJson(port, "/json/version"), { Browser: "Chrome/142" });
  assert.equal(await cdp.getJson(port, "/json/list"), null);
  assert.equal(await cdp.getJson(0, "/json/list"), null);
});

// ---------- audit fixes (2026-11-05) ----------

test("a viewOff flip on disk is seen by the very next ask, before any frame goes out (no tick, no watch event)", async (t) => {
  const r = rig(t, { "4242-ledgerly.json": base });
  await r.b.scan();
  await r.b.frame("4242-ledgerly", "viewer0001", "thumb", null, -1);
  r.sockets[0].emit("Page.screencastFrame", { data: "QUJD", sessionId: 1 });
  r.write("4242-ledgerly.json", { ...base, viewOff: true });
  const a = await r.b.frame("4242-ledgerly", "viewer0001", "thumb", null, -1);
  assert.equal(a.state, "off"); assert.equal(a.frame, undefined);
  assert.equal(r.b.watching(), 0); assert.equal(r.sockets[0].closed, true);
  assert.equal(r.b.view()[0].off, true);
  fs.unlinkSync(path.join(r.dir, "4242-ledgerly.json"));
  r.write("4242-ledgerly.json", base); await r.b.scan();
  await r.b.frame("4242-ledgerly", "viewer0001", "thumb", null, -1);
  r.sockets[1].emit("Page.screencastFrame", { data: "QUJD", sessionId: 2 });
  fs.unlinkSync(path.join(r.dir, "4242-ledgerly.json"));
  const gone = await r.b.frame("4242-ledgerly", "viewer0001", "thumb", null, -1);
  assert.equal(gone.state, "closed"); assert.equal(gone.frame, undefined); assert.equal(r.b.watching(), 0);
});

test("the frame is withheld when the flip lands while the stream is being opened", async (t) => {
  const r = rig(t, { "4242-ledgerly.json": base }, { openPage: (port, id, o) => {
    const c = cdp.openPage(port, id, { ...o, socket: (url) => { const s = fakeSocket(); s.url = url; r.sockets.push(s); return s; } });
    c.ready.then(() => { r.sockets.at(-1).emit("Page.screencastFrame", { data: "QUJD", sessionId: 1 }); r.write("4242-ledgerly.json", { ...base, viewOff: true }); });
    return c;
  } });
  await r.b.scan();
  const a = await r.b.frame("4242-ledgerly", "viewer0001", "thumb", null, -1);
  assert.equal(a.state, "off"); assert.equal(a.frame, undefined); assert.equal(r.b.watching(), 0);
});

test("a slow scan never writes back a stale view-on over a flip made during it", async (t) => {
  let release; const gate = new Promise((res) => { release = res; });
  const r = rig(t, { "4242-ledgerly.json": base }, { getJson: async (port, p) => { await gate;
    return p === "/json/version" ? { webSocketDebuggerUrl: "ws://127.0.0.1:53211/devtools/browser/zz" } : [{ id: "T1", type: "page", url: "https://x.com/" }]; } });
  const scanning = r.b.scan();
  await wait(5);
  r.write("4242-ledgerly.json", { ...base, viewOff: true });
  release();
  await scanning;
  assert.equal(r.b.view()[0].off, true);
  assert.equal((await r.b.frame("4242-ledgerly", "viewer0001", "thumb", null, -1)).state, "off");
  assert.equal(r.sockets.length, 0);
});

test("any viewOff entry on a profile turns off every entry on that profile (a stale entry never streams)", async (t) => {
  const r = rig(t, { "4242-ledgerly.json": base, "5151-ledgerly.json": { ...base, pid: 5151, viewOff: true } });
  await r.b.scan();
  // One profile, one port: one tile (the tie goes to the later name), and it is off.
  assert.deepEqual(r.b.view().map((v) => [v.id, v.off]), [["5151-ledgerly", true]]);
  for (const id of ["4242-ledgerly", "5151-ledgerly"]) assert.ok(["off", "noview", "closed"].includes((await r.b.frame(id, "viewer0001", "thumb", null, -1)).state));
  assert.equal(r.sockets.length, 0);
});

test("a DevToolsActivePort from another browser (line 2 vs /json/version) means no live view", async (t) => {
  const r = rig(t, { "4242-ledgerly.json": base });
  fs.writeFileSync(path.join(r.prof, "DevToolsActivePort"), "53211\n/devtools/browser/OTHER\n");
  await r.b.scan();
  assert.equal(r.b.view()[0].noview, true);
  fs.writeFileSync(path.join(r.prof, "DevToolsActivePort"), "53211\n");
  await r.b.scan();
  assert.equal(r.b.view()[0].noview, true, "no line 2");
  assert.equal(cdp.sameBrowser({ webSocketDebuggerUrl: "ws://127.0.0.1:1/devtools/browser/zz" }, "/devtools/browser/zz"), true);
  assert.equal(cdp.sameBrowser({}, "/devtools/browser/zz"), false);
  assert.deepEqual(cdp.activePort("53211\n/devtools/browser/ab-12\n"), { port: 53211, browserPath: "/devtools/browser/ab-12" });
});

test("startedAt may be an ISO time; agent names may have spaces; robot labels may be mixed case", () => {
  const e = B.parseEntry(entry({ startedAt: "2026-11-05T20:54:00.000Z" }), "7-x.json");
  assert.equal(e.startedAt, Date.parse("2026-11-05T20:54:00.000Z"));
  assert.equal(B.parseEntry(entry({ startedAt: "soon" }), "7-x.json").startedAt, null);
  const a = B.parseEntry(entry({ lane: undefined, agent: "Thread agent" }), "7-x.json");
  assert.equal(a.agent, "Thread agent"); assert.equal(B.ownerWords(a), "Thread agent"); assert.equal(B.chatKeyOf(a, KEYS), null);
  assert.equal(B.parseEntry(entry({ lane: undefined, robot: "com.example.Ledgerly-Owner-Forms" }), "7-x.json").robot, "com.example.Ledgerly-Owner-Forms");
  assert.equal(B.parseEntry(entry({ lane: undefined, agent: "<img src=x>" }), "7-x.json"), null);
  assert.equal(B.parseEntry(entry({ lane: undefined, agent: "x".repeat(41) }), "7-x.json"), null);
});

test("a socket that never opens is given up after the ready timeout and closed", async () => {
  const ls = {}; const sock = { readyState: 0, closed: false, sent: [], addEventListener: (e, f) => { (ls[e] = ls[e] || []).push(f); },
    send: (x) => sock.sent.push(x), close: () => { sock.closed = true; (ls.close || []).forEach((f) => f({})); } };
  const c = cdp.openPage(53211, "AAA", { socket: () => sock, readyMs: 20 });
  assert.equal(await c.ready, false);
  assert.equal(sock.closed, true);
  assert.equal(c.send("Page.stopScreencast"), false);
});

test("state → layout: the full card only while frames can flow; a slim chip when they cannot (ruled 3:23 PM CST)", () => {
  const L = require("../src/lib/bvlayout");
  const now = 10 * 60 * 1000, old = 0, fresh = now - 30 * 1000;
  const k = (b, ans) => { const r = L.layoutOf(b, ans, now); return r.kind + ":" + r.why; };
  assert.equal(k({ off: false, noview: false, startedAt: old }, null), "card:starting");
  assert.equal(k({ off: false, noview: false, startedAt: old }, { state: "live" }), "card:live");
  assert.equal(k({ off: true, noview: false, startedAt: fresh }, null), "card:signing");
  assert.equal(k({ off: true, noview: false, startedAt: old }, null), "chip:off");
  assert.equal(k({ off: false, noview: true, startedAt: fresh }, null), "chip:noview");
  assert.equal(k({ off: false, noview: false, startedAt: old }, { state: "noview" }), "chip:noview");
  assert.equal(k({ off: false, noview: false, startedAt: old }, { state: "off" }), "chip:off");
  assert.equal(k({ off: true, noview: false, startedAt: null }, null), "chip:off");
  assert.equal(k(null, null), "gone:closed");
  assert.equal(L.chipText({ login: "assistant-ledgerly-acme" }, "noview"), "Chrome open · assistant-ledgerly-acme · no live view");
  assert.equal(L.chipText({ login: "hvac" }, "off"), "Chrome open · hvac · view off");
  // The page draws a chip with no picture and nothing to click; the ask loop polls cards only.
  const page = fs.readFileSync(path.join(SRC, "renderer", "browserview.js"), "utf8");
  const chip = page.slice(page.indexOf('if (lay.kind === "chip")'), page.indexOf("const t = bvTile(b, bvLast[b.id]);\n  return `<button"));
  assert.ok(chip.includes('data-bv-kind="chip"') && !/data-bv-open|<img|<button/.test(chip));
  assert.match(page, /querySelectorAll\('\[data-bv-kind="card"\]'\)/);
  for (const html of ["renderer/index.html", "phone/index.html"]) {
    const h = fs.readFileSync(path.join(SRC, html), "utf8");
    assert.ok(h.indexOf("lib/bvlayout.js") > 0 && h.indexOf("lib/bvlayout.js") < h.indexOf("browserview.js"), html);
  }
});

test("a pinned port (entry.port, no DevToolsActivePort) is read first; two live entries claiming one port get no live view", async (t) => {
  assert.equal(B.parseEntry(entry({ port: 9433 }), "7-x.json").port, 9433);
  for (const p of [80, 70000, "9433", 1.5]) assert.equal(B.parseEntry(entry({ port: p }), "7-x.json").port, null, String(p));
  const r = rig(t, { "4242-ledgerly.json": { ...base, profileDir: "/nonexistent/a", port: 53211 } });
  await r.b.scan();
  assert.equal(r.b.view()[0].noview, false); assert.equal(r.b.view()[0].host, "acme.ledgerly.example");
  await r.b.frame("4242-ledgerly", "viewer0001", "thumb", null, -1);
  assert.equal(r.sockets[0].url, "ws://127.0.0.1:53211/devtools/page/T1");
  // A pinned port that does not answer: no live view.
  r.write("4242-ledgerly.json", { ...base, profileDir: "/nonexistent/a", port: 9999 });
  await r.b.scan();
  assert.equal(r.b.view()[0].noview, true);
  // Another live entry claims the same port: neither gets a picture.
  r.write("4242-ledgerly.json", { ...base, profileDir: "/nonexistent/a", port: 53211 });
  r.write("5151-other.json", { ...base, pid: 5151, profileDir: "/nonexistent/b", port: 53211 });
  await r.b.scan();
  assert.deepEqual(r.b.view().map((v) => v.noview), [true, true]);
  // The same port read from a DevToolsActivePort counts as a claim too.
  r.write("5151-other.json", { ...base, pid: 5151 });
  await r.b.scan();
  assert.deepEqual(r.b.view().map((v) => v.noview), [true, true]);
});

test("one browser, one tile: two live entries on one profile and port show once, the newest startedAt owning it (C's ask 4:15 PM CST)", async (t) => {
  // A hold process (lane C, older) and the run that took its Chrome over (Integrator, newer): one tile, the run's.
  const r = rig(t, { "4242-ledgerly.json": base, "5151-ledgerly.json": { ...base, pid: 5151, startedAt: 50, lane: undefined, agent: "integrator" } });
  await r.b.scan();
  assert.deepEqual(r.b.view().map((x) => [x.id, x.chat, x.noview]), [["5151-ledgerly", "Integrator", false]]);
  assert.equal((await r.b.frame("4242-ledgerly", "viewer0001", "thumb", null, -1)).state, "closed");
  // The order of the names does not matter: the newest still wins.
  r.write("4242-ledgerly.json", { ...base, startedAt: 99 });
  await r.b.scan();
  assert.deepEqual(r.b.view().map((x) => x.id), ["4242-ledgerly"]);
  // The newest one's pid dies: the other shows again, with its live view.
  r.live.delete(4242);
  await r.b.scan();
  assert.deepEqual(r.b.view().map((x) => [x.id, x.noview]), [["5151-ledgerly", false]]);
  r.live.add(4242);
  // Either one says viewOff: the one tile is off (the hidden entry still counts).
  r.write("4242-ledgerly.json", { ...base, startedAt: 99 });
  r.write("5151-ledgerly.json", { ...base, pid: 5151, startedAt: 50, lane: undefined, agent: "integrator", viewOff: true });
  await r.b.scan();
  assert.deepEqual(r.b.view().map((x) => [x.id, x.off]), [["4242-ledgerly", true]]);
  // Another profile on the same port is not the same browser: both show, neither gets a picture.
  r.write("4242-ledgerly.json", { ...base, profileDir: "/nonexistent/a", port: 53211 });
  r.write("5151-ledgerly.json", { ...base, pid: 5151 });
  await r.b.scan();
  assert.deepEqual(r.b.view().map((x) => [x.id, x.noview]), [["4242-ledgerly", true], ["5151-ledgerly", true]]);
});

// ---------- waiting on you: his clicks and keys ----------

test("input goes through only from a live enlarged view of a browser whose entry, on disk now, waits on him", async (t) => {
  const r = rig(t, { "4242-ledgerly.json": base });
  await r.b.scan();
  const click = { kind: "click", x: 0.5, y: 0.5 };
  // No view open: refused.
  assert.equal(r.b.input("4242-ledgerly", "viewer0002", "T1", click).ok, false);
  let a = await r.b.frame("4242-ledgerly", "viewer0002", "large", null, -1);
  await wait(5);
  r.sockets[0].emit("Page.screencastFrame", { data: "QUJD", sessionId: 1, metadata: { deviceWidth: 800, deviceHeight: 600 } });
  a = await r.b.frame("4242-ledgerly", "viewer0002", "large", null, -1);
  assert.equal(a.input, false, "not waiting: view only");
  assert.match(r.b.input("4242-ledgerly", "viewer0002", "T1", click).error, /isn't waiting/);
  // The crawler says it waits on him: the answer says so, and his click goes through.
  r.write("4242-ledgerly.json", { ...base, waitingSince: new Date(1000).toISOString() });
  a = await r.b.frame("4242-ledgerly", "viewer0002", "large", null, -1);
  assert.equal(a.input, true);
  assert.deepEqual(r.b.input("4242-ledgerly", "viewer0002", "T1", click), { ok: true });
  const ins = r.sockets[0].sent.filter((m) => m.method.startsWith("Input."));
  assert.deepEqual(ins.map((m) => [m.params.type, m.params.x, m.params.y]), [["mouseMoved", 400, 300], ["mousePressed", 400, 300], ["mouseReleased", 400, 300]]);
  // A thumbnail viewer, another tab, or a bad event: refused.
  await r.b.frame("4242-ledgerly", "viewer0001", "thumb", null, -1);
  assert.equal(r.b.input("4242-ledgerly", "viewer0001", "T1", click).ok, false);
  assert.equal(r.b.input("4242-ledgerly", "viewer0002", "T2", click).ok, false);
  assert.equal(r.b.input("4242-ledgerly", "viewer0002", "T1", { kind: "key", key: "F12" }).ok, false);
  // The wait cleared on disk: refused at once, no scan needed.
  const before = r.sockets[0].sent.length;
  r.write("4242-ledgerly.json", base);
  assert.match(r.b.input("4242-ledgerly", "viewer0002", "T1", { kind: "text", text: "1" }).error, /isn't waiting/);
  // Waiting but the view turned off: refused and the stream stops.
  r.write("4242-ledgerly.json", { ...base, viewOff: true, waitingSince: new Date(1000).toISOString() });
  assert.equal(r.b.input("4242-ledgerly", "viewer0002", "T1", click).error, "View off.");
  assert.equal(r.sockets[0].sent.slice(before).filter((m) => m.method.startsWith("Input.")).length, 0);
  // The lease ran out: refused.
  r.write("4242-ledgerly.json", { ...base, waitingSince: new Date(1000).toISOString() });
  await r.b.scan();
  await r.b.frame("4242-ledgerly", "viewer0003", "large", null, -1);
  r.clock += 2000;
  assert.equal(r.b.input("4242-ledgerly", "viewer0003", "T1", { kind: "text", text: "1" }).ok, false);
});

test("Take control: his large view of any live browser drives it; control/<id> lives only while he holds it", async (t) => {
  const r = rig(t, { "4242-ledgerly.json": base });
  await r.b.scan();
  const click = { kind: "click", x: 0.5, y: 0.5 }, file = path.join(r.dir, "control", "4242-ledgerly");
  // No view open, or only a thumbnail: refused, nothing written.
  assert.equal(r.b.control("4242-ledgerly", "viewer0002", "T1", true).ok, false);
  await r.b.frame("4242-ledgerly", "viewer0001", "thumb", null, -1);
  assert.equal(r.b.control("4242-ledgerly", "viewer0001", "T1", true).ok, false);
  assert.ok(!fs.existsSync(file));
  await r.b.frame("4242-ledgerly", "viewer0002", "large", null, -1);
  await wait(5);
  r.sockets[0].emit("Page.screencastFrame", { data: "QUJD", sessionId: 1, metadata: { deviceWidth: 800, deviceHeight: 600 } });
  assert.match(r.b.input("4242-ledgerly", "viewer0002", "T1", click).error, /isn't waiting/);
  // Taken: the file exists (0600, folder 0700), the answer says input + control, his click goes through.
  assert.deepEqual(r.b.control("4242-ledgerly", "viewer0002", "T1", true), { ok: true, control: true });
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(fs.statSync(path.dirname(file)).mode & 0o777, 0o700);
  let a = await r.b.frame("4242-ledgerly", "viewer0002", "large", null, -1);
  assert.equal(a.input, true); assert.equal(a.control, true); assert.equal(a.waiting, false);
  assert.deepEqual(r.b.input("4242-ledgerly", "viewer0002", "T1", click), { ok: true });
  // Another viewer (the thumbnail) gets neither.
  a = await r.b.frame("4242-ledgerly", "viewer0001", "thumb", null, -1);
  assert.equal(a.control, false);
  // Kept fresh while his lease is: rewritten after CONTROL_TOUCH_MS.
  const m0 = fs.readFileSync(file, "utf8");
  r.clock += 1000; await r.b.frame("4242-ledgerly", "viewer0002", "large", null, -1);
  r.clock += 1100; await r.b.frame("4242-ledgerly", "viewer0002", "large", null, -1);
  await r.b.tick();
  assert.notEqual(fs.readFileSync(file, "utf8"), m0);
  // Give back: the file goes, input refused again.
  assert.deepEqual(r.b.control("4242-ledgerly", "viewer0002", "T1", false), { ok: true, control: false });
  assert.ok(!fs.existsSync(file));
  assert.match(r.b.input("4242-ledgerly", "viewer0002", "T1", click).error, /isn't waiting/);
  // Closing the view releases it at once.
  r.b.control("4242-ledgerly", "viewer0002", "T1", true);
  r.b.unwatch("4242-ledgerly", "viewer0002");
  assert.ok(!fs.existsSync(file));
  // The lease running out releases it on the next tick.
  await r.b.frame("4242-ledgerly", "viewer0002", "large", null, -1);
  await r.b.frame("4242-ledgerly", "viewer0001", "thumb", null, -1);
  assert.equal(r.b.control("4242-ledgerly", "viewer0002", "T1", true).ok, true);
  r.clock += 1600; await r.b.frame("4242-ledgerly", "viewer0001", "thumb", null, -1);
  await r.b.tick();
  assert.ok(!fs.existsSync(file));
  // The view turned off: refused to take, and a held control is released on the next tick.
  await r.b.frame("4242-ledgerly", "viewer0002", "large", null, -1);
  assert.equal(r.b.control("4242-ledgerly", "viewer0002", "T1", true).ok, true);
  r.write("4242-ledgerly.json", { ...base, viewOff: true });
  await r.b.tick();
  assert.ok(!fs.existsSync(file));
  assert.equal(r.b.control("4242-ledgerly", "viewer0002", "T1", true).ok, false);
  assert.equal(r.b.control("../x", "viewer0002", "T1", true).ok, false);
});

test("Done and Needs you: the reason shows, Done answers the ask or ends his control, the lane is told on his click", async (t) => {
  const hands = [];
  const r = rig(t, { "4242-ledgerly.json": base }, { onHand: (who, what) => hands.push([who.login, what]) });
  await r.b.scan();
  const needs = path.join(r.dir, "needs"), doneFile = path.join(r.dir, "done", "4242-ledgerly"), ack = path.join(r.dir, "ack");
  await r.b.frame("4242-ledgerly", "viewer0002", "large", null, -1);
  await wait(5);
  r.sockets[0].emit("Page.screencastFrame", { data: "QUJD", sessionId: 1, metadata: { deviceWidth: 800, deviceHeight: 600 } });
  // Nothing asked: Done refused, nothing written.
  assert.match(r.b.done("4242-ledgerly", "viewer0002", "T1").error, /Nothing here/);
  assert.ok(!fs.existsSync(doneFile));
  // The agent asks with a reason: waiting, the reason one clean line, his input taken.
  fs.mkdirSync(needs, { mode: 0o700 });
  fs.writeFileSync(path.join(needs, "4242-ledgerly.json"), JSON.stringify({ since: new Date(1000).toISOString(), reason: "Sign in\nto Ledgerly" }));
  let a = await r.b.frame("4242-ledgerly", "viewer0002", "large", null, -1);
  assert.equal(a.waiting, true); assert.equal(a.input, true); assert.equal(a.reason, "Sign in to Ledgerly"); assert.equal(a.hold, null);
  await r.b.scan();
  assert.equal(r.b.view().find((v) => v.id === "4242-ledgerly").reason, "Sign in to Ledgerly");
  // A thumbnail viewer cannot answer it.
  await r.b.frame("4242-ledgerly", "viewer0001", "thumb", null, -1);
  assert.equal(r.b.done("4242-ledgerly", "viewer0001", "T1").ok, false);
  // His Done writes done/<id> and tells the lane.
  assert.deepEqual(r.b.done("4242-ledgerly", "viewer0002", "T1"), { ok: true, control: false });
  assert.ok(fs.existsSync(doneFile));
  assert.deepEqual(hands, [["ledgerly", "done"]]);
  // A bad needs file (not JSON, or too big) is no ask.
  fs.writeFileSync(path.join(needs, "4242-ledgerly.json"), "{nope");
  assert.equal((await r.b.frame("4242-ledgerly", "viewer0002", "large", null, -1)).waiting, false);
  fs.writeFileSync(path.join(needs, "4242-ledgerly.json"), JSON.stringify({ reason: "x".repeat(5000) }));
  assert.equal((await r.b.frame("4242-ledgerly", "viewer0002", "large", null, -1)).waiting, false);
  fs.rmSync(path.join(needs, "4242-ledgerly.json"));
  // Take control: told once ("took"), pausing until the agent acks, held while the ack is fresh, unsure without one.
  assert.equal(r.b.control("4242-ledgerly", "viewer0002", "T1", true).ok, true);
  assert.equal(r.b.control("4242-ledgerly", "viewer0002", "T1", true).ok, true);
  assert.deepEqual(hands.slice(1), [["ledgerly", "took"]]);
  assert.equal((await r.b.frame("4242-ledgerly", "viewer0002", "large", null, -1)).hold, "pausing");
  fs.mkdirSync(ack, { mode: 0o700 });
  fs.writeFileSync(path.join(ack, "4242-ledgerly"), "");
  const t0 = fs.statSync(path.join(ack, "4242-ledgerly")).mtimeMs;
  r.clock = t0 + 100;
  assert.equal((await r.b.frame("4242-ledgerly", "viewer0002", "large", null, -1)).hold, "held");
  r.clock = t0 + 6000;
  assert.equal((await r.b.frame("4242-ledgerly", "viewer0002", "large", null, -1)).hold, "unsure");
  // Done ends his control: the control file goes and the lane is told.
  assert.deepEqual(r.b.done("4242-ledgerly", "viewer0002", "T1"), { ok: true, control: false });
  assert.ok(!fs.existsSync(path.join(r.dir, "control", "4242-ledgerly")));
  assert.deepEqual(hands.slice(2), [["ledgerly", "done"]]);
  assert.equal(r.b.done("../x", "viewer0002", "T1").ok, false);
});

test("pasteFrom: awaits a clipboard whose readText answers a Promise (Electron 45), and still takes a plain string", async () => {
  assert.deepEqual(await B.pasteFrom({ readText: () => Promise.resolve("hunter2\n") }), { ev: { kind: "text", text: "hunter2" } });
  assert.deepEqual(await B.pasteFrom({ readText: () => "abc" }), { ev: { kind: "text", text: "abc" } });
  assert.match((await B.pasteFrom({ readText: () => Promise.resolve("") })).error, /no text/);
  assert.match((await B.pasteFrom(null)).error, /no text/);
  assert.match((await B.pasteFrom({ readText: () => Promise.reject(new Error("x")) })).error, /Couldn't read/);
  assert.match((await B.pasteFrom({ readText: () => { throw new Error("x"); } })).error, /Couldn't read/);
});

test("pasteEvent: the clipboard's text as one typed line, or an error in words", () => {
  assert.deepEqual(B.pasteEvent("hunter2\n"), { ev: { kind: "text", text: "hunter2" } });
  assert.deepEqual(B.pasteEvent("  a b  "), { ev: { kind: "text", text: "a b" } });
  assert.match(B.pasteEvent("").error, /no text/);
  assert.match(B.pasteEvent(null).error, /no text/);
  assert.match(B.pasteEvent("x".repeat(257)).error, /256/);
  assert.match(B.pasteEvent("a\nb").error, /one line/);
  assert.ok(B.inputEvents(B.pasteEvent("x".repeat(256)).ev, { w: 800, h: 600 }));
});

// ---------- a picture that keeps up (ruled 3:43 PM CST 2026-11-13: tall narrow full page, wrong scroll, flashes) ----------

test("oddShape: a full-page screenshot's stretched frame, never a real window", () => {
  assert.equal(B.oddShape({ w: 1400, h: 6300 }, { w: 1400, h: 1000 }), true);
  assert.equal(B.oddShape({ w: 1400, h: 1000 }, { w: 1400, h: 6300 }), false, "back to the window");
  assert.equal(B.oddShape({ w: 1400, h: 1200 }, { w: 1400, h: 1000 }), false, "a window made a little taller");
  assert.equal(B.oddShape({ w: 1400, h: 6300 }, null), true, "first frame: no window is over three times as tall as wide");
  assert.equal(B.oddShape({ w: 390, h: 844 }, null), false, "a phone-shaped page is real");
  assert.equal(B.oddShape(null, { w: 1400, h: 1000 }), false);
});

test("a move is one mouseMoved, built from the same fractions as a click", () => {
  assert.deepEqual(B.inputEvents({ kind: "move", x: 0.5, y: 0.2 }, { w: 1000, h: 500 }), [["Input.dispatchMouseEvent", { type: "mouseMoved", x: 500, y: 100 }]]);
  assert.equal(B.inputEvents({ kind: "move", x: 2, y: 0.2 }, { w: 1000, h: 500 }), null);
  assert.equal(B.inputEvents({ kind: "move", x: 0.5, y: 0.2 }, null), null);
});

test("after the last frame of a burst the screencast restarts once, so the picture is the page as it is now", async (t) => {
  const r = rig(t, { "4242-ledgerly.json": base }, { settleMs: 20 });
  await r.b.scan();
  await r.b.frame("4242-ledgerly", "viewer0001", "large", null, -1);
  const so = r.sockets[0], methods = () => so.sent.map((m) => m.method);
  so.emit("Page.screencastFrame", { data: "QUJD", sessionId: 1, metadata: { deviceWidth: 1400, deviceHeight: 1000 } });
  await wait(80);
  assert.deepEqual(methods(), ["Page.startScreencast", "Page.screencastFrameAck", "Page.stopScreencast", "Page.startScreencast"]);
  assert.equal(so.sent[3].params.maxWidth, 1600, "restarted at the size being watched");
  // The restart's frame: the same picture is not news, a new one is; neither asks for another restart.
  so.emit("Page.screencastFrame", { data: "QUJD", sessionId: 2, metadata: { deviceWidth: 1400, deviceHeight: 1000 } });
  let a = await r.b.frame("4242-ledgerly", "viewer0001", "large", null, 1);
  assert.equal(a.frame, null); assert.equal(a.seq, 1);
  await wait(80);
  assert.equal(methods().filter((m) => m === "Page.startScreencast").length, 2, "no restart loop on a still page");
  so.emit("Page.screencastFrame", { data: "REVG", sessionId: 3, metadata: { deviceWidth: 1400, deviceHeight: 1000 } });
  a = await r.b.frame("4242-ledgerly", "viewer0001", "large", null, 1);
  assert.equal(a.frame, "data:image/jpeg;base64,REVG"); assert.equal(a.seq, 2);
});

test("a stretched full-page frame is never shown: acked at once, a fresh one asked for; three in a row is the real page", async (t) => {
  const r = rig(t, { "4242-ledgerly.json": base }, { oddMs: 10 });
  await r.b.scan();
  await r.b.frame("4242-ledgerly", "viewer0001", "large", null, -1);
  const so = r.sockets[0];
  so.emit("Page.screencastFrame", { data: "QUJD", sessionId: 1, metadata: { deviceWidth: 1400, deviceHeight: 1000 } });
  await wait(20);
  const n = so.sent.length;
  so.emit("Page.screencastFrame", { data: "VEFMTA==", sessionId: 2, metadata: { deviceWidth: 1400, deviceHeight: 6300 } });
  assert.deepEqual(so.sent[n], { id: n + 1, method: "Page.screencastFrameAck", params: { sessionId: 2 } }, "acked without the hold");
  let a = await r.b.frame("4242-ledgerly", "viewer0001", "large", null, -1);
  assert.equal(a.frame, "data:image/jpeg;base64,QUJD", "the page's window stays up");
  await wait(40);
  assert.deepEqual(so.sent.slice(n + 1).map((m) => m.method), ["Page.stopScreencast", "Page.startScreencast"]);
  // His click still lands by the window's size, not the stretched one.
  r.write("4242-ledgerly.json", { ...base, waitingSince: 5 });
  assert.equal(r.b.input("4242-ledgerly", "viewer0001", "T1", { kind: "click", x: 0.5, y: 0.5 }).ok, true);
  assert.deepEqual(so.sent.at(-1).params, { type: "mouseReleased", x: 700, y: 500, button: "left", buttons: 0, clickCount: 1 });
  // A page that really is that tall: the third stretched frame in a row is held, the fourth shows.
  for (const id of [3, 4]) so.emit("Page.screencastFrame", { data: "VEFMTA==", sessionId: id, metadata: { deviceWidth: 1400, deviceHeight: 6300 } });
  a = await r.b.frame("4242-ledgerly", "viewer0001", "large", null, -1);
  assert.equal(a.frame, "data:image/jpeg;base64,QUJD");
  // The fourth is the page's real shape, but it was drawn for the window's box (a sliver): not shown either. The
  // screencast is asked again with a box that keeps the page's width, and that one's frame shows.
  const k = so.sent.length;
  so.emit("Page.screencastFrame", { data: "VEFMTA==", sessionId: 5, metadata: { deviceWidth: 1400, deviceHeight: 6300 } });
  a = await r.b.frame("4242-ledgerly", "viewer0001", "large", null, -1);
  assert.equal(a.frame, "data:image/jpeg;base64,QUJD");
  assert.deepEqual(so.sent.slice(k).map((m) => [m.method, m.params.maxWidth, m.params.maxHeight, m.params.sessionId]),
    [["Page.screencastFrameAck", undefined, undefined, 5], ["Page.stopScreencast", undefined, undefined, undefined], ["Page.startScreencast", 1400, 6300, undefined]]);
  so.emit("Page.screencastFrame", { data: "V0lERQ==", sessionId: 6, metadata: { deviceWidth: 1400, deviceHeight: 6300 } });
  a = await r.b.frame("4242-ledgerly", "viewer0001", "large", null, -1);
  assert.equal(a.frame, "data:image/jpeg;base64,V0lERQ==");
  await wait(40);
  assert.equal(so.sent.filter((m) => m.method === "Page.startScreencast").at(-1).params.maxHeight, 6300, "a later restart keeps the tall box");
  // Back to a window: the tall box's frame is not shown, the window's box is asked for again.
  so.emit("Page.screencastFrame", { data: "QkFDSw==", sessionId: 7, metadata: { deviceWidth: 1400, deviceHeight: 1000 } });
  assert.deepEqual([so.sent.at(-1).method, so.sent.at(-1).params.maxWidth, so.sent.at(-1).params.maxHeight], ["Page.startScreencast", 1600, 1600]);
  a = await r.b.frame("4242-ledgerly", "viewer0001", "large", null, -1);
  assert.equal(a.frame, "data:image/jpeg;base64,V0lERQ==");
});

test("castSize: a very tall page keeps its width; any other page gets the plain box", () => {
  const thumb = { format: "jpeg", quality: 80, maxWidth: 640, maxHeight: 640, everyNthFrame: 1 };
  const large = { ...thumb, maxWidth: 1600, maxHeight: 1600 };
  assert.equal(B.castSize(thumb, { w: 1500, h: 913 }, 4e6), thumb);
  assert.equal(B.castSize(thumb, { w: 390, h: 780 }, 4e6), thumb, "exactly twice as tall: a phone-shaped page");
  assert.equal(B.castSize(thumb, null, 4e6), thumb);
  // Measured 2026-12-10: 1500×30000 in a 640×640 box came back 32 px wide.
  assert.deepEqual(B.castSize(thumb, { w: 1500, h: 8000 }, 4e6), { ...thumb, maxWidth: 640, maxHeight: 3414 }, "the full thumb width when it fits the pixels");
  const t = B.castSize(thumb, { w: 1500, h: 30000 }, 4e6);
  assert.deepEqual([t.maxWidth, t.maxHeight], [447, 8940]);
  assert.ok(t.maxWidth * t.maxHeight <= 4e6);
  const l = B.castSize(large, { w: 1500, h: 30000 }, 16e6);
  assert.deepEqual([l.maxWidth, l.maxHeight], [894, 17880]);
  assert.deepEqual([B.castSize(large, { w: 1500, h: 8000 }, 16e6).maxWidth, B.castSize(large, { w: 1500, h: 8000 }, 16e6).maxHeight], [1500, 8000], "never wider than the page");
  assert.equal(l.format, "jpeg"); assert.equal(l.quality, 80);
});

test("a restarted stream's first frame is newer than the one a page still holds", async (t) => {
  const r = rig(t, { "4242-ledgerly.json": base });
  await r.b.scan();
  await r.b.frame("4242-ledgerly", "viewer0001", "thumb", null, -1);
  r.sockets[0].emit("Page.screencastFrame", { data: "QUJD", sessionId: 1 });
  r.sockets[0].emit("Page.screencastFrame", { data: "REVG", sessionId: 1 });
  let a = await r.b.frame("4242-ledgerly", "viewer0001", "thumb", null, -1);
  const held = a.seq;
  r.b.unwatch("4242-ledgerly", "viewer0001");
  a = await r.b.frame("4242-ledgerly", "viewer0001", "thumb", null, held);
  assert.equal(a.state, "starting");
  r.sockets[1].emit("Page.screencastFrame", { data: "R0hJ", sessionId: 1 });
  a = await r.b.frame("4242-ledgerly", "viewer0001", "thumb", null, held);
  assert.equal(a.frame, "data:image/jpeg;base64,R0hJ"); assert.ok(a.seq > held);
});

test("createBrowsers: no folder (config browsersDir unset) is refused, never a guessed default", () => {
  assert.throws(() => createBrowsers({ keys: [] }), /no dir/);
  assert.equal(require("../src/main/browsers").DIR, undefined);
});

test("Mac: a pinch on the enlarged live view zooms the picture, a scroll pans it while zoomed, and at 1x still scrolls the browser (G3)", () => {
  const fs = require("fs"), path = require("path"), vm = require("vm");
  const src = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "browserview.js"), "utf8");
  const from = src.indexOf("let bvWheelAt = 0"), fn = src.slice(from, src.indexOf("document.addEventListener(\"wheel\", bvWheel", from));
  const calls = [], bvPinch = { z: 1, x: 0, y: 0 };
  const ctx = { window: {}, bvOverlay: {}, bvPinch, CRImgZoom: require("../src/lib/imgzoom"), Date,
    bvZoomTo: (z, x, y) => { calls.push(["zoom", Math.round(z * 100) / 100, x, y]); bvPinch.z = Math.max(1, Math.min(4, z)); },
    bvZoomApply: () => calls.push(["pan", bvPinch.x, bvPinch.y]), bvTakes: () => true, bvFrac: () => ({ x: 0.5, y: 0.5 }), bvSend: (ev) => calls.push(["send", ev.dy]) };
  vm.runInNewContext(fn + "; this.bvWheel = bvWheel;", ctx);
  let stopped = 0;
  const ev = (o) => ({ deltaX: 0, deltaY: 0, deltaMode: 0, clientX: 200, clientY: 150, ctrlKey: false, preventDefault: () => stopped++,
    target: { closest: (q) => (q === "[data-bv-stage]" || q === "[data-bv-big]" ? {} : null) }, ...o });
  ctx.bvWheel(ev({ deltaY: 30 }));
  assert.deepEqual(calls, [["send", 30]], "at 1x a scroll goes into the browser, as before");
  ctx.bvWheel(ev({ ctrlKey: true, deltaY: -40 }));
  assert.deepEqual(calls[1], ["zoom", 1.49, 200, 150], "a pinch out zooms about the pointer");
  ctx.bvWheel(ev({ deltaX: 10, deltaY: 25 }));
  assert.deepEqual(calls[2], ["pan", -10, -25], "zoomed: a two-finger scroll pans the picture");
  assert.equal(calls.filter((c) => c[0] === "send").length, 1, "and nothing more is sent to the browser");
  ctx.window.CR_PHONE = true; bvPinch.z = 1;
  ctx.bvWheel(ev({ ctrlKey: true, deltaY: -40 }));
  assert.equal(calls.filter((c) => c[0] === "zoom").length, 1, "never on the phone, which has its own fingers");
});
