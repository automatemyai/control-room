"use strict";
// Robots (SPEC "Robots"): names, schedule words, launchctl parsing, health rules, and main's reader against a throwaway
// LaunchAgents folder with a fake launchctl (nothing real is listed, loaded or read).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const R = require("../src/addons/robots/lib");
const { createRobots } = require("../src/addons/robots/main");

const MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;
// A made-up catalog (config `robots`), shaped like the user's.
const CAT = { prefix: "com.example.", ownerKey: "web/scripts/{label}.plist",
  names: { "agent-watchdog": "Lane watchdog", "lanes-start": "Lane startup" },
  words: { hvac: "HVAC", hoa: "HOA", tourly: "TourLy" },
  purposes: { "hvac-nightly": "Downloads the HVAC and Northwind bills each night and files them." },
  runLogs: { "tourly-box-code": ["box-code"], "homedepot-daily": ["homedepot"], "nightly": ["nightly"] } };
R.setCatalog(CAT);
const ROSTER_KEYS = require("./fixtures/roster").AGENTS.map((a) => a.key);
R.setOwners({ keys: ROSTER_KEYS, keeper: "H" });

test("names come from the label, with a few clearer ones", () => {
  assert.equal(R.nameOf("com.example.hvac-nightly"), "HVAC nightly");
  assert.equal(R.nameOf("com.example.agent-watchdog"), "Lane watchdog");
  assert.equal(R.nameOf("com.example.lanes-start"), "Lane startup");
  assert.equal(R.nameOf("com.example.tourly-box-code"), "TourLy box code");
  assert.equal(R.nameOf("com.example.thread-session-launcher"), "Thread session launcher");
  assert.equal(R.nameOf("com.example.some-com-thing"), "Some.com thing");
});

test("schedules read as plain Central words", () => {
  const w = (p) => R.scheduleOf(p).words;
  assert.equal(w({ StartCalendarInterval: { Hour: 6, Minute: 0 } }), "Daily 6:00 AM");
  assert.equal(w({ StartCalendarInterval: { Hour: 16, Minute: 45 }, RunAtLoad: true }), "Daily 4:45 PM");
  assert.equal(w({ StartCalendarInterval: { Hour: 0, Minute: 5 } }), "Daily 12:05 AM");
  assert.equal(w({ StartInterval: 900 }), "Every 15 min");
  assert.equal(w({ StartInterval: 15 }), "Every 15 sec");
  assert.equal(w({ StartInterval: 60 }), "Every minute");
  assert.equal(w({ StartInterval: 3600 }), "Every hour");
  assert.equal(w({ StartCalendarInterval: [{ Weekday: 1, Hour: 3, Minute: 30 }] }), "Mon 3:30 AM");
  assert.equal(w({ StartCalendarInterval: { Weekday: 7, Hour: 9, Minute: 0 } }), "Sun 9:00 AM");
  assert.equal(w({ StartCalendarInterval: { Minute: 45 } }), "Hourly at :45");
  assert.equal(w({ StartCalendarInterval: [{ Day: 2, Hour: 9, Minute: 35 }] }), "Monthly on the 2nd 9:35 AM");
  assert.equal(w({ StartCalendarInterval: [7, 8, 9, 10].map((Hour) => ({ Hour, Minute: 20 })) }), "Daily 7:20 AM–10:20 AM, every hour");
  assert.equal(w({ StartCalendarInterval: [8, 10, 12].map((Hour) => ({ Hour, Minute: 50 })) }), "Daily 8:50 AM–12:50 PM, every 2 hours");
  assert.equal(w({ StartCalendarInterval: [1, 5, 6, 20].map((Hour) => ({ Hour, Minute: 0 })) }), "Daily 1:00 AM, 5:00 AM, 6:00 AM +1 more");
  assert.equal(w({ KeepAlive: true, RunAtLoad: true }), "Always on (restarts if it stops)");
  assert.equal(w({ KeepAlive: { SuccessfulExit: false } }), "Always on (restarts if it stops)");
  assert.equal(w({ RunAtLoad: true }), "At login");
});

