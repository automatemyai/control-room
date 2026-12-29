"use strict";
// The self-check (SPEC "Self-check"): the Monday 3:30 AM Central schedule across DST, each shape check on synthetic
// rows shaped as measured on Claude Code 2.1.285 (values made up, never a real transcript), the banner text, and
// main's runner against a throwaway home folder (read only: nothing in it changes).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const SC = require("../src/lib/selfcheck");
const { createSelfCheck } = require("../src/main/selfcheck");

const Z = (s) => Date.parse(s);

// ---------- schedule ----------

test("the next run is the coming Monday 3:30 AM Central", () => {
  // Thu 2026-11-05 8:28 AM CST → Mon 2026-11-09 3:30 AM CST (UTC-6).
  assert.equal(SC.nextRun(Z("2026-11-05T14:28:00Z")), Z("2026-11-09T09:30:00Z"));
  // Monday before 3:30 → that morning; at 3:30 exactly or after → the next Monday.
  assert.equal(SC.nextRun(Z("2026-11-09T09:29:00Z")), Z("2026-11-09T09:30:00Z"));
  assert.equal(SC.nextRun(Z("2026-11-09T09:30:00Z")), Z("2026-11-16T09:30:00Z"));
  // Sunday night 11 PM Central is already Monday in UTC: still that Monday's 3:30.
  assert.equal(SC.nextRun(Z("2026-11-09T05:00:00Z")), Z("2026-11-09T09:30:00Z"));
});

test("DST weeks: 3:30 AM Central on both sides of each change", () => {
  // Fall back Sun 2026-11-01: the Monday before is CDT (UTC-5), the Monday after CST (UTC-6).
  assert.equal(SC.nextRun(Z("2026-10-22T12:00:00Z")), Z("2026-10-26T08:30:00Z"));
  assert.equal(SC.nextRun(Z("2026-10-31T12:00:00Z")), Z("2026-11-02T09:30:00Z"));
  // Spring forward Sun 2027-03-14: Mon 2027-03-08 is CST, Mon 2027-03-15 CDT.
  assert.equal(SC.nextRun(Z("2027-03-04T12:00:00Z")), Z("2027-03-08T09:30:00Z"));
  assert.equal(SC.nextRun(Z("2027-03-14T07:30:00Z")), Z("2027-03-15T08:30:00Z")); // asked during the skipped hour
  for (const t of [Z("2026-10-26T08:30:00Z"), Z("2027-03-15T08:30:00Z"), Z("2026-11-02T09:30:00Z")]) {
    const p = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", weekday: "short", hour: "numeric", minute: "2-digit" }).format(new Date(t));
    assert.equal(p, "Mon 3:30 AM");
  }
});

test("the version is read off `claude --version`", () => {
  assert.equal(SC.parseVersion("2.1.285 (Claude Code)\n"), "2.1.285");
  assert.equal(SC.parseVersion("v2.2.0-beta.1 (Claude Code)"), "2.2.0-beta.1");
  assert.equal(SC.parseVersion("command not found"), null);
  assert.equal(SC.versionCheck(null).result, "fail");
  assert.deepEqual(SC.versionCheck("2.1.285", ["2.1.285"]), { id: "version", name: "Claude Code version", result: "pass", reason: "2.1.285" });
  assert.match(SC.versionCheck("2.1.290", ["2.1.285", "2.1.290"]).reason, /agents still run 2\.1\.285/);
});

// ---------- hooks ----------

test("hook wiring: the install snippet passes; a missing event or matcher fails and is named", () => {
  const snippet = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "hooks", "settings-snippet.json"), "utf8"));
  // His real settings also hold other hooks (a PreToolUse Bash entry): they change nothing.
  snippet.hooks.PreToolUse.unshift({ matcher: "Bash", hooks: [{ type: "command", command: "/x/guard.py" }] });
  assert.equal(SC.hookWiringCheck(snippet).result, "pass");
  const noPost = JSON.parse(JSON.stringify(snippet));
  delete noPost.hooks.PostToolUse;
  noPost.hooks.PreToolUse = noPost.hooks.PreToolUse.filter((g) => g.matcher !== "AskUserQuestion");
  const r = SC.hookWiringCheck(noPost);
  assert.equal(r.result, "fail");
  assert.match(r.reason, /PreToolUse\(AskUserQuestion\), PostToolUse\(\*\)/);
  // A group for every tool covers AskUserQuestion too; "A|B" covers each tool it names.
  const wide = JSON.parse(JSON.stringify(snippet));
  wide.hooks.PreToolUse = [{ matcher: "Bash|AskUserQuestion", hooks: snippet.hooks.Stop[0].hooks }];
  assert.equal(SC.hookWiringCheck(wide).result, "pass");
  assert.equal(SC.hookWiringCheck(null).result, "fail");
  assert.equal(SC.hookWiringCheck({}).result, "fail");
});

const ev = (o) => ({ pane: "%1", session_id: "s-a", transcript_path: "/p/a.jsonl", event: "Stop", notification_type: null, tool_name: null,
  agent_id: null, prompt_head: null, from_peer: false, ts: "2026-11-05T14:00:00.000Z", ...o });

test("hook activity: every lane active in 24 h logged an event, matched by session id or pane", () => {
  const lanes = [{ key: "A", sessionId: "s-a", panes: ["%1"], active: true }, { key: "B", sessionId: "s-b", panes: ["%2"], active: true },
    { key: "C", sessionId: "s-c", panes: ["%3"], active: false }];
  assert.equal(SC.hookActivityCheck([ev({}), ev({ pane: "%2", session_id: "s-old" })], lanes).result, "pass");
  const r = SC.hookActivityCheck([ev({})], lanes);
  assert.equal(r.result, "fail");
  assert.match(r.reason, /from B /);
  assert.equal(SC.hookActivityCheck([], [lanes[2]]).result, "unknown");
});

test("event shapes: the fields the app reads; a null that the hook would map from a renamed field fails", () => {
  const good = [ev({ event: "UserPromptSubmit", prompt_head: "hi" }), ev({}), ev({ event: "Notification", notification_type: "idle_prompt" }),
    ev({ event: "PreToolUse", tool_name: "AskUserQuestion" }), ev({ event: "PostToolUse", tool_name: "Read", agent_id: "a1" })];
  const ok = SC.eventShapeCheck(good);
  assert.equal(ok.result, "pass");
  assert.match(ok.reason, /5 events OK; 1 from sub-agents/);
  assert.equal(SC.eventShapeCheck([]).result, "unknown");
  const bad = SC.eventShapeCheck([...good, ev({ event: null }), ev({ event: "Notification" }), ev({ event: "PostToolUse" }),
    ev({ event: "UserPromptSubmit" }), ev({ session_id: null })]);
  assert.equal(bad.result, "fail");
  for (const f of ["event ×1", "notification_type ×1", "tool_name ×1", "prompt_head ×1", "session_id ×1"]) assert.ok(bad.reason.includes(f), f);
  // PermissionDenied is our own wiring (the signals check owns it): known, and its tool_name is required.
  assert.equal(SC.eventShapeCheck([ev({ event: "PermissionDenied", tool_name: "Bash" })]).result, "pass");
  assert.match(SC.eventShapeCheck([ev({ event: "PermissionDenied" })]).reason, /tool_name ×1/);
  // A notification type the app does not know is counted, not failed (Claude Code adds them).
  assert.match(SC.eventShapeCheck([ev({ event: "Notification", notification_type: "auth_success" })]).reason, /new type/);
});

