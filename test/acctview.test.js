"use strict";
// The account switch's page words (src/lib/acctview.js), the background-task tracker (src/lib/bgtasks.js) and its
// transcript shapes, the stable spinner clock (lib/ui.js phaseMs), the switch note kept out of the replies pill
// (main/actions.js), and the dev snapshot's no-dialog guard (main/snapshot-guard.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const A = require("../src/lib/acctview");
const { createBg, applyBgItem, pruneBg, listBg, MAX_AGE_MS } = require("../src/lib/bgtasks");
const { parseLines } = require("../src/lib/transcript");
const { phaseMs } = require("../src/lib/ui");
const { registerActions } = require("../src/main/actions");
const guard = require("../src/main/snapshot-guard");

const SW = (phase, lanes, extra = {}) => ({ phase, toShort: "me@", fromShort: "work@", swapAt: phase === "preparing" ? null : 1000, lanes, ...extra });
const lane = (key, state, p = {}) => ({ key, name: key, state, reason: "", skipped: false, restarted: false, rc: false, account: false, why: "", ...p });

test("lane line before the swap: one word per lane, the reason inline, from what the app already knows", () => {
  const sw = SW("preparing", []);
  const w = (l, ag) => A.laneLine(l, ag, sw);
  assert.deepEqual([w(lane("A", "ready")).word, w(lane("A", "ready")).tone], ["Ready", "ok"]);
  assert.equal(w(lane("A", "waiting"), { status: "working", live: { label: "Editing state.js" } }).word, "Working · Editing state.js");
  assert.equal(w(lane("A", "waiting"), { status: "working", live: { label: "Editing state.js" } }).spin, true);
  assert.equal(w(lane("A", "waiting"), { status: "working" }).word, "Working");
  assert.equal(w(lane("A", "waiting"), { status: "needs", dialog: { kind: "permission", title: "Bash command" } }).word, "Prompt open: Bash command");
  assert.equal(w(lane("A", "waiting"), { status: "needs", needsKind: "question" }).word, "Prompt open: a question");
  assert.equal(w(lane("A", "waiting"), { status: "read", bgTasks: [{ id: "x" }] }).word, "Background task running");
  assert.equal(w(lane("A", "waiting"), { status: "read" }).word, "Waiting");
  assert.equal(w(lane("A", "waiting"), { running: false }).word, "Offline");
  assert.equal(w(lane("A", "notready", { reason: "mid-import" })).word, "Not ready: mid-import");
  assert.equal(w(lane("A", "replied", { reason: "Saved notes" })).word, "Replied something else: Saved notes");
  assert.equal(w(lane("A", "interrupted")).word, "Interrupted");
  assert.equal(w(lane("A", "notsent", { reason: "a prompt is open" })).word, "Not sent: a prompt is open");
  assert.equal(w(lane("A", "offline")).word, "Offline");
  // Said ready but a shell still runs: not ready for the watchdog, and says so.
  const r = w(lane("A", "ready"), { bgTasks: [{ id: "x" }, { id: "y" }] });
  assert.equal(r.word, "Background task running");
  assert.match(r.detail, /2 tasks still running/);
  // Actions: Ask again on every waiting or answered lane; Skip until skipped, then "Wait for it".
  assert.deepEqual([w(lane("A", "waiting")).ask, w(lane("A", "waiting")).skip], [true, true]);
  assert.equal(w(lane("A", "ready")).ask, false);
  const sk = w(lane("A", "waiting", { skipped: true }));
  assert.deepEqual([sk.word, sk.skip, sk.unskip, sk.ask], ["Skipped", false, true, true]);
});

