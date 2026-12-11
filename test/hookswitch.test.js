"use strict";
// The events that now come first (SPEC "Hook signals", ruled 2026-11-05: an event is primary only where a live test
// showed it fires every time the old signal does, earlier or more exactly; the old signal stays the fallback). Each switch
// both ways: the event present → it decides, sooner; the event missing (an older hook, a lost line) → the old path,
// unchanged. Event lines shaped as cr-hook.mjs writes them (values made up).
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const S = require("../src/lib/state");
const T = require("../src/lib/turns");
const A = require("../src/lib/account");
const { createTrack, applyTrackItem, deriveFlush, parseGitLog, signedOffAt } = require("../src/addons/flush/lib");
const { createBg, applyBgItem, bgCount } = require("../src/lib/bgtasks");
const SC = require("../src/lib/schedules");
const { FlushWatch } = require("../src/addons/flush/main");

const T0 = Date.parse("2026-11-06T04:30:00.000Z");
const sec = (s) => T0 + s * 1000;
const LISTEN = new Set(["PermissionRequest", "StopFailure", "PreCompact", "PostCompact", "SessionStart", "SessionEnd", "SubagentStart", "SubagentStop"]);
const line = (event, s, o = {}) => ({ pane: "%9", session_id: "s-lane", transcript_path: "/Users/x/.claude/projects/p/s-lane.jsonl", event,
  notification_type: null, tool_name: null, tool_input: null, send_to: null, send_wants_reply: false, agent_id: null,
  ...(LISTEN.has(event) ? { extra: {} } : {}), prompt_head: null, from_peer: false, ts: new Date(sec(s)).toISOString(), ...o });
const mine = (s) => line("UserPromptSubmit", s, { prompt_head: "made-up ask" });
const stopEv = (s, o = {}) => line("Stop", s, o);
const postCompact = (s) => line("PostCompact", s, { extra: { trigger: "manual" } });
const start = (s, source, o = {}) => line("SessionStart", s, { extra: { source }, ...o });
const end = (s, reason, o = {}) => line("SessionEnd", s, { extra: { reason }, ...o });
const run = (events, rec = S.initialRecord(), ctx = {}) => events.reduce((r, e) => S.applyEvent(r, e, ctx), rec);

const HOOK = path.join(__dirname, "..", "hooks", "cr-hook.mjs");
function runHook(stdin) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-hook-"));
  const file = path.join(dir, "sub", "events.jsonl");
  const r = spawnSync(process.execPath, [HOOK], { input: stdin, env: { ...process.env, CR_EVENTS_FILE: file, TMUX_PANE: "%4" }, timeout: 5000 });
  return { r, lines: fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean) : [] };
}

// ---------- the hook: counts only ----------

test("hook: an Artifact publish's auto-armed watch is the harness's, never the lane's task: left out of bg_tasks and bg_list", () => {
  // D's row showed 2 tasks after a /clear (10:07 AM CST 11-20): both were Artifact live-updates watches, no work of D's.
  const input = { hook_event_name: "Stop", session_id: "s1", background_tasks: [
    { id: "sqinih7d9", type: "monitor", status: "running", description: "live updates for artifact https://claude.ai/artifact/X (auto-armed on publish)" },
    { id: "s1v2b5j0j", type: "monitor_ws", status: "running" }, { id: "b1", type: "shell", status: "running" }] };
  const e = JSON.parse(runHook(JSON.stringify(input)).lines[0]);
  assert.equal(e.bg_tasks, 1);
  assert.deepEqual(e.bg_list.map((t) => t.id), ["b1"]);
  const only = JSON.parse(runHook(JSON.stringify({ ...input, background_tasks: input.background_tasks.slice(0, 2) })).lines[0]);
  assert.equal(only.bg_tasks, 0, "a cleared lane whose only tasks are watches reads 0");
  assert.equal("bg_list" in only, false);
});