const PEER = '<cross-session-message from="uds:/tmp/cc-socks/1.sock" name="E: Accounting [5b0b94]">\nflush 9: full';
test("peer and idle prompts at the hook run through the app's peer parser", () => {
  const c = SC.eventPeerCounts([ev({ event: "UserPromptSubmit", prompt_head: PEER, from_peer: true }),
    ev({ event: "UserPromptSubmit", prompt_head: '[Cross-session idle notice] "E: Accounting", idle' }),
    ev({ event: "UserPromptSubmit", prompt_head: '<cross-session-message sender="x">' }), // a renamed attribute: no name
    ev({ event: "UserPromptSubmit", prompt_head: "my own words" })]);
  assert.deepEqual(c, { peer: 2, peerBad: 1, idle: 1, idleBad: 0 });
});

// ---------- transcripts ----------

const T0 = Z("2026-11-05T14:00:00Z");
const row = (o) => ({ isSidechain: false, uuid: "u" + Math.random(), timestamp: new Date(T0).toISOString(), ...o });
const userText = (text, o = {}) => row({ type: "user", message: { role: "user", content: text }, ...o });
const agentUse = (id) => row({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name: "Agent", input: { description: "d" } }] } });
const agentResult = (id, tur) => row({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id,
  content: [{ type: "text", text: "Async agent launched successfully." }] }] }, toolUseResult: tur });
const note = (taskId) => `<task-notification>\n<${taskId ? "task-id" : "taskid"}>${taskId || "x"}</${taskId ? "task-id" : "taskid"}>\n<status>completed</status>\n<summary>Agent "d" completed</summary>\n</task-notification>`;

function scanOf(rows) { const s = SC.newScan(); for (const r of rows) SC.scanRow(s, r); return s; }
const byId = (checks) => Object.fromEntries(checks.map((c) => [c.id, c]));

test("transcript shapes: every row type the app reads passes as measured on 2.1.285", () => {
  const s = scanOf([
    row({ type: "system", subtype: "compact_boundary", compactMetadata: { trigger: "manual" } }),
    row({ type: "system", subtype: "stop_hook_summary", hookCount: 2, hookInfos: [], hookErrors: [] }),
    row({ type: "system", subtype: "stop_hook_summary", hookCount: 2, hookInfos: [], hookErrors: ["Not ready yet"] }),
    row({ type: "permission-mode", permissionMode: "auto" }), row({ type: "permission-mode", permissionMode: "acceptEdits" }),
    agentUse("t1"), agentResult("t1", { isAsync: true, status: "async_launched", agentId: "ag1" }),
    agentUse("t1f"), agentResult("t1f", { status: "completed", agentId: "ag9" }), // a foreground run (2.1.353)
    userText(note("ag1"), { origin: { kind: "task-notification" } }),
    row({ type: "attachment", attachment: { type: "queued_command", commandMode: "task-notification", prompt: note("ag2"), origin: { kind: "task-notification" } } }),
    userText("Another Claude session sent a message:\n" + PEER, { isMeta: true, origin: { kind: "peer", from: "uds:x", name: "E: Accounting", body: "flush 9: full" } }),
    row({ type: "attachment", attachment: { type: "queued_command", commandMode: "prompt", prompt: PEER, origin: { kind: "peer", name: "E" } } }),
    userText('[Cross-session idle notice] "E: Accounting", idle', { isMeta: true }),
    userText("Another Claude session sent a message:\nno wrapper", { isMeta: true, origin: { kind: "peer", from: "uds:x" } }),
    userText("an ordinary prompt that mentions <cross-session-message in passing"), // his own: not a peer row
  ]);
  const c = byId(SC.transcriptChecks(s, { peer: 3, peerBad: 0, idle: 1, idleBad: 0 }));
  for (const id of ["compact", "stophook", "mode", "agent-launch", "task-notification", "peer", "idle-notice"]) assert.equal(c[id].result, "pass", id + ": " + c[id].reason);
  assert.match(c.peer.reason, /5 cross-session messages parse \(2 in transcripts, 3 at the hook\); 1 peer row without the wrapper/);
  assert.match(c["idle-notice"].reason, /2 idle notices parse/);
  assert.match(c.stophook.reason, /2 stop_hook_summary rows parse/);
});

test("transcript shapes: a changed row fails with a count, never its text", () => {
  const secret = "the code is 424242";
  const s = scanOf([
    row({ type: "system", subtype: "stop_hook_summary", hookCount: 1, hookInfos: [] }), // hookErrors gone
    row({ type: "permission-mode", permissionMode: "yolo" }),
    agentUse("t2"), agentResult("t2", { status: "launched", id: "ag3" }), // renamed fields
    userText(note(null), { origin: { kind: "task-notification" } }),
    userText(`<cross-session-message sender="E">${secret}`, { isMeta: true, origin: { kind: "peer" } }),
    userText(`[Cross-session idle notice] E went idle ${secret}`, { isMeta: true }),
  ]);
  const checks = SC.transcriptChecks(s), c = byId(checks);
  for (const id of ["stophook", "mode", "agent-launch", "task-notification", "peer", "idle-notice"]) assert.equal(c[id].result, "fail", id);
  assert.match(c.mode.reason, /new: yolo/);
  assert.equal(c.compact.result, "unknown", "no sample is not a fail");
  assert.ok(!JSON.stringify(checks).includes("424242"), "no message text in any reason");
});

