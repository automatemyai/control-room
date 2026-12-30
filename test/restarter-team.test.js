"use strict";
// The background restarter's team jobs (the integrator add-on): src/addons/integrator/main.js helpers, the plan with
// inp.team (src/lib/restarter.js), and the tick's registry re-point and drift read (src/bin/restarter.js).
// Twins of the lanes watchdog's --self-test cases for the same jobs.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const T = require("../src/addons/integrator/main");
const R = require("../src/lib/restarter");
const B = require("../src/bin/restarter");
const { createRoster } = require("../src/lib/agents");

const SIDS = { a: "11111111-1111-1111-1111-111111111111", b: "22222222-2222-2222-2222-222222222222", L: "33333333-3333-3333-3333-333333333333" };
const NEW = "44444444-4444-4444-4444-444444444444";
const KEEP = { whenQuit: "keep", afterRestart: "resume" };
const T0 = Date.parse("2026-12-09T03:00:00Z");
const MIN = 60000;
const TEAM = { lead: "L", lines: { lead: "continue lead ({reason})", boot: "boot line", profile: "profile {profile}" }, drift: true, profileWakes: {} };
const agent = (key, o = {}) => ({ key, pane: `%${key}`, pid: 100, sessionId: SIDS[key], cwd: "/w", name: key, rc: false, idle: true, empty: true, ...o });
const tick = (o) => R.plan({ now: T0, boot: 1, crUp: true, power: KEEP, account: "x@y.z", sessionUp: true, live: [], turns: {}, prev: null, team: TEAM, ...o });
const does = (r) => r.acts.map((x) => `${x.do}:${x.key}`);
const landed = (r, now = T0) => { for (const x of r.acts) if (x.done) R.applyDone(r.state, x.done, now); return r; };

test("teamFrom: off → null; lines checked one by one; only absolute paths", () => {
  assert.equal(T.teamFrom({ integrator: "L" }, [{ key: "L" }], false), null);
  const t = T.teamFrom({ integrator: "L", restarterTeam: { lines: { lead: " go {reason} ", boot: "a\nb", profile: "x".repeat(701) }, registry: "rel.json", profileWakes: "/p.json" } }, [{ key: "L" }], true);
  assert.deepEqual(t, { lead: "L", lines: { lead: "go {reason}" }, drift: true, registry: "", profileWakes: "/p.json" });
  assert.equal(T.teamFrom({ integrator: "Z" }, [{ key: "L" }], true).lead, null);
  assert.deepEqual(T.teamFrom({}, [], true).lines, {});
});

test("repoint: a hand /clear re-points by pane; live, claimed, dead-pane and unseen rows are left", () => {
  const reg = { lanes: { FIXER: { sessionId: SIDS.a }, B: { sessionId: SIDS.b } } };
  const prev = { Fixer: { sessionId: SIDS.a, pane: "%9" }, b: { sessionId: SIDS.b, pane: "%1" } };
  const lv = (sid, pane = "%9") => [{ key: "Fixer", pane, sessionId: sid }, { key: "b", pane: "%1", sessionId: SIDS.b }];
  assert.deepEqual(T.repoint(reg, prev, lv(NEW)), [{ lane: "FIXER", from: SIDS.a, to: NEW }]);
  assert.deepEqual(T.repoint(reg, prev, lv(SIDS.a)), [], "a live row is left alone");
  assert.deepEqual(T.repoint(reg, prev, lv(SIDS.b)), [], "never onto a session another row holds");
  assert.deepEqual(T.repoint(reg, prev, lv(NEW, "%7")), [], "a different pane is not a /clear");
  assert.deepEqual(T.repoint(reg, {}, lv(NEW)), [], "no previous sighting, no guess");
  assert.deepEqual(T.repoint(reg, { Fixer: { sessionId: SIDS.a } }, lv(NEW)), [], "a row from before panes were kept: no guess");
});

