"use strict";
const test = require("node:test");
const assert = require("node:assert");
const S = require("../src/lib/state");
const T0 = Date.parse("2026-11-21T13:00:00Z");
const MIN = 60000;

const working = (stepAt) => ({ ...S.initialRecord(), status: "working", since: T0, turnAt: T0, live: { label: "Running tests", since: stepAt } });

test("stalled: under 10 min on one step stays working, with the minute it turns amber", () => {
  const m = S.rowModel(working(T0 + 2 * MIN), { now: T0 + 11 * MIN });
  assert.strictEqual(m.tone, "working");
  assert.ok(!m.stalled);
  assert.strictEqual(m.amberAt, T0 + 12 * MIN);
  assert.strictEqual(m.time.amberAt, T0 + 12 * MIN);
  assert.strictEqual(m.time.since, T0); // the time still counts the whole turn
});

test("stalled: 10 min on one step tints label, time and header amber", () => {
  const m = S.rowModel(working(T0 + 2 * MIN), { now: T0 + 12 * MIN });
  assert.strictEqual(m.stalled, true);
  assert.strictEqual(m.time.stalled, true);
  assert.strictEqual(m.amberAt, undefined);
  assert.strictEqual(m.tone, "working"); // keeps the working look (font), the amber class rides on top
  assert.strictEqual(m.head, "Working");
});

test("stalled: a new step starts the 10 min over", () => {
  const m = S.rowModel(working(T0 + 11 * MIN), { now: T0 + 12 * MIN });
  assert.ok(!m.stalled);
  assert.strictEqual(m.amberAt, T0 + 21 * MIN);
});

test("stalled: no live step falls back to the turn's start", () => {
  const r = { ...working(0), live: null };
  assert.strictEqual(S.rowModel(r, { now: T0 + 10 * MIN }).stalled, true);
  assert.ok(!S.rowModel(r, { now: T0 + 9 * MIN }).stalled);
});

test("stalled: only a working lane", () => {
  const idle = { ...S.initialRecord(), status: "read", since: T0 };
  const m = S.rowModel(idle, { now: T0 + 60 * MIN });
  assert.ok(!m.stalled && !m.amberAt);
});
