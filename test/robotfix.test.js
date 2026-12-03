"use strict";
// Robots' grouped list, "Have X fix it" followed to an answer (lib/robotfix.js), and the robots' own run files
// (~/.acme-robots/<label>.json). Pure logic with fixtures, then main's reader against a throwaway folder and fake lanes.
// Made-up robots and times only.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const F = require("../src/addons/robots/fix");
const R = require("../src/addons/robots/lib");
const { createRobots } = require("../src/addons/robots/main");
const OWNERS = { keys: require("./fixtures/roster").AGENTS.map((a) => a.key), keeper: "H" };

const MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const T0 = Date.parse("2026-11-05T22:10:00-06:00"); // 10:10 PM Central
const ROBOT = { id: "com.example.sample-bills", lastRun: T0 - DAY, health: "failed", exit: 1 };
const failedRobot = { health: "failed", lastRun: ROBOT.lastRun, exit: 1 };
const when = (ms) => R.shortWhen(ms, T0 + HOUR);

function sentFix() {
  const f = F.sent(F.begin(ROBOT, "C", T0), { ok: true }, T0 + 1000);
  assert.equal(f.phase, "sent");
  assert.equal(f.msgAt, T0 + 1000);
  return f;
}

test("sent → working → idle: the lane takes it, finishes its turn, goes idle", () => {
  let f = sentFix();
  assert.deepEqual(F.view(f, "C", when), { busy: true, text: "C is fixing…", tone: "", open: true });
  // The lane was idle from earlier: nothing yet.
  f = F.step(f, { lane: { status: "read", since: T0 - HOUR }, seen: false, robot: failedRobot }, T0 + 2000);
  assert.equal(f.phase, "sent");
  // Its prompt hook fires: working.
  f = F.step(f, { lane: { status: "working", since: T0 + 1500 }, seen: true, robot: failedRobot }, T0 + 3000);
  assert.equal(f.phase, "working");
  // Still working (a permission prompt counts as working).
  f = F.step(f, { lane: { status: "needs", since: T0 + 5 * MIN }, seen: true, robot: failedRobot }, T0 + 6 * MIN);
  assert.equal(f.phase, "working");
  // Turn over, lane idle: "C finished …", no longer busy.
  f = F.step(f, { lane: { status: "unread", since: T0 + 20 * MIN }, seen: true, robot: failedRobot }, T0 + 21 * MIN);
  assert.equal(f.phase, "done");
  assert.deepEqual(f.outcome, { kind: "idle", at: T0 + 20 * MIN });
  const v = F.view(f, "C", when);
  assert.equal(v.busy, false);
  assert.equal(v.text, `C finished ${when(T0 + 20 * MIN)}`);
  // Done stays done.
  assert.equal(F.step(f, { lane: { status: "working", since: T0 + HOUR } }, T0 + HOUR), f);
});

test("a short turn seen only after it ended goes straight to finished", () => {
  const f = F.step(sentFix(), { lane: { status: "read", since: T0 + 40000 }, seen: true, robot: failedRobot }, T0 + MIN);
  assert.deepEqual(f.outcome, { kind: "idle", at: T0 + 40000 });
});

test("the robot runs again: its result clears Fixing… (ok and failed)", () => {
  const working = F.step(sentFix(), { lane: { status: "working", since: T0 + 1500 }, seen: true }, T0 + 2000);
  const ok = F.step(working, { lane: { status: "working", since: T0 + 1500 }, robot: { health: "ok", lastRun: T0 + 30 * MIN, exit: 0 } }, T0 + 31 * MIN);
  assert.deepEqual(ok.outcome, { kind: "ran", ok: true, exit: 0, at: T0 + 30 * MIN });
  assert.deepEqual(F.view(ok, "C", when), { busy: false, text: `Ran again ${when(T0 + 30 * MIN)}: OK`, tone: "ok", open: false });
  const bad = F.step(working, { lane: null, robot: { health: "failed", lastRun: T0 + 30 * MIN, exit: 2 } }, T0 + 31 * MIN);
  assert.equal(bad.outcome.ok, false);
  assert.equal(F.view(bad, "C", when).text, `Ran again ${when(T0 + 30 * MIN)}: failed (code 2)`);
  // Mid-run is no result, and a run older than the click is not "again".
  assert.equal(F.step(working, { robot: { health: "running", lastRun: T0 + 30 * MIN } }, T0 + 31 * MIN).phase, "working");
  assert.equal(F.step(working, { robot: { health: "failed", lastRun: T0 - 1, exit: 1 } }, T0 + 31 * MIN).phase, "working");
});

