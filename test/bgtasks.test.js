"use strict";
// A command moved to the background while it runs (the Background button, its time limit, a message for the agent) is a
// background task from that moment (his report 2026-12-29 10:45 AM CST: it vanished and never reached the task chip).
const test = require("node:test");
const assert = require("node:assert/strict");
const { parseLines } = require("../src/lib/transcript");
const { createBg, applyBgItem, listBg } = require("../src/lib/bgtasks");

const TS = "2026-12-29T16:43:04.549Z";
const call = (id, input) => JSON.stringify({ type: "assistant", timestamp: TS, message: { role: "assistant", content: [{ type: "tool_use", id, name: "Bash", input }] } });
const result = (id, tur, text = "ok") => JSON.stringify({ type: "user", timestamp: TS, toolUseResult: tur, message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: text }] } });
const feed = (bg, ...rows) => parseLines(rows).map((it) => applyBgItem(bg, it));

test("a foreground command moved to the background becomes a task, named and timed as the call, and ends as any task", () => {
  const bg = createBg();
  assert.ok(feed(bg, call("t1", { command: "sleep 99", description: "Wait for it" })).every((c) => c === false));
  assert.equal(listBg(bg).length, 0, "running in the foreground is not a task");
  assert.ok(feed(bg, result("t1", { stdout: "", backgroundTaskId: "bk1", backgroundedToDeliverMessage: true })).includes(true));
  assert.deepEqual(listBg(bg).map((t) => [t.id, t.since]), [["bk1", Date.parse(TS)]]);
  assert.match(listBg(bg)[0].description, /Wait for it/);
  assert.equal(applyBgItem(bg, { kind: "taskdone", taskId: "bk1" }), true);
  assert.equal(listBg(bg).length, 0);
});

test("a foreground command that simply ends is never a task, and the memory of running ones stays small", () => {
  const bg = createBg();
  feed(bg, call("t1", { command: "ls" }), result("t1", { stdout: "a" }));
  assert.equal(listBg(bg).length, 0);
  assert.equal(bg.fg.size, 0);
  for (let i = 0; i < 80; i++) feed(bg, call("x" + i, { command: "ls" }));
  assert.equal(bg.fg.size, 50);
});
