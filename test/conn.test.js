"use strict";
// When the Mac goes away (SPEC "Phone · When the Mac goes away"): the connection state machine and its retry loop
// (lib/conn.js), "Send when back" holds (lib/held.js), and the service worker's app-shell cache (phone/sw.js: static
// shell files only, never an API answer, the Mac always asked first).
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const fs = require("fs");
const path = require("path");
const C = require("../src/lib/conn");
const H = require("../src/lib/held");
const SW = require("../src/phone/sw");
const Themes = require("../src/lib/themes");
const { createPhoneServer } = require("../src/main/phone/server");

// ---------- the state machine ----------

test("backoff goes 2 s, 4 s, 8 s, 16 s, then stays at 30 s", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 9, 50].map(C.backoff), [2000, 4000, 8000, 16000, 30000, 30000, 30000, 30000]);
});

test("classify tells the Mac unreachable, Control Room down, signed out and the phone offline apart", () => {
  assert.equal(C.classify({ threw: true }), "net");              // asleep, gone, or Tailscale off on the phone
  assert.equal(C.classify({ threw: true, phoneOnline: false }), "phone");
  assert.equal(C.classify({ status: 502 }), "app");               // Tailscale answered; nothing on the port
  assert.equal(C.classify({ status: 503 }), "app");
  assert.equal(C.classify({ status: 504 }), "app");
  assert.equal(C.classify({ status: 401 }), "signedout");
  assert.equal(C.classify({ status: 200 }), "ok");
  assert.equal(C.classify({ status: 403 }), "ok");                // Control Room itself answered
});

test("online → offline → online: the first failure starts the clock, later ones only back off, ok says Back once", () => {
  let s = C.initial();
  s = C.step(s, { type: "fail", reason: "net" }, 1000);
  assert.deepEqual([s.mode, s.reason, s.since, s.attempt], ["offline", "net", 1000, 0]);
  s = C.step(s, { type: "fail", reason: "app" }, 3000);
  assert.deepEqual([s.mode, s.reason, s.since, s.attempt], ["offline", "app", 1000, 1]);
  assert.equal(C.delay(s), 4000);
  s = C.step(s, { type: "ok" }, 19000);
  assert.deepEqual([s.mode, s.back, s.lastSeen, s.attempt, s.since], ["online", true, 19000, 0, null]);
  s = C.step(s, { type: "ok" }, 19500);
  assert.equal(s.back, false);
});

test("signed out is its own state: a dropped network keeps it, a sign-in or a fresh read leaves it without a Back", () => {
  let s = C.step(C.initial(), { type: "signedout" }, 1);
  assert.equal(s.mode, "signedout");
  s = C.step(s, { type: "fail", reason: "net" }, 2);
  assert.equal(s.mode, "signedout");
  const a = C.step(s, { type: "signedin" }, 3), b = C.step(s, { type: "ok" }, 3);
  for (const x of [a, b]) assert.deepEqual([x.mode, x.back], ["online", false]);
});

test("restarting (an update relaunch) is never shown as offline; the relaunch wait decides when it ends", () => {
  let s = C.step(C.initial(), { type: "restart", on: true }, 1);
  assert.equal(s.mode, "restarting");
  s = C.step(s, { type: "fail", reason: "app" }, 2);
  assert.equal(s.mode, "restarting");
  s = C.step(s, { type: "ok" }, 3);
  assert.equal(s.mode, "restarting");
  assert.equal(C.bannerOf(s, 4), null);
  s = C.step(s, { type: "restart", on: false }, 5);
  assert.deepEqual([s.mode, s.back], ["online", false]);
  // Turning it off when not restarting changes nothing.
  const off = C.step(C.step(C.initial(), { type: "fail", reason: "net" }, 1), { type: "restart", on: false }, 2);
  assert.equal(off.mode, "offline");
});