test("never delivered: typed, never seen in its chat, the lane idle three minutes", () => {
  const f = sentFix();
  const idle = { status: "read", since: T0 - HOUR };
  assert.equal(F.step(f, { lane: idle, seen: false }, T0 + 2 * MIN).phase, "sent");
  const lost = F.step(f, { lane: idle, seen: false }, T0 + 1000 + F.LOST_MS);
  assert.deepEqual(lost.outcome, { kind: "lost" });
  assert.deepEqual(F.view(lost, "C", when), { busy: false, text: "Never reached C", tone: "bad", open: true });
  // A lane gone (not running) counts the same; a busy lane may still queue it, so it waits (the timeout ends it).
  assert.equal(F.step(f, { lane: null }, T0 + 1000 + F.LOST_MS).outcome.kind, "lost");
  assert.equal(F.step(f, { lane: { status: "working", since: T0 - MIN } }, T0 + 1000 + F.LOST_MS).phase, "sent");
});

test("two hours with no answer: No word from C", () => {
  const working = F.step(sentFix(), { lane: { status: "working", since: T0 + 1500 }, seen: true }, T0 + 2000);
  assert.equal(F.step(working, { lane: { status: "working", since: T0 + 1500 } }, T0 + F.TIMEOUT_MS - 1).phase, "working");
  const out = F.step(working, { lane: { status: "working", since: T0 + 1500 } }, T0 + F.TIMEOUT_MS);
  assert.deepEqual(out.outcome, { kind: "timeout" });
  assert.equal(F.view(out, "C", when).text, "No word from C");
  // A held one times out too.
  const held = F.sent(F.begin(ROBOT, "C", T0), { ok: false, error: "Waiting on your answer to a prompt. Nothing was sent." }, T0);
  assert.equal(F.step(held, { lane: { status: "needs", since: T0 } }, T0 + F.TIMEOUT_MS).outcome.kind, "timeout");
});

test("refused for now is held (sent when free); refused for good says why in place", () => {
  const held = F.sent(F.begin(ROBOT, "C", T0), { ok: false, error: "Its input box already has text in it. Nothing was sent." }, T0);
  assert.equal(held.phase, "held");
  assert.deepEqual(F.view(held, "C", when), { busy: true, text: "C is busy: sent when free", tone: "", open: true });
  assert.equal(F.retryDue(held, { status: "read" }, T0 + 1000), false, "not before RETRY_MS");
  assert.equal(F.retryDue(held, { status: "needs" }, T0 + F.RETRY_MS), false, "never while a prompt is open");
  assert.equal(F.retryDue(held, null, T0 + F.RETRY_MS), false, "never to a lane that is not running");
  assert.equal(F.retryDue(held, { status: "read" }, T0 + F.RETRY_MS), true);
  const nowSent = F.sent(held, { ok: true }, T0 + F.RETRY_MS);
  assert.equal(nowSent.phase, "sent");
  assert.equal(nowSent.msgAt, T0 + F.RETRY_MS, "keyed by the time it really went");
  const refused = F.sent(F.begin(ROBOT, "C", T0), { ok: false, error: "That agent is not running." }, T0);
  assert.equal(refused.phase, "done");
  assert.deepEqual(F.view(refused, "C", when), { busy: false, text: "Not sent: That agent is not running.", tone: "bad", open: true });
});

