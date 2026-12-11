"use strict";
// Restart one agent (SPEC "Restart agent"): the shared rules (lib/restartagent.js), the keeper's command
// (src/bin/restart-agent.js) with a fake Mac, the menu's rule, and the Start card's own-chat resume.
const test = require("node:test");
const assert = require("node:assert/strict");
const RA = require("../src/lib/restartagent");
const S = require("../src/lib/state");
const O = require("../src/lib/onboard");
const { restartAgent } = require("../src/bin/restart-agent");
const { createRoster } = require("../src/lib/agents");
const { createAgentStart } = require("../src/main/agentstart");

const SID = "11111111-1111-1111-1111-111111111111";
const OK = { running: true, remote: false, claude: "/bin/claude", pane: "%3", sessionId: SID, idle: true, boxClear: true };

test("refusal: null only for a running, idle agent of this Mac with a clear box", () => {
  assert.equal(RA.refusal(OK), null);
  assert.match(RA.refusal({ ...OK, remote: true }), /another Mac/);
  assert.match(RA.refusal({ ...OK, running: false }), /isn't running/);
  assert.match(RA.refusal({ ...OK, claude: null }), /Claude Code isn't found/);
  for (const bad of [{ pane: "3" }, { pane: null }, { sessionId: "abc" }, { sessionId: null }]) assert.match(RA.refusal({ ...OK, ...bad }), /wasn't found/);
  assert.match(RA.refusal({ ...OK, idle: false }), /^it's busy\. Try again when it stops\.$/);
  assert.match(RA.refusal({ ...OK, boxClear: false }), /message box/);
});

test("note, failWords, extra", () => {
  assert.equal(RA.note("Keeper", { why: RA.refusal({ ...OK, idle: false }) }), "Didn't restart Keeper: it's busy. Try again when it stops.");
  assert.equal(RA.note("Keeper", {}), "", "a restart that worked says nothing");
  assert.match(RA.failWords(new Error(RA.BG_WORK)), /background work/);
  assert.match(RA.failWords(new Error("it didn't exit")), /didn't exit\. Look at its window\.$/);
  assert.match(RA.failWords(new Error("busy (send)")), /something else is typing/);
  assert.equal(RA.failWords(new Error("tmux said no\nmore")), "tmux said no.");
  assert.deepEqual(RA.extra({ rc: false, name: "A: Alpha" }), []);
  assert.deepEqual(RA.extra({ rc: true, name: "A: Alpha" }), ["--remote-control", "A: Alpha"]);
  assert.deepEqual(RA.extra({ rc: true }), ["--remote-control"]);
});

test("canRestart: running, not working, not waiting on the user", () => {
  const r = S.initialRecord();
  assert.ok(S.canRestart({ ...r, status: "read" }, true));
  assert.ok(S.canRestart({ ...r, status: "unread" }, true));
  assert.ok(!S.canRestart({ ...r, status: "read" }, false), "offline: Start, not Restart");
  for (const status of ["working", "needs"]) assert.ok(!S.canRestart({ ...r, status }, true), status);
  assert.ok(!S.canRestart(null, true));
});

function fake(o = {}) {
  const calls = [];
  let locked = false;
  const d = {
    key: o.key === undefined ? "a" : o.key, claude: o.claude === undefined ? "/bin/claude" : o.claude, home: "/home/u", envPath: "/usr/bin",
    roster: createRoster([{ key: "a", letter: "A", name: "Alpha", env: { LANE: "a" } }, { key: "far", name: "Far", remote: { host: "mini", window: "far" } }]),
    read: async () => ({ ...(o.power ? { power: o.power } : {}), live: o.live === undefined ? [{ key: "a", pane: "%3", pid: 9, sessionId: SID, cwd: "/w", name: "old name", rc: !!o.rc, idle: o.idle !== false, box: o.box === undefined ? "" : o.box }] : o.live }),
    profile: { of: async (row) => ({ env: row.env, settings: "/s.json" }) },
    restartOne: async (l, claude, deps, extra) => { calls.push({ l, claude, extra }); await deps.tmux(["probe"]); if (o.fail) throw new Error(o.fail); },
    tmux: async (args, opts) => { calls.push({ args, path: opts && opts.path }); return ""; },
    now: () => 0, sleep: async () => {},
    lock: () => (o.locked ? null : ((locked = true), () => { locked = false; })),
  };
  return { d, calls, locked: () => locked };
}

test("the keeper's command: the current session, its profile and roster name, the agent's PATH, the lock released", async () => {
  const f = fake({ rc: true });
  const r = await restartAgent(f.d);
  assert.equal(r.ok, true);
  assert.match(r.line, /^Restarted A: Alpha, resuming its own chat \(11111111-1111-1111-1111-111111111111\), Remote Control kept\./);
  const c = f.calls.find((x) => x.l);
  assert.equal(c.l.sessionId, SID);
  assert.equal(c.l.pane, "%3");
  assert.equal(c.l.name, "A: Alpha", "the roster's name, not the session's old one");
  assert.deepEqual(c.l.env, { LANE: "a" });
  assert.equal(c.l.settings, "/s.json");
  assert.deepEqual(c.extra, ["--remote-control", "A: Alpha"]);
  assert.match(f.calls.find((x) => x.args).path, /^\/bin:\/home\/u\/\.local\/bin:\/opt\/homebrew\/bin/);
  assert.equal(f.locked(), false);
  assert.deepEqual((await restartAgent(fake().d)) && fake().calls, [], "a fresh fake starts clean");
});

test("the keeper's command refuses, restarting nothing: unknown, remote, offline, busy, text in the box, the tick's lock", async () => {
  const cases = [
    [{ key: "zz" }, /^No agent with the key "zz"/],
    [{ key: "far" }, /^Didn't restart Far: it runs on another Mac/],
    [{ live: [] }, /^Didn't restart A: Alpha: it isn't running\.$/],
    [{ idle: false }, /it's busy\. Try again when it stops\.$/],
    [{ box: "half a thought" }, /message box/],
    [{ box: null }, /message box/],
    [{ claude: null }, /Claude Code isn't found/],
    [{ locked: true }, /background restarter is at work/],
  ];
  for (const [o, re] of cases) {
    const f = fake(o), r = await restartAgent(f.d);
    assert.equal(r.ok, false, JSON.stringify(o));
    assert.match(r.line, re);
    assert.ok(!f.calls.some((x) => x.l), "restartOne never ran");
  }
});

test("the keeper's command: a failed restart says why and frees the lock", async () => {
  const f = fake({ fail: RA.BG_WORK });
  const r = await restartAgent(f.d);
  assert.equal(r.ok, false);
  assert.match(r.line, /^Didn't restart A: Alpha: it has background work running/);
  assert.equal(f.locked(), false);
});

test("agentLaunch: a session id resumes that chat by id; true keeps --continue", () => {
  const base = { claude: "/c", key: "a", session: "cc", exists: true, cwd: "/w" };
  assert.equal(O.agentLaunch({ ...base, resume: SID })[8], `/c --resume ${SID}`);
  assert.equal(O.agentLaunch({ ...base, resume: true })[8], "/c --continue");
  assert.equal(O.agentLaunch({ ...base, resume: false })[8], "/c");
});

test("Start: its own last chat by id; --continue only alone in its folder; a shared folder with no id starts fresh", async () => {
  const RULE = "─".repeat(30), INPUT = `${RULE}\n❯ \n${RULE}\n  auto mode on`;
  const start = async (roster, key, lastSession) => {
    const calls = [];
    let t = 0;
    const s = createAgentStart({ roster, keeper: null, home: "/home/u", appDir: "/App", session: "cc",
      tmux: async (args) => { calls.push(args); return args[0] === "capture-pane" ? INPUT : ""; },
      findClaude: () => "/c", isRunning: () => false, isDir: () => true, hasHistory: () => true, lastSession,
      onChange: () => {}, now: () => t, sleep: async (ms) => { t += ms; } });
    assert.deepEqual(await s.start(key), { ok: true });
    return calls.find((a) => a[0] === "new-window")[8];
  };
  const two = [{ key: "a", dir: "~/shop" }, { key: "b", dir: "/home/u/shop" }], one = [{ key: "a", dir: "~/shop" }, { key: "b", dir: "~/other" }];
  assert.equal(await start(two, "a", (k, cwd) => (k === "a" && cwd === "/home/u/shop" ? SID : null)), `/c --name a --resume ${SID}`);
  assert.equal(await start(two, "b", () => null), "/c --name b", "never the other agent's chat");
  assert.equal(await start(one, "a", () => null), "/c --name a --continue");
  assert.equal(await start(one, "a", undefined), "/c --name a --continue");
});

test("the keeper's command obeys the Remote Control setting: On links an unlinked agent, Off drops a link, nothing chosen keeps what it had", async () => {
  const run = async (o) => { const f = fake(o), r = await restartAgent(f.d); assert.equal(r.ok, true); return { line: r.line, extra: f.calls.find((x) => x.l).extra }; };
  const on = { rc: { app: "on", by: {} } }, off = { rc: { app: "off", by: {} } };
  let r = await run({ rc: false, power: on });
  assert.deepEqual(r.extra, ["--remote-control", "A: Alpha"]);
  assert.match(r.line, /\), Remote Control on\. Send it nothing/);
  r = await run({ rc: true, power: on });
  assert.match(r.line, /\), Remote Control kept\./);
  r = await run({ rc: true, power: off });
  assert.deepEqual(r.extra, []);
  assert.match(r.line, /\), Remote Control off \(Settings › Quit and restart\)\. Send it nothing/);
  r = await run({ rc: false, power: off });
  assert.deepEqual(r.extra, []);
  assert.match(r.line, /^Restarted A: Alpha, resuming its own chat \([0-9a-f-]{36}\)\. Send it nothing/);
  r = await run({ rc: true, power: { rc: { app: "off", by: { a: "on" } } } });
  assert.deepEqual(r.extra, ["--remote-control", "A: Alpha"], "this agent's exception");
  r = await run({ rc: false });
  assert.deepEqual(r.extra, [], "no power read at all: as before");
  r = await run({ rc: true, power: { rc: { app: null, by: {} } } });
  assert.deepEqual(r.extra, ["--remote-control", "A: Alpha"]);
});

test("Start: an agent the setting says to link starts with --remote-control and its name; the rest as before", async () => {
  const base = { claude: "/c", key: "a", session: "cc", exists: true, cwd: "/w" };
  assert.equal(O.agentLaunch({ ...base, name: "A: Alpha", rc: true, resume: SID })[8], `/c --name 'A: Alpha' --remote-control 'A: Alpha' --resume ${SID}`);
  assert.equal(O.agentLaunch({ ...base, rc: true })[8], "/c --remote-control");
  assert.equal(O.agentLaunch({ ...base, name: "A: Alpha", rc: false })[8], "/c --name 'A: Alpha'");
  const RULE = "─".repeat(30), INPUT = `${RULE}\n❯ \n${RULE}\n  auto mode on`;
  const start = async (rcOf) => {
    const calls = [];
    let t = 0;
    const s = createAgentStart({ roster: [{ key: "a", dir: "~/shop" }, { key: "b", dir: "~/other" }], keeper: null, home: "/home/u", appDir: "/App", session: "cc", rcOf,
      tmux: async (args) => { calls.push(args); return args[0] === "capture-pane" ? INPUT : ""; },
      findClaude: () => "/c", isRunning: () => false, isDir: () => true, hasHistory: () => false, lastSession: () => null,
      onChange: () => {}, now: () => t, sleep: async (ms) => { t += ms; } });
    assert.deepEqual(await s.start("a"), { ok: true });
    return calls.find((a) => a[0] === "new-window")[8];
  };
  assert.equal(await start((k) => k === "a"), "/c --name a --remote-control a");
  assert.equal(await start(() => false), "/c --name a");
  assert.equal(await start(undefined), "/c --name a");
  // main's rule for it: linked only on an explicit On, and never the keeper.
  const main = require("fs").readFileSync(require("path").join(__dirname, "../src/main/main.js"), "utf8");
  assert.match(main, /rcOf: \(k\) => k !== CONFIG\.keeper\(\) && rcWantOf\(k\) === true/);
});
