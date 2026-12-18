"use strict";
// The background restarter's plan (src/lib/restarter.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const R = require("../src/lib/restarter");

const SID1 = "11111111-1111-1111-1111-111111111111", SID2 = "22222222-2222-2222-2222-222222222222";
const KEEP = { whenQuit: "keep", afterRestart: "resume" };
const T0 = Date.parse("2026-12-09T03:00:00Z");
const agent = (key, o = {}) => ({ key, pane: "%1", pid: 100, sessionId: key === "a" ? SID1 : SID2, cwd: "/w", name: key.toUpperCase(), rc: false, idle: true, empty: true, ...o });
const tick = (o) => R.plan({ now: T0, boot: 1, crUp: true, power: KEEP, account: "x@y.z", sessionUp: true, live: [], turns: {}, prev: null, ...o });
const does = (r) => r.acts.map((x) => `${x.do}:${x.key}`);
// The bin's part: every wake (and a restart's follow-up line) landed, so its `done` is applied.
const GAINING = "the agents' session is still gaining windows (another starter); nothing started this tick";
const landed = (r) => { for (const x of r.acts) if (x.done) R.applyDone(r.state, x.done, T0); return r; };

test("readPower: defaults per field", () => {
  const NORC = { rc: { app: null, by: {} } };
  assert.deepEqual(R.readPower(""), { ...KEEP, ...NORC });
  assert.deepEqual(R.readPower("{bad"), { ...KEEP, ...NORC });
  assert.deepEqual(R.readPower('{"whenQuit":"stop","afterRestart":"wait"}'), { whenQuit: "stop", afterRestart: "wait", ...NORC });
  assert.deepEqual(R.readPower('{"whenQuit":"x"}'), { ...KEEP, ...NORC });
  assert.deepEqual(R.readPower('{"remoteControl":"off","remoteControlAgents":{"a":"on","b":"maybe"}}').rc, { app: "off", by: { a: "on" } });
});

test("a first tick records each agent on the live account and does nothing", () => {
  const r = tick({ live: [agent("a"), agent("b")] });
  assert.deepEqual(r.acts, []);
  assert.equal(r.state.rows.a.account, "x@y.z");
  assert.equal(r.state.rows.a.sessionId, SID1);
  assert.equal(r.state.crSeen, true);
});

test("an account switch restarts idle, empty agents only, three tries at most", () => {
  const s1 = tick({ live: [agent("a"), agent("b", { idle: false })] }).state;
  const r = tick({ prev: s1, account: "n@y.z", live: [agent("a"), agent("b", { idle: false })] });
  assert.deepEqual(does(r), ["restart:a"]);
  // Same process still there (the restart didn't take): tries 2, 3, then left with one log line.
  let s = r.state;
  for (let i = 0; i < 2; i++) { const x = tick({ prev: s, account: "n@y.z", live: [agent("a")] }); assert.deepEqual(does(x), ["restart:a"]); s = x.state; }
  const last = tick({ prev: s, account: "n@y.z", live: [agent("a")] });
  assert.deepEqual(last.acts, []);
  assert.equal(last.log.length, 1);
  assert.equal(tick({ prev: last.state, account: "n@y.z", live: [agent("a")] }).log.length, 0);
});

test("a new process after the switch is on the new account: nothing more", () => {
  const s1 = tick({ live: [agent("a")] }).state;
  const s2 = tick({ prev: s1, account: "n@y.z", live: [agent("a")] }).state;
  const r = tick({ prev: s2, account: "n@y.z", live: [agent("a", { pid: 200 })] });
  assert.deepEqual(r.acts, []);
  assert.equal(r.state.rows.a.account, "n@y.z");
  assert.equal(r.state.tries.a, undefined);
});

test("an unknown account never restarts anything", () => {
  const s1 = tick({ live: [agent("a")] }).state;
  assert.deepEqual(tick({ prev: s1, account: null, live: [agent("a")] }).acts, []);
});

test("a window closed by hand while the session lives stays closed", () => {
  const s1 = tick({ live: [agent("a"), agent("b")] }).state;
  const r = tick({ prev: s1, live: [agent("a")] });
  assert.deepEqual(r.acts, []);
  assert.equal(r.state.rows.b, undefined);
});

test("after a reboot every row comes back with --resume, then each is woken once idle and empty", () => {
  const s1 = tick({ live: [agent("a"), agent("b")] }).state;
  const r = tick({ prev: s1, boot: 2, crUp: false, sessionUp: false, live: [] });
  assert.deepEqual(does(r), ["launch:a", "launch:b"]);
  assert.equal(r.acts[0].row.sessionId, SID1);
  const w = landed(tick({ prev: r.state, boot: 2, live: [agent("a", { pid: 300 }), agent("b", { pid: 301, empty: false })] }));
  assert.deepEqual(does(w), ["wake:a"]);
  assert.equal(w.acts[0].line, R.WAKE.reboot);
  const w2 = landed(tick({ prev: w.state, boot: 2, live: [agent("a", { pid: 300 }), agent("b", { pid: 301 })] }));
  assert.deepEqual(does(w2), ["wake:b"]);
  assert.deepEqual(tick({ prev: w2.state, boot: 2, live: [agent("a", { pid: 300 }), agent("b", { pid: 301 })] }).acts, []);
});

test("a relaunched window not yet running Claude Code keeps its row and its wake", () => {
  const s1 = tick({ live: [agent("a")] }).state;
  const r = tick({ prev: s1, boot: 2, crUp: false, sessionUp: false, live: [] });
  const starting = tick({ prev: r.state, boot: 2, windows: ["a"], live: [] });
  assert.deepEqual(starting.acts, []);
  assert.ok(starting.state.rows.a);
  assert.equal(starting.state.wakeDue.a, "reboot");
  assert.deepEqual(does(tick({ prev: starting.state, boot: 2, windows: ["a"], live: [agent("a", { pid: 7 })] })), ["wake:a"]);
});

// The first real reboot (12-09): another starter had the session up with some windows first; the rest were forgotten
// as "closed by hand" and no wake was owed. Every row: woken, started only when it has no process and no window.
test("a reboot with the session already up: nothing forgotten, a line per row, all woken", () => {
  const c = (k, sid) => agent(k, { sessionId: sid, pane: `%${k}` });
  const SID3 = "33333333-3333-3333-3333-333333333333";
  const s1 = tick({ live: [agent("a"), agent("b"), c("c", SID3)] }).state;
  // The first tick after the boot cannot tell a session still being built from a finished one: it starts nothing.
  const first = tick({ prev: s1, boot: 2, windows: ["a", "b"], live: [agent("a", { pid: 9, idle: false })] });
  assert.deepEqual([first.acts, first.state.bootDue, first.log], [[], true, [GAINING]]);
  assert.deepEqual(Object.keys(first.state.rows).sort(), ["a", "b", "c"]);
  const r = tick({ prev: first.state, boot: 2, now: T0 + 60000, windows: ["a", "b"], live: [agent("a", { pid: 9, idle: false })] });
  assert.deepEqual(does(r), ["launch:c"]);
  assert.equal(r.acts[0].why, "the Mac restarted");
  assert.deepEqual(Object.keys(r.state.rows).sort(), ["a", "b", "c"]);
  assert.deepEqual(r.state.wakeDue, { a: "reboot", b: "reboot", c: "reboot" });
  assert.deepEqual(r.log, ["a: already running after the restart; wake owed", "b: its window is open after the restart, not running yet; wake owed"]);
  const w = tick({ prev: r.state, boot: 2, windows: ["a", "b", "c"], live: [agent("a", { pid: 9 }), agent("b", { pid: 10 }), c("c", SID3)] });
  assert.deepEqual(does(w).sort(), ["wake:a", "wake:b", "wake:c"]);
});

