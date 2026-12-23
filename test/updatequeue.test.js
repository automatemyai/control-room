"use strict";
// Restart at next idle (SPEC "Self-check" › Restart): the rules (lib/updatequeue.js), the busy agent's one-time word from
// hooks/cr-context.mjs, the wake line as a lifecycle prompt, and the card while every older agent is queued.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const UQ = require("../src/lib/updatequeue");
const SC = require("../src/lib/selfcheck");
const { promptKind } = require("../src/lib/selfclear");

const SID = "11111111-1111-1111-1111-111111111111";
const CTX = path.join(__dirname, "..", "hooks", "cr-context.mjs");

test("files: one marker, wake and told file per pane number; anything else is not a pane", () => {
  assert.deepEqual(UQ.files("%12"), { marker: "12.json", wake: "12.wake", told: "12.told", pause: "12.pause" });
  assert.equal(UQ.files("12"), null);
  assert.equal(UQ.files("%1; rm"), null);
  assert.equal(UQ.files(undefined), null);
});

test("plan: only agents older than the target are queued; one with no pane or chat can't be", () => {
  const lanes = [
    { key: "a", pane: "%1", sessionId: SID, pid: 101, version: "2.1.300" },
    { key: "b", pane: "%2", sessionId: SID, pid: 102, version: "2.1.350" },
    { key: "c", pane: null, sessionId: SID, pid: 103, version: "2.1.300" },
    { key: "d", pane: "%4", sessionId: "Fixer", pid: 104, version: "2.1.300" },
    { key: "e", pane: "%5", sessionId: SID, pid: 105, version: null },
  ];
  const p = UQ.plan(lanes, "2.1.350", SC.compareVersions, 5);
  assert.deepEqual(p.queue, [{ pane: "%1", marker: { key: "a", version: "2.1.350", at: 5, pid: 101 } }]);
  assert.deepEqual(p.failed, ["c", "d"]);
});

test("readMarker: only a marker of ours", () => {
  assert.deepEqual(UQ.readMarker({ key: "a", version: "2.1.350", at: 5, pid: 101 }), { key: "a", version: "2.1.350", at: 5, pid: 101 });
  for (const bad of [null, [], {}, { key: "a", version: "x", pid: 1 }, { key: "a", version: "2.1.3", pid: "1" }, { key: "", version: "2.1.3", pid: 1 }]) assert.equal(UQ.readMarker(bad), null);
});

test("step: idle goes, busy waits, a replaced process is done, a dead one dropped, an unseen one waits", () => {
  const m = { key: "a", version: "2.1.350", at: 0, pid: 101 };
  assert.equal(UQ.step(m, { alive: true, known: true, pid: 101, idle: true, idleFor: UQ.QUIET_MS }), "go");
  assert.equal(UQ.step(m, { alive: true, known: true, pid: 101, idle: true, idleFor: 9000 }), "wait", "just answered a message: not yet");
  assert.equal(UQ.step(m, { alive: true, known: true, pid: 101, idle: true }), "wait", "no idle clock: never go");
  assert.equal(UQ.step(m, { alive: true, known: true, pid: 101, idle: false }), "wait");
  assert.equal(UQ.step(m, { alive: true, known: true, pid: 202, idle: true }), "done");
  assert.match(UQ.step(m, { alive: false, known: true, pid: 101, idle: true }), /^drop:/);
  assert.equal(UQ.step(m, { alive: true, known: false, pid: undefined, idle: false }), "wait", "the app just started: never dropped for that");
  assert.equal(UQ.step(m, { alive: true, known: true, pid: 101, idle: true, idleFor: UQ.QUIET_MS, holdUntil: 5000, now: 4000 }), "wait", "/exit saw background work: held");
  assert.equal(UQ.step(m, { alive: true, known: true, pid: 101, idle: true, idleFor: UQ.QUIET_MS, holdUntil: 5000, now: 5001 }), "go", "the hold passed: tries again");
});

test("queuedWords: the note under the card", () => {
  assert.equal(UQ.queuedWords({ queued: 3, failed: [] }, { one: "lane", many: "lanes" }), "3 lanes restart as each goes idle");
  assert.equal(UQ.queuedWords({ queued: 1, failed: ["c"] }, null), "1 agent restart as each goes idle · 1 couldn't restart (c)");
  assert.equal(UQ.queuedWords({ queued: 0, failed: [] }, null), "No agents on an older version");
});

test("the wake line is a lifecycle prompt: no self-clear advice on it", () => {
  assert.equal(promptKind(UQ.WAKE_LINE), "lifecycle");
  assert.equal(promptKind(UQ.REARM_LINE), "lifecycle");
});

test("askPause: once, only when idle but for its background tasks and quiet long enough", () => {
  const m = { key: "e", version: "2.1.350", at: 1, pid: 101 };
  const f = { known: true, pid: 101, laneIdle: true, laneIdleFor: UQ.QUIET_MS, bg: 1, held: false, asked: false };
  assert.equal(UQ.askPause(m, f), true);
  assert.equal(UQ.askPause(m, { ...f, bg: 0, held: true }), true, "/exit saw tasks the count missed");
  assert.equal(UQ.askPause(m, { ...f, bg: 0 }), false, "no background work: the plain restart");
  assert.equal(UQ.askPause(m, { ...f, asked: true }), false, "asked once");
  assert.equal(UQ.askPause(m, { ...f, laneIdle: false }), false, "mid-turn");
  assert.equal(UQ.askPause(m, { ...f, laneIdleFor: UQ.QUIET_MS - 1 }), false, "not quiet yet");
  assert.equal(UQ.askPause(m, { ...f, pid: 102 }), false, "another process");
  assert.equal(UQ.askPause(m, { ...f, known: false }), false);
  assert.match(UQ.PAUSE_LINE, /READY TO RESTART$/);
});