test("entries that share a time say it once; different times stay listed", () => {
  const w = (cal) => R.scheduleOf({ StartCalendarInterval: cal }).words;
  assert.equal(w([{ Day: 2, Hour: 9, Minute: 35 }, { Weekday: 1, Hour: 9, Minute: 35 }]), "The 2nd of each month and Mondays · 9:35 AM");
  assert.equal(w([5, 1, 3].map((Weekday) => ({ Weekday, Hour: 9, Minute: 35 }))), "Mon, Wed, Fri · 9:35 AM");
  assert.equal(w([{ Weekday: 0, Hour: 9, Minute: 35 }, { Weekday: 6, Hour: 9, Minute: 35 }]), "Sat, Sun · 9:35 AM", "Sunday last");
  assert.equal(w([{ Day: 16, Hour: 8, Minute: 0 }, { Day: 1, Hour: 8, Minute: 0 }]), "The 1st and 16th of each month · 8:00 AM");
  assert.equal(w([{ Day: 2, Hour: 9, Minute: 35 }, { Weekday: 1, Hour: 9, Minute: 35 }, { Weekday: 5, Hour: 9, Minute: 35 }]),
    "The 2nd of each month, Mondays and Fridays · 9:35 AM");
  assert.equal(w([{ Weekday: 1, Hour: 9, Minute: 35 }, { Weekday: 3, Hour: 17, Minute: 0 }]), "Mon 9:35 AM and Wed 5:00 PM");
  assert.equal(w([{ Weekday: 1, Hour: 9, Minute: 35 }, { Weekday: 3, Hour: 9, Minute: 35 }, { Weekday: 5, Hour: 17, Minute: 0 }]),
    "Mon, Wed · 9:35 AM and Fri 5:00 PM");
  assert.equal(w([{ Weekday: 1, Hour: 9, Minute: 35 }, { Weekday: 1, Hour: 9, Minute: 35 }]), "Mon 9:35 AM", "a repeated entry is one");
});

test("how long a quiet spell may last: 2× an interval (10 min at least), 26 h for daily, a week and 2 h for weekly", () => {
  const s = (p) => R.scheduleOf(p).staleMs;
  assert.equal(s({ StartInterval: 3600 }), 2 * HOUR);
  assert.equal(s({ StartInterval: 60 }), 10 * MIN);
  assert.equal(s({ StartCalendarInterval: { Hour: 3, Minute: 20 } }), 26 * HOUR);
  assert.equal(s({ StartCalendarInterval: [{ Hour: 7, Minute: 20 }, { Hour: 19, Minute: 20 }] }), 26 * HOUR);
  assert.equal(s({ StartCalendarInterval: { Minute: 45 } }), 2 * HOUR);
  assert.equal(s({ StartCalendarInterval: { Weekday: 1, Hour: 9, Minute: 55 } }), 7 * DAY + 2 * HOUR);
  assert.equal(s({ StartCalendarInterval: [{ Day: 2, Hour: 9, Minute: 35 }, { Weekday: 1, Hour: 9, Minute: 35 }] }), 7 * DAY + 2 * HOUR,
    "monthly + weekly goes stale on the weekly beat, not the monthly");
  assert.equal(s({ KeepAlive: true }), null);
  assert.equal(s({ RunAtLoad: true }), null);
});

