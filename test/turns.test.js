"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { isReadyToCompact, notReadyReason, compactDropNote, compactVerdict, readySignOff, refusalInTurn } = require("../src/lib/turns");
const { parseLine } = require("../src/lib/transcript");

const NOTE = "Before you compact: re-read your context doc in full and update it for everything you changed this session, so nothing is lost. Then reply only 'Ready to compact.'";
const AFTER = 1000000;
const user = (text, ts = AFTER + 100) => ({ kind: "user", text, ts });
const said = (text) => ({ kind: "assistant", text });
const stop = (blocked = false) => ({ kind: "stophook", blocked });
const tool = { kind: "tool", name: "Read", summary: "x" };

// Runs flushHeld's decision after each item arrives, as the renderer does on every push: counts sends.
function replay(list, quietMs = 0) {
  let sends = 0, dropped = null;
  for (let n = 1; n <= list.length && sends === 0 && !dropped; n++) {
    const v = compactVerdict(list.slice(0, n), { note: NOTE, after: AFTER, quietMs });
    if (v.state === "send") sends++;
    if (v.state === "drop") dropped = v;
  }
  return { sends, dropped };
}

test("the sign-off is exact: trailing periods and whitespace only", () => {
  for (const t of ["Ready to compact.", " Ready to compact.\n", "Ready to compact", "Ready to compact...", "Notes saved; one red is G's.\n\nReady to compact."]) assert.ok(isReadyToCompact(t), t);
  for (const t of ["ready to compact.", "Ready to compact? Not yet", "Ready to compact. One question first:", "**Ready to compact.**", "", "Not ready: mid-import\nReady to compact.", "Ready to compact.\nOne question first:"]) assert.ok(!isReadyToCompact(t), t);
});

test("'Not ready:' is the way out: reason, first line, trimmed, capped", () => {
  assert.equal(notReadyReason("Not ready: the D migration is half applied."), "the D migration is half applied.");
  assert.equal(notReadyReason("  not READY:   need your call on the fee.  "), "need your call on the fee.");
  assert.equal(notReadyReason("Not ready: halfway through the import.\nDetails: rows 40-80 left."), "halfway through the import.");
  assert.equal(notReadyReason("Not ready: " + "x".repeat(300)).length, 200);
  for (const t of ["Ready to compact.", "I'm not ready: one question", "Not ready yet", "", null]) assert.equal(notReadyReason(t), null, String(t));
});

test("the drop note: not ready shows the reason; other replies and interruptions unchanged", () => {
  const r = replay([user(NOTE), said("Not ready: waiting on your call about the D draft.\nMore later."), stop()]);
  assert.equal(r.sends, 0);
  assert.equal(compactDropNote("Lane C", r.dropped), "Didn't compact: Lane C isn't ready. waiting on your call about the D draft.");
  assert.equal(compactDropNote("Lane C", { state: "drop", reply: "Which doc is mine?" }), "Didn't compact: Lane C replied instead. Read its reply.");
  assert.equal(compactDropNote("Lane C", { state: "drop", reply: "Not ready: x", interrupted: true }), "Didn't compact: a new message reached Lane C first.");
  assert.deepEqual(replay([user(NOTE), said("Ready to compact."), stop()]), { sends: 1, dropped: null });
});

test("exact reply → /compact goes out once the turn ends", () => {
  const list = [user(NOTE), tool, said("Ready to compact."), stop()];
  assert.equal(compactVerdict(list.slice(0, 3), { note: NOTE, after: AFTER }).state, "wait", "no Stop summary yet");
  assert.deepEqual(replay(list), { sends: 1, dropped: null });
});

test("a question instead → no send, dropped with the reply", () => {
  const r = replay([user(NOTE), said("Before I compact: should I keep the draft for D?"), stop()]);
  assert.equal(r.sends, 0);
  assert.equal(r.dropped.state, "drop");
  assert.ok(!r.dropped.interrupted);
});