test("hook: Stop writes bg_tasks and crons as counts (never contents) and hook_active; absent or not arrays → omitted", () => {
  const input = { hook_event_name: "Stop", session_id: "s1", last_assistant_message: "Ready to switch.", stop_hook_active: true,
    background_tasks: [{ id: "b1", command: "secret-cmd-4417", description: "  Run the   suite " }, { id: "b2" }], session_crons: [{ id: "c1", prompt: "secret-prompt-9921" }] };
  const { r, lines } = runHook(JSON.stringify(input));
  assert.equal(r.status, 0);
  const e = JSON.parse(lines[0]);
  assert.equal(e.bg_tasks, 2);
  assert.equal(e.crons, 1);
  assert.equal(e.hook_active, true);
  assert.equal(e.signoff, "switch");
  assert.ok(!/secret-cmd-4417|secret-prompt-9921|"c1"/.test(lines[0]), "no task command or cron content is stored");
  assert.deepEqual(e.bg_list.map((t) => t.id), ["b1", "b2"], "task ids only (ghost tasks, 2026-11-19)");
  assert.equal(e.bg_list[0].description, "Run the suite", "its description, tidied (12-07), never its command");
  assert.equal("description" in e.bg_list[1], false);
  const bare = JSON.parse(runHook(JSON.stringify({ hook_event_name: "Stop", background_tasks: "x", session_crons: null })).lines[0]);
  for (const k of ["bg_tasks", "crons", "hook_active"]) assert.equal(k in bare, false, k);
  const other = JSON.parse(runHook(JSON.stringify({ hook_event_name: "PostToolUse", background_tasks: [1], session_crons: [1], stop_hook_active: true })).lines[0]);
  for (const k of ["bg_tasks", "crons", "hook_active"]) assert.equal(k in other, false, "Stop only: " + k);
});

// ---------- the record keeps the newest own Stop ----------

test("state: lastStop keeps the newest own-session Stop's keys, even out of order; a `claude -p` Stop never", () => {
  const r = run([mine(0), stopEv(10, { signoff: "compact", hook_active: false, bg_tasks: 1, crons: 0 })]);
  assert.deepEqual(r.lastStop, { at: sec(10), sessionId: "s-lane", signoff: "compact", hookActive: false, bgTasks: 1, crons: 0 });
  assert.deepEqual(run([mine(0), stopEv(10, { bg_tasks: 1, bg_list: [{ id: "bw9", keys: ["id"] }, { keys: [] }] })]).lastStop.bgIds, ["bw9"]);
  const named = run([mine(0), stopEv(10, { bg_tasks: 2, bg_list: [{ id: "bw9", description: "Watch the deploy" }, { id: "bx1" }, { description: "no id" }] })]).lastStop;
  assert.deepEqual(named.bgNames, { bw9: "Watch the deploy" }, "names by id only");
  assert.equal("bgNames" in run([mine(0), stopEv(10, { bg_tasks: 1, bg_list: [{ id: "bw9" }] })]).lastStop, false);
  const late = run([stopEv(5, { signoff: null })], r);
  assert.equal(late.lastStop.at, sec(10), "an older Stop landing late does not replace it");
  const old = run([mine(0), stopEv(10)]);
  assert.equal("signoff" in old.lastStop, false, "an older hook: no signoff key, so the transcript decides");
  const lane = run([mine(0)], S.initialRecord(), { laneSessionId: "s-lane" });
  assert.equal(run([stopEv(10, { session_id: "s-headless", signoff: "compact" })], lane, { laneSessionId: "s-lane" }).lastStop, null);
});

// ---------- 1. sign-off ----------

const NOTE = "Before you compact: re-read your context doc in full. Then reply only 'Ready to compact.'";
const after = sec(0) - 50;
const noteItem = { kind: "user", text: NOTE, ts: sec(0) };

test("sign-off: the held compact goes at the lane's own Stop (stop_hook_active), before any summary row or the 20 s quiet wait", () => {
  const items = [noteItem, { kind: "tool", name: "Read", ts: sec(2) }, { kind: "assistant", text: "Notes saved.\n\nReady to compact.", ts: sec(9) }];
  assert.equal(T.compactVerdict(items, { note: NOTE, after }).state, "wait", "old path: no summary row, not quiet yet");
  const stop = { at: sec(10), sessionId: "s-lane", signoff: "compact", hookActive: true };
  const v = T.compactVerdict(items, { note: NOTE, after, stop });
  assert.equal(v.state, "send");
  assert.equal(v.byStop, true);
  // Even before the reply row lands.
  assert.equal(T.compactVerdict([noteItem], { note: NOTE, after, stop }).state, "send");
});