test("parseSettings takes a spaced path through .json; parseEnv only the names asked; drift names the first difference", () => {
  assert.equal(T.parseSettings("claude --name A --settings /Users/x/My Repo/.claude/lean.json --resume abc"), "/Users/x/My Repo/.claude/lean.json");
  assert.equal(T.parseSettings('claude --settings "/a b/c.json"'), "/a b/c.json");
  assert.equal(T.parseSettings("claude --resume x"), null);
  assert.deepEqual(T.parseEnv("claude --resume x LANE_MARK=1 HOME=/h OTHER=2", ["LANE_MARK", "MISSING", "bad key"]), { LANE_MARK: "1" });
  assert.equal(T.drift({ settings: null, env: {} }, { settings: "/s/lean.json", env: {} }, []), "settings none → lean.json");
  assert.equal(T.drift({ settings: "/s/lean.json", env: {} }, { settings: "/s/lean.json", env: { M: "1" } }, ["M"]), "env M unset → 1");
  assert.equal(T.drift({ settings: "/s/lean.json", env: { M: "1" } }, { settings: "/s/lean.json", env: { M: "1" } }, ["M"]), null);
});

test("the lead's acts come last; its limit wake uses its own line naming why", () => {
  const cut = (k) => ({ event: "StopFailure", ts: "t", planLimit: true, resetsAt: T0 - 10 * MIN });
  const r = tick({ live: [agent("L"), agent("a")], turns: { [SIDS.L]: cut(), [SIDS.a]: cut() } });
  assert.deepEqual(does(r), ["wake:a", "wake:L"]);
  assert.equal(r.acts[1].line, "[Switchboard · automatic: Restarted]\ncontinue lead (the usage limit reset)");
  assert.equal(r.acts[0].line, R.WAKE.limit);
  // No team: the core line and the plain order.
  const core = tick({ team: null, live: [agent("L"), agent("a")], turns: { [SIDS.L]: cut(), [SIDS.a]: cut() } });
  assert.deepEqual(does(core), ["wake:L", "wake:a"]);
  assert.equal(core.acts[0].line, R.WAKE.limit);
});

test("stop mode: the lead is /exited only once every other agent is gone", () => {
  const stop = { whenQuit: "stop", afterRestart: "resume" };
  const s1 = tick({ live: [agent("L"), agent("a")], crUp: false, power: stop }).state;
  const r = tick({ prev: s1, now: T0 + 3 * MIN, live: [agent("L"), agent("a")], crUp: false, power: stop });
  assert.deepEqual(does(r), ["exit:a"]);
  const r2 = tick({ prev: r.state, now: T0 + 4 * MIN, live: [agent("L")], crUp: false, power: stop });
  assert.deepEqual(does(r2), ["exit:L"]);
});

test("an account switch: the lead's restart carries its wake line; a lane's carries none", () => {
  const s1 = tick({ live: [agent("L"), agent("a")] }).state;
  const r = tick({ prev: s1, account: "n@y.z", live: [agent("L"), agent("a")] });
  assert.deepEqual(does(r), ["restart:a", "restart:L"]);
  assert.equal(r.acts[0].then, undefined);
  assert.equal(r.acts[1].then, "[Switchboard · automatic: Restarted]\ncontinue lead (the account changed)");
  assert.equal(r.acts[1].owe, "restarted");
});

test("a lost Remote Control link: the lead is woken after its restart", () => {
  const s1 = tick({ live: [agent("L", { rc: true, age: 10 * MIN })] }).state;
  // /remote-control first (no restart, so no wake); still off a tick later → the restart, then the wake.
  const c = tick({ prev: s1, live: [agent("L", { rc: false, age: 10 * MIN })] });
  assert.deepEqual(does(c), ["rc:L"]);
  const r = tick({ prev: c.state, live: [agent("L", { rc: false, age: 10 * MIN })] });
  assert.deepEqual(does(r), ["restart:L"]);
  assert.equal(r.acts[0].then, "[Switchboard · automatic: Restarted]\ncontinue lead (its Remote Control link dropped)");
});