test("transcript shapes: no rows at all is unknown, not fail; sidechain rows are skipped", () => {
  const s = scanOf([row({ type: "system", subtype: "compact_boundary", isSidechain: true })]);
  for (const c of SC.transcriptChecks(s)) assert.equal(c.result, "unknown", c.id);
  // A failed Agent call is not a launch to judge.
  const e = scanOf([agentUse("t3"), row({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t3", is_error: true, content: "boom" }] } })]);
  assert.equal(byId(SC.transcriptChecks(e))["agent-launch"].result, "unknown");
});

// ---------- session status ----------

test("session status files: busy, idle and shell are known; anything else or no field fails", () => {
  assert.deepEqual(SC.sessionStatusCheck(["busy", "idle", "idle", "shell"]), { id: "session-status", name: "Session status files", result: "pass", reason: "4 files: busy, idle, shell" });
  assert.equal(SC.sessionStatusCheck([]).result, "unknown");
  assert.equal(SC.sessionStatusCheck(["idle", "waiting"]).result, "pass"); // a dialog open (2026-12-08)
  const r = SC.sessionStatusCheck(["idle", "running", undefined]);
  assert.equal(r.result, "fail");
  assert.match(r.reason, /1 without a status field; new value running/);
});

// ---------- result ----------

test("the banner counts the fails and names the version; dismissed or all clear shows nothing", () => {
  assert.deepEqual(SC.summarize([{ result: "pass" }, { result: "fail" }, { result: "unknown" }, { result: "fail" }]), { failed: 2, unknown: 1, passed: 1, setup: 0 });
  assert.equal(SC.noticeText({ failed: 2, version: "2.1.290" }), "Self-check: 2 need a look.");
  assert.equal(SC.noticeText({ failed: 1, version: "2.1.290" }), "Self-check: 1 needs a look.");
  assert.equal(SC.noticeText({ failed: 1, version: "x", dismissed: true }), "");
  assert.equal(SC.noticeText({ failed: 0 }), "");
});

// ---------- main's runner ----------

function memStore(init = {}) { const data = { ...init }; return { data, get: (k) => data[k], set: (k, v) => { data[k] = v; } }; }

// A throwaway home: settings, the events log, one lane's session file and transcript. Every file's bytes and mtime
// are compared after the run: the self-check only reads.
function fakeHome(t, { statusValue = "idle", hooks = true } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "cr-selfcheck-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const w = (rel, text) => { const p = path.join(home, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p; };
  const snippet = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "hooks", "settings-snippet.json"), "utf8"));
  // His real settings also run cr-hook.mjs on the nine listening events (wired 2026-11-05 and 11-06; not in the snippet).
  for (const { event } of SC.LISTEN_WIRING) snippet.hooks[event] = [{ hooks: snippet.hooks.Stop[0].hooks }];
  w(".claude/settings.json", JSON.stringify(hooks ? snippet : {}));
  const sid = "11111111-2222-3333-4444-555555555555";
  w(".claude/sessions/4242.json", JSON.stringify({ pid: 4242, sessionId: sid, cwd: "/x", status: statusValue, version: "2.1.285" }));
  const now = Date.now(), iso = (ms) => new Date(ms).toISOString();
  const transcript = w(`.claude/projects/-x/${sid}.jsonl`, [
    JSON.stringify(row({ type: "assistant", message: { role: "assistant", content: [] }, timestamp: iso(now - 60000) })), // its last turn
    JSON.stringify({ type: "permission-mode", permissionMode: "auto", sessionId: sid }), // no timestamp, as on 2.1.285
    JSON.stringify(row({ type: "system", subtype: "stop_hook_summary", hookErrors: [], timestamp: iso(now - 50000) })),
    JSON.stringify(row({ type: "system", subtype: "compact_boundary", timestamp: iso(now - 8 * 86400000) })), // older than 7 days
  ].join("\n") + "\n");
  w(".control-room/events/events.jsonl", [ev({ session_id: sid, ts: iso(now - 30000) }), ev({ event: "UserPromptSubmit", prompt_head: PEER, session_id: sid, ts: iso(now - 20000) }),
    ev({ session_id: "someone-else", pane: "%99", event: null, ts: iso(now - 10000) })].map((e) => JSON.stringify(e)).join("\n") + "\n");
  const lanes = () => [{ key: "A", pid: 4242, sessionId: sid, transcriptPath: transcript, panes: ["%1"] }];
  return { home, lanes, transcript };
}

function snapshotTree(dir) {
  const out = {};
  const walk = (d) => { for (const n of fs.readdirSync(d)) { const p = path.join(d, n), st = fs.statSync(p);
    if (st.isDirectory()) walk(p); else out[p] = [st.mtimeMs, fs.readFileSync(p, "utf8")]; } };
  walk(dir);
  return out;
}

test("a run reads the real files' shapes, stores one result, and changes no file", async (t) => {
  const { home, lanes } = fakeHome(t);
  const before = snapshotTree(home);
  const store = memStore(), logs = [];
  let pushes = 0;
  const sc = createSelfCheck({ newest: async () => null, store, home, lanes, tracked: () => [], onChange: () => { pushes++; }, version: async () => "2.1.285", log: (m) => logs.push(m) });
  const [a, b] = [sc.run("manual"), sc.run("manual")];
  assert.equal(a, b, "one run at a time: the second ask gets the same run");
  assert.equal(sc.view().running, true);
  const r = await a;
  assert.equal(sc.view().running, false);
  assert.ok(pushes >= 2, "the snapshot follows the run's start and end");
  const c = byId(r.checks);
  assert.equal(c.version.result, "pass");
  assert.equal(c.hooks.result, "pass");
  assert.equal(c["hooks-listen"].result, "pass");
  assert.equal(c["hook-activity"].result, "pass");
  assert.equal(c.events.result, "pass", c.events.reason + " (another session's broken line is not a lane's)");
  assert.equal(c.mode.result, "pass");
  assert.equal(c.stophook.result, "pass");
  assert.equal(c.compact.result, "unknown", "the 8-day-old boundary is outside the window");
  assert.equal(c.peer.result, "pass");
  assert.equal(c["session-status"].result, "pass");
  assert.equal(r.failed, 0);
  assert.match(r.atCentral, /C[SD]T/);
  assert.deepEqual(store.data.selfcheck, r);
  assert.deepEqual(snapshotTree(home), before, "read only");
  assert.ok(logs.every((m) => !/flush 9/.test(m)), "no message text in the log");
});

test("a fail shows the banner until he dismisses that run; the next run's fail shows it again", async (t) => {
  const { home, lanes } = fakeHome(t, { statusValue: "thinking", hooks: false });
  const store = memStore();
  let n = 0;
  const sc = createSelfCheck({ newest: async () => null, store, home, lanes, tracked: () => [], onChange: () => {}, version: async () => "2.1.290", log: () => {}, now: () => Date.now() + n++ });
  const r = await sc.run("weekly");
  assert.equal(r.failed, 2);
  assert.equal(r.setup, 1);
  assert.deepEqual(r.checks.filter((c) => c.result === "fail").map((c) => c.id).sort(), ["hooks", "session-status"]);
  assert.equal(r.checks.find((c) => c.id === "hooks-listen").result, "unknown", "never set up: counted once, on the hooks row");
  assert.equal(sc.view().notice, "Self-check: 2 need a look.");
  assert.equal(sc.dismiss(12345), false, "only the shown run");
  assert.equal(sc.dismiss(r.runId), true);
  assert.equal(sc.view().notice, "");
  assert.equal(sc.view().dismissed, true);
  const r2 = await sc.run("manual");
  assert.notEqual(r2.runId, r.runId);
  assert.match(sc.view().notice, /^Self-check: 2 need a look/);
  assert.equal(sc.details().result.checks.length, r2.checks.length);
});

test("keeperAsk: measures again first; a still-failing check (or the signals check) goes to the configured keeper, a fixed one clears", async (t) => {
  const { home, lanes } = fakeHome(t);
  const store = memStore({ selfcheckCapsSince: Date.now() - SC.CAPS_WAIT_MS - 1000 }); // over its cap for longer than the wait: a card
  let chars = 1533; // the start-caps file (field report 2026-12-12: a day-old fail sent after the fix)
  const signals = { check: () => ({ id: "signals", name: "signals", result: "fail", reason: "r2" }), run: () => {} };
  const mk = (keeper) => createSelfCheck({ newest: async () => null, store, home, lanes, tracked: () => [], onChange: () => {}, version: async () => "2.1.322", log: () => {}, signals, keeper: () => keeper,
    setupConfig: () => ({ startCaps: { files: [{ path: "~/M.md", cap: 1500 }] } }), fileChars: () => chars });
  assert.deepEqual(await mk(null).keeperAsk("start-caps"), { error: "No keeper is set." });
  const sc = mk("H");
  assert.equal(sc.details().keeper, "H");
  const a = await sc.keeperAsk("start-caps");
  assert.equal(a.key, "H");
  assert.match(a.text, /^Switchboard's self-check found a problem: .*\(Claude Code 2\.1\.322\)\. .*\nDetails: ~\/M\.md is 1,533 characters, cap 1,500\n.*touch ~\/\.control-room\/selfcheck-recheck/);
  assert.equal(store.get("selfcheck").trigger, "recheck");
  assert.match((await sc.keeperAsk("signals")).text, /Details: r2/); // its own run, not a recheck
  chars = 1056; // fixed since the stored run
  assert.deepEqual(await sc.keeperAsk("start-caps"), { cleared: true });
  assert.equal(store.get("selfcheck").checks.find((c) => c.id === "start-caps").result, "pass");
  assert.deepEqual(await sc.keeperAsk("nope"), { cleared: true });
});

test("agent messaging wiring: the snippet passes; a Mac wired before the message check fails and says which hook", () => {
  const snippet = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "hooks", "settings-snippet.json"), "utf8"));
  assert.equal(SC.agentsWiringCheck(snippet).result, "pass");
  const old = JSON.parse(JSON.stringify(snippet));
  old.hooks.PreToolUse = old.hooks.PreToolUse.filter((g) => !g.hooks.some((h) => /cr-message/.test(h.command)));
  const r = SC.agentsWiringCheck(old);
  assert.equal(r.result, "fail");
  assert.match(r.reason, /cr-message\.mjs is not wired on PreToolUse\(SendMessage\)/);
  assert.doesNotMatch(r.reason, /cr-context/);
  for (const g of old.hooks.UserPromptSubmit) g.hooks = g.hooks.filter((h) => !/cr-context/.test(h.command));
  assert.match(SC.agentsWiringCheck(old).reason, /cr-context\.mjs is not wired on UserPromptSubmit/);
  assert.equal(SC.agentsWiringCheck({}).result, "unknown", "never set up: counted once, on the hook wiring row");
  assert.equal(SC.agentsWiringCheck(null).result, "fail");
});