test("sign-off: a first \"compact\" Stop a Stop hook may send back waits for its summary row; blocked → the lane goes on", () => {
  const stop = { at: sec(10), signoff: "compact", hookActive: false };
  const items = [noteItem, { kind: "assistant", text: "Ready to compact.", ts: sec(9) }];
  assert.equal(T.compactVerdict(items, { note: NOTE, after, stop }).state, "wait");
  const ok = [...items, { kind: "stophook", blocked: false, ts: sec(10.4) }];
  assert.equal(T.compactVerdict(ok, { note: NOTE, after, stop }).state, "send");
  const sentBack = [...items, { kind: "stophook", blocked: true, ts: sec(11) }];
  assert.equal(T.compactVerdict(sentBack, { note: NOTE, after, stop }).state, "wait", "the gate sent it back: the transcript decides");
  // The lane re-reads its notes and signs off again: that Stop carries stop_hook_active and decides at once.
  const again = [...sentBack, { kind: "tool", name: "Read", ts: sec(12) }, { kind: "assistant", text: "Ready to compact.", ts: sec(20) }];
  assert.equal(T.compactVerdict(again, { note: NOTE, after, stop: { at: sec(21), signoff: "compact", hookActive: true } }).state, "send");
  assert.equal(T.compactVerdict(again, { note: NOTE, after, stop }).state, "wait", "the first Stop is older than the lane's later rows");
});

test("sign-off: a not_ready or plain Stop drops at once; the reason comes from the reply when it lands", () => {
  const nr = T.compactVerdict([noteItem], { note: NOTE, after, stop: { at: sec(10), signoff: "not_ready" } });
  assert.equal(nr.state, "drop");
  assert.equal(T.compactDropNote("Lane A", nr), "Didn't compact: Lane A isn't ready.");
  const withWhy = T.compactVerdict([noteItem, { kind: "assistant", text: "Not ready: a builder is mid-edit.", ts: sec(9) }],
    { note: NOTE, after, stop: { at: sec(10), signoff: "not_ready" } });
  assert.equal(T.compactDropNote("Lane A", withWhy), "Didn't compact: Lane A isn't ready. a builder is mid-edit.");
  const plain = T.compactVerdict([noteItem], { note: NOTE, after, stop: { at: sec(10), signoff: null } });
  assert.equal(T.compactDropNote("Lane A", plain), "Didn't compact: Lane A replied instead. Read its reply.");
});

test("sign-off: no Stop, an older hook's Stop, or a Stop before the note → the old path exactly", () => {
  const items = [noteItem, { kind: "assistant", text: "Ready to compact.", ts: sec(9) }];
  for (const stop of [null, { at: sec(10) }, { at: sec(0) - 5000, signoff: "compact", hookActive: true }]) {
    assert.deepEqual(T.compactVerdict(items, { note: NOTE, after, stop }), T.compactVerdict(items, { note: NOTE, after }));
    assert.equal(T.compactVerdict(items, { note: NOTE, after, stop, quietMs: T.QUIET_FALLBACK }).state, "send", "the quiet fallback still sends");
  }
  // A prompt after the note: interrupted, whatever the Stop says.
  const cut = [noteItem, { kind: "user", text: "wait", ts: sec(5) }];
  assert.equal(T.compactVerdict(cut, { note: NOTE, after, stop: { at: sec(10), signoff: "compact", hookActive: true } }).interrupted, true);
});

test("switch: laneAnswer reads the Stop at once; without it, the transcript as before", () => {
  const n = { kind: "user", text: A.SWITCH_NOTE, ts: sec(0) };
  assert.equal(A.laneAnswer([n], { after }).state, "waiting");
  assert.equal(A.laneAnswer([n], { after, stop: { at: sec(10), signoff: "switch" } }).state, "ready", "Ready to switch is never sent back: no row needed");
  assert.equal(A.laneAnswer([n], { after, stop: { at: sec(10), signoff: "compact", hookActive: true } }).state, "replied");
  const nr = A.laneAnswer([n], { after, stop: { at: sec(10), signoff: "not_ready" } });
  assert.deepEqual(nr, { state: "notready", reason: "No reason given." });
  assert.equal(A.laneAnswer([n, { kind: "assistant", text: "Ready to switch.", ts: sec(9) }, { kind: "stophook", blocked: false, ts: sec(10) }], { after }).state, "ready");
});

