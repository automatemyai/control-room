"use strict";
// When statuses appear and clear (SPEC "When statuses appear and clear"; ruled 2026-11-05 8:10-8:12 AM CST):
// A. looking clears only the new-for-you marks, never the status words; B. what counts as looking (Mac, phone);
// C. Back from flush ends for good on later real activity; D. the other transitions. Made-up data only.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const S = require("../src/lib/state");
const { createStateApi } = require("../src/main/state-api");
const { ROUTES } = require("../src/main/phone/routes");

const T0 = Date.parse("2026-11-05T13:40:00Z");
const ev = (event, at, extra = {}) => ({ event, ts: new Date(at).toISOString(), session_id: "s1", ...extra });
const mine = (at) => ev("UserPromptSubmit", at, { prompt_head: "made-up ask", from_peer: false });
const peer = (at, key = "A") => ev("UserPromptSubmit", at, { prompt_head: "<cross-session-message from=x>", from_peer: true, peer_key: key });
const idleNotice = (at) => ev("UserPromptSubmit", at, { prompt_head: "[Cross-session idle notice] \"A: Data Ingest\" is idle" });
const stop = (at) => ev("Stop", at);
const run = (events, rec = S.initialRecord(), ctx = {}) => events.reduce((r, e) => S.applyEvent(r, e, ctx), rec);
const turnAsking = (reply) => [{ kind: "note", peer: true, text: "Message from A" }, { kind: "assistant", text: reply }];
const ownTurn = (reply) => [{ kind: "user", text: "made-up" }, { kind: "assistant", text: reply }];
const SRC = path.join(__dirname, "..", "src");

// ---------- A: looking clears the marks, never the words ----------

test("A: a seen helped lane keeps 'Helped A · time' and loses only its ring", () => {
  const r = run([peer(T0), stop(T0 + 5000)]);
  assert.equal(S.look(r, false), "peer");
  const seen = S.markRead(r);
  assert.equal(S.look(seen, false), "read", "the grey ring is gone");
  assert.equal(S.statusLine(seen, { labelOf: (k) => k }).kind, "helped");
  assert.equal(S.activityText(seen, { labelOf: (k) => k }), "Helped A · " + S.clock(T0 + 5000));
  assert.equal(S.rowModel(seen, { labelOf: (k) => k, now: T0 + 6000 }).label, "Helped A");
  assert.equal(S.markRead(seen), seen, "looking again changes nothing");
  // The lane's next activity replaces the words.
  assert.equal(S.statusLine(S.applyEvent(seen, mine(T0 + 9000))).kind, "working");
});

test("A: a seen compacted lane keeps 'Compacted 6:12' and loses only its dot", () => {
  const r = S.applyCompacted(run([mine(T0), stop(T0 + 1000)]), T0 + 60000);
  const seen = S.markRead(S.markRead(r));
  assert.equal(seen.status, "compacted");
  assert.equal(S.look(seen, false), "read");
  assert.equal(S.activityText(seen), "Compacted " + S.clock(T0 + 60000));
  assert.equal(S.rowModel(seen, { now: T0 + 61000 }).label, "Compacted");
});

test("A: a seen 'Asks you' drops the blue label and dot and reads as the peer turn it was (Helped A)", () => {
  const asked = S.applyPeerAsk(run([peer(T0), stop(T0 + 5000)]), turnAsking("Done.\n\n**For you**\n- approve?"));
  let m = S.rowModel(asked, { labelOf: (k) => k, now: T0 + 6000 });
  assert.equal(m.kind, "asks"); assert.equal(m.tone, "blue"); assert.equal(m.unread, true);
  const seen = S.markRead(asked);
  m = S.rowModel(seen, { labelOf: (k) => k, now: T0 + 6000 });
  assert.equal(m.kind, "helped"); assert.equal(m.unread, false); assert.equal(m.tone, "muted");
  assert.equal(S.look(seen, false), "read");
  assert.equal(S.applyPeerAsk(seen, turnAsking("**For you**\nx")), seen, "the same ask never re-marks once seen");
});

test("A: a seen Finished reads as the idle form with its preview: no label, not bold, no dot", () => {
  const r = { ...run([mine(T0), stop(T0 + 5000)]), lastReply: { text: "Matched October.", at: T0 + 5000 } };
  assert.equal(S.rowModel(r, { now: T0 + 6000 }).strong, true);
  const seen = S.markRead(r);
  const m = S.rowModel(seen, { now: T0 + 6000 });
  assert.equal(m.kind, "idle"); assert.equal(m.label, null); assert.equal(m.strong, false); assert.equal(m.unread, false);
  assert.equal(m.preview, "Matched October.");
  assert.equal(S.look(seen, false), "read");
});