test("a run adds the self-clear hook row only while self-clear is on", async (t) => {
  const { home, lanes } = fakeHome(t);
  const mk = (cfg) => createSelfCheck({ newest: async () => null, store: memStore(), home, lanes, tracked: () => [], onChange: () => {}, version: async () => "2.1.322", log: () => {}, setupConfig: () => cfg });
  const ids = async (cfg) => (await mk(cfg).run("manual")).checks.map((c) => c.id);
  assert.equal((await ids({})).includes("hooks-clear"), false);
  assert.equal((await ids({ selfClear: { on: true } })).includes("hooks-clear"), true);
});

test("a lane's recheck: touching selfcheck-recheck runs the check at the next tick, once", async (t) => {
  const { home, lanes } = fakeHome(t);
  const clock = Z("2026-11-05T14:28:00Z");
  let runs = 0;
  const store = memStore();
  const sc = createSelfCheck({ newest: async () => null, store, home, lanes, tracked: () => [], onChange: () => {}, version: async () => "2.1.285", log: () => { runs++; }, now: () => clock });
  assert.equal(sc.tick(), false); // no file
  const f = path.join(home, ".control-room", SC.RECHECK_FILE);
  fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, "");
  const touched = fs.statSync(f).mtimeMs;
  store.set("selfcheck", { at: touched - 60000, checks: [] }); // the stored run is older than the touch (the clock stays before Monday)
  assert.equal(sc.tick(), true);
  await sc.run();
  assert.equal(runs, 1);
  assert.equal(store.get("selfcheck").trigger, "recheck");
  store.set("selfcheck", { ...store.get("selfcheck"), at: touched + 500 }); // that run started after the touch
  assert.equal(sc.tick(), false);
});

test("at launch it runs only when the installed version differs from the last checked one", async (t) => {
  const { home, lanes } = fakeHome(t);
  let version = "2.1.285", runs = 0;
  const store = memStore();
  const sc = createSelfCheck({ newest: async () => null, store, home, lanes, tracked: () => [], onChange: () => {}, version: async () => version, log: () => { runs++; } });
  await sc.launch();
  assert.equal(runs, 1, "never checked: runs");
  await sc.launch();
  assert.equal(runs, 1, "same version: no run");
  version = "2.1.290";
  await sc.launch();
  assert.equal(runs, 2);
  assert.equal(store.data.selfcheck.version, "2.1.290");
});

test("at launch a result from other self-check code runs again (an Update with a fix clears its old fail)", async (t) => {
  const { home, lanes } = fakeHome(t);
  const store = memStore();
  let runs = 0;
  const mk = (codeId) => createSelfCheck({ newest: async () => null, store, home, lanes, tracked: () => [], onChange: () => {}, version: async () => "2.1.322", log: () => { runs++; }, codeId });
  await mk("old").launch();
  assert.equal(runs, 1);
  assert.equal(store.data.selfcheck.codeId, "old");
  await mk("old").launch();
  assert.equal(runs, 1, "same code, same version: no run");
  await mk("new").launch();
  assert.equal(runs, 2, "new code: runs");
  assert.equal(store.data.selfcheck.codeId, "new");
});

