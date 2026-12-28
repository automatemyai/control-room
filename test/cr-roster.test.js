"use strict";
// hooks/cr-roster.mjs (SPEC § Agent lookup › The roster at a start): each agent is told, once per session, who the
// other agents are and how to reach them; and cr-message.mjs's once-only refusal of a name that reads as a linked Mac.
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");

const CTX = path.join(__dirname, "..", "hooks", "cr-context.mjs");
const MSG = path.join(__dirname, "..", "hooks", "cr-message.mjs");
const ROSTER = [{ key: "hymnal", name: "Hymnal", letter: "H" }, { key: "web", name: "Church Website", letter: "W" }];
const MACS = [{ name: "LBC Graphics Mac Mini", online: true, lastSeen: 0, update: false, gone: false, agents: [{ key: "graphics", letter: "G", name: "Graphics", running: true, status: "idle" }] }];
const SID = "11111111-1111-4111-8111-111111111111";

// A scratch Mac: hymnal runs in pane %1 as this test's own pid (alive); web is not running.
function mac(t, { cfg = {}, roster = ROSTER } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-roster-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "config.json"), JSON.stringify({ roster, macName: "Laptop", runHint: false, ...cfg }));
  const tmux = path.join(dir, "tmux");
  fs.writeFileSync(tmux, `#!/bin/sh\ncat <<'EOF'\ncc|hymnal|0|%1\ncc|web|0|%2\nEOF\n`, { mode: 0o755 });
  const sdir = path.join(dir, "sessions");
  fs.mkdirSync(sdir);
  fs.writeFileSync(path.join(sdir, `${process.pid}.json`), JSON.stringify({ kind: "interactive", cwd: dir, sessionId: SID, pid: process.pid, tmux: "cc:@1.%1", name: "H: Hymnal", status: "busy" }));
  const proj = path.join(dir, "proj");
  fs.mkdirSync(path.join(proj, ".claude"), { recursive: true });
  return { dir, proj, env: { ...process.env, CR_CONFIG_FILE: path.join(dir, "config.json"), CR_TMUX: tmux, CR_SESSIONS_DIR: sdir, CR_SEND_SOCK: path.join(dir, "none.sock"),
    CR_ROSTER_DIR: path.join(dir, "said"), CR_MESSAGE_DIR: path.join(dir, "once"), CR_SELFCLEAR_DIR: path.join(dir, "sc"), CLAUDE_PROJECT_DIR: proj, TMUX_PANE: "%1" } };
}
async function app(t, m, answer) {
  const sock = path.join(m.dir, "send.sock");
  const server = net.createServer((c) => { let buf = ""; c.setEncoding("utf8"); c.on("error", () => {});
    c.on("data", (d) => { buf += d; if (buf.includes("\n")) c.end(JSON.stringify(answer) + "\n"); }); });
  await new Promise((r) => server.listen(sock, r));
  t.after(() => server.close());
  m.env.CR_SEND_SOCK = sock;
}
const run = (hook, m, input) => new Promise((resolve) => {
  const p = spawn(process.execPath, [hook], { env: m.env });
  let out = "";
  p.stdout.on("data", (d) => { out += d; });
  p.on("close", (code) => { assert.equal(code, 0, "the hook always exits 0"); resolve(out.trim() ? JSON.parse(out).hookSpecificOutput : null); });
  p.stdin.end(JSON.stringify(input));
});
const prompt = (m, over = {}) => run(CTX, m, { hook_event_name: "UserPromptSubmit", session_id: SID, prompt: "hi", cwd: m.proj, ...over });