test("the lead started again after its session died (not a reboot) is woken with its line", () => {
  const s1 = tick({ live: [agent("L"), agent("a")] }).state;
  const r = tick({ prev: s1, sessionUp: false, live: [] });
  assert.deepEqual(does(r), ["launch:a", "launch:L"]);
  assert.equal(r.state.wakeDue.L, "restarted");
  assert.equal(r.state.wakeDue.a, undefined);
  const r2 = tick({ prev: r.state, live: [agent("L", { pid: 200 }), agent("a", { pid: 201 })] });
  assert.deepEqual(does(r2), ["wake:L"]);
  assert.equal(r2.acts[0].line, "[Switchboard · automatic: Restarted]\ncontinue lead (it was started again)");
});

test("boot round: connected agents only, the lead after the rest or 20 min; closed at 90 min naming who and why", () => {
  const s1 = tick({ live: [agent("L", { rc: true }), agent("a", { rc: true }), agent("b")] }).state;
  const r = tick({ prev: s1, boot: 2, sessionUp: false, live: [] });
  assert.equal(r.state.roundStart, T0);
  assert.deepEqual(r.state.wakeDue, { a: "reboot", b: "reboot", L: "reboot" });
  // a not linked yet (it had a link): not woken; b never had one: woken; the lead waits for a.
  const t1 = T0 + MIN, lv = (o = {}) => [agent("L", { pid: 300, rc: true }), agent("a", { pid: 301, rc: false, ...o }), agent("b", { pid: 302 })];
  const r2 = landed(tick({ prev: r.state, boot: 2, now: t1, live: lv() }), t1);
  assert.deepEqual(does(r2), ["wake:b"]);
  assert.equal(r2.acts[0].line, "[Switchboard · automatic: Restarted]\nboot line");
  // 20 minutes: the lead goes anyway.
  const t2 = T0 + 21 * MIN;
  const r3 = landed(tick({ prev: r2.state, boot: 2, now: t2, live: lv() }), t2);
  assert.deepEqual(does(r3), ["wake:L"]);
  assert.equal(r3.acts[0].line, "[Switchboard · automatic: Restarted]\ncontinue lead (the Mac restarted)");
  // 90 minutes: a, never linked, is dropped with one line.
  const r4 = tick({ prev: r3.state, boot: 2, now: T0 + 91 * MIN, live: lv() });
  assert.deepEqual(r4.acts, []);
  assert.deepEqual(r4.log, ["boot wake round closed after 90 min; not woken: a (not connected)"]);
  assert.equal(r4.state.roundStart, null);
  assert.equal(r4.state.wakeDue.a, undefined);
});

test("boot round: the lead goes once the others are woken", () => {
  const s1 = tick({ live: [agent("L"), agent("a")] }).state;
  const r = tick({ prev: s1, boot: 2, sessionUp: false, live: [] });
  const lv = [agent("L", { pid: 300 }), agent("a", { pid: 301 })];
  const r2 = landed(tick({ prev: r.state, boot: 2, now: T0 + MIN, live: lv }), T0 + MIN);
  assert.deepEqual(does(r2), ["wake:a"]);
  const r3 = landed(tick({ prev: r2.state, boot: 2, now: T0 + 2 * MIN, live: lv }), T0 + 2 * MIN);
  assert.deepEqual(does(r3), ["wake:L"]);
  const r4 = tick({ prev: r3.state, boot: 2, now: T0 + 3 * MIN, live: lv });
  assert.deepEqual(r4.acts, []);
  assert.equal(r4.state.roundStart, null);
});