test("a plist becomes a model with no arguments, env or other labels", () => {
  const m = R.plistModel({ Label: "com.example.hvac-nightly", ProgramArguments: ["/bin/zsh", "-lc", "SECRET=1 run"],
    EnvironmentVariables: { TOKEN: "x" }, StartCalendarInterval: { Hour: 3, Minute: 20 }, StandardOutPath: "/l/o.log", StandardErrorPath: "/l/e.log" });
  assert.deepEqual(Object.keys(m).sort(), ["disabled", "label", "logs", "name", "schedule"]);
  assert.equal(m.name, "HVAC nightly");
  assert.deepEqual(m.logs, ["/l/o.log", "/l/e.log"]);
  assert.ok(!JSON.stringify(m).includes("SECRET") && !JSON.stringify(m).includes("TOKEN"));
  assert.equal(R.plistModel({ Label: "com.apple.thing" }), null);
  assert.equal(R.plistModel(null), null);
});

test("run logs are matched by the robot's own prefix in a shared folder", () => {
  const box = R.runLogMatcher("com.example.tourly-box-code");
  assert.ok(box("box-code-2026-11-05.log"));
  assert.ok(!box("lockbox-assign-2026-11-05.log"));
  assert.ok(!box("box-code-launchd.out.log"));
  const hd = R.runLogMatcher("com.example.homedepot-daily");
  assert.ok(hd("homedepot-2026-11-04.log") && !hd("homedepot-import-2026-11-04.log"));
  const own = R.runLogMatcher("com.example.hoa-payments");
  assert.ok(own("hoa-payments-2026-11-05.log"));
});

test("launchctl print and list are read for state, pid, runs and the last exit only", () => {
  const p = R.parsePrint("gui/501/com.example.x = {\n\tactive count = 0\n\tstate = not running\n\tenvironment = {\n\t\tPATH => /usr/bin\n\t}\n\truns = 10\n\tlast exit code = 1: Operation not permitted\n}\n");
  assert.deepEqual(p, { state: "not running", pid: null, runs: 10, lastExit: 1, signal: null });
  const q = R.parsePrint("\tstate = running\n\truns = 3\n\tpid = 77079\n\tlast terminating signal = Terminated: 15\n\tlast exit code = (never exited)\n");
  assert.deepEqual(q, { state: "running", pid: 77079, runs: 3, lastExit: null, signal: 15 });
  const l = R.parseList("PID\tStatus\tLabel\n-\t0\tcom.example.a\n77079\t-15\tcom.example.b\n-\t1\tcom.example.c\n123\t0\tcom.apple.x\n");
  assert.deepEqual([...l.keys()], ["com.example.a", "com.example.b", "com.example.c"]);
  assert.deepEqual(l.get("com.example.b"), { pid: 77079, status: -15 });
});

test("health: not loaded, running, failed, stale, ok", () => {
  const now = Date.parse("2026-11-05T16:00:00Z");
  const daily = R.scheduleOf({ StartCalendarInterval: { Hour: 3, Minute: 20 } });
  const minute = R.scheduleOf({ StartInterval: 60 });
  const always = R.scheduleOf({ KeepAlive: true });
  const h = (r) => R.healthOf({ loaded: true, running: false, exit: 0, lastRun: now - HOUR, since: now - 30 * DAY, ...r }, now).health;
  assert.equal(h({ schedule: daily, loaded: false }), "notloaded");
  assert.equal(h({ schedule: daily, running: true, exit: 1 }), "running");
  assert.equal(h({ schedule: always }), "failed");
  assert.equal(h({ schedule: always, running: true, exit: -15 }), "running");
  assert.equal(h({ schedule: daily, exit: 1 }), "failed");
  assert.equal(h({ schedule: daily, exit: -9 }), "failed");
  assert.equal(h({ schedule: daily, lastRun: now - 27 * HOUR }), "stale");
  assert.equal(h({ schedule: daily, lastRun: now - 25 * HOUR }), "ok");
  assert.equal(h({ schedule: minute, lastRun: now - 11 * MIN, watchedMs: 2 * MIN }), "stale");
  assert.equal(h({ schedule: minute, lastRun: now - 11 * MIN, watchedMs: 70000 }), "ok", "a quiet interval robot is watched one interval first");
  assert.equal(h({ schedule: minute, lastRun: now - 11 * MIN }), "ok");
  assert.equal(h({ schedule: daily, lastRun: null, since: now - HOUR }), "ok", "new and not due yet");
  assert.equal(h({ schedule: daily, lastRun: null, since: now - 3 * DAY }), "stale", "loaded days ago and never run");
  assert.equal(h({ schedule: R.scheduleOf({ RunAtLoad: true }), lastRun: now - 30 * DAY }), "ok", "a login robot is never stale");
  assert.equal(R.healthOf({ schedule: daily, loaded: true, exit: 2, lastRun: now }, now).why, "Last run ended with code 2");
});

