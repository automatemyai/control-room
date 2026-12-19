"use strict";
// Updates (SPEC "Updates"): the build stamp's per-folder hashes and file diff, what a new install offers (none, a
// window reload, an app relaunch), and main's watcher against a throwaway app folder: a stamp is taken only once two
// reads agree, × lasts until the next build, and nothing reloads or relaunches without apply (his click).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const St = require("../src/lib/stamp");
const { createUpdates, registerUpdateIpc } = require("../src/main/updates");

const FILES = { "main/main.js": "m1", "main/preload.js": "p1", "lib/state.js": "s1", "lib/ui.js": "u1",
  "renderer/app.js": "a1", "phone/phone.js": "f1", "package.json": "k1" };
const stamp = (over = {}) => St.makeStamp({ ...FILES, ...over }, 1);
const MAIN_LOADED = ["main/main.js", "lib/state.js"]; // as require.cache would list them

// ---------- stamps ----------

test("a stamp hashes each folder; the id follows any file", () => {
  const a = stamp();
  assert.deepEqual(Object.keys(a.folders).sort(), ["lib", "main", "package", "phone", "renderer"]);
  assert.deepEqual(stamp(), a); // same files, same stamp
  const b = stamp({ "renderer/app.js": "a2" });
  assert.notEqual(b.id, a.id);
  assert.deepEqual(St.changedFolders(a, b), ["renderer"]);
  assert.deepEqual(St.changedFiles(a, b), ["renderer/app.js"]);
  // Added and removed files count; a folder missing on one side counts.
  const c = St.makeStamp({ ...FILES, "lib/new.js": "n1", "phone/phone.js": undefined }, 1);
  delete c.files["phone/phone.js"];
  assert.deepEqual(St.changedFiles(a, St.makeStamp(c.files, 1)), ["lib/new.js", "phone/phone.js"]);
  const d = St.makeStamp(Object.fromEntries(Object.entries(FILES).filter(([k]) => !k.startsWith("phone/"))), 1);
  assert.deepEqual(St.changedFolders(a, d), ["phone"]);
  assert.equal(St.folderOf("package-lock.json"), "package");
});

test("readTree hashes src and the package files, skipping dot files; parseStamp takes back only a stamp", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cr-stamp-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, "src/main"), { recursive: true });
  fs.mkdirSync(path.join(root, "src/renderer/themes/studio"), { recursive: true });
  fs.writeFileSync(path.join(root, "src/main/main.js"), "x");
  fs.writeFileSync(path.join(root, "src/renderer/themes/studio/tokens.css"), "y");
  fs.writeFileSync(path.join(root, "src/.DS_Store"), "z");
  fs.writeFileSync(path.join(root, "package.json"), "{}");
  const files = St.readTree(root);
  assert.deepEqual(Object.keys(files).sort(), ["main/main.js", "package.json", "renderer/themes/studio/tokens.css"]);
  const s = St.makeStamp(files, 5);
  assert.deepEqual(St.parseStamp(JSON.stringify(s)), s);
  for (const bad of ["", "{", "null", "{\"id\":\"\"}", "{\"id\":\"a\"}"]) assert.equal(St.parseStamp(bad), null, bad);
});

// ---------- what an install offers ----------

test("nothing new, or no stamp (a dev run): none", () => {
  const a = stamp();
  assert.equal(St.updateKind({ running: a, windowStamp: a, installed: stamp(), mainFiles: MAIN_LOADED }), "none");
  assert.equal(St.updateKind({ running: null, installed: a }), "none");
  assert.equal(St.updateKind({ running: a, installed: null }), "none");
});

test("page code newer than main: relaunch, never a window reload (new page code may call IPC the old main lacks)", () => {
  const a = stamp();
  for (const f of ["renderer/app.js", "phone/phone.js", "lib/ui.js", "renderer/update.js"]) {
    assert.equal(St.updateKind({ running: a, windowStamp: a, installed: stamp({ [f]: "2" }), mainFiles: MAIN_LOADED }), "relaunch", f);
  }
});

test("anything main runs: relaunch (main/, the package files, a lib file main loaded)", () => {
  const a = stamp();
  for (const f of ["main/main.js", "main/preload.js", "package.json", "package-lock.json", "lib/state.js", "main/new.js"]) {
    assert.equal(St.updateKind({ running: a, windowStamp: a, installed: stamp({ [f]: "2" }), mainFiles: MAIN_LOADED }), "relaunch", f);
  }
  // A main change wins over page changes in the same install.
  assert.equal(St.updateKind({ running: a, installed: stamp({ "renderer/app.js": "2", "main/main.js": "2" }), mainFiles: MAIN_LOADED }), "relaunch");
});

test("a window already showing the new page code still relaunches: main is what is old", () => {
  const a = stamp(), b = stamp({ "renderer/app.js": "2" });
  assert.equal(St.updateKind({ running: a, windowStamp: b, installed: b, mainFiles: MAIN_LOADED }), "relaunch");
  assert.equal(St.updateKind({ running: b, windowStamp: a, installed: b, mainFiles: MAIN_LOADED }), "none");
});

test("the phone's page id moves with lib, phone and renderer only", () => {
  const a = stamp();
  assert.equal(St.pageId(null), null);
  assert.equal(St.pageId(stamp({ "main/main.js": "2" })), St.pageId(a));
  assert.equal(St.pageId(stamp({ "package.json": "2" })), St.pageId(a));
  for (const f of ["lib/ui.js", "phone/phone.js", "renderer/app.js"]) assert.notEqual(St.pageId(stamp({ [f]: "2" })), St.pageId(a), f);
});

// ---------- main's watcher ----------

function appDir(t, s) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-upd-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  if (s) fs.writeFileSync(path.join(dir, "build.json"), JSON.stringify(s));
  return dir;
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test("no build.json (a dev run): no view, nothing to apply", (t) => {
  const u = createUpdates({ appDir: appDir(t, null), loaded: () => MAIN_LOADED, settleMs: 5 });
  assert.equal(u.view(), null);
  assert.equal(u.pageNow(), null);
  assert.equal(u.apply().ok, false);
});

test("a new install is taken once two reads agree, then waits for his click", async (t) => {
  const a = stamp(), dir = appDir(t, a);
  let changes = 0, relaunched = 0, reloaded = 0;
  const u = createUpdates({ appDir: dir, loaded: () => MAIN_LOADED, settleMs: 5, onChange: () => changes++,
    relaunch: () => relaunched++, reloadWindow: () => reloaded++, shownWaitMs: 0, shownMinMs: 0 });
  const view = (s, kind) => ({ kind, id: s.id, dismissed: false, page: St.pageId(s), run: a.id, relaunching: false, follow: false, version: "" });
  assert.deepEqual(u.view(), view(a, "none"));
  assert.equal(u.apply().ok, false);

  const b = stamp({ "renderer/app.js": "2" });
  fs.writeFileSync(path.join(dir, "build.json"), JSON.stringify(b));
  assert.equal(u.pageNow(), St.pageId(b)); // the phone's page is stamped from disk as it is served
  u.check(); // first read: not yet
  assert.equal(u.view().kind, "none");
  await wait(30); // the second read agrees
  assert.equal(changes, 1);
  assert.deepEqual(u.view(), view(b, "relaunch"), "a page-only install relaunches too");
  assert.equal(reloaded + relaunched, 0, "never by itself");

  // × hides it for this build only; a wrong id does nothing.
  u.dismiss("nope");
  assert.equal(u.view().dismissed, false);
  u.dismiss(b.id);
  assert.equal(u.view().dismissed, true);

  // A half-copied file (unreadable) is ignored; the next build shows again even though the last was dismissed.
  fs.writeFileSync(path.join(dir, "build.json"), "{");
  u.check(); await wait(30);
  assert.equal(u.view().id, b.id);
  const c = stamp({ "renderer/app.js": "3" });
  fs.writeFileSync(path.join(dir, "build.json"), JSON.stringify(c));
  u.check(); await wait(30);
  assert.deepEqual(u.view(), view(c, "relaunch"));
  assert.equal(relaunched, 0);

  // His click: a relaunch, never a window reload.
  assert.deepEqual(u.apply(), { ok: true, kind: "relaunch" });
  for (let i = 0; i < 40 && !relaunched; i++) await wait(5); // after the window's "Updating…" has shown (5 ms on a quiet Mac; up to 200 ms on a busy one)
  assert.equal(relaunched, 1);
  assert.equal(reloaded, 0);
  u.stop();
});

