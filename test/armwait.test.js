"use strict";
// The armed switch's idle minute (src/lib/armwait.js; SPEC "Account switch" › Switch when the flush ends).

const test = require("node:test");
const assert = require("node:assert/strict");
const W = require("../src/lib/armwait");

const idle = (key, o = {}) => ({ key, short: key, status: "idle", box: { found: true, empty: true }, needs: false, bg: 0, sig: "1", ...o });

test("laneWait: idle only with status idle, the box on screen and empty, no needs-you and no background task", () => {
  assert.equal(W.laneWait(idle("A")), "");
  assert.equal(W.laneWait(idle("A", { status: "busy" })), "busy");
  assert.equal(W.laneWait(idle("A", { status: null })), "busy", "an unknown status is not idle");
  assert.equal(W.laneWait(idle("A", { needs: true })), "prompt");
  assert.equal(W.laneWait(idle("A", { box: { found: false, empty: false } })), "prompt", "a dialog or menu hides the box");
  assert.equal(W.laneWait(idle("A", { box: null })), "prompt", "an unreadable pane is not idle");
  assert.equal(W.laneWait(idle("A", { bg: 2 })), "bg");
  assert.equal(W.laneWait(idle("A", { box: { found: true, empty: false } })), "text");
});

test("idleStep: a whole minute of every lane idle is due; any lane leaving idle, or moving, resets it", () => {
  const t = 1_000_000;
  let r = W.idleStep(null, [idle("A"), idle("B")], t);
  assert.deepEqual([r.due, r.clock.since, r.text], [false, t, "All idle · switching in 60 s"]);
  r = W.idleStep(r.clock, [idle("A"), idle("B")], t + 59_999);
  assert.equal(r.due, false);
  assert.equal(r.text, "All idle · switching in 1 s");
  r = W.idleStep(r.clock, [idle("A"), idle("B")], t + 60_000);
  assert.equal(r.due, true);
  // B busy for one tick: the clock clears, and idle again starts a new minute.
  r = W.idleStep(null, [idle("A"), idle("B")], t);
  r = W.idleStep(r.clock, [idle("A"), idle("B", { status: "busy" })], t + 30_000);
  assert.deepEqual([r.due, r.clock.since, r.text], [false, null, "Waiting for B to go idle"]);
  r = W.idleStep(r.clock, [idle("A"), idle("B")], t + 32_000);
  assert.equal(r.clock.since, t + 32_000);
  // A moved between ticks (new transcript item) while reading idle at both: reset.
  r = W.idleStep(r.clock, [idle("A", { sig: "2" }), idle("B")], t + 50_000);
  assert.equal(r.clock.since, t + 50_000);
  // A lane starting or stopping changes the set: reset.
  r = W.idleStep(r.clock, [idle("A", { sig: "2" }), idle("B"), idle("C")], t + 52_000);
  assert.equal(r.clock.since, t + 52_000);
});

test("idleStep: the rail line names who it waits on, grouped", () => {
  const r = W.idleStep(null, [idle("A", { status: "busy" }), idle("C", { bg: 1 }), idle("D", { status: "busy" }), idle("E", { needs: true }),
    idle("F", { box: { found: true, empty: false } }), idle("G", { status: "busy" })], 0);
  assert.equal(r.text, "E has a prompt open · C has a background task running · F has text in the prompt box · Waiting for A, D and G to go idle");
  assert.deepEqual(r.waiting.map((x) => x.key), ["A", "C", "D", "E", "F", "G"]);
  assert.equal(W.idleStep(null, [idle("A", { bg: 1 }), idle("B", { bg: 3 })], 0).text, "A and B have background tasks running");
});

test("idleStep: no running lane is idle by definition, still a whole minute", () => {
  let r = W.idleStep(null, [], 0);
  assert.equal(r.due, false);
  r = W.idleStep(r.clock, [], 60_000);
  assert.equal(r.due, true);
});