test("A: an unread answer, then a peer turn, then a look: Helped (its last turn), never Asks you without an ask", () => {
  const r = run([mine(T0), stop(T0 + 1000), peer(T0 + 2000), stop(T0 + 3000)]);
  assert.equal(S.statusLine(r).kind, "finished", "an earlier answer is still his to read; no ask was made");
  assert.equal(S.statusLine(S.markRead(r), { labelOf: (k) => k }).kind, "helped");
});

// ---------- B: what counts as looking ----------

test("B: a turn ending while he looks is seen as it ends; its words stay", () => {
  assert.equal(run([mine(T0), stop(T0 + 1000)], undefined, { focused: true }).status, "read");
  const p = run([peer(T0), stop(T0 + 1000)], undefined, { focused: true });
  assert.equal(p.status, "peer"); assert.equal(p.seen, true);
  assert.equal(S.look(p, false), "read");
  assert.equal(S.statusLine(p, { labelOf: (k) => k }).kind, "helped");
  // Not looking: the marks show.
  assert.equal(S.look(run([peer(T0), stop(T0 + 1000)], undefined, { focused: false }), false), "peer");
  // A compact that finishes while he looks is seen; one in the background is not.
  const idle = run([mine(T0), stop(T0 + 1000)], undefined, { focused: true });
  assert.equal(S.look(S.applyCompacted(idle, T0 + 9000, { focused: true }), false), "read");
  assert.equal(S.look(S.applyCompacted(idle, T0 + 9000), false), "compacted");
});

test("B: looking = the Mac's focused pane with the window in front and him not away, OR the phone's visible open chat", () => {
  const now = T0;
  assert.equal(S.lookingAt("A", { desktopKey: "A", windowFocused: true, now }), true);
  assert.equal(S.lookingAt("A", { desktopKey: "A", windowFocused: false, now }), false, "window in the background");
  assert.equal(S.lookingAt("A", { desktopKey: "A", windowFocused: true, away: true, now }), false, "screen locked / away");
  assert.equal(S.lookingAt("B", { desktopKey: "A", windowFocused: true, now }), false, "an unfocused split");
  const phone = { key: "B", at: now - 30000 };
  assert.equal(S.lookingAt("B", { desktopKey: "A", windowFocused: true, phone, now }), true, "the phone does not clobber the Mac");
  assert.equal(S.lookingAt("A", { desktopKey: "A", windowFocused: true, phone, now }), true, "nor the Mac the phone");
  assert.equal(S.lookingAt("B", { phone: { key: "B", at: now - S.PHONE_FOCUS_MS - 1 }, now }), false, "no heartbeat for 2 min");
  assert.equal(S.lookingAt("B", { phone: null, now }), false, "left the chat or hid the page");
  assert.equal(S.lookingAt(null, { desktopKey: null, windowFocused: true, now }), false);
});

test("B: the phone's open-chat report is its own route and never moves the Mac's focus", () => {
  const set = { desk: [], phone: [] };
  const api = createStateApi({ validKey: (k) => k === "A", setFocus: (k) => set.desk.push(k), setPhoneFocus: (k) => set.phone.push(k), records: {}, store: {} });
  api.phoneFocus("A"); api.phoneFocus(null); api.phoneFocus("nope");
  assert.deepEqual(set, { desk: [], phone: ["A", null, null] });
  assert.ok(!("focus" in ROUTES), "the Mac's focus is not on the phone");
  assert.equal(ROUTES.phoneFocus.phoneOnly, true);
  assert.equal(ROUTES.phoneFocus.passive, true, "a heartbeat is never his activity (the 2-hour idle clock)");
  assert.deepEqual(ROUTES.phoneFocus.args(["A"]), ["A"]);
  assert.deepEqual(ROUTES.phoneFocus.args([null]), [null]);
  assert.equal(ROUTES.phoneFocus.args([{}]), null);
});

