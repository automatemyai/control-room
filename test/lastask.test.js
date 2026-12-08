"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { lastAsk, keep, same, view, showYou, youRoom, youLabel, CAP, FRESH, SCREENS } = require("../src/lib/lastask");
const { WAKE } = require("../src/lib/fold");

const his = (text, ts, seq) => ({ kind: "user", text, images: 0, id: "u" + ts, ts, seq });
const says = (text, ts) => ({ kind: "assistant", text, ts, id: "a" + ts });

test("his last message and the turn's last reply text, across a clear's divider", () => {
  const a = lastAsk([
    his("first", 1, 1), says("old reply", 2),
    his("Fix the board", 10, 3), { kind: "tool", name: "Read", summary: "x" }, says("Looking.", 11), says("Done: fixed.", 12),
    { kind: "note", text: "New session", divider: true, ts: 13 },
    { kind: "note", text: WAKE, ts: 14 }, says("Back on the board.", 15),
  ]);
  assert.equal(a.text, "Fix the board");
  assert.equal(a.ts, 10);
  assert.equal(a.seq, 3);
  assert.equal(a.reply, "Back on the board.");
  assert.equal(a.replyTs, 15);
});

test("never a button's send, a Run note, the wake line or a peer's message", () => {
  const a = lastAsk([
    his("mine", 1, 1), says("ok", 2),
    { kind: "user", text: "Clear now", ts: 3, button: { name: "Clear", his: false } },
    { kind: "user", text: "Sam ran `ls` from Control Room: OK (exit 0) in 1 s.", ts: 4 },
    { kind: "user", text: WAKE, ts: 5 },
    { kind: "note", peer: true, text: "Message from E", body: "hi", ts: 6 },
  ]);
  assert.equal(a.text, "mine");
  assert.equal(a.reply, "ok");
});

test("a button whose words are his counts; no message of his → null; no reply yet → empty", () => {
  assert.equal(lastAsk([{ kind: "user", text: "Yes, ship it", ts: 1, id: "b", button: { name: "Answer", his: true } }]).text, "Yes, ship it");
  assert.equal(lastAsk([says("hello", 1)]), null);
  assert.equal(lastAsk([his("q", 1, 1)]).reply, "");
});

test("each text is capped", () => {
  const a = lastAsk([his("x".repeat(CAP + 50), 1, 1)]);
  assert.equal(a.text.length, CAP + 1);
});

test("keep: the newer one wins; a chat that no longer holds it never forgets it", () => {
  const old = { ts: 5, text: "a" }, now = { ts: 9, text: "b" };
  assert.equal(keep(old, null), old);
  assert.equal(keep(null, null), null);
  assert.equal(keep(old, now), now);
  assert.equal(keep(now, old), now);
  assert.equal(keep(old, { ...old, reply: "r" }).reply, "r");
  assert.ok(same(old, { ...old }));
  assert.ok(!same(old, now));
});

test("view: a jump target when the chat holds it, the words when it does not", () => {
  const s = { ts: 5, text: "a", reply: "r", replyTs: 6, seq: 9 };
  assert.deepEqual(view(s, true), { ts: 5, here: true, seq: 9 });
  assert.deepEqual(view(s, false), { ts: 5, here: false, text: "a", reply: "r", replyTs: 6 });
  assert.equal(view(null, true), null);
});

test("the pill: old enough, nothing waiting, his block two screens above the view or not drawn", () => {
  const now = 10 * 3600 * 1000, old = { ts: now - FRESH }, fresh = { ts: now - FRESH + 1 };
  assert.equal(showYou({ ask: null, now }), false);
  assert.equal(showYou({ ask: old, drawn: false, now }), true);
  assert.equal(showYou({ ask: old, drawn: true, bottom: -700, view: 600, now }), false);
  assert.equal(showYou({ ask: old, drawn: true, bottom: -1201, view: 600, now }), true);
  assert.equal(showYou({ ask: fresh, drawn: false, now }), false, "within 5 minutes of his message");
  assert.equal(showYou({ ask: old, drawn: false, queued: true, now }), false, "a message of his waits to send");
  assert.equal(SCREENS, 2);
});

test("label: time today, weekday this week, date before", () => {
  const now = Date.parse("2026-12-03T16:00:00Z");
  assert.match(youLabel(now - 3600e3, now), /^You · \d+:\d\d [AP]M$/);
  assert.match(youLabel(now - 2 * 86400e3, now), /^You · \d+:\d\d [AP]M [A-Z][a-z]{2}$/);
  assert.match(youLabel(now - 20 * 86400e3, now), /^You · [A-Z][a-z]{2} \d+, \d+:\d\d [AP]M$/);
  assert.equal(youLabel(0, now), "You");
});

test("the pill's room follows the pill alone, never the ↓ button (10:26 AM CST 12-05 bounce)", () => {
  for (const beside of [false, true]) {
    assert.deepEqual(youRoom({ show: true, card: false, beside }), { room: true, lift: false, raise: false });
    assert.equal(youRoom({ show: true, card: true, beside }).lift, true);
    assert.deepEqual(youRoom({ show: false, card: false, beside }), { room: false, lift: false, raise: false });
  }
  assert.equal(youRoom({ show: true, card: true, beside: false }).raise, true);
  assert.equal(youRoom({ show: true, card: true, beside: true }).raise, false, "beside ↓ it sits in the ↓ capsule");
});
