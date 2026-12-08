"use strict";
// The listening hooks (SPEC "Hook signals"): PreCompact / PostCompact, SessionStart / SessionEnd, PermissionRequest,
// StopFailure and SubagentStart / SubagentStop. Each event line is shaped exactly as cr-hook.mjs wrote it on the real log
// (2026-11-05 7:27-9:36 PM CST, Claude Code 2.1.285; values made up) plus the coordinator's live runs: what each one
// drives, and that the older signal still works alone (the hook can be missed).
const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../src/lib/state");
const { parseLines } = require("../src/lib/transcript");
const { createSubs, applySubItem, endSubByAgent, listSubs } = require("../src/lib/subagents");
const { createTrack, applyTrackItem, deriveFlush, parseGitLog } = require("../src/addons/flush/lib");
const SC = require("../src/lib/selfcheck");

const T0 = Date.parse("2026-11-06T01:44:26.806Z");
const sec = (s) => T0 + s * 1000;
// One cr-hook.mjs line: every field record() writes, `extra` only on the listening events.
const LISTEN = new Set(["PermissionRequest", "StopFailure", "PreCompact", "PostCompact", "SessionStart", "SessionEnd", "SubagentStart", "SubagentStop"]);
// s: seconds after T0.
const line = (event, s, o = {}) => ({ pane: "%9", session_id: "s-lane", transcript_path: "/Users/x/.claude/projects/p/s-lane.jsonl", event,
  notification_type: null, tool_name: null, tool_input: null, send_to: null, send_wants_reply: false, agent_id: null,
  ...(LISTEN.has(event) ? { extra: {} } : {}), prompt_head: null, from_peer: false, ts: new Date(sec(s)).toISOString(), ...o });
const mine = (at) => line("UserPromptSubmit", at, { prompt_head: "made-up ask" });
const stop = (at) => line("Stop", at);
const post = (at, o = {}) => line("PostToolUse", at, { tool_name: "Bash", ...o });
const preCompact = (at, trigger = "manual") => line("PreCompact", at, { extra: { trigger } });
const postCompact = (at, trigger = "manual") => line("PostCompact", at, { extra: { trigger } });
const start = (at, source, o = {}) => line("SessionStart", at, { extra: { source }, ...o });
const end = (at, reason, o = {}) => line("SessionEnd", at, { extra: { reason }, ...o });
const permission = (at, o = {}) => line("PermissionRequest", at, { tool_name: "Bash", ...o });
const promptNote = (at) => line("Notification", at, { notification_type: "permission_prompt" });
const failure = (at, error_type) => line("StopFailure", at, { extra: error_type === undefined ? {} : { error_type } });
const subStart = (at, id) => line("SubagentStart", at, { agent_id: id, extra: { agent_type: "general-purpose" } });
const subStop = (at, id, type = "general-purpose") => line("SubagentStop", at, { agent_id: id, extra: { agent_type: type } });
const run = (events, rec = S.initialRecord(), ctx = {}) => events.reduce((r, e) => S.applyEvent(r, e, ctx), rec);
const lineOf = (r, now, o = {}) => S.statusLine(r, { now, ...o });

// ---------- 1. compacting ----------

test("compacting: PreCompact starts it (manual, as measured), SessionStart compact then PostCompact end it", () => {
  // Measured order of a manual /compact: Stop … PreCompact … SessionStart(compact) … PostCompact; no prompt, no Stop.
  const idle = run([mine(-30), stop(-23)]);
  const c = run([preCompact(0)], idle);
  assert.deepEqual(c.compacting, { at: T0, trigger: "manual" });
  assert.deepEqual(lineOf(c, sec(5)), { kind: "compacting", text: "Compacting…", since: T0 });
  assert.equal(S.rowModel(c, { now: sec(65) }).time.text, "1m", "the row ticks from the PreCompact");
  assert.equal(c.status, idle.status, "the status itself is untouched");
  const back = run([start(81.9, "compact")], c);
  assert.equal(back.compacting, null);
  assert.notEqual(lineOf(back, sec(82)).kind, "compacting");
  assert.equal(run([postCompact(82)], back), back, "the PostCompact right after changes nothing more");
  assert.equal(run([postCompact(82)], c).compacting, null, "PostCompact alone ends it too");
});

