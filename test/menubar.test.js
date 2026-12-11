"use strict";
// The menu bar icon of a Mac with no window (SPEC "Menu bar icon"): the rows' words, the update row's states, the
// glyph's two pictures, and the tray wiring (the menu is set again only when its words moved).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const M = require("../src/lib/menubar");
const Icons = require("../src/lib/appicons");
const { createMenuBar } = require("../src/main/menubar");

const DIR = path.join(__dirname, "../src/icons/menubar");
const pngSize = (b) => [b.readUInt32BE(16), b.readUInt32BE(20)];

test("the status line: running agents and linked Macs, in words", () => {
  assert.equal(M.statusLine({}), "No agents running · Not linked yet");
  assert.equal(M.statusLine({ agents: { A: { running: true } }, link: { peers: [{ name: "Office Mac" }] } }), "1 agent running · Linked to Office Mac");
  assert.equal(M.statusLine({ agents: { A: {}, B: { running: true }, C: { running: false } }, link: { peers: [{ name: "X" }, { name: "Y" }, { name: "Z", gone: true }] } }),
    "2 agents running · Linked to 2 Macs");
});

test("the rows, in order: status (never clickable), pairing, update, restart, quit", () => {
  const rows = M.menuModel({ agents: {}, link: null, update: null });
  assert.deepEqual(rows.map((r) => (r.sep ? "-" : r.id)), ["status", "-", "pair", "-", "update", "restart", "-", "quit"]);
  assert.equal(rows[0].enabled, false);
  assert.equal(rows.find((r) => r.id === "pair").label, "Show Pairing Code…");
  for (const r of rows) if (!r.sep) assert.doesNotMatch(r.label, /open window|settings/i); // no door to the full app here
});

test("the update row follows the update's state, and only a real step is clickable", () => {
  const u = (source, more = {}) => ({ kind: "none", relaunching: false, version: "0.1.22", ...(source ? { source } : {}), ...more });
  assert.deepEqual(M.updateRow(null), { id: "update", label: "Check for Updates…", enabled: false }); // a dev run
  assert.deepEqual(M.updateRow(u({ state: "none" })), { id: "update", label: "Check for Updates…", enabled: true, act: "check" });
  assert.equal(M.updateRow(u({ state: "none" }), true).enabled, false);
  assert.deepEqual(M.updateRow(u({ state: "available", id: "0.1.23" })), { id: "update", label: "Update to 0.1.23", enabled: true, act: "fetch" });
  assert.equal(M.updateRow(u({ state: "available", id: "4f32ed3" })).label, "Install Update");
  assert.equal(M.updateRow(u({ state: "working" })).enabled, false);
  assert.equal(M.updateRow(u({ state: "done" })).enabled, false);
  assert.equal(M.updateRow(u({ state: "failed" })).act, "fetch");
  assert.deepEqual(M.updateRow(u({ state: "done" }, { kind: "relaunch" })), { id: "update", label: "Restart to Update", enabled: true, act: "apply" });
  assert.equal(M.updateRow(u(null, { kind: "relaunch", relaunching: true })).enabled, false);
  assert.equal(M.menuModel({ update: u(null, { relaunching: true }) }).find((r) => r.id === "restart").enabled, false);
});

test("Check for Updates answers in a dialog only when the menu's own row has nothing to say", () => {
  assert.deepEqual(M.checkAnswer({ ok: true, update: { kind: "none", source: { state: "none" } } }, "0.1.22"), { message: "Control Room is up to date", detail: "Version 0.1.22" });
  assert.equal(M.checkAnswer({ ok: true, update: { kind: "none", source: { state: "available", id: "0.1.23" } } }, "0.1.22"), null);
  assert.deepEqual(M.checkAnswer({ ok: false, error: "offline" }, "0.1.22"), { message: "Couldn't check for updates", detail: "offline" });
});

test("the glyph: black and alpha only, 18 and 36 px, named as a template image", () => {
  const svg = Icons.menubarSvg();
  assert.match(svg, /viewBox="0 0 18 18" fill="#000000"/);
  assert.equal((svg.match(/<circle/g) || []).length, 3);
  assert.equal((svg.match(/<rect/g) || []).length, 3);
  assert.deepEqual([...new Set(svg.match(/#[0-9a-fA-F]{6}/g))], ["#000000"]); // never a colour: macOS tints it
  for (const [f, px] of [["menubarTemplate.png", 18], ["menubarTemplate@2x.png", 36]]) {
    const b = fs.readFileSync(path.join(DIR, f));
    assert.equal(b.subarray(1, 4).toString(), "PNG", f);
    assert.deepEqual(pngSize(b), [px, px], f);
    assert.equal(b[25], 6, f + ": RGBA"); // colour type 6: it carries alpha
  }
});

test("the tray: a template image, the menu set again only when its words moved, each click handed on by id", () => {
  const made = [], menus = [], clicks = [];
  class Tray { constructor(img) { this.img = img; made.push(this); } setToolTip(t) { this.tip = t; } setContextMenu(m) { menus.push(m); } destroy() { this.gone = true; } }
  const Menu = { buildFromTemplate: (t) => t };
  const nativeImage = { createFromPath: (p) => ({ p, template: false, isEmpty: () => !fs.existsSync(p), setTemplateImage(v) { this.template = v; } }) };
  const bar = createMenuBar({ Tray, Menu, nativeImage, iconFile: path.join(DIR, "menubarTemplate.png"), onClick: (id, row) => clicks.push([id, row.act || null]) });
  bar.refresh({ agents: {} }); // before start: nothing
  assert.equal(menus.length, 0);
  assert.equal(bar.start({ agents: { A: { running: true } }, link: null, update: { kind: "none", source: { state: "none" } } }), true);
  assert.equal(made.length, 1);
  assert.equal(made[0].img.template, true);
  assert.equal(made[0].tip, "Control Room");
  assert.equal(menus.length, 1);
  assert.equal(menus[0][0].label, "1 agent running · Not linked yet");
  assert.equal(menus[0][0].enabled, false);
  bar.refresh({ agents: { A: { running: true, status: "needs" } } }); // nothing a row shows moved
  assert.equal(menus.length, 1);
  bar.refresh({ link: { peers: [{ name: "Office Mac" }] } });
  assert.equal(menus.length, 2);
  assert.equal(menus[1][0].label, "1 agent running · Linked to Office Mac");
  for (const item of menus[1]) if (item.click) item.click();
  assert.deepEqual(clicks, [["status", null], ["pair", null], ["update", "check"], ["restart", null], ["quit", null]]);
  assert.equal(bar.start(), true); // a second start makes no second icon
  assert.equal(made.length, 1);
  bar.stop();
  assert.equal(made[0].gone, true);
  const none = createMenuBar({ Tray, Menu, nativeImage, iconFile: path.join(DIR, "nope.png") });
  assert.equal(none.start({}), false); // no picture: no icon
  assert.equal(made.length, 1);
});
