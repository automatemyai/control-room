"use strict";
// "Back from flush" (SPEC "Flush view"): once a lane's part in a flush ends and it wakes, its status line reads
// "Back from flush" until HE sends it a message; finishing a flush never turns it unread. Plus the chat log's
// newest-page window and its scroll anchor (lib/ui.js). Made-up data only.
const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../src/lib/state");
const { partDone } = require("../src/addons/flush/lib");
const { FlushWatch } = require("../src/addons/flush/main");
const { registerActions } = require("../src/main/actions");
const U = require("../src/lib/ui");

const ev = (event, ts, extra = {}) => ({ event, ts, session_id: "s1", ...extra });
const prompt = (ts, extra) => ev("UserPromptSubmit", ts, { prompt_head: "made-up wake line", ...extra });

test("partDone: compacted after the flush, or released / notes-only and compacted (free)", () => {
  const view = { n: 5, lanes: { A: { group: "flush", stage: "Compacted" }, B: { group: "flush", stage: "Signed off" },
    C: { group: "free", stage: null }, D: { group: "notes", stage: "Writing notes" } } };
  assert.deepEqual(partDone(view).sort(), ["A", "C"]);
  assert.deepEqual(partDone(null), []);
});

test("the wake after a flush reads Back from flush, not unread; its own later turns keep it", () => {
  let r = S.applyCompacted(S.initialRecord(), 1000);
  r = S.markFlushBack(r, 5, 1000);
  assert.equal(S.activityText(r).startsWith("Compacted"), true, "asleep: still the compacted line");
  r = S.applyEvent(r, prompt(2000));
  r = S.applyEvent(r, ev("Stop", 3000));
  assert.equal(r.status, "read", "finishing a flush is not unread");
  assert.equal(S.activityText(r), "Back from flush");
  // It works on its own (re-reading docs, prep): working shows its work, and it comes back to Back from flush.
  r = S.applyEvent(r, prompt(4000));
  assert.equal(S.activityText(r), "Working");
  r = S.applyEvent(r, ev("Stop", 5000));
  assert.equal(r.status, "read");
  assert.equal(S.activityText(r), "Back from flush");
  // His open does not end it.
  r = S.markRead(r);
  assert.equal(S.activityText(r), "Back from flush");
  // His send does.
  r = S.clearFlushBack(r);
  assert.equal(S.backFromFlush(r), false);
  assert.match(S.activityText(r), /^Idle/);
  // Once per flush: the same flush never marks it again.
  assert.equal(S.markFlushBack(r, 5, 1000), r);
});

test("an unread answer to him stays unread through the flush; a wake that beat the mark turns read", () => {
  let r = { ...S.initialRecord(), status: "unread", unseen: true, since: 500 };
  r = S.markFlushBack(r, 6, 1000); // the unread came before the compact: it is still his to read
  r = S.applyEvent(r, prompt(2000));
  r = S.applyEvent(r, ev("Stop", 3000));
  assert.equal(r.status, "unread");
  let w = S.applyCompacted(S.initialRecord(), 1000);
  w = S.applyEvent(w, prompt(2000));
  w = S.applyEvent(w, ev("Stop", 3000)); // the wake ended before main saw the part end
  assert.equal(w.status, "unread");
  w = S.markFlushBack(w, 6, 1000);
  assert.equal(w.status, "read");
  assert.equal(S.activityText(w), "Back from flush");
});

test("FlushWatch marks each lane whose part ended, once, and saves the records", () => {
  const records = { A: S.applyCompacted(S.initialRecord(), 1000), B: { ...S.initialRecord() }, C: { ...S.initialRecord() } };
  let saved = 0, view = { n: 5, phase: "running", lanes: { A: { group: "flush", stage: "Compacted", tone: "done" }, B: { group: "flush", stage: "Compacting", tone: "spin" } } };
  const w = new FlushWatch({ exec: async () => "", clock: { tick() {} }, records, isRunning: () => true, now: () => 9000,
    saveRecords: () => saved++, derive: () => JSON.parse(JSON.stringify(view)) });
  assert.equal(w.update(), true);
  assert.deepEqual(records.A.flushBack, { n: 5, woke: false });
  assert.equal(records.B.flushBack, null);
  assert.equal(saved, 1);
  assert.equal(w.update(), false, "nothing new");
  assert.equal(saved, 1);
  view = { ...view, lanes: { ...view.lanes, B: { group: "flush", stage: "Compacted", tone: "done" } } };
  assert.equal(w.update(), true);
  assert.deepEqual(records.B.flushBack, { n: 5, woke: false });
  assert.equal(records.C.flushBack, null, "untouched lanes are never marked");
});