test("app restart mid-fix: a cut-off send is judged by the chat; others carry on", () => {
  const cut = JSON.parse(JSON.stringify(F.begin(ROBOT, "C", T0))); // as the store keeps it
  const back = F.restore(cut);
  assert.equal(back.phase, "sent");
  assert.equal(back.msgAt, T0);
  assert.equal(F.step(back, { lane: { status: "working", since: T0 + 500 }, seen: true }, T0 + MIN).phase, "working");
  assert.equal(F.step(back, { lane: { status: "read", since: T0 - HOUR }, seen: false }, T0 + F.LOST_MS).outcome.kind, "lost");
  const working = F.step(sentFix(), { lane: { status: "working", since: T0 + 1500 }, seen: true }, T0 + 2000);
  assert.deepEqual(F.restore(JSON.parse(JSON.stringify(working))), working);
  assert.equal(F.restore({ phase: "sent" }), null, "a broken record is dropped");
  assert.equal(F.expired(F.step(working, { lane: { status: "read", since: T0 + MIN } }, T0 + 2 * MIN), T0 + 2 * MIN + F.KEEP_MS), true);
});

test("its message is seen in the chat by text and time, a queued one included", () => {
  const ask = "The Sample bills robot (launchd com.example.sample-bills) failed: its last run ended with code 1. Please fix it.";
  const items = [{ kind: "user", text: "older", ts: T0 - HOUR }, { kind: "user", text: ask.replace(/ /g, "  "), ts: T0 + 900, midTurn: true }];
  assert.equal(F.seenIn(items, ask, T0 + 1000), true);
  assert.equal(F.seenIn(items, ask, T0 + HOUR), false, "before the send does not count");
  assert.equal(F.seenIn([{ kind: "assistant", text: ask, ts: T0 + 2000 }], ask, T0), false);
});

// ---------- the list's line and group ----------

test("one short line per robot, in Central", () => {
  const now = T0;
  assert.equal(R.rowLine({ health: "running", runningSince: now - 2 * MIN - 5000 }, now), "Running · 2 min");
  assert.equal(R.rowLine({ health: "running", runningSince: null }, now), "Running");
  assert.equal(R.rowLine({ health: "failed", exit: 1, lastRun: Date.parse("2026-11-05T09:35:00-06:00") }, now), "9:35 AM · ended with code 1");
  assert.equal(R.rowLine({ health: "ok", lastRun: Date.parse("2026-11-04T02:00:00-06:00") }, now), "Yesterday 2:00 AM · OK");
  assert.equal(R.rowLine({ health: "stale", lastRun: Date.parse("2026-11-02T09:35:00-06:00") }, now), "Mon 9:35 AM · overdue");
  assert.equal(R.rowLine({ health: "notloaded", why: "Turned off in its plist" }, now), "Not loaded · turned off");
  assert.equal(R.rowLine({ health: "ok", lastRun: null, schedule: "Daily 6:00 AM" }, now), "No run yet · Daily 6:00 AM");
  assert.equal(R.rowLine({ health: "ok", note: "Fixed since: last run ok 1:20 PM" }, now), "Fixed since: last run ok 1:20 PM");
  assert.deepEqual(["failed", "stale", "notloaded", "running", "tested", "ok"].map(R.groupOf), ["look", "look", "look", "running", "tested", "ok"]);
});

// ---------- the robots' own run files ----------

const LABEL = "com.example.sample-bills";
const file = (o) => JSON.stringify({ label: LABEL, at: "2026-11-03T13:20:00Z", status: "ok", dry_run: false, ...o });

