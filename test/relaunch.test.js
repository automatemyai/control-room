"use strict";
// The Update's relaunch on main's side (SPEC "Updates"): src/main/relaunch.js as main.js wires it, alone and behind
// updates.js apply. A fake Electron app and a fake spawn only: nothing relaunches, exits or is killed here.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const St = require("../src/lib/stamp");
const { createUpdates } = require("../src/main/updates");
const { createRelaunch, relaunchArgs, backstopScript } = require("../src/main/relaunch");

// Every call the relaunch makes, in order, as one log.
function fakeElectron(log) {
  const app = { relaunch: (o) => log.push(["relaunch", o.args]), exit: (code) => log.push(["exit", code]) };
  const spawn = (cmd, args, opts) => { log.push(["spawn", cmd, args, opts]); return { unref: () => log.push(["unref"]) }; };
  return { app, spawn };
}

test("the next app's arguments carry --cr-updated exactly once, after one relaunch or many", () => {
  assert.deepEqual(relaunchArgs(["/Applications/Control Room.app/Contents/MacOS/Control Room"]), ["--cr-updated"]);
  assert.deepEqual(relaunchArgs(["electron", ".", "--cr-updated", "--inspect", "--cr-updated"]), [".", "--inspect", "--cr-updated"]);
  let argv = ["electron", "."];
  for (let i = 0; i < 3; i++) argv = ["electron", ...relaunchArgs(argv)];
  assert.deepEqual(argv, ["electron", ".", "--cr-updated"]);
  assert.deepEqual(relaunchArgs(["electron", "--cr-updated=1"]), ["--cr-updated=1", "--cr-updated"], "only the exact flag is dropped");
  assert.deepEqual(relaunchArgs(["electron", "--cr-move-from=/tmp/Switchboard.app", "--inspect"]), ["--inspect", "--cr-updated"], "the move's rehearsal flag is for one start only");
});

test("order: save, relaunch, the detached 8 s kill -9 backstop for THIS pid, and only then exit(0)", () => {
  const log = [], { app, spawn } = fakeElectron(log);
  const relaunchApp = createRelaunch({ app, spawn, pid: 4242, argv: () => ["electron", ".", "--cr-updated"], save: () => log.push(["save"]) });
  relaunchApp();
  assert.deepEqual(log.map((x) => x[0]), ["save", "relaunch", "spawn", "unref", "exit"]);
  assert.deepEqual(log[1], ["relaunch", [".", "--cr-updated"]]);
  assert.deepEqual(log[2], ["spawn", "/bin/sh", ["-c", "sleep 8; kill -9 4242 2>/dev/null"], { detached: true, stdio: "ignore" }]);
  assert.deepEqual(log[4], ["exit", 0]);
  assert.equal(backstopScript("1; rm -rf ~"), "sleep 8; kill -9 NaN 2>/dev/null", "never anything but a number reaches the shell");
});

test("main.js's save: the recap, the store and the phone server, each only when it exists", () => {
  // The same closure main.js passes (chat, store and phone are null until the app is ready).
  const log = [], { app, spawn } = fakeElectron(log);
  let chat = null, store = null, phone = null;
  const relaunchApp = createRelaunch({ app, spawn, pid: 1, argv: () => ["e"],
    save: () => { if (chat) chat.flush(); if (store) store.flush(); if (phone) phone.close(); } });
  relaunchApp();
  assert.deepEqual(log.map((x) => x[0]), ["relaunch", "spawn", "unref", "exit"], "nothing made yet: nothing to save, still exits");
  log.length = 0;
  chat = { flush: () => log.push(["chat"]) }; store = { flush: () => log.push(["store"]) }; phone = { close: () => log.push(["phone"]) };
  relaunchApp();
  assert.deepEqual(log.map((x) => x[0]), ["chat", "store", "phone", "relaunch", "spawn", "unref", "exit"]);
});

// ---------- behind updates.js apply ----------