test("his send (composer or broadcast) ends Back from flush; nothing else he does does", async () => {
  const back = { ...S.initialRecord(), status: "read", flushBack: { n: 5, woke: true }, flushBackN: 5 };
  const records = { A: { ...back }, B: { ...back } };
  const sets = [];
  const handlers = {};
  const api = registerActions({
    composer: { sendText: async () => {} }, answerer: {}, fromApp: () => true, validKey: () => true, records, isRunning: () => true,
    transcripts: {}, store: { get: () => [], set: (k) => sets.push(k) }, setLiveMode() {}, dialogChanged() {}, clearNeeds() {},
    ipc: { handle: (n, f) => { handlers[n] = f; }, on: (n, f) => { handlers[n] = f; } },
  });
  assert.equal((await api.send("A", "made-up message")).ok, true);
  assert.equal(S.backFromFlush(records.A), false);
  assert.equal(S.backFromFlush(records.B), true);
  await api.broadcast("free", "made-up broadcast", ["B"]);
  assert.equal(S.backFromFlush(records.B), false);
  assert.ok(sets.includes("agents"), "kept with the records in the store (survives a restart)");
});

test("chat log window: the newest page, a page more each time, and the scroll anchor holds the view", () => {
  assert.equal(U.LOG_PAGE, 80);
  assert.deepEqual(U.logWindow(500), { from: 420, more: true });
  assert.deepEqual(U.logWindow(500, 160), { from: 340, more: true });
  assert.deepEqual(U.logWindow(50), { from: 0, more: false });
  assert.deepEqual(U.logWindow(500, 9999), { from: 0, more: false });
  // Scrolled up: 3 new blocks came in below; the block drawn first last time (420) stays drawn. Pinned (-1): newest page.
  assert.deepEqual(U.logWindow(503, 80, 420), { from: 420, more: true });
  assert.deepEqual(U.logWindow(503, 80, -1), { from: 423, more: true });
  assert.deepEqual(U.logWindow(503, 80, 450), { from: 423, more: true }, "a keep inside the page changes nothing");
  // 3000px of log scrolled to 120px; older blocks add 2400px above: the same content stays in view.
  assert.equal(U.anchorTop(3000, 120, 5400), 2520);
  assert.equal(U.anchorTop(3000, 120, 3000), 120);
});

test("a sheet gesture's direction is locked on its first ~10 px: sideways never drags the sheet", () => {
  assert.equal(U.gestureAxis(4, 3), null, "not decided yet");
  assert.equal(U.gestureAxis(14, 5), "x");
  assert.equal(U.gestureAxis(-14, 9), "x");
  assert.equal(U.gestureAxis(3, 12), "y");
  assert.equal(U.gestureAxis(10, 10), "y", "a tie is a drag");
  const fs = require("fs"), path = require("path");
  const phone = fs.readFileSync(path.join(__dirname, "..", "src", "phone", "phone.js"), "utf8");
  const swipe = phone.slice(phone.indexOf("(function swipeToClose"), phone.indexOf("})();", phone.indexOf("(function swipeToClose")));
  assert.match(swipe, /drag\.axis = CRUi\.gestureAxis\(dx, dy\)/);
  assert.match(swipe, /if \(drag\.axis === "x"\) \{[^}]*drag = null; return; \}/);
  assert.match(fs.readFileSync(path.join(__dirname, "..", "src", "phone", "phone.css"), "utf8"), /\.phone \.bc-cards \{[^}]*touch-action: pan-x/);
});

test("a resync keeps his place in a chat he had scrolled up in; at the bottom it lands on the newest", () => {
  const fs = require("fs"), path = require("path");
  const app = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "app.js"), "utf8");
  assert.match(app, /if \(reset\) \{ items\[key\] = pinned\[key\] === false \? CRUi\.keepOnReset\(items\[key\], list\) : list\.slice\(\); renderLog\(key, \{ forceBottom: pinned\[key\] !== false, quiet: true \}\)/);
  assert.match(app, /rememberPlace\(el\.dataset\.log\)[\s\S]*panes\.forEach\(restorePlace\)/);
});

test("aquarium: sleepers hover low at their own spots, idle fish drift lazily, open chats' fish come forward", () => {
  const A = require("../src/lib/aquarium");
  const spots = [0, 1, 2, 3].map((i) => A.sleepSpot(i, 4, 400, 600, 36));
  assert.equal(new Set(spots.map((p) => Math.round(p.x))).size, 4, "each at its own place");
  for (const p of spots) assert.ok(p.y < 600 - 15 && p.y > 600 - 70, "low, above the sand: " + p.y);
  const a = A.lazyPoint(3.1, 0, 400, 60, 500), b = A.lazyPoint(3.1, 1, 400, 60, 500);
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 12, "slow: under 12 px a second");
  for (let t = 0; t < 600; t += 7) {
    const p = A.lazyPoint(1.7, t, 400, 60, 500, 200, 70);
    assert.ok(p.y >= 130 && p.y <= 270 && p.x >= 0 && p.x <= 400, "loosely at its row's height");
  }
  assert.deepEqual(A.focusOf("A", new Set()), { depth: 1, alpha: 1, front: 0 });
  assert.equal(A.focusOf("A", new Set(["A", "B"])).front, 1);
  assert.equal(A.focusOf("B", new Set(["A", "B"])).front, 1, "every open pane equally");
  assert.ok(A.focusOf("C", new Set(["A"])).alpha < 1);
});

