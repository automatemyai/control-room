"use strict";
// hooks/cr-agents.mjs (SPEC § Agent lookup): roster agent → its live session's name and tmux address, read fresh.
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const CLI = path.join(__dirname, "..", "hooks", "cr-agents.mjs");
const ROSTER = [{ key: "hymnal", name: "Hymnal", letter: "H" }, { key: "web", name: "Church Website", letter: "W" }, { key: "keeper", name: "Keeper" },
  { key: "far", name: "Far", remote: { host: "mini" } }];

// A scratch Mac: a settings file, a fake tmux printing `panes`, and one session file per entry of `sessions`
// ({ pid, tmux, name, status, sessionId, kind }). Every pid is this test's own, so it reads as alive.
function mac(panes, sessions, cfg = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-agents-"));
  fs.writeFileSync(path.join(dir, "config.json"), JSON.stringify({ roster: ROSTER, ...cfg }));
  const tmux = path.join(dir, "tmux");
  fs.writeFileSync(tmux, panes === null ? "#!/bin/sh\nexit 1\n" : `#!/bin/sh\ncat <<'EOF'\n${panes.join("\n")}\nEOF\n`, { mode: 0o755 });
  const sdir = path.join(dir, "sessions");
  fs.mkdirSync(sdir);
  for (const s of sessions) fs.writeFileSync(path.join(sdir, `${s.pid}.json`), JSON.stringify({ kind: "interactive", cwd: dir, sessionId: "11111111-1111-4111-8111-111111111111", ...s }));
  return { dir, env: { ...process.env, CR_CONFIG_FILE: path.join(dir, "config.json"), CR_TMUX: tmux, CR_SESSIONS_DIR: sdir, CLAUDE_CODE_SESSION_ID: "", TMUX_PANE: "" } };
}
function run(m, args, env = {}) {
  const r = spawnSync(process.execPath, [CLI, ...args], { env: { ...m.env, ...env }, timeout: 10000 });
  return { status: r.status, out: r.stdout.toString(), err: r.stderr.toString() };
}
const PANES = ["cc|hymnal|0|%1", "cc|hymnal|1|%9", "cc|web|0|%2", "cc|keeper|0|%3", "other|hymnal|0|%7"];
const me = process.pid;

test("resolve: by key, letter, name and session name, each to the live session and its tmux address", () => {
  const m = mac(PANES, [{ pid: me, tmux: "cc:@1.%1", name: "H: Hymnal", status: "idle" }]);
  for (const word of ["hymnal", "Hymnal", "H", "h:", "H: Hymnal", "H: Hymnal [7903ed]", "hymn"]) {
    const r = run(m, ["resolve", word]);
    assert.equal(r.status, 0, word + ": " + r.err);
    assert.match(r.out, /^hymnal: send to "H: Hymnal" · tmux cc:@1\.%1 · idle\n/, word);
    assert.match(r.out, /more than one row.*add its \[ref\]/, "says how to pick among repeated names");
  }
  assert.equal(run(m, ["resolve", "H:", "Hymnal"]).status, 0, "an unquoted name is joined");
});

test("resolve: not running, unknown and two matches are refused with the reason, exit 1", () => {
  const m = mac(PANES, [{ pid: me, tmux: "cc:@1.%1", name: "H: Hymnal" }]);
  const off = run(m, ["resolve", "web"]);
  assert.equal(off.status, 1);
  assert.match(off.err, /^web \(W: Church Website\): not running on this Mac/);
  const none = run(m, ["resolve", "billing"]);
  assert.equal(none.status, 1);
  assert.match(none.err, /No agent matches "billing"\. The roster: hymnal, web, keeper\./);
  const two = run(m, ["resolve", "e"]); // "Keeper" and "Church Website" both hold an e; no key, letter or name is "e"
  assert.equal(two.status, 1);
  assert.match(two.err, /matches 2 agents: web \(W: Church Website\), keeper \(Keeper\)/);
  assert.equal(two.out, "");
});

test("a letter never also means a name that contains it", () => {
  const m = mac(PANES, [{ pid: me, tmux: "cc:@2.%2", name: "W: Church Website" }]);
  assert.match(run(m, ["resolve", "w"]).out, /^web: send to "W: Church Website"/);
});

