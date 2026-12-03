"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const net = require("node:net");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { permitCard, permitChoices, permitDecision, DENY_MESSAGE, denyMessage } = require("../src/lib/permit");
const { startPermit } = require("../src/main/permit");

const HOOK = path.join(__dirname, "..", "hooks", "cr-permit.mjs");
// The measured payload shape (SPEC § Prompts from the hook, 2.1.322).
const BASH = {
  session_id: "s-a", permission_mode: "default", tool_name: "Bash",
  tool_input: { command: "ls /tmp/x\necho hi", description: "List the folder" },
  permission_suggestions: [
    { type: "addDirectories", directories: ["/tmp/x"], destination: "session" },
    { type: "setMode", mode: "acceptEdits", destination: "session" },
  ],
};
const sockDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "crp-"));

test("Bash card: verb, description, command; choices in Claude Code's order with what stop-asking covers", () => {
  const c = permitCard("x1", BASH);
  assert.equal(c.kind, "permission"); assert.equal(c.fp, "hook:x1"); assert.equal(c.answerable, true);
  assert.equal(c.view.verb, "run a command"); assert.equal(c.view.desc, "List the folder");
  assert.deepEqual(c.view.code, ["ls /tmp/x", "echo hi"]);
  assert.deepEqual(c.view.choices.map((x) => [x.role, x.text]), [["allow", "Allow"], ["always", "Allow and stop asking"], ["deny", "Deny"], ["more", "Switch to auto mode"]]);
  assert.equal(c.view.choices[1].scope, "access to /tmp/x · this session");
  assert.ok(!JSON.stringify(c).includes("behavior"), "decisions stay in main");
});

test("accept edits is offered for file tools only; Edit view shows -/+ lines", () => {
  const edit = { ...BASH, tool_name: "Edit", tool_input: { file_path: "/r/a.js", old_string: "x", new_string: "y\nz" }, permission_suggestions: [{ type: "setMode", mode: "acceptEdits", destination: "session" }] };
  const c = permitCard("e", edit);
  assert.equal(c.view.verb, "edit a.js"); assert.deepEqual(c.view.code, ["- x", "+ y", "+ z"]);
  assert.ok(c.view.choices.some((x) => x.text === "Allow all edits"));
  assert.ok(!permitChoices(BASH).some((x) => x.text === "Allow all edits"));
});

test("decisions: allow, the suggestion as updatedPermissions, deny interrupts with his words, auto mode", () => {
  assert.deepEqual(permitDecision(BASH, 1), { behavior: "allow" });
  assert.deepEqual(permitDecision(BASH, 2), { behavior: "allow", updatedPermissions: [BASH.permission_suggestions[0]] });
  assert.deepEqual(permitDecision(BASH, 3), { behavior: "deny", message: DENY_MESSAGE, interrupt: true });
  assert.equal(DENY_MESSAGE, "The user declined this in Control Room.");
  assert.equal(permitDecision(BASH, 3, "Sam").message, denyMessage("Sam"));
  assert.equal(denyMessage("Sam"), "Sam declined this in Control Room.");
  assert.deepEqual(permitDecision(BASH, 4).updatedPermissions, [{ type: "setMode", mode: "auto", destination: "session" }]);
  assert.equal(permitDecision(BASH, 9), null);
});

test("two rule suggestions get two numbered buttons; other tools show short JSON", () => {
  const p = { ...BASH, tool_name: "mcp__x__y", tool_input: { a: 1 }, permission_mode: "auto", permission_suggestions: [
    { type: "addRules", rules: [{ toolName: "mcp__x__y" }], behavior: "allow", destination: "localSettings" },
    { type: "addRules", rules: [{ toolName: "Bash", ruleContent: "node *" }], behavior: "allow", destination: "userSettings" }] };
  const c = permitChoices(p);
  assert.deepEqual(c.map((x) => x.text), ["Allow", "Allow and stop asking (1)", "Allow and stop asking (2)", "Deny"]);
  assert.equal(c[2].scope, "Bash(node *) · everywhere");
  assert.equal(permitCard("o", p).view.verb, "use mcp__x__y");
});

function connect(sock, req) {
  return new Promise((resolve) => {
    const s = net.createConnection(sock); let buf = "";
    s.setEncoding("utf8");
    s.on("connect", () => s.write(JSON.stringify(req) + "\n"));
    s.on("data", (c) => { buf += c; });
    s.on("close", () => resolve({ s, lines: buf.split("\n").filter(Boolean).map((l) => JSON.parse(l)) }));
    s.on("error", () => {});
    s._buf = () => buf;
  });
}
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