// The 12-11 reboot: the tick ran while a login job was still opening the agents' windows (4 of 12 up) and would have
// started the other 8 a second time. Nothing is started until the window count holds across two ticks.
test("a reboot with another starter still opening windows: nothing started until the count holds", () => {
  const SIDS = ["a", "b", "c", "d"].map((k, i) => `${i + 1}`.repeat(8) + "-1111-1111-1111-111111111111");
  const c = (k, o = {}) => agent(k, { sessionId: SIDS["abcd".indexOf(k)], pane: `%${k}`, ...o });
  const s1 = tick({ windows: ["a", "b", "c", "d"], live: [c("a"), c("b"), c("c"), c("d")] }).state;
  // 1 of 4 up.
  const t1 = tick({ prev: s1, boot: 2, windows: ["a"], live: [c("a", { pid: 9 })] });
  assert.deepEqual([t1.acts, t1.state.bootDue, t1.log], [[], true, [GAINING]]);
  // 3 of 4: the count moved since the last tick.
  const t2 = tick({ prev: t1.state, boot: 2, now: T0 + 60000, windows: ["a", "b", "c"], live: [c("a", { pid: 9 }), c("b", { pid: 10 })] });
  assert.deepEqual([t2.acts, t2.state.bootDue, t2.log], [[], true, [GAINING]]);
  // All 4 up: no row is left to start, so the pass runs at once and every row is owed its wake.
  const t3 = tick({ prev: t2.state, boot: 2, now: T0 + 120000, windows: ["a", "b", "c", "d"], live: [c("a", { pid: 9 }), c("b", { pid: 10 }), c("c", { pid: 11, idle: false }), c("d", { pid: 12, idle: false })] });
  assert.equal(t3.state.bootDue, false);
  assert.deepEqual(does(t3).sort(), ["wake:a", "wake:b"]);
  assert.deepEqual(t3.state.wakeDue, { a: "reboot", b: "reboot", c: "reboot", d: "reboot" });
  // The other starter stopped at 3 of 4: the count held for a tick, so the fourth is this restarter's to start.
  const u3 = tick({ prev: t2.state, boot: 2, now: T0 + 120000, windows: ["a", "b", "c"], live: [c("a", { pid: 9 }), c("b", { pid: 10 }), c("c", { pid: 11 })] });
  assert.deepEqual(does(u3), ["launch:d"]);
  // Its own launch is counted: the next tick's four windows are not "still gaining".
  assert.equal(u3.state.wins, 4);
});

// After a boot the ticks come every 15 s (bootBusy): the same count on two ticks 15 s apart is not yet "held".
test("fast ticks after a boot: the window count must hold 30 s, not one 15 s tick", () => {
  const SID3 = "33333333-3333-3333-3333-333333333333";
  const s1 = tick({ windows: ["a", "c"], live: [agent("a"), agent("c", { sessionId: SID3, pane: "%c" })] }).state;
  const at = (prev, ms) => tick({ prev, boot: 2, now: T0 + ms, windows: ["a"], live: [agent("a", { pid: 9, idle: false })] });
  const t0 = at(s1, 0), t15 = at(t0.state, 15000), t30 = at(t15.state, 30000);
  assert.deepEqual([t0.acts, t0.log], [[], [GAINING]]);
  assert.deepEqual([t15.acts, t15.state.bootDue, t15.log], [[], true, [GAINING]], "15 s unchanged: another starter may be between windows");
  assert.deepEqual(does(t30), ["launch:c"], "30 s unchanged: this restarter's to start");
  // A window added at 15 s starts the 30 s over.
  const u15 = tick({ prev: t0.state, boot: 2, now: T0 + 15000, windows: ["a", "x"], live: [agent("a", { pid: 9, idle: false })] });
  const u30 = tick({ prev: u15.state, boot: 2, now: T0 + 30000, windows: ["a", "x"], live: [agent("a", { pid: 9, idle: false })] });
  assert.deepEqual([u30.acts, u30.log], [[], [GAINING]]);
  assert.equal(R.GAIN_HOLD_MS, 30000);
});

test("fast ticks: a window at a shell is started in only after 45 s there", () => {
  const s1 = tick({ windows: ["a"], live: [agent("a")] }).state;
  const t1 = tick({ prev: s1, now: T0 + 60000, windows: ["a"], shells: ["a"], live: [] });
  const t2 = tick({ prev: t1.state, now: T0 + 75000, windows: ["a"], shells: ["a"], live: [] });
  assert.deepEqual(t2.acts, []);
  const t3 = tick({ prev: t2.state, now: T0 + 90000, windows: ["a"], shells: ["a"], live: [] });
  assert.deepEqual(t3.acts, []);
  assert.deepEqual(does(tick({ prev: t3.state, now: T0 + 105000, windows: ["a"], shells: ["a"], live: [] })), ["launch:a"]);
});

test("bootBusy: a relaunch pass or a boot wake still owed, within 10 minutes of the boot", () => {
  const boot = 1765000000, t = boot * 1000;
  assert.equal(R.bootBusy({ boot, bootDue: true, wakeDue: {} }, t + 60000), true);
  assert.equal(R.bootBusy({ boot, bootDue: false, wakeDue: { a: "reboot" } }, t + 60000), true);
  assert.equal(R.bootBusy({ boot, bootDue: false, wakeDue: { a: "restarted" } }, t + 60000), false, "only a boot's own wakes");
  assert.equal(R.bootBusy({ boot, bootDue: false, wakeDue: {} }, t + 60000), false);
  assert.equal(R.bootBusy({ boot, bootDue: true, wakeDue: { a: "reboot" } }, t + R.FAST_BOOT_MS), false, "a held or busy boot stops costing after the cap");
  assert.equal(R.bootBusy({ boot: null, bootDue: true }, t), false, "boot time unread");
  assert.equal(R.bootBusy(null, t), false);
});

test("a session still gaining windows: an agent at a shell is not started in it, then is", () => {
  const s1 = tick({ windows: ["a"], live: [agent("a")] }).state;
  const t1 = tick({ prev: s1, windows: ["a"], shells: ["a"], live: [] });
  const t2 = tick({ prev: t1.state, now: T0 + 60000, windows: ["a", "x"], shells: ["a"], live: [] });
  assert.deepEqual(t2.acts, []);
  assert.deepEqual(does(tick({ prev: t2.state, now: T0 + 120000, windows: ["a", "x"], shells: ["a"], live: [] })), ["launch:a"]);
});

test("afterRestart wait carries the reboot to the first run tick: launched and woken as a reboot", () => {
  const WAIT = { whenQuit: "keep", afterRestart: "wait" };
  const s1 = tick({ live: [agent("a")], power: WAIT }).state;
  const h = tick({ prev: s1, boot: 2, crUp: false, sessionUp: false, power: WAIT });
  assert.equal(h.state.bootDue, true);
  const r = tick({ prev: h.state, boot: 2, crUp: true, sessionUp: false, power: WAIT });
  assert.deepEqual(does(r), ["launch:a"]);
  assert.equal(r.acts[0].why, "the Mac restarted");
  assert.equal(r.state.wakeDue.a, "reboot");
  assert.equal(r.state.bootDue, false);
});

test("the session gone without a reboot: relaunched, never woken", () => {
  const s1 = tick({ live: [agent("a")] }).state;
  const r = tick({ prev: s1, sessionUp: false, live: [] });
  assert.deepEqual(does(r), ["launch:a"]);
  assert.deepEqual(tick({ prev: r.state, live: [agent("a", { pid: 5 })] }).acts, []);
});

test("afterRestart wait: nothing starts after a reboot until Control Room answers", () => {
  const WAIT = { whenQuit: "keep", afterRestart: "wait" };
  const s1 = tick({ live: [agent("a")], power: WAIT }).state;
  const h = tick({ prev: s1, boot: 2, crUp: false, sessionUp: false, power: WAIT });
  assert.equal(h.mode, "hold");
  assert.deepEqual(h.acts, []);
  assert.ok(h.state.rows.a, "the row is kept while held");
  assert.deepEqual(does(tick({ prev: h.state, boot: 2, crUp: true, sessionUp: false, power: WAIT })), ["launch:a"]);
});