test("lane line after the swap: busy or next check → Back, and what is missing when a piece is", () => {
  const sw = SW("watching", []);
  const w = (l, ag) => A.laneLine(l, ag, sw);
  assert.deepEqual([w(lane("A", "ready")).word, w(lane("A", "ready")).spin], ["Next check within a minute", false]);
  assert.equal(w(lane("A", "ready"), { status: "working" }).word, "Busy: restarts when idle");
  assert.equal(w(lane("A", "ready"), { status: "needs" }).word, "Busy: restarts when idle");
  assert.equal(w(lane("A", "ready"), { status: "idle" }).word, "Next check within a minute");
  assert.equal(w(lane("A", "ready", { why: "Still busy" })).detail, "Still busy");
  assert.equal(w(lane("A", "ready", { restarted: true, rc: true, account: true })).word, "Back");
  assert.equal(w(lane("A", "ready", { restarted: true, rc: false, account: true })).word, "Back, Remote Control off");
  assert.equal(w(lane("A", "ready", { restarted: true, rc: false, account: false })).word, "Back, Remote Control off, not on me@ yet");
  assert.equal(w(lane("A", "ready"), { bgTasks: [{ id: "x" }] }).word, "Background task running");
  assert.equal(w(lane("A", "offline")).word, "Offline");
  assert.equal(A.laneLine(lane("A", "ready"), null, SW("failed", [])).word, "Not back");
  // An armed switch asked no lane: while it swaps its lanes read Idle, a prepared one's Ready.
  assert.equal(A.laneLine(lane("A", "ready"), null, { ...SW("swapping", []), swapAt: null, armed: true }).word, "Idle");
  assert.equal(A.laneLine(lane("A", "ready"), null, { ...SW("swapping", []), swapAt: null }).word, "Ready");
});

test("starting card: the rail's words between the Switch click and Prepare's answer, in the user's word for agents", () => {
  assert.deepEqual(A.startingCard("me@", { one: "lane", many: "lanes" }), { title: "Switching to me@", line: "Telling your lanes…" });
  assert.equal(A.startingCard("me@").line, "Telling your agents…");
  const page = fs.readFileSync(path.join(__dirname, "../src/renderer/account.js"), "utf8");
  // The click closes the screen BEFORE Prepare is awaited, and nothing closes it after.
  const br = page.slice(page.indexOf('else if (b.matches("[data-acct-prepare]"))'), page.indexOf('else if (b.matches("[data-acct-ask]"))'));
  assert.ok(br.indexOf("acctClose()") > 0 && br.indexOf("acctClose()") < br.indexOf("accountPrepare("), "closed first");
  assert.equal(br.split("acctClose()").length, 2, "one close only");
  assert.match(br, /acctOpen\(email\)/, "a refusal reopens the confirm");
});

test("summary: n of m ready (skipped apart, a lane with a background task not ready), then n of m back", () => {
  const lanes = [lane("A", "ready"), lane("B", "ready"), lane("C", "waiting"), lane("D", "waiting", { skipped: true }), lane("F", "offline")];
  assert.equal(A.summary(SW("preparing", lanes)), "2 of 3 ready · 1 skipped");
  assert.equal(A.summary(SW("preparing", lanes), (k) => (k === "B" ? { bgTasks: [{ id: "x" }] } : null)), "1 of 3 ready · 1 skipped");
  assert.equal(A.summary(SW("swapping", lanes)), "Switching…");
  const back = { restarted: true, rc: true, account: true };
  assert.equal(A.summary(SW("watching", [lane("A", "ready", back), lane("B", "ready"), lane("F", "offline")])), "1 of 2 back");
  assert.equal(A.bgWarning(SW("preparing", lanes), (k) => (k === "C" ? { bgTasks: [{ id: "x" }] } : null)),
    "1 agent has a background task running: the watchdog won't restart it until the tasks end.");
  assert.equal(A.bgWarning(SW("preparing", lanes)), "");
});

test("switch card: only unfinished lanes get a line, with a short why; finished ones are letters; one bar", () => {
  const at = Date.UTC(2026, 10, 19, 19, 31); // 1:31 PM Central
  const lanes = [lane("A", "ready"), lane("C", "waiting", { askedAt: at }), lane("D", "waiting"), lane("G", "ready"), lane("I", "waiting"),
    lane("R", "waiting", { skipped: true }), lane("F", "offline"), lane("N", "notready", { reason: "mid-import" })];
  const ag = (k) => ({ D: { status: "working" }, G: { bgTasks: [{ id: "x" }] }, I: { status: "needs" } })[k] || null;
  const m = A.card(SW("preparing", lanes), ag, at);
  assert.equal(m.title, "Switching to me@");
  assert.equal(m.count, "1 of 6 ready · 1 skipped");
  assert.equal(m.todoLabel, "Waiting on 5");
  assert.deepEqual(m.todo.map((x) => [x.key, x.why, x.tone]), [["C", "asked 1:31 PM", "wait"], ["D", "working", "wait"],
    ["G", "background task still running", "warn"], ["I", "needs your answer", "needs"], ["N", "not ready: mid-import", "warn"]]);
  assert.deepEqual(m.done.map((x) => [x.key, x.group]), [["A", "done"], ["R", "off"], ["F", "off"]]);
  assert.equal(m.done[1].unskip, true, "a skipped lane can be waited for again (Details)");
  assert.deepEqual(m.bar, ["ok", "warn", "warn", "warn", "wait", "wait", "off", "off"]);
  assert.equal(m.active, true);
  assert.equal(A.card(SW("preparing", lanes, { atLimit: true }), ag, at).todo.find((x) => x.key === "N").ask, false, "no Ask again at the limit");
});

