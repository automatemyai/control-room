"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { initialRecord, applyEvent, applyCompacted, applyPeerAsk, asksUser, markRead, look, activityText, clock } = require("../src/lib/state");
const { parseLines } = require("../src/lib/transcript");
const { fold } = require("../src/lib/fold");

const T0 = Date.parse("2026-11-04T21:50:00Z");
const iso = (ms) => new Date(ms).toISOString();
const ev = (event, at, extra = {}) => ({ event, ts: iso(at), session_id: "s1", ...extra });
const row = (o, at) => JSON.stringify({ uuid: "u" + at, timestamp: iso(at), ...o });
// What applies "Compacted" notes the way main.js's pollTranscripts does.
const feed = (rec, items) => items.reduce((r, it) => (it.kind === "note" && it.text === "Compacted" ? applyCompacted(r, it.ts) : r), rec);

const idle = () => [ev("UserPromptSubmit", T0, { from_peer: false }), ev("Stop", T0 + 60000)].reduce((r, e) => applyEvent(r, e), initialRecord());

test("a finished compact: hollow compacted state and 'compacted <clock>'", () => {
  const at = T0 + 5 * 60000;
  const r = applyCompacted(idle(), at);
  assert.equal(r.status, "compacted");
  assert.equal(look(r, false), "compacted");
  assert.equal(look(r, true), "read");
  assert.equal(activityText(r), "Compacted " + clock(at));
});

test("the echoed <command-name>/compact row after the boundary keeps it compacted, never compacting", () => {
  const lines = [
    row({ type: "user", message: { content: "/compact" } }, T0 + 120000),
    row({ type: "system", subtype: "compact_boundary", content: "Conversation compacted" }, T0 + 180000),
    row({ type: "user", isCompactSummary: true, message: { content: "summary" } }, T0 + 180001),
    // written after the boundary, stamped with the earlier time
    row({ type: "user", message: { content: "<command-name>/compact</command-name>\n<command-message>compact</command-message>" } }, T0 + 120000),
  ];
  const items = parseLines(lines, {});
  const r = feed(idle(), items);
  assert.equal(r.status, "compacted");
  assert.equal(r.compactedAt, T0 + 180000);
  assert.ok(!fold(items, {}).some((b) => b.type === "live"), "no Compacting… line");
  assert.equal(feed(r, items), r, "fed again (replay): no change");
});

test("replaying an old boundary does nothing; one still last after a restart shows", () => {
  const old = T0 - 3600000; // before the last prompt/Stop
  const r = idle();
  assert.equal(applyCompacted(r, old), r);
  // restart: the record was saved compacted and opened (read); the same boundary replays
  const saved = markRead(applyCompacted(idle(), T0 + 300000));
  assert.equal(applyCompacted(saved, T0 + 300000), saved);
  // an older record (no compactedAt) whose last thing is the boundary: shows on replay
  const fresh = applyCompacted(idle(), T0 + 300000);
  assert.equal(fresh.status, "compacted");
});

test("not while working or needs-you", () => {
  const w = applyEvent(initialRecord(), ev("UserPromptSubmit", T0));
  assert.equal(applyCompacted(w, T0 + 1000), w);
  const n = applyEvent(w, ev("Notification", T0 + 2000, { notification_type: "permission_prompt" }));
  assert.equal(applyCompacted(n, T0 + 3000), n);
});

test("opening the chat removes only the dot; the text stays until the next prompt or Stop", () => {
  const at = T0 + 300000;
  const opened = markRead(applyCompacted(idle(), at));
  assert.equal(opened.status, "compacted");
  assert.equal(look(opened, false), "read", "the dot is gone");
  assert.equal(activityText(opened), "Compacted " + clock(at));
  const prompted = applyEvent(opened, ev("UserPromptSubmit", at + 60000));
  assert.equal(prompted.status, "working");
  assert.equal(prompted.compactedAt, null);
  const stopped = applyEvent(applyCompacted(idle(), at), ev("Stop", at + 60000));
  assert.equal(stopped.compactedAt, null);
  assert.match(activityText(markRead(stopped)), /^Idle since/);
  // a hook event older than the boundary landing late changes nothing
  const late = applyCompacted(idle(), at);
  assert.equal(applyEvent(late, ev("Stop", at - 1000)).status, "compacted");
});

// ---------- peer turns that ask the user ----------

const peerDone = () => [ev("UserPromptSubmit", T0, { from_peer: true, prompt_head: "<cross-session-message from=A>" }), ev("Stop", T0 + 9000)]
  .reduce((r, e) => applyEvent(r, e), initialRecord());
const turn = (reply) => [{ kind: "note", peer: true, text: "Message from A" }, { kind: "assistant", text: "Looking." },
  { kind: "tool", name: "Read" }, { kind: "assistant", text: reply }];

test("a peer turn with a 'For you' heading goes unread (blue)", () => {
  for (const reply of ["Done.\n\n## For you\n- approve the merge?", "Done.\n**For you**\n- yes or no", "For you: which month?", "### for YOU\nx"]) {
    const r = applyPeerAsk(peerDone(), turn(reply));
    assert.equal(r.status, "unread", reply);
    assert.equal(r.unseen, true);
  }
});

test("a peer turn without 'For you' stays peer", () => {
  const p = peerDone();
  for (const reply of ["Done, nothing for you.", "For your info: merged.", "Answered A. Up next: tidy."]) assert.equal(applyPeerAsk(p, turn(reply)), p, reply);
  // only the turn's FINAL reply counts
  assert.equal(applyPeerAsk(p, [...turn("## For you\nx"), { kind: "user", text: "next" }]), p);
  assert.equal(applyPeerAsk(p, [{ kind: "assistant", text: "## For you\nold" }, { kind: "note", peer: true, text: "Message from B" }, { kind: "assistant", text: "ok" }]), p);
  // only a peer turn: the user's own or a read row is left alone
  const read = markRead(p);
  assert.equal(applyPeerAsk(read, turn("## For you\nx")), read);
});

test("asksUser", () => {
  assert.ok(asksUser("a\n> **For you**\nb"));
  assert.ok(!asksUser("I did this for you."));
  assert.ok(!asksUser(null));
});