test("profile drift: restarted once per pane and profile per 30 min; woken only on its own ask", () => {
  const d = (o = {}) => agent("a", { drift: "settings none → lean.json", wantId: "/s/lean.json|", ...o });
  const s1 = tick({ live: [agent("a")] }).state;
  const r = tick({ prev: s1, live: [d()] });
  assert.deepEqual(does(r), ["restart:a"]);
  assert.match(r.acts[0].why, /launch profile changed \(settings none → lean.json\)/);
  assert.equal(r.acts[0].then, undefined);
  // The relaunch didn't take: not again for 30 minutes, then once more.
  assert.deepEqual(tick({ prev: r.state, now: T0 + 10 * MIN, live: [d()] }).acts, []);
  assert.deepEqual(does(tick({ prev: r.state, now: T0 + 31 * MIN, live: [d()] })), ["restart:a"]);
  // A different profile wanted: tried at once. Busy: waits.
  assert.deepEqual(does(tick({ prev: r.state, now: T0 + MIN, live: [d({ wantId: "/s/mockups.json|" })] })), ["restart:a"]);
  assert.deepEqual(tick({ prev: s1, live: [d({ idle: false })] }).acts, []);
  // Its own ask pending: the restart carries the profile line, once per ask.
  const asks = { A: { profile: "mockups", wakePending: true, at: "2026-12-09T02:59:00Z" } };
  const w = tick({ prev: s1, live: [d()], team: { ...TEAM, profileWakes: asks } });
  assert.equal(w.acts[0].then, "[Switchboard · automatic: Restarted]\nprofile mockups");
  assert.deepEqual(w.acts[0].done, { profWoke: ["a", "2026-12-09T02:59:00Z"] });
  assert.equal(w.acts[0].owe, undefined);
  landed(w);
  assert.equal(tick({ prev: w.state, now: T0 + 31 * MIN, live: [d()], team: { ...TEAM, profileWakes: asks } }).acts[0].then, undefined);
});

test("profile ask already met (no drift): marked answered, nothing woken", () => {
  const asks = { a: { profile: "lean", wakePending: true, at: "x" } };
  const r = tick({ live: [agent("a", { drift: null })], team: { ...TEAM, profileWakes: asks } });
  assert.deepEqual(r.acts, []);
  assert.equal(r.state.profWoke.a, "x");
});

// ---- the tick ----

function fakeMac(o = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rst-"));
  const calls = [];
  // The clock moves only when the code sleeps, so a wait for a box that never comes ends at its deadline.
  let clock = T0;
  const d = {
    tmux: async (args) => { calls.push({ args }); if (args[0] === "capture-pane") return "────────────\n❯\u00a0\n────────────\n  ⏵⏵ auto mode on"; if (args[0] === "display-message") return "claude"; return ""; },
    session: "cc", roster: createRoster([{ key: "a", letter: "A", name: "Alpha", env: { M: "1" } }, { key: "L", name: "Lead" }]), claude: "/bin/claude",
    profile: { of: async (row) => (row.env ? { env: row.env } : {}), want: async (row) => ({ env: row.env || {}, settings: o.want || null }) },
    restartOne: async (...a) => { calls.push({ restart: a }); }, ps: o.ps,
    now: () => clock, sleep: async (ms) => { clock += ms || 0; }, statePath: path.join(dir, "state.json"), logPath: path.join(dir, "log.txt"),
    read: async () => ({ now: T0, boot: 1, crUp: true, power: KEEP, account: "x@y.z", sessionUp: true, live: o.live || [], turns: {}, team: o.team }),
    team: o.team,
  };
  if (o.prev) fs.writeFileSync(d.statePath, JSON.stringify(o.prev));
  return { d, calls, dir };
}

test("tick: a hand /clear moves the registry row (temp file then rename) and logs it; no team, no write", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rst-"));
  const reg = path.join(dir, "lane-registry.json");
  fs.writeFileSync(reg, JSON.stringify({ lanes: { A: { sessionId: SIDS.a, model: "m" } } }));
  const prev = { boot: 1, crSeen: true, rows: { a: { sessionId: SIDS.a, cwd: "/w", pane: "%a", pid: 100 } } };
  const m = fakeMac({ prev, team: { ...TEAM, registry: reg }, live: [agent("a", { sessionId: NEW })] });
  await B.tick(m.d);
  assert.deepEqual(JSON.parse(fs.readFileSync(reg, "utf8")), { lanes: { A: { sessionId: NEW, model: "m" } } });
  assert.match(fs.readFileSync(m.d.logPath, "utf8"), /registry A: 1111.* -> 4444.* \(cleared by hand\)/);
  assert.ok(!fs.existsSync(reg + ".tmp"));
  // The state now keeps the pane, so the next /clear can be matched.
  assert.equal(JSON.parse(fs.readFileSync(m.d.statePath, "utf8")).rows.a.pane, "%a");
  fs.writeFileSync(reg, JSON.stringify({ lanes: { A: { sessionId: SIDS.a } } }));
  const m2 = fakeMac({ prev, team: null, live: [agent("a", { sessionId: NEW })] });
  await B.tick(m2.d);
  assert.equal(JSON.parse(fs.readFileSync(reg, "utf8")).lanes.A.sessionId, SIDS.a);
});

