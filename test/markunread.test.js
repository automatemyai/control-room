"use strict";
const test = require("node:test");
const assert = require("node:assert");
const S = require("../src/lib/state");
const T0 = Date.parse("2026-11-20T15:00:00Z");

const idle = () => ({ ...S.initialRecord(), status: "read", seen: true, since: T0, lastPromptAt: T0, lastPrompt: "hi" });

test("Mark as unread: blue and bold until he opens it, words unchanged", () => {
  const r = idle();
  assert.ok(S.canMarkUnread(r, false));
  const u = S.markUnread(r);
  assert.equal(S.look(u, false), "unread");
  assert.equal(S.look(u, true), "unread", "his click beats the mute");
  const m = S.rowModel(u, { now: T0 + 1000 });
  assert.equal(m.unread, true); assert.equal(m.strong, true);
  assert.equal(m.kind, S.rowModel(r, { now: T0 + 1000 }).kind, "the row's words stay");
  assert.ok(!S.canMarkUnread(u, false), "already unread: no menu item");
  assert.equal(S.markUnread(u), u);
  const opened = S.markRead(u);
  assert.equal(S.look(opened, false), "read");
  assert.equal(opened.markedUnread, false);
});

test("Mark as unread is not offered on working, needs-you or an unread answer", () => {
  for (const status of ["working", "needs"]) {
    const r = { ...idle(), status };
    assert.ok(!S.canMarkUnread(r, false), status);
    assert.equal(S.markUnread(r), r, status);
  }
  assert.ok(!S.canMarkUnread({ ...idle(), status: "unread", unseen: true, seen: false }, false));
});

test("a marked lane that starts working shows working, then a turn he watches end clears the mark", () => {
  const u = S.markUnread(idle());
  assert.equal(S.look({ ...u, status: "working" }, false), "working");
  const done = S.applyEvent({ ...u, status: "working", since: T0 }, { event: "Stop", ts: new Date(T0 + 5000).toISOString() }, { focused: true });
  assert.equal(S.look(done, false), "read");
});

test("markRead keeps its identity when nothing was marked", () => {
  const seen = S.markRead(idle());
  assert.equal(S.markRead(seen), seen);
});

// His "Snooze 1 h" (ruled 7:18 AM CST 2026-11-21).
const asks = () => ({ ...S.initialRecord(), status: "unread", unseen: true, peerAsk: true, fromPeer: true, peerFrom: "C", since: T0 });

test("Snooze 1 h: only on an unread row; read now with its words, unread again at the hour", () => {
  assert.ok(!S.canSnooze(idle(), false), "nothing unread: no item");
  assert.ok(S.canSnooze(S.markUnread(idle()), false), "marked unread: offered");
  const r = asks();
  assert.ok(S.canSnooze(r, false));
  const z = S.snooze(r, T0 + 1000);
  assert.equal(S.look(z, false), "read");
  assert.equal(z.snoozedUntil, T0 + 1000 + S.SNOOZE_MS);
  const m = S.rowModel(z, { now: T0 + 2000 });
  assert.equal(m.kind, "snoozed"); assert.match(m.label, /^Snoozed until \d{1,2}:\d{2}$/); assert.equal(m.unread, false);
  assert.ok(!S.canSnooze(z, false));
  assert.equal(S.wakeSnooze(z, T0 + 1000 + S.SNOOZE_MS - 1), z, "not yet");
  const back = S.wakeSnooze(z, T0 + 1000 + S.SNOOZE_MS);
  assert.equal(S.look(back, false), "unread"); assert.equal(back.snoozedUntil, null);
  assert.equal(S.look(back, true), "unread", "his snooze beats the mute, as Mark as unread");
  assert.notEqual(S.rowModel(back, { now: T0 + 1000 + S.SNOOZE_MS }).kind, "snoozed");
});

test("Snooze: opening cancels; working waits; a newer unread or an open chat just drops it", () => {
  const z = S.snooze(asks(), T0), at = T0 + S.SNOOZE_MS;
  const opened = S.markRead(z);
  assert.equal(opened.snoozedUntil, null);
  assert.equal(S.wakeSnooze(opened, at), opened);
  const busy = { ...z, status: "working" };
  assert.equal(S.wakeSnooze(busy, at), busy, "working: waits");
  const newer = { ...z, status: "unread", unseen: true, seen: false };
  const w = S.wakeSnooze(newer, at);
  assert.equal(w.snoozedUntil, null); assert.ok(!w.markedUnread);
  const seen = S.wakeSnooze(z, at, true);
  assert.equal(seen.snoozedUntil, null); assert.equal(S.look(seen, false), "read");
});