test("a stamp that changes between the two reads waits for the newer one to settle", async (t) => {
  const a = stamp(), dir = appDir(t, a);
  // Wide gaps on purpose: with a 20 ms settle, a busy Mac let the 5 ms wait outlast it, so the second read saw the
  // first stamp twice and offered it (red once, 2026-11-16).
  const u = createUpdates({ appDir: dir, loaded: () => MAIN_LOADED, settleMs: 150 });
  fs.writeFileSync(path.join(dir, "build.json"), JSON.stringify(stamp({ "renderer/app.js": "2" })));
  u.check();
  await wait(5);
  const c = stamp({ "main/main.js": "2" });
  fs.writeFileSync(path.join(dir, "build.json"), JSON.stringify(c));
  await wait(170); // the second read saw a different stamp: one more round
  assert.equal(u.view().kind, "none");
  await wait(200);
  assert.deepEqual(u.view(), { kind: "relaunch", id: c.id, dismissed: false, page: St.pageId(c), run: a.id, relaunching: false, follow: false, version: "" });
  u.stop();
});

test("the IPC door answers the app window only", () => {
  const handlers = {}, listeners = {};
  const ipc = { handle: (c, f) => { handlers[c] = f; }, on: (c, f) => { listeners[c] = f; } };
  const calls = [];
  registerUpdateIpc(ipc, { apply: () => { calls.push("apply"); return { ok: true }; }, dismiss: (id) => calls.push("dismiss " + id) },
    { fromApp: (e) => e === "app" });
  assert.equal(handlers["cr:update-apply"]("other").ok, false);
  listeners["cr:update-dismiss"]("other", "x");
  assert.deepEqual(calls, []);
  assert.deepEqual(handlers["cr:update-apply"]("app"), { ok: true });
  listeners["cr:update-dismiss"]("app", "x");
  assert.deepEqual(calls, ["apply", "dismiss x"]);
});

test("the veil's handshake and the handoff answer the app window only", () => {
  const handlers = {}, listeners = {}, calls = [];
  const ipc = { handle: (c, f) => { handlers[c] = f; }, on: (c, f) => { listeners[c] = f; } };
  registerUpdateIpc(ipc, { shown: (h) => calls.push(["shown", h]), takeHandoff: () => ({ v: 1 }) },
    { fromApp: (e) => e === "app", onSettled: () => calls.push(["settled"]) });
  listeners["cr:update-shown"]("other", { panes: [] });
  listeners["cr:update-settled"]("other");
  assert.equal(handlers["cr:update-handoff"]("other"), null);
  assert.deepEqual(calls, []);
  listeners["cr:update-shown"]("app", { panes: [] });
  listeners["cr:update-settled"]("app");
  assert.deepEqual(handlers["cr:update-handoff"]("app"), { v: 1 });
  assert.deepEqual(calls, [["shown", { panes: [] }], ["settled"]]);
});