test("whenQuit stop: hold 2 minutes, then /exit idle agents; relaunch when Control Room is back", () => {
  const STOP = { whenQuit: "stop", afterRestart: "resume" };
  const s1 = tick({ live: [agent("a"), agent("b", { idle: false })], power: STOP }).state;
  const h = tick({ prev: s1, now: T0 + 60000, crUp: false, power: STOP, live: [agent("a"), agent("b", { idle: false })] });
  assert.equal(h.mode, "hold");
  const s = tick({ prev: h.state, now: T0 + 60000 + R.GRACE_MS, crUp: false, power: STOP, live: [agent("a"), agent("b", { idle: false })] });
  assert.deepEqual(does(s), ["exit:a"]);
  // a is gone now (a shell pane), b still busy; neither is forgotten as "closed by hand".
  const s2 = tick({ prev: s.state, now: T0 + 400000, crUp: false, power: STOP, live: [agent("b")] });
  assert.deepEqual(does(s2), ["exit:b"]);
  const back = tick({ prev: s2.state, now: T0 + 500000, crUp: true, power: STOP, live: [] });
  assert.deepEqual(does(back).sort(), ["launch:a", "launch:b"]);
  assert.equal(back.acts.some((x) => x.do === "wake"), false);
  assert.deepEqual(back.state.wakeDue, {});
});

test("the usage limit: woken once, 2 minutes after its reset, idle and empty", () => {
  const ts = "2026-12-09T02:00:00Z", resetsAt = T0 + 600000;
  const turns = { [SID1]: { event: "StopFailure", ts, planLimit: true, resetsAt } };
  const s1 = tick({ live: [agent("a")], turns }).state;
  assert.deepEqual(tick({ prev: s1, now: resetsAt + 60000, live: [agent("a")], turns }).acts, []);
  const w = landed(tick({ prev: s1, now: resetsAt + R.LIMIT_GRACE_MS, live: [agent("a")], turns }));
  assert.deepEqual(does(w), ["wake:a"]);
  assert.equal(w.acts[0].line, R.WAKE.limit);
  assert.deepEqual(tick({ prev: w.state, now: resetsAt + 300000, live: [agent("a")], turns }).acts, []);
  // A prompt after the cut-off answers it.
  assert.deepEqual(tick({ prev: s1, now: resetsAt + 300000, live: [agent("a")], turns: { [SID1]: { event: "UserPromptSubmit", ts } } }).acts, []);
  // No reset time: logged once, never woken.
  const n = tick({ prev: s1, now: resetsAt + 300000, live: [agent("a")], turns: { [SID1]: { ...turns[SID1], resetsAt: null } } });
  assert.deepEqual(n.acts, []);
  assert.equal(n.log.length, 1);
});

test("turnEnds keeps each session's latest turn event", () => {
  const L = (o) => JSON.stringify(o);
  const t = R.turnEnds([L({ event: "StopFailure", session_id: "s", plan_limit: true, ts: "1" }), "junk",
    L({ event: "PostToolUse", session_id: "s" }), L({ event: "StopFailure", session_id: "q", plan_limit: true, ts: "2", transcript_path: "/t" }),
    L({ event: "UserPromptSubmit", session_id: "s", ts: "3" })]);
  assert.equal(t.s.event, "UserPromptSubmit");
  assert.deepEqual(t.q, { event: "StopFailure", ts: "2", planLimit: true, transcript: "/t" });
});

test("plistXml escapes its paths and runs every 60 s as node", () => {
  const x = R.plistXml({ label: "local.restarter", exec: "/Applications/A & B.app/Contents/MacOS/A", script: "/s.js", logFile: "/l" });
  assert.match(x, /A &amp; B\.app/);
  assert.match(x, /<key>StartInterval<\/key><integer>60<\/integer>/);
  assert.match(x, /ELECTRON_RUN_AS_NODE/);
});

test("an agent that kept its background work is not asked to exit again while its process lives", () => {
  const STOP = { whenQuit: "stop", afterRestart: "resume" };
  const s1 = tick({ live: [agent("a")] }).state;
  const s2 = tick({ prev: s1, crUp: false, power: STOP, live: [agent("a")] }).state;
  const r = tick({ prev: s2, crUp: false, power: STOP, now: T0 + R.GRACE_MS, live: [agent("a")] });
  assert.deepEqual(does(r), ["exit:a"]);
  const held = { ...r.state, held: { a: 100 } };
  assert.deepEqual(tick({ prev: held, crUp: false, power: STOP, now: T0 + R.GRACE_MS + 60000, live: [agent("a")] }).acts, []);
  // A new process (pid changed) is asked once its box read empty two ticks; Control Room back clears the hold.
  const n1 = tick({ prev: held, crUp: false, power: STOP, now: T0 + R.GRACE_MS + 60000, live: [agent("a", { pid: 101 })] });
  assert.deepEqual(n1.acts, []);
  assert.deepEqual(does(tick({ prev: n1.state, crUp: false, power: STOP, now: T0 + R.GRACE_MS + 120000, live: [agent("a", { pid: 101 })] })), ["exit:a"]);
  assert.deepEqual(tick({ prev: held, live: [agent("a")] }).state.held, {});
});

// Stage 1 of the lanes watchdog's jobs moving into the restarter (approved 2026-12-08 10:30 PM CST).

test("account = email|org: an old email-only row on the same email is not a switch", () => {
  const s1 = tick({ account: "x@y.z", live: [agent("a")] }).state;
  const r = tick({ prev: s1, account: "x@y.z|org1", live: [agent("a")] });
  assert.deepEqual(r.acts, []);
  assert.equal(r.state.rows.a.account, "x@y.z|org1");
  // Another org under the same email is a switch.
  assert.deepEqual(does(tick({ prev: r.state, account: "x@y.z|org2", live: [agent("a")] })), ["restart:a"]);
  assert.equal(R.sameAccount("x@y.z|org1", "x@y.z|org2"), false);
});

test("half-typed text: restarted once the same line sat there a tick, and typed back", () => {
  const s1 = tick({ live: [agent("a")] }).state;
  const t1 = tick({ prev: s1, account: "n@y.z", live: [agent("a", { box: "half a thought" })] });
  assert.deepEqual(t1.acts, [], "first sight of the text: wait a tick");
  assert.ok(!JSON.stringify(t1.state).includes("half a thought"), "the state file never holds the text");
  const t2 = tick({ prev: t1.state, account: "n@y.z", live: [agent("a", { box: "half a thought!" })] });
  assert.deepEqual(t2.acts, [], "still changing");
  const t3 = tick({ prev: t2.state, account: "n@y.z", live: [agent("a", { box: "half a thought!" })] });
  assert.deepEqual(does(t3), ["restart:a"]);
  assert.equal(t3.acts[0].keep, "half a thought!");
  // A box that isn't one plain line (null) never restarts.
  assert.deepEqual(tick({ prev: t2.state, account: "n@y.z", live: [agent("a", { box: null })] }).acts, []);
});

test("a wake still needs an empty box; text never gets a wake line", () => {
  const s1 = { ...tick({ live: [agent("a")] }).state, wakeDue: { a: "reboot" } };
  const t1 = tick({ prev: s1, live: [agent("a", { box: "mine" })] });
  const t2 = tick({ prev: t1.state, live: [agent("a", { box: "mine" })] });
  assert.deepEqual(t2.acts, []);
});

test("Remote Control lost: a process ≥ 3 min old restarted with it, three tries, then left; a link clears the count", () => {
  const s1 = tick({ live: [agent("a", { rc: true, age: 600000 })] }).state;
  assert.deepEqual(tick({ prev: s1, live: [agent("a", { rc: false, age: 60000 })] }).acts, [], "a new process gets 3 minutes");
  // First /remote-control, once per process; still off a tick later → the restarts.
  const c = tick({ prev: s1, live: [agent("a", { rc: false, age: 600000 })] });
  assert.deepEqual(does(c), ["rc:a"]);
  assert.deepEqual(tick({ prev: c.state, live: [agent("a", { rc: false, age: 600000, empty: false, box: "half" })] }).acts.length, 0, "text in its box: nothing typed, not restarted yet (it isn't unchanged since last tick)");
  let s = c.state;
  for (let i = 0; i < 3; i++) {
    const x = tick({ prev: s, live: [agent("a", { rc: false, age: 600000 })] });
    assert.deepEqual(does(x), ["restart:a"]);
    assert.equal(x.state.waits.a, "rc");
    assert.equal(x.acts[0].rc, true);
    s = x.state;
  }
  const last = tick({ prev: s, live: [agent("a", { rc: false, age: 600000 })] });
  assert.deepEqual(last.acts, []);
  assert.equal(last.log.length, 1);
  const linked = tick({ prev: s, live: [agent("a", { rc: true, age: 600000 })] });
  assert.equal(linked.state.rcTries.a, undefined);
  // Never had one: nothing.
  const n1 = tick({ live: [agent("b", { age: 600000 })] }).state;
  assert.deepEqual(tick({ prev: n1, live: [agent("b", { age: 600000 })] }).acts, []);
});

