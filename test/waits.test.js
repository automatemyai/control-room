"use strict";
// Ruled 2026-11-05 5:18 PM CST: (1) the Researcher's row kept "Waiting on C" with C idle since 5:11 PM; (2) a turn a
// peer's message started reads "Helping E · <step>" while it works. lib/state.js nextWaiting / applyPeerNotes /
// statusLine / rowModel / applyHisMessage, lib/transcript.js idle notes, with the measured shapes.
const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../src/lib/state");
const T = require("../src/lib/transcript");
const { keyFromLabel } = require("./fixtures/roster").roster;

const T0 = Date.parse("2026-11-05T22:50:00Z");
const ev = (event, at, extra = {}) => ({ event, ts: new Date(at).toISOString(), session_id: "s-r", ...extra });
const ask = (at) => ev("PostToolUse", at, { tool_name: "SendMessage", send_to: "C: Mail", target_key: "C", send_wants_reply: true });
const notice = (at) => ev("PostToolUse", at, { tool_name: "SendMessage", send_to: "C: Mail", target_key: "C", send_wants_reply: false });
// The idle notice row as measured (a meta user row; the text past the name is Claude Code's, abridged here).
const idleRow = (at) => JSON.stringify({ type: "user", isMeta: true, uuid: "u-idle", timestamp: new Date(at).toISOString(),
  message: { role: "user", content: '[Cross-session idle notice] "C: Mail", which you asked to be notified about, is idle now — it finished a turn at 17:11.' } });
const IDLE_HEAD = '[Cross-session idle notice] "C: Mail", which you asked to be notified about, is idle now';

test("the idle notice row parses to a peer note naming who went idle", () => {
  const [n] = T.parseLine(idleRow(T0));
  assert.deepEqual({ kind: n.kind, peer: n.peer, idle: n.idle, text: n.text, from: n.from }, { kind: "note", peer: true, idle: true, text: "C: Mail went idle", from: "C: Mail" });
  const q = T.parseLine(JSON.stringify({ type: "attachment", timestamp: new Date(T0).toISOString(), attachment: { type: "queued_command", commandMode: "prompt", prompt: IDLE_HEAD } }));
  assert.equal(q[0].idle, true, "the same notice queued mid-turn");
});

test("the Researcher's sequence: ask C (notify_when_idle), C's idle notice arrives, then a one-way notice to C: no chip", () => {
  let r = S.applyEvent(null, ev("UserPromptSubmit", T0, { prompt_head: "go" }), { key: "Researcher" });
  r = S.applyEvent(r, ask(T0 + 60000), { key: "Researcher" });
  assert.ok(S.waitingChip(r, T0 + 120000), "asked C for an answer: waiting");
  // C's idle notice lands in the transcript (mid-turn) — or as its own prompt, which the hook reports with idle_key.
  const viaNote = S.applyPeerNotes(r, T.parseLine(idleRow(T0 + 21 * 60000)), keyFromLabel);
  assert.equal(S.waitingChip(viaNote, T0 + 22 * 60000), null, "an idle notice from C ends it");
  const viaPrompt = S.applyEvent(r, ev("UserPromptSubmit", T0 + 21 * 60000, { prompt_head: IDLE_HEAD, idle_key: "C" }), { key: "Researcher" });
  assert.equal(S.waitingChip(viaPrompt, T0 + 22 * 60000), null);
  // Even with no notice seen: a later one-way send to C means it no longer waits on C.
  const oneWay = S.applyEvent(r, notice(T0 + 23 * 60000), { key: "Researcher" });
  assert.equal(S.waitingChip(oneWay, T0 + 24 * 60000), null);
  // After the Researcher's own turn ends the row shows its status, not "Waiting on C".
  const ended = S.applyEvent(oneWay, ev("Stop", T0 + 25 * 60000), { key: "Researcher" });
  assert.notEqual(S.statusLine(ended, { now: T0 + 26 * 60000 }).kind, "waiting");
});