test("problems sort first; the summary counts problems and alerts only on failed or not loaded", () => {
  const list = [{ name: "B", health: "ok" }, { name: "A", health: "stale" }, { name: "C", health: "running" },
    { name: "D", health: "failed" }, { name: "E", health: "notloaded" }];
  assert.deepEqual(R.sortRobots(list).map((r) => r.name), ["D", "E", "A", "C", "B"]);
  const { shown, ...counts } = R.summary(list);
  assert.deepEqual(counts, { total: 5, problems: 3, alert: true });
  assert.deepEqual(shown.map((r) => r.name), list.filter((r) => r.health !== "ok").map((r) => r.name), "the sidebar group: running and needing a look");
  assert.deepEqual(R.summary([{ name: "A", health: "stale" }]), { total: 1, problems: 1, alert: false,
    shown: [{ id: undefined, name: "A", health: "stale", line: "", purpose: "" }] });
  assert.deepEqual(R.summary([{ id: "x", name: "X", health: "failed", line: "7:10 PM · ended with code 1", fix: { busy: true, text: "C is fixing…" } },
    { id: "y", name: "Y", health: "ok" }, { id: "z", name: "Z", health: "tested" }]).shown,
  [{ id: "x", name: "X", health: "failed", line: "C is fixing…", purpose: "" }], "a fix under way shows its words; OK and test-run robots stay out");
});

test("owners: roster keys from the owner file rows; the keeper owns Control Room's rows; no row (or a bad value) means none, never a guess", () => {
  const reg = { "web/scripts/com.example.example-com-bills.plist": "C", "web/scripts/com.example.agent-watchdog.plist": "INTEGRATOR",
    "web/scripts/com.example.tourly-box-code.plist": "G", "web/scripts/com.example.odd.plist": "Z" };
  assert.equal(R.ownerOf("com.example.example-com-bills", reg), "C");
  assert.equal(R.ownerOf("com.example.tourly-box-code", reg), "G");
  assert.equal(R.ownerOf("com.example.agent-watchdog", reg), "Integrator");
  assert.equal(R.ownerOf("com.example.odd", reg), null);
  assert.equal(R.ownerOf("com.example.hvac-nightly", reg), null);
  assert.equal(R.ownerOf("com.example.hvac-nightly"), null);
  assert.equal(R.ownerOf("control-room.selfcheck"), "H");
  assert.equal(R.ownerOf("com.example.odd", { "web/scripts/com.example.odd.plist": "researcher" }), "Researcher", "any roster key, any case");
  R.setOwners({ keys: ROSTER_KEYS });
  try {
    assert.equal(R.ownerOf("control-room.selfcheck"), null, "no keeper: Control Room's own rows have no owner");
    assert.equal(R.ownerOf("com.example.example-com-bills", reg), "C");
    R.setOwners({ keys: ROSTER_KEYS, keeper: "Nobody" });
    assert.equal(R.ownerOf("control-room.signals"), null, "a keeper not in the roster is none");
    R.setOwners(null);
    assert.equal(R.ownerOf("com.example.example-com-bills", reg), null, "no roster: no owners");
  } finally { R.setOwners({ keys: ROSTER_KEYS, keeper: "H" }); }
});