// The shim with a document whose visibility the test flips, and timers it runs by hand.
function shimWithVisibility() {
  const sent = [], timers = new Map(), listeners = [];
  let id = 0;
  const document = { visibilityState: "visible", addEventListener: (n, f) => { if (n === "visibilitychange") listeners.push(f); },
    documentElement: { classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } } } };
  const ctx = {
    console, Promise, JSON, String, Object, Array, Error, Set, document,
    setTimeout: (f, ms) => { timers.set(++id, { f, ms }); return id; }, clearTimeout: (t) => timers.delete(t),
    localStorage: { getItem: () => null, setItem() {} }, location: {}, navigator: {},
    fetch: async (url, opts) => { sent.push([url.replace("/api/", ""), JSON.parse(opts.body).args]); return { status: 204, ok: true, json: async () => ({}) }; },
    EventSource: class { addEventListener() {} close() {} },
    addEventListener() {}, dispatchEvent() {}, CustomEvent: class { constructor(type, init) { this.detail = init && init.detail; } }, Intl, URL, Math, Number, Date, isFinite,
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(SRC, "lib", "conn.js"), "utf8"), ctx); // loaded just before the shim
  vm.runInContext(fs.readFileSync(path.join(SRC, "phone", "shim.js"), "utf8"), ctx);
  const flip = (v) => { document.visibilityState = v; listeners.forEach((f) => f()); };
  const beat = () => { const [k, t] = [...timers].find(([, x]) => x.ms === 45000) || []; if (k) { timers.delete(k); t.f(); } return !!k; };
  return { cr: ctx.cr, sent: () => sent.filter(([n]) => n === "phoneFocus").map(([, a]) => a[0]), flip, beat, timers };
}