const FILES = { "main/main.js": "m1", "lib/state.js": "s1", "renderer/app.js": "a1", "phone/phone.js": "f1", "package.json": "k1" };
const stamp = (over = {}) => St.makeStamp({ ...FILES, ...over }, 1);
function fakeTimers() {
  const q = [];
  let now = 0;
  return { now: () => now, setTimeout: (fn, ms) => { q.push({ fn, at: now + ms }); return q.length; }, clearTimeout: () => {},
    run(until = Infinity) { for (;;) { q.sort((x, y) => x.at - y.at); if (!q.length || q[0].at > until) break; const x = q.shift(); now = x.at; x.fn(); } if (until !== Infinity) now = until; } };
}
function wired(t, over) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-relaunch-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "build.json"), JSON.stringify(stamp()));
  const log = [], timers = fakeTimers(), { app, spawn } = fakeElectron(log), handoff = path.join(dir, "handoff.json");
  const relaunch = createRelaunch({ app, spawn, pid: 77, argv: () => ["electron", "."],
    save: () => log.push(["save", fs.existsSync(handoff)]) });
  const u = createUpdates({ appDir: dir, loaded: () => ["main/main.js", "lib/state.js"], settleMs: 0, timers, now: timers.now,
    handoffFile: handoff, relaunch, reloadWindow: () => log.push(["reload"]), onRelaunching: () => log.push(["veil"]) });
  fs.writeFileSync(path.join(dir, "build.json"), JSON.stringify(stamp(over)));
  u.check(); u.check(); // two reads that agree
  return { u, log, timers };
}

test("an Update: the veil first, nothing saved or exited until it is painted and has shown 1.2 s, then the handoff, save, relaunch, backstop, exit", (t) => {
  const { u, log, timers } = wired(t, { "main/main.js": "m2" });
  assert.deepEqual(u.apply(), { ok: true, kind: "relaunch" });
  assert.deepEqual(log, [["veil"]]);
  timers.run(1999);
  assert.deepEqual(log, [["veil"]], "the window has not said it painted: no exit");
  u.shown({ panes: ["A"], focused: "A" });
  timers.run(1999 + 1199);
  assert.deepEqual(log, [["veil"]], "the veil stays up 1.2 s");
  timers.run();
  assert.deepEqual(log.map((x) => x[0]), ["veil", "save", "relaunch", "spawn", "unref", "exit"]);
  assert.equal(log[1][1], true, "the handoff file is on disk before the store is saved and the app exits");
  assert.ok(log.findIndex((x) => x[0] === "spawn") < log.findIndex((x) => x[0] === "exit"), "the backstop is spawned before exit");
  // Single-flight: a second click or the phone's tap joins it; one exit however many asked.
  assert.equal(u.apply().already, true);
  u.shown(); timers.run();
  assert.equal(log.filter((x) => x[0] === "exit").length, 1);
});

test("what an install offers on main's side: any change (main, lib main loaded, or page code only) relaunches; nothing new does nothing", (t) => {
  for (const over of [{ "main/main.js": "m2" }, { "lib/state.js": "s2" }, { "renderer/app.js": "a2" }, { "phone/phone.js": "f2" }]) {
    const { u, log, timers } = wired(t, over);
    assert.equal(u.view().kind, "relaunch", JSON.stringify(over));
    u.apply(); timers.run();
    assert.deepEqual(log.map((x) => x[0]), ["veil", "save", "relaunch", "spawn", "unref", "exit"], JSON.stringify(over));
    assert.ok(!log.some((x) => x[0] === "reload"), "main never reloads the window in place (new page code may need new IPC)");
  }
  const { u, log, timers } = wired(t, {});
  assert.deepEqual(u.apply(), { ok: false, error: "Nothing new to load." });
  timers.run();
  assert.deepEqual(log, []);
});

// ---------- coming back on the old version (an update asked for from a linked Mac) ----------
const { comebackScript, COMEBACK_S } = require("../src/main/relaunch");
const NOTE = "/Users/someone/.control-room/update-comeback.json";