test("waits: a message from C ends it; a second ask keeps the first time; an older notice does not end a newer ask", () => {
  let r = S.applyEvent(null, ask(T0), { key: "Researcher" });
  r = S.applyEvent(r, ask(T0 + 60000), { key: "Researcher" });
  assert.equal(r.waitingOn.C, T0);
  const old = S.applyPeerNotes(r, [{ kind: "note", peer: true, idle: true, from: "C: Mail", ts: T0 - 1000 }], keyFromLabel);
  assert.equal(old.waitingOn.C, T0, "a notice from before the ask is not an answer to it");
  const msg = S.applyEvent(r, ev("UserPromptSubmit", T0 + 120000, { prompt_head: "<cross-session-message from=\"uds:x\" name=\"C: Mail\">", from_peer: true, peer_key: "C" }), { key: "Researcher" });
  assert.equal(msg.waitingOn.C, undefined);
});

test("Helping E: a turn a peer started reads 'Helping E · <step>' while it works, 'Helped E' after; his message mid-turn makes it his", () => {
  const peer = ev("UserPromptSubmit", T0, { prompt_head: "<cross-session-message from=\"uds:e\" name=\"E: Accounting\">", from_peer: true, peer_key: "E" });
  let r = S.applyEvent(null, peer, { key: "A" });
  r = { ...r, live: { label: "Editing state.js", since: T0 + 5000 } };
  const line = S.statusLine(r, { now: T0 + 10000 });
  assert.equal(line.kind, "working"); assert.equal(line.text, "Helping E");
  let m = S.rowModel(r, { now: T0 + 10000 });
  assert.equal(m.label, "Helping E · Editing state.js"); assert.equal(m.head, "Helping E"); assert.equal(m.tone, "working");
  assert.equal(S.rowModel({ ...r, live: null, lastTool: null }, { now: T0 + 10000 }).label, "Helping E");
  // He types into it mid-turn (a transcript "user" item newer than the turn's start).
  const his = S.applyHisMessage(r, T0 + 20000);
  m = S.rowModel(his, { now: T0 + 21000 });
  assert.equal(m.label, "Editing state.js"); assert.equal(m.head, "Working");
  assert.equal(S.applyEvent(his, ev("Stop", T0 + 30000), { key: "A" }).status, "unread", "his turn now: it ends Finished");
  assert.equal(S.applyHisMessage(r, T0 - 1), r, "the turn's own older rows change nothing");
  // Left alone, the peer turn ends as Helped E.
  const done = S.applyEvent(r, ev("Stop", T0 + 30000), { key: "A" });
  assert.equal(S.rowModel(done, { now: T0 + 31000 }).label, "Helped E");
  // An idle notice's turn (no peer key) is plain working.
  const idleTurn = S.applyEvent(null, ev("UserPromptSubmit", T0, { prompt_head: IDLE_HEAD, idle_key: "C" }), { key: "A" });
  assert.equal(S.statusLine(idleTurn, { now: T0 + 1000 }).text, "Working");
});

test("target, peer and idle names resolve with or without a trailing ' [ref]'", () => {
  for (const n of ["C: Mail", "C: Mail [111177]", "C: Mail [abc-12]"]) assert.equal(keyFromLabel(n), "C", n);
  assert.equal(keyFromLabel("Researcher [9f3a2c]"), "Researcher");
});

test("a wait ends once the peer's own record shows a finished turn after the ask; a stored stale wait clears on the sweep", () => {
  const r = { ...S.initialRecord(), waitingOn: { C: T0, E: T0 } };
  const recs = { C: { status: "read", since: T0 + 60000 }, E: { status: "working", since: T0 + 60000 } };
  const out = S.applyPeerDone(r, (k) => S.doneAtOf(recs[k]));
  assert.deepEqual(out.waitingOn, { E: T0 }, "C finished after the ask; E still working");
  assert.equal(S.applyPeerDone(r, () => T0 - 1), r, "a turn that ended before the ask is no answer");
  assert.equal(S.doneAtOf({ status: "needs", since: T0 + 9 }), 0);
});