test("switch card after the swap: Now on, Restarting n, a clock for an idle lane; all back; gave up keeps the card", () => {
  const at = Date.UTC(2026, 10, 19, 19, 34);
  const back = { restarted: true, rc: true, account: true };
  const lanes = [lane("A", "ready", back), lane("C", "ready"), lane("G", "ready"), lane("I", "ready"), lane("B", "ready", { restarted: true, account: true })];
  const ag = (k) => ({ C: { status: "working" }, G: { bgTasks: [{ id: "x" }] } })[k] || null;
  const m = A.card(SW("watching", lanes), ag, at);
  assert.equal(m.title, "Now on me@");
  assert.equal(m.count, "1 of 5 back");
  assert.equal(m.todoLabel, "Restarting 4");
  assert.deepEqual(m.todo.map((x) => x.why), ["busy, restarts when it stops", "restarts by 1:35 PM, its background task stopped", "restarts by 1:35 PM", "back, Remote Control off"]);
  assert.equal(m.doneLabel, "Back");
  const all = A.card(SW("done", lanes.map((l) => ({ ...l, ...back })), { result: { ok: true, text: "" } }), () => null, at);
  assert.equal(all.allBack, true);
  assert.equal(all.line, "all 5 agents back");
  assert.equal(A.card(SW("done", lanes.map((l) => ({ ...l, ...back })), { result: { ok: true, text: "" } }), () => null, at, { one: "lane", many: "lanes" }).line, "all 5 lanes back", "the team's own word (config groupNames one / many)");
  assert.equal(all.active, false);
  const gave = A.card(SW("failed", lanes, { timedOut: true, result: { ok: false, text: "" } }), ag, at);
  assert.equal(gave.gaveUp, true);
  assert.equal(gave.title, "Now on me@");
  assert.equal(gave.todo.find((x) => x.key === "I").why, "restarts by 1:35 PM", "still watched: the watchdog's clock, not 'not back'");
  assert.equal(A.card(SW("failed", lanes, { error: "x", result: { ok: false, text: "x" } }), () => null, at).gaveUp, false);
});

test("chat history line: each switch is a note at its time, merged by time; never before the loaded part", () => {
  const items = [{ kind: "user", text: "a", ts: 100 }, { kind: "tool", name: "Read" }, { kind: "assistant", text: "b", ts: 300 }];
  const out = A.mergeNotes(items, [{ at: 200, to: "me@example.com", toShort: "me@" }]);
  assert.deepEqual(out.map((x) => x.text || x.name), ["a", "Read", "Claude account switched to me@", "b"]);
  assert.equal(out[2].kind, "note"); assert.equal(out[2].ts, 200); assert.equal(out[2].id, "acct-switch:200");
  assert.deepEqual(A.mergeNotes(items, [{ at: 50, toShort: "me@" }]), items, "older than the loaded part: left out");
  assert.equal(A.mergeNotes(items, [{ at: 999, toShort: "me@" }]).pop().text, "Claude account switched to me@");
  assert.equal(A.mergeNotes(items, []), items);
  assert.equal(items.length, 3, "the chat's own items are never changed");
});

