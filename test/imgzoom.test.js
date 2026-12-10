"use strict";
// The Mac viewer's image zoom (SPEC "Files in chat › Viewer"): how an image opens, zooms about the pointer and stays on stage.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const Z = require("../src/lib/imgzoom.js");

const box = { w: 1000, h: 700 };
const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);

test("a photo opens whole and centred, never over real size", () => {
  const nat = { w: 4000, h: 3000 }, z = Z.open(box, nat, 1);
  close(z.s, (700 - 24) / 3000);
  close(z.x, (1000 - 4000 * z.s) / 2);
  close(z.y, Z.PAD);
  const small = Z.open(box, { w: 200, h: 100 }, 1);
  assert.strictEqual(small.s, 1);
  assert.deepStrictEqual([small.x, small.y], [400, 300]);
});

test("a long narrow screenshot opens fit-width at its top, capped at real size", () => {
  const nat = { w: 800, h: 9000 };
  assert.strictEqual(Z.fit(box, nat, 1).tall, true);
  const z = Z.open(box, nat, 1);
  assert.strictEqual(z.s, 1);            // 800 px fits the 976 px room at real size
  assert.strictEqual(z.x, 100);
  assert.strictEqual(z.y, 0);            // overflows: pinned to the top edge
  const retina = Z.open(box, nat, 0.5);  // a Retina screenshot: real size is half its pixels
  assert.strictEqual(retina.s, 0.5);
  const wide = Z.open(box, { w: 3000, h: 20000 }, 1);
  close(wide.s, 976 / 3000);
  assert.strictEqual(Z.fit(box, { w: 1200, h: 1000 }, 1).tall, false); // a little taller than the box is not "long"
});

test("zoom keeps the point under the pointer where it is", () => {
  const nat = { w: 4000, h: 3000 }, z0 = Z.open(box, nat, 1);
  const px = 620, py = 410, ix = (px - z0.x) / z0.s, iy = (py - z0.y) / z0.s;
  const z1 = Z.zoomBy(z0, 3, px, py, box, nat, 1);
  close(z1.s, z0.s * 3);
  close(z1.x + ix * z1.s, px, 1e-6);
  close(z1.y + iy * z1.s, py, 1e-6);
});

test("zoom stops at fit-whole and at eight times real size", () => {
  const nat = { w: 4000, h: 3000 }, z0 = Z.open(box, nat, 1);
  assert.strictEqual(Z.zoomBy(z0, 0.01, 500, 350, box, nat, 1).s, Z.contain(box, nat, 1));
  assert.strictEqual(Z.zoomBy(z0, 1000, 500, 350, box, nat, 1).s, 8);
  assert.strictEqual(Z.zoomBy(z0, 1000, 500, 350, box, nat, 0.5).s, 4);
  const tall = { w: 800, h: 9000 };   // a long image may zoom out past fit-width until it is whole
  close(Z.zoomBy(Z.open(box, tall, 1), 0.001, 500, 350, box, tall, 1).s, 676 / 9000);
});

test("a pan never drags the image off the stage", () => {
  const nat = { w: 4000, h: 3000 }, z = Z.zoomTo(Z.open(box, nat, 1), 1, 500, 350, box, nat, 1);
  const far = Z.pan(z, 1e6, 1e6, box, nat);
  assert.deepStrictEqual([far.x, far.y], [0, 0]);
  const back = Z.pan(z, -1e6, -1e6, box, nat);
  assert.deepStrictEqual([back.x, back.y], [1000 - 4000, 700 - 3000]);
  const fitted = Z.open(box, nat, 1);
  assert.deepStrictEqual(Z.pan(fitted, 300, -200, box, nat), fitted); // nothing to pan: it stays centred
  assert.strictEqual(Z.pannable(fitted, box, nat), false);
  assert.strictEqual(Z.pannable(z, box, nat), true);
});

test("a double-click goes to real size and back to fit", () => {
  const nat = { w: 4000, h: 3000 }, z0 = Z.open(box, nat, 1);
  const z1 = Z.toggle(z0, 500, 350, box, nat, 1);
  assert.strictEqual(z1.s, 1);
  assert.deepStrictEqual(Z.toggle(z1, 10, 10, box, nat, 1), z0);
  const small = { w: 200, h: 100 }, s0 = Z.open(box, small, 1);   // already at real size when fitted: twice that
  assert.strictEqual(Z.toggle(s0, 500, 350, box, small, 1).s, 2);
  assert.strictEqual(Z.atFit(z0, box, nat, 1), true);
  assert.strictEqual(Z.atFit(z1, box, nat, 1), false);
});

test("the buttons step through round percentages", () => {
  const nat = { w: 4000, h: 3000 }, z0 = Z.open(box, nat, 1); // 22.5%
  assert.strictEqual(Z.percent(z0, 1), 23);
  const up = Z.step(z0, 1, box, nat, 1);
  assert.strictEqual(Z.percent(up, 1), 25);
  assert.strictEqual(Z.percent(Z.step(up, 1, box, nat, 1), 1), 33);
  assert.strictEqual(Z.step(up, -1, box, nat, 1).s, Z.contain(box, nat, 1)); // below 25% the stop is fit-whole
  const top = Z.zoomTo(z0, 8, 500, 350, box, nat, 1);
  assert.strictEqual(Z.step(top, 1, box, nat, 1).s, 8);
  assert.strictEqual(Z.percent(Z.zoomTo(z0, 0.5, 0, 0, box, nat, 0.5), 0.5), 100); // Retina: half the pixels reads 100%
});

test("a trackpad pinch is a bounded factor", () => {
  assert.ok(Z.pinchFactor(-10) > 1 && Z.pinchFactor(10) < 1);
  assert.strictEqual(Z.pinchFactor(0), 1);
  assert.strictEqual(Z.pinchFactor(-1e6), Z.pinchFactor(-50));
  assert.strictEqual(Z.pinchFactor("x"), 1);
});

test("bad sizes never give NaN", () => {
  const z = Z.open({ w: 0, h: 0 }, { w: 0, h: 0 }, 1);
  assert.ok(Number.isFinite(z.s));
  assert.ok(Number.isFinite(Z.contain(null, null, 1)));
});

test("both pages load the sums before files.js", () => {
  for (const html of ["../src/renderer/index.html", "../src/phone/index.html"]) {
    const h = fs.readFileSync(path.join(__dirname, html), "utf8");
    assert.ok(h.indexOf("lib/imgzoom.js") > 0 && h.indexOf("lib/imgzoom.js") < h.search(/src="\/?files\.js"/), html);
  }
});