test("compact shortcut: readySignOff takes the record's lastStop when nothing is newer; else the transcript", () => {
  const prompt = { kind: "user", text: "save notes", ts: sec(0) };
  const r = { status: "unread", lastStop: { at: sec(10), signoff: "compact", hookActive: true } };
  assert.equal(T.readySignOff([prompt], { status: "unread" }), null, "old path: the reply row is not in yet");
  assert.deepEqual(T.readySignOff([prompt], r), { at: sec(10) });
  assert.equal(T.readySignOff([prompt, { kind: "assistant", text: "Ready to compact.", ts: sec(9) }], { ...r, lastStop: { at: sec(10), signoff: null } }), null,
    "the Stop says the turn ended on something else");
  // A compact after the Stop: the transcript decides (its Compacted note → the usual round).
  const compacted = [prompt, { kind: "assistant", text: "Ready to compact.", ts: sec(9) }, { kind: "note", text: "Compacted", ts: sec(30) }];
  assert.equal(T.readySignOff(compacted, { ...r, hookCompactedAt: sec(30) }), null);
  assert.deepEqual(T.readySignOff([prompt, { kind: "assistant", text: "Ready to compact.", ts: sec(9) }], { status: "read" }), { at: sec(9) }, "no Stop: as before");
});

test("flush: signedOffAt prefers the newer Stop's sign-off; an older hook or a later reply → the track", () => {
  const t = createTrack();
  applyTrackItem(t, { kind: "assistant", text: "Working on it.", ts: sec(5) });
  assert.equal(signedOffAt(t), 0);
  assert.equal(signedOffAt(t, { at: sec(6), signoff: "compact" }), sec(6));
  assert.equal(signedOffAt(t, { at: sec(6) }), 0, "no signoff key: the track");
  applyTrackItem(t, { kind: "assistant", text: "Ready to compact.", ts: sec(9) });
  assert.equal(signedOffAt(t, { at: sec(6), signoff: null }), sec(9), "a reply after the Stop: the track");
});

// ---------- 2. compacted ----------

test("compacted: PostCompact marks it at once; the transcript boundary of the same compact is then a no-op", () => {
  const idle = run([mine(0), stopEv(5)]);
  const r = run([postCompact(60)], idle);
  assert.equal(r.status, "compacted");
  assert.equal(r.compactedAt, sec(60));
  assert.equal(r.hookCompactedAt, sec(60));
  assert.equal(S.applyCompacted(r, sec(59.4)), r, "the boundary (a moment earlier) changes nothing");
  assert.equal(S.applyCompacted(r, sec(61)), r, "nor a moment later");
  assert.equal(run([start(60.5, "compact")], r), r, "SessionStart compact of the same compact: no second mark");
  // Fallback: no hook → the boundary marks it as before.
  const b = S.applyCompacted(idle, sec(59.4));
  assert.equal(b.status, "compacted");
  assert.equal(b.compactedAt, sec(59.4));
  // Only the lane's own session: a `claude -p` run's PostCompact in its pane does nothing.
  const lane = run([mine(0), stopEv(5)], S.initialRecord(), { laneSessionId: "s-lane" });
  assert.equal(run([line("PostCompact", 60, { session_id: "s-headless", extra: { trigger: "manual" } })], lane, { laneSessionId: "s-lane" }).status, "unread");
  // An auto compact mid-turn: no "Compacted" status (working wins), but the flush still learns it.
  const busy = run([mine(0), postCompact(30)]);
  assert.equal(busy.status, "working");
  assert.equal(busy.hookCompactedAt, sec(30));
});