test("a run file is untrusted: wrong label, bad types, a future time or a big file are ignored whole", () => {
  const now = Date.parse("2026-11-05T12:00:00Z");
  assert.deepEqual(R.parseRunFile(file({ extra: "<b>door code</b>" }), LABEL, now), { at: Date.parse("2026-11-03T13:20:00Z"), status: "ok", dryRun: false, next: null });
  assert.equal(R.parseRunFile(file({ label: "com.example.other" }), LABEL, now), null);
  assert.equal(R.parseRunFile(file({ status: "fine" }), LABEL, now), null);
  assert.equal(R.parseRunFile(file({ dry_run: "no" }), LABEL, now), null);
  assert.equal(R.parseRunFile(file({ at: 1762176000000 }), LABEL, now), null);
  assert.equal(R.parseRunFile(file({ at: "2026-11-06T12:00:00Z" }), LABEL, now), null);
  assert.equal(R.parseRunFile("[1]", LABEL, now), null);
  assert.equal(R.parseRunFile("{bad", LABEL, now), null);
  assert.equal(R.parseRunFile(file({ pad: "x".repeat(5000) }), LABEL, now), null);
  assert.equal(R.parseRunFile(file({ next: "soon" }), LABEL, now).next, null);
});

test("the run file judges only when newer than launchd's own last run (both orders)", () => {
  const now = Date.parse("2026-11-05T12:00:00Z");
  const sched = R.scheduleOf({ StartCalendarInterval: [{ Day: 2, Hour: 9, Minute: 35 }, { Weekday: 1, Hour: 9, Minute: 35 }] });
  const failed = { health: "failed", why: "Last run ended with code 1" };
  const launchdMon = Date.parse("2026-11-02T15:35:00Z"); // Mon 9:35 AM Central, exit 1
  const fixedTue = R.parseRunFile(file({}), LABEL, now);   // Tue 7:20 AM Central, ok
  // The file is newer: judged by it.
  const j = R.judgeByRunFile(failed, fixedTue, launchdMon, sched, now);
  assert.equal(j.health, "ok");
  assert.match(j.note, /^Fixed since: last run ok Tue 7:20 AM$/);
  // launchd is newer (it ran and failed after the fix): launchd decides.
  assert.equal(R.judgeByRunFile(failed, fixedTue, Date.parse("2026-11-04T15:35:00Z"), sched, now), null);
  // A failed file never clears; a missing file changes nothing.
  assert.equal(R.judgeByRunFile(failed, { ...fixedTue, status: "failed" }, launchdMon, sched, now), null);
  assert.equal(R.judgeByRunFile(failed, null, launchdMon, sched, now), null);
  // A test run: neutral, with the first real run (its own `next`, else the schedule's next fire, in Central).
  const dry = R.judgeByRunFile(failed, { ...fixedTue, dryRun: true }, launchdMon, sched, now);
  assert.equal(dry.health, "tested");
  assert.equal(dry.note, "Fixed: test run ok Tue 7:20 AM; first real run Mon Nov 9 9:35 AM");
  const dryNext = R.judgeByRunFile(failed, { ...fixedTue, dryRun: true, next: Date.parse("2026-11-06T15:00:00Z") }, launchdMon, sched, now);
  assert.equal(dryNext.note, "Fixed: test run ok Tue 7:20 AM; first real run Fri Nov 6 9:00 AM");
  // C 2026-11-05: `next` is the slot after the run, so a Mac that was off leaves it in the past: the schedule's next fire.
  const dryPast = R.judgeByRunFile(failed, { ...fixedTue, dryRun: true, next: Date.parse("2026-11-04T15:35:00Z") }, launchdMon, sched, now);
  assert.equal(dryPast.note, dry.note);
  assert.equal(R.summary([{ health: "tested" }]).problems, 0, "a test run is not a problem");
});