test("the fix ask: plain words, label, log paths, the Central time; none when healthy", () => {
  const base = { id: "com.example.example-com-bills", label: "com.example.example-com-bills", name: "Example.com bills",
    schedule: "The 2nd of each month and Mondays · 9:35 AM", logs: ["/L/out.log", "/L/err.log"], lastRun: Date.parse("2026-11-02T15:35:00Z") };
  const tail = " Please read its log, find the cause, fix it, and tell me what happened.";
  assert.equal(R.fixAsk({ ...base, health: "failed", exit: 1 }),
    "The Example.com bills robot (launchd com.example.example-com-bills) failed: its last run, Mon Nov 2 9:35 AM Central, " +
    "ended with code 1. Its logs: stdout /L/out.log, stderr /L/err.log." + tail);
  assert.match(R.fixAsk({ ...base, health: "failed", exit: -9 }), /its last run, Mon Nov 2 9:35 AM Central, was stopped \(signal 9\)\./);
  assert.match(R.fixAsk({ ...base, health: "failed", exit: null, why: "Should always be on, but it is not running" }),
    /\) failed: should always be on, but it is not running\./);
  assert.match(R.fixAsk({ ...base, health: "notloaded", why: "Its plist is there, but launchd has not loaded it" }),
    /\) is not loaded: its plist is there, but launchd has not loaded it\./);
  assert.match(R.fixAsk({ ...base, health: "stale" }),
    /is stale: it hasn't run when it should have \(schedule: The 2nd of each month and Mondays · 9:35 AM; last run Mon Nov 2 9:35 AM Central\)\./);
  assert.match(R.fixAsk({ ...base, health: "stale", lastRun: null }), /is stale: it has never run/);
  assert.match(R.fixAsk({ ...base, health: "failed", exit: 1, logs: ["/L/both.log", "/L/both.log"] }), /Its log: \/L\/both\.log\./);
  assert.match(R.fixAsk({ ...base, health: "failed", exit: 1, lastRun: null }), /failed: its last run ended with code 1\./);
  assert.equal(R.fixAsk({ ...base, health: "ok" }), "");
  assert.equal(R.fixAsk({ ...base, health: "running" }), "");
  const sc = R.fixAsk({ id: "control-room.selfcheck", name: "Control Room self-check", app: true, health: "stale", schedule: "Mon 3:30 AM", lastRun: null });
  assert.equal(sc, "The Control Room self-check robot (in Control Room, not launchd) is stale: it has never run (schedule: Mon 3:30 AM)." + tail);
});

