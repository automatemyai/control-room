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
