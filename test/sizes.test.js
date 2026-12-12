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

// Text size (SPEC "Polish › Text size"; G4). Measured in real Electron 2026-12-10 (a hidden scratch window): the
// zoomFactor web preference and setZoomFactor both scale the page (1000px window: innerWidth 800 at 1.25, 1111 at
// 0.9), a reload keeps the factor, and a key prevented in before-input-event never reaches the page.
test("text size: Cmd + and Cmd - walk the steps and stop at the ends, Cmd 0 is normal", () => {
  assert.deepEqual(Z.ZOOMS, [0.8, 0.9, 1, 1.1, 1.25, 1.5]);
  assert.equal(Z.zoomStep(1, 1), 1.1);
  assert.equal(Z.zoomStep(1, -1), 0.9);
  assert.equal(Z.zoomStep(1.5, 1), 1.5);
  assert.equal(Z.zoomStep(0.8, -1), 0.8);
  assert.equal(Z.zoomStep(1.25, 0), 1);
  assert.equal(Z.zoomStep(undefined, 1), 1.1);       // nothing saved: from normal
  assert.equal(Z.zoomStep(3, -1), 0.9);              // a value that is no step: from normal
  assert.ok(Z.validZoom(1.25) && !Z.validZoom(1.2) && !Z.validZoom("1") && !Z.validZoom(null));
});

test("text size: which keys, as Electron reports them", () => {
  const k = (key, mods = {}) => Z.zoomKey({ type: "keyDown", key, meta: true, ...mods });
  assert.equal(k("="), "in");
  assert.equal(k("+", { shift: true }), "in");
  assert.equal(k("-"), "out");
  assert.equal(k("0"), "reset");
  assert.equal(k("_", { shift: true }), "");
  assert.equal(k("0", { shift: true }), "");
  assert.equal(k("=", { control: true }), "");
  assert.equal(k("-", { alt: true }), "");
  assert.equal(k("-", { meta: false }), "");
  assert.equal(Z.zoomKey({ type: "keyUp", key: "=", meta: true }), "");
  assert.equal(k("a"), "");
  assert.equal(Z.zoomKey(null), "");
});

test("text size: the window's buttons stay centred in the title row, and the row keeps their room", () => {
  assert.deepEqual(Z.zoomLights(1), { x: 16, y: 16 });
  assert.deepEqual(Z.zoomLights(undefined), { x: 16, y: 16 });
  assert.ok(Z.zoomLights(0.8).y < 16 && Z.zoomLights(1.5).y > 16);
  const css = read("renderer/styles.css");
  assert.match(css, /\.titlebar \{[^}]*calc\(84px \/ var\(--zoom, 1\)\)/);
  assert.match(css, /\.railopen \{[^}]*calc\(84px \/ var\(--zoom, 1\)\)/);
});

