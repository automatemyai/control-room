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