test("compacting: an auto compact inside a working turn shows Compacting…, and the turn's next tool ends it", () => {
  const working = run([mine(0), post(10)]);
  const c = run([preCompact(20, "auto")], working);
  assert.equal(c.status, "working");
  assert.deepEqual(lineOf(c, sec(30)), { kind: "compacting", text: "Compacting…", since: sec(20), auto: true });
  // PostCompact does not fire when a compact fails: the lane's own turn moving on ends it.
  const on = run([post(90)], c);
  assert.equal(on.compacting, null);
  assert.equal(lineOf(on, sec(91)).kind, "working");
  // A sub-agent's tool says nothing about the lane's compact.
  assert.ok(run([post(90, { agent_id: "a1" })], c).compacting);
  assert.equal(run([stop(95)], c).compacting, null);
});

test("compacting: no end at all reads as not compacting after 30 min; a boundary in the transcript ends it", () => {
  const c = run([preCompact(0)]);
  assert.equal(lineOf(c, sec(29 * 60)).kind, "compacting");
  assert.notEqual(lineOf(c, sec(30 * 60)).kind, "compacting");
  const bounded = S.applyCompacted(c, sec(40));
  assert.equal(S.compactingNow(bounded, sec(41)), null);
  assert.equal(lineOf(bounded, sec(41)).kind, "compacted");
});

test("compacting: a late or stale PreCompact never restarts it; a sub-agent's or another session's is ignored", () => {
  const done = run([preCompact(0), postCompact(60)]);
  assert.equal(run([preCompact(30)], done), done, "older than the end the hooks saw");
  assert.equal(run([preCompact(0)], done), done);
  assert.equal(run([line("PreCompact", 1, { agent_id: "a1", extra: { trigger: "auto" } })]).compacting, null);
  const known = run([mine(0)]);
  assert.equal(run([preCompact(5)], known, { laneSessionId: "s-lane" }).compacting.at, sec(5));
  assert.equal(run([line("PreCompact", 5, { session_id: "s-headless", extra: { trigger: "auto" } })], known).compacting, null);
  // The docs name the field `reason`: read too.
  assert.equal(run([line("PreCompact", 1, { extra: { reason: "auto" } })]).compacting.trigger, "auto");
});

test("compacting fallback: with no hook, the typed /compact row still drives Compacting… (fold) and the flush stage", () => {
  const r = { ...run([mine(0), stop(5)]), live: { label: "Compacting…", since: sec(10), compacting: true } };
  assert.deepEqual(lineOf(r, sec(20)), { kind: "compacting", text: "Compacting…", since: sec(10) });
});

// The flush: a held lane after push two. The hook starts its Compacting stage before any /compact row exists (an auto
// compact never writes one); the old /compact-row heuristic still works without it.
test("flush view: the lane's PreCompact starts its Compacting stage; the /compact row stays the fallback", () => {
  const at = (m) => T0 + m * 60000, iso = (ms) => new Date(ms).toISOString();
  let uid = 0;
  const row = (o, ms) => JSON.stringify({ uuid: "u" + ++uid, timestamp: iso(ms), isSidechain: false, ...o });
  const peer = (body, ms) => row({ type: "user", isMeta: true, message: { role: "user", content: `<cross-session-message from="uds:x" from-name="Integrator">\n${body}\n</cross-session-message>` },
    origin: { kind: "peer", from: "uds:x", name: "Integrator", body } }, ms);
  const says = (text, ms) => row({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text }] } }, ms);
  const track = (lines) => { const t = createTrack(); for (const it of parseLines(lines, {})) applyTrackItem(t, it); return t; };
  const log = (...c) => c.map(([ms, s]) => `${Math.floor(ms / 1000)}\t${s}`).join("\n");
  const A = track([peer("flush 900: full", at(0)), says("Ready to compact.", at(30))]);
  const git = parseGitLog(log([at(20), "chore(queue): close flush 900"], [at(10), "chore(queue): read flush 900"],
    [at(28), "chore(queue): close flush 901 — docs round after 900"], [at(25), "chore(queue): read flush 901 — docs round after 900"]));
  const view = (hookCompacting) => deriveFlush({ tracks: { A, Integrator: createTrack() }, head: git, origin: git, hookCompacting, now: at(32) });
  assert.equal(view({}).lanes.A.stage, "Signed off");
  assert.equal(view({ A: at(31) }).lanes.A.stage, "Compacting");
  assert.equal(view({ Integrator: at(31) }).lanes.Integrator.stage, "Compacting");
  const typed = track([peer("flush 900: full", at(0)), says("Ready to compact.", at(30)),
    row({ type: "user", message: { role: "user", content: "/compact" } }, at(31))]);
  assert.equal(deriveFlush({ tracks: { A: typed }, head: git, origin: git, now: at(32) }).lanes.A.stage, "Compacting", "no hook: the typed row");
});