test("Claude Code exited in an open window: relaunched there after two ticks at a shell, once per 10 minutes", () => {
  const s1 = tick({ live: [agent("a")] }).state;
  const t1 = tick({ prev: s1, windows: ["a"], shells: ["a"], live: [] });
  assert.deepEqual(t1.acts, []);
  assert.ok(t1.state.rows.a, "the row is kept");
  const t2 = tick({ prev: t1.state, now: T0 + 60000, windows: ["a"], shells: ["a"], live: [] });
  assert.deepEqual(does(t2), ["launch:a"]);
  assert.equal(t2.acts[0].row.sessionId, SID1);
  // It died again at once: not again inside 10 minutes.
  const t3 = tick({ prev: t2.state, now: T0 + 120000, windows: ["a"], shells: ["a"], live: [] });
  const t4 = tick({ prev: t3.state, now: T0 + 180000, windows: ["a"], shells: ["a"], live: [] });
  assert.deepEqual([...t3.acts, ...t4.acts], []);
  const t5 = tick({ prev: t4.state, now: T0 + 60000 + R.SHELL_RETRY_MS, windows: ["a"], shells: ["a"], live: [] });
  assert.deepEqual(does(t5), ["launch:a"]);
});

test("a window stopped by Quit and restart's stop is not relaunched as an exited one", () => {
  const STOP = { whenQuit: "stop", afterRestart: "resume" };
  const s1 = tick({ live: [agent("a")], power: STOP }).state;
  const s2 = tick({ prev: s1, crUp: false, power: STOP, now: T0 + R.GRACE_MS, live: [agent("a")] }).state;
  const h1 = tick({ prev: s2, crUp: false, power: STOP, now: T0 + R.GRACE_MS + 60000, windows: ["a"], shells: ["a"], live: [] });
  const h2 = tick({ prev: h1.state, crUp: false, power: STOP, now: T0 + R.GRACE_MS + 120000, windows: ["a"], shells: ["a"], live: [] });
  assert.deepEqual([...h1.acts, ...h2.acts], []);
});

test("the login-done screen two ticks running: Enter once", () => {
  const s1 = tick({ live: [agent("a")] }).state;
  const t1 = tick({ prev: s1, live: [agent("a", { idle: false, login: true })] });
  assert.deepEqual(t1.acts, []);
  const t2 = tick({ prev: t1.state, live: [agent("a", { idle: false, login: true })] });
  assert.deepEqual(does(t2), ["enter:a"]);
  assert.deepEqual(tick({ prev: t2.state, live: [agent("a", { idle: false, login: true })] }).acts, [], "then a tick to see it go");
});

test("account switch: background-only busy 5 minutes → restarted with its tasks stopped; outside a switch, never", () => {
  const s1 = tick({ live: [agent("a")] }).state;
  const bg = agent("a", { idle: false, bgOnly: true, box: "" });
  const t1 = tick({ prev: s1, account: "n@y.z", live: [bg] });
  assert.deepEqual(t1.acts, []);
  const t2 = tick({ prev: t1.state, now: T0 + R.BG_GRACE_MS - 1000, account: "n@y.z", live: [bg] });
  assert.deepEqual(t2.acts, []);
  const t3 = tick({ prev: t2.state, now: T0 + R.BG_GRACE_MS, account: "n@y.z", live: [bg] });
  assert.deepEqual(does(t3), ["restart:a"]);
  assert.equal(t3.acts[0].stopTasks, true);
  // It said "Ready to switch." with the task still running: no wait.
  const said = tick({ prev: s1, account: "n@y.z", live: [bg], turns: { [bg.sessionId]: { event: "Stop", ts: "1", saidReady: true } } });
  assert.deepEqual(does(said), ["restart:a"]);
  assert.equal(said.acts[0].stopTasks, true);
  assert.equal(R.turnEnds([JSON.stringify({ event: "Stop", session_id: "s", signoff: "switch", ts: "1" })]).s.saidReady, true);
  assert.equal(R.turnEnds([JSON.stringify({ event: "Stop", session_id: "s", signoff: "switch", ts: "1" }), JSON.stringify({ event: "Stop", session_id: "s", signoff: null, ts: "2" })]).s.saidReady, undefined);
  // A real turn in between resets the clock.
  const busy = tick({ prev: t1.state, now: T0 + 120000, account: "n@y.z", live: [agent("a", { idle: false })] });
  assert.deepEqual(tick({ prev: busy.state, now: T0 + R.BG_GRACE_MS, account: "n@y.z", live: [bg] }).acts, []);
  // No switch: never.
  const q = tick({ prev: s1, live: [bg] });
  assert.deepEqual(tick({ prev: q.state, now: T0 + 3600000, live: [bg] }).acts, []);
});

test("cut off by the limit, then the account switched: woken right after the restart, never again by the reset", () => {
  const ts = "2026-12-09T02:00:00Z", resetsAt = T0 + 3600000;
  const turns = { [SID1]: { event: "StopFailure", ts, planLimit: true, resetsAt } };
  const s1 = tick({ live: [agent("a")], turns }).state;
  const r = landed(tick({ prev: s1, account: "n@y.z", live: [agent("a")], turns }));
  assert.deepEqual(does(r), ["restart:a"]);
  assert.equal(r.acts[0].then, R.WAKE.limitSwitched);
  assert.deepEqual(tick({ prev: r.state, now: resetsAt + 600000, account: "n@y.z", live: [agent("a", { pid: 900 })], turns }).acts, []);
});

// Stage 3b: the Integrator's review of eeff9ad (2026-12-08 10:41 PM CST).

test("a wake that didn't land is owed again next tick; marked only once it lands", () => {
  const s1 = { ...tick({ live: [agent("a")] }).state, wakeDue: { a: "reboot" } };
  const t1 = tick({ prev: s1, live: [agent("a")] });
  assert.deepEqual(does(t1), ["wake:a"]);
  assert.deepEqual(t1.acts[0].done, { wakeDue: "a" });
  assert.equal(t1.state.wakeDue.a, "reboot", "not marked by the plan");
  const t2 = landed(tick({ prev: t1.state, live: [agent("a")] }));
  assert.deepEqual(does(t2), ["wake:a"], "tried again");
  assert.deepEqual(tick({ prev: t2.state, live: [agent("a")] }).acts, []);
  // The limit's wake the same way.
  const ts = "t", resetsAt = T0 - R.LIMIT_GRACE_MS, turns = { [SID1]: { event: "StopFailure", ts, planLimit: true, resetsAt } };
  const l1 = tick({ live: [agent("a")], turns });
  assert.deepEqual(does(l1), ["wake:a"]);
  assert.deepEqual(does(tick({ prev: l1.state, live: [agent("a")], turns })), ["wake:a"]);
  assert.deepEqual(tick({ prev: landed(l1).state, live: [agent("a")], turns }).acts, []);
});

test("a switched agent's wake owed as wakeDue limitSwitched gets that line", () => {
  const s1 = { ...tick({ live: [agent("a")] }).state, wakeDue: { a: "limitSwitched" } };
  const t = tick({ prev: s1, live: [agent("a")] });
  assert.equal(t.acts[0].line, R.WAKE.limitSwitched);
});