test("only the window's first pane in the configured tmux session is the agent", () => {
  const second = mac(PANES, [{ pid: me, tmux: "cc:@1.%9", name: "helper" }]);
  assert.equal(run(second, ["resolve", "hymnal"]).status, 1, "a session in the window's second pane is not the agent");
  const other = mac(PANES, [{ pid: me, tmux: "other:@5.%7", name: "H: Hymnal" }]);
  assert.equal(run(other, ["resolve", "hymnal"]).status, 1, "another tmux session's window is never read");
  const named = mac(PANES, [{ pid: me, tmux: "other:@5.%7", name: "H: Hymnal" }], { tmuxSession: "other" });
  assert.match(run(named, ["resolve", "hymnal"]).out, /tmux other:@5\.%7/);
  const headless = mac(PANES, [{ pid: me, tmux: "cc:@1.%1", name: "job", kind: "print" }]);
  assert.equal(run(headless, ["resolve", "hymnal"]).status, 1, "a headless run in the pane is not the agent");
});

test("a session with no name points at the ListAgents row by its tmux address", () => {
  const m = mac(PANES, [{ pid: me, tmux: "cc:@1.%1" }]);
  const r = run(m, ["resolve", "hymnal"]);
  assert.equal(r.status, 0);
  assert.match(r.out, /its session has no name\. In ListAgents it is the row marked tmux cc:@1\.%1/);
});

test("list: one line per agent on this Mac; a remote row is left out", () => {
  const m = mac(PANES, [{ pid: me, tmux: "cc:@1.%1", name: "H: Hymnal", status: "busy" }]);
  const r = run(m, ["list"]);
  assert.equal(r.status, 0);
  assert.deepEqual(r.out.trimEnd().split("\n"), [
    'hymnal: send to "H: Hymnal" · tmux cc:@1.%1 · busy',
    "web (W: Church Website): not running on this Mac. A message to it would reach no one.",
    "keeper (Keeper): not running on this Mac. A message to it would reach no one.",
  ]);
});

test("two live agents sharing one session name are each told to add the ref", async () => {
  const { lookup, line, panesToKeys } = await import(require("node:url").pathToFileURL(CLI).href);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-agents-"));
  fs.writeFileSync(path.join(dir, "101.json"), JSON.stringify({ kind: "interactive", tmux: "cc:@1.%1", name: "Same", sessionId: "a" }));
  fs.writeFileSync(path.join(dir, "102.json"), JSON.stringify({ kind: "interactive", tmux: "cc:@2.%2", name: "Same", sessionId: "b" }));
  const roster = [{ key: "hymnal", name: "Hymnal", letter: "H" }, { key: "web", name: "Web", letter: "" }];
  const rows = lookup(roster, panesToKeys(PANES.join("\n"), "cc", new Set(["hymnal", "web"])), "cc", dir, () => true);
  assert.deepEqual(rows.map((r) => r.shared), [true, true]);
  assert.match(line(rows[0]), /another agent here shares that name: add the \[ref\] of the ListAgents row marked tmux cc:@1\.%1$/);
});

test("who: the agent this runs in, by its session id or its pane", () => {
  const m = mac(PANES, [{ pid: me, tmux: "cc:@3.%3", name: "Keeper", sessionId: "22222222-2222-4222-8222-222222222222" }]);
  const byId = run(m, ["who"], { CLAUDE_CODE_SESSION_ID: "22222222-2222-4222-8222-222222222222" });
  assert.equal(byId.out, 'You are keeper (Keeper), session "Keeper" · tmux cc:@3.%3\n');
  assert.equal(run(m, ["who"], { TMUX_PANE: "%3" }).status, 0);
  const not = run(m, ["who"], { TMUX_PANE: "%33" });
  assert.equal(not.status, 1);
  assert.match(not.err, /not one of the roster's running agents/);
});

test("no tmux server: every agent reads not running; a broken settings file or a bad verb is refused", () => {
  const m = mac(null, [{ pid: me, tmux: "cc:@1.%1", name: "H: Hymnal" }]);
  const r = run(m, ["list"]);
  assert.equal(r.status, 0);
  assert.equal(r.out.match(/not running on this Mac/g).length, 3);
  fs.writeFileSync(m.env.CR_CONFIG_FILE, "{");
  assert.equal(run(m, ["list"]).status, 2);
  const good = mac(PANES, []);
  for (const args of [[], ["resolve"], ["list", "x"], ["send", "x"]]) assert.equal(run(good, args).status, 1, args.join(" "));
});
