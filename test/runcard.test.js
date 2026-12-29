"use strict";
// A run under its block (SPEC "Run and Copy"): status words, Run all groups, a batch's per-command status and output,
// the Send message, the status line and when it needs an answer.
const test = require("node:test");
const assert = require("node:assert/strict");
const { marked } = require("marked");
const RC = require("../src/lib/runcard");

test("status in plain words: Running…, Done, Failed (exit N)", () => {
  assert.deepEqual(RC.statusOf({ status: "running" }), { cls: "live", text: "Running…" });
  assert.deepEqual(RC.statusOf({ status: "running", waiting: true }), { cls: "live", text: "Running…" }, "silence alone is still running");
  assert.deepEqual(RC.statusOf({ status: "done", exit: 0 }), { cls: "ok", text: "Done" });
  assert.deepEqual(RC.statusOf({ status: "done", exit: 2 }), { cls: "bad", text: "Failed (exit 2)" });
  assert.deepEqual(RC.statusOf({ status: "gone" }), { cls: "", text: "Window closed" });
});

const groups = (src) => RC.runGroups(marked.lexer(src, { gfm: true, breaks: true }));
const sh = (c) => "```bash\n" + c + "\n```";

test("Run all groups: blocks in a row, or in one list item; text or a non-shell block between ends it", () => {
  const cd = (n) => `cd "/Users/j/web" && node scripts/step-${n}.mjs`;
  assert.deepEqual(groups(`For you:\n\n${sh(cd(1))}\n\n${sh(cd(2))}\n\n${sh(cd(3))}`), [[0, 1, 2]], "three in a row");
  assert.deepEqual(groups(`${sh(cd(1))}\n\nThen check the page.\n\n${sh(cd(2))}`), [], "prose between: two singles");
  assert.deepEqual(groups(`${sh(cd(1))}\n\n${sh(cd(2))}\n\nAnd later:\n\n${sh(cd(3))}`), [[0, 1]]);
  assert.deepEqual(groups(`${sh(cd(1))}\n\n\`\`\`json\n{"a":1}\n\`\`\`\n\n${sh(cd(2))}`), [], "a JSON block breaks it (and counts as block 1)");
  assert.deepEqual(groups(`1. Apply both:\n\n   ${sh(cd(1)).replace(/\n/g, "\n   ")}\n\n   then\n\n   ${sh(cd(2)).replace(/\n/g, "\n   ")}\n2. Done.`), [[0, 1]],
    "one list item, words between");
  assert.deepEqual(groups(`- one\n\n  ${sh(cd(1)).replace(/\n/g, "\n  ")}\n- two\n\n  ${sh(cd(2)).replace(/\n/g, "\n  ")}`), [], "two list items: no group");
  assert.deepEqual(groups(sh(cd(1))), [], "one block: Run only");
});