test("the weekly run is due-based: it fires once at or after Monday 3:30 AM Central, then waits a week", async (t) => {
  const { home, lanes } = fakeHome(t);
  let clock = Z("2026-11-05T14:28:00Z"), runs = 0;
  const sc = createSelfCheck({ newest: async () => null, store: memStore(), home, lanes, tracked: () => [], onChange: () => {}, version: async () => "2.1.285",
    log: () => { runs++; }, now: () => clock });
  assert.equal(sc.due, Z("2026-11-09T09:30:00Z"));
  assert.equal(sc.tick(), false);
  clock = Z("2026-11-09T11:00:00Z"); // the Mac slept through 3:30
  assert.equal(sc.tick(), true);
  assert.equal(sc.due, Z("2026-11-16T09:30:00Z"));
  assert.equal(sc.tick(), false);
  await sc.run(); // the in-flight run
  assert.equal(runs, 1);
});

test("opening the panel asks the signals check to freshen with the last installed version; Robots' reads do not", async (t) => {
  const { home, lanes } = fakeHome(t);
  const asked = [];
  const signals = { running: false, run() {}, check: () => null, result: () => ({ at: 7 }), freshen: (v) => { asked.push(v); return false; } };
  const sc = createSelfCheck({ newest: async () => null, store: memStore(), home, lanes, tracked: () => [], onChange: () => {}, version: async () => "2.1.285", log: () => {}, signals });
  await sc.run("launch");
  sc.details();
  assert.deepEqual(asked, [], "details() alone (Robots) never starts a run");
  const d = sc.open();
  assert.deepEqual(asked, ["2.1.285"]);
  assert.equal(d.signalsAt, 7);
});

test("a lane's activity is its last turn, never the file's mtime: idle 2.1.285 sessions append bookkeeping rows (2026-11-09)", () => {
  const turn = (type, ts) => ({ type, timestamp: ts });
  assert.equal(SC.lastTurnAt([turn("user", "2026-11-07T13:00:00.000Z"), turn("assistant", "2026-11-07T13:01:00.000Z"),
    { type: "artifact-autoreact-ledger" }, { type: "permission-mode" }, null, { type: "bridge-session" }]), Date.parse("2026-11-07T13:01:00.000Z"));
  assert.equal(SC.lastTurnAt([{ type: "artifact-autoreact-ledger" }]), 0);
  assert.equal(SC.lastTurnAt([turn("user", "not a time")]), 0);
});

test("a failed tool's PostToolUseFailure is a known event carrying its tool name (wired 2026-11-06)", () => {
  assert.equal(SC.eventShapeCheck([ev({ event: "PostToolUseFailure", tool_name: "Bash" })]).result, "pass");
  const r = SC.eventShapeCheck([ev({ event: "PostToolUseFailure", tool_name: "" })]);
  assert.equal(r.result, "fail");
  assert.match(r.reason, /tool_name ×1/);
  assert.ok(SC.LISTEN_WIRING.some((w) => w.event === "PostToolUseFailure"));
});

test("claude's version is read from a claude on the PATH when it is in none of the usual folders", async () => {
  const { claudeVersion } = require("../src/main/selfcheck");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-bin-"));
  fs.writeFileSync(path.join(dir, "claude"), "#!/bin/sh\necho '9.8.7 (Claude Code)'\n", { mode: 0o755 });
  assert.equal(await claudeVersion([], { PATH: "/nowhere:" + dir }), "9.8.7");
  assert.equal(await claudeVersion([], { PATH: "/nowhere" }), null);
});

test("the raw reasons behind Details take the team's own word for an agent (config groupNames one / many)", () => {
  const w = { one: "lane", many: "lanes" };
  assert.match(SC.versionCheck("2.1.290", ["2.1.285"], w).reason, /lanes still run 2\.1\.285/);
  const one = [{ key: "A", sessionId: "s-a", panes: ["%1"], active: true }];
  const none = SC.hookActivityCheck([], [], w);
  assert.equal(none.name, "Hook events from each lane");
  assert.equal(none.reason, "no lane was active in the last 24 hours");
  assert.equal(SC.hookActivityCheck([], []).name, "Hook events from each agent");
  assert.equal(SC.hookActivityCheck([], []).reason, "no agent was active in the last 24 hours");
  assert.equal(SC.hookActivityCheck([{ session_id: "s-a" }], one, w).reason, "1 active lane logged events in 24 h");
  assert.equal(SC.hookActivityCheck([{ session_id: "s-a" }], one).reason, "1 active agent logged events in 24 h");
  assert.equal(SC.eventShapeCheck([], w).reason, "no lane events in the last 24 hours");
  assert.equal(SC.eventShapeCheck([]).reason, "no agent events in the last 24 hours");
  assert.equal(SC.sessionStatusCheck([], w).reason, "no running lane has a session file");
  assert.equal(SC.sessionStatusCheck([]).reason, "no running agent has a session file");
});

test("self-clear's advice hook: asked only while self-clear is on; a missing event fails and is named", () => {
  const snippet = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "hooks", "settings-snippet.json"), "utf8"));
  assert.equal(SC.clearWiringCheck(snippet, false), null, "self-clear off: no row");
  assert.equal(SC.clearWiringCheck({}, false), null);
  assert.equal(SC.clearWiringCheck(snippet, true).result, "pass", "the install snippet wires it on both events");
  // A Mac wired before self-clear: cr-hook.mjs everywhere, cr-context.mjs nowhere.
  const old = JSON.parse(JSON.stringify(snippet));
  for (const ev of Object.keys(old.hooks)) for (const g of old.hooks[ev]) g.hooks = g.hooks.filter((h) => !/cr-context/.test(h.command));
  assert.equal(SC.hookWiringCheck(old).result, "pass");
  const r = SC.clearWiringCheck(old, true);
  assert.equal(r.result, "fail");
  assert.match(r.reason, /not wired on UserPromptSubmit, PostToolUse/);
  // Only one event gone: that one is named. Under a one-tool matcher it does not count (the advice must follow every tool).
  const half = JSON.parse(JSON.stringify(snippet));
  for (const g of half.hooks.PostToolUse) g.matcher = "Bash";
  assert.match(SC.clearWiringCheck(half, true).reason, /not wired on PostToolUse \(/);
  assert.equal(SC.clearWiringCheck(null, true).result, "fail");
  const never = SC.clearWiringCheck({}, true);
  assert.equal(never.result, "unknown", "never set up: counted once, on the hook wiring row");
  assert.equal(never.note, "Waits on setup");
});

