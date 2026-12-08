"use strict";
// Column sizes (SPEC "Layout › Resizing"): the pure rules in src/lib/sizes.js and that main checks saved values with them.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const Z = require("../src/lib/sizes");
const read = (f) => fs.readFileSync(path.join(__dirname, "../src", f), "utf8");

test("a sidebar always leaves the chats their room, and never goes under its minimum", () => {
  assert.equal(Z.railFit(272, 1600, 320), 272);
  assert.equal(Z.railFit(100, 1600, 0), Z.RAIL.min);
  assert.equal(Z.railFit(5000, 1600, 320), 1600 - 320 - Z.STAGE_MIN);   // no fixed cap: the window is the limit
  assert.equal(Z.railFit(600, 1600, 0), 600);                           // well past the old 420px cap
  assert.equal(Z.railFit(NaN, 1600, 0), Z.RAIL.def);
  assert.equal(Z.railFit(500, 500, 0), Z.RAIL.min);                     // a tiny window: the minimum, not less
  assert.equal(Z.sideFit(5000, 1600, 272), 1600 - 272 - Z.STAGE_MIN);
  assert.equal(Z.sideFit(10, 1600, 272), Z.SIDE.min);
  assert.equal(Z.sideFit(undefined, 1600, 272), Z.SIDE.def);
});

test("the line between two chats moves only those two, and neither goes under PANE_MIN", () => {
  assert.equal(Z.pairAt(600, 600, 100), 700);
  assert.equal(Z.pairAt(600, 600, 1000), 1200 - Z.PANE_MIN);
  assert.equal(Z.pairAt(600, 600, -1000), Z.PANE_MIN);
  assert.equal(Z.pairAt(250, 250, 100), 250);                           // too small for both: stays put
  const [l, r] = Z.pairWeights(1, 1, 900, 1200);
  assert.ok(Math.abs(l - 1.5) < 1e-9 && Math.abs(r - 0.5) < 1e-9);       // the pair keeps its summed share
});

test("saved values: what main accepts", () => {
  assert.ok(Z.validRail(800) && !Z.validRail(150) && !Z.validRail("300"));
  assert.ok(Z.validSide(500) && !Z.validSide(100));
  assert.ok(Z.validWeights({ a: 1, b: 0.5 }) && !Z.validWeights({ a: 0 }) && !Z.validWeights([1]) && !Z.validWeights(null));
  assert.ok(!Z.validWeights({ a: 1 }, () => false), "every key must be a real pane");
  const api = read("main/state-api.js");
  for (const n of ["railWidth", "notesWidth", "paneWeights"]) assert.match(api, new RegExp(`name === "${n}"`));
  assert.match(read("main/main.js"), /notesWidth: null, paneWeights: null/);
  assert.match(read("phone/shim.js"), /MAC_ONLY = \[[^\]]*"notesWidth", "paneWeights"/);
});

test("both pages load the rules before app.js", () => {
  for (const [f, src] of [["renderer/index.html", "../lib/sizes.js"], ["phone/index.html", "/lib/sizes.js"]]) {
    const html = read(f);
    assert.ok(html.indexOf(src) > 0 && html.indexOf(src) < html.indexOf("app.js\""), f);
  }
});

test("hide the sidebar: a drag well under the minimum snaps it shut; a toggle, ⌃⌘S and a saved railShut (Mac only)", () => {
  assert.equal(Z.railSnaps(Z.RAIL.min - 81), true);
  assert.equal(Z.railSnaps(Z.RAIL.min - 80), false);
  assert.equal(Z.railSnaps(Z.RAIL.min), false);
  assert.equal(Z.railSnaps(NaN), false);
  const mac = read("renderer/index.html"), bar = mac.slice(mac.indexOf('<div class="titlebar">'), mac.indexOf('<div class="bcpill"'));
  assert.match(bar, /class="ghost railbtn" data-rail-toggle[\s\S]*class="findbox" data-find[\s\S]*data-bc-open/, "the toggle sits first, right of the window buttons");
  assert.match(mac, /class="ghost railopen" data-rail-toggle title="Show sidebar/, "shut, the same icon floats over the chats to reopen it");
  assert.ok(!read("phone/index.html").includes("data-rail-toggle"), "the phone has no left sidebar to hide");
  const css = read("renderer/styles.css");
  assert.match(css, /@container rail \(max-width: 260px\) \{[\s\S]*\.findbox span, \.findbox kbd \{ display: none; \}/, "a narrow sidebar trims Find to its magnifier");
  assert.match(css, /\.app\.rail-shut \{ --rail-w: 0px !important; \}/);
  assert.match(css, /\.app\.rail-shut \.stage > :first-child > \.pane-head \{ padding-left: 120px; \}/, "the first chat's head clears the window buttons and the toggle");
  const app = read("renderer/app.js");
  assert.match(app, /CRSizes\.railSnaps\(w\)\) \{[\s\S]*?railSetShut\(true\); return null;/);
  assert.match(app, /if \(settings\.railShut === true\) railSetShut\(true, false\);/, "a shut sidebar stays shut after a restart");
  assert.match(read("renderer/keys.js"), /e\.metaKey && e\.ctrlKey && !e\.altKey && !e\.shiftKey && e\.code === "KeyS"\) \{ e\.preventDefault\(\);[^\n]*railToggle\(\)/);
  assert.match(read("main/main.js"), /railShut: \[true, false\]/, "main accepts the saved setting");
});
