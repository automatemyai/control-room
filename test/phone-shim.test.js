"use strict";
// The phone's window.cr (src/phone/shim.js) offers exactly the methods preload.js gives the app window, calls the
// phone API the way the server expects (POST /api/<method>, JSON args, X-CR: 1), refuses what is not on the phone,
// keeps the Mac's window layout off the phone, opens the Face ID sheet in place on a 401 (never resending a write),
// and pages chat history over the wire.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { ROUTES } = require("../src/main/phone/routes");
const { STEPS } = require("../src/addons/flush/lib");

const SRC = path.join(__dirname, "..", "src");
const read = (p) => fs.readFileSync(path.join(SRC, p), "utf8");
const plain = (x) => JSON.parse(JSON.stringify(x)); // objects made inside the vm context have its prototypes

function preloadMethods() {
  let exposed = null;
  const electron = { contextBridge: { exposeInMainWorld: (name, obj) => { assert.equal(name, "cr"); exposed = obj; } }, ipcRenderer: {}, webUtils: {} };
  vm.runInNewContext(read("main/preload.js"), { require: (m) => (m === "electron" ? electron : assert.fail(m)) });
  return Object.keys(exposed).sort();
}

// The shim in a bare context: fetch and EventSource are recorded, storage is a Map.
function loadShim({ respond = () => ({ status: 200, body: {} }), prefs = {}, extra = {} } = {}) {
  const fetches = [], sources = [], replaced = [];
  const ctx = {
    console, setTimeout, clearTimeout, Promise, JSON, String, Object, Array, Error, Set,
    document: { addEventListener() {}, documentElement: { classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } } }, visibilityState: "visible" },
    addEventListener() {}, dispatchEvent() {}, CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } },
    Intl, URL, Math, Number, Date, isFinite,
    localStorage: { getItem: (k) => (k in prefs ? prefs[k] : null), setItem: (k, v) => { prefs[k] = String(v); }, removeItem: (k) => { delete prefs[k]; },
      get length() { return Object.keys(prefs).length; }, key: (i) => Object.keys(prefs)[i] ?? null },
    location: { replace: (u) => replaced.push(u) },
    navigator: { clipboard: { writeText: async () => {} } },
    fetch: async (url, opts) => {
      const body = opts.body === undefined ? null : JSON.parse(opts.body); // the sign-out on Remove sends none
      fetches.push({ url, opts, body });
      const r = respond(url, body);
      return { status: r.status, ok: r.status >= 200 && r.status < 300, json: async () => r.body };
    },
    EventSource: class {
      constructor(url, init) { this.url = url; this.init = init; this.args = arguments.length; this.readyState = 0; this.on = {}; sources.push(this); }
      addEventListener(type, fn) { this.on[type] = fn; }
      close() {}
    },
    ...extra,
  };
  ctx.EventSource.CLOSED = 2;
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read("lib/conn.js"), ctx); // the page loads it just before the shim
  vm.runInContext(read("phone/shim.js"), ctx);
  return { cr: ctx.cr, ctx, fetches, sources, replaced, prefs };
}

test("the phone's window.cr has exactly preload.js's methods", () => {
  const { cr, ctx } = loadShim();
  assert.deepEqual(Object.keys(cr).sort(), preloadMethods());
  assert.equal(ctx.CR_PHONE, true);
});