test("a relaunched window opens in its theme's tank color, never a bare fill", () => {
  const { veilColor } = require("../src/main/updates");
  assert.equal(veilColor("aquarium", true), "#0a1c24");
  assert.equal(veilColor("aquarium", false), "#eef8f8");
  assert.equal(veilColor("midnight", false), "#000000", "a dark-only theme");
  assert.match(veilColor("nope", true), /^#[0-9a-f]{6}$/);
});

// ---------- carrying the view over (lib/viewcarry.js) ----------

const Carry = require("../src/lib/viewcarry");

test("a saved place: at the bottom stays pinned; scrolled up anchors on its block; a block that is gone falls back to the bottom", () => {
  assert.equal(Carry.placeAction({ bottom: true }, false), "bottom");
  assert.equal(Carry.placeAction({ bottom: false, anchor: { bid: "m-1", off: 4 } }, true), "anchor");
  assert.equal(Carry.placeAction({ bottom: false, anchor: { bid: "m-1", off: 4 } }, false), "bottom", "the message is no longer there");
  assert.equal(Carry.placeAction(null, false), "bottom");
  const h = Carry.pack({ panes: ["A", "B"], focused: "Z", places: { A: { bottom: false, anchor: { bid: "", off: 1 } }, B: { bottom: true } } }, 5);
  assert.deepEqual(h.places, { A: { bottom: true }, B: { bottom: true } }, "an anchor without a stable id is the bottom");
  assert.equal(h.focused, "A");
  assert.equal(h.composer, null);
});

test("a handoff is taken only within 2 minutes and never from the future", () => {
  const h = JSON.stringify(Carry.pack({ panes: ["A"], view: "chat" }, 1000));
  assert.deepEqual(Carry.fresh(h, 1000 + 119000).panes, ["A"]);
  assert.equal(Carry.fresh(h, 1000 + 120001), null);
  assert.equal(Carry.fresh(h, 1000 - 6000), null);
  assert.equal(Carry.fresh("x".repeat(Carry.MAX_BYTES + 1), 1000), null);
  assert.equal(Carry.fresh(null, 1000), null);
  assert.equal(Carry.fresh(JSON.stringify({ v: 2, at: 1000 }), 1000), null);
});

test("the veil's pulse resumes its phase in the new page", () => {
  assert.equal(Carry.resumeDelay(1000, 1000 + 2000, 1600), -400);
  assert.equal(Carry.resumeDelay(null, 5, 1600), 0);
  assert.equal(Carry.resumeDelay(9, 5, 1600), 0);
});

// ---------- one "Update": what a tap does (lib/updateplan.js) ----------

const Plan = require("../src/lib/updateplan");

test("Mac: one Update; main's kind decides reload or relaunch; dismissed or nothing new shows none", () => {
  assert.equal(Plan.macPlan(null), "none");
  assert.equal(Plan.macPlan({ kind: "none" }), "none");
  assert.equal(Plan.macPlan({ kind: "reload" }), "reload");
  assert.equal(Plan.macPlan({ kind: "relaunch" }), "relaunch");
  assert.equal(Plan.macPlan({ kind: "relaunch", dismissed: true }), "none");
});

test("phone: page only → reload the page; Mac main newer (with or without page changes) → relaunch the Mac", () => {
  const a = stamp(), page = St.pageId(a), served = page;
  assert.equal(Plan.phonePlan(null, served), "none");
  assert.equal(Plan.phonePlan({ kind: "none", page }, served), "none");
  assert.equal(Plan.phonePlan({ kind: "none", page: "other" }, served), "page");
  assert.equal(Plan.phonePlan({ kind: "reload", page }, served), "none", "the Mac window's own page change is not the phone's");
  assert.equal(Plan.phonePlan({ kind: "reload", page: "other" }, served), "page");
  assert.equal(Plan.phonePlan({ kind: "relaunch", page }, served), "mac");
  assert.equal(Plan.phonePlan({ kind: "relaunch", page: "other" }, served), "mac", "both: the relaunch brings the page too");
  assert.equal(Plan.phonePlan({ kind: "none", page: "other" }, null), "none", "a dev page has no stamp");
  assert.equal(Plan.phonePlan({ kind: "relaunch", page: "other", dismissed: true }, served), "mac", "the Mac's × is the Mac's");
});

// ---------- the relaunch: one function for both doors ----------

function fakeTimers() {
  const q = [];
  // run(): every due timer in time order, including the ones they set, until none is left (or up to `until` ms).
  let now = 0;
  return { q, now: () => now, setTimeout: (fn, ms) => { q.push({ fn, ms, at: now + ms }); return q.length; }, clearTimeout: () => {},
    run(until = Infinity) { for (;;) { q.sort((x, y) => x.at - y.at); if (!q.length || q[0].at > until) break; const x = q.shift(); now = x.at; x.fn(); } if (until !== Infinity) now = until; } };
}
function relaunchable(t, extra = {}) {
  const a = stamp(), dir = appDir(t, a), timers = fakeTimers(), calls = [];
  const u = createUpdates({ appDir: dir, loaded: () => MAIN_LOADED, settleMs: 0, timers, now: timers.now,
    relaunch: () => calls.push("relaunch"), reloadWindow: () => calls.push("reload"), onRelaunching: () => calls.push("veil"), ...extra });
  const install = (s) => { fs.writeFileSync(path.join(dir, "build.json"), JSON.stringify(s)); u.check(); u.check(); }; // two reads that agree
  return { a, u, timers, calls, install };
}

test("a relaunch: the veil is asked for, nothing saves or exits until the window says it is painted, then 1.2 s on screen", (t) => {
  const { a, u, timers, calls, install } = relaunchable(t);
  install(stamp({ "main/main.js": "2" }));
  assert.equal(u.view().kind, "relaunch");
  assert.deepEqual(u.apply(), { ok: true, kind: "relaunch" });
  assert.deepEqual(calls, ["veil"], "only the veil so far");
  timers.run(1500);
  assert.deepEqual(calls, ["veil"], "no exit while the window has not painted it (under the 2 s wait)");
  u.shown(); // two frames after the veil's fade-in, the window says so
  timers.run(1500 + 1199);
  assert.deepEqual(calls, ["veil"], "the veil stays up at least 1.2 s after it painted");
  timers.run(1500 + 1200);
  assert.deepEqual(calls, ["veil", "relaunch"]);
  assert.equal(u.view().relaunching, true);
  assert.deepEqual(u.apply(), { ok: true, kind: "relaunch", already: true });
  assert.deepEqual(u.phoneApi.phoneUpdateApply(), { ok: true, kind: "relaunch", already: true, run: a.id });
  u.shown(); timers.run();
  assert.deepEqual(calls, ["veil", "relaunch"], "one relaunch, however many asked");
});

test("a broadcast still typing holds the exit until it ends, never past 2 minutes", (t) => {
  let busy = true;
  const { u, timers, calls, install } = relaunchable(t, { busy: () => busy });
  install(stamp({ "main/main.js": "2" }));
  u.apply(); u.shown();
  timers.run(30000);
  assert.deepEqual(calls, ["veil"], "no exit while the broadcast types");
  busy = false; timers.run(30250);
  assert.deepEqual(calls, ["veil", "relaunch"]);
  const s = relaunchable(t, { busy: () => true });
  s.install(stamp({ "main/main.js": "2" }));
  s.u.apply(); s.u.shown(); s.timers.run(125000);
  assert.deepEqual(s.calls, ["veil", "relaunch"], "a stuck send never holds the update forever");
});

test("a window that never answers (closed, hung) holds the exit 2 s, then 1.2 s more", (t) => {
  const { u, timers, calls, install } = relaunchable(t);
  install(stamp({ "main/main.js": "2" }));
  u.apply();
  timers.run(3199);
  assert.deepEqual(calls, ["veil"]);
  timers.run(3200);
  assert.deepEqual(calls, ["veil", "relaunch"]);
});

test("the view handed over is written just before the exit and read once by the next app; stale or broken is ignored", (t) => {
  const dir = appDir(t, null), file = path.join(dir, "update-handoff.json");
  let wroteBeforeExit = null;
  const { u, timers, install } = relaunchable(t, { handoffFile: file, relaunch: () => { wroteBeforeExit = fs.existsSync(file); } });
  install(stamp({ "main/main.js": "2" }));
  u.apply();
  u.shown({ panes: ["A", "../x"], focused: "A", places: { A: { bottom: false, anchor: { bid: "m-41", off: -12 }, shown: 160, seen: 3 } },
    composer: { key: "A", start: 2, end: 5 }, pulseT0: 1000, scene: { fish: [{ id: "A", x: 120, y: 80, dir: -1, phase: 2.5 }] } });
  timers.run();
  assert.equal(wroteBeforeExit, true, "saved before relaunch() (which saves the store and exits)");
  assert.equal((fs.statSync(file).mode & 0o777).toString(8), "600");
  // The next app: read once at start, then the file is gone.
  const next = createUpdates({ appDir: dir, handoffFile: file, now: () => timers.now() + 30000 });
  assert.equal(fs.existsSync(file), false);
  const h = next.takeHandoff();
  assert.deepEqual(h.panes, ["A"], "a bad key is dropped");
  assert.deepEqual(h.places.A, { bottom: false, anchor: { bid: "m-41", off: -12 }, shown: 160, seen: 3 });
  assert.deepEqual(h.composer, { key: "A", start: 2, end: 5 });
  assert.deepEqual(h.scene, { fish: [{ id: "A", x: 120, y: 80, dir: -1, phase: 2.5 }] });
  assert.equal(next.takeHandoff(), null, "once");
  // Older than 2 minutes, broken, or missing: nothing.
  const Up = require("../src/main/updates");
  Up.saveHandoff(file, { v: 1, at: 0, panes: ["A"], places: {} });
  assert.equal(Up.loadHandoff(file, 2 * 60 * 1000 + 1), null);
  assert.equal(fs.existsSync(file), false, "a stale file is deleted too");
  fs.writeFileSync(file, "{nope");
  assert.equal(Up.loadHandoff(file, 0), null);
  assert.equal(Up.loadHandoff(file, 0), null);
});

test("the phone's Update reaches the same apply as the Mac's button; refused when the Mac has nothing pending", (t) => {
  const { a, u, timers, calls, install } = relaunchable(t);
  assert.equal(u.phoneApi.phoneUpdateApply().ok, false, "nothing new");
  assert.deepEqual(calls, [], "nothing ran");
  install(stamp({ "renderer/app.js": "2" })); // page code only: still the Mac's relaunch (its main is older than the page)
  assert.equal(u.view().kind, "relaunch");
  const realApply = u.apply;
  let viaApply = 0;
  u.apply = function () { viaApply++; return realApply.call(this); }; // the button's own function
  assert.deepEqual(u.phoneApi.phoneUpdateApply(), { ok: true, kind: "relaunch", run: a.id });
  assert.equal(viaApply, 1);
  timers.run();
  assert.deepEqual(calls, ["veil", "relaunch"]);
  // What the phone polls while it waits: the running main's id (the new app answers with a new one).
  assert.deepEqual(u.phoneApi.phoneUpdateStatus(), { ok: true, run: a.id, page: St.pageId(stamp({ "renderer/app.js": "2" })) });
});

test("no stamp (a dev run): the phone's Update is refused and its status has no run", (t) => {
  const u = createUpdates({ appDir: appDir(t, null), loaded: () => MAIN_LOADED });
  assert.equal(u.phoneApi.phoneUpdateApply().ok, false);
  assert.deepEqual(u.phoneApi.phoneUpdateStatus(), { ok: true, run: null, page: null });
});

// ---------- the phone's wait for the relaunched Mac (fake timers) ----------

const settle = () => new Promise((r) => setImmediate(r));
function waiter(t, answers, opts = {}) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  const log = [];
  let n = 0;
  const w = Plan.createRelaunchWait({ from: "old", timers: { setTimeout, clearTimeout }, now: () => Date.now(),
    probe: async () => { const a = typeof answers === "function" ? answers(n++) : answers[Math.min(n++, answers.length - 1)];
      if (a === "throw") throw new Error("down"); return a; },
    onReady: () => log.push("reload"), onLate: () => log.push("late"), ...opts });
  return { w, log, probes: () => n };
}
async function tick(t, ms) { t.mock.timers.tick(ms); await settle(); }