// ---------- 2. session end and start ----------

test("session end: SessionEnd shows Offline at once with its reason; the tmux pane wins after 10 s", () => {
  const r = run([mine(0), stop(5), end(60, "prompt_input_exit")]);
  assert.deepEqual(r.ended, { at: sec(60), reason: "prompt_input_exit" });
  assert.equal(S.laneRunning(r, true, sec(61)), false, "the pane still reads claude as it exits: offline anyway");
  assert.equal(S.laneRunning(r, true, sec(60) + S.ENDED_GRACE_MS), true, "still claude after 10 s: the pane wins");
  assert.equal(S.laneRunning(r, false, sec(61)), false);
  const off = lineOf(r, sec(61), { running: S.laneRunning(r, true, sec(61)) });
  assert.equal(off.kind, "offline");
  assert.equal(off.title, "Session exited · " + S.clock(sec(60)));
  assert.equal(S.rowModel(r, { running: false, now: sec(61) }).title, off.title, "the row and header carry it as a tooltip");
  // Measured reasons: other on kill -TERM and a tmux kill; the docs' others read in words; an unknown one is named.
  assert.match(S.endedWords(run([end(1, "other")])), /^Session ended · /);
  assert.match(S.endedWords(run([end(1, "logout")])), /^Session logged out · /);
  assert.match(S.endedWords(run([end(1, "new_reason")])), /^Session ended \(new_reason\) · /);
});

test("session end fallback: kill -9 sends nothing, and the pane alone says offline (no tooltip)", () => {
  const r = run([mine(0)]);
  assert.equal(S.laneRunning(r, false, sec(1)), false);
  assert.equal(lineOf(r, sec(1), { running: false }).title, undefined);
  assert.equal(S.laneRunning(r, true, sec(1)), true);
});

test("session start: startup / resume / clear bring it back and end a stale turn; compact does not", () => {
  const cut = run([mine(0), end(60, "other")]); // ended mid-turn: its "working" is stale
  for (const source of ["startup", "resume", "clear"]) {
    const back = run([start(70, source, { session_id: "s-new", transcript_path: "/Users/x/.claude/projects/p/s-new.jsonl" })], cut);
    assert.equal(back.ended, null, source);
    assert.equal(S.laneRunning(back, true, sec(71)), true, source);
    assert.equal(back.status, "read", source);
    assert.equal(back.sessionId, "s-new", source);
    assert.equal(back.transcriptPath, "/Users/x/.claude/projects/p/s-new.jsonl", source);
  }
  // /clear: SessionEnd(clear) then SessionStart(clear) of a new session, a moment apart.
  const cleared = run([end(60, "clear"), start(60.2, "clear", { session_id: "s-new" })], run([mine(0), stop(5)]));
  assert.equal(S.laneRunning(cleared, true, sec(61)), true);
  // Between the two (the redraw): the same process goes on, so never offline and no Start card (field report 12-08).
  for (const reason of ["clear", "resume"]) {
    const gap = run([end(60, reason)], run([mine(0), stop(5)]));
    assert.equal(S.laneRunning(gap, true, sec(60.1)), true, reason);
    assert.equal(S.laneRunning(gap, false, sec(60.1)), false, reason + ": the pane gone is still offline");
  }
  // A compact's SessionStart is the same session going on: nothing about running changes; it marks the compact done.
  const compacted = run([start(70, "compact")], run([mine(0), stop(5)]));
  assert.equal(S.laneRunning(compacted, true, sec(71)), true);
  assert.equal(compacted.status, "compacted");
  assert.equal(compacted.sessionId, "s-lane");
  // An end newer than the start (out of order in the log) keeps it ended.
  assert.ok(run([end(80, "other"), start(70, "startup")]).ended);
});