test("a Run all's commands: Done, Failed, then Skipped; output split per command; Send labels them", () => {
  const run = { status: "done", exit: 1, cwd: "/w", steps: ["echo one", "false", "echo three"], stepExits: [0, 1] };
  assert.deepEqual(RC.stepsOf(run).map((s) => s.text), ["Done", "Failed (exit 1)", "Skipped"]);
  assert.deepEqual(RC.stepsOf({ ...run, status: "running", exit: null, stepExits: [0] }).map((s) => s.text), ["Done", "Running…", "Waiting"]);
  assert.deepEqual(RC.stepsOf({ ...run, status: "gone", exit: null, stepExits: [0] }).map((s) => s.text), ["Done", "Skipped", "Skipped"]);
  assert.deepEqual(RC.parseSteps("1 0\n2 1\n"), [0, 1]);
  assert.deepEqual(RC.parseSteps("2 0\n"), [], "out of order: ignored");
  const text = "\n── 1 of 3 ──\none\n\n── 2 of 3 ──\noops\n── 9 of 9 ──";
  assert.deepEqual(RC.splitOutput(text, 3), ["one", "oops\n── 9 of 9 ──", ""]);
  const msg = RC.sendMessage({ ...run, text });
  assert.match(msg, /^Output of the 3 commands/);
  assert.match(msg, /1\. Done\n\n```\n\$ echo one\none\n```/);
  assert.match(msg, /2\. Failed \(exit 1\)/);
  assert.match(msg, /3\. Skipped\n\n```\n\$ echo three\n\n```/);
  assert.match(RC.sendMessage({ status: "done", exit: 0, cwd: "/w", command: "ls", text: "a" }), /\(in \/w; Done; last 150 lines/);
});

test("a chat block finds its own runs: exact command text and lane, newest first; a Run all by its step", () => {
  const q = 'cd "/Users/j/web" && node scripts/_q.mjs "select 1"';
  const runs = [
    { id: "a", key: "E", startedAt: 300, status: "done", exit: 0, head: q, command: q },
    { id: "b", key: "E", startedAt: 500, status: "done", exit: 2, head: q, command: q + "\n" },
    { id: "c", key: "E", startedAt: 400, status: "done", exit: 0, head: q, command: q + " --x" }, // a different command
    { id: "d", key: "F", startedAt: 600, status: "done", exit: 0, head: q, command: q }, // another lane
    { id: "e", key: "E", startedAt: 200, status: "done", exit: 1, head: "echo one", steps: ["echo one", q, "echo three"], stepExits: [0, 1] },
    { id: "f", key: "E", startedAt: 100, status: "running", head: "echo one", steps: ["echo one", "echo two"], stepExits: [] },
  ];
  const m = RC.blockRuns(q + "\n", runs, "E");
  assert.deepEqual(m.map((x) => x.run.id), ["b", "a", "e"]);
  assert.deepEqual(m.map((x) => x.text), ["Failed (exit 2)", "Done", "Failed (exit 1)"]);
  assert.equal(m[2].step, 2, "the Run all's second command");
  assert.deepEqual(RC.blockRuns(q.slice(0, -2), runs, "E"), [], "a prefix is not the command");
  assert.deepEqual(RC.blockRuns("  ", runs, "E"), []);
  assert.deepEqual(RC.blockRuns(q, runs, "E", 5200).map((x) => x.run.id), ["b", "a", "e"], "within the slack of the message's time");
  assert.deepEqual(RC.blockRuns(q, runs, "E", 100000), [], "a run before the message is an earlier message's");
  assert.deepEqual(RC.blockRuns("echo three", runs, "E").map((x) => [x.run.id, x.text]), [["e", "Skipped"]]);
  assert.deepEqual(RC.blockRuns("echo one", runs, "E").map((x) => x.run.id), ["e", "f"]);
  // No command text (listed by an older main): only a one-line block equal to its first line.
  const old = [{ id: "g", key: "E", startedAt: 1, status: "done", exit: 0, head: "git status --short" }];
  assert.equal(RC.blockRuns("git status --short", old, "E").length, 1);
  assert.equal(RC.blockRuns("git status --short\ngit log -1", old, "E").length, 0, "a multi-line block never matches by first line");
});

test("the status line: Running + Stop, Done / Failed / Window closed with time and the note, Retry when it did not work", () => {
  const t = (ms) => ({ 500: "9:31 AM", 900: "9:32 AM" })[ms];
  const q = "git status --short";
  const line = (r) => RC.statusLine(RC.blockRuns(q, [{ id: "a", key: "C", startedAt: 500, command: q, ...r }], "C")[0], "C", t);
  assert.deepEqual(line({ status: "running" }), { cls: "live", label: "Running", live: true, since: 500, stop: true });
  const done = line({ status: "done", exit: 0, endedAt: 900, note: { phase: "sent", sentAt: 950 } });
  assert.deepEqual([done.label, done.told.text, !!done.retry], ["✓ Done", "9:32 AM · Sent to C", false]);
  assert.equal(line({ status: "done", exit: 0, endedAt: 900, note: { phase: "held", why: "busy" } }).told.text, "9:32 AM · Sending to C…");
  assert.equal(line({ status: "done", exit: 0, endedAt: 900, note: { phase: "dropped", why: "you sent the output" } }).told.text, "9:32 AM · Sent to C");
  const lost = line({ status: "done", exit: 2, endedAt: 900, note: { phase: "dropped", why: "not sent within 2 hours" } });
  assert.deepEqual([lost.label, lost.told.text, lost.told.cls, lost.told.title, lost.retry], ["✗ Failed", "9:32 AM · Not sent to C", "bad", "not sent within 2 hours", true]);
  assert.deepEqual([line({ status: "gone", exit: null }).label, line({ status: "gone", exit: null }).told.text], ["Window closed", "9:31 AM"], "no end time: its start");
  // A Run all: each block its own step.
  const batch = [{ id: "b", key: "C", startedAt: 500, status: "running", head: "echo one", steps: ["echo one", "echo two"], stepExits: [0] }];
  const st = (c) => RC.statusLine(RC.blockRuns(c, batch, "C")[0], "C", t);
  assert.equal(st("echo one").label, "✓ Done");
  assert.equal(st("echo two").label, "Running");
  assert.equal(RC.statusLine(RC.blockRuns("echo two", [{ ...batch[0], stepExits: [] }], "C")[0], "C", t).label, "Waiting");
  assert.equal(RC.statusLine(RC.blockRuns("echo two", [{ ...batch[0], status: "done", exit: 1, stepExits: [1] }], "C")[0], "C", t).label, "Skipped");
});

test("the note's words: nothing while it runs; Sent / Sending… / Not sent to <lane>", () => {
  assert.equal(RC.noteView({ phase: "sent" }, "B", true), null);
  assert.deepEqual(RC.noteView({ phase: "sending" }, "B"), { cls: "", text: "Sending to B…" });
  assert.deepEqual(RC.noteView({ phase: "dropped" }, "B"), { cls: "bad", text: "Not sent to B", title: "dropped" });
  assert.equal(RC.noteView(null, "B"), null);
});

test("needs an answer: a password, a y/n question after 3 s quiet, any line after 2 minutes", () => {
  const run = { status: "running" };
  assert.deepEqual(RC.askOf({ ...run, secret: true }, "[sudo] password for jg:"), { kind: "secret", heading: "Mac password" });
  assert.deepEqual(RC.askOf({ ...run, secret: true }, "Password:"), { kind: "secret", heading: "Mac password" });
  assert.deepEqual(RC.askOf({ ...run, secret: true }, "Enter passphrase for key '/x/id':"), { kind: "secret", heading: "Enter passphrase for key '/x/id':" });
  assert.equal(RC.askOf(run, "Push these migrations? [Y/n]", 1000), null, "not quiet long enough");
  assert.deepEqual(RC.askOf(run, "Applying…\nPush these migrations? [Y/n] ", 3000), { kind: "yn", heading: "Push these migrations?", yes: "y", no: "n" });
  assert.deepEqual(RC.askOf(run, "Continue (yes/no)?", 5000), { kind: "yn", heading: "Continue", yes: "yes", no: "no" });
  assert.deepEqual(RC.askOf(run, "Project name:", 4000), { kind: "other", heading: "Project name:" });
  assert.equal(RC.askOf(run, "Server password (secret):", 60000), null, "echo is on: never a plain box for a secret");
  assert.equal(RC.askOf({ ...run, answered: true }, "Enter WireGuard key:", 60000), null, "already asked hidden");
  assert.equal(RC.askOf(run, "Keep the saved token? [y/N]", 4000).kind, "yn", "yes or no is no secret");
  assert.equal(RC.askOf(run, "Building 3 of 9", 60000), null, "not a question, not 2 minutes");
  assert.equal(RC.askOf({ ...run, waiting: true }, "Building 3 of 9", 420000), null, "7 quiet minutes is not a question");
  assert.equal(RC.askOf({ ...run, waiting: true }, "", 420000), null, "nor is no output at all");
  assert.deepEqual(RC.askOf({ ...run, waiting: true }, "Project name:", 4000), { kind: "other", heading: "Project name:" });
  assert.equal(RC.askOf({ status: "done", exit: 0 }, "Done?", 9000), null);
});

test("tookText: seconds, minutes and seconds, hours and minutes", () => {
  const { tookText } = require("../src/lib/runcard");
  assert.equal(tookText(3200), "3 s");
  assert.equal(tookText(65000), "1 min 5 s");
  assert.equal(tookText(7440000), "2 h 4 min");
  assert.equal(tookText(undefined), "0 s");
});