test("B: the phone reports its open chat on open, null on leaving or hiding, again on return, and beats every 45 s", async () => {
  const p = shimWithVisibility();
  p.cr.focus("A");
  p.cr.focus("A"); // a tap in the same chat: no second report while it beats
  assert.ok(p.beat(), "a heartbeat is scheduled while visible");
  p.flip("hidden");
  p.flip("visible");
  p.cr.focus(null);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(p.sent(), ["A", "A", null, "A", null]);
  assert.equal(p.beat(), false, "no heartbeat after leaving the chat");
  const phone = fs.readFileSync(path.join(SRC, "phone", "phone.js"), "utf8");
  assert.match(phone, /panes = \[k\]; focusedId = k;\s*if \(isLinked\(k\)\) \{ window\.cr\.focus\(null\); if \(typeof lkMark === "function"\) lkMark\(k, "read"\); \}[^\n]*\n\s*else \{\n\s*window\.cr\.focus\(k\);[^\n]*\n\s*window\.cr\.markRead\(k\);\n\s*\}/, "opening a chat reports and reads it");
  assert.match(phone, /function leaveChat\(\) \{ panes = \[\]; focusedId = null; window\.cr\.focus\(null\);/, "Back / swipe back clears it");
  // Coming back to the app inside a chat reads it (his report 2026-12-12): a reply that ended while hidden is on screen.
  assert.match(phone, /addEventListener\("visibilitychange", \(\) => \{\n\s*if \(document\.visibilityState !== "visible" \|\| PV\.view !== "chat" \|\| !focusedId\) return;\n\s*if \(isLinked\(focusedId\)\) \{ if \(typeof lkMark === "function"\) lkMark\(focusedId, "read"\); return; \}\n\s*window\.cr\.markRead\(focusedId\);/, "coming back to an open chat reads it");
});

test("B: the Mac restoring its saved layout at launch focuses the pane but never marks it read", () => {
  const app = fs.readFileSync(path.join(SRC, "renderer", "app.js"), "utf8");
  const start = app.slice(app.indexOf("(async function start()"), app.indexOf("})();", app.indexOf("(async function start()")));
  assert.match(start, /window\.cr\.focus\(focusedId\)/);
  assert.doesNotMatch(start, /markRead/);
  // His click or keys go through focus(k), which reads it.
  assert.match(app, /function focus\(k\) \{\n  focusedId = k;\n  if \(isLinked\(k\)\) \{[^\n]*\n[^}]*window\.cr\.focus\(k\);\s*window\.cr\.markRead\(k\);/);
  const main = fs.readFileSync(path.join(SRC, "main", "main.js"), "utf8");
  assert.match(main, /const ctx = \{ key, focused: looking\(key\), laneSessionId: /);
  assert.match(main, /applyCompacted\(records\[key\], item\.ts, \{ focused: looking\(key\) \}\)/);
});

// ---------- C: Back from flush ----------

const backFromFlush = () => {
  let r = S.applyCompacted(run([peer(T0), stop(T0 + 1000)]), T0 + 2000); // its last turn answered the Integrator
  r = S.markFlushBack(r, 7, T0 + 2000);
  return run([mine(T0 + 3000), stop(T0 + 4000)], r); // the wake
};

test("C: Back from flush stays through the wake and the lane's own turns", () => {
  let r = backFromFlush();
  assert.equal(r.status, "read");
  assert.equal(S.activityText(r), "Back from flush");
  assert.deepEqual(r.flushBack, { n: 7, woke: true, wokeAt: T0 + 4000 });
  r = run([mine(T0 + 5000), stop(T0 + 6000)], r);
  assert.equal(S.activityText(r), "Back from flush");
  assert.equal(S.markRead(r).flushBack.woke, true, "looking never ends it");
  // The wake turn's own reply, even one with a For you line, is finishing the flush: never unread.
  const wake = S.applyEvent(S.applyEvent(S.markFlushBack(S.applyCompacted(S.initialRecord(), T0), 8, T0), mine(T0 + 10)), stop(T0 + 20));
  assert.equal(S.applyPeerAsk(wake, ownTurn("Back.\n**For you**\n- anything?")), wake);
});

test("C: a peer turn after the wake ends Back from flush for good; reading it never brings it back", () => {
  let r = run([peer(T0 + 5000), stop(T0 + 6000)], backFromFlush());
  assert.equal(r.flushBack, null);
  assert.equal(S.statusLine(r, { labelOf: (k) => k }).kind, "helped");
  r = S.markRead(r);
  assert.equal(S.statusLine(r, { labelOf: (k) => k }).kind, "helped", "Helped A stays, never Back from flush");
  r = run([mine(T0 + 7000), stop(T0 + 8000)], r);
  assert.equal(r.status, "unread", "its later own turns are ordinary again");
  // An idle notice is a peer turn here too.
  assert.equal(run([idleNotice(T0 + 5000), stop(T0 + 6000)], backFromFlush()).flushBack, null);
});

test("C: a peer turn BEFORE the wake shows Helped and leaves the wake to come", () => {
  let r = S.markFlushBack(S.applyCompacted(run([peer(T0), stop(T0 + 1000)]), T0 + 2000), 7, T0 + 2000);
  r = run([peer(T0 + 3000), stop(T0 + 4000)], r);
  assert.deepEqual(r.flushBack, { n: 7, woke: false });
  assert.equal(S.statusLine(r, { labelOf: (k) => k }).kind, "helped");
  r = run([mine(T0 + 5000), stop(T0 + 6000)], r); // the wake
  assert.equal(r.status, "read");
  assert.equal(S.activityText(r), "Back from flush");
  // markFlushBack never takes a peer turn for the wake.
  const p = S.applyPeerAsk(run([peer(T0 + 3000), stop(T0 + 4000)], S.applyCompacted(S.initialRecord(), T0)), turnAsking("**For you**\nx"));
  assert.equal(S.markFlushBack(p, 9, T0).status, "unread");
});

test("C: an answer to him after the wake (a For you reply) is unread and ends Back from flush", () => {
  const r = S.applyPeerAsk(run([mine(T0 + 5000), stop(T0 + 6000)], backFromFlush()), ownTurn("Checked.\n## For you\n- which month?"));
  assert.equal(r.status, "unread");
  assert.equal(r.flushBack, null);
  assert.equal(S.statusLine(r).kind, "finished");
  assert.match(S.activityText(S.markRead(r)), /^Idle since/, "read: the idle form, never Back from flush again");
  // A peer turn asking him after the wake: Asks you, and Back from flush is over.
  const a = S.applyPeerAsk(run([peer(T0 + 5000), stop(T0 + 6000)], backFromFlush()), turnAsking("**For you**\n- ok?"));
  assert.equal(S.statusLine(a).kind, "asks");
  assert.equal(a.flushBack, null);
});

test("C: a wake that ends while he looks still counts as the wake", () => {
  let r = S.markFlushBack(S.applyCompacted(run([peer(T0), stop(T0 + 1000)]), T0 + 2000), 7, T0 + 2000);
  r = run([mine(T0 + 3000), stop(T0 + 4000)], r, { focused: true });
  assert.equal(r.flushBack.woke, true);
  assert.equal(S.activityText(r), "Back from flush");
});

// ---------- D: the other transitions ----------

test("D: a replayed Stop (events offset behind the saved records) never re-marks a read turn", () => {
  const s = stop(T0 + 1000);
  const read = S.markRead(run([mine(T0), s]));
  assert.equal(S.applyEvent(read, s), read);
  // A Stop in the same millisecond as a working prompt is still a real Stop.
  assert.equal(run([mine(T0), stop(T0)]).status, "unread");
});

test("D: a transcript replayed after a restart never re-marks a seen ask or a seen own reply", () => {
  const seenAsk = S.markRead(S.applyPeerAsk(run([peer(T0), stop(T0 + 5000)]), turnAsking("**For you**\nx")));
  assert.equal(S.applyPeerAsk(seenAsk, turnAsking("**For you**\nx")), seenAsk);
  const back = S.markRead(run([mine(T0 + 5000), stop(T0 + 6000)], backFromFlush()));
  assert.equal(S.applyPeerAsk(back, ownTurn("**For you**\nx")), back);
  // A replayed boundary he already saw is a no-op.
  const c = S.markRead(S.applyCompacted(run([mine(T0), stop(T0 + 1000)]), T0 + 9000));
  assert.equal(S.applyCompacted(c, T0 + 9000), c);
});

test("D: a later turn ends Compacted; a new status always shows its marks again", () => {
  const c = S.markRead(S.applyCompacted(run([mine(T0), stop(T0 + 1000)]), T0 + 9000));
  const p = run([peer(T0 + 10000), stop(T0 + 11000)], c);
  assert.equal(p.compactedAt, null);
  assert.equal(p.seen, false);
  assert.equal(S.look(p, false), "peer");
});

test("D: Compacting… with no start time or past 30 min is not shown", () => {
  const r = run([mine(T0), stop(T0 + 1000)]);
  assert.equal(S.statusLine({ ...r, live: { compacting: true, since: T0 + 2000, label: "Compacting…" } }, { now: T0 + 60000 }).kind, "compacting");
  assert.notEqual(S.statusLine({ ...r, live: { compacting: true, since: T0 + 2000 } }, { now: T0 + 2000 + 31 * 60000 }).kind, "compacting");
  assert.notEqual(S.statusLine({ ...r, live: { compacting: true, since: 0 } }, { now: T0 }).kind, "compacting");
});

test("D: needs-you clears on its tool finishing (same thread) and on a new prompt; looking never clears it", () => {
  const w = run([mine(T0)]);
  const n = S.applyEvent(w, ev("Notification", T0 + 1000, { notification_type: "permission_prompt" }));
  assert.equal(S.markRead(n).status, "needs");
  assert.equal(S.applyEvent(n, ev("PostToolUse", T0 + 2000, { agent_id: "sub1" })).status, "needs", "a sub-agent's tool says nothing");
  assert.equal(S.applyEvent(n, ev("PostToolUse", T0 + 2000)).status, "working");
  assert.equal(S.applyEvent(n, stop(T0 + 2000)).status, "unread");
});

test("D: the waiting chip clears only on the answer, a new session, or 3 hours; looking never clears it", () => {
  const send = ev("PostToolUse", T0, { tool_name: "SendMessage", send_wants_reply: true, target_key: "E" });
  let r = S.applyEvent(run([mine(T0 - 1000)]), send, { key: "A" });
  r = S.applyEvent(r, stop(T0 + 1000));
  // The wait is the row's pill (rowModel chip), never the status line (ruled 2026-11-05 10:16 PM CST).
  const pill = (x, now) => S.rowModel(x, { now }).chip;
  assert.equal(pill(r, T0 + 2000).text, "Waiting on E");
  assert.equal(pill(S.markRead(r), T0 + 2000).text, "Waiting on E");
  assert.equal(pill(r, T0 + 3 * 3600000 + 1), null);
  const answered = S.applyEvent(r, ev("UserPromptSubmit", T0 + 3000, { from_peer: true, peer_key: "E", prompt_head: "<cross-session-message>" }));
  assert.deepEqual(answered.waitingOn, {});
  assert.deepEqual(S.applyEvent(r, ev("UserPromptSubmit", T0 + 3000, { session_id: "s2" })).waitingOn, {});
});

test("D: alerts read only needs-you and the flush, so looking can neither raise nor hide one", () => {
  // alertwatch.js reads who needs him through lib/alerts.js settledNeeds, so both files are held to it.
  // One exception, by design (SPEC "A lane waits an hour", 2026-12-16): waitingKeys reads a finished turn's unread, since
  // the alert is for a wait he has not seen. It is cut out here and held to that one status.
  const all = ["main/alertwatch.js", "lib/alerts.js"].map((f) => fs.readFileSync(path.join(SRC, f), "utf8")).join("\n");
  const wk = /\nfunction waitingKeys\([\s\S]*?\n}\n/.exec(all);
  assert.ok(wk, "waitingKeys found");
  assert.deepEqual([...new Set([...wk[0].matchAll(/status === "(\w+)"/g)].map((m) => m[1]))].sort(), ["needs", "unread"]);
  assert.doesNotMatch(wk[0], /\.seen\b|unseen|peerAsk|compacted/);
  const src = all.replace(wk[0], "\n");
  assert.deepEqual([...new Set([...src.matchAll(/status === "(\w+)"/g)].map((m) => m[1]))], ["needs"]);
  assert.doesNotMatch(src, /unread|\.seen\b|unseen|peerAsk|compacted/);
});
