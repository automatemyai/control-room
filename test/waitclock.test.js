"use strict";
// The flush-delayed clock (waitclock.js) and FlushWatch's feed of it. This app sends no text messages: nothing here
// can spawn or send.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { WaitClock } = require("../src/addons/flush/waitclock");
const { FlushWatch } = require("../src/addons/flush/main");
const { createTrack } = require("../src/addons/flush/lib");
const { stuckKeys, WAIT_MS } = require("../src/lib/alerts");

function rig(saved) {
  let t = 1_000_000;
  const saves = [];
  const c = new WaitClock({ now: () => t, saved, save: (v) => saves.push(v) });
  return { c, saves, at: (ms) => { t = ms; }, now: () => t };
}

test("an episode starts when a flush lane enters needs-you and ends when it leaves; saved each change", () => {
  const r = rig();
  assert.equal(r.c.tick({ A: true }), true);
  assert.deepEqual(r.c.episodes, { A: { start: 1_000_000 } });
  r.at(r.now() + 5000);
  assert.equal(r.c.tick({ A: true }), false, "still the same episode");
  assert.deepEqual(stuckKeys(r.c.episodes, r.c.clickAt, 1_000_000 + WAIT_MS), ["A"]);
  r.c.tick({});
  assert.deepEqual(r.c.episodes, {});
  assert.deepEqual(r.saves, [{ A: { start: 1_000_000 } }, {}]);
});

test("his click restarts the wait; a restart keeps a saved episode's start (old fields dropped)", () => {
  const r = rig({ A: { start: 5, sent: 9 }, B: null, C: { start: "x" } });
  assert.deepEqual(r.c.episodes, { A: { start: 5 } });
  r.c.click(100); r.c.click(50);
  assert.equal(r.c.clickAt, 100, "the latest click wins");
  assert.deepEqual(stuckKeys(r.c.episodes, r.c.clickAt, 100 + WAIT_MS - 1), []);
});

test("FlushWatch runs the clock only for a lane IN THIS FLUSH while the flush runs; the view carries no send time", () => {
  const ticks = [];
  const clock = { tick: (n) => ticks.push(Object.keys(n).sort()) };
  const now = Date.parse("2026-11-04T23:20:00Z");
  const records = { A: { status: "needs" }, C: { status: "needs" }, D: { status: "needs" } };
  const w = new FlushWatch({ exec: async () => "", clock, records, isRunning: () => true, now: () => now });
  const told = (kind) => { const t = createTrack(); t.msgs.push({ n: 1200, kind, at: now - 60000 }); return t; };
  w.tracks = { A: told("full"), D: told("notes"), C: createTrack() };
  assert.equal(w.update(), true);
  assert.deepEqual(ticks.at(-1), ["A"], "D is notes only, C is not in it");
  assert.deepEqual(w.view().lanes.A, { group: "flush", stage: "Needs you", tone: "needs" });
  assert.equal(w.update(), false, "unchanged view: no push");
});