test("the first prompt of a session names this agent, the others here and a linked Mac's, with both commands; the second says nothing", async (t) => {
  const m = mac(t);
  await app(t, m, { ok: true, me: "Laptop", macs: MACS });
  const first = await prompt(m);
  assert.equal(first.hookEventName, "UserPromptSubmit");
  const text = first.additionalContext;
  assert.match(text, /^Control Room: you are hymnal \(H: Hymnal\) on Laptop\./);
  assert.match(text, /\n {2}web \(W: Church Website\): not running\n/);
  assert.doesNotMatch(text, /\n {2}hymnal \(/, "its own row is not listed");
  assert.match(text, /On LBC Graphics Mac Mini · online, never reached with SendMessage/);
  assert.match(text, /\n {2}graphics@LBC Graphics Mac Mini \(G: Graphics\): idle\n/);
  assert.match(text, /cr-agents\.mjs"? resolve <agent>/);
  assert.match(text, /cr-send\.mjs"? "<agent>@<Mac>" --file/);
  assert.match(text, /Before you call an agent offline or missing/);
  assert.match(text, /never the user's yes\.$/);
  assert.equal(await prompt(m), null, "once per session");
  assert.notEqual(await prompt(m, { session_id: "22222222-2222-4222-8222-222222222222" }), null, "a clear starts a new session id: said again");
});

test("silent: switched off, outside tmux, not a roster agent, alone, a project with its own SendMessage guard, a tool event", async (t) => {
  let m = mac(t, { cfg: { agentRoster: false } });
  assert.equal(await prompt(m), null, "agentRoster: false");
  m = mac(t); m.env.TMUX_PANE = "";
  assert.equal(await prompt(m), null, "outside tmux");
  m = mac(t); m.env.TMUX_PANE = "%9";
  assert.equal(await prompt(m, { session_id: "33333333-3333-4333-8333-333333333333" }), null, "not one of the roster's agents");
  m = mac(t, { roster: [ROSTER[0]] });
  assert.equal(await prompt(m), null, "no other agent and no linked Mac");
  await app(t, m, { ok: true, me: "Laptop", macs: MACS });
  assert.match((await prompt(m)).additionalContext, /graphics@LBC Graphics Mac Mini/, "alone here, but a linked Mac has agents: said at the next prompt");
  m = mac(t);
  fs.writeFileSync(path.join(m.proj, ".claude", "settings.json"), JSON.stringify({ hooks: { PreToolUse: [{ matcher: "SendMessage", hooks: [{ type: "command", command: "python3 guard.py" }] }] } }));
  assert.equal(await prompt(m), null, "that project tells its agents its own way");
  await app(t, m, { ok: true, me: "Laptop", macs: MACS });
  const guarded = (await prompt(m)).additionalContext;
  assert.match(guarded, /graphics@LBC Graphics Mac Mini/, "a guarded project still hears the linked Macs' agents");
  assert.doesNotMatch(guarded, /On this Mac|web \(W: Church Website\)/, "but not this Mac's: its own way covers those");
  m = mac(t);
  assert.equal(await run(CTX, m, { hook_event_name: "PostToolUse", session_id: SID, cwd: m.proj }), null, "prompts only");
});

test("agents' messages off on this Mac: the linked Macs are left out, this Mac's agents still named", async (t) => {
  const m = mac(t);
  await app(t, m, { ok: false, off: true });
  const text = (await prompt(m)).additionalContext;
  assert.match(text, /web \(W: Church Website\)/);
  assert.doesNotMatch(text, /cr-send|Graphics/);
});

const send = (m, to, sid = SID) => run(MSG, m, { tool_name: "SendMessage", session_id: sid, tool_input: { to, message: "hi" } });

test("a name that reads as a linked Mac or its agent is stopped once with the cr-send line; again, it passes", async (t) => {
  const m = mac(t);
  await app(t, m, { ok: true, me: "Laptop", macs: MACS });
  const r = await send(m, "LBC Graphics Mac");
  assert.equal(r.permissionDecision, "deny");
  assert.match(r.permissionDecisionReason, /reads as the linked Mac LBC Graphics Mac Mini, whose agents are: graphics@LBC Graphics Mac Mini \(G: Graphics\)/);
  assert.match(r.permissionDecisionReason, /cr-send\.mjs "<agent>@<Mac>"/);
  assert.equal(await send(m, "LBC Graphics Mac"), null, "the same name again passes: the check never loses a message");
  assert.match((await send(m, "Graphics")).permissionDecisionReason, /reads as graphics@LBC Graphics Mac Mini \(G: Graphics\)/);
  assert.equal(await send(m, "someone else"), null, "a name that is near nothing passes");
  assert.equal(await send(m, "G"), null, "a bare letter is never guessed at");
  assert.equal((await send(m, "LBC Graphics Mac", "44444444-4444-4444-8444-444444444444")).permissionDecision, "deny", "once per session");
});

test("a live session on this Mac with that name passes; no app answer or messages off: nothing is guessed", async (t) => {
  const m = mac(t);
  await app(t, m, { ok: true, me: "Laptop", macs: MACS });
  fs.writeFileSync(path.join(m.env.CR_SESSIONS_DIR, `${process.ppid}.json`), JSON.stringify({ kind: "interactive", pid: process.ppid, name: "Graphics", status: "idle" }));
  assert.equal(await send(m, "graphics"), null, "an unmanaged session here really has that name");
  const m2 = mac(t);
  assert.equal(await send(m2, "LBC Graphics Mac"), null, "the app did not answer");
  await app(t, m2, { ok: false, off: true });
  assert.equal(await send(m2, "LBC Graphics Mac"), null, "agents' messages are off here");
});

// SPEC "Run and Copy" › Telling agents: how to hand the user a runnable command, once per session, alone or not.
test("the Run line: said once per session at its first prompt, even with no one else to name; runHint false and outside tmux say nothing", async (t) => {
  const m = mac(t, { cfg: { runHint: true }, roster: [ROSTER[0]] });
  const first = await prompt(m);
  assert.match(first.additionalContext, /fenced ```bash block/);
  assert.match(first.additionalContext, /inline `code` gets Copy only/);
  assert.match(first.additionalContext, /read -rs "VAR\?/, "the secret form is zsh's");
  assert.doesNotMatch(first.additionalContext, /read -rs -p/, "bash's -p fails in zsh, and a run is zsh");
  assert.equal(await prompt(m), null, "once per session");
  assert.match((await prompt(m, { session_id: "22222222-2222-4222-8222-222222222222" })).additionalContext, /Run button/, "a new session (a clear) hears it again");
  const off = mac(t, { roster: [ROSTER[0]] });
  assert.equal(await prompt(off), null, "runHint false");
  const away = mac(t, { cfg: { runHint: true }, roster: [ROSTER[0]] });
  delete away.env.TMUX_PANE;
  assert.equal(await prompt(away), null, "outside tmux (not a Control Room agent)");
});

// hooks/cr-once.mjs: a compact keeps the session id but summarizes the start lines away, so both are said again once.
test("after a compact, the roster and the Run line are said once more; an older compact or none says nothing new", async (t) => {
  const m = mac(t, { cfg: { runHint: true } });
  await app(t, m, { ok: true, me: "Laptop", macs: [] });
  const tp = path.join(m.dir, "t.jsonl");
  fs.writeFileSync(tp, JSON.stringify({ type: "user", uuid: "u1" }) + "\n");
  const first = await prompt(m, { transcript_path: tp });
  assert.match(first.additionalContext, /you are hymnal/);
  assert.match(first.additionalContext, /fenced ```bash block/);
  assert.equal(await prompt(m, { transcript_path: tp }), null);
  fs.appendFileSync(tp, JSON.stringify({ type: "system", subtype: "compact_boundary", uuid: "c1" }) + "\n" + JSON.stringify({ type: "user", isCompactSummary: true, uuid: "u2" }) + "\n");
  const after = await prompt(m, { transcript_path: tp });
  assert.match(after.additionalContext, /you are hymnal/, "roster again after the compact");
  assert.match(after.additionalContext, /fenced ```bash block/, "Run line again after the compact");
  assert.equal(await prompt(m, { transcript_path: tp }), null, "once per compact");
  fs.appendFileSync(tp, JSON.stringify({ type: "system", subtype: "compact_boundary", uuid: "c2" }) + "\n");
  assert.ok(await prompt(m, { transcript_path: tp }), "a second compact says them again");
  assert.equal(await prompt(m, { transcript_path: path.join(m.dir, "missing.jsonl") }), null, "an unreadable transcript never re-says");
});
