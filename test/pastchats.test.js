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
  for (let i = 1; i <= P.MAX_PAST + 2; i++) past = P.remember(past, `/p/${i}.jsonl`, "Cleared", i);
  assert.deepEqual(past.map((p) => p.at), [3, 4, 5, 6]);
  past = P.remember(past, "/p/4.jsonl", "New session", 9);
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
