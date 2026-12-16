"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const P = require("../src/lib/pastchats");
const { fold, WAKE } = require("../src/lib/fold");

test("a /clear (same process) is 'Cleared'; a restart or an unknown pid is 'New session'", () => {
  assert.equal(P.labelFor(4242, 4242), "Cleared");
  assert.equal(P.labelFor(4242, 5151), "New session");
  assert.equal(P.labelFor(null, 4242), "New session");
});

test("a new process started within 30 minutes after an account switch reads 'Switched to <short email>'", () => {
  const switches = [{ at: 1000, to: "me@example.com" }, { at: 100000, to: "work@example.com" }];
  assert.equal(P.labelFor(4242, 5151, { switches, started: 160000 }), "Switched to work@");
  assert.equal(P.labelFor(null, 5151, { switches, started: 0, now: 100000 + P.SWITCH_MS }), "Switched to work@", "no startedAt: now counts");
  assert.equal(P.labelFor(4242, 4242, { switches, started: 160000 }), "Cleared", "same process stays Cleared");
  assert.equal(P.labelFor(4242, 5151, { switches, started: 99000 }), "New session", "started before the switch");
  assert.equal(P.labelFor(4242, 5151, { switches, started: 100001 + P.SWITCH_MS }), "New session", "too long after");
  assert.equal(P.labelFor(4242, null, { switches, started: 160000 }), "New session", "no process known");
  assert.equal(P.labelFor(4242, 5151, { switches: [], started: 160000 }), "New session");
});

test("the stored list keeps one entry per transcript, newest last, at most MAX_PAST", () => {
  let past = [];
  for (let i = 1; i <= 6; i++) past = P.remember(past, `/p/${i}.jsonl`, "Cleared", i, 4);
  assert.deepEqual(past.map((p) => p.at), [3, 4, 5, 6]);
  past = P.remember(past, "/p/4.jsonl", "New session", 9, 4);
  assert.deepEqual(past.map((p) => p.path), ["/p/3.jsonl", "/p/5.jsonl", "/p/6.jsonl", "/p/4.jsonl"]);
  assert.deepEqual(P.remember(undefined, "/a.jsonl", "Cleared", 1), [{ path: "/a.jsonl", label: "Cleared", at: 1 }]);
});

test("the earlier sessions are capped to their newest items", () => {
  assert.deepEqual(P.capped([1, 2, 3, 4], 2), [3, 4]);
  assert.deepEqual(P.capped([1], 2), [1]);
});

test("the chat folds the earlier session, a divider, then the new one; the wake line is a quiet note, not his message", () => {
  assert.equal(WAKE, P.WAKE);
  const blocks = fold([
    { kind: "user", text: "Fix the login", id: "u1", ts: 1 },
    { kind: "assistant", text: "Fixed.", id: "a1", ts: 2 },
    P.dividerItem("Cleared", 3, 7),
    { kind: "user", text: "  " + WAKE + "\n", id: "u2", ts: 4 },
    { kind: "assistant", text: "CURRENT TASK: none.", id: "a2", ts: 5 },
  ]);
  assert.deepEqual(blocks.map((b) => b.type), ["user", "text", "note", "note", "text"]);
  assert.equal(blocks[2].divider, true);
  assert.equal(blocks[2].text, "Cleared");
  assert.equal(blocks[3].divider, undefined);
  assert.ok(P.isWake(WAKE) && !P.isWake("Cleared."));
});

test("a lane remembers far more sessions than the app reads at start (older ones load on scroll-up)", () => {
  assert.ok(P.MAX_PAST >= 100);
  let past = [];
  for (let i = 1; i <= P.MAX_PAST + 3; i++) past = P.remember(past, `/p/${i}.jsonl`, "Cleared", i);
  assert.equal(past.length, P.MAX_PAST);
  assert.equal(past[0].at, 4);
  const { load, older } = P.splitLoad(past.slice(-7));
  assert.equal(load.length, P.LOAD_AT_START);
  assert.deepEqual(older.map((p) => p.at), past.slice(-7, -4).map((p) => p.at), "older: the rest, oldest first");
  assert.deepEqual(P.splitLoad([{ at: 1 }]), { load: [{ at: 1 }], older: [] });
  assert.deepEqual(P.splitLoad(undefined), { load: [], older: [] });
});

test("an older session numbers below everything held, rising within itself, never 0", () => {
  const a = P.seqsBelow(0, 3);
  assert.deepEqual(a, { seqs: [-3, -2, -1], floor: -3 });
  const b = P.seqsBelow(a.floor, 2);
  assert.deepEqual(b, { seqs: [-5, -4], floor: -5 });
  assert.deepEqual(P.seqsBelow(7, 1), { seqs: [-1], floor: -1 }, "a positive floor still starts below 0");
});