test("main's reader: an owned robot that failed carries its owner and an ask with its log paths", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cr-robots-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, "com.example.hoa-payments.plist"), "x");
  fs.writeFileSync(path.join(root, "com.example.lanes-start.plist"), "x");
  const plists = {
    "com.example.hoa-payments": { Label: "com.example.hoa-payments", ProgramArguments: ["secret-arg"], StartInterval: 7200,
      StandardOutPath: "/L/hoa.out.log", StandardErrorPath: "/L/hoa.err.log" },
    "com.example.lanes-start": { Label: "com.example.lanes-start", RunAtLoad: true },
  };
  const exec = async (cmd, args) => {
    if (cmd.endsWith("plutil")) return { ok: true, out: JSON.stringify(plists[path.basename(args[4], ".plist")]) };
    if (args[0] === "list") return { ok: true, out: "PID\tStatus\tLabel\n-\t1\tcom.example.hoa-payments\n-\t2\tcom.example.lanes-start\n" };
    return { ok: true, out: "\tstate = not running\n\truns = 1\n\tlast exit code = 1\n" };
  };
  const ownersFile = path.join(root, "owners.json"); // the owners registry: hoa has a row, lanes-start has none
  fs.writeFileSync(ownersFile, JSON.stringify({ "web/scripts/com.example.hoa-payments.plist": "C" }));
  const r = await createRobots({ dir: root, catalog: CAT, uid: 501, exec, ownersFile, selfCheck: () => ({ at: Date.now(), running: false }) }).list();
  const by = Object.fromEntries(r.robots.map((x) => [x.id, x]));
  assert.equal(by["com.example.hoa-payments"].owner, "C");
  assert.match(by["com.example.hoa-payments"].ask, /^The HOA payments robot \(launchd com\.example\.hoa-payments\) failed: .*ended with code 1\. Its logs: stdout \/L\/hoa\.out\.log, stderr \/L\/hoa\.err\.log\./);
  assert.equal(by["com.example.lanes-start"].health, "failed");
  assert.equal(by["com.example.lanes-start"].owner, null, "no owner: no button");
  assert.equal(by["com.example.lanes-start"].ask, null);
  assert.equal(by["com.example.lanes-start"].unregistered, true, "no registry row: Owner unregistered");
  assert.equal(by["com.example.hoa-payments"].unregistered, false);
  assert.equal(by["control-room.selfcheck"].owner, "H");
  assert.equal(by["control-room.selfcheck"].ask, null, "healthy: no ask");
  // A failing self-check reads as a failing robot owned by H, so its cards get "Have H fix it" (ruled 2026-11-12 11:27 AM CST).
  const f = await createRobots({ dir: root, catalog: CAT, uid: 501, exec, ownersFile, selfCheck: () => ({ at: Date.now(), running: false, version: "2.1.322",
    fails: [{ name: "Event shapes", reason: "13125 events; missing or wrong: event ×21" }] }) }).list();
  const sc = f.robots.find((x) => x.id === "control-room.selfcheck");
  assert.equal(sc.health, "failed");
  assert.equal(sc.owner, "H");
  assert.equal(sc.ask, "The Control Room self-check robot (in Control Room, not launchd) failed: after Claude Code 2.1.322, " +
    "1 check needs a look: Event shapes (13125 events; missing or wrong: event ×21). Please read its log, find the cause, fix it, and tell me what happened.");
  assert.ok(!JSON.stringify(r).includes("secret-arg"));
});

// ---------- main's reader, against fakes ----------

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cr-robots-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const agents = path.join(root, "LaunchAgents"), logs = path.join(root, "Logs");
  fs.mkdirSync(agents); fs.mkdirSync(logs);
  const plists = {
    "com.example.nightly": { Label: "com.example.nightly", ProgramArguments: ["/bin/zsh", "-lc", "do it"], StartCalendarInterval: { Hour: 3, Minute: 20 },
      StandardOutPath: path.join(logs, "launchd.out.log") },
    "com.example.watch": { Label: "com.example.watch", StartInterval: 60 },
    "com.example.gone": { Label: "com.example.gone", RunAtLoad: true },
  };
  for (const k of Object.keys(plists)) fs.writeFileSync(path.join(agents, k + ".plist"), "x");
  fs.writeFileSync(path.join(agents, "com.apple.other.plist"), "x");
  fs.writeFileSync(path.join(logs, "launchd.out.log"), "");
  fs.writeFileSync(path.join(logs, "nightly-2026-11-05.log"), "door code 1234"); // content is never read
  const calls = [];
  let runs = 5;
  const exec = async (cmd, args) => {
    calls.push([path.basename(cmd), ...args.slice(0, 2)]);
    if (cmd.endsWith("plutil")) return { ok: true, out: JSON.stringify(plists[path.basename(args[4], ".plist")]) };
    if (args[0] === "list") return { ok: true, out: "PID\tStatus\tLabel\n-\t0\tcom.example.nightly\n-\t0\tcom.example.watch\n" };
    if (args[0] === "print" && /gone/.test(args[1])) return { ok: false, out: "" };
    return { ok: true, out: `\tstate = not running\n\truns = ${/watch/.test(args[1]) ? runs : 1}\n\tlast exit code = 0\n` };
  };
  return { agents, logs, exec, calls, bump: () => { runs++; } };
}

