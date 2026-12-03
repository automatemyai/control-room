"use strict";
// Reads over the loaded chats (SPEC "Find" (Messages), "Phone · Chats", "While you were away", "Today"):
// cursor paging, search grouped by lane with the match split out, the away card's lane selection, and the daily
// recap by lane (deduped usage, turns, time working, a new Central day, an app restart re-reading the tail).
const test = require("node:test");
const assert = require("node:assert/strict");
const { pageItems } = require("../src/lib/paging");
const { searchChats } = require("../src/lib/search");
const { awayLines, MIN_AWAY_MS } = require("../src/lib/away");
const { createRecap, applyRecapItem, recapView, dayOf } = require("../src/lib/recap");
const { createChatTools } = require("../src/main/chattools");

const seqd = (n, from = 1) => Array.from({ length: n }, (_, i) => ({ kind: "assistant", text: "m" + (from + i), seq: from + i }));

// ---------- paging ----------

test("paging: the newest page, then pages before a cursor, until the start", () => {
  const items = seqd(200);
  let p = pageItems(items, null, 80);
  assert.deepEqual([p.items[0].seq, p.items.at(-1).seq, p.items.length, p.more, p.before], [121, 200, 80, true, 121]);
  p = pageItems(items, p.before, 80);
  assert.deepEqual([p.items[0].seq, p.items.at(-1).seq, p.more, p.before], [41, 120, true, 41]);
  p = pageItems(items, p.before, 80);
  assert.deepEqual([p.items[0].seq, p.items.at(-1).seq, p.more, p.before], [1, 40, false, null]);
  assert.deepEqual(pageItems(items, 1, 80), { items: [], more: false, before: null });
});

test("paging: a cursor keeps its place while new items arrive and old ones fall off the 1000 cap", () => {
  const items = seqd(100, 501); // 501..600
  const cur = pageItems(items, null, 30).before; // 571
  items.push(...seqd(50, 601)); items.splice(0, 20); // 521..650
  const p = pageItems(items, cur, 30);
  assert.deepEqual([p.items[0].seq, p.items.at(-1).seq], [541, 570]);
  // A cursor older than everything kept: nothing before it here.
  assert.deepEqual(pageItems(items, 400, 30).items, []);
  assert.deepEqual(pageItems(items, "x", 30), { items: [], more: false, before: null });
  assert.equal(pageItems(items, null, 5000).items.length, 130, "capped at the buffer");
});

// ---------- search ----------

const lane = (key, list) => ({ key, items: list.map((it, i) => ({ ts: 1000 + i, seq: i + 1, id: key + i, ...it })) });

test("search: case-insensitive across his messages, replies and peer notes; tools and thinking never", () => {
  const r = searchChats([
    lane("A", [{ kind: "user", text: "please check the Invoice for Oak St" }, { kind: "tool", name: "Bash", summary: "invoice grep" },
      { kind: "thinking", text: "invoice" }, { kind: "assistant", text: "The invoice is sent." }]),
    lane("B", [{ kind: "note", peer: true, text: "Message from E", head: "INVOICE 42 posted" }]),
    lane("C", [{ kind: "assistant", text: "nothing here" }]),
  ], "invoice");
  assert.deepEqual(r.lanes.map((g) => g.key), ["A", "B"], "lane with the newest hit first");
  assert.deepEqual(r.lanes[0].hits.map((h) => h.kind), ["assistant", "user"], "newest hit first");
  const h = r.lanes[0].hits[1];
  assert.equal(h.match, "Invoice");
  assert.equal(h.before + h.match + h.after, "please check the Invoice for Oak St");
  assert.deepEqual([h.id, h.seq, h.ts], ["A0", 1, 1000]);
  assert.equal(r.lanes[1].hits[0].match, "INVOICE");
});