test("readings, the task chip, and when 'Switch when the flush ends' is offered", () => {
  assert.equal(A.readingText(null), "No reading yet");
  const w = (pct, resetsAt = null, reset = false) => ({ pct, resetsAt, reset });
  const read = Date.parse("2026-11-05T19:24:00Z"); // 1:24 PM CST
  assert.equal(A.readingText({ session: w(41), week: w(97), ts: read }, read + 3600000), "Session 41% · Week 97% · as of 1:24 PM");
  // A reading from another day carries its date: a bare "5:21 PM" at 3:13 PM reads as a time that has not happened yet.
  assert.equal(A.readingText({ session: w(41), week: w(97), ts: read }, read + 26 * 3600000), "Session 41% · Week 97% · as of Nov 5, 1:24 PM");
  assert.equal(A.asOfText(Date.parse("2026-11-30T23:21:00Z"), Date.parse("2026-12-01T21:13:00Z")), "as of Nov 30, 5:21 PM");
  assert.equal(A.asOfText(Date.parse("2026-12-01T21:13:00Z"), Date.parse("2026-12-01T21:40:00Z")), "as of 3:13 PM");
  assert.equal(A.asOfText(0), "");
  assert.equal(A.readingText({ session: null, week: w(5), ts: 0 }), "Week 5%");
  // The account card's meters: reset in Central, ":00" left out; a window reset since reads 0%; the week at 90%+ warns.
  const now = Date.parse("2026-11-05T20:21:00Z"); // 2:21 PM CST
  assert.equal(A.resetShort(Date.parse("2026-11-05T20:10:00Z") / 1000 + 3600, now), "resets 3:10 PM");
  assert.equal(A.resetShort(Date.parse("2026-11-10T12:00:00Z") / 1000, now), "resets Tue 6 AM");
  assert.deepEqual(A.accountMeters({ session: w(0, null, true), week: w(96, Date.parse("2026-11-10T12:00:00Z") / 1000), ts: 1 }, now), [
    { label: "Session", pct: 0, note: "reset since", warn: false },
    { label: "Week", pct: 96, note: "resets Tue 6 AM", warn: true },
  ]);
  assert.deepEqual(A.accountMeters({ session: w(28, Date.parse("2026-11-05T23:00:00Z") / 1000), week: w(89, null), ts: 1 }, now).map((m) => [m.note, m.warn]),
    [["resets 5 PM", false], ["", false]]);
  assert.deepEqual(A.accountMeters(null), []);
  assert.deepEqual(A.accountMeters({ session: null, week: null, ts: 1 }), []);
  assert.deepEqual(A.accountMeters({ session: w(10, null), week: null, ts: 1 }, now)[1], { label: "Week", pct: 0, note: "no use yet", warn: false });
  assert.deepEqual([A.taskChip(0), A.taskChip(1), A.taskChip(3)], ["", "1 task", "3 tasks"]);
  const run = { n: 5, phase: "running" };
  assert.equal(A.armOffered(run, { armed: null, switch: null }), true);
  assert.equal(A.armOffered({ n: 5, phase: "done" }, { armed: null, switch: null }), false);
  assert.equal(A.armOffered(run, { armed: { n: 5 }, switch: null }), false);
  assert.equal(A.armOffered(run, { armed: null, switch: { phase: "preparing" } }), false);
  assert.equal(A.armOffered(null, { armed: null }), false);
});

// ---------- background shells ----------

// Shapes as measured on 2.1.285 transcripts (2026-11-05); text made up.
const row = (o) => JSON.stringify({ uuid: "u" + Math.random(), timestamp: "2026-11-05T19:00:00.000Z", ...o });
const bgUse = (id) => row({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name: "Bash", input: { command: "sleep 90", description: "Wait for the deploy", run_in_background: true } }] } });
const bgResult = (id, task) => row({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: `Command running in background with ID: ${task}. Output is being written to: /tmp/x` }] },
  toolUseResult: { stdout: "", stderr: "", interrupted: false, isImage: false, noOutputExpected: false, backgroundTaskId: task, backgroundCwdHint: "x" } });
const notif = (task, id, status = "completed") => `<task-notification>\n<task-id>${task}</task-id>\n<tool-use-id>${id}</tool-use-id>\n<status>${status}</status>\n<summary>Background command "Wait" completed (exit code 0)</summary>\n</task-notification>`;

