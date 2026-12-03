"use strict";
// A leftover Control Room from before the display server restarted (SPEC "Deep links" › Leftover copy):
// src/main/stalelock.js. Fake ps text and a fake kill only: nothing is signalled here.
const test = require("node:test");
const assert = require("node:assert/strict");
const { parseRow, isMain, staleHolders, clearStaleHolders, WINDOW_SERVER } = require("../src/main/stalelock");

const EXE = "/Applications/Control Room.app/Contents/MacOS/Electron";
const row = (pid, when, args) => `${String(pid).padStart(5)} ${when}     ${args}`;
const WS = row(82998, "Wed Nov 18 13:29:21 2026", WINDOW_SERVER + " -daemon");
// The morning of 2026-11-19 as ps printed it: the copy from 11-14, its helper, its Node child, and the new launch.
const MORNING = [
  WS,
  row(81898, "Sat Nov 14 22:39:18 2026", EXE + " --cr-updated"),
  row(81926, "Sat Nov 14 22:39:19 2026", "/Applications/Control Room.app/Contents/Frameworks/Electron Helper.app/Contents/MacOS/Electron Helper --type=gpu-process"),
  row(87585, "Fri Nov 13 15:33:00 2026", EXE + " /Applications/Control Room.app/Contents/Resources/app/src/addons/mail/mail-pipe.mjs /Users/x/Library/Application Support/Control Room"),
  row(52745, "Thu Nov 19 08:15:08 2026", EXE),
].join("\n");

test("a ps row gives its pid, start time and arguments; a one-digit day and junk lines are handled", () => {
  const r = parseRow(row(619, "Mon Nov  2 08:05:09 2026", "/sbin/thing --x"));
  assert.equal(r.pid, 619);
  assert.equal(r.args, "/sbin/thing --x");
  assert.equal(new Date(r.started).getDate(), 2);
  assert.equal(new Date(r.started).getHours(), 8);
  assert.equal(parseRow(""), null);
  assert.equal(parseRow("  PID STARTED COMMAND"), null);
});

test("only the app's own executable with switches or a link is a main copy", () => {
  assert.equal(isMain(EXE, EXE), true);
  assert.equal(isMain(EXE + " --cr-updated", EXE), true);
  assert.equal(isMain(EXE + " controlroom://inbox", EXE), true);
  assert.equal(isMain(EXE + " --type=renderer --lang=en-US", EXE), false);
  assert.equal(isMain(EXE + " /Applications/Control Room.app/Contents/Resources/app/src/addons/mail/mail-pipe.mjs /Users/x", EXE), false);
  assert.equal(isMain(EXE + " Helper --type=gpu-process", EXE), false);
  assert.equal(isMain("/Applications/Mail.app/Contents/MacOS/Mail", EXE), false);
});

test("the copy older than WindowServer is stale; helpers, the Node child and this launch are not", () => {
  assert.deepEqual(staleHolders({ psText: MORNING, exe: EXE, selfPid: 52745 }), [81898]);
});

test("a copy started after WindowServer is healthy and is never listed", () => {
  const ps = [WS, row(700, "Thu Nov 19 08:15:08 2026", EXE), row(701, "Thu Nov 19 08:16:00 2026", EXE)].join("\n");
  assert.deepEqual(staleHolders({ psText: ps, exe: EXE, selfPid: 701 }), []);
});

test("no WindowServer row means unknown, so nothing is listed", () => {
  const ps = row(81898, "Sat Nov 14 22:39:18 2026", EXE);
  assert.deepEqual(staleHolders({ psText: ps, exe: EXE, selfPid: 1 }), []);
  assert.deepEqual(staleHolders({ psText: "", exe: EXE, selfPid: 1 }), []);
});

function fakes(psText, { diesOn = "SIGTERM" } = {}) {
  const log = [];
  const live = new Set([81898]);
  return {
    log,
    deps: {
      exec: (cmd, args) => { log.push(["exec", cmd, args.join(" ")]); return psText; },
      kill: (pid, sig) => { log.push(["kill", pid, sig]); if (sig === diesOn) live.delete(pid); },
      alive: (pid) => live.has(pid),
      sleep: (ms) => log.push(["sleep", ms]),
      exe: EXE, selfPid: 52745,
    },
  };
}

test("the stale copy gets TERM, only it, and the launch may go on", () => {
  const { log, deps } = fakes(MORNING);
  assert.equal(clearStaleHolders(deps), true);
  assert.deepEqual(log.filter((l) => l[0] === "kill"), [["kill", 81898, "SIGTERM"]]);
});

test("a copy that ignores TERM gets KILL after the wait", () => {
  const { log, deps } = fakes(MORNING, { diesOn: "SIGKILL" });
  assert.equal(clearStaleHolders(deps), true);
  assert.deepEqual(log.filter((l) => l[0] === "kill"), [["kill", 81898, "SIGTERM"], ["kill", 81898, "SIGKILL"]]);
  assert.equal(log.filter((l) => l[0] === "sleep").length, 50);
});

test("a copy that survives both leaves the answer false", () => {
  const { deps } = fakes(MORNING, { diesOn: "never" });
  assert.equal(clearStaleHolders(deps), false);
});

test("a healthy holder is never signalled, and a failing ps changes nothing", () => {
  const healthy = fakes([WS, row(81898, "Thu Nov 19 08:00:00 2026", EXE)].join("\n"));
  assert.equal(clearStaleHolders(healthy.deps), false);
  assert.deepEqual(healthy.log.filter((l) => l[0] === "kill"), []);
  const broken = fakes(MORNING);
  broken.deps.exec = () => { throw new Error("ps failed"); };
  assert.equal(clearStaleHolders(broken.deps), false);
  assert.deepEqual(broken.log.filter((l) => l[0] === "kill"), []);
});