test("wait: polls every 1 s through the Mac's downtime, reloads once the new build answers", async (t) => {
  const { w, log, probes } = waiter(t, [{ run: "old" }, null, "throw", null, { run: "new" }]);
  w.start();
  assert.equal(w.state(), "waiting");
  await tick(t, 999);
  assert.equal(probes(), 0, "nothing before the first second");
  await tick(t, 1);
  assert.equal(probes(), 1);
  for (let i = 0; i < 3; i++) await tick(t, 1000);
  assert.equal(probes(), 4);
  assert.deepEqual(log, [], "the old app still answering, then down, is not ready");
  await tick(t, 1000);
  assert.deepEqual(log, ["reload"]);
  assert.equal(w.state(), "ready");
  await tick(t, 5000);
  assert.equal(probes(), 5, "no probe after the reload");
});

test("wait: a 401 means the server is up (the reload lands on sign-in)", async (t) => {
  const { w, log } = waiter(t, [null, { signedOut: true }]);
  w.start();
  await tick(t, 1000); await tick(t, 1000);
  assert.deepEqual(log, ["reload"]);
});

test("wait: 90 s with no new build → late (\"hasn't come back yet\"); Retry waits again and can still reload", async (t) => {
  let up = false;
  const { w, log, probes } = waiter(t, () => (up ? { run: "new" } : null));
  w.start();
  for (let s = 1; s < 90; s++) await tick(t, 1000);
  assert.deepEqual(log, [], "still waiting at 89 s");
  await tick(t, 1000);
  assert.deepEqual(log, ["late"]);
  assert.equal(w.state(), "late");
  const before = probes();
  await tick(t, 10000);
  assert.equal(probes(), before, "no polling while late");
  w.retry();
  assert.equal(w.state(), "waiting");
  await tick(t, 1000);
  up = true;
  await tick(t, 1000);
  assert.deepEqual(log, ["late", "reload"]);
});

test("wait: a probe that comes back after stop is ignored", async (t) => {
  let release;
  const { w, log } = waiter(t, () => new Promise((r) => { release = () => r({ run: "new" }); }));
  w.start();
  await tick(t, 1000);
  w.stop();
  release(); await settle();
  assert.deepEqual(log, []);
  assert.equal(w.state(), "idle");
});

// ---------- an old main (started before this code) cannot run the update ----------

test("Mac: an old main's door, a failed call or a non-relaunch answer → restart by hand; a refusal shows its reason", () => {
  assert.equal(Plan.macOutcome({ ok: true, kind: "relaunch" }, true), "wait");
  assert.equal(Plan.macOutcome({ ok: true, kind: "relaunch" }, false), "restart", "no onUpdating / no update.run: an old main");
  assert.equal(Plan.macOutcome(null, true), "restart", "the call threw (no such IPC handler)");
  assert.equal(Plan.macOutcome({ ok: true, kind: "reload" }, true), "restart", "an old main would only reload the window again");
  assert.equal(Plan.macOutcome({ ok: false, error: "Nothing new to load." }, true), "error");
});

test("phone: an old main's 404 → restart the Mac app once; other refusals show their reason", () => {
  assert.equal(Plan.phoneOutcome({ ok: true, run: "x" }), "wait");
  assert.equal(Plan.phoneOutcome({ ok: false, error: "No such call." }), "restart");
  assert.equal(Plan.phoneOutcome({ ok: false, error: "The Mac app has nothing new to load." }), "error");
  assert.equal(Plan.phoneOutcome(null), "error");
});

test("Mac: main must ask for the veil within 3 s of his click, else restart by hand", () => {
  const timers = fakeTimers();
  let missing = 0;
  const w = Plan.createAckWatch({ timers, onMissing: () => missing++ });
  w.start(); timers.run(2999);
  assert.equal(missing, 0);
  timers.run(3000);
  assert.equal(missing, 1, "nothing came back: the old main");
  const w2 = Plan.createAckWatch({ timers, onMissing: () => missing++ });
  w2.start(); timers.run(4000); w2.ack(); timers.run();
  assert.equal(missing, 1, "cr:updating arrived in time");
  assert.equal(Plan.ACK_MS, 3000);
});

test("update bar: what shows (words never say reload or relaunch), × per build on the phone, the restart line", () => {
  const { updateBar } = require("../src/lib/updateplan");
  const u = { id: "b2", kind: "relaunch" };
  assert.equal(updateBar(), null);
  assert.equal(updateBar({ update: u, plan: "none" }), null);
  assert.deepEqual(updateBar({ update: u, plan: "relaunch" }), { text: "New version ready", go: "b2", x: "build" });
  assert.deepEqual(updateBar({ update: u, plan: "mac", phone: true, dismissedId: "b1" }), { text: "New version ready", go: "b2", x: "build" });
  assert.equal(updateBar({ update: u, plan: "mac", phone: true, dismissedId: "b2" }), null, "× on the phone lasts until the next build");
  assert.equal(updateBar({ update: u, plan: "relaunch", dismissedId: "b2" }).go, "b2", "the Mac's × lives in main (macPlan none)");
  const r = updateBar({ update: u, plan: "relaunch", restart: true });
  assert.equal(r.go, null); assert.equal(r.x, "restart"); assert.match(r.text, /quit \(⌘Q\)/);
  assert.equal(updateBar({ restart: true, phone: true }).text, "Restart Control Room on the Mac once");
  for (const b of [updateBar({ update: u, plan: "page", phone: true }), r]) assert.doesNotMatch(b.text, /reload|relaunch/i);
});

test("update bar placement, both doors: Mac right under the rail's foot, phone right under the list, never in #notice", () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, "..", "src", f), "utf8");
  const mac = read("renderer/index.html");
  // The rail's foot holds the usage chip and the gear; the bar follows the foot, never sits inside it.
  assert.match(mac, /<div class="railfoot">\n\s*<div class="usage" id="usage"[^>]*><\/div>\n\s*<button type="button" class="ghost" id="settings"[^\n]*<\/button>\n\s*<\/div>\n\s*<div class="updbar" id="updbar" hidden><\/div>/);
  const ph = read("phone/index.html");
  assert.match(ph, /<header class="ptop">\n\s*<div class="usage" id="usage" hidden><\/div>/, "the phone's usage chip heads the header (tidy-up 3+4)");
  assert.doesNotMatch(ph, /<h1>Control Room<\/h1>/, "the big title is gone");
  const scroll = ph.slice(ph.indexOf('<div class="pscroll">'), ph.indexOf('<div class="updbar"'));
  assert.ok(!scroll.includes("updbar") && ph.indexOf('<div class="updbar"') > ph.indexOf('<div class="pscroll">'), "not inside the scrolling list");
  const sc = read("renderer/selfcheck.js");
  assert.doesNotMatch(sc, /updateHtml\(\)/, "the notice no longer carries the update");
  assert.match(sc, /renderUpdateBar\(\)/, "every notice redraw redraws the bar");
  const panels = read("renderer/panels.css");
  assert.match(panels, /\.updbar \{ flex: none;/);
  assert.match(panels, /\.ub-go \{[^}]*background: var\(--primary\); color: var\(--on-primary\);/, "filled with the primary-button teal (ruled 2026-12-09)");
  const phone = read("phone/phone.css");
  assert.match(phone, /--pbot: max\(10px, calc\(env\(safe-area-inset-bottom\) - 12px\)\);(?: --pside: max\(12px, var\(--pbot\)\);)? --ptabs-h: calc\(62px \+ var\(--pbot\)\)/, "the bottom bar owns the home-indicator band, dipping into it as iOS 26's bar");
  assert.match(phone, /\.phone \.rail, \.phone \.pnotes \{ padding-bottom: var\(--ptabs-h\); \}/, "so the update bar sits right above the bottom bar");
  assert.doesNotMatch(phone, /\.updbar[^{]*\{[^}]*env\(safe-area-inset-bottom\)/, "the update bar takes no inset of its own");
  // The button's fill and label are set once for every theme, light and dark (themes.css; contrast in themes.test.js).
  const shared = read("renderer/themes/themes.css");
  assert.equal((shared.match(/--primary:/g) || []).length, 2, "light and dark");
  assert.equal((shared.match(/--on-primary:/g) || []).length, 2, "light and dark");
});