test("a Mac that was never set up reads as setup, not a break: one item, its own banner and words", async (t) => {
  const none = SC.hookWiringCheck({});
  assert.equal(none.result, "fail");
  assert.equal(none.setup, true);
  assert.equal(SC.listenWiringCheck({}).result, "unknown");
  const snippet = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "hooks", "settings-snippet.json"), "utf8"));
  delete snippet.hooks.PostToolUse;
  assert.equal(SC.hookWiringCheck(snippet).setup, undefined, "some wired, one gone: a break, the old words");
  assert.equal(SC.listenWiringCheck({ hooks: { Stop: snippet.hooks.Stop } }).result, "fail", "the main hooks are there: missing listeners still fail");
  assert.deepEqual(SC.summarize([none, SC.listenWiringCheck({})]), { failed: 1, unknown: 1, passed: 0, setup: 1 });
  const SETUP = "Setup isn't finished.";
  assert.equal(SC.noticeText({ failed: 1, setup: 1, version: "2.1.290" }), SETUP);
  assert.match(SC.noticeText({ failed: 2, setup: 1, version: "2.1.290" }), /^Self-check: 2 need a look/);
  assert.equal(SC.noticeText({ failed: 1, setup: 1, dismissed: true }), "");
  // A home with no ~/.claude/settings.json at all (a new Mac): the same, never "could not be read".
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "cr-sc-new-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const sc = createSelfCheck({ newest: async () => null, store: memStore(), home, lanes: () => [], tracked: () => [], onChange: () => {}, version: async () => "2.1.290", log: () => {} });
  const r = await sc.run("launch");
  assert.equal(r.checks.find((c) => c.id === "hooks").setup, true);
  assert.equal(r.failed, 1);
  assert.equal(sc.view().notice, SETUP);
});

test("Claude Code up to date: older than the newest stable fails with both numbers; lanes on an older one say restart when idle", () => {
  assert.equal(SC.compareVersions("2.1.322", "2.1.332"), -1);
  assert.equal(SC.compareVersions("2.1.332", "2.1.332"), 0);
  assert.equal(SC.compareVersions("2.2.0", "2.1.339"), 1);
  assert.equal(SC.currentCheck("2.1.332", null).result, "unknown", "offline is never a fail");
  const stale = SC.currentCheck("2.1.322", "2.1.332", ["2.1.322"]);
  assert.equal(stale.result, "fail");
  assert.match(stale.reason, /installed 2\.1\.322 · newest 2\.1\.332; 1 agent on an older version: restart when idle/);
  assert.equal(SC.currentCheck("2.1.339", "2.1.332", ["2.1.339"]).result, "pass", "newer than stable passes");
  assert.equal(SC.currentCheck("2.1.339", "2.1.332", ["2.1.283"]).result, "fail", "a lane still on an old binary needs a restart");
  // 12-08: installed ahead of stable read "newest 2.1.332"; a lane on stable is still behind what a restart gives it
  const ahead = SC.currentCheck("2.1.337", "2.1.332", ["2.1.332", "2.1.337"]);
  assert.equal(ahead.result, "fail");
  assert.match(ahead.reason, /^installed 2\.1\.337 \(newer than stable 2\.1\.332\); 1 /);
  assert.equal(ahead.act, "restart");
  // 12-20: current copy, every older lane already queued → nothing needs a look; the queue stays in Details
  const queued = SC.currentCheck("2.1.352", "2.1.352", ["2.1.340", "2.1.352"], null, null, [true, false]);
  assert.equal(queued.result, "pass");
  assert.match(queued.reason, /^installed 2\.1\.352 · newest 2\.1\.352; 1 agent restart as each goes idle$/);
  assert.equal(SC.currentCheck("2.1.352", "2.1.352", ["2.1.340"], null, null, [false]).result, "fail", "not queued: still its card");
});

test("held sends and can't-read questions count the last 24 h of their logs, never the saved screens", () => {
  const now = Date.parse("2026-12-08T16:00:00Z"), since = now - SC.EVENTS_WINDOW_MS;
  const lines = ["2026-12-07T15:00:00.000Z h needs-you 200s, no card, box false", "│ 1 to approve · 2 to deny", "---",
    "2026-12-08T15:00:00.000Z c needs-you 190s, no card, box false", "some screen line 2026-12-08T15:00:00.000Z x", "---"];
  assert.equal(SC.countSince(lines, since), 1, "only heads count, only within 24 h");
  assert.equal(SC.heldSendsCheck(0).result, "pass");
  assert.equal(SC.heldSendsCheck(1).result, "fail");
  assert.equal(SC.cantReadCheck(4).result, "pass");
  assert.equal(SC.cantReadCheck(5).result, "fail");
});

test("Claude Code up to date: the card's button is switch for a copy that never updates itself, restart for old lanes", () => {
  assert.equal(SC.currentCheck("2.1.322", "2.1.332", [], null, { ok: false, why: "npm" }).act, "update", "an npm copy is updated where it is");
  assert.equal(SC.currentCheck("2.1.322", "2.1.332", [], null, { ok: false, why: "other" }).act, "switch");
  assert.equal(SC.currentCheck("2.1.322", "2.1.332", [], null, { ok: false, why: "other" }).act, "switch");
  assert.equal(SC.currentCheck("2.1.322", "2.1.332", [], null, { ok: false, why: "off" }).act, undefined, "updates off: a setting, no button");
  assert.equal(SC.currentCheck("2.1.322", "2.1.332", ["2.1.322"], null, { ok: true, why: null }).act, "restart");
  assert.equal(SC.currentCheck("2.1.332", "2.1.332", ["2.1.283"], null, { ok: false, why: "npm" }).act, "restart", "current binary: only the lanes need it");
  assert.equal(SC.currentCheck("2.1.332", "2.1.332", ["2.1.332"]).act, undefined);
  assert.match(SC.currentCheck("2.1.322", "2.1.332", [], null, { ok: false, why: "npm" }).reason, /install: npm$/);
});