test("search: a short query finds nothing; snippets are trimmed around the match; caps per lane and overall", () => {
  assert.deepEqual(searchChats([lane("A", [{ kind: "user", text: "a" }])], "a").lanes, []);
  const long = "x".repeat(300) + " needle " + "y".repeat(300);
  const h = searchChats([lane("A", [{ kind: "assistant", text: long }])], "needle").lanes[0].hits[0];
  assert.ok(h.before.startsWith("…") && h.after.endsWith("…"));
  assert.ok(h.before.length < 60 && h.after.length < 60);
  const many = Array.from({ length: 30 }, () => ({ kind: "assistant", text: "needle" }));
  const r = searchChats([lane("A", many), lane("B", many)], "needle", { perLane: 20, total: 25 });
  assert.equal(r.lanes[0].hits.length, 20);
  assert.equal(r.lanes[0].more, true);
  assert.equal(r.lanes[1].hits.length, 5);
  assert.equal(r.lanes[1].more, true);
});

test("search: text that looks like HTML comes back as plain text in its three parts (the page escapes each)", () => {
  const h = searchChats([lane("A", [{ kind: "assistant", text: "<img src=x onerror=alert(1)> token" }])], "token").lanes[0].hits[0];
  assert.equal(h.before, "<img src=x onerror=alert(1)> ");
  assert.equal(h.match, "token");
});

// ---------- while you were away ----------

test("away card: only after 15 minutes away, one line per lane that did something, needs-you first", () => {
  const since = 1_000_000, now = since + MIN_AWAY_MS;
  const lanes = [
    { key: "A", name: "Data Ingest", status: "read", items: [{ kind: "assistant", ts: since - 5, text: "old" }] },
    { key: "B", name: "Platform", status: "unread", items: [{ kind: "tool", ts: since + 10, name: "Bash", summary: "tests" },
      { kind: "assistant", ts: since + 20, text: "\n**Done.** Pushed the fix\nmore lines" }] },
    { key: "C", name: "Mail", status: "needs", items: [{ kind: "assistant", ts: since + 5, text: "Which inbox?" }] },
    { key: "G", name: "Field Ops", status: "working", items: [{ kind: "tool", ts: since + 30, name: "Read", summary: "jobs.ts" }] },
  ];
  assert.equal(awayLines(lanes, since, now - 1), null, "under 15 minutes: no card");
  const r = awayLines(lanes, since, now);
  assert.deepEqual(r.lines.map((l) => [l.key, l.state, l.text]), [
    ["C", "needs", "Which inbox?"], ["G", "working", "Read jobs.ts"], ["B", "done", "Done. Pushed the fix"]]);
  assert.equal(awayLines([lanes[0]], since, now), null, "nothing happened: no card");
  const long = awayLines([{ key: "A", name: "A", items: [{ kind: "assistant", ts: since + 1, text: "z".repeat(400) }] }], since, now);
  assert.ok(long.lines[0].text.length <= 140 && long.lines[0].text.endsWith("…"));
});

test("away card through main: since = his last sign of life; never an AI call (pure over the items)", () => {
  const items = { A: [{ kind: "assistant", ts: 5000, text: "Finished" }], B: [] };
  const store = { data: {}, get(k) { return this.data[k]; }, set(k, v) { this.data[k] = v; } };
  let seen = 0;
  const t = createChatTools({ keys: ["A", "B"], itemsOf: (k) => items[k], records: { A: { status: "unread" } }, nameOf: (k) => k + " lane",
    lastSeen: () => seen, store, now: () => seen + MIN_AWAY_MS + 1 });
  assert.deepEqual(t.away().lines.map((l) => [l.key, l.name, l.text]), [["A", "A lane", "Finished"]]);
  seen = 6000;
  assert.equal(t.away(), null);
});

// ---------- today's recap ----------

const T0 = Date.parse("2026-11-04T15:00:00Z"); // 9 AM Central
const usage = (ts, msg, u) => ({ kind: "ctx", ts, msg, usage: { input: 0, cacheWrite: 0, cacheRead: 0, output: 0, ...u } });