// ---------- main: the fix sent without opening a chat, kept across a restart; the run file read ----------

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cr-robotfix-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const agents = path.join(root, "LaunchAgents"), logs = path.join(root, "Logs"), runDir = path.join(root, "acme-robots");
  fs.mkdirSync(agents); fs.mkdirSync(logs); fs.mkdirSync(runDir);
  const plists = {
    [LABEL]: { Label: LABEL, StartCalendarInterval: [{ Weekday: 1, Hour: 9, Minute: 35 }],
      StandardOutPath: path.join(logs, "launchd.out.log"), StandardErrorPath: path.join(logs, "launchd.err.log") },
  };
  fs.writeFileSync(path.join(agents, LABEL + ".plist"), "x");
  for (const n of ["launchd.out.log", "launchd.err.log"]) fs.writeFileSync(path.join(logs, n), "");
  const monday = new Date(Date.parse("2026-11-02T15:35:00Z"));
  for (const n of ["launchd.out.log", "launchd.err.log"]) fs.utimesSync(path.join(logs, n), monday, monday);
  const exec = async (cmd, args) => {
    if (cmd.endsWith("plutil")) return { ok: true, out: JSON.stringify(plists[path.basename(args[4], ".plist")]) };
    if (args[0] === "list") return { ok: true, out: `PID\tStatus\tLabel\n-\t1\t${LABEL}\n` };
    return { ok: true, out: "\tstate = not running\n\truns = 1\n\tlast exit code = 1\n" };
  };
  const ownersFile = path.join(root, "owners.json");
  fs.writeFileSync(ownersFile, JSON.stringify({ [`web/scripts/${LABEL}.plist`]: "C" }));
  const store = { data: {}, get(k) { return this.data[k]; }, set(k, v) { this.data[k] = JSON.parse(JSON.stringify(v)); } };
  return { agents, logs, runDir, exec, ownersFile, store };
}

test("main: Have C fix it sends once, without opening anything, and the state survives a restart", async (t) => {
  const s = setup(t);
  let now = Date.parse("2026-11-05T22:10:00-06:00");
  const sends = [], lane = { status: "read", since: now - HOUR }, items = [];
  const lanes = { send: async (k, text) => { sends.push([k, text]); items.push({ kind: "user", text, ts: now }); return { ok: true }; },
    lane: () => ({ ...lane }), items: () => items };
  const make = () => createRobots({ dir: s.agents, catalog: { prefix: "com.example.", ownerKey: "web/scripts/{label}.plist", runDir: s.runDir }, owners: OWNERS, uid: 501, exec: s.exec, now: () => now, store: s.store, ownersFile: s.ownersFile, lanes });
  const rb = make();
  const first = await rb.list();
  assert.equal(first.robots[0].health, "failed");
  assert.equal(first.robots[0].group, "look");
  assert.equal(first.robots[0].hasLogs, true);
  assert.equal(first.robots[0].fix, null);
  const r = await rb.fix(LABEL);
  assert.equal(r.ok, true);
  assert.equal(r.fix.text, "C is fixing…");
  assert.equal(sends.length, 1);
  assert.equal(sends[0][0], "C");
  assert.match(sends[0][1], /^The Sample bills robot \(launchd com\.example\.sample-bills\) failed/);
  // A second click while it is under way sends nothing.
  await rb.fix(LABEL);
  assert.equal(sends.length, 1);
  // The window reloads, then the app restarts: a fresh reader from the same store shows the same state.
  now += 10000;
  const rb2 = make();
  lane.status = "working"; lane.since = now - 5000;
  assert.equal((await rb2.list()).robots[0].fix.text, "C is fixing…");
  assert.equal(s.store.data.robotFixes[LABEL].phase, "working");
  assert.equal(s.store.data.robotFixes[LABEL].lane, "C");
  // C finishes and goes idle.
  now += 10 * MIN; lane.status = "unread"; lane.since = now - MIN;
  const done = (await rb2.list()).robots[0].fix;
  assert.equal(done.busy, false);
  assert.match(done.text, /^C finished /);
});

test("main: held while C waits on a prompt, sent when free", async (t) => {
  const s = setup(t);
  let now = Date.parse("2026-11-05T22:10:00-06:00");
  const lane = { status: "needs", since: now - MIN }, sends = [];
  const lanes = { send: async (k, text) => { sends.push(text); return lane.status === "needs" ? { ok: false, error: "Waiting on your answer to a prompt. Nothing was sent." } : { ok: true }; },
    lane: () => ({ ...lane }), items: () => [] };
  const rb = createRobots({ dir: s.agents, catalog: { prefix: "com.example.", ownerKey: "web/scripts/{label}.plist", runDir: s.runDir }, owners: OWNERS, uid: 501, exec: s.exec, now: () => now, store: s.store, ownersFile: s.ownersFile, lanes });
  await rb.list();
  const r = await rb.fix(LABEL);
  assert.equal(r.fix.text, "C is busy: sent when free");
  now += F.RETRY_MS; await rb.list();
  assert.equal(sends.length, 1, "not while the prompt is open");
  lane.status = "read"; now += 6000; // past main's 5 s re-read floor
  await rb.list();
  await new Promise((res) => setImmediate(res));
  assert.equal(sends.length, 2);
  assert.equal(s.store.data.robotFixes[LABEL].phase, "sent");
});

