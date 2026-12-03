"use strict";
const test = require("node:test");
const assert = require("node:assert");
const { reveal, showBackstop } = require("../src/main/reveal.js");

function fakeWin({ visible = false, minimized = false, destroyed = false } = {}) {
  const calls = [];
  return { calls,
    isDestroyed: () => destroyed, isMinimized: () => minimized, isVisible: () => visible,
    restore() { calls.push("restore"); minimized = false; }, show() { calls.push("show"); visible = true; }, focus() { calls.push("focus"); } };
}

test("no window: creates one", () => {
  let made = 0;
  assert.strictEqual(reveal(null, () => made++), "created");
  assert.strictEqual(made, 1);
});

test("destroyed window: creates one", () => {
  let made = 0;
  assert.strictEqual(reveal(fakeWin({ destroyed: true }), () => made++), "created");
  assert.strictEqual(made, 1);
});

test("a window that exists but was never shown is shown (the 11-13 Dock click)", () => {
  const w = fakeWin({ visible: false });
  assert.strictEqual(reveal(w, () => assert.fail("must not create")), "shown");
  assert.deepStrictEqual(w.calls, ["show", "focus"]);
});

test("minimized window: restored and focused", () => {
  const w = fakeWin({ visible: true, minimized: true });
  reveal(w, () => assert.fail("must not create"));
  assert.deepStrictEqual(w.calls, ["restore", "focus"]);
});

test("backstop shows a loaded page that never said ready-to-show", () => {
  const w = fakeWin({ visible: false });
  let fire; showBackstop(w, 4000, (fn, ms) => { assert.strictEqual(ms, 4000); fire = fn; });
  fire();
  assert.deepStrictEqual(w.calls, ["show"]);
});

test("backstop leaves a shown or closed window alone", () => {
  const shown = fakeWin({ visible: true }); let fire;
  showBackstop(shown, 4000, (fn) => { fire = fn; }); fire();
  assert.deepStrictEqual(shown.calls, []);
  const gone = fakeWin({ destroyed: true });
  showBackstop(gone, 4000, (fn) => { fire = fn; }); fire();
  assert.deepStrictEqual(gone.calls, []);
});
