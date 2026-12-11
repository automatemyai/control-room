"use strict";
// Settings › Quit and restart's file for the lanes watchdog (src/main/lanepower.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const L = require("../src/main/lanepower");

const at = () => new Date("2026-12-09T00:10:00.000Z");

test("writes both choices with the time, mode 600, by temp file and rename", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lanepower-")), file = path.join(dir, "sub", "lane-power.json");
  assert.equal(L.writeLanePower(file, { lanesWhenQuit: "stop", theme: "x" }, { now: at }), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), { whenQuit: "stop", afterRestart: "resume", changedAt: "2026-12-09T00:10:00.000Z" });
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(fs.existsSync(file + ".tmp"), false);
});

test("at startup (force false) an untouched Mac keeps no file; a chosen one gets it back", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lanepower-")), file = path.join(dir, "lane-power.json");
  assert.equal(L.writeLanePower(file, { theme: "x" }, { force: false, now: at }), false);
  assert.equal(fs.existsSync(file), false);
  assert.equal(L.writeLanePower(file, { lanesAfterRestart: "wait" }, { force: false, now: at }), true);
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).afterRestart, "wait");
});

test("a write that fails says so and throws nothing", () => {
  const io = { mkdirSync() {}, writeFileSync() { throw new Error("disk"); }, renameSync() {} };
  assert.equal(L.writeLanePower("/nope/lane-power.json", { lanesWhenQuit: "stop" }, { io, now: at }), false);
});

test("Remote Control is mirrored only once chosen: the app's answer and the agents that differ", () => {
  assert.deepEqual(L.KEYS, ["lanesWhenQuit", "lanesAfterRestart", "remoteControl", "remoteControlAgents"]);
  assert.deepEqual(L.lanePowerBody({ lanesWhenQuit: "stop" }, at()), { whenQuit: "stop", afterRestart: "resume", changedAt: "2026-12-09T00:10:00.000Z" }, "never chosen: no key, so a reader keeps its old ways");
  assert.deepEqual(L.lanePowerBody({ remoteControl: "off", remoteControlAgents: { a: "on", b: "x" } }, at()),
    { whenQuit: "keep", afterRestart: "resume", remoteControl: "off", remoteControlAgents: { a: "on" }, changedAt: "2026-12-09T00:10:00.000Z" });
  assert.deepEqual(L.lanePowerBody({ remoteControl: "on", remoteControlAgents: {} }, at()), { whenQuit: "keep", afterRestart: "resume", remoteControl: "on", changedAt: "2026-12-09T00:10:00.000Z" });
  // What the restarter reads back from that file is the same pick.
  const R = require("../src/lib/restarter");
  assert.deepEqual(R.readPower(JSON.stringify(L.lanePowerBody({ remoteControl: "off", remoteControlAgents: { a: "on" } }, at()))).rc, { app: "off", by: { a: "on" } });
});