test("limitNotice: the latest turn's notice only (the watchdog's cases)", () => {
  const cut = "❯ continue the trims\n⏺ Working\n  ⎿  You've hit your session limit · resets 11:50am (America/Chicago)\n     /usage-credits to request more usage from your admin.\n✻ Cooked for 0s · done 11:26 AM\n──\n❯ \n──\n  ⏵⏵ auto";
  assert.equal(R.limitNotice(cut), "11:50am");
  assert.equal(R.limitNotice(cut.replace("✻ Cooked", "❯ continue — your last turn was cut off\n⏺ ok\n✻ Cooked")), null, "answered");
  assert.equal(R.limitNotice("❯ x\n⏺ done\n──\n❯ \n"), null);
});

test("no cut-off event (the hook failed): the screen's notice, anchored when first seen, wakes after its reset", () => {
  // 10:00 PM Central; the notice says 11pm.
  const at = Date.parse("2026-12-09T04:00:00Z");
  const a = agent("a", { notice: "11pm" });
  const s1 = tick({ now: at, live: [a], turns: { [SID1]: { event: "UserPromptSubmit", ts: "t" } } });
  assert.deepEqual(s1.acts, []);
  const id = Object.keys(s1.state.noticeSeen)[0];
  assert.equal(s1.state.noticeSeen[id], at);
  assert.deepEqual(tick({ prev: s1.state, now: at + 3600000, live: [a] }).acts, [], "at the reset: still the grace");
  const w = tick({ prev: s1.state, now: at + 3600000 + R.LIMIT_GRACE_MS, live: [a] });
  assert.deepEqual(does(w), ["wake:a"]);
  assert.equal(w.acts[0].line, R.WAKE.limit);
  assert.deepEqual(tick({ prev: landed(w).state, now: at + 3600000 + R.LIMIT_GRACE_MS + 60000, live: [a] }).acts, []);
  // A month-dated reset (Dec 10, 9am Central = 15:00Z): waited for, then woken after it.
  const md = agent("a", { notice: "Dec 10, 9am" });
  const d = tick({ now: at, live: [md] });
  assert.deepEqual(d.acts, []);
  assert.deepEqual(d.log, []);
  assert.deepEqual(tick({ prev: d.state, now: Date.parse("2026-12-10T14:59:00Z"), live: [md] }).acts, []);
  assert.deepEqual(does(tick({ prev: d.state, now: Date.parse("2026-12-10T15:00:00Z") + R.LIMIT_GRACE_MS, live: [md] })), ["wake:a"]);
  // An unreadable one: logged once, not woken.
  const u = tick({ now: at, live: [agent("a", { notice: "soon" })] });
  assert.deepEqual(u.acts, []);
  assert.match(u.log[0], /no reset time it can read/);
  // A screen cut-off on an account switch gets the follow-up line.
  const s0 = tick({ now: at, live: [agent("a")] }).state;
  const sw = tick({ prev: s0, now: at, account: "n@y.z", live: [a] });
  assert.equal(sw.acts[0].then, R.WAKE.limitSwitched);
  assert.match(sw.acts[0].done.woke, /\|screen\|/);
});

// Stage 4 (watchdog move): the watchdog's self-test cases twinned here.

test("#94/#96 stop: text in the box → nothing; the box read empty on the last tick too before /exit", () => {
  const STOP = { whenQuit: "stop", afterRestart: "resume" };
  const late = T0 + R.GRACE_MS + 60000;
  const s1 = tick({ live: [agent("a")] }).state;
  const s2 = tick({ prev: s1, crUp: false, power: STOP, live: [agent("a", { empty: false, box: "half-typed" })] }).state;
  // #94: text in the box now → nothing.
  assert.deepEqual(tick({ prev: s2, crUp: false, power: STOP, now: late, live: [agent("a", { empty: false, box: "half-typed" })] }).acts, []);
  // #96: empty now but unread (text) on the last tick → no exit this tick; the next empty tick exits.
  const t1 = tick({ prev: s2, crUp: false, power: STOP, now: late, live: [agent("a")] });
  assert.deepEqual(t1.acts, []);
  assert.deepEqual(does(tick({ prev: t1.state, crUp: false, power: STOP, now: late + 60000, live: [agent("a")] })), ["exit:a"]);
  // A box not on screen (null) last tick is not empty either.
  const u = tick({ prev: s1, crUp: false, power: STOP, live: [agent("a", { empty: false, box: null })] }).state;
  assert.deepEqual(tick({ prev: u, crUp: false, power: STOP, now: late, live: [agent("a")] }).acts, []);
  // A new process since the last tick waits one tick too.
  assert.deepEqual(tick({ prev: s2, crUp: false, power: STOP, now: late, live: [agent("a", { pid: 101 })] }).acts, []);
});

test("fix 3: a clock-only screen notice first seen after its reset wakes now, not 24 h late", () => {
  // First seen 11:30 PM Central; the notice says 11pm (passed 30 min ago).
  const at = Date.parse("2026-12-09T05:30:00Z");
  const a = agent("a", { notice: "11pm" });
  const w = tick({ now: at, live: [a] });
  assert.deepEqual(does(w), ["wake:a"]);
  // A weekday-named one is never shifted: "Wed 11pm" read Tue 11:30 PM is a day ahead, kept.
  assert.deepEqual(tick({ now: at, live: [agent("a", { notice: "Wed 11pm" })] }).acts, []);
  // 5 h ahead (a real session limit) is not shifted either.
  assert.deepEqual(tick({ now: at, live: [agent("a", { notice: "4:30am" })] }).acts, []);
});

test("#12 a name in place of a session id: no row, never launched", () => {
  const s1 = tick({ live: [agent("a", { sessionId: "Fixer" })] }).state;
  assert.deepEqual(s1.rows, {});
  assert.deepEqual(tick({ prev: s1, boot: 2, sessionUp: false }).acts, []);
});

test("#18/#19/#20 A→B with b busy, then back to A before b finishes", () => {
  const s1 = tick({ account: "A", live: [agent("a"), agent("b")] }).state;
  // #18: a restarted on B; b busy, then idle → restarted too.
  const t1 = tick({ prev: s1, account: "B", live: [agent("a"), agent("b", { idle: false })] });
  assert.deepEqual(does(t1), ["restart:a"]);
  const t2 = tick({ prev: t1.state, account: "B", live: [agent("a", { pid: 200 }), agent("b", { idle: false })] });
  assert.deepEqual(t2.acts, [], "a's new process is on B; b still busy");
  assert.equal(t2.state.rows.a.account, "B");
  // #19: back to A while b never moved: only a is restarted.
  const t3 = tick({ prev: t2.state, account: "A", live: [agent("a", { pid: 200 }), agent("b")] });
  assert.deepEqual(does(t3), ["restart:a"]);
  // #20: the switch-back row gets the background-only grace, then its tasks stopped.
  const bg = agent("a", { pid: 200, idle: false, bgOnly: true, box: "" });
  const g1 = tick({ prev: t2.state, account: "A", live: [bg, agent("b")] });
  assert.deepEqual(g1.acts, []);
  const g2 = tick({ prev: g1.state, now: T0 + R.BG_GRACE_MS, account: "A", live: [bg, agent("b")] });
  assert.deepEqual(does(g2), ["restart:a"]);
  assert.equal(g2.acts[0].stopTasks, true);
});

test("#32/#33 a wake owed: kept while busy; a new session (cleared) after a landed wake gets none", () => {
  const s1 = { ...tick({ live: [agent("a")] }).state, wakeDue: { a: "reboot" } };
  const busy = tick({ prev: s1, live: [agent("a", { idle: false })] });
  assert.deepEqual(busy.acts, []);
  assert.equal(busy.state.wakeDue.a, "reboot", "#32 kept");
  const w = landed(tick({ prev: busy.state, live: [agent("a")] }));
  assert.deepEqual(does(w), ["wake:a"]);
  const SID9 = "99999999-9999-9999-9999-999999999999";
  assert.deepEqual(tick({ prev: w.state, now: T0 + 15 * 60000, live: [agent("a", { pid: 101, sessionId: SID9 })] }).acts, [], "#33");
});