test("a lane that /clears itself after finishing is read with no prompt: its chat is the new, empty one (2026-11-06 8:30 PM CST)", () => {
  const ctx = { laneSessionId: "s-lane" }; // the session file still names the old session when the new one starts
  const done = run([mine(0), stop(5)], S.initialRecord(), ctx);
  assert.equal(done.status, "unread");
  // As measured on the fixer: SessionEnd(clear), then SessionStart(clear) of a new session 70 ms later.
  const cleared = run([end(60, "clear"), start(60.07, "clear", { session_id: "s-new" })], done, ctx);
  assert.equal(cleared.sessionId, "s-new");
  assert.equal(cleared.status, "read");
  assert.equal(cleared.unseen, false);
  assert.equal(cleared.lastPrompt, null);
  assert.equal(cleared.ended, null);
  // The new session's own turn reads as usual once the session file names it.
  assert.equal(run([{ ...mine(70), session_id: "s-new" }, { ...stop(75), session_id: "s-new" }], cleared, { laneSessionId: "s-new" }).status, "unread");
  // A peer's finished turn goes too; a compact (same session) keeps the unread.
  const peer = run([{ ...mine(0), from_peer: true }, stop(5)], S.initialRecord(), ctx);
  assert.equal(peer.status, "peer");
  assert.equal(run([end(60, "clear"), start(60.07, "clear", { session_id: "s-new" })], peer, ctx).status, "read");
  assert.equal(run([start(60, "compact")], done, ctx).unseen, true);
  // A stranger's start long after the lane went offline is still not the lane's.
  const off = run([end(60, "other")], done, ctx);
  assert.equal(run([start(600, "startup", { session_id: "s-other" })], off, ctx), off);
});

test("session events from a `claude -p` run in a lane's shell (its pane, another session) never touch the lane", () => {
  const lane = run([mine(0)], S.initialRecord(), { laneSessionId: "s-lane" });
  const headless = { session_id: "s-headless", transcript_path: "/Users/x/.claude/projects/p/s-headless.jsonl" };
  const ctx = { laneSessionId: "s-lane" };
  assert.equal(run([end(10, "other", headless)], lane, ctx).ended, null);
  const started = run([start(5, "startup", headless)], lane, ctx);
  assert.equal(started.sessionId, "s-lane");
  assert.equal(started.status, "working");
  assert.equal(run([failure(10, "server_error")].map((e) => ({ ...e, ...headless })), lane, ctx).status, "working");
  assert.equal(run([permission(10, headless)], lane, ctx).status, "working");
});

test("a claude in another tmux server with the same pane id never takes the lane's record (2026-11-06: A read Stopped)", () => {
  const ctx = { laneSessionId: "s-lane" };
  const lane = run([mine(0), stop(5)], S.initialRecord(), ctx);
  const other = { session_id: "s-other", transcript_path: "/Users/x/.claude/projects/q/s-other.jsonl" };
  // As logged: its start, a typed prompt, an API failure, its end.
  const after = run([start(10, "startup", other), { ...mine(12), ...other }, { ...failure(20, "server_error"), ...other }, end(25, "other", other)], lane, ctx);
  assert.equal(after, lane);
  // Without the lane's session known, the old rules stand: its prompt is taken.
  assert.equal(run([{ ...mine(12), ...other }], lane).sessionId, "s-other");
  // A record that already took a stranger's failure and end: the sweep clears both, and the lane's next prompt is its own.
  const polluted = { ...lane, sessionId: "s-other", failure: { at: sec(20), type: "server_error" }, ended: { at: sec(25), reason: "other" } };
  const swept = S.applyLaneSession(polluted, "s-lane");
  assert.equal(S.failureWords(swept), null);
  assert.equal(swept.ended, null);
  assert.equal(S.applyLaneSession(lane, "s-lane"), lane);
  assert.equal(S.applyLaneSession(polluted, null), polluted);
  assert.equal(run([mine(30)], swept, ctx).sessionId, "s-lane");
});

