"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");

test("a held clear survives an update's handoff; anything else on the held list does not", () => {
  const { pack, fresh } = require("../src/lib/viewcarry");
  const rings = [
    { key: "Integrator", text: "/clear", after: 1000, note: "Before you clear: …", clear: true },
    { key: "H", text: "hello", after: 0, note: "" },
    { key: "B", text: "/compact", after: 2000, note: "Before you compact…" },
  ];
  const h = fresh(JSON.stringify(pack({ panes: [], rings }, 5000)), 6000);
  assert.deepEqual(h.rings, [
    { key: "Integrator", text: "/clear", after: 1000, note: "Before you clear: …", clear: true },
    { key: "B", text: "/compact", after: 2000, note: "Before you compact…" },
  ]);
});

test("Settings open at an update: its page is carried over, and only a page id", () => {
  const { pack, fresh } = require("../src/lib/viewcarry");
  assert.equal(fresh(JSON.stringify(pack({ panes: [], settings: "updates" }, 5000)), 6000).settings, "updates");
  assert.equal(pack({ panes: [] }).settings, null, "closed: nothing reopens");
  assert.equal(pack({ panes: [], settings: "<b>x</b>" }).settings, null);
});

test("quiet: an update run from Settings carries quiet only with a Settings page", () => {
  const V = require("../src/lib/viewcarry.js");
  assert.equal(V.pack({ settings: "updates", quiet: true }).quiet, true);
  assert.equal(V.pack({ settings: null, quiet: true }).quiet, false);
  assert.equal(V.pack({ settings: "updates" }).quiet, false);
});

test("Settings › Updates says Restarting while a quiet restart runs, then Updated to version N", () => {
  const P = require("../src/lib/updateplan.js");
  const u = { kind: "none", version: "0.1.101", source: { state: "none" } };
  assert.equal(P.updatesPage({ update: u, restarting: true }).line, "Restarting into the new version…");
  assert.equal(P.updatesPage({ update: u, updated: true }).line, "Updated to version 0.1.101");
  assert.equal(P.updatesPage({ update: u, updated: true, checking: true }).line, "Checking…");
});
