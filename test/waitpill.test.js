"use strict";
// The wait pill (ruled 2026-11-05 10:16 PM CST, phone screenshot: lane C idle read "Waiting on Researcher" as its
// status line while a working lane showed the wait as a pill; "it IS a status, so should statuses change locations?").
// The rule: a thing never changes location. Line 2 is the lane's primary state; "Waiting on X" is a side fact that is
// ALWAYS the pill at line 2's right (and in the chat header's activity area), on both doors.
const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../src/lib/state");
const A = require("../src/lib/activity");

const NOW = Date.parse("2026-11-05T04:16:00Z");
const at = (min) => NOW - min * 60000;
const labelOf = (k) => ({ Researcher: "Researcher", E: "E", Integrator: "Integrator" })[k] || k;
const base = { ...S.initialRecord(), status: "read", since: at(30), lastReply: { text: "Sent the notes to the Researcher.", at: at(31) } };
const row = (r, ctx = {}) => S.rowModel(r, { running: true, now: NOW, labelOf, ...ctx });

test("idle + waiting: line 2 is the newest message as for any idle lane; the pill names the lane", () => {
  const m = row({ ...base, waitingOn: { Researcher: at(6) } });
  assert.equal(m.kind, "idle");
  assert.deepEqual([m.label, m.preview, m.time.text, S.headText(m)], [null, "Sent the notes to the Researcher.", "9:46", "Idle · 9:46"]);
  assert.deepEqual([m.chip.text, m.chip.target, m.chip.amber, m.chip.warn], ["Waiting on Researcher", "Researcher", false, false]);
  assert.notEqual(S.statusLine({ ...base, waitingOn: { Researcher: at(6) } }, { now: NOW, labelOf }).kind, "waiting");
});

test("working + waiting: the step on line 2, the pill as before", () => {
  const m = row({ ...base, status: "working", since: at(2), live: { label: "Read a.md", since: at(1) }, waitingOn: { E: at(3) } });
  assert.deepEqual([m.kind, m.label, m.tone, m.chip.text, S.headText(m)], ["working", "Read a.md", "working", "Waiting on E", "Working · 1m"]);
});

test("needs you, paused by the limit, compacting, stopped by an error: line 2 shows that state; the pill stays", () => {
  const w = { waitingOn: { E: at(4) } };
  const needs = row({ ...base, ...w, status: "needs", needsKind: "permission" });
  assert.deepEqual([needs.kind, needs.label, needs.chip.text], ["needs", "Needs your OK", "Waiting on E"]);
  const paused = row({ ...base, ...w, status: "working", limit: { scope: "session", resetsAt: NOW + 3600000, at: at(1) } });
  assert.deepEqual([paused.kind, paused.chip.text], ["paused", "Waiting on E"]);
  const comp = row({ ...base, ...w, live: { label: "Compacting…", since: at(1), compacting: true } });
  assert.deepEqual([comp.kind, comp.label, comp.chip.text], ["compacting", "Compacting…", "Waiting on E"]);
  for (const m of [needs, paused, comp]) assert.ok(!/Waiting on/.test(m.label || ""), m.kind + ": the wait is never line 2");
});

test("stopped by an API error + waiting: the stopped words on line 2, the pill stays", () => {
  const m = row({ ...base, waitingOn: { E: at(4) }, failure: { at: at(1), type: "server_error" } });
  assert.equal(m.kind, "stopped");
  assert.match(m.label, /^Stopped/);
  assert.equal(m.chip.text, "Waiting on E");
});

test("several targets: the oldest named, the rest counted; the full list and age in the title", () => {
  const m = row({ ...base, waitingOn: { Integrator: at(2), E: at(20) } });
  assert.deepEqual([m.chip.text, m.chip.who, m.chip.more, m.chip.keys, m.chip.amber],
    ["Waiting on E +1", "E", 1, ["E", "Integrator"], true]);
  assert.equal(m.chip.title, "Waiting on E, Integrator · 20m (messaged and no reply yet)");
});

test("target offline, paused by the limit, or compacting: a warning tint and the why; the wait itself stays", () => {
  const r = { ...base, waitingOn: { E: at(4) } };
  const peer = (p) => () => p;
  const off = row(r, { peerOf: peer({ ...S.initialRecord(), running: false }) });
  assert.deepEqual([off.chip.warn, off.chip.text], [true, "Waiting on E"]);
  assert.match(off.chip.title, /· E is offline$/);
  const paused = row(r, { peerOf: peer({ ...S.initialRecord(), running: true, limit: { scope: "session", resetsAt: NOW + 3600000, at: at(1) } }) });
  assert.match(paused.chip.title, /E is paused by the plan limit$/);
  const comp = row(r, { peerOf: peer({ ...S.initialRecord(), running: true, live: { label: "Compacting…", since: at(1), compacting: true } }) });
  assert.match(comp.chip.title, /E is compacting$/);
  const fine = row(r, { peerOf: peer({ ...S.initialRecord(), running: true, status: "working" }) });
  assert.deepEqual([fine.chip.warn, /is /.test(fine.chip.title)], [false, false]);
  assert.deepEqual(off.chip.since, at(4), "the wait still ends only by the clear rules");
});

test("waiter offline: no pill", () => {
  const m = row({ ...base, waitingOn: { E: at(4) } }, { running: false });
  assert.deepEqual([m.kind, m.chip], ["offline", null]);
  assert.equal(S.waitPill({ ...base, waitingOn: { E: at(4) } }, { now: NOW, running: false }), null);
});

test("the wait pill and the activity pill coexist: wait first, short form before anything else gives way", () => {
  const r = { ...base, status: "working", since: at(1), waitingOn: { E: at(3), Integrator: at(2) }, subagents: [{ id: "a", description: "Sort" }] };
  const m = row(r), act = A.activityOf(r, []);
  assert.ok(m.chip && act, "both pills");
  assert.equal(A.waitShort({ label: m.label, wait: m.chip.text, others: 1 }), true, "another pill on the line: the wait pill goes short");
  assert.equal(A.waitShort({ label: "Working", wait: "Waiting on E +1", others: 0 }), false, "room for the words");
  assert.equal(A.waitShort({ label: "Needs your OK: Bash: npm test", wait: "Waiting on Researcher", others: 0 }), true, "a long label keeps its words; the pill shrinks");
  assert.equal(A.waitShort({ label: "", wait: "", others: 2 }), false, "no wait pill");
});

test("waiting never counts as needing him: the unread dot, the look and the sort are unchanged", () => {
  const plain = { ...base }, waiting = { ...base, waitingOn: { E: at(4) } };
  assert.equal(S.look(waiting, false), S.look(plain, false));
  assert.equal(row(waiting).unread, row(plain).unread);
  const unread = { ...base, status: "unread", since: at(1) };
  assert.equal(row({ ...unread, waitingOn: { E: at(4) } }).unread, true, "a finished lane stays unread with its pill");
  assert.equal(S.look({ ...unread, waitingOn: { E: at(4) } }, false), S.look(unread, false));
});