test("an offline lane with no session file never adopts a stranger's session; a real start waits for its session file", () => {
  const lane = run([mine(0), stop(5)], S.initialRecord(), { laneSessionId: "s-lane" });
  const other = { ...mine(10), session_id: "s-other" };
  const hold = S.ADOPT_HOLD_MS;
  // The record's own session, or any session once the session file names the lane's (foreignSession decides then).
  assert.equal(S.adoptVerdict(lane, mine(10), {}, sec(10)), "apply");
  assert.equal(S.adoptVerdict(lane, other, { laneSessionId: "s-lane" }, sec(10)), "apply");
  assert.equal(S.adoptVerdict(lane, { ...other, session_id: undefined }, {}, sec(10)), "apply");
  // No session file: held while it is fresh, whether or not the pane runs claude (the 2 s tmux poll may lag a start).
  assert.equal(S.adoptVerdict(lane, other, { laneRunning: true }, sec(10) + hold - 1), "hold");
  assert.equal(S.adoptVerdict(lane, other, { laneRunning: false }, sec(10)), "hold");
  assert.equal(S.adoptVerdict(S.initialRecord(), other, {}, sec(10)), "hold");
  assert.equal(S.adoptVerdict(null, other, {}, sec(10)), "hold");
  // Past the hold: a pane with no claude in it (another tmux server's %0) drops it; a running lane with no session
  // file keeps the old rule.
  assert.equal(S.adoptVerdict(lane, other, { laneRunning: false }, sec(10) + hold), "drop");
  assert.equal(S.adoptVerdict(lane, other, { laneRunning: true }, sec(10) + hold), "apply");
});

// ---------- 3. needs you ----------

test("needs you: PermissionRequest raises it at once with the tool; the permission_prompt 6 s later keeps its start", () => {
  const working = run([mine(0), post(5)]);
  const asked = run([permission(10)], working);
  assert.equal(asked.status, "needs");
  assert.equal(asked.needsKind, "permission");
  assert.equal(asked.needsTool, "Bash");
  assert.equal(S.rowModel(asked, { now: sec(11) }).label, "Needs your OK: Bash", "before the screen is read");
  assert.equal(S.rowModel({ ...asked, dialog: { kind: "permission", title: "Bash command" } }, { now: sec(11) }).label, "Needs your OK: Bash command");
  // Measured: the Notification comes 6.0 s after: the same dialog, same start.
  assert.equal(run([promptNote(16)], asked), asked);
  // Clearing stays as before: its tool finishing, a prompt, a Stop.
  assert.equal(run([post(20)], asked).status, "working");
  assert.equal(run([stop(20)], asked).status, "unread");
  assert.equal(run([mine(20)], asked).status, "working");
});

test("needs you fallback: auto mode sends no PermissionRequest, and the Notification alone still raises it", () => {
  const n = run([mine(0), promptNote(10)]);
  assert.equal(n.status, "needs");
  assert.equal(n.needsKind, "permission");
  assert.equal(n.needsTool, null);
  assert.equal(S.rowModel(n, { now: sec(11) }).label, "Needs your OK");
  // A sub-agent's PermissionRequest is that thread's; a question's dialog stays a question.
  assert.equal(run([permission(10, { agent_id: "a1" })], run([mine(0)])).needsAgent, "a1");
  const q = run([mine(0), line("PreToolUse", 5, { tool_name: "AskUserQuestion", tool_input: { questions: [{ question: "Which?" }] } })]);
  assert.equal(run([permission(6)], q).needsKind, "question");
});

// ---------- 4. turn ended by an error ----------

