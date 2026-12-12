"use strict";
// The 2026-12-12 audit of the work since 0.1.25: the pure rules its fixes changed.
const test = require("node:test");
const assert = require("node:assert/strict");
const FR = require("../src/lib/freshrestart");
const { planAnswers } = require("../src/lib/dialog");
const L = require("../src/addons/link/lib");

const SID = "11111111-1111-1111-1111-111111111111";
const ASK = [{ question: "Which?", header: "Pick", multiSelect: false, options: [{ label: "A" }, { label: "B" }] }];

test("a typed answer with a control character is never planned (it would be typed as a key)", () => {
  assert.ok(planAnswers(ASK, [{ other: "plain words" }]));
  assert.ok(planAnswers(ASK, [{ other: "two\nlines\tand a tab" }])); // whitespace is squashed, still fine
  for (const bad of ["x\x1b[Z", "stop\x03", "a\x7fb", "c\x9bd"]) assert.equal(planAnswers(ASK, [{ other: bad }]), null, JSON.stringify(bad));
});

test("the link door refuses a typed answer with a control character", () => {
  assert.ok(L.answerArgs(["k", "fp", { answers: [{ other: "ok" }] }]));
  assert.equal(L.answerArgs(["k", "fp", { answers: [{ other: "x\x1b[Z\x03" }] }]), null);
  assert.equal(L.answerArgs(["k", "fp", { answers: [{ other: "x\x9b2J" }] }]), null);
});

test("start yourself over: a new turn after the asking turn ended drops the request", () => {
  const q = { at: 1000, sessionId: SID, turnEnded: true };
  assert.equal(FR.step(q, { now: 2000, running: true, idle: false, boxClear: true, sessionId: SID }), "drop:a new turn began before it could start over.");
  assert.equal(FR.step({ at: 1000, sessionId: SID }, { now: 2000, running: true, idle: false, boxClear: true, sessionId: SID }), "wait");
  assert.equal(FR.step(q, { now: 2000, running: true, idle: true, boxClear: true, sessionId: SID }), "go");
});

test("start yourself over: a note from before the asking turn never wakes it", () => {
  const note = "CURRENT TASK: send X\nNEXT STEP: y", idle = () => false;
  const at = 10 * 60 * 1000 + 6 * 60 * 1000, turnSince = at - 30 * 1000;
  assert.equal(FR.wakeWanted(note, at - 6 * 60 * 1000, at, idle, turnSince), false); // the self-clear's, 6 min before
  assert.equal(FR.wakeWanted(note, at - 6 * 60 * 1000, at, idle), true); // unknown turn start: the 10-minute rule as before
  assert.equal(FR.wakeWanted(note, turnSince + 5000, at, idle, turnSince), true); // written in the asking turn
});