test("Mark reviewed: a reviewed-through time later than 24 h ago starts the count; a bad file is ignored", () => {
  assert.deepEqual(SC.reviewedTimes({ "held-sends": "2026-12-09T19:00:00.000Z", "cant-read": "nonsense", other: "2026-12-09T19:00:00.000Z" }),
    { "held-sends": Date.parse("2026-12-09T19:00:00.000Z") });
  assert.deepEqual(SC.reviewedTimes(null), {});
  assert.deepEqual(SC.reviewedTimes([1]), {});
  const day = 1000;
  assert.equal(SC.countFrom(day, 2000), 2000, "a later review wins");
  assert.equal(SC.countFrom(day, 500), day, "an older review never widens the window");
  assert.equal(SC.countFrom(day, undefined), day);
  assert.equal(SC.heldSendsCheck(1).act, "reviewed", "a fail offers Mark reviewed");
  assert.equal(SC.heldSendsCheck(0).act, undefined);
  assert.equal(SC.cantReadCheck(4).act, undefined, "a pass under the cap offers nothing");
  assert.equal(SC.cantReadCheck(5).act, "reviewed");
  assert.match(SC.heldSendsCheck(0, true).reason, /^none since marked reviewed$/);
  assert.match(SC.cantReadCheck(2, true).reason, /^2 questions the app couldn't read since marked reviewed;/);
});

test("markReviewed writes only that id's time (0600), keeps the other, refuses other ids, and the next run counts from it", async (t) => {
  const { home, lanes } = fakeHome(t);
  const cr = path.join(home, ".control-room");
  fs.mkdirSync(cr, { recursive: true });
  const at = Date.now(), old = new Date(at - 3600000).toISOString(), older = new Date(at - 7200000).toISOString();
  fs.writeFileSync(path.join(cr, "phantom-holds.log"), `${older} h needs-you 200s, no card, box false\nscreen\n---\n`);
  fs.writeFileSync(path.join(cr, "cant-read.log"), Array.from({ length: 5 }, () => `${old} h`).join("\n") + "\n");
  fs.writeFileSync(path.join(cr, "reviewed-through.json"), JSON.stringify({ "cant-read": older, junk: 1 }));
  const store = memStore();
  const sc = createSelfCheck({ newest: async () => null, store, home, lanes, tracked: () => [], onChange: () => {}, version: async () => "2.1.285", log: () => {}, now: () => at });
  let c = byId((await sc.run("manual")).checks);
  assert.equal(c["held-sends"].result, "fail");
  assert.equal(c["held-sends"].act, "reviewed");
  assert.equal(c["cant-read"].result, "fail", "lines after the review time still count");
  assert.deepEqual(await sc.markReviewed("hooks"), { ok: false, error: "That check can't be marked reviewed." });
  assert.deepEqual(await sc.markReviewed("held-sends"), { ok: true });
  const file = path.join(cr, "reviewed-through.json");
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), { "cant-read": older, "held-sends": new Date(at).toISOString() });
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  await sc.run("manual"); // markReviewed's own run may still be going: this ask gets it
  c = byId(store.data.selfcheck.checks);
  assert.equal(c["held-sends"].result, "pass");
  assert.equal(c["held-sends"].reason, "none since marked reviewed");
  assert.equal(c["cant-read"].result, "fail");
  assert.ok(fs.readFileSync(path.join(cr, "phantom-holds.log"), "utf8").includes("screen"), "the evidence stays on disk");
});

test("Tools up to date: Homebrew's own answer, names and versions only; no Homebrew or none of its tools leaves the row out", () => {
  const DAY = 24 * 3600000, now = Z("2026-12-15T22:00:00Z");
  const installed = "gh 2.96.0\ngit 2.55.0\nnode 26.3.0 26.4.0\ntmux 3.7c\n";
  const outdated = (list) => JSON.stringify({ formulae: list.map(([name, v, pinned = false]) => ({ name, installed_versions: ["0"], current_version: v, pinned })), casks: [] });
  assert.equal(SC.toolsCheck(null), null, "no Homebrew: no row");
  assert.equal(SC.toolsCheck({ installed: "", outdated: outdated([]), listAt: now, now }), null, "Homebrew installed none of them: no row");
  assert.equal(SC.toolsCheck({ installed: null, outdated: null, listAt: now, now }).result, "unknown");
  assert.equal(SC.toolsCheck({ installed, outdated: "Error: nope", listAt: now, now }).result, "unknown");

  const ok = SC.toolsCheck({ installed, outdated: outdated([["fmt", "12.2.1"]]), listAt: now - 4 * DAY, now });
  assert.deepEqual([ok.id, ok.result], ["tools", "pass"]);
  assert.equal(ok.reason, "git 2.55.0, gh 2.96.0, node 26.4.0, tmux 3.7c (Homebrew's list is 4 days old)", "another formula behind is not this row's; the newest installed version of each");

  const bad = SC.toolsCheck({ installed, outdated: outdated([["tmux", "3.8a"], ["fmt", "12.2.1"], ["git", "2.56.1"], ["node", "27.0.0", true]]), listAt: now - 12 * DAY, now });
  assert.equal(bad.result, "fail");
  assert.equal(bad.reason, "git 2.55.0 → 2.56.1; tmux 3.7c → 3.8a (Homebrew's list is 12 days old). To update: brew update, then brew upgrade git tmux (tmux and node only while no agent is working)", "a pinned tool is the user's choice");
  assert.equal(bad.act, undefined, "no button of its own: the keeper's ask is the fix");

  const old = SC.toolsCheck({ installed, outdated: outdated([]), listAt: now - 45 * DAY, now });
  assert.deepEqual([old.result, old.note], ["unknown", "Homebrew's list is old"], "an old list with nothing behind is not a pass");
  assert.equal(SC.toolsCheck({ installed, outdated: outdated([]), listAt: null, now }).result, "unknown");
  assert.equal(SC.toolsCheck({ installed, outdated: outdated([["gh", "2.107.0"]]), listAt: now - 45 * DAY, now }).result, "fail", "behind is behind, however old the list");
  assert.equal(SC.toolsCheck({ installed: "git 2.55.0\n", outdated: outdated([["git", "9`rm -rf`;$(x)"]]), listAt: now, now }).reason, "git 2.55.0 → 9rm-rfx (Homebrew's list is from today). To update: brew update, then brew upgrade git", "a version is cut to version characters");
});

test("the runner adds the Tools row only where its read gives one", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "cr-sc-tools-"));
  const mk = (tools) => createSelfCheck({ newest: async () => null, store: { get: () => null, set: () => {} }, home, lanes: () => [], tracked: () => [], onChange: () => {}, version: async () => "2.1.322", log: () => {}, ...(tools ? { tools } : {}) });
  const ids = async (sc) => (await sc.run("manual")).checks.map((c) => c.id);
  assert.ok(!(await ids(mk(null))).includes("tools"));
  assert.ok(!(await ids(mk(async () => null))).includes("tools"), "no Homebrew");
  assert.ok(!(await ids(mk(async () => { throw new Error("x"); }))).includes("tools"), "a failed read is no row, never a throw");
  const r = await mk(async () => ({ installed: "gh 2.96.0\n", outdated: '{"formulae":[{"name":"gh","current_version":"2.107.0","pinned":false}]}', listAt: Date.now(), now: Date.now() })).run("manual");
  assert.equal(r.checks.find((c) => c.id === "tools").result, "fail");
  fs.rmSync(home, { recursive: true, force: true });
});