test("StopFailure ends working at once: a plain error reads 'Stopped: …' until his next message", () => {
  const working = run([mine(0), post(5)]);
  const words = { server_error: "Stopped: server error", overloaded: "Stopped: Claude overloaded", authentication_failed: "Stopped: sign-in failed",
    max_output_tokens: "Stopped: reply too long", invalid_request: "Stopped: bad request", unknown: "Stopped: error", something_new: "Stopped: error" };
  for (const [type, text] of Object.entries(words)) {
    const r = run([failure(30, type)], working);
    assert.equal(r.status, "read", type);
    assert.deepEqual(lineOf(r, sec(31)), { kind: "stopped", text }, type);
    const m = S.rowModel(r, { now: sec(31) });
    assert.equal(m.label, text);
    assert.equal(m.tone, "amber");
  }
  const noType = run([failure(30)], working);
  assert.equal(lineOf(noType, sec(31)).text, "Stopped: error");
  const r = run([failure(30, "server_error")], working);
  assert.equal(lineOf(run([mine(60)], r), sec(61)).kind, "working");
  assert.equal(run([mine(60), stop(70)], r).failure, null);
  assert.equal(run([line("StopFailure", 30, { agent_id: "a1", extra: { error_type: "server_error" } })], working).status, "working", "a sub-agent's");
});

test("StopFailure rate_limit / billing_error pause the lane; the reset time comes only from the transcript's row", () => {
  const working = run([mine(0), post(5)]);
  const r = run([failure(30, "rate_limit")], working);
  assert.equal(S.failureWords(r), null);
  const hl = S.hookLimit(r);
  assert.deepEqual(hl, { scope: "session", resetsAt: null, at: sec(30), hook: true });
  assert.ok(S.limitPaused({ ...r, limit: hl }));
  assert.equal(lineOf({ ...r, limit: hl }, sec(31)).text, "Paused · session limit");
  // The transcript's limit row lands: main prefers it (lanePause), with its reset time.
  const row = { scope: "session", resetsAt: Date.parse("2026-11-06T02:00:00Z"), at: sec(30.5) };
  assert.match(lineOf({ ...r, limit: row }, sec(31)).text, /^Paused · resets /);
  assert.equal(lineOf({ ...run([failure(30, "billing_error")], working), limit: S.hookLimit(run([failure(30, "billing_error")], working)) }, sec(31)).text,
    "Paused · billing problem");
  // His next prompt ends the pause.
  const next = run([mine(60)], r);
  assert.equal(S.hookLimit(next), null);
  assert.equal(S.hookLimit(run([failure(30, "server_error")], working)), null);
});

test("StopFailure fallback: with no hook, the transcript's limit row still pauses a stale working lane", () => {
  const working = run([mine(0), post(5)]);
  const row = { scope: "session", resetsAt: null, at: sec(30) };
  assert.equal(lineOf({ ...working, limit: row }, sec(31)).kind, "paused");
});

// ---------- 5. helpers ----------

test("helpers: SubagentStop ends the tracked helper with its agent_id at once; an unmatched stop is ignored", () => {
  const row = (o, s) => JSON.stringify({ isSidechain: false, uuid: "u" + Math.random(), timestamp: new Date(sec(s)).toISOString(), ...o });
  const use = (id, s) => row({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name: "Agent", input: { description: "Sweep" } }] } }, s);
  const launched = (id, agentId, s) => row({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id,
    content: [{ type: "text", text: `Async agent launched successfully.\nagentId: ${agentId}` }] }] },
    toolUseResult: { isAsync: true, status: "async_launched", agentId } }, s);
  const lines = [use("t1", 0), launched("t1", "a27f85ae03fe1234", 0.1), use("t2", 1), launched("t2", "a50e4d55d6451234", 1.1)];
  const subs = createSubs();
  for (const it of parseLines(lines)) applySubItem(subs, it, sec(10));
  assert.equal(listSubs(subs).length, 2);
  const events = [subStart(0.2, "a27f85ae03fe1234"), subStop(2.5, "ffff00000000aaaa", ""), subStop(3, "ffff00000000bbbb", "")];
  for (const e of events) assert.equal(e.event === "SubagentStop" ? endSubByAgent(subs, e.agent_id) : false, false, "internal stops: no helper");
  assert.equal(listSubs(subs).length, 2);
  assert.equal(endSubByAgent(subs, subStop(60, "a27f85ae03fe1234").agent_id), true);
  assert.deepEqual(listSubs(subs).map((s) => s.id), ["a50e4d55d6451234"]);
  assert.equal(endSubByAgent(subs, null), false);
  // A replay of the same transcript (tailer reset) does not bring the stopped helper back.
  subs.clear();
  for (const it of parseLines(lines)) applySubItem(subs, it, sec(70));
  assert.deepEqual(listSubs(subs).map((s) => s.id), ["a50e4d55d6451234"]);
});

