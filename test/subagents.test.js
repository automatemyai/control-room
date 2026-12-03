"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { parseLines } = require("../src/lib/transcript");
const { createSubs, applySubItem, pruneSubs, listSubs, MAX_AGE_MS } = require("../src/lib/subagents");

// Row shapes as measured on Claude Code 2.1.285 transcripts (2026-11-04); values made up.
const T0 = Date.parse("2026-11-04T21:00:00.000Z");
const at = (min) => new Date(T0 + min * 60000).toISOString();
const row = (o, min) => JSON.stringify({ isSidechain: false, uuid: "u" + Math.random(), timestamp: at(min), ...o });
const use = (id, input, min) => row({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name: "Agent", input }] } }, min);
const launched = (id, agentId, min) => row({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id,
  content: [{ type: "text", text: `Async agent launched successfully.\nagentId: ${agentId} (use SendMessage to continue)` }] }] },
  toolUseResult: { isAsync: true, status: "async_launched", agentId, description: "d", prompt: "p", outputFile: "/x", canReadOutputFile: true, resolvedModel: "m" } }, min);
const syncDone = (id, min) => row({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: [{ type: "text", text: "Found 3 files." }] }] },
  toolUseResult: { status: "completed", content: [] } }, min);
const note = (taskId, toolUseId) => `<task-notification>\n<task-id>${taskId}</task-id>\n${toolUseId ? `<tool-use-id>${toolUseId}</tool-use-id>\n` : ""}<output-file>/x</output-file>\n<status>completed</status>\n<summary>Agent "d" completed</summary>\n</task-notification>`;
const notifyRow = (taskId, toolUseId, min) => row({ type: "user", origin: { kind: "task-notification" }, message: { role: "user", content: note(taskId, toolUseId) } }, min);
const notifyQueued = (taskId, toolUseId, min) => row({ type: "attachment", attachment: { type: "queued_command", commandMode: "task-notification", prompt: note(taskId, toolUseId), origin: { kind: "task-notification" } } }, min);

function run(lines, now = T0 + 60 * 60000) {
  const subs = createSubs();
  for (const it of parseLines(lines)) applySubItem(subs, it, now);
  return subs;
}

test("a foreground agent runs until its tool_result arrives", () => {
  const subs = run([use("t1", { description: "Find the bug", prompt: "…", subagent_type: "Explore" }, 0)]);
  assert.deepEqual(listSubs(subs), [{ id: "t1", toolId: "t1", description: "Find the bug", since: T0 }]);
  assert.equal(listSubs(run([use("t1", { description: "x" }, 0), syncDone("t1", 3)])).length, 0);
});

test("a background agent launches (async tool_result) and ends on its task-notification, as a user row or queued", () => {
  const lines = [use("t1", { description: "Sweep docs", run_in_background: "true" }, 0), launched("t1", "a1b2c3d4e5f6a7b8c", 0.1),
    use("t2", { description: "Check grants" }, 1), launched("t2", "f0e1d2c3b4a596877", 1.1)];
  const both = run(lines);
  assert.deepEqual(listSubs(both).map((a) => [a.id, a.description]), [["a1b2c3d4e5f6a7b8c", "Sweep docs"], ["f0e1d2c3b4a596877", "Check grants"]]);
  assert.deepEqual(listSubs(run([...lines, notifyRow("a1b2c3d4e5f6a7b8c", "t1", 5)])).map((a) => a.id), ["f0e1d2c3b4a596877"]);
  // queued attachment; matched by task id even without a tool-use-id; a second copy of it is harmless
  const after = run([...lines, notifyQueued("f0e1d2c3b4a596877", null, 6), notifyRow("f0e1d2c3b4a596877", null, 6.1)]);
  assert.deepEqual(listSubs(after).map((a) => a.id), ["a1b2c3d4e5f6a7b8c"]);
  // a background Bash task's notification (another id) ends nothing
  assert.equal(listSubs(run([...lines, notifyRow("b7x9k2m4q", null, 7)])).length, 2);
});

test("the launch text alone carries the agent id when toolUseResult is missing", () => {
  const plain = row({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "Async agent launched successfully.\nagentId: abc123" }] },
    toolUseResult: { status: "async_launched" } }, 0.1);
  const subs = run([use("t1", { description: "x" }, 0), plain]);
  assert.deepEqual(listSubs(subs).map((a) => a.id), ["abc123"]);
  assert.equal(listSubs(run([use("t1", { description: "x" }, 0), plain, notifyRow("abc123", null, 2)])).length, 0);
});

test("a failed launch ends it; one older than two hours expires", () => {
  const failed = row({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", is_error: true, content: "boom" }] } }, 0.1);
  assert.equal(listSubs(run([use("t1", { description: "x" }, 0), failed])).length, 0);
  const subs = run([use("t1", { description: "old" }, 0), launched("t1", "aaa", 0.1), use("t2", { description: "new" }, 100), launched("t2", "bbb", 100.1)]);
  assert.equal(pruneSubs(subs, T0 + 110 * 60000), false);
  assert.equal(pruneSubs(subs, T0 + MAX_AGE_MS + 60000), true);
  assert.deepEqual(listSubs(subs).map((a) => a.description), ["new"]);
});

test("a new session starts empty: the tracker belongs to one transcript", () => {
  const subs = run([use("t1", { description: "x" }, 0), launched("t1", "aaa", 0.1)]);
  assert.equal(subs.size, 1);
  subs.clear(); // main: openTranscript (new path after a restart or /clear), a tailer reset, or a new pid
  assert.equal(listSubs(subs).length, 0);
  // and a notification in the new session for an agent it never saw changes nothing
  assert.equal(applySubItem(subs, { kind: "taskdone", taskId: "aaa", toolUseId: "t1" }), false);
});

test("transcript: launch result carries async + agentId, notifications become taskdone + their note", () => {
  const items = parseLines([launched("t1", "aaa", 0), notifyQueued("aaa", "t1", 1)]).map(({ ts, id, ...r }) => r);
  assert.deepEqual(items, [{ kind: "result", toolId: "t1", error: false, async: true, agentId: "aaa" },
    { kind: "taskdone", taskId: "aaa", toolUseId: "t1" }, { kind: "note", text: 'Agent "d" completed' }]);
});