// ---------- the shared copy's update source (source.js; SPEC "Updates" › Update available) ----------

const { createSource, parseSource, lastLine } = require("../src/main/source");
const SHA = (c) => c.repeat(40);
// A fake git/npm/node: answers by command; records every call.
function fakeExec({ upstream = SHA("b"), ancestor = true, fail = {} } = {}) {
  const calls = [];
  const exec = async (cmd, args, opts) => {
    const key = cmd + " " + args.filter((a) => a !== "-C" && !a.startsWith("/")).join(" ");
    calls.push({ key, opts });
    for (const [k, why] of Object.entries(fail)) if (key.startsWith(k)) { const e = new Error("exit 1"); e.stderr = "warn\n" + why + "\n"; throw e; }
    if (key === "git rev-parse @{u}") return { stdout: upstream + "\n" };
    if (key.startsWith("git merge-base") && !ancestor) throw new Error("not ancestor");
    return { stdout: "" };
  };
  return { exec, calls };
}
const SRC_STAMP = { id: "x", files: {}, source: { dir: "/Users/someone/Control Room", commit: SHA("a") } };
const flush = () => new Promise((r) => setImmediate(r));

test("source: only a stamp with an absolute dir and a full sha has one; his own app (no source) does nothing", async () => {
  assert.equal(parseSource({ id: "x", files: {} }), null);
  assert.equal(parseSource({ source: { dir: "rel", commit: SHA("a") } }), null);
  assert.equal(parseSource({ source: { dir: "/a", commit: "abc" } }), null);
  assert.deepEqual(parseSource(SRC_STAMP), SRC_STAMP.source);
  const f = fakeExec();
  const s = createSource({ stamp: { id: "x", files: {} }, exec: f.exec, log: () => {} });
  assert.equal(s.on, false); assert.equal(s.view(), null);
  await s.check(); s.start();
  assert.equal(f.calls.length, 0);
  assert.equal(s.fetch().ok, false);
});

test("source: a newer upstream that descends from the built commit is available; equal or diverged is not", async () => {
  for (const [opts, want] of [[{}, "available"], [{ upstream: SHA("a") }, "none"], [{ ancestor: false }, "none"]]) {
    const f = fakeExec(opts);
    const s = createSource({ stamp: SRC_STAMP, exec: f.exec, log: () => {} });
    await s.check();
    assert.equal(s.view().state, want, JSON.stringify(opts));
    assert.equal(f.calls[0].key, "git fetch --quiet");
  }
  // A failed check (offline, signed out) shows nothing; it is logged.
  const lines = [];
  const s = createSource({ stamp: SRC_STAMP, exec: fakeExec({ fail: { "git fetch": "fatal: could not read Username" } }).exec, log: (l) => lines.push(l) });
  await s.check();
  assert.equal(s.view().state, "none");
  assert.match(lines[0], /check failed: fatal: could not read Username/);
});

test("source: the click pulls, installs and builds in order, once; a failed step shows its last line and retries", async () => {
  const f = fakeExec();
  let changes = 0;
  const s = createSource({ stamp: SRC_STAMP, exec: f.exec, log: () => {}, onChange: () => changes++ });
  assert.equal(s.fetch().ok, false, "nothing checked yet");
  await s.check();
  assert.deepEqual(s.view(), { state: "available", id: SHA("b"), error: null, dismissed: false });
  f.calls.length = 0;
  assert.deepEqual(s.fetch(), { ok: true });
  assert.equal(s.view().state, "working");
  assert.deepEqual(s.fetch(), { ok: true, already: true });
  await flush(); await flush(); await flush();
  assert.deepEqual(f.calls.map((c) => c.key), ["git pull --ff-only --quiet", "npm install --no-audit --no-fund", "node scripts/build-app.mjs"]);
  assert.ok(f.calls.every((c) => c.opts.cwd === SRC_STAMP.source.dir && c.opts.timeout > 0));
  assert.equal(s.view().state, "done");
  f.calls.length = 0; await s.check();
  assert.equal(f.calls.length, 0, "built: no more checks until the relaunch");
  assert.ok(changes >= 3);

  const g = fakeExec({ fail: { "npm install": "npm ERR! network timeout" } });
  const t = createSource({ stamp: SRC_STAMP, exec: g.exec, log: () => {} });
  await t.check(); t.fetch();
  await flush(); await flush(); await flush();
  assert.deepEqual(t.view(), { state: "failed", id: SHA("b"), error: "npm ERR! network timeout", dismissed: false });
  assert.ok(!g.calls.some((c) => c.key.startsWith("node")), "no build after a failed install");
  assert.deepEqual(t.fetch(), { ok: true }, "Update again retries");
});

test("source: × hides only that upstream commit; a timer starts the first check after a minute, then hourly", async () => {
  let up = SHA("b");
  const exec = async (cmd, args) => (args.includes("@{u}") ? { stdout: up } : { stdout: "" });
  const s = createSource({ stamp: SRC_STAMP, exec, log: () => {} });
  await s.check();
  s.dismiss("nope"); assert.equal(s.view().dismissed, false);
  s.dismiss(SHA("b")); assert.equal(s.view().dismissed, true);
  up = SHA("c"); await s.check();
  assert.equal(s.view().dismissed, false, "a newer commit shows again");

  const set = [];
  const timers = { setTimeout: (fn, ms) => { set.push(["t", ms, fn]); return 1; }, setInterval: (fn, ms) => { set.push(["i", ms]); return 2; }, clearTimeout() {}, clearInterval() {} };
  const u = createSource({ stamp: SRC_STAMP, exec, log: () => {}, timers });
  u.start(); u.start();
  assert.equal(set.length, 1); assert.equal(set[0][1], 60000);
  set[0][2]();
  assert.deepEqual(set[1], ["i", 3600000]);
});

test("lastLine: the last printed line, a timeout in words, at most 160 characters", () => {
  assert.equal(lastLine({ stderr: "a\nb\n\n" }), "b");
  assert.equal(lastLine({ killed: true, stderr: "x" }), "it took too long");
  assert.equal(lastLine({ message: "m" }), "m");
  assert.equal(lastLine({ stderr: "z".repeat(300) }).length, 160);
});