test("recap: tokens per reply counted once (repeat rows add only growth), turns and time working per lane", () => {
  const st = createRecap(null, T0);
  const feed = (k, list) => list.forEach((it) => applyRecapItem(st, k, it));
  feed("A", [
    { kind: "user", ts: T0, text: "go" },
    usage(T0 + 1000, "m1", { input: 10, cacheWrite: 1000, cacheRead: 50000, output: 5 }),
    usage(T0 + 2000, "m1", { input: 10, cacheWrite: 1000, cacheRead: 50000, output: 300 }), // same reply, more output
    usage(T0 + 3000, "m2", { input: 5, output: 100 }),
    { kind: "stophook", ts: T0 + 60_000, blocked: true }, // the canon-gates hook refused: the turn goes on
    { kind: "stophook", ts: T0 + 120_000, blocked: false },
  ]);
  feed("B", [{ kind: "note", peer: true, from: "Integrator", ts: T0 + 5000, text: "Message from Integrator" },
    usage(T0 + 6000, "m9", { input: 100, cacheWrite: 900, output: 0 }), { kind: "stophook", ts: T0 + 65_000 }]);
  const v = recapView(st, { A: "A Data Ingest", B: "B Platform" }, {}, T0 + 200_000);
  assert.deepEqual(v.lanes.map((l) => [l.key, l.turns, l.workMs, l.tokens, l.cacheRead]), [
    ["A", 1, 120_000, 10 + 1000 + 300 + 5 + 100, 50000], ["B", 1, 60_000, 1000, 0]]);
  assert.equal(v.total, 2415);
  assert.deepEqual(v.lanes.map((l) => l.share), [58.6, 41.4]);
  assert.equal(v.from, T0);
});

test("recap: a turn in progress counts its time so far; a new Central day starts over; yesterday is never today", () => {
  const st = createRecap(null, T0);
  applyRecapItem(st, "A", { kind: "user", ts: T0 });
  assert.equal(recapView(st, {}, { A: true }, T0 + 90_000).lanes[0].workMs, 90_000);
  assert.equal(dayOf(Date.parse("2026-11-05T05:59:00Z")), "2026-11-04"); // 11:59 PM Central
  assert.equal(recapView(st, {}, {}, Date.parse("2026-11-05T06:01:00Z")).lanes.length, 0, "after midnight, before anything new");
  applyRecapItem(st, "A", usage(Date.parse("2026-11-05T06:01:00Z"), "n1", { output: 7 }));
  assert.equal(st.day, "2026-11-05");
  assert.equal(recapView(st, {}, {}, Date.parse("2026-11-05T06:02:00Z")).lanes[0].tokens, 7);
  assert.equal(applyRecapItem(st, "A", usage(T0, "old", { output: 99 })), false, "yesterday's rows are ignored");
});

test("recap: an app restart re-reading the transcript tail never counts a row twice", () => {
  const rows = [{ kind: "user", ts: T0 }, usage(T0 + 1, "m1", { output: 50 }), { kind: "stophook", ts: T0 + 10 }];
  const st = createRecap(null, T0);
  rows.forEach((r) => applyRecapItem(st, "A", r));
  const saved = JSON.parse(JSON.stringify(st));
  const again = createRecap(saved, T0 + 100);
  rows.forEach((r) => applyRecapItem(again, "A", r)); // the tail, read again
  applyRecapItem(again, "A", usage(T0 + 20, "m2", { output: 5 }));
  const v = recapView(again, {}, {}, T0 + 100);
  assert.deepEqual([v.lanes[0].turns, v.lanes[0].tokens], [1, 55]);
  assert.equal(createRecap(saved, Date.parse("2026-11-06T15:00:00Z")).lanes.A, undefined, "a saved recap from another day is dropped");
});

test("recap through main: saved to the store at most every 30 s, and on quit", () => {
  const store = { data: {}, sets: 0, get(k) { return this.data[k]; }, set(k, v) { this.data[k] = v; this.sets++; } };
  const clock = { now: T0 };
  const t = createChatTools({ keys: ["A"], itemsOf: () => [], records: {}, nameOf: (k) => k, lastSeen: () => 0, store, now: () => clock.now });
  t.item("A", { kind: "user", ts: T0 + 1 });
  t.item("A", usage(T0 + 2, "m", { output: 3 }));
  assert.equal(store.sets, 1);
  clock.now += 31_000;
  t.item("A", usage(T0 + 3, "m2", { output: 3 }));
  assert.equal(store.sets, 2);
  t.item("A", usage(T0 + 4, "m3", { output: 3 }));
  t.flush();
  assert.equal(store.sets, 3);
  assert.equal(t.today().lanes[0].tokens, 9);
});