test("main's reader: only com.example.*, launchctl list and print only, never a log opened", async (t) => {
  const s = setup(t);
  const fake = Date.now();
  let now = fake;
  const opened = [];
  const realOpen = fs.promises.open, realRead = fs.promises.readFile;
  fs.promises.open = async (p, ...a) => { opened.push(String(p)); return realOpen(p, ...a); };
  fs.promises.readFile = async (p, ...a) => { opened.push(String(p)); return realRead(p, ...a); };
  t.after(() => { fs.promises.open = realOpen; fs.promises.readFile = realRead; });
  const store = { data: {}, get(k) { return this.data[k]; }, set(k, v) { this.data[k] = v; } };
  const ownersFile = "/nonexistent/doc-owners.json"; // the owner registry is the one file read, and it is no log
  const rb = createRobots({ dir: s.agents, catalog: CAT, uid: 501, exec: s.exec, now: () => now, store, ownersFile, selfCheck: () => ({ at: now - DAY, running: false }) });
  const r = await rb.list();
  assert.deepEqual(r.robots.map((x) => x.id).sort(), ["com.example.gone", "com.example.nightly", "com.example.watch", "control-room.selfcheck"]);
  const by = Object.fromEntries(r.robots.map((x) => [x.id, x]));
  assert.equal(by["com.example.gone"].health, "notloaded");
  assert.equal(r.robots[0].id, "com.example.gone", "problems first");
  assert.equal(by["com.example.nightly"].health, "ok");
  assert.ok(by["com.example.nightly"].lastRun > 0, "the dated run log's mtime");
  assert.equal(by["com.example.watch"].health, "ok", "not watched an interval yet: no stale verdict");
  assert.equal(by["control-room.selfcheck"].schedule, "Mon 3:30 AM, and after a Claude Code update");
  assert.ok(!JSON.stringify(r).includes("do it") && !JSON.stringify(r).includes(s.logs), "no arguments or paths reach a page");
  assert.ok(s.calls.every((c) => c[0] === "plutil" || c[1] === "list" || c[1] === "print"), "launchctl: list and print only");
  assert.deepEqual(opened.filter((p) => p !== ownersFile), [], "no log is opened, only stat and folder listings");
  const { shown, ...counts } = rb.view();
  assert.deepEqual(counts, { total: 4, problems: 1, alert: true });
  assert.deepEqual(shown, [{ id: "com.example.gone", name: "Gone", health: "notloaded", line: "Not loaded", purpose: "" }],
    "the sidebar gets id, name, health, its line and its purpose only: no ask, no log paths");
  // A minute later the watch robot's run counter grew: its last run is seen now even though it logged nothing.
  now += MIN; s.bump();
  const r2 = await rb.refresh(false);
  assert.equal(r2.robots.find((x) => x.id === "com.example.watch").lastRun, now);
  assert.ok(store.data.robotsSeen["com.example.watch"].runs === 6);
  // Within a minute, an unforced refresh returns the same read.
  now += 1000;
  assert.equal(await rb.refresh(false), r2);
});

test("purposes: one plain sentence per robot, keyed by label; an unlisted robot has none", () => {
  assert.equal(R.purposeOf("com.example.hvac-nightly"), "Downloads the HVAC and Northwind bills each night and files them.");
  assert.equal(R.purposeOf("control-room.selfcheck"), R.OWN_PURPOSES["control-room.selfcheck"]);
  assert.equal(R.purposeOf("com.example.not-a-robot"), "");
  assert.equal(R.purposeOf("com.other.hvac-nightly"), "", "another prefix is no robot of ours");
  assert.equal(R.purposeOf(undefined), "");
  // The user's own catalog (config robots): each purpose one brief sentence, and every robot in the owner file has one.
  const CFG = require("../src/main/config"), mine = CFG.robots();
  for (const [id, p] of Object.entries({ ...R.OWN_PURPOSES, ...mine.purposes })) {
    assert.match(p, /^[A-Z].*\.$/, id + ": one sentence");
    assert.ok(p.split(/\s+/).length <= 16, id + ": brief");
  }
  const owners = CFG.absPath(CFG.config(), "robotOwnersFile");
  const reg = owners && mine.prefix && fs.existsSync(owners) ? JSON.parse(fs.readFileSync(owners, "utf8")) : {};
  const [before, after] = (mine.ownerKey || "{label}").split("{label}");
  for (const k of Object.keys(reg)) {
    if (!k.startsWith(before + mine.prefix) || !k.endsWith(after)) continue;
    assert.ok(mine.purposes[k.slice(before.length + mine.prefix.length, k.length - after.length)], k + " has a purpose");
  }
});