test("#50 turnEnds: a server error is not a plan limit; a later non-turn event leaves it as is", () => {
  const L = (o) => JSON.stringify(o);
  const t = R.turnEnds([L({ event: "StopFailure", session_id: "c", ts: "1", error: "server_error", plan_limit: false }), L({ event: "PostCompact", session_id: "c", ts: "2" })]);
  assert.deepEqual([t.c.event, t.c.planLimit], ["StopFailure", false]);
  const s1 = tick({ live: [agent("a")], turns: { [SID1]: { ...t.c, resetsAt: T0 - R.LIMIT_GRACE_MS } } });
  assert.deepEqual(s1.acts, [], "never woken");
});

test("#78/#80 readPower: an unknown value falls back per field; JSON null is the defaults", () => {
  const NORC = { rc: { app: null, by: {} } };
  assert.deepEqual(R.readPower('{"whenQuit":"stop","afterRestart":"later"}'), { whenQuit: "stop", afterRestart: "resume", ...NORC });
  assert.deepEqual(R.readPower("null"), { ...KEEP, ...NORC });
  assert.deepEqual(R.readPower("3"), { ...KEEP, ...NORC });
});

test("#82/#87/#88/#91/#93 Quit and restart's modes (the watchdog's powerPlan cases)", () => {
  const STOP = { whenQuit: "stop", afterRestart: "resume" }, WAIT = { whenQuit: "keep", afterRestart: "wait" };
  // #82: no state yet, wait, Control Room down → run (turning it on never holds a running Mac).
  assert.equal(tick({ crUp: false, power: WAIT, live: [agent("a")] }).mode, "run");
  // #87: stop switched to keep while closed → run; the stopped agent launched.
  const s1 = tick({ live: [agent("a")], power: STOP }).state;
  const h = tick({ prev: s1, crUp: false, power: STOP, live: [agent("a")] }).state;
  const s2 = tick({ prev: h, crUp: false, power: STOP, now: T0 + R.GRACE_MS, windows: ["a"], live: [agent("a")] });
  assert.deepEqual(does(s2), ["exit:a"]);
  const k = tick({ prev: s2.state, crUp: false, power: KEEP, now: T0 + R.GRACE_MS + 60000, windows: ["a"], live: [] });
  assert.equal(k.mode, "run");
  assert.deepEqual(does(k), ["launch:a"]);
  // #88: Control Room back inside 20 s (an Update) → run, absentSince cleared.
  const gone = tick({ prev: s1, crUp: false, power: STOP, live: [agent("a")] });
  assert.equal(gone.mode, "hold");
  const blip = tick({ prev: gone.state, now: T0 + 20000, power: STOP, live: [agent("a")] });
  assert.equal(blip.mode, "run");
  assert.equal(blip.state.absentSince, null);
  // #91: wait released (Control Room answered), then it quits later → run.
  const w1 = tick({ prev: s1, boot: 2, crUp: false, sessionUp: false, power: WAIT });
  const w2 = tick({ prev: w1.state, boot: 2, now: T0 + 60000, power: WAIT, sessionUp: false });
  assert.deepEqual(does(w2), ["launch:a"]);
  assert.equal(tick({ prev: w2.state, boot: 2, now: T0 + 40 * 60000, crUp: false, power: WAIT, live: [agent("a", { pid: 5 })] }).mode, "run");
  // #93: stop + a new boot with Control Room closed → hold, then stop; nothing launched.
  const b1 = tick({ prev: s1, boot: 2, crUp: false, sessionUp: false, power: STOP });
  assert.deepEqual([b1.mode, b1.acts], ["hold", []]);
  const b2 = tick({ prev: b1.state, boot: 2, now: T0 + R.GRACE_MS, crUp: false, sessionUp: false, power: STOP });
  assert.deepEqual([b2.mode, b2.acts], ["stop", []]);
});

test("an account switch restarts with Remote Control on, linked before or not (ruled 2026-12-09)", () => {
  const s1 = tick({ live: [agent("a", { rc: false })] }).state;
  const r = tick({ prev: s1, account: "n@y.z", live: [agent("a", { rc: false })] });
  assert.equal(r.acts.find((x) => x.do === "restart").rc, true);
  assert.equal(r.state.rows.a.rc, true, "sticks, so a dropped link restarts later");
});

test("the account-moved menu: Continue, and don't ask again, only when it is logged in as this Mac's account", () => {
  const { parseDialog } = require("../src/lib/dialog");
  const scr = require("fs").readFileSync(require("path").join(__dirname, "fixtures", "menu-account-moved.txt"), "utf8");
  const d = parseDialog(scr);
  assert.equal(R.movedPick(d, "a@example.com|org1"), 3);
  assert.equal(R.movedPick(d, "A@example.com"), 3);
  assert.equal(R.movedPick(d, "b@example.com|org1"), -1, "logged in as another account than the Mac's: never ours");
  assert.equal(R.movedPick({ ...d, title: "Something else" }, "a@example.com"), -1);
  assert.equal(R.movedPick(null, "a@example.com"), -1);
  const s1 = tick({ account: "b@example.com", live: [agent("a")] }).state;
  const t = tick({ prev: s1, account: "a@example.com", live: [agent("a", { idle: false, empty: false, moved: d })] });
  assert.deepEqual(t.acts.map((x) => `${x.do}:${x.key}:${x.pick}`), ["moved:a:3"]);
  assert.deepEqual(tick({ prev: s1, account: "c@example.com", live: [agent("a", { idle: false, empty: false, moved: d })] }).acts, []);
});

test("consentOf / consentPick: Continue only after its own switch restart, inside one organization", () => {
  const scr = require("fs").readFileSync(require("path").join(__dirname, "fixtures", "menu-account-consent.txt"), "utf8");
  const c = R.consentOf(scr);
  assert.equal(c.email, "a@example.com");
  assert.deepEqual(c.options.map((o) => o.label), ["Continue", "Go Back"]);
  assert.equal(c.cursor, 1, "Go Back is the default");
  const sw = { from: "b@example.com|org1", to: "a@example.com|org1" };
  assert.equal(R.consentPick(c, "a@example.com|org1", sw), 0);
  assert.equal(R.consentPick(c, "a@example.com|org1", { ...sw, from: "b@example.com|org2" }), -1, "two organizations: the user's");
  assert.equal(R.consentPick(c, "a@example.com|org1", { from: "b@example.com", to: "a@example.com|org1" }), -1, "an org not known: the user's");
  assert.equal(R.consentPick(c, "a@example.com|org1", null), -1, "not this restarter's restart");
  assert.equal(R.consentPick(c, "c@example.com|org1", { from: "b@example.com|org1", to: "c@example.com|org1" }), -1, "asks for another account than the Mac's");
  assert.equal(R.consentPick(c, "a@example.com|org1", { ...sw, to: "d@example.com|org1" }), -1, "the switch went elsewhere");
  assert.equal(R.consentOf("❯ hi\n  nothing here"), null);
});

test("an account switch: the consent question after its own restart is answered; one it didn't cause waits for the user", () => {
  const scr = require("fs").readFileSync(require("path").join(__dirname, "fixtures", "menu-account-consent.txt"), "utf8");
  const c = R.consentOf(scr);
  const s1 = tick({ account: "b@example.com|org1", live: [agent("a")] }).state;
  const r = tick({ prev: s1, account: "a@example.com|org1", live: [agent("a")] });
  assert.deepEqual(does(r), ["restart:a"]);
  assert.deepEqual(r.state.switched.a, { from: "b@example.com|org1", to: "a@example.com|org1", at: T0 });
  const t = tick({ prev: r.state, account: "a@example.com|org1", live: [agent("a", { pid: 200, idle: false, empty: false, consent: c })] });
  assert.deepEqual(t.acts.map((x) => `${x.do}:${x.key}:${x.pick}`), ["consent:a:0"]);
  const u = tick({ prev: s1, account: "b@example.com|org1", live: [agent("a", { pid: 200, idle: false, empty: false, consent: c })] });
  assert.deepEqual(u.acts, []);
  assert.equal(u.state.waits.a, "consent");
  const late = tick({ prev: r.state, now: T0 + R.SWITCH_KEEP_MS, account: "a@example.com|org1", live: [agent("a", { pid: 200, idle: false, empty: false, consent: c })] });
  assert.deepEqual(late.acts, [], "an hour on: no longer this restart's question");
});