test("update bar: the shared copy's Update available, working, failed; a built update wins", () => {
  const { updateBar } = require("../src/lib/updateplan");
  const src = (o) => ({ id: "b1", kind: "none", source: { state: "available", id: SHA("b"), error: null, dismissed: false, ...o } });
  assert.deepEqual(updateBar({ update: src(), plan: "none" }), { text: "Update available", go: "fetch", x: "fetch", id: SHA("b") });
  assert.equal(updateBar({ update: src({ dismissed: true }), plan: "none" }), null);
  assert.equal(updateBar({ update: src(), plan: "none", phone: true, dismissedId: SHA("b") }), null);
  assert.ok(updateBar({ update: src({ dismissed: true }), plan: "none", phone: true }), "the phone keeps its own ×");
  assert.deepEqual(updateBar({ update: src({ state: "working" }), plan: "none" }), { text: "Getting the update…", go: null, x: null });
  assert.deepEqual(updateBar({ update: src({ state: "failed", error: "npm ERR! x" }), plan: "none" }), { text: "Couldn't update: npm ERR! x", go: "fetch", x: null });
  assert.deepEqual(updateBar({ update: src({ state: "done" }), plan: "none" }), { text: "Installing the update…", go: null, x: null }, "installed: the new version shows in seconds");
  assert.equal(updateBar({ update: { ...src(), kind: "relaunch" }, plan: "relaunch" }).text, "New version ready");
  assert.equal(updateBar({ update: { id: "b1", kind: "none", source: null }, plan: "none" }), null, "his own app");
});

test("updates: view carries the source's state; fetch and dismiss reach it; no source, a clear refusal", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-upd-src-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "build.json"), JSON.stringify(stamp()));
  const calls = [];
  const source = { view: () => ({ state: "available", id: SHA("b") }), fetch: () => { calls.push("fetch"); return { ok: true }; },
    dismiss: (id) => calls.push("dismiss " + id), start: () => calls.push("start"), stop: () => calls.push("stop") };
  const u = createUpdates({ appDir: dir, loaded: () => MAIN_LOADED, source });
  assert.deepEqual(u.view().source, { state: "available", id: SHA("b") });
  assert.deepEqual(u.phoneApi.phoneUpdateFetch(), { ok: true });
  u.dismiss(SHA("b"));
  u.start(); u.stop();
  assert.deepEqual(calls, ["fetch", "dismiss " + SHA("b"), "start", "stop"]);
  const none = createUpdates({ appDir: dir, loaded: () => MAIN_LOADED, source: null });
  assert.equal(none.view().source, undefined);
  assert.equal(none.fetch().ok, false);
  const auto = createUpdates({ appDir: dir, loaded: () => MAIN_LOADED });
  assert.equal(auto.view().source, undefined, "a stamp without a source (his app) makes none");
});