test("blocked first sign-off, then the retry → exactly one send, after the final turn end", () => {
  const list = [user(NOTE), said("Ready to compact."), stop(true), { kind: "thinking", ms: 0, text: "" }, tool,
    { kind: "result", toolId: "t" }, said("Ready to compact."), stop()];
  for (let n = 3; n < list.length; n++) assert.equal(compactVerdict(list.slice(0, n), { note: NOTE, after: AFTER, quietMs: 60000 }).state, "wait", "item " + n);
  assert.deepEqual(replay(list, 60000), { sends: 1, dropped: null });
});

test("blocked, then a question → no send", () => {
  assert.equal(replay([user(NOTE), said("Ready to compact."), stop(true), tool, said("Which doc is mine?"), stop()]).sends, 0);
});

test("a new prompt before the turn ends drops it; an old copy of the note is not this one", () => {
  const v = compactVerdict([user(NOTE), said("Ready to compact."), user("wait, one more thing")], { note: NOTE, after: AFTER });
  assert.equal(v.state, "drop"); assert.ok(v.interrupted);
  assert.equal(compactVerdict([user(NOTE, AFTER - 60000), said("Ready to compact."), stop()], { note: NOTE, after: AFTER }).state, "wait");
});

test("no Stop summary at all: decided on the reply only after a long quiet", () => {
  const list = [user(NOTE), said("Ready to compact.")];
  assert.equal(compactVerdict(list, { note: NOTE, after: AFTER, quietMs: 5000 }).state, "wait");
  assert.equal(compactVerdict(list, { note: NOTE, after: AFTER, quietMs: 30000 }).state, "send");
});

// ---------- refused-step banner ----------

const row = (o) => JSON.stringify({ type: "user", uuid: "u1", timestamp: "2026-11-04T20:00:00Z", ...o });
const result = (text, kind, isError = true) => parseLine(row({
  message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", is_error: isError, content: text }] },
  ...(kind ? { toolDenialKind: kind } : {}), toolUseResult: "Error: " + text.slice(0, 40),
}))[0];

test("denials read from real shapes (2.1.285)", () => {
  const auto = "Permission for this action was denied by the Claude Code auto mode classifier. Reason: [Self-Modification]. If you have other tasks that don't depend on this action, continue working on those.";
  assert.equal(result(auto, "automode-blocked").denied, "Self-Modification");
  assert.equal(result(auto, undefined).denied, "Self-Modification", "text alone is enough");
  assert.equal(result("Permission to use Bash with command psql -c 'update x' has been denied.", "permission-rule").denied, "a permission rule denied Bash");
  assert.equal(result("Permission to use Bash has been denied because Claude Code is running in don't ask mode. IMPORTANT: …", "permission-rule").denied,
    "Bash denied: Claude Code is running in don't ask mode");
  // not the safety check: a project hook, his own No, an ordinary failure, a success
  assert.equal(result("PreToolUse:Bash hook error: Load the db-migrations skill first.", "permission-rule").denied, undefined);
  assert.equal(result("The user doesn't want to proceed with this tool use.", "user-rejected").denied, undefined);
  assert.equal(result("Exit code 1\nPermission denied (publickey)", undefined).denied, undefined);
  assert.equal(result(auto, "automode-blocked", false).denied, undefined);
  // array content
  const arr = parseLine(row({ toolDenialKind: "automode-blocked", message: { content: [{ type: "tool_result", tool_use_id: "t", is_error: true, content: [{ type: "text", text: auto }] }] } }))[0];
  assert.equal(arr.denied, "Self-Modification");
});

test("stop_hook_summary rows become stophook items; hook errors mean blocked", () => {
  const sys = (errs) => parseLine(JSON.stringify({ type: "system", subtype: "stop_hook_summary", hookErrors: errs, preventedContinuation: false, timestamp: "2026-11-04T20:00:00Z" }))[0];
  assert.equal(sys([]).kind, "stophook"); assert.equal(sys([]).blocked, false);
  assert.equal(sys(["Not ready yet: re-read docs/context/b.md"]).blocked, true);
});