test("text size: main keeps the step, applies it at load and on change, and catches the keys before the menu", () => {
  const main = read("main/main.js"), api = read("main/state-api.js");
  assert.match(main, /paneWeights: null, rowShare: null, zoom: null/);
  assert.match(api, /name === "zoom" && !Sizes\.validZoom\(value\)/);
  assert.match(main, /if \(name === "zoom"\) applyZoom\(\);/);
  assert.match(main, /zoomFactor: savedZoom\(\)/);
  assert.match(main, /"did-finish-load", \(\) => \{ applyZoom\(\);/);
  assert.match(main, /if \(zk\) \{ e\.preventDefault\(\); send\("cr:shortcut", "zoom-" \+ zk\); \}/);
  assert.match(read("phone/shim.js"), /MAC_ONLY = \[[^\]]*"zoom"/);
});

test("text size: the page steps the window, but an image open in the viewer takes the keys as its own zoom", () => {
  const vm = require("node:vm");
  const src = read("renderer/keys.js");
  const sent = [], acts = [];
  let onShortcut = null;
  const ctx = { settings: {}, fcViewer: null, CRSizes: Z, fd: {}, closeFind() {}, CSS: { escape: (s) => s }, document: {},
    window: { addEventListener() {}, cr: { onShortcut: (cb) => { onShortcut = cb; }, setSetting: (n, v) => sent.push([n, v]) } } };
  vm.createContext(ctx); vm.runInContext(src, ctx);
  onShortcut("zoom-in"); onShortcut("zoom-in"); onShortcut("zoom-out"); onShortcut("zoom-reset");
  assert.deepEqual(sent, [["zoom", 1.1], ["zoom", 1.25], ["zoom", 1.1], ["zoom", 1]]);
  onShortcut("zoom-reset");                                   // already normal: nothing saved again
  assert.equal(sent.length, 4);
  ctx.settings.zoom = 1.5; onShortcut("zoom-in");             // at the end: nothing
  assert.equal(sent.length, 4);
  vm.runInContext("fcViewer = { zoom: { act: (a) => acts.push(a) } }", Object.assign(ctx, { acts }));
  onShortcut("zoom-in"); onShortcut("zoom-out"); onShortcut("zoom-reset");
  assert.deepEqual(acts, ["in", "out", "fit"]);
  assert.equal(sent.length, 4);
});

// A grid of splits (SPEC "Layout › A grid of splits"): one flat list, top row first, `top` of them in the top row.
test("grid: the top row's count fits the chats, four a row, eight in all", () => {
  assert.equal(Z.gridFit(0, null), 0);
  assert.equal(Z.gridFit(1, 0), 1);
  assert.equal(Z.gridFit(3, null), 3, "up to four: one row");
  assert.equal(Z.gridFit(5, null), 3, "more: the two halves, the top one larger");
  assert.equal(Z.gridFit(8, null), 4);
  assert.equal(Z.gridFit(3, 1), 1, "a saved split still fitting is kept");
  assert.equal(Z.gridFit(6, 1), 2, "never more than four in the bottom row");
  assert.equal(Z.gridFit(6, 5), 4, "never more than four in the top row");
  assert.equal(Z.gridFit(3, 3), 3, "top === n: one row");
  assert.deepEqual(Z.gridRows(["a", "b", "c"], 1), [["a"], ["b", "c"]]);
  assert.equal(Z.gridRowOf(["a", "b", "c"], 1, "c"), 1);
});

test("grid: opening beside, below or above, and closing", () => {
  assert.deepEqual(Z.gridBeside(["a", "b"], null, "x", "a"), { panes: ["a", "x", "b"], top: 3 });
  assert.deepEqual(Z.gridBeside(["a", "b", "c", "d"], null, "x", "b"), { panes: ["a", "b", "c", "d", "x"], top: 4 }, "a full row: the new one goes below");
  assert.deepEqual(Z.gridBeside(["a", "b", "c", "d", "e"], 4, "x", "e"), { panes: ["a", "b", "c", "d", "e", "x"], top: 4 });
  assert.equal(Z.gridBeside(["a", "b", "c", "d", "e", "f", "g", "h"], 4, "x", "a"), null, "eight is the most");
  assert.deepEqual(Z.gridBeside(["a", "b"], 1, "a", "b"), { panes: ["a", "b"], top: 1 }, "already open: unchanged");
  assert.deepEqual(Z.gridOther(["a", "b"], null, "x", "a"), { panes: ["a", "b", "x"], top: 2 });
  assert.deepEqual(Z.gridOther(["a", "b", "c"], 2, "x", "c"), { panes: ["a", "b", "x", "c"], top: 3 }, "from the bottom row: the top row's end");
  assert.equal(Z.gridOther(["a", "b", "c", "d", "e"], 4, "x", "e"), null, "the top row is full");
  assert.equal(Z.gridOtherWord(["a", "b"], null, "a"), "below");
  assert.equal(Z.gridOtherWord(["a", "b", "c"], 2, "c"), "above");
  assert.equal(Z.gridOtherWord(["a", "b", "c", "d", "e"], 4, "e"), "");
  assert.deepEqual(Z.gridRemove(["a", "b", "c"], 2, "c"), { panes: ["a", "b"], top: 2 }, "the last of a row: one row again");
  assert.deepEqual(Z.gridRemove(["a", "b", "c"], 1, "a"), { panes: ["b", "c"], top: 2 });
});

test("grid: moving a chat within a row, across rows, and into a new row", () => {
  assert.deepEqual(Z.gridMove(["a", "b", "c", "d"], 2, "c", 1, 1), { panes: ["a", "b", "d", "c"], top: 2 });
  assert.deepEqual(Z.gridMove(["a", "b", "c", "d"], 2, "a", 1, 1), { panes: ["b", "c", "a", "d"], top: 1 });
  assert.deepEqual(Z.gridMove(["a", "b", "c"], 2, "c", 0, 0), { panes: ["c", "a", "b"], top: 3 }, "its row emptied: one row");
  assert.equal(Z.gridMove(["a", "b", "c", "d", "e"], 4, "e", 0, 0), null, "a full row takes no more");
  assert.deepEqual(Z.gridMove(["a", "b", "c"], null, "b", 2, 0), { panes: ["a", "c", "b"], top: 2 }, "a new row below");
  assert.equal(Z.gridMove(["a", "b", "c"], 1, "b", 2, 0), null, "a new row only under the only one");
  assert.equal(Z.gridMove(["a"], null, "a", 2, 0), null);
  assert.equal(Z.gridMove(["a", "b"], null, "x", 0, 0), null);
});

test("grid: the row line keeps each row its room; main keeps only a sound layout and share", () => {
  assert.equal(Z.rowShareFit(undefined, 900), Z.ROW.def);
  assert.equal(Z.rowShareFit(0.1, 2000), Z.ROW.lo);
  assert.equal(Z.rowShareFit(0.75, 600), 0.667, "each row at least 200px");
  assert.equal(Z.rowShareFit(0.9, 300), Z.ROW.hi, "too short for both minimums: the plain bounds");
  assert.equal(Z.validRowShare(0.5), true);
  assert.equal(Z.validRowShare(0.9), false);
  assert.equal(Z.validRowShare("0.5"), false);
  const eight = ["a", "b", "c", "d", "e", "f", "g", "h"];
  assert.equal(Z.validLayout({ panes: eight, focused: "a", top: 4 }), true);
  assert.equal(Z.validLayout({ panes: [...eight, "i"], focused: "a" }), false, "nine is too many");
  assert.equal(Z.validLayout({ panes: ["a", "b"], focused: null }), true, "a layout saved before the grid");
  assert.equal(Z.validLayout({ panes: ["a", "a"], focused: null }), false);
  assert.equal(Z.validLayout({ panes: ["a"], focused: null, top: 1.5 }), false);
  assert.equal(Z.validLayout({ panes: ["a"], focused: "z" }, (k) => k === "a"), false);
  const api = read("main/state-api.js");
  assert.match(api, /Sizes\.validLayout\(value, d\.validKey\)/);
  assert.match(api, /name === "rowShare" && !Sizes\.validRowShare\(value\)/);
});