test("main: a run file newer than launchd's last run clears Failed; an older one does not", async (t) => {
  const s = setup(t);
  const now = Date.parse("2026-11-05T22:10:00-06:00");
  const mk = () => createRobots({ dir: s.agents, catalog: { prefix: "com.example.", ownerKey: "web/scripts/{label}.plist", runDir: s.runDir }, owners: OWNERS, uid: 501, exec: s.exec, now: () => now, ownersFile: s.ownersFile });
  fs.writeFileSync(path.join(s.runDir, LABEL + ".json"), file({}));
  let b = (await mk().list()).robots[0];
  assert.equal(b.health, "ok");
  assert.equal(b.line, "Fixed since: last run ok Tue 7:20 AM");
  assert.equal(b.ask, null, "healthy: nothing to fix");
  fs.writeFileSync(path.join(s.runDir, LABEL + ".json"), file({ at: "2026-11-01T13:20:00Z" })); // before launchd's Monday run
  b = (await mk().list()).robots[0];
  assert.equal(b.health, "failed");
  fs.writeFileSync(path.join(s.runDir, LABEL + ".json"), file({ label: "com.example.someone-else" }));
  assert.equal((await mk().list()).robots[0].health, "failed", "a label mismatch is ignored");
});

test("a fix its lane finished takes the robot off Needs a look until its next run (the user 12:06 AM CST 2026-11-27)", () => {
  const working = F.step(sentFix(), { lane: { status: "working", since: T0 + 1500 }, seen: true }, T0 + 2000);
  const fin = F.step(working, { lane: { status: "read", since: T0 + HOUR } }, T0 + HOUR + 1000);
  assert.equal(fin.outcome.kind, "idle");
  const failed = { health: "failed", lastRun: T0 - HOUR, schedule: "Daily 4:45 PM" };
  assert.equal(F.awaiting(fin, failed), true);
  assert.equal(F.awaiting(fin, { ...failed, health: "stale" }), true);
  assert.equal(F.awaiting(fin, { ...failed, lastRun: T0 + 30 * MIN }), true, "a hand run during the fix is not the next run");
  assert.equal(F.awaiting(fin, { ...failed, lastRun: T0 + 2 * HOUR }), false, "it ran again and still failed: back to Needs a look");
  assert.equal(F.awaiting(fin, { ...failed, health: "notloaded" }), false);
  assert.equal(F.awaiting(F.step(sentFix(), {}, T0 + F.TIMEOUT_MS), failed), false, "no word from the lane is not a fix");
  assert.equal(F.awaiting(working, failed), false, "still fixing");
  const row = { ...failed, ...F.waitingRow(fin, failed, "C", () => "11:00 PM") };
  assert.equal(row.health, "waiting");
  assert.equal(row.note, "Fixed by C 11:00 PM · waits for next run");
  assert.equal(R.groupOf("waiting"), "tested");
  assert.equal(R.rowLine(row, T0), row.note);
  const s = R.summary([row]);
  assert.equal(s.problems, 0); assert.equal(s.alert, false); assert.equal(s.shown.length, 0, "not in the sidebar");
  assert.equal(F.expired(fin, fin.doneAt + F.KEEP_MS, failed), false, "kept while the robot waits");
  assert.equal(F.expired(fin, fin.doneAt + F.KEEP_MS, { ...failed, lastRun: T0 + 20 * HOUR }), true);
  assert.equal(F.expired(fin, fin.doneAt + F.WAIT_MAX, failed), true);
});