test("comeback: 90 s on, nothing answering on the phone's port puts the kept old app back and opens it; a bad bundle or port makes no script", () => {
  assert.equal(COMEBACK_S, 90);
  const s = comebackScript({ bundle: "/Applications/Control Room.app", port: 4180, note: NOTE });
  // The note AND the kept app: a new app that started deletes the note first, so a .old it is mid-deleting is never moved back.
  assert.equal(s, "sleep 90; if ! /usr/bin/curl -s -m 5 -o /dev/null http://127.0.0.1:4180/; then [ -f '/Users/someone/.control-room/update-comeback.json' ] && [ -d '/Applications/Control Room.app.old' ] || exit 0; " +
    "/usr/bin/pkill -9 -f '^/Applications/Control Room\\.app/Contents/MacOS/'; rm -rf '/Applications/Control Room.app.failed'; " +
    "mv '/Applications/Control Room.app' '/Applications/Control Room.app.failed' && mv '/Applications/Control Room.app.old' '/Applications/Control Room.app' && /usr/bin/open '/Applications/Control Room.app'; fi");
  assert.match(comebackScript({ bundle: "/Applications/Control Room.app", port: 4180, note: NOTE, hidden: true }), /\/usr\/bin\/open -g -j '\/Applications\/Control Room\.app'; fi$/, "a Mac with no window: opened hidden");
  assert.match(comebackScript({ bundle: "/Users/someone/It's (mine).app", port: 4180, note: NOTE }), /mv '\/Users\/someone\/It'\\''s \(mine\)\.app' /, "a quote in the path stays inside its quotes");
  assert.match(comebackScript({ bundle: "/Users/someone/It's (mine).app", port: 4180, note: NOTE }), /pkill -9 -f '\^\/Users\/someone\/It'\\''s \\\(mine\\\)\\\.app\/Contents\/MacOS\/'/);
  for (const bad of [{ bundle: "Control Room.app", port: 4180 }, { bundle: "/Applications/Control Room", port: 4180 }, { bundle: "/Applications/a\nb.app", port: 4180 }, { bundle: null, port: 4180 },
    { bundle: "/Applications/Control Room.app", port: "4180; rm -rf ~" }, { bundle: "/Applications/Control Room.app", port: 0 }, { bundle: "/Applications/Control Room.app", port: 70000 }, { bundle: "/Applications/Control Room.app" }])
    assert.equal(comebackScript({ note: NOTE, ...bad }), "", JSON.stringify(bad));
  for (const note of [undefined, null, "", "update-comeback.json", "/Users/someone/a\nb.json", 5])
    assert.equal(comebackScript({ bundle: "/Applications/Control Room.app", port: 4180, note }), "", "no note to gate on: no script (" + JSON.stringify(note) + ")");
  assert.match(comebackScript({ bundle: "/Applications/Control Room.app", port: 4180, note: "/tmp/it's/n.json" }), /\[ -f '\/tmp\/it'\\''s\/n\.json' \] && /, "a quote in the note's path stays inside its quotes");
});

test("comeback: its shell is spawned detached before the exit only when the update left one; a throwing or empty answer changes nothing", () => {
  const run = (comeback) => { const log = [], { app, spawn } = fakeElectron(log); createRelaunch({ app, spawn, pid: 4242, argv: () => ["electron", "."], save: () => log.push(["save"]), ...(comeback ? { comeback } : {}) })(); return log; };
  const plain = ["save", "relaunch", "spawn", "unref", "exit"];
  assert.deepEqual(run().map((x) => x[0]), plain);
  assert.deepEqual(run(() => null).map((x) => x[0]), plain);
  assert.deepEqual(run(() => { throw new Error("boom"); }).map((x) => x[0]), plain);
  assert.deepEqual(run(() => ({ bundle: "relative.app", port: 4180, note: NOTE })).map((x) => x[0]), plain);
  assert.deepEqual(run(() => ({ bundle: "/Applications/Control Room.app", port: 4180 })).map((x) => x[0]), plain, "no note: no comeback shell");
  const log = run(() => ({ bundle: "/Applications/Control Room.app", port: 4180, note: NOTE, hidden: false }));
  assert.deepEqual(log.map((x) => x[0]), ["save", "relaunch", "spawn", "unref", "spawn", "unref", "exit"]);
  assert.deepEqual(log[4], ["spawn", "/bin/sh", ["-c", comebackScript({ bundle: "/Applications/Control Room.app", port: 4180, note: NOTE })], { detached: true, stdio: "ignore" }]);
  const main = fs.readFileSync(path.join(__dirname, "..", "src", "main", "main.js"), "utf8");
  assert.match(main, /comeback: \(\) => \{ const c = updates && updates\.comeback\(\); return c \? \{ \.\.\.c, port: require\("\.\/phone\/server"\)\.PORT, hidden: DEVICE_ONLY \} : null; \},/);
  assert.match(main, /update: \(\) => updates\.remote\(\), updateStatus: \(\) => updates\.status\(\), version: \(updates\.view\(\) \|\| \{\}\)\.version \|\| "",/);
});