test("rcMenuOf: the menu under the last /remote-control line, ❯ the cursor", () => {
  const m = R.rcMenuOf("❯ /remote-control\n  Remote Control\n\n  ❯ 1. Enable Remote Control\n    2. Never mind\n\n  enter to confirm");
  assert.deepEqual(m.options.map((o) => o.label), ["Enable Remote Control", "Never mind"]);
  assert.equal(m.cursor, 0);
  assert.equal(R.rcMenuOf("❯ /remote-control\n    1. Disconnect\n  ❯ 3. Continue"), null, "the linked menu is not this one");
  assert.equal(R.rcMenuOf("  ❯ 1. Enable Remote Control"), null, "no /remote-control line");
});

// The shadow run's trace (shadowSeen): the state the bin keeps is plan's state plus `seen`.
const shadow = (o) => { const inp = { now: T0, boot: 1, crUp: true, power: KEEP, account: "x@y.z", sessionUp: true, live: [], turns: {}, prev: null, ...o }; const out = R.plan(inp); const tr = R.shadowSeen(inp, inp.prev, out); return { lines: tr.lines, state: { ...out.state, seen: tr.seen }, acts: out.acts }; };

test("shadow trace: a process changed by another hand, with and without an account change", () => {
  const s1 = shadow({ live: [agent("a"), agent("b", { idle: false })] });
  assert.deepEqual(s1.lines, []);
  // a restarted after the account changed (it read ready last tick); b restarted on the same account (it read busy).
  const s2 = shadow({ prev: s1.state, live: [agent("a"), agent("b", { pid: 201 })] });
  assert.deepEqual(s2.lines, ["seen: b is a new process, restarted by another hand on the same account; last tick here: busy"]);
  const s3 = shadow({ prev: s1.state, account: "n@y.z", live: [agent("a", { pid: 200 }), agent("b", { idle: false })] });
  assert.deepEqual(s3.lines, ["seen: a is a new process, restarted by another hand after the account changed; last tick here: ready", "seen: b: its account differs; held (busy)"]);
  // The same process a tick later: nothing said twice.
  assert.deepEqual(shadow({ prev: s3.state, account: "n@y.z", live: [agent("a", { pid: 200 }), agent("b", { idle: false })] }).lines, []);
});

test("shadow trace: a held condition is said once per reason and process; an act is never also a 'seen'", () => {
  const s1 = shadow({ live: [agent("a"), agent("b", { box: "half a line" })] });
  const s2 = shadow({ prev: s1.state, account: "n@y.z", live: [agent("a"), agent("b", { box: "half a line and more" })] });
  assert.deepEqual(does(s2), ["restart:a"]);
  assert.deepEqual(s2.lines, ["seen: b: its account differs; held (its box has text)"]);
  const s3 = shadow({ prev: s2.state, account: "n@y.z", live: [agent("a", { pid: 200 }), agent("b", { idle: false, bgOnly: true })] });
  assert.ok(s3.lines.includes("seen: b: its account differs; held (busy with background tasks only)"));
});

test("shadow trace: Remote Control off: never linked is said once; a linked one held while busy", () => {
  const old = 10 * 60 * 1000;
  const s1 = shadow({ live: [agent("a", { age: old }), agent("b", { rc: true, age: old })] });
  assert.deepEqual(s1.lines, ["seen: a: Remote Control is off; held (never linked here, so not this restarter's to bring back)"]);
  const s2 = shadow({ prev: s1.state, live: [agent("a", { age: old }), agent("b", { rc: false, idle: false, age: old })] });
  assert.deepEqual(s2.lines, ["seen: b: Remote Control is off; held (busy)"]);
  // Young processes are inside the grace: nothing.
  assert.deepEqual(shadow({ live: [agent("a", { age: 1000 })] }).lines, []);
});

test("shadow trace: a limit cut-off read while the agent is busy is said once; a ready one is the plan's to say", () => {
  const turns = { [SID1]: { event: "StopFailure", ts: "t9", planLimit: true } };
  const s1 = shadow({ turns, live: [agent("a", { idle: false })] });
  assert.deepEqual(s1.lines, ["seen: a: cut off by the usage limit (the hook log; no reset time); held (busy)"]);
  assert.deepEqual(shadow({ prev: s1.state, turns, live: [agent("a", { idle: false })] }).lines, [], "said once");
  // Ready: the plan logs its own line and the trace stays quiet.
  const s2 = shadow({ prev: s1.state, turns, live: [agent("a")] });
  assert.deepEqual(s2.lines, []);
  // A notice on screen, with a reset time in the hook event for another agent.
  const s3 = shadow({ turns: { [SID2]: { event: "StopFailure", ts: "t1", planLimit: true, resetsAt: T0 + 3600000 } }, live: [agent("a", { idle: false, notice: "11pm" }), agent("b", { idle: false })] });
  assert.deepEqual(s3.lines, ['seen: a: cut off by the usage limit (the notice on screen: "11pm"); held (busy)', "seen: b: cut off by the usage limit (the hook log; its reset time read); held (busy)"]);
});

test("shadow trace: first sightings after a boot, with whether a boot wake is owed", () => {
  const boot1 = T0 / 1000 - 86400, boot2 = T0 / 1000 - 120;
  const s1 = shadow({ boot: boot1, live: [agent("a", { idle: false })] });
  assert.deepEqual(s1.lines, []); // up for a day: not a reboot sighting
  const s2 = shadow({ prev: s1.state, boot: boot2, live: [agent("a", { pid: 200, idle: false })] });
  assert.deepEqual(s2.lines, ["seen: a is up after a reboot, started by another hand; a boot wake is owed here"]);
  // b comes up a tick later, unknown at the boot tick: the plan owes it nothing, and the trace says so.
  const s3 = shadow({ prev: s2.state, boot: boot2, live: [agent("a", { pid: 200, idle: false }), agent("b", { pid: 201 })] });
  assert.deepEqual(s3.lines, ["seen: b is up after a reboot, started by another hand; no boot wake owed here (not known when the reboot was first seen); one would be owed had this restarter started it"]);
  assert.deepEqual(shadow({ prev: s3.state, boot: boot2, live: [agent("a", { pid: 200, idle: false }), agent("b", { pid: 201 })] }).lines, []);
});

test("isOwnLine: the whole of one of its lines or its start, never text that goes on differently", () => {
  const T = ["continue Lead — restarted by the restarter ({reason}). Read your notes and go on with the next step.", R.WAKE.reboot];
  const own = (x, min) => R.isOwnLine(x, T, min);
  assert.ok(own(R.WAKE.reboot));
  assert.ok(own(R.WAKE.reboot.replace(/ /g, "\n")), "rows joined any way: whitespace is not compared");
  assert.ok(own("[Control Room · automatic: Mac restarted]\nYour Mac restarted and you were"));
  assert.ok(own("continue Lead — restarted by the restarter (the Mac restarted). Read your notes and go on with the next step."));
  assert.ok(own("continue Lead — restarted by the restarter (the account changed; only background tasks kept it busy for 5 minutes (they were stopped)). Read your"));
  assert.ok(own("continue Lead — restarted by the restarter (the M"));
  assert.ok(own("continue Lead — restarted by the"));
  assert.ok(!own("Your Mac"), "too short to tell");
  assert.ok(!own(`${R.WAKE.reboot} and one more thing`));
  assert.ok(!own("continue Lead — restarted by another restarter (account changed). Read"));
  assert.ok(!own("continue Lead — restarted by the restarter (x). Read my own words instead"));
  assert.ok(!own("continue Lead — restarted by the restarter (x). Read your notes and go on with the next step. extra"));
  assert.ok(!own(""));
  assert.ok(R.isOwnLine("go", ["go"], 1) && !R.isOwnLine("gone", ["go"], 1));
  assert.deepEqual(R.ownLines({ lines: { lead: "L {reason}", boot: "B" } }).slice(-2), ["L {reason}", "B"]);
  assert.equal(R.ownLines(null).length, 2 * Object.keys(R.WAKE).length, "each labelled line and as typed on 12-16");
});