test("readMac's drift read: ps args and env against profile.want; unread ps or profile → no drift", async () => {
  const s = { pid: 100, cwd: "/repo dir" };
  const ps = (args, env) => async (a) => (a[0] === "eww" ? env : args);
  const base = { team: TEAM, roster: createRoster([{ key: "a", name: "Alpha", env: { M: "1" } }]) };
  const mk = (o) => ({ ...base, profile: { want: async () => ({ env: { M: "1" }, settings: "/repo dir/.claude/lean.json" }) }, ...o });
  const ok = await B.driftOf(mk({ ps: ps("claude --settings .claude/lean.json --resume x", "claude M=1") }), "a", s);
  assert.deepEqual(ok, { drift: null, wantId: "/repo dir/.claude/lean.json|M=1" });
  const off = await B.driftOf(mk({ ps: ps("claude --resume x", "claude M=1") }), "a", s);
  assert.equal(off.drift, "settings none → lean.json");
  // The same file through a link (the home folder's old name after the move) is no change; another file is.
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cr-drift-")));
  fs.mkdirSync(path.join(dir, "new")); fs.symlinkSync("new", path.join(dir, "old"));
  for (const f of ["lean.json", "other.json"]) fs.writeFileSync(path.join(dir, "new", f), "{}");
  const linked = (f) => B.driftOf(mk({ profile: { want: async () => ({ env: { M: "1" }, settings: path.join(dir, "new", "lean.json") }) }, ps: ps(`claude --settings ${dir}/old/${f} --resume x`, "claude M=1") }), "a", s);
  assert.equal((await linked("lean.json")).drift, null);
  assert.equal((await linked("other.json")).drift, "settings other.json → lean.json");
  const env = await B.driftOf(mk({ ps: ps("claude --settings .claude/lean.json", "claude") }), "a", s);
  assert.equal(env.drift, "env M unset → 1");
  assert.deepEqual(await B.driftOf(mk({ profile: { want: async () => null }, ps: ps("claude", "claude") }), "a", s), {});
  assert.deepEqual(await B.driftOf(mk({ ps: async () => { throw new Error("gone"); } }), "a", s), {});
  assert.deepEqual(await B.driftOf(mk({ team: null }), "a", s), {});
  // Lean start enforced: drift on without a team.
  const lean = await B.driftOf(mk({ team: null, leanEnforce: true, ps: ps("claude --resume x", "claude M=1") }), "a", s);
  assert.equal(lean.drift, "settings none → lean.json");
  assert.deepEqual(await B.driftOf(mk({ team: null, leanEnforce: false, ps: ps("claude --resume x", "claude M=1") }), "a", s), {});
});

test("tick: the lead's account-switch restart types its line once back; missed → owed a 'restarted' wake", async () => {
  const prev = { boot: 1, crSeen: true, rows: { L: { sessionId: SIDS.L, cwd: os.tmpdir(), pane: "%L", pid: 100, account: "x@y.z" } } };
  const m = fakeMac({ prev, team: TEAM, live: [agent("L", { cwd: os.tmpdir() })] });
  m.d.read = async () => ({ now: T0, boot: 1, crUp: true, power: KEEP, account: "n@y.z", sessionUp: true, live: [agent("L", { cwd: os.tmpdir() })], turns: {}, team: TEAM });
  await B.tick(m.d);
  // The fake box never shows typed text, so the line misses: owed.
  assert.ok(m.calls.some((c) => c.restart));
  assert.equal(JSON.parse(fs.readFileSync(m.d.statePath, "utf8")).wakeDue.L, "restarted");
});

