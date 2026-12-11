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

test("resolve: not running (3), unknown (4) and two matches (5) are refused with the reason, each its own exit code", () => {
  const m = mac(PANES, [{ pid: me, tmux: "cc:@1.%1", name: "H: Hymnal" }]);
  const off = run(m, ["resolve", "web"]);
  assert.equal(off.status, 3);
  assert.equal(run(m, ["resolve", "web", "--json"]).out, "", "a refusal prints nothing on stdout, --json or not");
  assert.match(off.err, /^web \(W: Church Website\): not running on this Mac/);
  const none = run(m, ["resolve", "billing"]);
  assert.equal(none.status, 4);
  assert.match(none.err, /No agent matches "billing"\. The roster: hymnal, web, keeper\./);
  const two = run(m, ["resolve", "e"]); // "Keeper" and "Church Website" both hold an e; no key, letter or name is "e"
  assert.equal(two.status, 5);
  assert.equal(run(m, ["resolve", "e", "--json"]).status, 5);
  assert.match(two.err, /matches 2 agents: web \(W: Church Website\), keeper \(Keeper\)/);
  assert.equal(two.out, "");
});

test("a letter never also means a name that contains it", () => {
  const m = mac(PANES, [{ pid: me, tmux: "cc:@2.%2", name: "W: Church Website" }]);
  assert.match(run(m, ["resolve", "w"]).out, /^web: send to "W: Church Website"/);
});

test("only the window's first pane in the configured tmux session is the agent", () => {
  const second = mac(PANES, [{ pid: me, tmux: "cc:@1.%9", name: "helper" }]);
  assert.equal(run(second, ["resolve", "hymnal"]).status, 3, "a session in the window's second pane is not the agent");
  const other = mac(PANES, [{ pid: me, tmux: "other:@5.%7", name: "H: Hymnal" }]);
  assert.equal(run(other, ["resolve", "hymnal"]).status, 3, "another tmux session's window is never read");
  const named = mac(PANES, [{ pid: me, tmux: "other:@5.%7", name: "H: Hymnal" }], { tmuxSession: "other" });
  assert.match(run(named, ["resolve", "hymnal"]).out, /tmux other:@5\.%7/);
  const headless = mac(PANES, [{ pid: me, tmux: "cc:@1.%1", name: "job", kind: "print" }]);
  assert.equal(run(headless, ["resolve", "hymnal"]).status, 3, "a headless run in the pane is not the agent");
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
  assert.equal(not.status, 4);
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
  for (const args of [[], ["resolve"], ["list", "x"], ["send", "x"], ["--json"], ["resolve", "--json"], ["resolve", "--session"], ["resolve", "--pid", "abc"],
    ["resolve", "--pid", "0"], ["resolve", "--session", "a b"], ["resolve", "--pid", "5", "6"], ["resolve", "--name", "x"]]) assert.equal(run(good, args).status, 1, args.join(" "));
});

const SID = "33333333-3333-4333-8333-333333333333";

test("--json: one object for resolve and who, an array for list, every field present", () => {
  const m = mac(PANES, [{ pid: me, tmux: "cc:@1.%1", name: "H: Hymnal", status: "idle", sessionId: SID }]);
  const want = { key: "hymnal", letter: "H", name: "Hymnal", label: "H: Hymnal", running: true, session: "H: Hymnal", sessionId: SID,
    pid: me, tmux: "cc:@1.%1", pane: "%1", cwd: m.dir, status: "idle", shared: false };
  for (const args of [["resolve", "H", "--json"], ["--json", "resolve", "hymnal"], ["who", "--json"]]) {
    const r = run(m, args, { TMUX_PANE: "%1" });
    assert.equal(r.status, 0, args.join(" ") + ": " + r.err);
    assert.deepEqual(JSON.parse(r.out), want, args.join(" "));
    assert.equal(r.out.trimEnd().split("\n").length, 1, "one line, no hint");
  }
  const list = JSON.parse(run(m, ["list", "--json"]).out);
  assert.deepEqual(list[0], want);
  assert.deepEqual(list[2], { key: "keeper", letter: null, name: "Keeper", label: "Keeper", running: false, session: null, sessionId: null,
    pid: null, tmux: null, pane: null, cwd: null, status: null, shared: false });
  assert.deepEqual(list.map((r) => r.key), ["hymnal", "web", "keeper"]);
});

test("resolve --session and --pid: from a live session back to its agent; anything else is unknown (4)", () => {
  const m = mac(PANES, [{ pid: me, tmux: "cc:@2.%2", name: "W: Church Website", status: "busy", sessionId: SID }]);
  assert.equal(run(m, ["resolve", "--session", SID]).out, 'web (W: Church Website), session "W: Church Website" · tmux cc:@2.%2 · busy\n');
  assert.equal(JSON.parse(run(m, ["resolve", "--pid", String(me), "--json"]).out).key, "web");
  assert.equal(JSON.parse(run(m, ["resolve", "--json", "--session", SID]).out).pid, me);
  const old = run(m, ["resolve", "--session", "44444444-4444-4444-8444-444444444444"]); // the id before a clear
  assert.equal(old.status, 4);
  assert.match(old.err, /No running agent has session id 44444444/);
  assert.equal(old.out, "");
  assert.equal(run(m, ["resolve", "--pid", "1"]).status, 4);
  const stray = mac(PANES, [{ pid: me, tmux: "cc:@1.%9", name: "helper", sessionId: SID }]);
  assert.equal(run(stray, ["resolve", "--session", SID]).status, 4, "a session outside an agent's own pane is no agent");
});

test("<agent>@<Mac>: this Mac's name (macName, else the host name) resolves here; another Mac is refused (6)", () => {
  const m = mac(PANES, [{ pid: me, tmux: "cc:@1.%1", name: "H: Hymnal" }], { macName: "Desk" });
  assert.equal(run(m, ["resolve", "hymnal@desk"]).status, 0);
  const far = run(m, ["resolve", "hymnal@Laptop"]);
  assert.equal(far.status, 6);
  assert.equal(far.out, "");
  assert.match(far.err, /hymnal is on Laptop, not this Mac \(Desk\)/);
  const h = mac(PANES, [{ pid: me, tmux: "cc:@1.%1", name: "H: Hymnal" }]);
  assert.equal(run(h, ["resolve", "hymnal@studio"], { CR_HOSTNAME: "Studio.local" }).status, 0, "no macName: the host name, .local dropped");
});

test("two agents match and one runs: the live one wins", () => {
  const m = mac(PANES, [{ pid: me, tmux: "cc:@1.%3", name: "Keeper" }]);
  const r = run(m, ["resolve", "e"]); // "Keeper" and "Church Website" both hold an e; only keeper runs
  assert.equal(r.status, 0, r.err);
  assert.match(r.out, /^keeper: send to "Keeper"/);
});