test("server: unknown session closes at once; a lane's request becomes its card; his click answers once", async () => {
  const dir = sockDir(), sock = path.join(dir, "cr", "permit.sock"), changes = [];
  const p = startPermit({ sockPath: sock, laneOf: (sid) => (sid === "s-a" ? "A" : null), changed: (k) => changes.push(k) });
  await tick();
  assert.equal(fs.statSync(path.dirname(sock)).mode & 0o777, 0o700);
  const stranger = await connect(sock, { ...BASH, session_id: "test" });
  assert.deepEqual(stranger.lines, []);
  assert.equal(p.cardOf("A"), null);

  const done = connect(sock, BASH);
  await tick();
  const card = p.cardOf("A");
  assert.ok(card && /^hook:/.test(card.fp));
  assert.throws(() => p.answer("B", card.fp, 1), /prompt changed/);
  assert.deepEqual(p.answer("A", card.fp, 2), { moved: true, declined: false });
  assert.throws(() => p.answer("A", card.fp, 1), /prompt changed/);
  const { lines } = await done;
  assert.deepEqual(lines[0], { held: true });
  assert.deepEqual(lines[1].hookSpecificOutput.decision, { behavior: "allow", updatedPermissions: [BASH.permission_suggestions[0]] });
  assert.equal(p.cardOf("A"), null);
  assert.ok(changes.includes("A"));
  p.close();
});

test("server: the connection closing (answered in the terminal) drops the card; a click then is refused", async () => {
  const dir = sockDir(), sock = path.join(dir, "permit.sock");
  const p = startPermit({ sockPath: sock, laneOf: () => "A", changed: () => {} });
  await tick();
  const s = net.createConnection(sock); s.on("error", () => {});
  s.on("connect", () => s.write(JSON.stringify(BASH) + "\n"));
  await tick(60);
  const fp = p.cardOf("A").fp;
  s.destroy();
  await tick(60);
  assert.equal(p.cardOf("A"), null);
  assert.throws(() => p.answer("A", fp, 1), /prompt changed/);
  p.close();
});

function runHook(stdin, env) {
  return new Promise((resolve) => {
    const started = Date.now();
    const c = spawn(process.execPath, [HOOK], { env: { ...process.env, ...env } });
    let out = "", err = "";
    c.stdout.on("data", (d) => { out += d; }); c.stderr.on("data", (d) => { err += d; });
    c.on("exit", (code) => resolve({ code, out, err, ms: Date.now() - started }));
    c.stdin.end(stdin);
  });
}

test("hook: no app → exit 0, no output, fast", async () => {
  const r = await runHook(JSON.stringify(BASH), { CR_PERMIT_SOCK: path.join(sockDir(), "none.sock") });
  assert.equal(r.code, 0); assert.equal(r.out, ""); assert.equal(r.err, "");
  assert.ok(r.ms < 1500, `took ${r.ms} ms`);
});

test("hook: AskUserQuestion and bad input exit at once without connecting", async () => {
  let hits = 0;
  const sock = path.join(sockDir(), "p.sock");
  const srv = net.createServer(() => { hits++; }).listen(sock);
  await tick();
  for (const input of [JSON.stringify({ ...BASH, tool_name: "AskUserQuestion" }), JSON.stringify({ ...BASH, tool_name: "ExitPlanMode" }), "not json"]) {
    const r = await runHook(input, { CR_PERMIT_SOCK: sock });
    assert.equal(r.code, 0); assert.equal(r.out, "");
  }
  assert.equal(hits, 0);
  srv.close();
});

test("hook: a server that never says held → exit 0, no output, within ~1 s", async () => {
  const sock = path.join(sockDir(), "p.sock");
  const srv = net.createServer(() => {}).listen(sock);
  await tick();
  const r = await runHook(JSON.stringify(BASH), { CR_PERMIT_SOCK: sock });
  assert.equal(r.code, 0); assert.equal(r.out, "");
  assert.ok(r.ms >= 900 && r.ms < 2500, `took ${r.ms} ms`);
  srv.close();
});

test("hook end to end with the real server: held, his click → hookSpecificOutput on stdout; tool input sent intact", async () => {
  const sock = path.join(sockDir(), "p.sock");
  const p = startPermit({ sockPath: sock, laneOf: () => "A", changed: () => {} });
  await tick();
  const run = runHook(JSON.stringify(BASH), { CR_PERMIT_SOCK: sock, TMUX_PANE: "%9" });
  let card = null;
  for (let i = 0; i < 100 && !card; i++) { await tick(30); card = p.cardOf("A"); }
  assert.ok(card, "card drawn");
  const held = [...p._held.values()][0].req;
  assert.equal(held.pane, "%9"); assert.deepEqual(held.tool_input, BASH.tool_input);
  await tick(1200); // past the hello window: a held hook keeps waiting
  p.answer("A", card.fp, 3);
  const r = await run;
  assert.equal(r.code, 0);
  assert.deepEqual(JSON.parse(r.out), { hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "deny", message: DENY_MESSAGE, interrupt: true } } });
  p.close();
});

test("hook: the app going away while held → exit 0, no output (the terminal decides)", async () => {
  const sock = path.join(sockDir(), "p.sock");
  const p = startPermit({ sockPath: sock, laneOf: () => "A", changed: () => {} });
  await tick();
  const run = runHook(JSON.stringify(BASH), { CR_PERMIT_SOCK: sock });
  for (let i = 0; i < 100 && !p.cardOf("A"); i++) await tick(30);
  p.close();
  const r = await run;
  assert.equal(r.code, 0); assert.equal(r.out, "");
});