test("helpers: SubagentStart / SubagentStop never touch the lane's status (an internal stop 2-4 s after every Stop)", () => {
  const done = run([mine(0), stop(5)]);
  assert.equal(run([subStop(8, "ffff00000000aaaa", "")], done), done);
  const working = run([mine(0)]);
  assert.equal(run([subStart(1, "a1"), subStop(2, "a1")], working), working);
});

// ---------- 6. self-check ----------

test("self-check: the listening events and their words pass as measured; a renamed field fails and is named", () => {
  const good = [permission(0), preCompact(1), postCompact(2), start(3, "compact"), start(4, "startup"), end(5, "prompt_input_exit"),
    failure(6, "server_error"), subStart(7, "a1"), subStop(8, "a1"), subStop(9, "a2", "")];
  const ok = SC.eventShapeCheck(good);
  assert.equal(ok.result, "pass", ok.reason);
  assert.match(ok.reason, /10 from the listening hooks/);
  // A new value is counted, not failed.
  assert.match(SC.eventShapeCheck([start(1, "fork"), end(2, "some_new_reason")]).reason, /new values: reason some_new_reason/);
  // The docs' `reason` on a compact passes; a rename of any word the hook copies leaves it out: a fail naming the field.
  assert.equal(SC.eventShapeCheck([line("PreCompact", 1, { extra: { reason: "auto" } })]).result, "pass");
  const renamed = SC.eventShapeCheck([line("PreCompact", 1, { extra: {} }), line("SessionStart", 1, { extra: {} }),
    line("SessionEnd", 1, { extra: {} }), line("StopFailure", 1, { extra: {} }), line("SubagentStop", 1, { extra: { agent_type: "" } }),
    line("PermissionRequest", 1)]);
  assert.equal(renamed.result, "fail");
  for (const f of ["extra.trigger ×1", "extra.source ×1", "extra.reason ×1", "extra.error ×1", "agent_id ×1", "tool_name ×1"]) assert.ok(renamed.reason.includes(f), f);
});

test("self-check: the nine listening hooks must be wired; a missing one is named", () => {
  const cmd = [{ type: "command", command: "/opt/homebrew/bin/node \"/x/hooks/cr-hook.mjs\"" }];
  const all = Object.fromEntries(SC.LISTEN_WIRING.map((w) => [w.event, [{ hooks: cmd }]]));
  assert.equal(SC.listenWiringCheck({ hooks: all }).result, "pass");
  const { StopFailure: _gone, ...rest } = all;
  const r = SC.listenWiringCheck({ hooks: rest });
  assert.equal(r.result, "fail");
  assert.match(r.reason, /not wired on StopFailure/);
  assert.equal(SC.listenWiringCheck(null).result, "fail");
});

// Measured 2026-11-05 on 2.1.285 against a local mock API: StopFailure's field is `error` (not the docs' error_type), and
// a plan limit and a per-minute 429 both give "rate_limit"; the hook's plan_limit yes/no (from the notice text) splits them.
test("StopFailure as measured: `error` field; a per-minute 429 is not the plan limit", () => {
  const working = run([mine(10)]);
  const real = (at, error, plan) => line("StopFailure", at, { extra: { error }, ...(plan === undefined ? {} : { plan_limit: plan }) });
  const plan = run([real(30, "rate_limit", true)], working);
  assert.ok(S.hookLimit(plan), "the plan limit pauses the lane");
  const minute = run([real(30, "rate_limit", false)], working);
  assert.equal(S.hookLimit(minute), null, "a per-minute 429 does not pause");
  assert.equal(S.failureWords(minute), "Stopped: rate limited (not your plan limit)");
  assert.ok(S.hookLimit(run([real(30, "rate_limit")], working)), "no yes/no (an older hook) still counts as the limit");
  assert.equal(S.failureWords(run([real(30, "server_error", false)], working)), "Stopped: server error");
  assert.ok(S.hookLimit(run([real(30, "billing_error", false)], working)).billing);
});