test("say: a failing card's own line, this Mac's numbers and file names, never the whole path", () => {
  assert.equal(SC.currentCheck("2.1.322", "2.1.332").say, "Installed 2.1.322; the newest is 2.1.332.");
  assert.match(SC.currentCheck("2.1.339", "2.1.332", ["2.1.283", "2.1.283"]).say, /^2 \w+ still run a version older than 2\.1\.339\.$/);
  const caps = SC.startCapsCheck({ startCaps: { files: [{ path: "/a/b/CLAUDE.md", cap: 10 }] } }, () => 12);
  assert.equal(caps.say, "CLAUDE.md is 12 characters, cap 10.");
  assert.match(caps.reason || caps.detail || JSON.stringify(caps), /\/a\/b\/CLAUDE\.md/);
});

test("Phone opens each Mac directly: a row only when config phoneDirect is set and ignored", async (t) => {
  assert.equal(SC.phoneDirectCheck(""), null, "unset, or set and working: no row");
  assert.equal(SC.phoneDirectCheck(undefined), null);
  const D = require("../src/main/phone/direct");
  const off = D.mode({ flag: true, host: "mac.local" }).why;
  const c = SC.phoneDirectCheck(off);
  assert.equal(c.id, "phone-direct");
  assert.equal(c.result, "fail");
  assert.match(c.reason, /not a Tailscale name \(name.example.ts.net\), so it is ignored: fix that and restart Switchboard, or take phoneDirect out of config$/);
  assert.equal(SC.phoneDirectCheck(D.mode({ flag: true, host: "mac.local" }).why).result, "fail", "not a Tailscale name");
  assert.equal(D.mode({ flag: true, host: "mac.example.ts.net" }).why, "", "set and working: no words, so no row");
  // The runner carries it through its dep, and leaves it out without one.
  const { home, lanes } = fakeHome(t, { statusValue: "idle", hooks: true });
  const mk = (dep) => createSelfCheck({ newest: async () => null, store: memStore(), home, lanes, tracked: () => [], onChange: () => {}, version: async () => "2.1.285", log: () => {}, ...dep });
  const ids = async (dep) => (await mk(dep).run("manual")).checks.map((x) => x.id);
  assert.ok((await ids({ phoneDirect: () => off })).includes("phone-direct"));
  assert.ok(!(await ids({ phoneDirect: () => "" })).includes("phone-direct"));
  assert.ok(!(await ids({})).includes("phone-direct"));
});

// ---------- new model review (SPEC § Model switch › New model review) ----------
test("a model no one reviewed fails, naming it and its agents; a listed or reviewed one passes", () => {
  const cfg = { keeper: "K" };
  assert.equal(SC.modelReviewCheck({}, [{ name: "B", model: "claude-opus-5-7" }]), null, "no keeper: no row");
  assert.equal(SC.modelReviewCheck({ keeper: "K", modelReview: false }, [{ name: "B", model: "claude-opus-5-7" }]), null, "turned off: no row");
  assert.equal(SC.modelReviewCheck(cfg, [{ name: "A", model: "claude-opus-5-6[1m]" }, { name: "C", model: "claude-fable-5-2" }, { name: "D", model: "opus" }, { name: "E", model: null }]).result, "pass",
    "versions in the picker's list, a bare alias and an unknown model pass");
  const c = SC.modelReviewCheck(cfg, [{ name: "A", model: "claude-opus-5-7[1m]" }, { name: "B", model: "claude-opus-5-7" }, { name: "C", model: "claude-sonnet-5-6" }]);
  assert.equal(c.id, "model-review");
  assert.equal(c.result, "fail");
  assert.equal(c.reason, "Opus 5.7 (claude-opus-5-7[1m]) on A, B");
  assert.equal(c.say, "Not reviewed yet: Opus 5.7.");
  assert.equal(SC.modelReviewCheck({ ...cfg, modelsReviewed: ["opus-5-7"] }, [{ name: "A", model: "claude-opus-5-7[1m]" }]).result, "pass", "reviewed with the user: passes");
  assert.equal(SC.modelReviewCheck({ ...cfg, modelsReviewed: ["claude-opus-5-7"] }, [{ name: "A", model: "claude-opus-5-7" }]).result, "pass", "a full id in the list counts too");
});

test("a start file newly over its cap waits five minutes and is measured again before it is a card (ruled 2026-12-29)", async (t) => {
  const { home, lanes } = fakeHome(t);
  const store = memStore();
  let clock = Z("2026-11-05T14:28:00Z"), chars = 1533;
  const sc = createSelfCheck({ newest: async () => null, store, home, lanes, tracked: () => [], onChange: () => {}, version: async () => "2.1.322", log: () => {}, now: () => clock,
    setupConfig: () => ({ startCaps: { files: [{ path: "~/M.md", cap: 1500 }] } }), fileChars: () => chars });
  const caps = () => store.get("selfcheck").checks.find((c) => c.id === "start-caps");
  const t0 = clock;
  await sc.run("manual");
  assert.deepEqual([caps().result, caps().note, store.get("selfcheck").failed], ["unknown", SC.CAPS_WAIT_NOTE, 0]);
  assert.equal(store.get("selfcheckCapsSince"), t0);
  clock = t0 + SC.CAPS_WAIT_MS - 1000;
  assert.equal(sc.tick(), false, "the wait is not up");
  clock = t0 + SC.CAPS_WAIT_MS;
  assert.equal(sc.tick(), true);
  await sc.run();
  assert.deepEqual([caps().result, store.get("selfcheck").trigger, store.get("selfcheck").failed], ["fail", "recheck", 1]);
  clock += 60000;
  assert.equal(sc.tick(), false, "one run ends the wait");
  chars = 1056; // trimmed
  await sc.run("manual");
  assert.deepEqual([caps().result, store.get("selfcheckCapsSince")], ["pass", null]);
  chars = 1533; clock += 3600000; // over again later: a new wait
  await sc.run("manual");
  assert.equal(caps().result, "unknown");
  chars = 1000; clock += SC.CAPS_WAIT_MS;
  assert.equal(sc.tick(), true);
  await sc.run();
  assert.equal(caps().result, "pass", "trimmed inside the wait: never a card");
  // the pure half
  const f = { id: "start-caps", name: "n", result: "fail", reason: "r", say: "s" };
  assert.deepEqual(SC.capsHold(f, null, 100), { check: { id: "start-caps", name: "n", result: "unknown", reason: "r", note: SC.CAPS_WAIT_NOTE }, since: 100 });
  assert.deepEqual(SC.capsHold(f, 100, 100 + SC.CAPS_WAIT_MS), { check: f, since: 100 });
  assert.equal(SC.capsHold(f, 9e15, 100).since, 100, "a time from the future starts over");
  assert.equal(SC.capsRecheckDue(null, 0, 1e9), false);
});
