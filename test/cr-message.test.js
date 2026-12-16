"use strict";
// hooks/cr-message.mjs (SPEC § Agent lookup › The SendMessage check): a send to a roster agent by anything but its live
// session's name is refused with the name to use; a project with its own SendMessage guard is left alone.
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const HOOK = path.join(__dirname, "..", "hooks", "cr-message.mjs");
const ROSTER = [{ key: "hymnal", name: "Hymnal", letter: "H" }, { key: "web", name: "Church Website", letter: "W" }, { key: "keeper", name: "Keeper" }];
const PANES = ["cc|hymnal|0|%1", "cc|web|0|%2", "cc|keeper|0|%3"];

// A scratch Mac as in cr-agents.test.js; hymnal runs as "H: Hymnal" (this test's own pid, so alive).
function mac({ panes = PANES, cfg = {}, project = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-message-"));
  fs.writeFileSync(path.join(dir, "config.json"), JSON.stringify({ roster: ROSTER, macName: "Desk", ...cfg }));
  const tmux = path.join(dir, "tmux");
  fs.writeFileSync(tmux, `#!/bin/sh\ncat <<'EOF'\n${panes.join("\n")}\nEOF\n`, { mode: 0o755 });
  const sdir = path.join(dir, "sessions");
  fs.mkdirSync(sdir);
  fs.writeFileSync(path.join(sdir, `${process.pid}.json`), JSON.stringify({ kind: "interactive", cwd: dir, sessionId: "11111111-1111-4111-8111-111111111111", pid: process.pid, tmux: "cc:@1.%1", name: "H: Hymnal", status: "idle" }));
  const proj = path.join(dir, "proj");
  fs.mkdirSync(path.join(proj, ".claude"), { recursive: true });
  if (project) fs.writeFileSync(path.join(proj, ".claude", project.file), JSON.stringify(project.body));
  return { env: { ...process.env, CR_CONFIG_FILE: path.join(dir, "config.json"), CR_TMUX: tmux, CR_SESSIONS_DIR: sdir, CLAUDE_PROJECT_DIR: proj } };
}
function send(m, to, tool = "SendMessage") {
  const r = spawnSync(process.execPath, [HOOK], { env: m.env, input: JSON.stringify({ tool_name: tool, tool_input: { to, message: "hi" } }), timeout: 10000 });
  assert.equal(r.status, 0, "the hook always exits 0");
  const out = r.stdout.toString().trim();
  return out ? JSON.parse(out).hookSpecificOutput : null;
}

test("the live session's name passes, with or without a [ref] or this Mac's name", () => {
  const m = mac();
  for (const to of ["H: Hymnal", "h: hymnal", "H: Hymnal [7903ed]", "H: Hymnal@Desk"]) assert.equal(send(m, to), null, to);
});

test("a key, letter or name of a running agent is refused with the session name to send to", () => {
  const m = mac();
  for (const to of ["hymnal", "H", "Hymnal", "hymnal@desk"]) {
    const v = send(m, to);
    assert.equal(v.hookEventName, "PreToolUse");
    assert.equal(v.permissionDecision, "deny", to);
    assert.match(v.permissionDecisionReason, /^Control Room: ".+" is not the name of a running session\. hymnal: send to "H: Hymnal" · tmux cc:@1\.%1/, to);
  }
});

test("an agent that is not running is refused: the message would reach no one", () => {
  const v = send(mac(), "web");
  assert.equal(v.permissionDecision, "deny");
  assert.match(v.permissionDecisionReason, /web \(W: Church Website\): not running on this Mac/);
});

test("another Mac's agent is refused; a name the roster does not hold passes; part of a name is no match", () => {
  const m = mac();
  assert.match(send(m, "hymnal@Laptop").permissionDecisionReason, /hymnal is on Laptop, not this Mac \(Desk\)\. SendMessage reaches this Mac only: another Mac's agent takes hooks\/cr-send\.mjs "hymnal@Laptop", where the user turned that on\./);
  for (const to of ["some-peer", "hym", "e", "*"]) assert.equal(send(m, to), null, to);
  assert.equal(send(m, "hymnal", "Bash"), null, "another tool is not checked");
});

test("a project with its own SendMessage guard: no check, in settings.json or settings.local.json", () => {
  for (const file of ["settings.json", "settings.local.json"]) {
    const guard = { hooks: { PreToolUse: [{ matcher: "SendMessage|Agent", hooks: [{ type: "command", command: "python3 guard-peer-message.py" }] }] } };
    assert.equal(send(mac({ project: { file, body: guard } }), "hymnal"), null, file);
  }
  const ours = { hooks: { PreToolUse: [{ matcher: "SendMessage", hooks: [{ type: "command", command: "node /x/hooks/cr-message.mjs" }] }] } };
  assert.equal(send(mac({ project: { file: "settings.json", body: ours } }), "hymnal").permissionDecision, "deny", "our own hook there is not a guard");
});

test("any error allows the send: an unreadable settings file, bad input", () => {
  const m = mac();
  fs.writeFileSync(m.env.CR_CONFIG_FILE, "{");
  assert.equal(send(m, "hymnal"), null);
  const r = spawnSync(process.execPath, [HOOK], { env: mac().env, input: "not json", timeout: 10000 });
  assert.equal(r.status, 0);
  assert.equal(r.stdout.toString(), "");
});

// The two message checks moved from the desk Mac's project guard (2026-12-16): its eleven cases, kept as they were.
function say(m, to, message) {
  const ti = message === undefined ? { to } : { to, message };
  const r = spawnSync(process.execPath, [HOOK], { env: m.env, input: JSON.stringify({ tool_name: "SendMessage", tool_input: ti }), timeout: 10000 });
  assert.equal(r.status, 0);
  const out = r.stdout.toString().trim();
  return out ? JSON.parse(out).hookSpecificOutput : null;
}
test("asking a peer who it is is refused with the lookup lines; quoting it passes", () => {
  const m = mac();
  for (const msg of ["who are you?", "Before I reply -- which lane are you", "are you lane d, or C?", "identify yourself please", "which agent are you"]) {
    const v = say(m, "some-peer", msg);
    assert.equal(v && v.permissionDecision, "deny", msg);
    assert.match(v.permissionDecisionReason, /^Control Room: this message asks a peer who it is .*cr-agents\.mjs" resolve <agent>.*cr-agents\.mjs" who/, msg);
  }
  for (const msg of ["who are you sending the ledger note to", "New hook:\n> who are you?\nis now blocked.", "The phrase `who are you?` now blocks.",
    "Example:\n```\nwho are you?\n```\ndone", "Your two register lines are still open at 17d.", undefined]) assert.equal(say(m, "some-peer", msg), null, String(msg));
});
test("an HTML-escaped recipient is refused: it would reach no one", () => {
  const v = say(mac(), "opus &amp; sonnet", "hello");
  assert.equal(v.permissionDecision, "deny");
  assert.match(v.permissionDecisionReason, /HTML-escaped \(opus &amp; sonnet\)/);
  assert.equal(say(mac(), "opus & sonnet", "hello"), null);
});