test("every phone API call the shim makes is a route the server serves", () => {
  const src = read("phone/shim.js");
  // call()/fire(), plus the update wait's own probe (a bare fetch: no sign-in sheet, a 2.5 s timeout), plus the routes
  // Run's two helpers are handed by name (runPrepareBy: the prepare; runStartBy: the start and its cancel).
  const used = new Set([...src.matchAll(/\b(?:call|fire)\("(\w+)"|\bnet\(VIEW, "\/api\/(\w+)", \{ method: "POST"/g)].map((m) => m[1] || m[2]));
  for (const m of src.matchAll(/\brun(?:Prepare|Start)By\("(\w+)"(?:, "(\w+)")?/g)) { used.add(m[1]); if (m[2]) used.add(m[2]); }
  assert.ok(used.size >= 10);
  for (const name of used) assert.ok(name in ROUTES, name);
  // …and every route has a caller on the phone, except transcriptItems (the phone reads chats in pages: transcriptPage).
  // The Mac's focused pane is not a route at all: the phone reports its own (phoneFocus).
  assert.ok(!("focus" in ROUTES));
  for (const name of Object.keys(ROUTES)) if (name !== "transcriptItems") assert.ok(used.has(name), name);
});

test("calls are POST /api/<method> with JSON args and X-CR: 1, and return main's answer as is", async () => {
  const { cr, fetches } = loadShim({ respond: (url) => (url === "/api/send" ? { status: 200, body: { ok: true } } : { status: 200, body: { ok: false, error: "x" } }) });
  assert.deepEqual(await cr.send("A", "hi"), { ok: true });
  const f = fetches[0];
  assert.equal(f.url, "/api/send");
  assert.equal(f.opts.method, "POST");
  assert.equal(f.opts.headers["X-CR"], "1");
  assert.equal(f.opts.credentials, "same-origin");
  assert.deepEqual(f.body, { args: ["A", "hi"] });
  assert.deepEqual(await cr.answer("A", "fp", { option: 1 }), { ok: false, error: "x" });
  assert.deepEqual(fetches[1].body, { args: ["A", "fp", { option: 1 }] });
});

test("Open in Terminal, the Mac's file picker and pairing answer 'Not on the phone' and send nothing", async () => {
  const { cr, fetches } = loadShim();
  for (const m of ["runOpen", "laneOpen", "pickFiles", "pairPhone", "forgetPhones", "phones", "forgetPhone"]) {
    assert.deepEqual(plain(await cr[m]("A", "x")), { ok: false, error: "Not on the phone" }, m);
  }
  assert.equal(fetches.length, 0);
});

test("Run on the phone: prepare keeps the Face ID options; the Run tap asks Face ID at once and sends only token + assertion", async () => {
  const { cr, ctx, fetches } = loadShim({ respond: (url) => (url === "/api/phoneRunPrepare"
    ? { status: 200, body: { ok: true, token: "t1", command: "ls", cwd: "/x", lane: "E", risks: [], webauthn: { challenge: "c1" } } }
    : { status: 200, body: { ok: true, run: { id: "abcd1234ef" } } }) });
  const asked = [];
  ctx.SimpleWebAuthnBrowser = { startAuthentication: (o) => { asked.push(o.optionsJSON.challenge); return Promise.resolve({ id: "cred-1", challenge: "c1" }); } };
  const p = await cr.runPrepare("E", "ls");
  assert.deepEqual(plain(p), { ok: true, token: "t1", command: "ls", cwd: "/x", lane: "E", risks: [] });
  const started = cr.runStart("t1");
  assert.deepEqual(asked, ["c1"], "Face ID is asked inside the tap's own step, before any network wait");
  assert.deepEqual(plain(await started), { ok: true, run: { id: "abcd1234ef" } });
  assert.deepEqual(fetches.map((f) => [f.url, f.body.args]), [["/api/phoneRunPrepare", ["E", "ls"]], ["/api/phoneRunStart", ["t1", { id: "cred-1", challenge: "c1" }]]]);
  // A second start of the same token has no options left: nothing is sent.
  assert.match((await cr.runStart("t1")).error, /expired/);
  assert.equal(fetches.length, 2);
});

test("Run on the phone: Face ID cancelled → nothing starts and the token is cancelled", async () => {
  const { cr, ctx, fetches } = loadShim({ respond: (url) => (url === "/api/phoneRunPrepare"
    ? { status: 200, body: { ok: true, token: "t2", webauthn: { challenge: "c2" } } } : { status: 200, body: { ok: true } }) });
  ctx.SimpleWebAuthnBrowser = { startAuthentication: () => Promise.reject(Object.assign(new Error("no"), { name: "NotAllowedError" })) };
  await cr.runPrepare("E", "ls");
  assert.match((await cr.runStart("t2")).error, /cancelled/);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(fetches.map((f) => f.url), ["/api/phoneRunPrepare", "/api/runCancel"]);
});

test("the snapshot leaves out the Mac's window layout and carries the phone's own theme", async () => {
  const { cr, fetches } = loadShim({ prefs: { "cr.phone.theme": "forest" },
    respond: () => ({ status: 200, body: { roster: [], settings: { theme: "studio", layout: { panes: ["A"], focused: "A" }, railWidth: 300, alertStuck: true } } }) });
  const s = await cr.snapshot();
  assert.deepEqual(plain(s.settings), { theme: "forest", alertStuck: true });
  // Theme and appearance stay on the phone; the Mac's window settings never leave it.
  cr.setSetting("theme", "rose"); cr.setSetting("appearance", "dark"); cr.setSetting("layout", { panes: [] }); cr.setSetting("railWidth", 300);
  cr.setSetting("alertStuck", false);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(fetches.slice(1).map((f) => [f.url, f.body.args]), [["/api/setSetting", ["alertStuck", false]]]);
});

test("a 401 opens the Face ID sheet in place: no page change, the write is not resent, a read throws", async () => {
  let reauth = 0;
  const { cr, ctx, fetches, replaced } = loadShim({ respond: () => ({ status: 401, body: { ok: false } }) });
  ctx.crReauth = () => { reauth++; };
  const r = await cr.send("A", "x");
  assert.equal(r.ok, false);
  assert.equal(r.signedOut, true);
  assert.match(r.error, /signed out/i);
  assert.match(r.error, /nothing was sent/);
  assert.equal(reauth, 1);
  assert.deepEqual(replaced, [], "the page stays: drafts and the open chat are kept");
  await new Promise((res) => setTimeout(res, 30));
  assert.equal(fetches.filter((f) => f.url === "/api/send").length, 1, "never retried by itself");
  await assert.rejects(cr.transcriptItems("A"), /signed out/i);
  assert.equal(reauth, 2);
});

test("after signing in again, crResync reads fresh state with automatic calls that don't count as his activity", async () => {
  const { ctx, fetches } = loadShim({ respond: (url) => (url === "/api/snapshot" ? { status: 200, body: { roster: [], settings: {} } }
    : { status: 200, body: { items: [{ seq: 9 }], more: false, before: null } }) });
  await ctx.cr.transcriptItems("A");
  assert.equal(fetches[0].opts.headers["X-CR-Auto"], undefined, "opening a chat is his");
  await ctx.crResync();
  const auto = fetches.slice(1);
  assert.deepEqual(auto.map((f) => f.url), ["/api/snapshot", "/api/transcriptPage"]);
  for (const f of auto) assert.equal(f.opts.headers["X-CR-Auto"], "1", f.url);
});

test("a chat opens with the newest 80 items; older pages come from the cursor until there are none", async () => {
  const pages = { null: { items: [{ seq: 101 }, { seq: 102 }], more: true, before: 101 }, 101: { items: [{ seq: 50 }], more: false, before: null } };
  const { ctx, fetches } = loadShim({ respond: (url, body) => ({ status: 200, body: pages[String(body.args[1])] }) });
  assert.deepEqual(plain(await ctx.cr.transcriptItems("A")), [{ seq: 101 }, { seq: 102 }]);
  assert.deepEqual(fetches[0].body.args, ["A", null, 80]);
  assert.equal(ctx.crHasOlder("A"), true);
  assert.deepEqual(plain(await ctx.crOlder("A")), { items: [{ seq: 50 }], more: false });
  assert.deepEqual(fetches[1].body.args, ["A", 101, 80]);
  assert.equal(ctx.crHasOlder("A"), false);
  assert.equal(await ctx.crOlder("A"), null);
  assert.equal(fetches.length, 2);
});

test("the phone's flush steps match lib/flush.js", () => {
  const m = /const FLUSH_STEPS = (\[[^\]]+\]);/.exec(read("addons/flush/renderer.js"));
  assert.ok(m);
  assert.deepEqual(JSON.parse(m[1]), STEPS);
});

test("the phone page loads the shim first and every renderer script the desktop page loads, but keys.js, onboard.js, lanedrop.js and panedrag.js", () => {
  const phone = read("phone/index.html"), desk = read("renderer/index.html");
  const srcs = (html) => [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1].replace(/^\/|^\.\.\//, ""));
  const p = srcs(phone), d = srcs(desk);
  assert.equal(p[0], "lib/conn.js"); // the connection state the shim keeps (SPEC "When the Mac goes away")
  assert.equal(p[1], "lib/phonemacs.js"); // the phone's own list of Macs: the shim reads the Mac in view from it
  assert.equal(p[2], "phone/sse.js"); // the neutral page's event reader (phonePages): the shim's connect() uses it
  assert.equal(p[3], "phone/shim.js");
  assert.equal(p[p.length - 1], "phone/phone.js");
  // The phone's own parts load after every desktop script, just before phone.js; the passkey library comes with
  // them (the in-place Face ID sheet, phone/resign.js).
  const VENDOR = "vendor/simplewebauthn-browser.umd.min.js";
  const mid = p.slice(4, -1), firstOwn = mid.findIndex((s) => s.startsWith("phone/") || s === VENDOR);
  const QR = "vendor/jsQR.js"; // the neutral page's camera reads a Mac's pairing code with it (phone/pair.js)
  const own = mid.slice(firstOwn).filter((s) => s !== VENDOR && s !== QR);
  assert.ok(own.every((s) => s.startsWith("phone/")), own.join(" "));
  for (const f of ["phone/viewport.js", "phone/swipeback.js", "phone/resign.js", "phone/drafts.js", "phone/paging.js",
    "phone/presence.js", "phone/swipe.js", "phone/alerts.js", "phone/pair.js"]) assert.ok(own.includes(f), f);
  assert.ok(mid.indexOf(QR) > mid.indexOf("phone/resign.js") && mid.indexOf(QR) < mid.indexOf("phone/pair.js"));
  assert.ok(mid.indexOf(VENDOR) >= firstOwn && mid.indexOf(VENDOR) < mid.indexOf("phone/resign.js"));
  // The Mac also loads the phone's drafts.js (drafts survive a restart there too); the phone loads it with its own parts.
  // The first-open page (onboard.js) is the Mac's own: a first open has no paired phone. lanedrop.js too: the phone has no rail. panedrag.js: the phone shows one chat.
  assert.deepEqual(mid.slice(0, firstOwn), d.filter((s) => !["keys.js", "onboard.js", "lanedrop.js", "panedrag.js", "phone/drafts.js"].includes(s)));
});

test("the shim offers pull to refresh as crResync: fresh snapshot, then the stream reopened (no page reload)", async () => {
  const { ctx, fetches, sources, replaced } = loadShim({ respond: () => ({ status: 200, body: { roster: [], settings: {} } }) });
  assert.equal(typeof ctx.crResync, "function");
  const got = [];
  ctx.cr.onState((s) => got.push(s));
  const before = sources.length;
  await ctx.crResync();
  assert.equal(fetches[fetches.length - 1].url, "/api/snapshot");
  assert.equal(sources.length, before + 1, "a new event stream");
  assert.equal(got.length, 1, "the fresh state reached the page");
  assert.deepEqual(replaced, []);
});

// His 8:17 PM CST 2026-11-10 screenshot: the open chat stopped getting transcript pushes while state pushes kept coming.
test("an open chat behind the Mac's lastSeq for LAG_MS is refetched; one caught up by a push is not", async () => {
  const timers = [];
  const extra = { setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimeout() {} };
  let page = [{ seq: 10 }, { seq: 11 }];
  const { ctx, fetches, sources } = loadShim({ extra,
    respond: () => ({ status: 200, body: { items: page, more: false, before: null } }) });
  const got = [];
  ctx.cr.onTranscript((t) => got.push(plain(t)));
  ctx.cr.onState(() => {});
  await ctx.cr.transcriptItems("A");
  page = [{ seq: 10 }, { seq: 11 }, { seq: 12 }, { seq: 13 }];
  const es = sources[sources.length - 1];
  const state = (seq) => es.on.state({ data: JSON.stringify({ settings: {}, agents: { A: { lastSeq: seq } } }) });
  const lag = () => timers.filter((t) => t.ms === 2000);

  state(11); // caught up: no timer
  assert.equal(lag().length, 0);

  state(13); // behind: one timer; a second state while it waits adds none
  state(13);
  assert.equal(lag().length, 1);
  await lag()[0].fn();
  assert.deepEqual(fetches.map((f) => f.url), ["/api/transcriptPage", "/api/transcriptPage"]);
  assert.equal(fetches[1].opts.headers["X-CR-Auto"], "1", "never his activity");
  assert.deepEqual(got.pop(), { key: "A", items: [{ seq: 12 }, { seq: 13 }], reset: false }, "only what came after, as a push");

  // Behind again, but the push arrives inside LAG_MS: nothing fetched.
  state(14);
  es.on.transcript({ data: JSON.stringify({ key: "A", items: [{ seq: 14 }], reset: false }) });
  await lag()[1].fn();
  assert.equal(fetches.length, 2);
});

// His 8:04 AM Central 2026-12-05 screenshot: B reached the phone only as a reset push (never fetched), so a resync
// skipped it and opening it reused the copy with a hole; his bubble stayed dim. Now it is re-read when he opens it.
test("a chat held only from a reset push is re-read on its next open after a resync, the open one in the resync", async () => {
  let page = { items: [{ seq: 5, t: "a" }, { seq: 9, t: "his" }, { seq: 10, t: "reply" }], more: false, before: null };
  const { ctx, fetches, sources } = loadShim({ respond: (url) => ({ status: 200, body: url === "/api/snapshot" ? { settings: {}, agents: {} } : page }) });
  const got = [];
  ctx.cr.onTranscript((t) => got.push(plain(t)));
  ctx.cr.onState(() => {});
  sources[sources.length - 1].on.transcript({ data: JSON.stringify({ key: "B", items: [{ seq: 5, t: "a" }], reset: true }) });
  sources[sources.length - 1].on.transcript({ data: JSON.stringify({ key: "C", items: [{ seq: 7, t: "c" }], reset: true }) });
  ctx.cr.focus("C"); // open while the stream drops
  const n = fetches.length;
  await ctx.crResync();
  const pages = () => fetches.slice(n).filter((f) => f.url === "/api/transcriptPage").map((f) => f.body.args[0]);
  assert.deepEqual(pages(), ["C"], "the open chat is re-read in the resync; B waits for its open");
  ctx.cr.focus("B");
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(pages(), ["C", "B"]);
  assert.deepEqual(got.pop(), { key: "B", items: [{ seq: 9, t: "his" }, { seq: 10, t: "reply" }], reset: false }, "the hole filled");
  ctx.cr.focus("C"); ctx.cr.focus("B");
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(pages(), ["C", "B"], "an open is no fetch once fresh");
  await ctx.crResync();
  assert.deepEqual(pages().slice(2).sort(), ["B", "C"], "both are re-read in every resync from now on");
  ctx.cr.focus(null); // ends the 45 s focus beat
});

// His 9:19 PM CST 2026-11-10 report: the phone chat scrolled up on its own. A refetch that still overlaps what the
// phone holds appends (older pages and the cursor stay); one that does not (the app restarted, a gap) resets.
test("a resync keeps older pages when the newest page overlaps the phone's newest item; resets when it does not", async () => {
  let page = { items: [{ seq: 90, t: "a" }, { seq: 91, t: "b" }], more: true, before: 90 };
  const { ctx, fetches } = loadShim({ respond: (url) => ({ status: 200, body: url === "/api/snapshot" ? { settings: {}, agents: {} } : page }) });
  const got = [];
  ctx.cr.onTranscript((t) => got.push(plain(t)));
  ctx.cr.onState(() => {});
  await ctx.cr.transcriptItems("A");
  page = { items: [{ seq: 91, t: "b" }, { seq: 92, t: "c" }], more: true, before: 91 };
  await ctx.crResync();
  assert.deepEqual(got.pop(), { key: "A", items: [{ seq: 92, t: "c" }], reset: false });
  page = { items: [{ seq: 10, t: "x" }], more: false, before: null };
  const n = fetches.length;
  await ctx.crOlder("A"); // the cursor is still the first page's (90), not the refetch's (91)
  assert.equal(fetches[n].body.args[1], 90);

  page = { items: [{ seq: 1, t: "new run" }, { seq: 2, t: "b" }], more: false, before: null };
  await ctx.crResync();
  assert.deepEqual(got.pop(), { key: "A", items: [{ seq: 1, t: "new run" }, { seq: 2, t: "b" }], reset: true });
});

// ---------- One phone app, every Mac directly (SPEC "One phone, every Mac directly"), the shim's part ----------

const PM = require("../src/lib/phonemacs");
const HOME = "desk.example.ts.net", LAP = "laptop.example.ts.net", API = "ab12cd";
// The page as the home Mac serves it in direct mode: the cr-phone-api meta, its own host, the phone's list of Macs.
function loadDirect({ view = "", hash = "", search = "", api = API, respond, prefs = {}, lib = true } = {}) {
  const replaced = [];
  const p = { "cr.phone.macs": JSON.stringify([{ name: "Laptop", host: LAP }]), ...(view ? { "cr.phone.mac": view } : {}), ...prefs };
  const doc = { addEventListener() {}, documentElement: { classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } } }, visibilityState: "visible",
    querySelector: (sel) => (api && sel === 'meta[name="cr-phone-api"]' ? { content: api } : null) };
  const out = loadShim({ respond, prefs: p, extra: { ...(lib ? { CRPhoneMacs: PM } : {}), document: doc, location: { hostname: HOME, hash, search, replace: (u) => replaced.push(u) } } });
  return { ...out, replaced, prefs: p };
}
const snapOk = (url) => ({ status: 200, body: url.endsWith("/api/snapshot") ? { roster: [], settings: {}, phoneApi: API, update: { kind: "relaunch", page: "p2", run: "r1" }, link: { me: "Desk" } } : { ok: true } });

test("direct: off without the page's meta or the lib, and with the home Mac in view every call is as before", async () => {
  for (const o of [{ api: "" }, { lib: false }, {}]) {
    const { cr, ctx, fetches, sources } = loadDirect({ ...o, view: o.api === "" || o.lib === false ? LAP : "", respond: snapOk });
    await cr.send("A", "hi");
    cr.onState(() => {});
    assert.equal(fetches[0].url, "/api/send");
    assert.equal(fetches[0].opts.credentials, "same-origin");
    assert.equal(sources[0].url, "/api/events");
    assert.equal(sources[0].args, 1, "the home stream keeps the one-argument form");
    assert.equal(ctx.crMac.view, "");
    assert.equal(ctx.crMac.base, "");
    assert.equal(ctx.crMac.direct, !("api" in o) && !("lib" in o));
  }
});

test("direct: a paired Mac in view gets every call, the probe and the stream at its address, with credentials", async () => {
  const { cr, ctx, fetches, sources, prefs } = loadDirect({ view: LAP, respond: snapOk });
  assert.equal(ctx.crMac.view, LAP);
  const s = await cr.snapshot();
  assert.deepEqual(plain(s.update), { kind: "relaunch", page: null, run: "r1" }, "the Mac in view's update, its page id dropped (never this page's reload)");
  await cr.send("A", "hi");
  cr.onState(() => {});
  await ctx.crResync();
  for (const f of fetches) { assert.ok(f.url.startsWith("https://" + LAP + "/api/"), f.url); assert.equal(f.opts.credentials, "include", f.url); }
  assert.deepEqual(fetches.map((f) => f.url.slice(("https://" + LAP).length)), ["/api/snapshot", "/api/send", "/api/snapshot"]);
  assert.equal(sources[0].url, "https://" + LAP + "/api/events");
  assert.deepEqual(plain(sources[0].init), { withCredentials: true });
  assert.equal(ctx.crMac.everState(), true);
  assert.equal(prefs["cr.phone.lastSeen"], undefined, "the offline screen's time is the home Mac's");
  assert.equal(prefs["cr.phone.look"], undefined);
  assert.equal(prefs["cr.phone.home"], undefined, "another Mac's name for itself is never the home Mac's");
});

test("direct: updates go to the Mac in view; its Check answer drops the page id", async () => {
  const { cr, ctx, fetches } = loadDirect({ view: LAP, respond: (url) => ({ status: 200, body: url.endsWith("/api/phoneUpdateStatus") ? { ok: true, run: "r2" }
    : { ok: true, update: { kind: "relaunch", page: "p9", run: "r1" } } }) });
  await cr.updateApply(); await cr.updateFetch();
  const c = await cr.updateCheck();
  assert.deepEqual(plain(c.update), { kind: "relaunch", page: null, run: "r1" });
  assert.deepEqual(plain(await ctx.crUpdateStatus()), { run: "r2" });
  assert.deepEqual(fetches.map((f) => f.url), ["/api/phoneUpdateApply", "/api/phoneUpdateFetch", "/api/phoneUpdateCheck", "/api/phoneUpdateStatus"].map((u) => "https://" + LAP + u));
  for (const f of fetches) assert.equal(f.opts.credentials, "include");
  // The home Mac in view: as before.
  const home = loadDirect({ respond: (url) => ({ status: 200, body: { ok: true, update: { kind: "page", page: "p9" } } }) });
  assert.deepEqual(plain((await home.cr.updateCheck()).update), { kind: "page", page: "p9" });
  assert.equal(home.fetches[0].url, "/api/phoneUpdateCheck");
});

test("direct: alerts are always the home Mac's; their failure there opens no sheet and starts no probe", async () => {
  let reauth = 0;
  const { ctx, fetches } = loadDirect({ view: LAP, respond: (url) => (url.startsWith("https://") ? { status: 200, body: { ok: true } } : { status: 401, body: {} }) });
  ctx.crReauth = () => { reauth++; };
  const answers = [await ctx.crPush.key("e"), await ctx.crPush.subscribe({}), await ctx.crPush.unsubscribe("e")];
  assert.deepEqual(fetches.map((f) => f.url), ["/api/pushKey", "/api/pushSubscribe", "/api/pushUnsubscribe"]);
  for (const f of fetches) assert.equal(f.opts.credentials, "same-origin");
  for (const a of answers) { assert.equal(a.ok, false); assert.equal(a.signedOut, true); }
  assert.equal(reauth, 0);
  assert.equal(ctx.crConn.state().mode, "online");
  // With the home Mac in view the same 401 is the page's own session ending: the sheet opens.
  const home = loadDirect({ respond: () => ({ status: 401, body: {} }) });
  home.ctx.crReauth = () => { reauth++; };
  await home.ctx.crPush.key("e");
  assert.equal(reauth, 1);
});

test("direct: the home Mac's name is kept from its own snapshot", async () => {
  const { cr, prefs } = loadDirect({ respond: snapOk });
  const s = await cr.snapshot();
  assert.deepEqual(plain(s.update), { kind: "relaunch", page: "p2", run: "r1" }, "the home Mac in view: its update as is");
  assert.equal(prefs["cr.phone.home"], "Desk");
  assert.ok(prefs["cr.phone.look"]);
});

test("direct: a Mac on another phone API is marked and the phone goes back to the home Mac, in the first read and in a resync", async () => {
  const other = (url) => ({ status: 200, body: url.endsWith("/api/snapshot") ? { roster: [], settings: {}, phoneApi: "ff00" } : { ok: true } });
  const a = loadDirect({ view: LAP, respond: other });
  let done = false;
  a.cr.snapshot().then(() => { done = true; });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(done, false, "the page is leaving: nothing is drawn from that Mac");
  assert.deepEqual(a.replaced, ["/"]);
  assert.equal(a.prefs["cr.phone.mac"], undefined);
  assert.deepEqual(JSON.parse(a.prefs["cr.phone.old"]), { [LAP]: "ff00" });

  let api = API;
  const b = loadDirect({ view: LAP, respond: (url) => ({ status: 200, body: url.endsWith("/api/snapshot") ? { roster: [], settings: {}, ...(api ? { phoneApi: api } : {}) } : { ok: true } }) });
  const got = [];
  b.cr.onState((s) => got.push(s));
  await b.ctx.crResync();
  assert.equal(got.length, 1);
  api = ""; // that Mac was put back on a build with no direct mode
  await b.ctx.crResync();
  assert.equal(got.length, 1, "its state is not drawn");
  assert.deepEqual(b.replaced, ["/"]);
  assert.deepEqual(JSON.parse(b.prefs["cr.phone.old"]), { [LAP]: "0" });
});

test("direct: an alert or a deep link always opens the home Mac, and the stored view is dropped", () => {
  for (const o of [{ hash: "#open=A" }, { search: "?open=A" }]) {
    const { ctx, prefs } = loadDirect({ view: LAP, ...o });
    assert.equal(ctx.crMac.view, "");
    assert.equal(prefs["cr.phone.mac"], undefined);
  }
  assert.equal(loadDirect({ view: "mini.example.ts.net" }).ctx.crMac.view, "", "a Mac the phone never paired is never in view");
});

test("direct: ask, show, add and remove", async () => {
  let status = 200, api = API;
  const { ctx, fetches, replaced, prefs } = loadDirect({ prefs: { ["cr.phone.draft@" + LAP + ".A"]: "x", "cr.phone.draft.A": "home", ["cr.phone.scope." + LAP]: "tailnet" },
    respond: () => ({ status, body: { roster: [], settings: {}, phoneApi: api } }) });
  const m = ctx.crMac;
  assert.equal(await m.ask("x.other-example.ts.net"), "off");
  assert.equal(await m.ask(HOME), "off");
  assert.equal(fetches.length, 0, "never a call to a host outside the home Mac's tailnet");
  assert.equal(await m.ask(LAP), "ok");
  assert.equal(fetches[0].url, "https://" + LAP + "/api/snapshot");
  assert.equal(fetches[0].opts.credentials, "include");
  assert.equal(fetches[0].opts.headers["X-CR-Auto"], "1");
  api = "ff"; assert.equal(await m.ask(LAP), "old");
  assert.deepEqual(plain(m.old()), { [LAP]: "ff" });
  assert.equal(await m.show(LAP), "old");
  assert.deepEqual(replaced, [], "a Mac on another phone API is never put in view");
  api = API; assert.equal(await m.ask(LAP), "ok");
  assert.deepEqual(plain(m.old()), {}, "the mark clears once it matches");
  status = 503; assert.equal(await m.show(LAP), "off");
  assert.equal(prefs["cr.phone.mac"], LAP, "an offline Mac is still put in view (his 2026-12-18): its kept rows show");
  assert.deepEqual(replaced, ["/"]);
  status = 401; assert.equal(await m.show(LAP), "signedout");
  assert.equal(prefs["cr.phone.mac"], LAP);
  assert.deepEqual(replaced, ["/", "/"]);
  assert.equal(await m.show("x.other-example.ts.net"), "off");
  assert.deepEqual(replaced, ["/", "/"], "never a host outside the home Mac's tailnet");

  assert.equal(m.add({ name: "Mini", host: "mini.example.ts.net" }), true);
  assert.equal(m.add({ name: "Evil", host: "x.other-example.ts.net" }), false);
  assert.equal(m.add({ name: "<b>", host: "mini2.example.ts.net" }), false);
  assert.deepEqual(plain(m.macs()).map((x) => x.name), ["Laptop", "Mini"]);
  const before = fetches.length;
  m.remove(LAP);
  assert.deepEqual(plain(m.macs()).map((x) => x.name), ["Mini"]);
  const out = fetches.slice(before);
  assert.equal(out.length, 1, "Remove signs out on that Mac, once");
  assert.equal(out[0].url, "https://" + LAP + "/auth/logout");
  assert.deepEqual([out[0].opts.method, out[0].opts.credentials, out[0].opts.headers["X-CR"]], ["POST", "include", "1"]);
  const n = fetches.length;
  m.remove("x.other-example.ts.net"); m.remove(HOME);
  assert.equal(fetches.length, n, "never a sign-out call to the home Mac or a host outside its tailnet");
  assert.equal(prefs["cr.phone.draft@" + LAP + ".A"], undefined);
  assert.equal(prefs["cr.phone.scope." + LAP], undefined);
  assert.equal(prefs["cr.phone.draft.A"], "home", "the home Mac's drafts stay");
  m.showHome();
  assert.equal(prefs["cr.phone.mac"], undefined);
  assert.equal(replaced.length, 3);
});

test("a file over the Mac's limit is refused on the phone with its size, unread and unsent; a bare 413 reads as too large", async () => {
  const { MAX_BLOB } = require("../src/main/uploads");
  assert.match(read("phone/shim.js"), /const MAX_ATTACH = 50 << 20,/);
  if (MAX_BLOB) assert.equal(MAX_BLOB, 50 << 20, "the phone's limit is the Mac's (uploads.js)");
  const big = loadShim({ extra: { FileReader: class { readAsDataURL() { throw new Error("never read"); } } } });
  assert.deepEqual(plain(await big.cr.attachFile({ name: "clip.mov", size: (50 << 20) + 1 })), { ok: false, error: "clip.mov is 50 MB. The phone sends files up to 50 MB." });
  assert.deepEqual(plain(await big.cr.attachFile({ name: "", size: 80 << 20 })), { ok: false, error: "That file is 80 MB. The phone sends files up to 50 MB." });
  assert.equal(big.fetches.length, 0, "nothing was sent");
  const FR = class { readAsDataURL() { this.result = "data:video/quicktime;base64,QUJD"; setTimeout(() => this.onload(), 0); } };
  const cut = loadShim({ respond: () => ({ status: 413, body: null }), extra: { FileReader: FR } });
  assert.deepEqual(plain(await cut.cr.attachFile({ name: "ok.mov", size: 3 })), { ok: false, error: "Too large to send from the phone." });
  assert.deepEqual(cut.fetches[0].body, { args: ["ok.mov", "QUJD"] }, "a file under the limit goes as before");
});

test("the text box's attachment row is redrawn only when it changed, and a stray names what stood around the chat", () => {
  const compose = read("renderer/compose.js"), chat = read("renderer/chat.js");
  assert.match(compose, /if \(t\) drawChips\(t, d\.files\.map/, "chip by chip (ui.test.js attPlan), never the whole row");
  assert.doesNotMatch(compose, /if \(t\) t\.innerHTML = d\.files\.map/);
  assert.match(chat, /if \(s\.n === 1\) strayBox\(el, k\);/);
  for (const w of ["stray-log sh=", "stray-pane ", "stray-box "]) assert.ok(chat.includes(w), w);
});

// His 12:17 AM CST 2026-12-19 report: "Can't reach your Mac" stayed while every reply arrived by push.
test("a pushed state while offline puts the page back online", async () => {
  let down = true;
  const { ctx, sources } = loadShim({ respond: (url) => { if (down && url === "/api/snapshot") throw new Error("net"); return { status: 200, body: {} }; } });
  ctx.cr.onState(() => {});
  await ctx.crConn.tryNow();
  assert.equal(ctx.crConn.offline(), true, "the probe failed");
  const es = sources[sources.length - 1];
  assert.ok(es, "a stream is open");
  es.on.state({ data: JSON.stringify({ settings: {}, agents: {} }) });
  assert.equal(ctx.crConn.offline(), false, "the push proves the Mac answers");
  down = false;
});

// PAGES (the neutral page, SPEC "Phone pairing redesign"): no home Mac, no cookie, each Mac's own token.
const MINI = "mini.tail1234.ts.net", TOK = "a".repeat(64);
test("pages: calls go to the Mac in view with its token and never a cookie", async () => {
  const prefs = { "cr.phone.tailnet": "tail1234.ts.net", "cr.phone.macs": JSON.stringify([{ name: "Mini", host: MINI }, { name: "Evil", host: "x.example.ts.net" }]), ["cr.phone.token." + MINI]: TOK };
  // phonemacs must be in the context before the shim: load it through a pre-made context.
  const fs = require("node:fs"), path = require("node:path");
  const pm = fs.readFileSync(path.join(__dirname, "..", "src", "lib", "phonemacs.js"), "utf8");
  const { cr, ctx, fetches } = loadPagesWith(pm, prefs);
  assert.equal(ctx.crMac.pages, true);
  assert.equal(ctx.crMac.view, MINI, "no home: the first Mac paired is in view");
  assert.equal(JSON.stringify(ctx.crMac.macs().map((m) => m.host)), JSON.stringify([MINI]), "a Mac of another tailnet is never listed");
  await cr.send("A", "hi");
  const f = fetches.find((x) => x.url.endsWith("/api/send"));
  assert.equal(f.url, "https://" + MINI + "/api/send");
  assert.equal(f.opts.credentials, "omit");
  assert.equal(f.opts.headers.Authorization, "Bearer " + TOK);
});
test("pages: with no Mac paired nothing is called", async () => {
  const fs = require("node:fs"), path = require("node:path");
  const pm = fs.readFileSync(path.join(__dirname, "..", "src", "lib", "phonemacs.js"), "utf8");
  const { cr, ctx, fetches } = loadPagesWith(pm, {});
  assert.equal(ctx.crMac.view, "");
  const r = await cr.send("A", "hi");
  assert.equal(r.ok, false);
  assert.equal(fetches.length, 0);
});
function loadPagesWith(pmSrc, prefs) {
  // The page loads lib/phonemacs.js before the shim: give the shim's context CRPhoneMacs the same way.
  const vmc = require("node:vm"), holder = {};
  vmc.createContext(holder); vmc.runInContext(pmSrc, holder);
  const metas = { "cr-pages": "1", "cr-phone-api": "abc123" };
  const doc = { addEventListener() {}, documentElement: { classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } } }, visibilityState: "visible",
    querySelector: (sel) => { const m = /name="([\w-]+)"/.exec(sel); return m && m[1] in metas ? { content: metas[m[1]] } : null; } };
  return loadShim({ prefs, extra: { document: doc, CRPhoneMacs: holder.CRPhoneMacs, location: { hostname: "automatemyai.github.io", hash: "", search: "", replace() {} }, URLSearchParams } });
}