test("plan: a box holding the restarter's own unsent line is cleared when idle; the wake waits for the next tick", () => {
  const sid = "11111111-1111-1111-1111-111111111111";
  const a = { key: "a", pane: "%1", pid: 5, sessionId: sid, cwd: "/tmp", idle: true, box: null, hasText: true, own: true, rc: false };
  const base = { now: 1e12, boot: 1, crUp: true, power: { whenQuit: "keep", afterRestart: "resume" }, account: "x@y.z", sessionUp: true, windows: ["a"], turns: {},
    prev: { boot: 1, crSeen: true, rows: { a: { sessionId: sid, cwd: "/tmp", pid: 5, account: "x@y.z" } }, wakeDue: { a: "reboot" } } };
  const out = R.plan({ ...base, live: [a] });
  assert.deepEqual(out.acts.map((x) => [x.do, x.key]), [["clear", "a"]]);
  assert.equal(out.state.wakeDue.a, "reboot");
  assert.deepEqual(R.plan({ ...base, live: [{ ...a, idle: false }] }).acts, [], "busy: never touched");
  assert.deepEqual(R.plan({ ...base, live: [{ ...a, own: false }] }).acts, [], "the user's text: never touched");
  const s = R.shadowSeen({ ...base, live: [{ ...a, own: false }] }, base.prev, R.plan({ ...base, live: [{ ...a, own: false }] }));
  assert.equal(s.seen.was.a, "its box has text", "several rows of text read as text, not as unreadable");
  const u = R.shadowSeen({ ...base, live: [{ ...a, own: false, hasText: false }] }, base.prev, R.plan({ ...base, live: [{ ...a, own: false, hasText: false }] }));
  assert.equal(u.seen.was.a, "its box not readable");
});

// Remote Control as the user's choice (SPEC "Remote Control"): power.rc = { app, by } from lane-power.json.
const RCP = (app, by = {}) => ({ ...KEEP, rc: { app, by } });
const OLD = 10 * 60 * 1000;

test("Remote Control On: an agent never linked is linked (asked first, then restarted with it); the boot relaunch carries it", () => {
  const s1 = tick({ power: RCP("on"), live: [agent("a", { age: OLD })] });
  assert.equal(s1.state.rows.a.rc, true);
  assert.deepEqual(does(s1), ["rc:a"]);
  const s2 = tick({ power: RCP("on"), prev: s1.state, live: [agent("a", { age: OLD })] });
  assert.deepEqual(does(s2), ["restart:a"]);
  assert.equal(s2.acts[0].rc, true);
  const boot = tick({ power: RCP("on"), prev: tick({ power: RCP("on"), live: [agent("a", { age: OLD })] }).state, boot: 2, sessionUp: false, live: [] });
  assert.equal(boot.acts.find((x) => x.do === "launch").row.rc, true);
});

test("Remote Control Off: a dropped link is not brought back, a switch restart comes back without one, and so does the boot relaunch", () => {
  const s1 = tick({ power: RCP("off"), live: [agent("a", { rc: true, age: OLD })] });
  assert.equal(s1.state.rows.a.rc, false, "a link it has now is left alone, not remembered");
  const s2 = tick({ power: RCP("off"), prev: s1.state, live: [agent("a", { age: OLD })] });
  assert.deepEqual(s2.acts, []);
  assert.deepEqual(s2.log, []);
  const sw = tick({ power: RCP("off"), prev: s2.state, account: "n@y.z", live: [agent("a", { age: OLD })] });
  assert.deepEqual(does(sw), ["restart:a"]);
  assert.equal(sw.acts[0].rc, false, "the 2026-12-09 ruling (a switch links) gives way to Off");
  assert.equal(sw.state.rows.a.rc, false);
  const boot = tick({ power: RCP("off"), prev: s1.state, boot: 2, sessionUp: false, live: [] });
  assert.equal(boot.acts.find((x) => x.do === "launch").row.rc, false);
  // Turned off after the restarter had seen a link: its memory of it is overruled on the next tick.
  const seen = tick({ live: [agent("a", { rc: true, age: OLD })] }).state;
  const late = tick({ power: RCP("off"), prev: seen, live: [agent("a", { age: OLD })] });
  assert.deepEqual(late.acts, []);
  assert.equal(late.state.rows.a.rc, false);
});

test("Remote Control: one agent's exception wins over the app's answer, both ways; nothing chosen is as before", () => {
  const two = () => [agent("a", { age: OLD }), agent("b", { age: OLD })];
  const p = RCP("off", { b: "on" });
  const s1 = tick({ power: p, live: two() });
  assert.deepEqual(does(s1), ["rc:b"]);
  assert.deepEqual(does(tick({ power: p, prev: s1.state, live: two() })), ["restart:b"]);
  const q = RCP("on", { a: "off" });
  const t1 = tick({ power: q, live: two() });
  assert.deepEqual(does(t1), ["rc:b"]);
  assert.deepEqual([t1.state.rows.a.rc, t1.state.rows.b.rc], [false, true]);
  // No rc in power at all (an older lane-power.json, or none): the plan is the one before the setting.
  const n1 = tick({ power: RCP(null), live: two() });
  assert.deepEqual(n1.acts, []);
  assert.deepEqual(tick({ power: RCP(null), prev: n1.state, live: two() }).acts, []);
});

test("shadow trace: Remote Control turned off in Settings is not held and not said", () => {
  assert.deepEqual(shadow({ power: RCP("off"), live: [agent("a", { age: OLD }), agent("b", { rc: true, age: OLD })] }).lines, []);
  const one = shadow({ power: RCP(null, { a: "off" }), live: [agent("a", { age: OLD }), agent("b", { age: OLD })] });
  assert.deepEqual(one.lines, ["seen: b: Remote Control is off; held (never linked here, so not this restarter's to bring back)"]);
});

test("a launch or restart is recorded as starting until its new process is seen", () => {
  const s1 = tick({ live: [agent("a")] }).state;
  const r = tick({ prev: s1, account: "n@y.z", live: [agent("a")] });
  assert.deepEqual(does(r), ["restart:a"]);
  const s = r.state.starting.a;
  assert.deepEqual([s.at, s.do, s.pid], [T0, "restart", 100]);
  // Same process next tick: still starting. A new process: dropped.
  assert.ok(tick({ prev: r.state, account: "n@y.z", now: T0 + 1000, live: [agent("a")] }).state.starting.a);
  assert.equal(tick({ prev: r.state, account: "n@y.z", now: T0 + 1000, live: [agent("a", { pid: 200 })] }).state.starting.a, undefined);
  // Never seen through: dropped after STARTING_KEEP_MS.
  const old = { ...r.state, starting: { a: { at: T0 - R.STARTING_KEEP_MS, do: "launch", pid: 0 } } };
  assert.equal(tick({ prev: old, account: "n@y.z", live: [] }).state.starting.a, undefined);
});

test("every line the restarter types leads with Control Room's label (his 12-17); a team's untagged line goes under Restarted", () => {
  for (const l of Object.values(R.WAKE)) assert.match(l, /^\[Control Room · automatic: [A-Z][^\]\n]*\]\n\S/);
  const team = { lines: { boot: "continue — the Mac rebooted. Go on.", lead: "[Lead] continue Lead — ({reason}). Go on." } };
  const own = R.ownLines(team);
  assert.ok(own.includes("[Control Room · automatic: Restarted]\ncontinue — the Mac rebooted. Go on."));
  assert.ok(own.includes("[Control Room · automatic: Lead]\ncontinue Lead — ({reason}). Go on."), "a team line's own tag names the label");
  assert.ok(own.includes("[Restarted] continue — the Mac rebooted. Go on."), "a box left with the 12-16 line is still its own");
  assert.ok(own.includes(R.WAKE.reboot) && own.includes("[Mac restarted] Your Mac restarted and you were started again. Pick up where you left off."));
  assert.ok(own.includes("continue — the Mac rebooted. Go on."), "a box left with the old untagged line is still its own");
  assert.ok(own.includes("[Lead] continue Lead — ({reason}). Go on."), "a team line's own tag is kept");
  assert.ok(!own.includes("[Restarted] [Lead] continue Lead — ({reason}). Go on."));
});