test("FlushWatch keeps the last flush it saw Done and feeds it back after a restart (flush 1202, 2026-11-05)", () => {
  const saved = [];
  let seen = null;
  const view = { n: 1202, phase: "done", lanes: {} };
  const w = new FlushWatch({ exec: async () => "", clock: { tick() {} }, records: {}, isRunning: () => true, now: () => 9000,
    saveDoneN: (n) => saved.push(n), derive: (input) => { seen = input.doneN; return view; } });
  w.update();
  assert.equal(seen, 0);
  assert.deepEqual(saved, [1202]);
  w.update();
  assert.equal(seen, 1202);
  assert.deepEqual(saved, [1202], "saved once");
  const again = new FlushWatch({ exec: async () => "", clock: { tick() {} }, records: {}, isRunning: () => true, now: () => 9000,
    doneN: 1202, derive: (input) => { seen = input.doneN; return null; } });
  again.update();
  assert.equal(seen, 1202, "an app restart starts from the stored number");
});

test("a lane released after push two that never compacted is free, but its unread reply is not taken for a wake (lane A, flush 1202)", () => {
  const records = { A: { ...S.initialRecord(), status: "unread", since: 5000 } };
  const view = { n: 1202, phase: "done", startedAt: 3000, lanes: { A: { group: "free", stage: null, tone: null } } };
  const w = new FlushWatch({ exec: async () => "", clock: { tick() {} }, records, isRunning: () => true, now: () => 9000, derive: () => view });
  w.item("A", { kind: "note", text: "Compacted", ts: 1000 }); // its last compact was before the flush
  w.update();
  assert.equal(records.A.status, "unread");
  assert.equal(records.A.flushBack, null);
  assert.equal(records.A.flushBackN, undefined, "never marked");
});

test("a rail rebuild waits while his button is down on it, so the pressed row still gets its click (2026-11-09)", () => {
  const fs = require("fs"), path = require("path");
  const app = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "app.js"), "utf8");
  assert.match(app, /function renderRail\(\) \{\n  if \(railHold\.down\) \{ railHold\.pending = true; return; \}/);
  assert.match(app, /getElementById\("rows"\)\.addEventListener\("pointerdown"[^\n]*\n[^\n]*setTimeout\(railRelease, 1500\)/);
  for (const ev of ["pointerup", "pointercancel", "blur"]) assert.match(app, new RegExp(`window\\.addEventListener\\("${ev}", railRelease\\)`));
  assert.match(app, /if \(railHold\.pending\) \{ railHold\.pending = false; setTimeout\(\(\) => renderRail\(\), 0\); \}/);
});

test("the sidebar's Robots group starts folded; its header toggles it and, folded, keeps the count and the worst dot (2026-11-09)", () => {
  const fs = require("fs"), path = require("path"), vm = require("vm");
  const src = fs.readFileSync(path.join(__dirname, "..", "src", "addons", "robots", "renderer.js"), "utf8");
  const store = {}, rails = [];
  const ctx = { console, window: {}, document: { addEventListener() {}, getElementById: () => null }, renderRail: () => rails.push(1), settingsSection() {},
    localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } },
    esc: (s) => String(s).replace(/[&<>"]/g, ""), bvList: [] };
  vm.createContext(ctx);
  vm.runInContext(src + "\nthis.api = { robotsRailHtml, rbWorst, setView: (v) => { robotsView = v; }, open: () => rbRailOpen };", ctx);
  const { api } = ctx;
  api.setView({ shown: [{ id: "a", name: "Sync", health: "running" }, { id: "b", name: "Mail", health: "stale" }] });
  const folded = api.robotsRailHtml();
  assert.match(folded, /data-rb-groupfold aria-expanded="false"/);
  assert.doesNotMatch(folded, /data-rb-fold[ =>]/, "the rail head must not wear the Robots panel's fold attribute (one click flipped both)");
  assert.match(folded, /<span class="gcount">2<\/span><span class="rb-dot rb-stale"/);
  assert.doesNotMatch(folded, /data-rb-rail/, "no robot rows while folded");
  assert.equal(api.rbWorst([{ health: "running" }, { health: "failed" }, { health: "stale" }]), "failed");
  api.setView(null);
  assert.equal(api.robotsRailHtml(), "", "no robots shown: no group");
});

test("FlushWatch keeps a lane's flush track across its clear and feeds the clear in as its boundary", () => {
  const records = { A: { ...S.initialRecord(), clearStart: { at: 7000, sessionId: "s-new" } } };
  let seen = null;
  const w = new FlushWatch({ exec: async () => "", clock: { tick() {} }, records, isRunning: () => true, now: () => 9000,
    derive: (input) => { seen = input; return null; } });
  w.item("A", { kind: "note", peer: true, from: "Integrator", head: "flush 1224: full", ts: 1000 });
  w.reset("A", true); // a new transcript in the same lane: the /clear
  w.update();
  assert.deepEqual(seen.tracks.A.msgs.map((m) => m.n), [1224], "the get-ready line survives the clear");
  assert.equal(seen.hookCleared.A, 7000);
  w.reset("A"); // a tailer reset replays the same file: starts over
  w.update();
  assert.deepEqual(seen.tracks.A.msgs, []);
});