test("readyAfter: the agent's own reply since the ask, never his line or an older one", () => {
  const items = [
    { kind: "assistant", text: "READY TO RESTART", ts: 50 },
    { kind: "user", text: UQ.PAUSE_LINE, ts: 100 },
    { kind: "assistant", text: "Stopping the watcher.", ts: 110 },
  ];
  assert.equal(UQ.readyAfter(items, 100), false, "an old one and the ask itself do not count");
  assert.equal(UQ.readyAfter([...items, { kind: "assistant", text: "Watcher stopped.\n\nREADY TO RESTART", ts: 120 }], 100), true);
  assert.equal(UQ.readyAfter(items, 0), false);
  assert.equal(UQ.readyAfter(null, 100), false);
});

test("currentCheck: every older agent queued → its line says so and no button; one not queued keeps Restart", () => {
  // 12-20: with the installed copy current, a fully queued drain passes (nothing needs a look); the card below is the
  // stale-copy case, where the install itself still needs one.
  const cur = SC.currentCheck("2.1.350", "2.1.350", ["2.1.300", "2.1.350", "2.1.300"], null, null, [true, false, true]);
  assert.equal(cur.result, "pass");
  assert.match(cur.reason, /; 2 agents restart as each goes idle$/);
  const all = SC.currentCheck("2.1.349", "2.1.350", ["2.1.300", "2.1.350", "2.1.300"], null, null, [true, false, true]);
  assert.equal(all.act, undefined);
  assert.equal(all.say, "2 agents restart as each goes idle.");
  assert.equal(all.waiting, true);
  const V = require("../src/lib/selfcheckview.js");
  const html = V.bodyHtml(V.model({ result: { at: Date.now(), checks: [{ ...all, fixRobot: "x" }] } }, Date.now()), { keeper: "Keeper" });
  assert.ok(!html.includes("data-sk-keeper="), "a draining queue offers no Send to keeper");
  assert.ok(V.bodyHtml(V.model({ result: { at: Date.now(), checks: [{ ...all, waiting: false, fixRobot: "x" }] } }, Date.now()), { keeper: "Keeper" }).includes("data-sk-keeper="), "control: the same card not queued offers it");
  const some = SC.currentCheck("2.1.350", "2.1.350", ["2.1.300", "2.1.300"], null, null, [true, false]);
  assert.equal(some.act, "restart");
  assert.equal(SC.currentCheck("2.1.350", "2.1.350", ["2.1.300"]).act, "restart", "no queue: the button");
});

function hook(dir, pane, sid, event = "PostToolUse") {
  const cfg = path.join(dir, "config.json");
  if (!fs.existsSync(cfg)) fs.writeFileSync(cfg, JSON.stringify({ selfClear: { on: false } }));
  const r = spawnSync(process.execPath, [CTX], { input: JSON.stringify({ hook_event_name: event, session_id: sid, transcript_path: path.join(dir, "none.jsonl"), cwd: dir }),
    env: { ...process.env, CR_CONFIG_FILE: cfg, CR_UPDATE_DIR: path.join(dir, "uw"), CR_SELFCLEAR_DIR: path.join(dir, "sc"), TMUX_PANE: pane }, encoding: "utf8", timeout: 10000 });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput.additionalContext : "";
}

test("cr-context: a queued busy agent is told once per session, with its own wake line; no marker says nothing", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-uq-"));
  try {
    fs.mkdirSync(path.join(dir, "uw"));
    assert.equal(hook(dir, "%7", SID), "", "no marker: silent");
    fs.writeFileSync(path.join(dir, "uw", "7.json"), JSON.stringify({ key: "a", version: "2.1.350", at: 1, pid: 101 }));
    const said = hook(dir, "%7", SID);
    assert.match(said, /restart you on Claude Code 2\.1\.350 as soon as this turn ends/);
    assert.ok(said.includes(`touch ${path.join(dir, "uw", "7.wake")}`), said);
    assert.equal(hook(dir, "%7", SID), "", "once per session");
    assert.match(hook(dir, "%7", "22222222-2222-2222-2222-222222222222"), /restart you/, "a new session hears it again");
    assert.equal(hook(dir, "%8", SID), "", "another pane's marker is not this agent's");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("askLanded / askAgain / retryMs: an ask that never reached its chat is typed again (field report 2026-12-22)", () => {
  const items = [{ kind: "user", text: "hello", ts: 50 }, { kind: "assistant", text: "hi", ts: 60 }];
  assert.equal(UQ.askLanded(items, 40), false);
  assert.equal(UQ.askLanded([...items, { kind: "user", text: UQ.PAUSE_LINE.split("\n")[1], ts: 70 }], 40), true, "its words, tag taken off");
  assert.equal(UQ.askLanded([{ kind: "user", text: UQ.PAUSE_LINE, ts: 30 }], 40), false, "an older ask does not count");
  assert.equal(UQ.askAgain({ landed: false, askedFor: UQ.LAND_MS, tries: 1 }), true);
  assert.equal(UQ.askAgain({ landed: true, askedFor: UQ.LAND_MS, tries: 1 }), false);
  assert.equal(UQ.askAgain({ landed: false, askedFor: UQ.LAND_MS - 1, tries: 1 }), false, "not yet");
  assert.equal(UQ.askAgain({ landed: false, askedFor: UQ.LAND_MS, tries: UQ.ASK_TRIES }), false, "asked enough");
  assert.equal(UQ.retryMs(false), UQ.BG_RETRY_MS);
  assert.equal(UQ.retryMs(true), UQ.ASKED_RETRY_MS);
  assert.match(UQ.PAUSE_LINE, /scheduled reminder/);
});
