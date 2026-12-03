"use strict";
// Picture-in-picture docking (SPEC "Browser live view › Where"): a dropped tile snaps to the nearer side at its height.
const test = require("node:test");
const assert = require("node:assert");
const { pipSpot, pipOf } = require("../src/lib/bvlayout.js");

const wrap = { left: 0, top: 100, width: 800, height: 616 }; // room = 616 - 16 - 150 = 450
const tile = (left, top) => ({ left, top, width: 240, height: 150 });

test("the nearer half picks the side", () => {
  assert.strictEqual(pipSpot(wrap, tile(100, 300)).side, "left");
  assert.strictEqual(pipSpot(wrap, tile(500, 300)).side, "right");
  assert.strictEqual(pipSpot(wrap, tile(279, 300)).side, "left");   // center 399
  assert.strictEqual(pipSpot(wrap, tile(281, 300)).side, "right");  // center 401
});

test("the height is a fraction of the room inside the 8px inset, clamped", () => {
  assert.strictEqual(pipSpot(wrap, tile(0, 108)).f, 0);
  assert.strictEqual(pipSpot(wrap, tile(0, 558)).f, 1);
  assert.strictEqual(pipSpot(wrap, tile(0, 333)).f, 0.5);
  assert.strictEqual(pipSpot(wrap, tile(0, -50)).f, 0);    // dragged above the chat
  assert.strictEqual(pipSpot(wrap, tile(0, 2000)).f, 1);   // dragged below it
});

test("tiles taller than the chat dock at the bottom", () => {
  assert.strictEqual(pipSpot({ left: 0, top: 0, width: 300, height: 120 }, tile(0, 0)).f, 1);
});

test("a stored spot reads back safely: default right, top", () => {
  assert.deepStrictEqual(pipOf(undefined), { side: "right", f: 0 });
  assert.deepStrictEqual(pipOf({ side: "left", f: 0.25 }), { side: "left", f: 0.25 });
  assert.deepStrictEqual(pipOf({ side: "<b>", f: "x" }), { side: "right", f: 0 });
  assert.deepStrictEqual(pipOf({ side: "left", f: 9 }), { side: "left", f: 1 });
  assert.deepStrictEqual(pipOf({ f: 0 }), { side: "right", f: 0 });
});