test("Run banner: a refusal in the code block's own turn, and only there", () => {
  const cmd = "node web/scripts/_q.mjs --write";
  const reply = said("My safety check refused this. Run it:\n\n```sh\n" + cmd + "\n```");
  const refused = { kind: "result", toolId: "t1", error: true, denied: "Modify Shared Resources" };
  const turn = [user("do the write"), tool, refused, reply];
  assert.equal(refusalInTurn(turn, cmd + "\n"), "Modify Shared Resources");
  // the refusal was in an earlier turn
  assert.equal(refusalInTurn([user("a"), tool, refused, said("done"), user("now this"), reply], cmd), "");
  // a peer prompt also starts a turn
  assert.equal(refusalInTurn([refused, { kind: "note", peer: true, text: "Message from E" }, reply], cmd), "");
  // ordinary failures and an unknown block: no banner
  assert.equal(refusalInTurn([user("x"), { kind: "result", toolId: "t", error: true }, reply], cmd), "");
  assert.equal(refusalInTurn(turn, "something else entirely"), "");
});

test("Not ready: counts on the first or the last line (a summary may come first)", () => {
  const { notReadyReason, isReadyToCompact } = require("../src/lib/turns");
  assert.equal(notReadyReason("Not ready: mid-import of 40 rows"), "mid-import of 40 rows");
  assert.equal(notReadyReason("Saved my notes.\n\nNot ready: G's migration is half applied"), "G's migration is half applied");
  assert.equal(notReadyReason("Saved.\nI am not ready: yet\nReady to compact."), null);
  assert.ok(!isReadyToCompact("Summary.\nNot ready: waiting on E"));
});

test("the compact shortcut: signed off and idle → compact now; anything since → the usual notes round", () => {
  const signed = (ts) => ({ kind: "assistant", text: "Context doc updated.\n\nReady to compact.", ts });
  const base = [user("do the thing"), said("done"), stop(), user(NOTE), signed(5000), { kind: "ctx", tokens: 1 }, { kind: "model", model: "m" }, { ...stop(), ts: 6000 }];
  assert.deepEqual(readySignOff(base, { status: "read" }), { at: 5000 });
  assert.deepEqual(readySignOff(base, { status: "unread" }), { at: 5000 });
  assert.deepEqual(readySignOff([user(NOTE), signed(undefined), { ...stop(), ts: 7000 }], { status: "read" }), { at: 7000 }, "time falls back to the Stop row");
  assert.deepEqual(readySignOff([signed(undefined)], { status: "read" }), { at: 0 });
  // A later prompt, peer note, tool call, other reply, Compacted, or a blocked stop → normal.
  for (const later of [user("one more thing"), { kind: "note", peer: true, text: "Message from B" }, tool, said("Also: one more fix."),
    { kind: "note", text: "Compacted" }, { kind: "thinking", ms: 0, text: "" }, stop(true)]) {
    assert.equal(readySignOff([...base, later], { status: "read" }), null, JSON.stringify(later));
  }
  // Working, needs-you or a dialog open → normal.
  assert.equal(readySignOff(base, { status: "working" }), null);
  assert.equal(readySignOff(base, { status: "needs" }), null);
  assert.equal(readySignOff(base, { status: "read", dialog: { kind: "question" } }), null);
  // "Not ready:" or any other last reply → normal.
  assert.equal(readySignOff([user(NOTE), said("Not ready: the D migration is half applied."), stop()], { status: "read" }), null);
  assert.equal(readySignOff([user(NOTE), said("Not ready: mid-import\nReady to compact."), stop()], { status: "read" }), null);
  assert.equal(readySignOff([user(NOTE), said("Ready to compact. One question first:"), stop()], { status: "read" }), null);
  assert.equal(readySignOff([], { status: "read" }), null);
});