test("shadow tick: logs what it would do, drives nothing, writes no registry or signed-out file; a wake counts as done", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rst-"));
  const reg = path.join(dir, "lane-registry.json");
  const regText = JSON.stringify({ lanes: { A: { sessionId: SIDS.a } } });
  fs.writeFileSync(reg, regText);
  // a: cleared by hand (same pane, new id); L: owed a reboot wake; b: its account changed (restart).
  const prev = { boot: 1, crSeen: true, wakeDue: { L: "reboot" },
    rows: { a: { sessionId: SIDS.a, cwd: "/w", pane: "%a", pid: 100, account: "x@y.z" }, L: { sessionId: SIDS.L, cwd: "/w", pane: "%L", pid: 100, account: "x@y.z" },
      b: { sessionId: SIDS.b, cwd: "/w", pane: "%b", pid: 100, account: "o@y.z" } } };
  const live = [agent("a", { sessionId: NEW }), agent("L"), agent("b")];
  const m = fakeMac({ prev, team: { ...TEAM, registry: reg }, live });
  m.d.shadow = true;
  m.d.signedOutPath = path.join(dir, "signed-out.json");
  m.d.read = async () => ({ now: T0, boot: 1, crUp: true, power: KEEP, account: "x@y.z", sessionUp: true, live, turns: {}, signedIn: false, team: { ...TEAM, registry: reg } });
  await B.tick(m.d);
  assert.deepEqual(m.calls.filter((c) => c.restart || (c.args && c.args[0] === "send-keys")), []);
  assert.equal(fs.readFileSync(reg, "utf8"), regText);
  assert.ok(!fs.existsSync(m.d.signedOutPath));
  const log = fs.readFileSync(m.d.logPath, "utf8");
  assert.match(log, /would: registry A: 1111.* -> 4444.* \(cleared by hand\)/);
  assert.match(log, /would: restart b with Remote Control \(the account changed\)/);
  assert.match(log, /would: wake L with "\[Switchboard · automatic: Restarted\]\ncontinue lead \(the Mac restarted\)"/);
  // The wake is applied as landed: not owed again next minute.
  assert.equal((JSON.parse(fs.readFileSync(m.d.statePath, "utf8")).wakeDue || {}).L, undefined);
});

test("actWords: each act in words", () => {
  assert.equal(B.actWords({ do: "restart", key: "a", why: "w", rc: true, stopTasks: true, then: "go" }), 'restart a with Remote Control, stopping its background tasks (w), then type "go"');
  assert.equal(B.actWords({ do: "restart", key: "a", why: "w", keep: "x" }), "restart a (w), then type its text back unsent");
  assert.equal(B.actWords({ do: "launch", key: "a", row: { sessionId: "s" } }), "start a in its window, resuming s");
  assert.equal(B.actWords({ do: "enter", key: "a", why: "w" }), "press Enter in a (w)");
  assert.equal(B.actWords({ do: "exit", key: "a", why: "w" }), "stop a (w)");
});

test("#63 repoint: never onto a dead pane (the agent absent from live)", () => {
  const reg = { lanes: { FIXER: { sessionId: SIDS.a } } };
  assert.deepEqual(T.repoint(reg, { Fixer: { sessionId: SIDS.a, pane: "%9" } }, []), []);
});

test("a clear waiting on the pane: no restart (account, profile, link), no wake; all of it once the clear is done", () => {
  const s1 = tick({ live: [agent("a")] }).state, on = { clearing: true };
  assert.deepEqual(does(tick({ prev: s1, live: [agent("a", { drift: "settings x → y", wantId: "w", ...on })] })), []);
  assert.deepEqual(does(tick({ prev: s1, live: [agent("a", { drift: "settings x → y", wantId: "w" })] })), ["restart:a"]);
  const sw = tick({ prev: s1, account: "n@y.z", live: [agent("a", on)] });
  assert.deepEqual(does(sw), []);
  assert.ok(sw.log.some((l) => /not restarted yet \(its own clear is waiting\)/.test(l)));
  assert.deepEqual(does(tick({ prev: sw.state, account: "n@y.z", live: [agent("a")] })), ["restart:a"]);
  const cut = { [SIDS.a]: { event: "StopFailure", ts: "t", planLimit: true, resetsAt: T0 - 10 * MIN } };
  assert.deepEqual(does(tick({ prev: s1, live: [agent("a", on)], turns: cut })), []);
  assert.deepEqual(does(tick({ prev: s1, live: [agent("a")], turns: cut })), ["wake:a"]);
});
