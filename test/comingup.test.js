"use strict";
// "Coming up" words (src/lib/comingup.js, SPEC § Background restarter › Coming up).

const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../src/lib/comingup");

const BOOT = 1_800_000_000, NOW = BOOT * 1000 + 60_000; // a minute after this boot
const st = (o = {}) => ({ boot: BOOT, at: new Date(NOW - 10_000).toISOString(), rows: { a: {} }, stopped: [], starting: {}, wakeDue: {}, ...o });
const of = (o) => C.of({ now: NOW, boot: BOOT, st: st(), power: { afterRestart: "resume" }, row: { key: "a", running: false, pid: 0 }, name: "A", ...o });

test("bootOf reads sysctl's seconds", () => {
  assert.equal(C.bootOf("{ sec = 1800000000, usec = 5 } Tue Dec 15"), 1800000000);
  assert.equal(C.bootOf(""), null);
});

test("nothing to say: no state, a running agent, an agent the restarter never knew", () => {
  assert.equal(of({ st: null }), null);
  assert.equal(of({ row: { key: "a", running: true, pid: 5 } }), null);
  assert.equal(of({ row: { key: "z", running: false } }), null);
});

test("a new boot the restarter has not ticked on: coming for 5 minutes, per afterRestart", () => {
  const old = st({ boot: BOOT - 500 });
  assert.deepEqual(of({ st: old }), { kind: "boot", words: "Starting your agents after the restart…" });
  assert.deepEqual(of({ st: old, power: { afterRestart: "wait" } }), { kind: "boot", words: "Turning on your agents…" });
  assert.equal(of({ st: old, now: BOOT * 1000 + C.BOOT_WAIT_MS + 1 }), null);
  assert.equal(of({ st: old, row: { key: "a", running: true, pid: 9 } }), null);
});

test("a state.json gone stale: the restarter is not ticking, so nothing is coming", () => {
  assert.equal(of({ st: st({ at: new Date(NOW - C.STALE_MS - 1).toISOString(), bootDue: true }) }), null);
});

test("a boot still owed, or stopped on quit: turning on", () => {
  assert.equal(of({ st: st({ bootDue: true }) }).words, "Starting your agents after the restart…");
  assert.deepEqual(of({ st: st({ stopped: ["a"] }) }), { kind: "boot", words: "Turning on your agents…" });
});

test("a launch or restart under way, then too long", () => {
  const s = (x) => st({ starting: { a: { at: NOW - 5000, ...x } } });
  assert.deepEqual(of({ st: s({ do: "launch", pid: 0 }) }), { kind: "starting", words: "Starting…" });
  assert.equal(of({ st: s({ do: "restart", why: "account switch", pid: 7 }), row: { key: "a", running: true, pid: 7 } }).words, "Restarting (account switch)…");
  assert.equal(of({ st: s({ do: "restart", pid: 7 }), row: { key: "a", running: true, pid: 8 } }), null); // its new process is up
  const late = st({ starting: { a: { at: NOW - C.FAIL_MS - 1, do: "launch", pid: 0 } } });
  assert.deepEqual(of({ st: late }), { kind: "failed", words: "A couldn't start: it took too long" });
});

test("up after a reboot with its wake owed: picking up, only near the boot", () => {
  const s = st({ wakeDue: { a: "reboot" } }), up = { key: "a", running: true, pid: 3 };
  assert.deepEqual(of({ st: s, row: up }), { kind: "wake", words: "Picking up where it left off…" });
  const later = BOOT * 1000 + C.WAKE_MS + 1;
  assert.equal(of({ st: { ...s, at: new Date(later - 1000).toISOString() }, row: up, now: later }), null);
  assert.equal(of({ st: st({ wakeDue: { a: "account" } }), row: up }), null);
});