test("transcript: a background Bash call, its launch id, its notification, TaskStop", () => {
  const items = parseLines([bgUse("toolu_1"), bgResult("toolu_1", "bbis5ata7")], {});
  assert.equal(items.find((i) => i.kind === "tool").bg, true);
  assert.equal(items.find((i) => i.kind === "result").bgTaskId, "bbis5ata7");
  const fg = parseLines([row({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "t2", name: "Bash", input: { command: "ls" } }] } })], {});
  assert.equal(fg[0].bg, undefined);
  const str = parseLines([row({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "t3", name: "Bash", input: { command: "x", run_in_background: "true" } }] } })], {});
  assert.equal(str[0].bg, true, "agents also pass the string \"true\"");
  const stop = parseLines([row({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "t4", name: "TaskStop", input: { task_id: "bbis5ata7" } }] } })], {});
  assert.equal(stop[0].stopId, "bbis5ata7");
  const done = parseLines([row({ type: "user", origin: { kind: "task-notification" }, message: { role: "user", content: notif("bbis5ata7", "toolu_1") } })], {});
  assert.deepEqual(done.find((i) => i.kind === "taskdone"), { kind: "taskdone", taskId: "bbis5ata7", toolUseId: "toolu_1" });
  const queued = parseLines([row({ type: "attachment", attachment: { type: "queued_command", commandMode: "task-notification", prompt: notif("bk", "toolu_9", "killed") } })], {});
  assert.equal(queued.find((i) => i.kind === "taskdone").taskId, "bk");
});

test("bgtasks: counts a launched shell until its notification, a TaskStop, a foreground result or 6 hours", () => {
  const bg = createBg();
  const feed = (lines) => parseLines(lines, {}).forEach((it) => applyBgItem(bg, it, 1000));
  feed([bgUse("t1"), bgResult("t1", "k1"), bgUse("t2"), bgResult("t2", "k2")]);
  assert.equal(bg.size, 2);
  assert.deepEqual(listBg(bg).map((t) => [t.id, t.description]), [["k1", "Wait for the deploy"], ["k2", "Wait for the deploy"]]);
  feed([row({ type: "user", origin: { kind: "task-notification" }, message: { role: "user", content: notif("k1", "t1") } })]);
  assert.equal(bg.size, 1);
  feed([row({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "s", name: "TaskStop", input: { task_id: "k2" } }] } })]);
  assert.equal(bg.size, 0);
  // A launch that came back as an error (or ran in the foreground) is not a task.
  assert.equal(applyBgItem(bg, { kind: "tool", name: "Bash", bg: true, toolId: "t3", ts: 1 }), true);
  assert.equal(applyBgItem(bg, { kind: "result", toolId: "t3", error: true }), true);
  assert.equal(bg.size, 0);
  // Only a notification naming the call (no task id yet) ends it too.
  applyBgItem(bg, { kind: "tool", bg: true, toolId: "t4", ts: 1 });
  assert.equal(applyBgItem(bg, { kind: "taskdone", taskId: null, toolUseId: "t4" }), true);
  // An end never seen: gone after 6 hours.
  applyBgItem(bg, { kind: "tool", bg: true, toolId: "t5", ts: 1000 });
  assert.equal(pruneBg(bg, 1000 + MAX_AGE_MS - 1), false);
  assert.equal(pruneBg(bg, 1000 + MAX_AGE_MS + 1), true);
  assert.equal(bg.size, 0);
  // Unrelated items change nothing.
  assert.equal(applyBgItem(bg, { kind: "tool", name: "Read", toolId: "r" }), false);
  assert.equal(applyBgItem(bg, { kind: "taskdone", taskId: "nope" }), false);
});