test("the banner: reconnecting words per reason, Why? only after 2 minutes, Back after a return", () => {
  const s = C.step(C.initial(), { type: "fail", reason: "net" }, 0);
  assert.deepEqual(C.bannerOf(s, 60000), { text: "Can't reach your Mac · reconnecting…", why: false, tone: "off" });
  assert.equal(C.bannerOf(s, C.WHY_AFTER_MS).why, true);
  assert.match(C.bannerOf({ ...s, reason: "app" }, C.GRACE_MS).text, /^Control Room isn't answering/);
  assert.match(C.bannerOf({ ...s, reason: "phone" }, C.GRACE_MS).text, /^This phone is offline/);
  assert.equal(C.bannerOf(C.initial(), 0), null);
  assert.equal(C.bannerOf(C.step(s, { type: "ok" }, C.GRACE_MS), C.GRACE_MS).text, "Back");
  // Never "Mac is off": the phone can't tell an asleep Mac from Tailscale being off here.
  for (const r of ["net", "app", "phone"]) assert.doesNotMatch(JSON.stringify(C.words(r)), /Mac is off|Mac is offline/);
  assert.match(C.words("net").tip, /awake/);
});

test("a blip inside the grace shows nothing: no banner, no dimming, no Back; Send still holds", () => {
  let s = C.step(C.initial(), { type: "fail", reason: "net" }, 1000);
  s = C.step(s, { type: "fail", reason: "net" }, 3000); // a second try fails; the clock still starts at the first
  assert.equal(C.offline(s), true); // compose.js holds a Send at once
  assert.equal(C.shown(s, 1000 + C.GRACE_MS - 1), false);
  assert.equal(C.bannerOf(s, 1000 + C.GRACE_MS - 1), null);
  assert.equal(C.shown(s, 1000 + C.GRACE_MS), true);
  assert.match(C.bannerOf(s, 1000 + C.GRACE_MS).text, /^Can't reach your Mac/);
  const back = C.step(s, { type: "ok" }, 1000 + C.GRACE_MS - 1);
  assert.deepEqual([back.mode, back.back, C.bannerOf(back, 1000 + C.GRACE_MS)], ["online", false, null]);
  assert.equal(C.shown(C.initial(), 1e9), false);
});

test("asOf is Central time, with the date when it is not today", () => {
  const t = Date.UTC(2026, 10, 6, 0, 10); // 6:10 PM CST on Nov 5
  assert.equal(C.asOf(t, t + 60000), "6:10 PM");
  assert.equal(C.asOf(t, t + 24 * 3600 * 1000), "Nov 5, 6:10 PM");
  assert.equal(C.asOf(null), "");
});

// ---------- the retry loop ----------

function fakeTimers() {
  let t = 0, seq = 0;
  const q = new Map();
  return {
    now: () => t,
    setTimeout: (fn, ms) => { const id = ++seq; q.set(id, { fn, at: t + ms }); return id; },
    clearTimeout: (id) => q.delete(id),
    pending: () => [...q.values()].map((x) => x.at - t),
    async advance(ms) {
      t += ms;
      for (const [id, x] of [...q]) if (x.at <= t) { q.delete(id); x.fn(); }
      await new Promise((r) => setImmediate(r));
    },
  };
}

test("the loop backs off 2 → 4 → 8 s while failing, stops on ok, and Try now probes at once", async () => {
  const T = fakeTimers();
  const outs = ["net", "net", "app", "ok"], seen = [];
  const loop = C.createLoop({ probe: async () => outs.shift(), timers: T, now: T.now, onChange: (s) => seen.push(s.mode + ":" + (s.reason || "")) });
  await loop.kick();
  assert.deepEqual(T.pending(), [2000]);
  await T.advance(2000);
  assert.deepEqual(T.pending(), [4000]);
  await T.advance(1000);           // his Try now, mid-wait: the next probe runs now and the timer is replaced
  outs.unshift("app");
  await loop.kick();
  assert.deepEqual(T.pending(), [8000]);
  await T.advance(8000);
  assert.deepEqual(T.pending(), [16000]);
  await T.advance(16000);
  assert.equal(loop.state().mode, "online");
  assert.equal(loop.state().back, true);
  assert.deepEqual(T.pending(), []);
  assert.deepEqual(seen, ["offline:net", "offline:net", "offline:app", "offline:app", "online:"]);
});

test("the loop goes to signed out on a 401 and stops probing", async () => {
  const T = fakeTimers();
  const loop = C.createLoop({ probe: async () => "signedout", timers: T, now: T.now });
  await loop.kick();
  assert.equal(loop.state().mode, "signedout");
  assert.deepEqual(T.pending(), []);
});

test("a probe that throws counts as unreachable", async () => {
  const T = fakeTimers();
  const loop = C.createLoop({ probe: async () => { throw new Error("x"); }, timers: T, now: T.now });
  await loop.kick();
  assert.deepEqual([loop.state().mode, loop.state().reason], ["offline", "net"]);
});

test("a probe that never settles counts as unreachable after PROBE_MAX_MS, and the loop keeps trying", async () => {
  const T = fakeTimers();
  const outs = [new Promise(() => {}), "ok"];
  const loop = C.createLoop({ probe: () => outs.shift(), timers: T, now: T.now, state: { ...C.initial(), mode: "offline", reason: "net", since: 0 } });
  loop.kick();
  loop.kick();                     // a call answered meanwhile: it waits on the hung probe instead of probing twice
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(T.pending(), [C.PROBE_MAX_MS]);
  await T.advance(C.PROBE_MAX_MS);
  await new Promise((r) => setImmediate(r));
  assert.equal(loop.state().mode, "online"); // the queued kick probed again at once and the Mac answered
  assert.deepEqual(T.pending(), []);
});

// ---------- Send when back ----------

test("offline wins over every other hold: what the page knows of a lock or prompt is stale", () => {
  assert.deepEqual(H.holdKind({ offline: true }), { whenBack: true });
  assert.deepEqual(H.holdKind({ offline: true, locked: true, prompt: true }), { whenBack: true });
  assert.equal(H.holdKind({}), null);
});

test("nothing held goes out while offline, and a when-back entry never goes before it is re-decided", () => {
  assert.equal(H.mayFlush({ text: "a" }, { status: "idle", offline: true }), false);
  assert.equal(H.mayFlush({ text: "a", whenBack: true }, { status: "idle" }), false);
  assert.equal(H.mayFlush({ text: "a", now: true }, { status: "working" }), true);   // Enter: a busy agent gets it next step
  assert.equal(H.mayFlush({ text: "a", now: true }, { status: "working", dialog: {} }), false);
  assert.equal(H.mayFlush({ text: "a", now: true }, { status: "needs" }), false);
});

test("back online: held messages keep their order, each re-decided on the fresh state; pulled-back ones stay gone", () => {
  let list = [{ id: "h1", text: "one", whenBack: true, after: 0 }, { id: "h2", text: "two", whenBack: true, after: 0 },
    { id: "h3", text: "three", whenBack: true, after: 0 }];
  list = H.cancel(list, "h2").list;                       // his × while offline
  const back = H.backOnline(list, () => null);            // nothing in the way now: sent as a Send now would be
  assert.deepEqual(back.map((h) => [h.id, !!h.now, !!h.whenBack]), [["h1", true, false], ["h3", true, false]]);
  assert.equal(H.mayFlush(back[0], { status: "idle" }), true);
  // A flush lock or a prompt found on the fresh state: they wait for that instead.
  assert.deepEqual(H.backOnline([{ id: "h1", text: "x", whenBack: true }], () => ({ whenFree: true }))[0], { id: "h1", text: "x", whenFree: true });
  assert.deepEqual(H.backOnline([{ id: "h1", text: "x", whenBack: true, now: true }], () => ({ afterPrompt: true }))[0], { id: "h1", text: "x", afterPrompt: true });
  // Entries held for other reasons are left as they were.
  const free = { id: "h9", text: "y", whenFree: true };
  assert.equal(H.backOnline([free], () => null)[0], free);
});

// ---------- the service worker's shell ----------

const ORIGIN = "https://mac.example.ts.net";
const STATIC = /\.(html|css|js|png|webmanifest|woff2?)$/;

test("the shell is static files only: no API, no app page, nothing with a query", () => {
  for (const p of SW.SHELL) {
    assert.match(p, STATIC, p);
    assert.doesNotMatch(p, /^\/(api|auth)\//, p);
    assert.notEqual(p, "/");
  }
  assert.ok(SW.SHELL.includes(SW.OFFLINE));
  assert.deepEqual([...SW.THEMES].sort(), [...Themes.ids()].sort()); // every theme's colors for the offline screen
  for (const p of SW.SHELL) { // each one exists where the server serves it from
    const rel = p.startsWith("/phone/") ? ["phone", p.slice(7)] : p.startsWith("/lib/") ? ["lib", p.slice(5)] : ["renderer", p.slice(1)];
    assert.ok(fs.existsSync(path.join(__dirname, "..", "src", ...rel)), p);
  }
});

test("route: only a page load of / and the shell's own files are the worker's; every call passes straight through", () => {
  const r = (m, p, mode = "cors", o = ORIGIN) => SW.route(m, o + p, mode, ORIGIN);
  assert.equal(r("GET", "/", "navigate"), "page");
  assert.equal(r("GET", "/?open=chat:A", "navigate"), "page");
  assert.equal(r("GET", "/phone/offline.css"), "shell");
  assert.equal(r("GET", "/lib/conn.js"), "shell");
  assert.equal(r("POST", "/api/snapshot"), "pass");
  assert.equal(r("POST", "/api/send"), "pass");
  assert.equal(r("GET", "/api/events"), "pass");
  assert.equal(r("POST", "/auth/login"), "pass");
  assert.equal(r("GET", "/app.js"), "pass");              // the app's own code is never cached
  assert.equal(r("GET", "/phone/phone.js"), "pass");
  assert.equal(r("GET", "/phone/offline.css?x=1"), "pass");
  assert.equal(r("GET", "/", "cors"), "pass");
  assert.equal(r("GET", "/phone/offline.css", "cors", "https://evil.example"), "pass");
});

function fakeCaches() {
  const stores = new Map(), puts = [];
  const open = async (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const m = stores.get(name);
    return {
      addAll: async (reqs) => { for (const q of reqs) { const p = new URL(q.url).pathname; puts.push(p); m.set(p, "cached " + p); } },
      put: async (q) => { puts.push(String(q.url || q)); },
      match: async (q) => { const body = m.get(typeof q === "string" ? q : new URL(q.url).pathname); return body === undefined ? undefined : new Response(body); },
    };
  };
  return { open, keys: async () => [...stores.keys()], has: async (n) => stores.has(n), delete: async (n) => stores.delete(n), stores, puts };
}
const req = (p, mode = "navigate", method = "GET") => ({ url: ORIGIN + p, mode, method });

test("a page load asks the Mac first and never stores its answer; unreachable or 502 → the cached offline screen", async () => {
  const caches = fakeCaches();
  let answer = () => new Response("app page", { status: 200 });
  const shell = SW.createShell({ fetch: async () => answer(), caches, origin: ORIGIN, timeoutMs: 50 });
  await shell.install();
  assert.deepEqual(caches.puts.sort(), [...SW.SHELL].sort());   // exactly the shell, fetched once at install
  const n = caches.puts.length;

  assert.equal(await (await shell.handle(req("/"))).text(), "app page");
  answer = () => new Response("Sign in", { status: 200 }); // signed out: the Mac's sign-in page, as it served it
  assert.equal(await (await shell.handle(req("/"))).text(), "Sign in");
  answer = () => { throw new TypeError("Load failed"); };
  assert.equal(await (await shell.handle(req("/"))).text(), "cached " + SW.OFFLINE);
  answer = () => new Response("Bad gateway", { status: 502 });
  assert.equal(await (await shell.handle(req("/"))).text(), "cached " + SW.OFFLINE);
  answer = () => new Promise(() => {}); // asleep: no answer at all
  assert.equal(await (await shell.handle(req("/"))).text(), "cached " + SW.OFFLINE);
  assert.equal(await shell.handle(req("/api/snapshot", "cors", "POST")), undefined);
  assert.equal(caches.puts.length, n, "nothing is stored after install");
});

test("the phone itself offline: the offline screen at once, without waiting on a fetch", async () => {
  const caches = fakeCaches();
  let fetched = 0;
  const shell = SW.createShell({ fetch: async () => { fetched++; return new Response("x"); }, caches, origin: ORIGIN, online: () => false });
  await shell.install();
  fetched = 0;
  assert.equal(await (await shell.handle(req("/"))).text(), "cached " + SW.OFFLINE);
  assert.equal(fetched, 0);
});

test("shell files come from the Mac when it answers, from the cache when it can't; old versions are dropped", async () => {
  const caches = fakeCaches();
  let up = true;
  const shell = SW.createShell({ fetch: async () => { if (!up) throw new TypeError("x"); return new Response("fresh"); }, caches, origin: ORIGIN });
  await caches.open(SW.PREFIX + "old");
  await caches.open("someone-else");
  await shell.install();
  await shell.activate();
  assert.deepEqual((await caches.keys()).sort(), [shell.name, "someone-else"].sort());
  assert.equal(await (await shell.handle(req("/phone/offline.css", "no-cors"))).text(), "fresh");
  up = false;
  assert.equal(await (await shell.handle(req("/phone/offline.css", "no-cors"))).text(), "cached /phone/offline.css");
  await shell.clear();
  assert.deepEqual(await caches.keys(), ["someone-else"]);
});

// ---------- the server's side ----------

function get(port, p, headers = {}) {
  return new Promise((resolve, reject) => {
    http.get({ host: "127.0.0.1", port, path: p, headers }, (res) => {
      const chunks = []; res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
    }).on("error", reject);
  });
}

test("the server hands out the shell without a session, stamps the worker's version, and keeps / behind sign-in", async () => {
  const auth = { session: () => null, touch() {}, onSignOut() {}, origin: ORIGIN };
  const srv = createPhoneServer({ api: {}, auth, build: () => "abc123", port: 0, log: () => {} });
  const { port } = await srv.listen();
  try {
    for (const p of SW.SHELL) assert.equal((await get(port, p)).status, 200, p);
    const w = await get(port, "/sw.js");
    assert.equal(w.status, 200);
    assert.doesNotMatch(w.body, /__CR_SHELL_VERSION__/);
    assert.match(w.body, /const VERSION = "[0-9a-f]{16}";/);
    assert.equal(w.headers["service-worker-allowed"], "/");
    const again = await get(port, "/sw.js");
    assert.equal(again.body, w.body); // same files, same version: no needless reinstall
    // Signed out: the sign-in page, never the app; the app's own files stay closed.
    assert.match((await get(port, "/")).body, /Sign in with Face ID/);
    assert.equal((await get(port, "/app.js")).status, 401);
    assert.equal((await get(port, "/phone/shim.js")).status, 401);
  } finally { srv.close(); }
});
