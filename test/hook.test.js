"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const HOOK = path.join(__dirname, "..", "hooks", "cr-hook.mjs");

function runHook(stdin, env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-hook-"));
  const file = path.join(dir, "sub", "events.jsonl");
  const started = process.hrtime.bigint();
  const r = spawnSync(process.execPath, [HOOK], { input: stdin, env: { ...process.env, CR_EVENTS_FILE: file, TMUX_PANE: "%4", ...env }, timeout: 5000 });
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  const lines = fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean) : [];
  return { r, lines, ms };
}

test("UserPromptSubmit appends one line with the spec's fields, exit 0, no output", () => {
  const prompt = "Match October's bank lines to bills. " + "x".repeat(400);
  const { r, lines, ms } = runHook(JSON.stringify({ session_id: "s1", transcript_path: "/t/s1.jsonl", cwd: "/x", hook_event_name: "UserPromptSubmit", prompt }));
  assert.equal(r.status, 0);
  assert.equal(r.stdout.length, 0);
  assert.equal(r.stderr.length, 0);
  assert.equal(lines.length, 1);
  const e = JSON.parse(lines[0]);
  assert.equal(e.pane, "%4");
  assert.equal(e.session_id, "s1");
  assert.equal(e.transcript_path, "/t/s1.jsonl");
  assert.equal(e.event, "UserPromptSubmit");
  assert.equal(e.prompt_head, prompt.slice(0, 200));
  assert.equal(e.from_peer, false);
  assert.ok(!Number.isNaN(Date.parse(e.ts)));
  for (const k of ["notification_type", "tool_name", "tool_input", "send_to", "agent_id"]) assert.ok(k in e);
  console.log(`hook wall time incl. node startup: ${ms.toFixed(0)} ms`);
});

test("peer prompt sets from_peer", () => {
  const { lines } = runHook(JSON.stringify({ hook_event_name: "UserPromptSubmit", prompt: '<cross-session-message from="Integrator">Pushed.</cross-session-message>' }));
  assert.equal(JSON.parse(lines[0]).from_peer, true);
});

test("Notification and AskUserQuestion carry their fields", () => {
  const n = runHook(JSON.stringify({ hook_event_name: "Notification", notification_type: "permission_prompt", message: "Claude needs your permission" }));
  assert.equal(JSON.parse(n.lines[0]).notification_type, "permission_prompt");
  const input = { questions: [{ question: "How?", options: [{ label: "A", description: "long desc" }] }] };
  const q = runHook(JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "AskUserQuestion", tool_input: input }));
  const e = JSON.parse(q.lines[0]);
  assert.equal(e.tool_name, "AskUserQuestion");
  assert.deepEqual(e.tool_input, input);
  assert.equal(e.prompt_head, null);
});

test("garbage stdin: exit 0, nothing written, no output", () => {
  for (const junk of ["", "not json", "{", "[1,2]", "null", Buffer.from([0xff, 0xfe, 0x00])]) {
    const { r, lines } = runHook(junk);
    assert.equal(r.status, 0);
    assert.equal(r.stdout.length, 0);
    assert.equal(r.stderr.length, 0);
    assert.equal(lines.length, 0);
  }
});

test("unwritable events path: still exit 0 and silent", () => {
  const { r } = runHook(JSON.stringify({ hook_event_name: "Stop" }), { CR_EVENTS_FILE: "/dev/null/nope/events.jsonl" });
  assert.equal(r.status, 0);
  assert.equal(r.stdout.length + r.stderr.length, 0);
});

test("PostToolUse on SendMessage logs the target only, never the body; agent_id is kept", () => {
  const { r, lines } = runHook(JSON.stringify({ hook_event_name: "PostToolUse", session_id: "s1", tool_name: "SendMessage",
    tool_input: { to: "E: Accounting [5b0b94]", message: "PRIVATE BODY", notify_when_idle: true }, tool_response: { ok: true } }));
  assert.equal(r.status, 0);
  const e = JSON.parse(lines[0]);
  assert.equal(e.event, "PostToolUse");
  assert.equal(e.send_to, "E: Accounting [5b0b94]");
  assert.equal(e.tool_input, null);
  assert.ok(!lines[0].includes("PRIVATE BODY"));
  const sub = JSON.parse(runHook(JSON.stringify({ hook_event_name: "PostToolUse", tool_name: "Write", agent_id: "a1", tool_input: { content: "SECRET" } })).lines[0]);
  assert.equal(sub.agent_id, "a1");
  assert.equal(sub.send_to, null);
  assert.ok(!JSON.stringify(sub).includes("SECRET"));
});

test("StopFailure keeps `error` and a plan-limit yes/no, never the notice text", () => {
  const ev = (msg) => JSON.parse(runHook(JSON.stringify({ hook_event_name: "StopFailure", session_id: "s1", error: "rate_limit", last_assistant_message: msg })).lines[0]);
  const plan = ev("You've hit your session limit · resets 11:13pm (America/Chicago)");
  assert.equal(plan.extra.error, "rate_limit");
  assert.equal(plan.plan_limit, true);
  assert.ok(!JSON.stringify(plan).includes("11:13"), "the notice text is not stored");
  assert.equal(ev("API Error: Server is temporarily limiting requests (not your usage limit) · per-minute").plan_limit, false);
});

test("StopFailure: a too-old Claude Code keeps only the version it names, never the text", () => {
  const ev = (msg) => JSON.parse(runHook(JSON.stringify({ hook_event_name: "StopFailure", session_id: "s1", error: "invalid_request", last_assistant_message: msg })).lines[0]);
  const old = ev('API Error: 400 {"error":{"type":"invalid_request_error","error_code":"claude_code_version_too_old","message":"Please update to 2.1.330 or later"}}');
  assert.equal(old.too_old, "2.1.330");
  assert.ok(!JSON.stringify(old).includes("Please update"));
  assert.equal(ev("API Error: 400 claude_code_version_too_old").too_old, true);
  assert.equal(ev("API Error: 500 server error").too_old, undefined);
});

test("Stop keeps which sign-off the reply ended on, never the reply", () => {
  const ev = (msg) => JSON.parse(runHook(JSON.stringify({ hook_event_name: "Stop", session_id: "s1", last_assistant_message: msg })).lines[0]);
  assert.equal(ev("Done: made-up work.\n\nReady to compact.").signoff, "compact");
  assert.equal(ev("Summary line.\nReady to switch.").signoff, "switch");
  assert.equal(ev("Note written.\n\nReady to clear.").signoff, "clear");
  assert.equal(ev("Not ready: a builder is mid-edit.").signoff, "not_ready");
  const plain = ev("Here is the secret-ish answer 4417.");
  assert.equal(plain.signoff, null);
  assert.ok(!JSON.stringify(plain).includes("4417"), "the reply text is not stored");
  assert.equal("signoff" in JSON.parse(runHook(JSON.stringify({ hook_event_name: "Stop", session_id: "s1" })).lines[0]), false);
});