test("StopFailure from a too-old Claude Code reads as that, with the version it needs", () => {
  const working = run([mine(10)]);
  const old = (too_old) => run([line("StopFailure", 30, { extra: { error: "invalid_request" }, plan_limit: false, too_old })], working);
  assert.equal(S.failureWords(old("2.1.330")), "Stopped: Claude Code too old (needs 2.1.330). Update it, then restart");
  assert.equal(S.failureWords(old(true)), "Stopped: Claude Code too old. Update it, then restart");
  assert.equal(S.failureWords(old("<b>x</b>")), "Stopped: bad request", "anything but a version number is dropped");
});

// ---------- PostToolUseFailure ----------

test("needs-you clears when the approved tool fails (PostToolUseFailure, no PostToolUse; live 2.1.285)", () => {
  const r = run([mine(0), permission(1), promptNote(7), line("PostToolUseFailure", 9, { tool_name: "Bash" })]);
  assert.equal(r.status, "working");
  assert.equal(r.needsKind, null);
  const sub = run([mine(0), permission(1), promptNote(7), line("PostToolUseFailure", 9, { tool_name: "Bash", agent_id: "a1" })]);
  assert.equal(sub.status, "needs", "a subagent's failed tool says nothing about the main thread's prompt");
});

test("a turn he stopped ends working once Claude Code's session record has said idle for the settle time", () => {
  const S = require("../src/lib/state");
  const T = 1794604650000, sid = "s-e";
  const prompt = { event: "UserPromptSubmit", session_id: sid, ts: new Date(T).toISOString(), prompt_head: "NVM" };
  const working = S.applyEvent(S.initialRecord(), prompt);
  assert.equal(working.status, "working");
  const idle = { sessionId: sid, status: "idle", statusAt: T + 1000 };
  // Too soon (a Stop hook may still be on its way), still busy, idle from before this turn, another session: unchanged.
  assert.equal(S.applyIdleSession(working, idle, T + 1000 + S.IDLE_SETTLE_MS - 1), working);
  assert.equal(S.applyIdleSession(working, { ...idle, status: "busy" }, T + 60000), working);
  assert.equal(S.applyIdleSession(working, { ...idle, statusAt: T - 1 }, T + 60000), working);
  assert.equal(S.applyIdleSession(working, { ...idle, statusAt: 0 }, T + 60000), working);
  assert.equal(S.applyIdleSession(working, { ...idle, sessionId: "s-other" }, T + 60000), working);
  assert.equal(S.applyIdleSession(working, null, T + 60000), working);
  const stopped = S.applyIdleSession(working, idle, T + 1000 + S.IDLE_SETTLE_MS);
  assert.equal(stopped.status, "read");
  assert.equal(stopped.stoppedAt, T + 1000);
  assert.equal(stopped.since, working.since, "since stays the turn's start, so a late Stop still applies");
  assert.equal(S.applyIdleSession(stopped, idle, T + 90000), stopped, "not working: nothing to end");
  // A Stop hook that arrives after all marks the turn unread as usual.
  const late = S.applyEvent(stopped, { event: "Stop", session_id: sid, ts: new Date(T + 900).toISOString() });
  assert.equal(late.status, "unread");
  // A needs-you record is never ended by it.
  assert.equal(S.applyIdleSession({ ...working, status: "needs" }, idle, T + 60000).status, "needs");
});

test("the Stop button's own Esc ends working at once, with no settle wait", () => {
  const S = require("../src/lib/state");
  const T = 1794604650000, sid = "s-e";
  const working = S.applyEvent(S.initialRecord(), { event: "UserPromptSubmit", session_id: sid, ts: new Date(T).toISOString(), prompt_head: "go" });
  const stopped = S.applyStopped(working, T + 300);
  assert.equal(stopped.status, "read");
  assert.equal(stopped.stoppedAt, T + 300);
  assert.equal(stopped.since, working.since);
  assert.equal(S.applyStopped(stopped, T + 400), stopped, "not working: unchanged");
  assert.equal(S.applyStopped({ ...working, status: "needs" }, T + 400).status, "needs");
  assert.equal(S.applyEvent(stopped, { event: "Stop", session_id: sid, ts: new Date(T + 900).toISOString() }).status, "unread");
});
