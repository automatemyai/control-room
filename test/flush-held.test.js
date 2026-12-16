"use strict";
// Template flushHeld (hooks/templates/flush-held.mjs) and the flush add-on's held-lane functions it shares with the flush
// view (src/addons/flush/lib.js openRead / heldKeys / landedIn). Cases ported from the desk Mac project's own
// held-lane notice self-test (move list R3, item 7). Fake git and rows; never the real config.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { openRead, heldKeys, parseManifest } = require("../src/addons/flush/lib");

const FILE = path.join(__dirname, "..", "hooks", "templates", "flush-held.mjs");
const now = 1_000_000_000_000;
const W = (n, extra = "24 entries") => `chore(queue): read flush ${n} — ${extra}`;
const C = (n, extra = "24 entries") => `chore(queue): close flush ${n} — ${extra}`;
const c = (agoS, subject, sha = "a".repeat(40)) => ({ at: now - agoS * 1000, subject, sha });

test("openRead: the newest read holds until a close or an hour", () => {
  const cases = {
    "just read": [[c(300, W(10))], 10],
    "committing entries": [[c(60, "feat(a): x"), c(600, W(10))], 10],
    "work closed": [[c(60, C(10)), c(600, W(10))], null],
    "docs round reading": [[c(30, W(11, "docs round after 10")), c(60, C(10)), c(600, W(10))], 11],
    "docs round closed": [[c(10, C(11, "docs round after 10, 5 entries")), c(30, W(11, "docs round after 10")), c(60, C(10))], null],
    "over an hour": [[c(3700, W(10))], null],
    "no queue commits": [[c(10, "feat: y")], null],
  };
  for (const [name, [log, want]] of Object.entries(cases)) {
    const r = openRead(log, now);
    assert.equal(r ? r.n : null, want, name);
  }
});

test("heldKeys: free at commit, one entry at a time, a long subject cut by git still counts", () => {
  const long = "fix(b): " + "y".repeat(120);
  const list = parseManifest(JSON.stringify({ entries: [{ agent: "A", msg: "feat(a): x" }, { agent: "B", msg: "fix(b): z" },
    { agent: "B", msg: long }, { agent: "Integrator", msg: "chore(integrator): w" }] }));
  const read = now - 600000;
  const after = (...subjects) => subjects.map((s) => ({ at: now - 1000, subject: s }));
  const k = (s) => [...s].sort();
  assert.deepEqual(k(heldKeys(list, [], read)), ["A", "B", "Integrator"]);
  assert.deepEqual(k(heldKeys(list, after("feat(a): x"), read)), ["B", "Integrator"]);
  assert.deepEqual(k(heldKeys(list, after("feat(a): x", "fix(b): z"), read)), ["B", "Integrator"]);
  assert.deepEqual(k(heldKeys(list, after("feat(a): x", "fix(b): z", long.slice(0, 100)), read)), ["Integrator"]);
  assert.deepEqual(k(heldKeys(list, after("feat(a): x", "fix(b): z", long, "chore(integrator): w"), read)), []);
  assert.deepEqual(k(heldKeys(list, [{ at: read - 5000, subject: "feat(a): x" }], read)), ["A", "B", "Integrator"], "a commit before the read is not this flush's");
});