test("main gives each row its running background tasks and empties them on a restart or a reset", () => {
  const main = fs.readFileSync(path.join(__dirname, "..", "src", "main", "main.js"), "utf8");
  assert.match(main, /bgTasks: withCount\(t \? listBg\(t\.bg\) : \[\], bgCount\(/);
  assert.match(main, /if \(applyBgItem\(t\.bg, item\)\) dirty = true/);
  assert.match(main, /cur\.subs\.clear\(\); cur\.bg\.clear\(\)/);
  assert.match(main, /t\.subs\.clear\(\); t\.bg\.clear\(\)/);
});

// ---------- spinners keep their phase ----------

test("every spinner's phase comes from one shared clock, so a redraw carries on where it was", () => {
  assert.equal(phaseMs(1900, 900), 100);
  assert.equal(phaseMs(1900.7, 900), 100);
  assert.equal(phaseMs(0, 900), 0);
  assert.equal(phaseMs(5, 0), 0);
  // The page pins every .spin drawn without phase() as it enters (util.js), so no spinner is left out.
  const util = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "util.js"), "utf8");
  assert.match(util, /new MutationObserver\(\(recs\) => \{[^}]*pinSpinners\(n\)/);
  assert.match(util, /querySelectorAll\("\.spin, \.tok-spin"\)/);
});

// ---------- the switch note is not a broadcast in the replies pill ----------

test("the switch note never shows in the replies pill, the first switch's 'free' copy included", async () => {
  const data = { broadcasts: [
    { id: "s2", kind: "switch", text: "Account switch coming: stop…", at: 3, keys: ["A"], results: { A: "sent" } },
    { id: "s1", kind: "free", text: "Account switch coming: stop at a safe point, save your notes, and reply only 'Ready to switch.' (or 'Not ready:' and why).", at: 2, keys: ["A"], results: { A: "sent" } },
    { id: "w", kind: "wrap", text: "Wrap up", at: 1, keys: ["A"], results: { A: "sent" } },
  ] };
  const store = { get: (k) => data[k], set: (k, v) => { data[k] = v; } };
  const api = registerActions({ ipc: { handle() {}, on() {} }, composer: { sendText: async () => {} }, answerer: {}, fromApp: () => true,
    validKey: (k) => k === "A", records: { A: { status: "read" } }, isRunning: () => true, transcripts: {}, store,
    setLiveMode() {}, dialogChanged() {}, clearNeeds() {}, changed() {} });
  assert.deepEqual(api.broadcasts().map((b) => b.id), ["w"]);
  // A new switch note is stored as "switch" (main reads its per-lane results off the store) and still left out.
  const r = await api.broadcast("switch", "Account switch coming: x", ["A"]);
  assert.equal(r.ok, true);
  assert.equal(data.broadcasts[0].kind, "switch");
  assert.deepEqual(api.broadcasts().map((b) => b.id), ["w"]);
});

// ---------- the dev snapshot never shows a dialog ----------

test("a dev snapshot replaces Electron's error box and ends on an uncaught error before main loads its modules", () => {
  const on = {}, logs = [], exits = [];
  const dialog = { showErrorBox: () => { throw new Error("shown"); } };
  const proc = { on: (ev, fn) => { on[ev] = fn; } };
  assert.equal(guard.install({ env: {}, dialog, proc, exit: (c) => exits.push(c) }), false, "a normal run is untouched");
  assert.deepEqual(Object.keys(on), []);
  assert.equal(guard.install({ env: { CR_SNAPSHOT: "/tmp/x" }, dialog, proc, exit: (c) => exits.push(c), log: (m) => logs.push(m) }), true);
  dialog.showErrorBox("A JavaScript error occurred", "boom"); // no longer throws: nothing is shown
  on.uncaughtException(new SyntaxError("Unexpected token 'else'"));
  assert.deepEqual(exits, [1]);
  assert.match(logs[0], /Unexpected token 'else'/);
  assert.equal(typeof on.unhandledRejection, "function");
  // main.js installs it right after Electron, before any module of its own.
  const main = fs.readFileSync(path.join(__dirname, "..", "src", "main", "main.js"), "utf8");
  const firstLocal = main.search(/require\("\.\.?\//);
  assert.equal(main.indexOf('require("./snapshot-guard")'), firstLocal, "the guard is the first local require");
  assert.ok(main.indexOf('require("./snapshot-guard")') < main.indexOf('require("path")'));
});

// 2026-12-11: the files run's made-up held message was typed into a real agent's pane.
test("snapshot guard: a dev snapshot's tmux may read and nothing else; every snapshot that makes a held message switches the page's sender off", () => {
  const snap = { CR_SNAPSHOT: "/tmp/x" };
  for (const a of [["list-panes", "-a"], ["capture-pane", "-p", "-t", "=cc:=A"], ["display", "-p", "-t", "=cc:=A", "#{pane_width}"]]) assert.equal(guard.tmuxRefusal(a, snap), "", a[0]);
  for (const a of [["send-keys", "-t", "=cc:=A", "-l", "--", "hello"], ["send-keys", "-t", "=cc:=A", "Enter"], ["paste-buffer"], ["load-buffer", "-"], ["kill-window", "-t", "=cc:=A"],
    ["respawn-pane", "-k"], ["new-window"], ["resize-window"], ["capture-pane", "-p", ";", "send-keys", "Enter"], [], undefined]) assert.equal(guard.tmuxRefusal(a, snap), guard.TMUX_REFUSAL, String(a && a[0]));
  assert.equal(guard.tmuxRefusal(["send-keys", "Enter"], {}), "", "the real app types");
  assert.equal(guard.tmuxRefusal(["send-keys", "Enter"], { ...snap, CR_TMUX_SESSION: "scratch" }), "", "a scratch session the developer named");
  const dir = path.join(__dirname, "..", "src", "main");
  // Every tmux command of main's goes through runTmux, and it asks the guard first.
  assert.match(fs.readFileSync(path.join(dir, "main.js"), "utf8"), /const runTmux = \(args, opts\) => \{ const no = require\("\.\/snapshot-guard"\)\.tmuxRefusal\(args\) \|\|/);
  for (const f of fs.readdirSync(dir).filter((n) => /^snapshot.*\.js$/.test(n))) {
    const src = fs.readFileSync(path.join(dir, f), "utf8");
    if (/whenFree: true/.test(src)) assert.match(src, /flushHeld = async function \(\) \{\}/, f + " makes a held message, so it stubs flushHeld");
  }
});

// A Monitor is a background task (2026-11-14: the Integrator's monitor kept it busy through an account switch, row showed none).
test("bgtasks: a Monitor counts until its TaskStop; the list pads to the lane's own count", () => {
  const { withCount } = require("../src/lib/bgtasks");
  const mUse = row({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "m1", name: "Monitor", input: { command: "tail -F x", description: "lane messages", timeout_ms: 1800000 } }] } });
  const mRes = row({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "m1", content: "Monitor started" }] }, toolUseResult: { taskId: "brcx", timeoutMs: 1800000, persistent: false } });
  const bg = createBg();
  parseLines([mUse, mRes], {}).forEach((it) => applyBgItem(bg, it, 1000));
  assert.equal(bg.size, 1);
  assert.equal([...bg.values()][0].taskId, "brcx");
  const stop = row({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "s1", name: "TaskStop", input: { task_id: "brcx" } }] } });
  parseLines([stop], {}).forEach((it) => applyBgItem(bg, it, 1000));
  assert.equal(bg.size, 0);
  // An Agent or other result with a taskId but no timeoutMs is not read as a launch.
  const other = row({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "x", content: "ok" }] }, toolUseResult: { taskId: "zz" } });
  assert.equal(parseLines([other], {}).find((i) => i.kind === "result").bgTaskId, undefined);
  assert.equal(withCount([], 1).length, 1);
  assert.equal(withCount([], 1)[0].description, "Background task");
  assert.equal(withCount([{ id: "a" }], 1).length, 1);
  assert.equal(withCount([{ id: "a" }], 0).length, 1, "never drops a tracked task");
  assert.deepEqual(withCount(null, undefined), []);
  assert.equal(withCount([], 1, ["bw90rdlow"])[0].description, "Background task bw90rdlow", "a pad names the Stop's own id");
  assert.equal(withCount([{ id: "a" }], 2, ["a", "b"])[1].id, "b", "never the id a tracked task already has");
  assert.equal(withCount([], 2, ["x"])[1].description, "Background task", "more tasks than ids: plain pad");
  assert.equal(withCount([], 1, ["bw9"], { bw9: "Watch the deploy" })[0].description, "Watch the deploy", "a pad shows the Stop's description (12-07)");
  assert.equal(withCount([], 1, ["bw9"], { other: "x" })[0].description, "Background task bw9");
});