test("build-app records a source only without shared.private.json (his repo never gets one)", () => {
  const b = fs.readFileSync(path.join(__dirname, "..", "scripts", "build-app.mjs"), "utf8");
  assert.match(b, /if \(!fs\.existsSync\(path\.join\(root, "shared\.private\.json"\)\)\) \{\n\s*try \{ stamp\.source = \{ dir: root, commit: execFileSync\("git", \["-C", root, "rev-parse", "HEAD"\]/);
  assert.match(b, /JSON\.stringify\(stamp\)/);
});

test("settings restart: the same veil-then-relaunch with nothing new installed, single-flight with an update", (t) => {
  const { u, timers, calls } = relaunchable(t);
  assert.equal(u.view().kind, "none");
  assert.deepEqual(u.restart(), { ok: true, kind: "relaunch" });
  assert.deepEqual(calls, ["veil"]);
  u.shown(); timers.run();
  assert.deepEqual(calls, ["veil", "relaunch"]);
  assert.deepEqual(u.restart(), { ok: true, kind: "relaunch", already: true });
  assert.deepEqual(u.apply(), { ok: true, kind: "relaunch", already: true });
});

test("updateBar: Settings changed (Mac only) after New version ready, ahead of the source; × hides that count", () => {
  const { updateBar, updateModal } = require("../src/lib/updateplan");
  const s = updateBar({ settings: 2 });
  assert.deepEqual(s, { text: "Settings changed", go: "settings", x: "settings", id: 2, label: "Restart" });
  assert.equal(updateBar({ settings: 2, settingsHidden: 2 }), null);
  assert.equal(updateBar({ settings: 3, settingsHidden: 2 }).go, "settings", "a later save shows it again");
  assert.equal(updateBar({ settings: 2, phone: true }), null, "never on the phone");
  const u = { kind: "relaunch", id: "b2", source: { state: "available", id: "c9" } };
  assert.equal(updateBar({ update: u, plan: "relaunch", settings: 1 }).text, "New version ready");
  assert.equal(updateBar({ update: u, plan: "none", settings: 1 }).text, "Settings changed");
  assert.equal(updateBar({ settings: 1, restart: true }).x, "restart");
  const ready = updateBar({ update: u, plan: "relaunch" });
  assert.equal(updateModal({ bar: ready }), "b2");
  assert.equal(updateModal({ bar: ready, laterId: "b2" }), null, "Later leaves the pill");
  assert.equal(updateModal({ bar: ready, laterId: "b1" }), "b2", "a newer build opens the dialog again");
  assert.equal(updateModal({ bar: ready, phone: true }), null, "the phone keeps its pill");
  assert.equal(updateModal({ bar: s }), "settings:2", "Settings changed opens one too");
  assert.equal(updateModal({ bar: s, laterId: "settings:2" }), null);
  assert.equal(updateModal({ bar: updateBar({ settings: 3 }), laterId: "settings:2" }), "settings:3", "a later save opens it again");
  assert.equal(updateModal({ bar: updateBar({ update: u, plan: "none" }) }), null, "Update available never does");
});

// ---------- Settings › Updates: Check for updates ----------

test("checkNow: reads the installed stamp now, asks the source now, shows a hidden update again, starts nothing", async (t) => {
  const a = stamp(), dir = appDir(t, a);
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ version: "0.1.14" }));
  const calls = []; let answer = { ok: true, state: "none" }, changes = 0, relaunched = 0;
  const source = { on: true, view: () => ({ state: "none", id: null }), check: async (manual) => { calls.push("check " + manual); return answer; },
    fetch: () => { calls.push("fetch"); return { ok: true }; }, dismiss: () => {}, start: () => {}, stop: () => {} };
  const u = createUpdates({ appDir: dir, loaded: () => MAIN_LOADED, settleMs: 5, source, onChange: () => changes++, relaunch: () => relaunched++ });
  assert.equal(u.view().version, "0.1.14");
  let r = await u.checkNow();
  assert.equal(r.ok, true); assert.equal(r.update.kind, "none"); assert.deepEqual(calls, ["check true"]);
  assert.ok(changes >= 1, "the doors redraw");
  // Offline or signed out: the reason comes back (the hourly check only logs it).
  answer = { ok: false, error: "fatal: could not read Username" };
  r = await u.checkNow();
  assert.equal(r.ok, false); assert.equal(r.error, "fatal: could not read Username");
  // A new install found by the click itself: taken without waiting for the 5 s poll; the source is not asked; no relaunch.
  calls.length = 0;
  fs.writeFileSync(path.join(dir, "build.json"), JSON.stringify(stamp({ "main/main.js": "2" })));
  const [x, y] = await Promise.all([u.checkNow(), u.checkNow()]); // single-flight
  assert.equal(x, y);
  assert.equal(x.update.kind, "relaunch"); assert.deepEqual(calls, []); assert.equal(relaunched, 0);
  // A dismissed build shows again after a check.
  u.dismiss(x.update.id); assert.equal(u.view().dismissed, true);
  assert.equal((await u.checkNow()).update.dismissed, false);
  // A dev run: nothing to check. The phone's route is the same call.
  assert.deepEqual(await createUpdates({ appDir: appDir(t, null), loaded: () => MAIN_LOADED }).checkNow(), { ok: true, update: null });
  assert.equal((await u.phoneApi.phoneUpdateCheck()).ok, true);
});

test("source and release: a manual check answers what it found and un-hides a dismissed update", async () => {
  const f = fakeExec();
  const s = createSource({ stamp: SRC_STAMP, exec: f.exec, log: () => {} });
  assert.deepEqual(await s.check(true), { ok: true, state: "available" });
  s.dismiss(s.view().id); assert.equal(s.view().dismissed, true);
  assert.deepEqual(await s.check(true), { ok: true, state: "available" });
  assert.equal(s.view().dismissed, false);
  const bad = createSource({ stamp: SRC_STAMP, exec: fakeExec({ fail: { "git fetch": "fatal: could not read Username" } }).exec, log: () => {} });
  assert.deepEqual(await bad.check(true), { ok: false, error: "fatal: could not read Username" });
  assert.deepEqual(await createSource({ stamp: { id: "x", files: {} }, exec: f.exec, log: () => {} }).check(true), { ok: true, state: "none" });
});

test("Settings › Updates: the page's line and its one button", () => {
  const { updatesPage, updatesValue } = require("../src/lib/updateplan");
  const up = (o = {}) => ({ kind: "none", id: "b1", version: "0.1.14", ...o });
  assert.deepEqual(updatesPage({ update: up() }), { version: "0.1.14", line: "", go: null, check: true });
  assert.deepEqual(updatesPage({ update: up(), checking: true }), { version: "0.1.14", line: "Checking…", go: null, check: true });
  assert.equal(updatesPage({ update: up(), check: { ok: true } }).line, "Up to date");
  assert.equal(updatesPage({ update: up(), check: { ok: false, error: "offline" } }).line, "Couldn't check: offline");
  assert.deepEqual(updatesPage({ update: up({ kind: "relaunch" }), plan: "relaunch", check: { ok: true } }), { version: "0.1.14", line: "New version ready", go: "apply", check: false });
  assert.equal(updatesPage({ update: up(), plan: "page" }).go, "apply", "the phone's own stale page");
  assert.deepEqual(updatesPage({ update: up({ source: { state: "available", id: "0.1.15" } }) }), { version: "0.1.14", line: "Update available", go: "fetch", check: false });
  assert.equal(updatesPage({ update: up({ source: { state: "working" } }) }).go, null);
  assert.equal(updatesPage({ update: up({ source: { state: "failed", error: "x" } }) }).line, "Couldn't update: x");
  assert.equal(updatesPage({ update: null }).check, false, "a dev run has nothing to check");
  assert.equal(updatesValue(updatesPage({ update: up() })), "0.1.14");
  assert.equal(updatesValue(updatesPage({ update: up({ kind: "relaunch" }), plan: "relaunch" })), "Update ready");
  const read = (f) => fs.readFileSync(path.join(__dirname, "..", "src", f), "utf8");
  const page = read("renderer/update.js");
  assert.match(page, /settingsSection\(\{ id: "updates", label: "Updates"/);
  assert.match(page, /if \(e\.target\.closest\("\[data-upd-check\]"\) && e\.detail >= 1\) updCheckNow\(el\);/, "a pointer click only");
  assert.match(read("main/preload.js"), /updateCheck: \(\) => ipcRenderer\.invoke\("cr:update-check"\)/);
  assert.match(read("phone/shim.js"), /updateCheck: \(\) => call\("phoneUpdateCheck", \[\]\)/);
});

// ---------- an update asked for from a linked Mac (SPEC "Linked Control Rooms" › Update a linked Mac) ----------

const REL_FEED = "https://api.example.com/repos/someone/cr-releases/releases/latest";
// An app folder inside a .app, installed from a release, with a source the test moves by hand.
function releaseApp(t, { version = "0.1.27", release = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cr-upd-remote-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const bundle = path.join(root, "Control Room.app"), dir = path.join(bundle, "Contents", "Resources", "app");
  fs.mkdirSync(dir, { recursive: true });
  const made = (over = {}) => ({ ...stamp(over), ...(release ? { release: { version, feed: REL_FEED } } : {}) });
  fs.writeFileSync(path.join(dir, "build.json"), JSON.stringify(made()));
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ version }));
  const calls = [], s = { state: "none", id: null, error: null, check: { ok: true, state: "none" }, fetch: { ok: true } };
  const source = { on: true, view: () => ({ state: s.state, id: s.id, error: s.error }), check: async (manual) => { calls.push("check " + manual); return s.check; },
    fetch: (opts) => { calls.push(["fetch", opts]); return s.fetch; }, dismiss: () => {}, start: () => {}, stop: () => {} };
  return { root, bundle, dir, made, calls, s, source, comebackFile: path.join(root, "update-comeback.json") };
}

test("remote update: only a copy installed from a release; nothing new answers current and wishes for nothing", async (t) => {
  const src = releaseApp(t, { release: false });
  const plain = createUpdates({ appDir: src.dir, loaded: () => MAIN_LOADED, source: src.source });
  assert.deepEqual(await plain.remote(), { ok: false, release: false });
  assert.deepEqual(plain.status(), { release: false, version: "0.1.27", state: "none", to: "", error: "" });
  assert.deepEqual(src.calls, [], "nothing is even checked");
  assert.deepEqual(createUpdates({ appDir: appDir(t, null), loaded: () => MAIN_LOADED }).status(), { release: false, version: "", state: "none", to: "", error: "" }, "a dev run");
  const m = releaseApp(t);
  const off = createUpdates({ appDir: m.dir, loaded: () => MAIN_LOADED, source: { ...m.source, on: false } });
  assert.deepEqual(await off.remote(), { ok: false, release: false }, "a release copy with no feed");
  const u = createUpdates({ appDir: m.dir, loaded: () => MAIN_LOADED, source: m.source, comebackFile: m.comebackFile });
  assert.deepEqual(u.status(), { release: true, version: "0.1.27", state: "none", to: "", error: "" });
  assert.deepEqual(await u.remote(), { ok: true, state: "current", version: "0.1.27" });
  assert.deepEqual(m.calls, ["check true"]);
  assert.equal(u.wishing(), false);
  // The check itself failing is said in its own words; nothing is fetched.
  m.s.check = { ok: false, error: "the feed answered 503" };
  assert.deepEqual(await u.remote(), { ok: false, error: "Couldn't check for updates: the feed answered 503" });
  assert.equal(u.wishing(), false);
});

test("remote update: check, get (keeping the old app) and restart, each by itself; one fetch only; a refused fetch says why", async (t) => {
  const m = releaseApp(t);
  let relaunched = 0, veils = 0;
  const u = createUpdates({ appDir: m.dir, loaded: () => MAIN_LOADED, source: m.source, comebackFile: m.comebackFile, settleMs: 5, shownMinMs: 1, shownWaitMs: 5,
    relaunch: () => relaunched++, onRelaunching: () => veils++ });
  m.s.state = "available"; m.s.id = "0.1.28";
  assert.deepEqual(u.status(), { release: true, version: "0.1.27", state: "available", to: "0.1.28", error: "" });
  assert.deepEqual(await u.remote(), { ok: true, state: "getting", version: "0.1.27" });
  assert.deepEqual(m.calls, ["check true", ["fetch", { keepOld: true, comebackFile: m.comebackFile }]]);
  assert.equal(u.wishing(), true);
  m.s.state = "working";
  assert.equal(u.drive(), "getting");
  assert.equal(u.status().state, "working");
  m.s.state = "done";
  assert.equal(u.drive(), "getting", "installed: the stamp watch says relaunch within seconds");
  assert.equal(u.status().state, "ready");
  assert.equal(m.calls.length, 2, "never fetched twice");
  assert.equal(relaunched + veils, 0);
  // The new app is on disk: the next step restarts into it, with nobody's click.
  fs.writeFileSync(path.join(m.dir, "build.json"), JSON.stringify(m.made({ "main/main.js": "m2" })));
  await u.checkNow();
  assert.equal(u.drive(), "restarting");
  assert.equal(u.wishing(), false);
  assert.equal(veils, 1, "a Mac with a window shows its usual veil");
  assert.equal(u.status().state, "restarting");
  for (let i = 0; i < 100 && !relaunched; i++) await wait(10);
  assert.equal(relaunched, 1);
  assert.deepEqual(await u.remote(), { ok: true, state: "restarting", version: "0.1.27" }, "asked again while it restarts: it joins");
  // A fetch the source refuses; a fetch that then fails ends the wish, and its reason shows in the status.
  const n = releaseApp(t);
  const v = createUpdates({ appDir: n.dir, loaded: () => MAIN_LOADED, source: n.source, comebackFile: n.comebackFile });
  n.s.state = "available"; n.s.id = "0.1.28"; n.s.fetch = { ok: false, error: "This copy has no update source." };
  assert.deepEqual(await v.remote(), { ok: false, error: "This copy has no update source." });
  assert.equal(v.wishing(), false);
  n.s.fetch = { ok: true };
  assert.equal((await v.remote()).state, "getting");
  n.s.state = "failed"; n.s.error = "the checksum does not match";
  assert.equal(v.drive(), null);
  assert.equal(v.wishing(), false);
  assert.deepEqual(v.status(), { release: true, version: "0.1.27", state: "failed", to: "0.1.28", error: "the checksum does not match" });
  assert.equal((await v.remote()).state, "getting", "the next tap tries the failed one again");
});

test("remote update: the wish ends after 30 minutes, so nothing restarts this Mac hours later", async (t) => {
  const m = releaseApp(t);
  let at = 1765500000000, relaunched = 0, veils = 0;
  const u = createUpdates({ appDir: m.dir, loaded: () => MAIN_LOADED, source: m.source, comebackFile: m.comebackFile, settleMs: 5, now: () => at, relaunch: () => relaunched++, onRelaunching: () => veils++ });
  m.s.state = "available"; m.s.id = "0.1.28";
  assert.equal((await u.remote()).state, "getting");
  m.s.state = "working";
  at += 29 * 60 * 1000;
  assert.equal(u.drive(), "getting");
  at += 2 * 60 * 1000;
  fs.writeFileSync(path.join(m.dir, "build.json"), JSON.stringify(m.made({ "main/main.js": "m2" })));
  await u.checkNow();
  assert.equal(u.drive(), null);
  assert.equal(u.wishing(), false);
  assert.equal(relaunched + veils, 0, "the new app waits for the user's own Update");
  assert.equal(u.status().state, "ready");
});

test("remote update: a new app that never started is said once this Mac is back on the old one; the comeback shell runs only with the kept app and its note", async (t) => {
  const m = releaseApp(t);
  const mk = () => createUpdates({ appDir: m.dir, loaded: () => MAIN_LOADED, source: m.source, comebackFile: m.comebackFile });
  assert.equal(mk().comeback(), null);
  fs.writeFileSync(m.comebackFile, JSON.stringify({ from: "0.1.27", to: "0.1.28", at: Date.now() }));
  fs.mkdirSync(m.bundle + ".failed");
  const u = mk();
  assert.deepEqual(u.status(), { release: true, version: "0.1.27", state: "failed", to: "0.1.28", error: "0.1.28 didn't start. Back on 0.1.27." });
  assert.deepEqual([fs.existsSync(m.comebackFile), fs.existsSync(m.bundle + ".failed")], [false, false], "the note and the set-aside app are gone");
  assert.equal((await u.remote()).state, "current");
  assert.equal(u.status().state, "none", "said until the next tap");
  // Just swapped, not yet restarted: both are there, so the relaunch gets its comeback.
  fs.writeFileSync(m.comebackFile, JSON.stringify({ from: "0.1.27", to: "0.1.28", at: Date.now() }));
  assert.equal(u.comeback(), null, "no kept app: nothing to come back to");
  fs.mkdirSync(m.bundle + ".old");
  assert.deepEqual(u.comeback(), { bundle: m.bundle, note: m.comebackFile }, "the note's path rides along: the shell gates on it");
  assert.equal(createUpdates({ appDir: m.dir, loaded: () => MAIN_LOADED, source: m.source }).comeback(), null, "no note file configured");
});

// ---------- one Update click gets it AND restarts into it (his 2026-12-19 report: it asked for Update twice) ----------

test("his Update click: the update is got, then the app restarts into it by itself; a failed get ends it", async (t) => {
  const m = releaseApp(t);
  let relaunched = 0, veils = 0;
  const u = createUpdates({ appDir: m.dir, loaded: () => MAIN_LOADED, source: m.source, settleMs: 5, shownMinMs: 1, shownWaitMs: 5,
    relaunch: () => relaunched++, onRelaunching: () => veils++ });
  m.s.state = "available"; m.s.id = "0.1.28";
  assert.equal(u.view().follow, false);
  assert.deepEqual(u.fetch(), { ok: true });
  m.s.state = "working";
  assert.equal(u.view().follow, true, "the page can say it restarts by itself");
  m.s.state = "done";
  fs.writeFileSync(path.join(m.dir, "build.json"), JSON.stringify(m.made({ "main/main.js": "m2" })));
  u.check();
  for (let i = 0; i < 100 && !relaunched; i++) await wait(10);
  assert.equal(veils, 1, "the usual veil");
  assert.equal(relaunched, 1, "no second click");
  // A get that fails: no restart later, even when a build shows up.
  const n = releaseApp(t);
  let r2 = 0;
  const v = createUpdates({ appDir: n.dir, loaded: () => MAIN_LOADED, source: n.source, settleMs: 5, shownMinMs: 1, shownWaitMs: 5, relaunch: () => r2++ });
  n.s.state = "available"; n.s.id = "0.1.28";
  v.fetch();
  n.s.state = "failed"; n.s.error = "offline";
  fs.writeFileSync(path.join(n.dir, "build.json"), JSON.stringify(n.made({ "main/main.js": "m3" })));
  v.check();
  await wait(100);
  assert.equal(v.view().follow, false);
  assert.equal(r2, 0);
});

test("while the update is got the page and bar say each step, and that it restarts by itself", () => {
  const P = require("../src/lib/updateplan");
  assert.equal(P.workingWords({ step: "download", pct: 42 }), "Downloading the update… 42%");
  assert.equal(P.workingWords({ step: "check" }), "Checking the download…");
  assert.equal(P.workingWords({ step: "install" }), "Installing the update…");
  assert.equal(P.workingWords({ step: "build" }), "Building the update…");
  assert.equal(P.workingWords({}), "Getting the update…");
  const up = (o) => ({ version: "0.1.14", kind: "none", id: "b1", ...o });
  const w = P.updatesPage({ update: up({ source: { state: "working", step: "download", pct: 5 } }) });
  assert.equal(w.line, "Downloading the update… 5%");
  assert.equal(w.note, P.RESTART_NOTE);
  assert.equal(w.go, null);
  assert.equal(P.updatesPage({ update: up({ kind: "relaunch", follow: true }), plan: "relaunch" }).line, "Restarting into the new version…");
  assert.equal(P.updateBar({ update: up({ kind: "relaunch", follow: true }), plan: "relaunch" }).go, null, "no second Update button");
  assert.equal(P.updatesPage({ update: up({ kind: "relaunch" }), plan: "relaunch" }).go, "apply", "found without his click: still his Update");
});