test("paging runs through negative seqs in order", () => {
  const { pageItems } = require("../src/lib/paging");
  const list = [-5, -4, -3, -2, -1, 1, 2, 3].map((seq) => ({ seq }));
  const p1 = pageItems(list, null, 3);
  assert.deepEqual(p1.items.map((i) => i.seq), [1, 2, 3]);
  const p2 = pageItems(list, p1.before, 3);
  assert.deepEqual(p2.items.map((i) => i.seq), [-3, -2, -1]);
  const p3 = pageItems(list, p2.before, 3);
  assert.deepEqual(p3.items.map((i) => i.seq), [-5, -4]);
  assert.equal(p3.more, false);
});

test("the earlier sessions are cut only between whole sessions; the newest is kept whole; cut ones come back", () => {
  const div = (n) => ({ divider: true, n });
  const s = (n, len) => [...Array.from({ length: len }, (_, i) => ({ n, i })), div(n)];
  const list = [...s(1, 3), ...s(2, 3), ...s(3, 3)]; // 12 items, sessions of 4
  const pastOf = (d) => ({ path: `/p/${d.n}.jsonl` });
  assert.deepEqual(P.capSessions(list, 12, pastOf), { prior: list, back: [] });
  const r = P.capSessions(list, 10, pastOf); // 10 would cut into session 1: the whole of it goes
  assert.deepEqual(r.prior, [...s(2, 3), ...s(3, 3)].map((x, i) => list[4 + i]));
  assert.deepEqual(r.back, [{ path: "/p/1.jsonl" }]);
  const r2 = P.capSessions(list, 7, pastOf); // cuts into session 2: sessions 1 and 2 go, oldest first
  assert.equal(r2.prior.length, 4);
  assert.deepEqual(r2.back.map((p) => p.path), ["/p/1.jsonl", "/p/2.jsonl"]);
  const r3 = P.capSessions(list, 2, pastOf); // the newest alone is over the cap: kept whole
  assert.deepEqual(r3.prior, list.slice(8));
  assert.deepEqual(r3.back.map((p) => p.path), ["/p/1.jsonl", "/p/2.jsonl"]);
  const one = s(9, 5);
  assert.deepEqual(P.capSessions(one, 2, pastOf), { prior: one, back: [] });
});

test("backfill adds only sessions older than the oldest remembered, each ending when the next began", () => {
  const seen = [{ path: "/a", at: 10 }, { path: "/b", at: 20 }, { path: "/c", at: 30 }, { path: "/d", at: 40 }, { path: "/e", at: 50 }];
  const past = [{ path: "/c", label: "Cleared", at: 40 }, { path: "/d", label: "Cleared", at: 50 }];
  assert.deepEqual(P.backfill(past, seen, "/e"), [
    { path: "/a", label: "New session", at: 20 }, { path: "/b", label: "New session", at: 30 }, ...past]);
  assert.equal(P.backfill(past, seen.slice(2), "/e"), past); // nothing to add: the same list back
  // Nothing remembered: every session before the current one; sessions after the current one (another lane later) never.
  assert.deepEqual(P.backfill([], seen, "/c").map((p) => p.path), ["/a", "/b"]);
  assert.equal(P.backfill(past, seen, "/e", 3).length, 3); // capped, newest kept
});

test("panePaths: first sighting per pane and transcript, sub-agent and bad lines skipped", () => {
  const ev = (pane, tp, ts, extra = {}) => JSON.stringify({ pane, transcript_path: tp, ts, agent_id: null, ...extra });
  const m = P.panePaths([
    ev("%1", "/x", "2026-11-21T00:00:00Z"), "nope", ev("%1", "/x", "2026-11-21T00:01:00Z"),
    ev("%1", "/y", "2026-11-21T00:02:00Z", { agent_id: "s1" }), ev("%1", "/y", "2026-11-21T00:03:00Z"),
    ev("%2", "/x", "2026-11-21T00:04:00Z"), ev("%2", "/bad", "2026-11-21T00:05:00Z"),
  ], (p) => p !== "/bad");
  assert.deepEqual(m.get("%1"), [{ path: "/x", at: Date.parse("2026-11-21T00:00:00Z") }, { path: "/y", at: Date.parse("2026-11-21T00:03:00Z") }]);
  assert.deepEqual(m.get("%2").map((s) => s.path), ["/x"]);
});

test("a session replaced before its start's read finished hands that read, and itself, to the new session", () => {
  const entry = { path: "/p/5.jsonl", label: "Cleared", at: 5 };
  assert.deepEqual(P.carryLoad([{ path: "/p/3.jsonl" }, { path: "/p/4.jsonl" }], entry).map((p) => p.path), ["/p/3.jsonl", "/p/4.jsonl", "/p/5.jsonl"]);
  assert.deepEqual(P.carryLoad([{ path: "/p/5.jsonl" }, { path: "/p/4.jsonl" }], entry).map((p) => p.path), ["/p/4.jsonl", "/p/5.jsonl"], "never read twice");
  assert.equal(P.carryLoad(null, entry), null, "the read had finished: what is held carries over as before");
  assert.equal(P.carryLoad([], entry), null);
  const main = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "src", "main", "main.js"), "utf8");
  assert.match(main, /load = PastChats\.carryLoad\(old\.load \|\| old\.loading, entry\);/);
  assert.match(main, /t\.load = null; t\.loading = list;[^\n]*\n\s*const kept = capPrior\(await loadPast\(list\)\);\n\s*t\.loading = null;/);
});

