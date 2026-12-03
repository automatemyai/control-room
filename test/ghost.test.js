"use strict";
// cr-ghost.mjs (SPEC § Hook signals › Ghost tasks): a background task the conversation never started is named once.
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const HOOK = path.join(__dirname, "..", "hooks", "cr-ghost.mjs");

function setup(transcriptText) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-ghost-"));
  const transcript = path.join(dir, "t.jsonl");
  fs.writeFileSync(transcript, transcriptText);
  return { dir, transcript, told: path.join(dir, "sub", "told.json") };
}
function run(t, input) {
  const r = spawnSync(process.execPath, [HOOK], { input: typeof input === "string" ? input : JSON.stringify(input), env: { ...process.env, CR_GHOST_FILE: t.told }, timeout: 5000 });
  return { status: r.status, out: r.stdout.toString(), err: r.stderr.toString() };
}
const task = (id, extra = {}) => ({ id, type: "shell", status: "running", description: "hold ledgerly browser", command: "secret cmd", ...extra });
const stop = (t, tasks, extra = {}) => ({ session_id: "s1", transcript_path: t.transcript, hook_event_name: "Stop", stop_hook_active: false, background_tasks: tasks, last_assistant_message: "Done.", ...extra });

test("a task the transcript never saw is blocked once, with TaskStop and its id; never its command", () => {
  const t = setup('{"x":"Command running in background with ID: bown1"}\n');
  const a = run(t, stop(t, [task("bghost1"), task("bown1")]));
  assert.equal(a.status, 0);
  const j = JSON.parse(a.out);
  assert.equal(j.decision, "block");
  assert.match(j.reason, /TaskStop \(task_id bghost1\)/);
  assert.match(j.reason, /hold ledgerly browser/);
  assert.doesNotMatch(j.reason, /bown1|secret cmd/);
  const b = run(t, stop(t, [task("bghost1")]));
  assert.equal(b.out, "", "told once per session");
  const c = run(t, stop(t, [task("bghost1")], { session_id: "s2" }));
  assert.match(JSON.parse(c.out).reason, /bghost1/, "a new session (after another clear) is told again");
});

test("no block: own task, stop_hook_active, sign-off, subagent, finished task, no transcript, no tasks", () => {
  const t = setup('{"x":"ID: bown1"}\n');
  for (const input of [
    stop(t, [task("bown1")]),
    stop(t, [task("bg1")], { stop_hook_active: true }),
    stop(t, [task("bg1")], { last_assistant_message: "Done.\n\nReady to clear." }),
    stop(t, [task("bg1")], { last_assistant_message: "Done.\n\nReady to clear" }), // the app's rule (lib/turns.js): no period
    stop(t, [task("bg1")], { last_assistant_message: "Done.\n\nReady to compact.." }),
    stop(t, [task("bg1")], { last_assistant_message: "Done.\n\nReady to switch." }),
    stop(t, [task("bg1")], { agent_id: "a1" }),
    stop(t, [task("bg1", { status: "completed" })]),
    stop(t, [task("s3p45by7q", { type: "monitor_ws" })]),
    stop(t, [task("s3p45by7q", { type: undefined, task_type: "monitor_ws" })]),
    stop(t, [task("s3p45by7q", { type: "monitor", description: "live updates for artifact https://claude.ai/artifact/X (auto-armed on publish)" })]),
    stop(t, [task("bg1")], { transcript_path: path.join(t.dir, "missing.jsonl") }),
    stop(t, []),
    { ...stop(t, [task("bg1")]), hook_event_name: "SubagentStop" },
  ]) {
    const r = run(t, input);
    assert.equal(r.status, 0);
    assert.equal(r.out, "", JSON.stringify(input).slice(0, 120));
  }
});

test("a 'Not ready:' reply ending on a sign-off line is no sign-off (lib/turns.js): the ghost is named", () => {
  const t = setup('{"x":"ID: bown1"}\n');
  const r = run(t, stop(t, [task("bg1")], { last_assistant_message: "Not ready: notes unsaved\n\nReady to clear." }));
  assert.match(JSON.parse(r.out).reason, /bg1/);
});

test("garbage stdin: exit 0, silent", () => {
  const t = setup("");
  for (const junk of ["", "nope", "[1]", "null", "{}"]) {
    const r = run(t, junk);
    assert.equal(r.status, 0);
    assert.equal(r.out, "");
    assert.equal(r.err, "");
  }
});

test("a told file that cannot be written: no block (never a repeat loop)", () => {
  const t = setup("");
  fs.writeFileSync(path.join(t.dir, "sub"), "a file, not a dir");
  const r = run(t, stop(t, [task("bg9")]));
  assert.equal(r.status, 0);
  assert.equal(r.out, "");
});

test("the told file is changed under a lock: a held lock means no block (never a lost entry), a stale one is taken over", () => {
  const t = setup("");
  fs.mkdirSync(path.dirname(t.told), { recursive: true });
  fs.writeFileSync(`${t.told}.lock`, "");
  const held = run(t, stop(t, [task("bg7")]));
  assert.equal(held.status, 0);
  assert.equal(held.out, "", "another hook holds the lock: wait, then skip this turn");
  assert.equal(fs.existsSync(t.told), false, "nothing written without the lock");
  const old = new Date(Date.now() - 60000);
  fs.utimesSync(`${t.told}.lock`, old, old);
  const stale = run(t, stop(t, [task("bg7")]));
  assert.match(JSON.parse(stale.out).reason, /bg7/, "a crashed hook's lock is taken over");
  assert.equal(fs.existsSync(`${t.told}.lock`), false, "lock released");
});

test("lanes ending turns together each keep their told entry", async () => {
  const t = setup("");
  const { spawn } = require("node:child_process");
  const one = (sid) => new Promise((res) => {
    const c = spawn(process.execPath, [HOOK], { env: { ...process.env, CR_GHOST_FILE: t.told } });
    c.on("close", res);
    c.stdin.end(JSON.stringify(stop(t, [task("bg1")], { session_id: sid })));
  });
  const sids = Array.from({ length: 8 }, (_, i) => `s${i}`);
  await Promise.all(sids.map(one));
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(t.told, "utf8"))).sort(), sids);
});

test("the transcript is read only when a running task is left to check (his yes 7:34 AM CST 2026-11-21)", async () => {
  const { ghostsOf } = await import("../hooks/cr-ghost.mjs");
  let reads = 0;
  const read = () => { reads++; return "…bg1…"; };
  const base = { session_id: "s1", hook_event_name: "Stop", stop_hook_active: false, last_assistant_message: "Done." };
  assert.deepEqual(ghostsOf({ ...base, background_tasks: [] }, read), []);
  assert.deepEqual(ghostsOf({ ...base, background_tasks: [{ id: "bg9", status: "completed" }] }, read), []);
  assert.equal(reads, 0, "no running task: never read");
  assert.deepEqual(ghostsOf({ ...base, background_tasks: [{ id: "bg1", status: "running" }] }, read), []);
  assert.equal(reads, 1);
  assert.deepEqual(ghostsOf({ ...base, background_tasks: [{ id: "bg2", status: "running" }] }, read).map((g) => g.id), ["bg2"]);
  assert.deepEqual(ghostsOf({ ...base, background_tasks: [{ id: "bg2", status: "running" }] }, () => null), [], "unreadable: never guess");
});