test("no catalog: no launchd robot is ours, owners read by bare label", () => {
  R.setCatalog(null);
  try {
    assert.equal(R.plistModel({ Label: "com.example.hvac-nightly", StartInterval: 60 }), null);
    assert.equal(R.parseList("PID\tStatus\tLabel\n-\t0\tcom.example.a\n").size, 0);
    assert.equal(R.nameOf("hvac-nightly"), "Hvac nightly");
    assert.equal(R.ownerOf("x.y", { "x.y": "C" }), "C");
    assert.equal(R.purposeOf("control-room.signals"), R.OWN_PURPOSES["control-room.signals"]);
  } finally { R.setCatalog(CAT); }
});

test("config robots: each part checked, a bad part dropped", () => {
  const { robotsCatalog } = require("../src/main/config");
  assert.deepEqual(robotsCatalog({}), { prefix: "", runDir: "", ownerKey: "", names: {}, words: {}, purposes: {}, runLogs: {} });
  const c = robotsCatalog({ robots: { prefix: "com.x.", runDir: "/r", ownerKey: "s/{label}.plist",
    names: { a: "A one", "bad key!": "x", b: "line\nbreak" }, words: { hvac: "HVAC", Up: "x" },
    purposes: { a: "Does a.", b: 5 }, runLogs: { a: ["a-log"], b: ["../x"], c: [] } } });
  assert.deepEqual(c, { prefix: "com.x.", runDir: "/r", ownerKey: "s/{label}.plist", names: { a: "A one" }, words: { hvac: "HVAC" },
    purposes: { a: "Does a." }, runLogs: { a: ["a-log"] } });
  for (const prefix of ["com.x", ".x.", "com x.", 5]) assert.equal(robotsCatalog({ robots: { prefix } }).prefix, "", String(prefix));
  for (const ownerKey of ["s/x.plist", "{label}/{label}", "../{label}", "a b/{label}"]) assert.equal(robotsCatalog({ robots: { ownerKey } }).ownerKey, "", ownerKey);
  assert.equal(robotsCatalog({ robots: { runDir: "rel/dir" } }).runDir, "");
});

test("the self-check's failing checks become plain rows: cap lines as file and count, paths cut to two parts", () => {
  const home = "~/Developer/Work/Some Project";
  const p = R.selfCheckProblems([
    { name: "Start files within their caps", reason: `${home}/tmp/handoff/b.md is 4,635 characters, cap 4,000; ${home}/docs/context/e.md can't be read` },
    { name: "Event shapes", reason: "2 of 40 lines unread (see /Users/someone/x y/z/log.txt)" },
    { name: "Empty", reason: "" },
  ]);
  assert.deepEqual(p, [
    { name: "Start files within their caps", items: [{ label: "handoff/b.md", value: "4,635 of 4,000" }, { label: "context/e.md", value: "Can't read" }] },
    { name: "Event shapes", items: [{ label: "2 of 40 lines unread (see z/log.txt)", value: "" }] },
    { name: "Empty", items: [] },
  ]);
  assert.deepEqual(R.selfCheckProblems(null), []);
});
