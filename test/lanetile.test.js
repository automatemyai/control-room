"use strict";
// One tile per lane (ruled 4:27 PM CST 2026-11-12): CRBvLayout.laneGroups and the page's use of it.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { laneGroups, tabsMark } = require("../src/lib/bvlayout.js");

const b = (id, o = {}) => ({ id, chat: "h", off: false, noview: false, waiting: false, startedAt: 1, tabs: 1, tabList: [{ id: `T${id}`, host: `${id}.com` }], ...o });

test("a lane's browsers become one group; robots and his terminal stay their own", () => {
  const g = laneGroups([b("1"), b("2", { startedAt: 5, tabs: 2, tabList: [{ id: "A", host: "a" }, { id: "B", host: "b" }] }), b("3", { chat: null })]);
  assert.deepEqual(Object.keys(g), ["h"]);
  assert.equal(g.h.lead.id, "2"); // newest viewable
  assert.deepEqual(g.h.ids, ["2", "1"]);
  assert.equal(g.h.tabs, 3);
  assert.deepEqual(g.h.tabList.map((t) => t.b + ":" + t.id), ["2:A", "2:B", "1:T1"]);
});

test("lead: his viewable pick, then one waiting on him, then viewable, then any", () => {
  const list = [b("1", { startedAt: 9 }), b("2", { waiting: true }), b("3", { off: true, startedAt: 99, tabs: 0, tabList: [] })];
  assert.equal(laneGroups(list).h.lead.id, "2");
  assert.equal(laneGroups(list, { h: "1" }).h.lead.id, "1");
  assert.equal(laneGroups(list, { h: "3" }).h.lead.id, "2"); // a pick that went off does not lead
  assert.equal(laneGroups([b("3", { off: true, tabs: 0, tabList: [] })]).h.lead.id, "3");
  assert.equal(laneGroups(list).h.tabs, 2); // off browsers add no tabs
});

test("the N tabs mark only past one tab", () => {
  assert.equal(tabsMark(0), ""); assert.equal(tabsMark(1), ""); assert.equal(tabsMark(3), "3 tabs");
});

test("the page keys a tile per lane and every tab button carries its browser id", () => {
  const page = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "browserview.js"), "utf8");
  assert.match(page, /CRBvLayout\.laneGroups\(/);
  assert.match(page, /data-bv-tab="\$\{esc\(t\.id\)\}" data-bv-tabb="\$\{esc\(t\.b\)\}"/);
});

test("a send's text that iOS puts back into the box is emptied again; a refused send's text is kept", () => {
  const c = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "compose.js"), "utf8");
  assert.match(c, /justSent\[k\] = \{ text: saved\.text\.trim\(\), at: Date\.now\(\) \}/);
  assert.match(c, /if \(!r\.ok\) delete justSent\[k\];/);
  assert.match(c, /if \(sentEcho\(k, ta\.value\)\)/);
});