test("compacted: the flush counts the hook's compact at once; the boundary alone still does", () => {
  const at = (m) => T0 + m * 60000;
  let uid = 0;
  const row = (o, ms) => JSON.stringify({ uuid: "u" + ++uid, timestamp: new Date(ms).toISOString(), isSidechain: false, ...o });
  const peer = (body, ms) => row({ type: "user", isMeta: true, message: { role: "user", content: `<cross-session-message from="uds:x" from-name="Integrator">\n${body}\n</cross-session-message>` },
    origin: { kind: "peer", from: "uds:x", name: "Integrator", body } }, ms);
  const { parseLines } = require("../src/lib/transcript");
  const track = (items) => { const t = createTrack(); for (const it of items) applyTrackItem(t, it); return t; };
  const log = (...c) => c.map(([ms, s]) => `${Math.floor(ms / 1000)}\t${s}`).join("\n");
  const git = parseGitLog(log([at(20), "chore(queue): close flush 900"], [at(10), "chore(queue): read flush 900"],
    [at(28), "chore(queue): close flush 901 — docs round after 900"], [at(25), "chore(queue): read flush 901 — docs round after 900"]));
  const items = parseLines([peer("flush 900: full", at(0))], {});
  const A1 = track([...items, { kind: "assistant", text: "Ready to compact.", ts: at(30) }]);
  const v0 = deriveFlush({ tracks: { A: A1, Integrator: createTrack() }, head: git, origin: git, now: at(40) });
  assert.equal(v0.lanes.A.stage, "Signed off", "no hook, no boundary yet");
  const v1 = deriveFlush({ tracks: { A: A1, Integrator: createTrack() }, head: git, origin: git, hookCompacted: { A: at(35) }, now: at(40) });
  assert.equal(v1.lanes.A.stage, "Compacted");
  assert.equal(A1.compactAt, 0, "main's track itself is not changed");
  const A2 = track([...items, { kind: "assistant", text: "Ready to compact.", ts: at(30) }, { kind: "note", text: "Compacted", ts: at(35) }]);
  assert.equal(deriveFlush({ tracks: { A: A2, Integrator: createTrack() }, head: git, origin: git, now: at(40) }).lanes.A.stage, "Compacted", "the boundary: as before");
  // The Stop's sign-off reaches the stage too.
  const A3 = track([...items, { kind: "assistant", text: "Working.", ts: at(30) }]);
  assert.equal(deriveFlush({ tracks: { A: A3 }, head: git, origin: git, stops: { A: { at: at(31), signoff: "compact" } }, now: at(40) }).lanes.A.stage, "Signed off");
});

test("compacted: flushwatch feeds hookCompactedAt into the view and the flush-back mark", () => {
  const records = { A: { ...S.initialRecord(), status: "read", hookCompactedAt: sec(35) } };
  let got = null;
  const fw = new FlushWatch({ exec: async () => "", clock: { tick() {} }, records, isRunning: () => true, now: () => sec(40),
    derive: (input) => { got = input; return null; } });
  fw.update();
  assert.deepEqual(got.hookCompacted, { A: sec(35) });
  const none = new FlushWatch({ exec: async () => "", clock: { tick() {} }, records: { A: S.initialRecord() }, isRunning: () => true, now: () => sec(40),
    derive: (input) => { got = input; return null; } });
  none.update();
  assert.deepEqual(got.hookCompacted, {});
});

// ---------- 3. restart watch ----------

test("restart: SessionStart resume of the same id after its SessionEnd, or a new id, is a fresh start; a compact's or a bare one is not", () => {
  const r0 = run([mine(0), stopEv(5)]);
  const resumed = run([end(100, "other"), start(104, "resume")], r0);
  assert.deepEqual(resumed.lastStart, { at: sec(104), source: "resume", sessionId: "s-lane", fresh: true });
  assert.equal(run([start(104, "startup", { session_id: "s-new" })], run([end(100, "other")], r0)).lastStart.fresh, true);
  assert.equal(run([start(104, "resume")], r0).lastStart.fresh, false, "same id, no end: not a restart we can prove");
  assert.equal(run([start(104, "compact")], r0).lastStart, null);
  const lane = run([mine(0)], S.initialRecord(), { laneSessionId: "s-lane" });
  assert.equal(run([start(5, "startup", { session_id: "s-headless" })], lane, { laneSessionId: "s-lane" }).lastStart, null, "a `claude -p` start in its pane");
});