function setup(t) {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cr-flh-")));
  // The hook state helpers read process.env, never the env handed to decide: point it at the temp dir.
  const was = process.env.CR_HOOK_STATE;
  process.env.CR_HOOK_STATE = path.join(d, "state");
  t.after(() => { if (was === undefined) delete process.env.CR_HOOK_STATE; else process.env.CR_HOOK_STATE = was; fs.rmSync(d, { recursive: true, force: true }); });
  const reg = path.join(d, "registry.json");
  fs.writeFileSync(reg, JSON.stringify({ version: 1, agents: [
    { key: "C", pane: "%2", sessionId: "sc", running: true }, { key: "D", pane: "%3", sessionId: "sd", running: true },
    { key: "Integrator", pane: "%8", sessionId: "si", running: true }] }));
  const row = (key, session, letter = key.length === 1 ? key : "") => ({ key, letter, name: key, label: key, session, live: true });
  const rows = [row("B", "B: Platform & Invoicing"), row("C", "C: Mail"), row("D", "D: Leasing & CRM"), row("Integrator", "Integrator")];
  const manifest = JSON.stringify({ entries: [{ agent: "B", msg: "fix(b): z" }, { agent: "Integrator", msg: "chore(integrator): w" }] });
  let log = `${(now - 300000) / 1000}\t${"e".repeat(40)}\t${W(10)}\n`;
  const git = (dir, args) => (args[0] === "log" ? log : args[0] === "show" ? manifest : "");
  const opts = { projects: { [d]: {} }, envAgents: { TEAM_FIXER: "Fixer" } };
  const env = (pane, extra = {}) => ({ CR_REGISTRY_FILE: reg, CR_HOOK_STATE: path.join(d, "state"), TMUX_PANE: pane, ...extra });
  return { d, rows, git, opts, env, setLog: (l) => { log = l; } };
}
const ev = (d, to, session = "s1") => ({ hook_event_name: "PreToolUse", tool_name: "SendMessage", session_id: session, cwd: d, tool_input: { to, message: "hi" } });
const denied = (o) => !!(o && o.hookSpecificOutput && o.hookSpecificOutput.permissionDecision === "deny");

test("flushHeld: pauses the first send to a held agent once; runner, free agents and other projects pass", async (t) => {
  const H = await import(FILE);
  const { d, rows, git, opts, env, setLog } = setup(t);
  const send = (pane, to, session, extra) => H.decide(ev(d, to, session), opts, env(pane, extra), now, { rows, git });
  const first = send("%2", "B: Platform & Invoicing", "s1");
  assert.ok(denied(first), "C to held B: paused");
  assert.match(first.hookSpecificOutput.permissionDecisionReason, /PAUSED ONCE: B is held in flush 10.*held: B\)/);
  assert.equal(send("%2", "B: Platform & Invoicing", "s1"), null, "the resend goes through");
  assert.ok(denied(send("%3", "B: Platform & Invoicing", "s2")), "another sender is paused on its own");
  assert.ok(denied(send("%9", "B", "s5", { TEAM_FIXER: "1" })), "an env agent is a sender too");
  assert.equal(send("%8", "B: Platform & Invoicing", "s3"), null, "the runner is never paused");
  assert.equal(send("%2", "Integrator", "s4"), null, "a message to the runner never is");
  assert.equal(send("%2", "D: Leasing & CRM", "s4"), null, "a free agent");
  assert.equal(send("%2", "myproject-ee", "s4"), null, "a name on no roster row");
  assert.equal(send("%7", "B: Platform & Invoicing", "s4"), null, "an unknown sender");
  assert.equal(H.decide({ ...ev(d, "B"), cwd: os.tmpdir() }, opts, env("%2"), now, { rows, git }), null, "a project not listed");
  setLog(`${(now - 60000) / 1000}\t${"c".repeat(40)}\tfix(b): z\n${(now - 300000) / 1000}\t${"e".repeat(40)}\t${W(10)}\n`);
  assert.equal(send("%2", "B: Platform & Invoicing", "s6"), null, "B's entry committed: free");
  setLog(`${(now - 4000000) / 1000}\t${"e".repeat(40)}\t${W(10)}\n`);
  assert.equal(send("%2", "B: Platform & Invoicing", "s7"), null, "an hour-old read holds nobody");
});

test("flushHeld: off in config, a broken git or no manifest → allowed (fails open)", async (t) => {
  const H = await import(FILE);
  const { d, rows, opts, env } = setup(t);
  const boom = () => { throw new Error("no git"); };
  assert.throws(() => H.decide(ev(d, "B"), opts, env("%2"), now, { rows, git: boom }), /no git/, "decide throws; main's catch allows");
  assert.equal(H.decide(ev(d, "B"), opts, env("%2"), now, { rows, git: (dir, a) => (a[0] === "log" ? `${(now - 1000) / 1000}\t${"e".repeat(40)}\t${W(10)}\n` : "not json") }), null);
});