test("signed-out card: the watchdog's outage at any time, the switch card's words, the time in Central", () => {
  const now = Date.parse("2026-12-04T15:00:00Z");
  assert.equal(A.outageCard(null, "a@example.com"), null);
  assert.equal(A.outageCard({ since: now }, "a@example.com"), null, "no alertedAt: not confirmed");
  const c = A.outageCard({ since: Date.parse("2026-12-04T13:34:00Z"), alertedAt: "2026-12-04T13:35:00Z" }, "a@example.com", { one: "lane", many: "lanes" }, now);
  assert.equal(c.title, "Signed out — lanes can't work");
  assert.equal(c.line, "Since 7:34 AM. Sign in as a@example.com and the lanes restart on it.");
  assert.equal(c.email, "a@example.com", "the card's Sign in button signs in the live account");
  const bare = A.outageCard({ since: Date.parse("2026-12-03T13:34:00Z"), alertedAt: "x" }, "", null, now);
  assert.match(bare.line, /^Since Thu 7:34 AM\. Run \/login in any agent\.$/, "no live email: the hand way");
  assert.equal(bare.email, "");
  const page = fs.readFileSync(path.join(__dirname, "../src/renderer/account.js"), "utf8");
  assert.match(page, /CRAcct\.outageCard\(v\.outage, v\.live/);
});

test("signed-out file: confirmed only with alertedAt; gone, unreadable or unset reads as none", (t) => {
  const os = require("os");
  const { signedOutFile } = require("../src/main/account-io");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-so-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const f = path.join(dir, "signed-out.json");
  assert.equal(signedOutFile(""), null);
  assert.equal(signedOutFile(f), null, "no file");
  fs.writeFileSync(f, JSON.stringify({ since: "2026-12-04T13:34:00Z", count: 1 }));
  assert.equal(signedOutFile(f), null, "one tick: not confirmed");
  fs.writeFileSync(f, JSON.stringify({ since: "2026-12-04T13:34:00Z", count: 2, alertedAt: "2026-12-04T13:35:00Z" }));
  assert.deepEqual(signedOutFile(f), { since: Date.parse("2026-12-04T13:34:00Z"), alertedAt: "2026-12-04T13:35:00Z" });
  fs.writeFileSync(f, "{half");
  assert.equal(signedOutFile(f), null);
});

test("sign-in ends card: the soonest within 7 days, up to 3 days early, its email for the Sign in button, no command to type; ended says signed out", () => {
  const now = Date.parse("2026-12-04T15:00:00Z"), day = 86400000, w = { one: "lane", many: "lanes" };
  const live = { email: "a@example.com", short: "a@", live: true, login: "" };
  const park = { email: "b@example.com", short: "b@", live: false, login: 'CLAUDE_CONFIG_DIR="/d" claude /login' };
  assert.equal(A.endsCard([], w, now), null);
  assert.equal(A.endsCard([{ ...live, at: now + 8 * day }], w, now), null, "more than 7 days out: nothing yet");
  const far = A.endsCard([{ ...live, at: Date.parse("2026-12-10T09:15:00Z") }], w, now);
  assert.equal(far.title, "a@'s sign-in could end as soon as Mon", "the saved date is the latest it can end");
  assert.equal(far.line, "Sign in again before then so nothing stops.");
  assert.equal(A.endsCard([{ ...live, at: Date.parse("2027-01-03T09:15:57Z") }], w, Date.parse("2026-12-30T19:33:00Z")).title, "a@'s sign-in could end as soon as Thu", "2026-12-30: no card showed this day");
  const c = A.endsCard([{ ...live, at: now + 4 * day }, { ...park, at: Date.parse("2026-12-06T09:15:00Z") }], w, now);
  assert.equal(c.title, "b@'s sign-in ends by Sun 3:15 AM");
  assert.equal(c.line, "It could end any time before that. Sign in again so nothing stops.");
  assert.equal(c.email, "b@example.com"); assert.equal(c.short, "b@");
  assert.doesNotMatch(c.line, /CLAUDE_CONFIG_DIR|Terminal/);
  assert.equal(c.tag, "b@" + Date.parse("2026-12-06T09:15:00Z"));
  const today = A.endsCard([{ ...live, at: Date.parse("2026-12-04T22:00:00Z") }], w, now);
  assert.equal(today.title, "a@'s sign-in ends by 4:00 PM today");
  assert.equal(today.line, "It could end any time before that. Sign in again so nothing stops.");
  const gone = A.endsCard([{ ...park, at: now - 1000 }], w, now);
  assert.equal(gone.title, "b@ is signed out");
  assert.equal(gone.line, "Switching to it won't work until you sign in again.");
  assert.equal(A.endsCard([{ ...live, at: now - 1000 }], w, now).line, "No lane can work until you sign in again.");
  const page = fs.readFileSync(path.join(__dirname, "../src/renderer/account.js"), "utf8");
  assert.match(page, /CRAcct\.endsCard\(v\.ends/);
  assert.match(page, /acctSignInButton\(ec\.email/, "the ends card carries the Sign in button");
});