test("restart: laneProgress takes a fresh start after the swap at once; the session-json pid stays the fallback", () => {
  const swapAt = sec(100), rec = { pid: 500, sessionId: "s-lane", bridgeSessionId: "b1" };
  const fresh = { at: sec(104), source: "resume", sessionId: "s-lane", fresh: true };
  assert.equal(A.laneProgress({ pid: 500 }, rec, "me@", "me@").restarted, false, "old path: the same pid");
  assert.deepEqual(A.laneProgress({ pid: 500 }, rec, "me@", "me@", { start: fresh, swapAt }), { restarted: true, rc: true, account: true });
  assert.equal(A.laneProgress({ pid: 500 }, rec, "me@", "me@", { start: { ...fresh, at: sec(90) }, swapAt }).restarted, false, "a start before the swap");
  assert.equal(A.laneProgress({ pid: 500 }, rec, "me@", "me@", { start: { ...fresh, fresh: false }, swapAt }).restarted, false);
  assert.equal(A.laneProgress({ pid: 500 }, null, "me@", "me@", { start: fresh, swapAt }).rc, false, "Remote Control still needs the session record");
  // Remote Control turned off for it where the background restarter restarts (SPEC "Remote Control"): no link is owed.
  assert.deepEqual(A.laneProgress({ pid: 500 }, null, "me@", "me@", { start: fresh, swapAt, noRc: true }), { restarted: true, rc: true, account: true });
  assert.equal(A.laneProgress({ pid: 500 }, { ...rec, bridgeSessionId: null }, "me@", "me@", { noRc: true }).rc, false, "not restarted yet: still not done");
  assert.match(require("fs").readFileSync(require("path").join(__dirname, "../src/main/main.js"), "utf8"), /rcOff: \(key\) => restarterOn\(\) && rcWantOf\(key\) === false/);
  assert.equal(A.laneProgress({ pid: 500 }, { ...rec, pid: 501 }, "me@", "me@").restarted, true, "no event: a new pid, as before");
});

// ---------- 4. background tasks and crons ----------

test("bg tasks: the newer Stop's count wins over the transcript's tracker; an older hook or an older Stop → the tracker", () => {
  const bg = createBg();
  applyBgItem(bg, { kind: "tool", bg: true, toolId: "t1", summary: "npm run dev", ts: sec(10) });
  assert.equal(bgCount(bg, null), 1);
  assert.equal(bgCount(bg, { at: sec(20), bgTasks: 0 }), 0, "it ended with no notification row: the Stop knows");
  assert.equal(bgCount(bg, { at: sec(20) }), 1, "an older hook: no count");
  assert.equal(bgCount(bg, { at: sec(5), bgTasks: 0 }), 1, "the Stop is older than the launch row");
  assert.equal(bgCount(bg, { at: sec(20), bgTasks: 0 }, sec(30)), 1, "a Stop from before the process restarted");
  assert.equal(bgCount(null, { at: sec(20), bgTasks: 2 }), 2);
});

test("bg tasks: a done notice after the Stop ends the Stop's count for that id, even a task this transcript never saw start", () => {
  const bg = createBg();
  const stop = { at: sec(20), bgTasks: 2, bgIds: ["ghost1", "other2"] };
  assert.equal(bgCount(bg, stop), 2);
  applyBgItem(bg, { kind: "taskdone", taskId: "ghost1", ts: sec(30) });
  assert.equal(bgCount(bg, stop), 1, "ghost1 completed after the Stop");
  assert.equal(bgCount(bg, { at: sec(40), bgTasks: 1, bgIds: ["ghost1"] }), 1, "a Stop after the notice that still lists it wins");
});

test("crons: the newer Stop's count replaces the transcript's cron count; wake-ups and monitors stay; else unchanged", () => {
  const live = { cron: 2, wakeup: 1, monitor: 0, total: 3, cronAt: sec(10) };
  assert.deepEqual(SC.withStopCrons(live, { at: sec(20), crons: 0 }), { ...live, cron: 0, total: 1, fromStop: true });
  assert.equal(SC.withStopCrons(live, { at: sec(20) }), live, "older hook");
  assert.equal(SC.withStopCrons(live, { at: sec(5), crons: 0 }), live, "older than the last cron row");
  assert.equal(SC.withStopCrons(live, { at: sec(20), crons: 0 }, sec(30)), live, "from before the process started");
  assert.equal(SC.withStopCrons(live, null), live);
});