test("a log too short to scroll asks for what is above it by itself, once per count held (chat.js fillShort)", () => {
  const vm = require("node:vm");
  const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "src", "renderer", "chat.js"), "utf8");
  const fn = /const fillTried = \{\};\nfunction fillShort\(k\) \{[\s\S]*?\n\}\n/.exec(src);
  assert.ok(fn, "fillShort found");
  assert.match(src, /setTimeout\(\(\) => fillShort\(k\), 0\);/, "every draw checks");
  const el = { clientHeight: 600, scrollHeight: 300 }, asked = [];
  const ctx = { el, items: { H: [1, 2] }, shownBlocks: {}, moreBlocks: {}, youGoing: {}, older: true, busy: false,
    logEl: () => ctx.el, olderHere: () => ctx.older, scrollBusy: () => ctx.busy, loadOlder: (k) => asked.push(k) };
  vm.createContext(ctx); vm.runInContext(fn[0], ctx);
  ctx.fillShort("H"); assert.equal(asked.length, 1, "short, older sessions wait: asked");
  ctx.fillShort("H"); assert.equal(asked.length, 1, "nothing new came: not asked again");
  ctx.items.H.push(3); ctx.fillShort("H"); assert.equal(asked.length, 2, "a page landed and it is still short: asked again");
  ctx.items.H.push(4); el.scrollHeight = 900; ctx.fillShort("H"); assert.equal(asked.length, 2, "it scrolls now: his scroll asks");
  el.scrollHeight = 300; ctx.older = false; ctx.fillShort("H"); assert.equal(asked.length, 2, "nothing above");
  ctx.moreBlocks.H = true; ctx.busy = true; ctx.fillShort("H"); assert.equal(asked.length, 2, "never mid-gesture");
  ctx.busy = false; ctx.fillShort("H"); assert.equal(asked.length, 3, "undrawn blocks here count");
  ctx.items.H.push(5); el.clientHeight = 0; ctx.fillShort("H"); assert.equal(asked.length, 3, "a hidden log asks for nothing");
});

test("the wake typed when he is waiting is the script's too: a quiet note under the divider, never his bubble (his 12-16)", () => {
  const SC = require("../src/lib/selfclear"), F = require("../src/lib/fold"), CA = require("../src/lib/clearask");
  assert.equal(P.REPLY_WAKE, SC.REPLY_WAKE_LINE);
  assert.equal(F.REPLY_WAKE, SC.REPLY_WAKE_LINE);
  assert.equal(CA.REPLY_WAKE, SC.REPLY_WAKE_LINE);
  assert.ok(P.isWake(SC.REPLY_WAKE_LINE) && F.isWake(" " + SC.REPLY_WAKE_LINE + "\n"));
  const blocks = fold([
    P.dividerItem("Cleared", 3, 7),
    { kind: "user", text: SC.REPLY_WAKE_LINE, id: "u2", ts: 4 },
    { kind: "assistant", text: "Current task: notes.", id: "a2", ts: 5 },
  ]);
  assert.deepEqual(blocks.map((b) => b.type), ["note", "note", "text"]);
  assert.ok(!blocks.some((b) => b.type === "user"));
  const lone = fold([{ kind: "user", text: SC.REPLY_WAKE_LINE, ts: 2, id: "w" }]);
  assert.deepEqual(lone.map((b) => [b.type, b.text, !!b.divider]), [["note", "Cleared", true]], "no divider seen: it becomes the divider");
});

test("the wake lines lead with [Cleared] (his 12-16); the untagged ones in old transcripts are still the script's", () => {
  const SC = require("../src/lib/selfclear"), F = require("../src/lib/fold"), CA = require("../src/lib/clearask");
  assert.equal(P.WAKE, SC.WAKE_LINE); assert.equal(F.WAKE, SC.WAKE_LINE); assert.equal(CA.WAKE, SC.WAKE_LINE);
  for (const l of [SC.WAKE_LINE, SC.REPLY_WAKE_LINE]) assert.ok(l.startsWith("[Cleared] "));
  const old = ["Cleared. Read your handoff note and continue.", "Cleared. The user's last message may still be waiting on you: read your handoff note, then give them the answer or question in full, or carry on their request."];
  for (const o of old) {
    assert.ok(P.isWake(o) && F.isWake(o), o);
    assert.equal(SC.promptKind(o), "lifecycle");
    assert.ok(!fold([{ kind: "user", text: o, ts: 2, id: "w" }]).some((b) => b.type === "user"));
    assert.deepEqual(CA.askBeforeClear([{ kind: "assistant", text: "Which one?", ts: 1 }, P.dividerItem("Cleared", 2, 3), { kind: "user", text: o, ts: 4 }]), CA.askBeforeClear([{ kind: "assistant", text: "Which one?", ts: 1 }, P.dividerItem("Cleared", 2, 3), { kind: "user", text: SC.WAKE_LINE, ts: 4 }]));
  }
});
