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
  assert.deepEqual(rows.map((r) => (r.sep ? "-" : r.id)), ["status", "-", "devices", "-", "update", "restart", "-", "full", "-", "quit"]);
  assert.equal(rows.find((r) => r.id === "full").label, "Set Up the Full App…");
  assert.equal(rows[0].enabled, false);
  assert.equal(rows.find((r) => r.id === "devices").label, "Pair a Device");
  for (const r of rows) if (!r.sep) assert.doesNotMatch(r.label, /open window|settings/i); // no door to the full app here
});

test("agents' messages: a checkbox row once a Mac is linked, never before and never where this Mac cannot have them", () => {
  const peers = [{ name: "Office Mac" }];
  const ids = (link) => M.menuModel({ link }).map((r) => (r.sep ? "-" : r.id));
  assert.deepEqual(ids({ peers, agentSends: true }), ["status", "-", "devices", "sends", "-", "update", "restart", "-", "full", "-", "quit"]);
  assert.deepEqual(M.sendsRow({ peers, agentSends: true }), { id: "sends", label: "Agents Can Message Your Other Macs", enabled: true, checked: true });
  assert.equal(M.sendsRow({ peers, agentSends: false }).checked, false);
  for (const link of [null, { peers: [], agentSends: true }, { peers: [{ name: "X", gone: true }], agentSends: true }, { peers, agentSends: null }, { peers }])
    assert.equal(M.sendsRow(link), null);
  assert.ok(!ids({ peers: [], agentSends: true }).includes("sends"));
});

test("the tray draws a checkbox row, and a forced refresh sets the menu again when its words did not move", () => {
  const built = [], clicks = [];
  const Tray = function () { this.setToolTip = () => {}; this.setTitle = () => {}; this.destroy = () => {}; this.setContextMenu = (m) => built.push(m); };
  const bar = require("../src/main/menubar").createMenuBar({ Tray, Menu: { buildFromTemplate: (t) => t }, onClick: (id, row) => clicks.push([id, row.checked]),
    nativeImage: { createFromPath: () => ({ isEmpty: () => false, setTemplateImage: () => {} }) }, iconFile: "x" });
  assert.equal(bar.start({ link: { peers: [{ name: "Office Mac" }], agentSends: true } }), true);
  const item = built[0].find((r) => r.label === M.SENDS_LABEL);
  assert.deepEqual([item.type, item.checked, item.enabled], ["checkbox", true, true]);
  assert.equal(built[0].find((r) => r.label === "Paired Devices").type, undefined);
  item.click();
  assert.deepEqual(clicks, [["sends", true]]);
  bar.refresh({});
  assert.equal(built.length, 1, "same words: not set again");
  bar.refresh(null, true);
  assert.equal(built.length, 2, "forced: drawn back");
  bar.refresh({ link: { peers: [{ name: "Office Mac" }], agentSends: false } });
  assert.equal(built[2].find((r) => r.label === M.SENDS_LABEL).checked, false);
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
  // One restart row at a time: with an update ready (or the restart under way) the plain Restart row is left out.
  const idsOf = (update) => M.menuModel({ update }).filter((r) => !r.sep).map((r) => r.id);
  assert.deepEqual(idsOf(u({ state: "done" }, { kind: "relaunch" })), ["status", "devices", "update", "full", "quit"]);
  assert.deepEqual(idsOf(u(null, { relaunching: true })), ["status", "devices", "update", "full", "quit"]);
  assert.deepEqual(idsOf(u({ state: "available", id: "0.1.23" })), ["status", "devices", "update", "restart", "full", "quit"]);
});

test("Check for Updates answers in a dialog only when the menu's own row has nothing to say", () => {
  assert.deepEqual(M.checkAnswer({ ok: true, update: { kind: "none", source: { state: "none" } } }, "0.1.22"), { message: "Switchboard is up to date", detail: "Version 0.1.22" });
  assert.equal(M.checkAnswer({ ok: true, update: { kind: "none", source: { state: "available", id: "0.1.23" } } }, "0.1.22"), null);
  assert.deepEqual(M.checkAnswer({ ok: false, error: "offline" }, "0.1.22"), { message: "Couldn't check for updates", detail: "offline" });
});

test("the glyph: black and alpha only, 18 and 36 px, named as a template image; a state lights its own jacks, for a light and a dark bar", () => {
  const svg = Icons.menubarSvg();
  assert.match(svg, /viewBox="0 0 18 18" fill="#000000"/);
  assert.equal((svg.match(/<circle/g) || []).length, 3); // the cord's two jacks and the lit one; no spare jacks at this size
  assert.equal((svg.match(/<path/g) || []).length, 1);
  assert.deepEqual([...new Set(svg.match(/#[0-9a-fA-F]{6}/g))], ["#000000"]); // never a colour: macOS tints it
  assert.equal(Icons.menubarSvg("nope", "dark"), svg, "an unknown state draws the plain glyph");
  assert.deepEqual(Icons.MENUBAR_STATES, ["on", "on-working", "on-needs", "on-working-needs"]);
  const files = [["menubarTemplate.png", 18], ["menubarTemplate@2x.png", 36]];
  for (const bar of ["light", "dark"]) {
    const i = Icons.MENUBAR_INK[bar], colours = (st) => new Set(Icons.menubarSvg(st, bar).match(/#[0-9a-fA-F]{6}/g));
    assert.deepEqual(colours("on"), new Set([i.ink, i.c]), "running: the cord's ink and the blue jack");
    assert.deepEqual(colours("on-working"), new Set([i.ink, i.c, i.a]));
    assert.deepEqual(colours("on-needs"), new Set([i.ink, i.c, i.b]));
    assert.deepEqual(colours("on-working-needs"), new Set([i.ink, i.c, i.a, i.b]));
    for (const st of Icons.MENUBAR_STATES) files.push([`menubar-${st}-${bar}.png`, 18], [`menubar-${st}-${bar}@2x.png`, 36]);
  }
  for (const [f, px] of files) {
    const b = fs.readFileSync(path.join(DIR, f));
    assert.equal(b.subarray(1, 4).toString(), "PNG", f);
    assert.deepEqual(pngSize(b), [px, px], f);
    assert.equal(b[25], 6, f + ": RGBA"); // colour type 6: it carries alpha
  }
  assert.deepEqual(fs.readdirSync(DIR).filter((f) => !files.some(([n]) => n === f)), [], "no picture left from another design");
});

test("the icon's state: plain with no agent running; on, plus working and needs as agents work or wait; offline agents never count", () => {
  assert.equal(M.iconState({}), "");
  assert.equal(M.iconState({ agents: { A: { running: false, status: "needs" }, B: { running: false, status: "working" } } }), "");
  assert.equal(M.iconState({ agents: { A: { running: true, status: "idle" }, B: {} } }), "on");
  assert.equal(M.iconState({ agents: { A: { running: true, status: "working" } } }), "on-working");
  assert.equal(M.iconState({ agents: { A: { status: "needs" }, B: { running: false, status: "working" } } }), "on-needs");
  assert.equal(M.iconState({ agents: { A: { running: true, status: "working" }, B: { status: "needs" } } }), "on-working-needs");
  for (const a of [{ A: {} }, { A: { status: "working" } }, { A: { status: "needs" } }, { A: { status: "working" }, B: { status: "needs" } }]) assert.ok(Icons.MENUBAR_STATES.includes(M.iconState({ agents: a })));
});

test("the tray's picture: set only when the state or the bar's shade moved; a coloured one is not a template; a missing one keeps the plain glyph", () => {
  const set = [];
  class Tray { constructor(img) { this.img = img; } setToolTip() {} setContextMenu() {} setImage(img) { set.push([path.basename(img.p), img.template]); } destroy() {} }
  const Menu = { buildFromTemplate: (t) => t };
  const mk = (missing) => ({ createFromPath: (p) => ({ p, template: false, isEmpty: () => !fs.existsSync(p) || p.includes(missing), setTemplateImage(v) { this.template = v; } }) });
  let dark = false;
  const bar = createMenuBar({ Tray, Menu, nativeImage: mk("\0"), iconFile: path.join(DIR, "menubarTemplate.png"), dark: () => dark });
  bar.start({ agents: {} });
  assert.deepEqual(set, [], "no agent running: the picture it started with");
  bar.refresh({ agents: { A: { running: true, status: "working" } } });
  bar.refresh({ agents: { A: { running: true, status: "working" } }, link: { peers: [] } });
  assert.deepEqual(set, [["menubar-on-working-light.png", false]]);
  dark = true; bar.refresh({});
  bar.refresh({ agents: { A: { running: true, status: "needs" } } });
  bar.refresh({ agents: { A: { running: false } } });
  assert.deepEqual(set.slice(1), [["menubar-on-working-dark.png", false], ["menubar-on-needs-dark.png", false], ["menubarTemplate.png", true]]);
  bar.stop();
  const bare = createMenuBar({ Tray, Menu, nativeImage: mk("menubar-on"), iconFile: path.join(DIR, "menubarTemplate.png") });
  set.length = 0;
  bare.start({ agents: { A: { running: true, status: "needs" } } });
  assert.deepEqual(set, [["menubarTemplate.png", true]]);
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
  assert.equal(made[0].tip, "Switchboard");
  assert.equal(menus.length, 1);
  assert.equal(menus[0][0].label, "1 agent running · Not linked yet");
  assert.equal(menus[0][0].enabled, false);
  bar.refresh({ agents: { A: { running: true, status: "needs" } } }); // nothing a row shows moved
  assert.equal(menus.length, 1);
  bar.refresh({ link: { peers: [{ name: "Office Mac" }] } });
  assert.equal(menus.length, 2);
  assert.equal(menus[1][0].label, "1 agent running · Linked to Office Mac");
  const press = (item) => { if (item.submenu) item.submenu.forEach(press); else if (item.click) item.click(); };
  menus[1].forEach(press);
  assert.deepEqual(clicks, [["status", null], ["unlink", null], ["pair", null], ["update", "check"], ["restart", null], ["full", null], ["quit", null]]);
  assert.equal(bar.start(), true); // a second start makes no second icon
  assert.equal(made.length, 1);
  bar.stop();
  assert.equal(made[0].gone, true);
  const none = createMenuBar({ Tray, Menu, nativeImage, iconFile: path.join(DIR, "nope.png") });
  assert.equal(none.start({}), false); // no picture: no icon
  assert.equal(made.length, 1);
});

test("a Mac with a window: status with the waiting count, Open, Quit; the title is the Dock badge's number", () => {
  const agents = { A: { running: true, status: "needs" }, B: { running: true, status: "working" }, C: { running: false, status: "needs" } };
  assert.equal(M.fullStatusLine({}), "No agents running");
  assert.equal(M.fullStatusLine({ agents: { A: { running: true } } }), "1 agent running");
  assert.equal(M.fullStatusLine({ agents }), "2 agents running · 1 waiting on you");
  assert.equal(M.waitingTitle({}), "");
  assert.equal(M.waitingTitle({ agents }), "1");
  const rows = M.fullMenuModel({ agents });
  assert.deepEqual(rows.map((r) => (r.sep ? "-" : r.id)), ["status", "-", "open", "-", "quit"]);
  assert.equal(rows[0].enabled, false);
  assert.equal(rows[2].label, "Open Switchboard");
  assert.match(M.CLOSE_NOTICE.message, /still running/);
  assert.match(M.CLOSE_NOTICE.detail, /⌘Q/);
  assert.match(M.CLOSE_NOTICE.detail, /Settings › Quit and restart/);
});

test("the tray on a Mac with a window: its own rows, and the title set only when the count moved", () => {
  const made = [], menus = [], titles = [], clicks = [];
  class Tray { constructor() { made.push(this); } setToolTip() {} setContextMenu(m) { menus.push(m); } setTitle(t) { titles.push(t); } destroy() { this.gone = true; } }
  const Menu = { buildFromTemplate: (t) => t };
  const nativeImage = { createFromPath: () => ({ isEmpty: () => false, setTemplateImage() {} }) };
  const bar = createMenuBar({ Tray, Menu, nativeImage, iconFile: "x", model: M.fullMenuModel, title: M.waitingTitle, onClick: (id) => clicks.push(id) });
  assert.equal(bar.up(), false);
  assert.equal(bar.start({ agents: { A: { running: true } } }), true);
  assert.equal(bar.up(), true);
  assert.deepEqual(titles, []); // nobody waits: no words beside the icon, and none set
  assert.equal(menus[0][0].label, "1 agent running");
  bar.refresh({ agents: { A: { running: true, status: "needs" } } });
  assert.deepEqual(titles, ["1"]);
  assert.equal(menus[1][0].label, "1 agent running · 1 waiting on you");
  bar.refresh({ agents: { A: { running: true, status: "needs" } }, link: { peers: [] } }); // nothing shown moved
  assert.deepEqual([titles.length, menus.length], [1, 2]);
  bar.refresh({ agents: { A: { running: true, status: "idle" } } });
  assert.deepEqual(titles, ["1", ""]);
  for (const item of menus[2]) if (item.click) item.click();
  assert.deepEqual(clicks, ["status", "open", "quit"]);
  bar.stop();
  assert.equal(bar.up(), false);
  assert.equal(bar.start({ agents: { A: { running: true, status: "needs" } } }), true); // put up again: the count is set afresh
  assert.equal(titles.at(-1), "1");
});

test("Set Up the Full App: the confirm's words, and the config loses deviceOnly only (backup first, read back)", () => {
  assert.deepEqual(M.FULL_APP_CONFIRM.buttons, ["Set Up", "Cancel"]);
  assert.deepEqual(M.withFullApp({ deviceOnly: true, macName: "Studio Graphics Mac", addons: ["link"] }), { macName: "Studio Graphics Mac", addons: ["link"] });
  assert.deepEqual(M.withFullApp(null), {});
  const disk = { "/c/config.json": JSON.stringify({ deviceOnly: true, macName: "Studio Graphics Mac", roster: [{ key: "A" }] }) }, writes = [];
  const files = { read: (p) => { if (!(p in disk)) throw new Error("no file"); return disk[p]; }, writeAtomic: (p, t) => { writes.push(p); disk[p] = t; } };
  const before = disk["/c/config.json"];
  assert.deepEqual(M.saveFullApp({ files, configFile: "/c/config.json", now: () => 42 }), { ok: true });
  assert.deepEqual(writes, ["/c/config.json.before-cr-full-app-42", "/c/config.json"]); // the backup first
  assert.equal(disk["/c/config.json.before-cr-full-app-42"], before);
  assert.deepEqual(JSON.parse(disk["/c/config.json"]), { macName: "Studio Graphics Mac", roster: [{ key: "A" }] });
  // no file, a broken file, a write that did not take: said, nothing half done
  assert.equal(M.saveFullApp({ files, configFile: "/c/none.json", now: () => 1 }).ok, false);
  disk["/c/bad.json"] = "{";
  assert.equal(M.saveFullApp({ files, configFile: "/c/bad.json", now: () => 1 }).ok, false);
  assert.equal(disk["/c/bad.json"], "{");
  const stuck = { read: () => JSON.stringify({ deviceOnly: true }), writeAtomic: () => {} };
  assert.deepEqual(M.saveFullApp({ files: stuck, configFile: "/c/x.json", now: () => 1 }), { ok: false, error: "the change didn't save" });
  assert.equal(M.menuModel({ update: { kind: "relaunch", relaunching: true } }).find((r) => r.id === "full").enabled, false);
});

// ---- Devices: linked Macs and paired phones in one submenu (ruled 2026-12-13) ----
test("devices: 'Pair a Device' with none, 'Paired Devices' with one or more, each device with its own way out", () => {
  const none = M.devicesRow({ link: { peers: [] }, phones: [] });
  assert.equal(none.label, "Pair a Device");
  assert.deepEqual(none.submenu.map((r) => [r.id, r.label]), [["pair", "Link a Mac…"], ["pairPhone", "Pair a Phone…"]]);
  // No phone door on this Mac (phones null): no phone row to offer.
  assert.deepEqual(M.devicesRow({ link: null, phones: null }).submenu.map((r) => r.id), ["pair"]);
  const at = Date.parse("2026-12-13T13:00:00Z"); // 7:00 AM Central
  const some = M.devicesRow({ link: { peers: [{ name: "Laptop" }, { name: "Old Mac", gone: true }] }, phones: [{ id: "c1", device: "iPhone", addedAt: at }, { id: "c2", device: "Phone", addedAt: null }] });
  assert.equal(some.label, "Paired Devices");
  assert.deepEqual(some.submenu.map((r) => (r.sep ? "-" : r.label)),
    ["Laptop", "Old Mac · No Longer Linked", "iPhone · Paired Dec 13", "Phone", "-", "Link a Mac…", "Pair a Phone…"]);
  assert.deepEqual(some.submenu[0].submenu, [{ id: "unlink", label: "Unlink…", enabled: true, name: "Laptop" }]);
  assert.equal(some.submenu[1].submenu[0].label, "Remove…");
  assert.deepEqual(some.submenu[2].submenu, [{ id: "forgetPhone", label: "Remove…", enabled: true, cred: "c1", device: "iPhone" }]);
  // A phone alone is enough for "Paired Devices".
  assert.equal(M.devicesRow({ link: null, phones: [{ id: "c1", device: "iPhone", addedAt: at }] }).label, "Paired Devices");
  // The day is the Mac's own: 4:30 AM UTC on the 14th is still the 13th in Central.
  assert.match(M.devicesRow({ phones: [{ id: "c", device: "iPad", addedAt: Date.parse("2026-12-14T04:30:00Z") }] }).submenu[0].label, /Paired Dec 13$/);
});

test("devices: each removal asks first, the removal the default and Cancel on Escape", () => {
  for (const q of [M.unlinkConfirm("Laptop"), M.forgetPhoneConfirm("iPhone")]) { assert.equal(q.buttons[1], "Cancel"); assert.ok(q.detail); }
  assert.equal(M.unlinkConfirm("Laptop").message, "Unlink Laptop?");
  assert.equal(M.forgetPhoneConfirm("iPhone").message, "Remove this iPhone?");
});

test("devices: the tray draws the submenu, hands a device's click its row, and follows the list", () => {
  const built = [], clicks = [];
  const Tray = function () { this.setToolTip = () => {}; this.setTitle = () => {}; this.destroy = () => {}; this.setContextMenu = (m) => built.push(m); };
  const bar = createMenuBar({ Tray, Menu: { buildFromTemplate: (t) => t }, onClick: (id, row) => clicks.push([id, row.cred || row.name || null]),
    nativeImage: { createFromPath: () => ({ isEmpty: () => false, setTemplateImage: () => {} }) }, iconFile: "x" });
  bar.start({ phones: [] });
  const first = built[0].find((r) => r.label === "Pair a Device");
  assert.equal(first.click, undefined, "a submenu's own row is not a click");
  first.submenu.find((r) => r.label === "Pair a Phone…").click();
  bar.refresh({ phones: [{ id: "c1", device: "iPhone", addedAt: null }] });
  assert.equal(built.length, 2, "a phone paired: the menu is set again");
  const dev = built[1].find((r) => r.label === "Paired Devices");
  dev.submenu.find((r) => r.label === "iPhone").submenu[0].click();
  assert.deepEqual(clicks, [["pairPhone", null], ["forgetPhone", "c1"]]);
});

test("main hands each Devices click on: the panel by kind, and a removal only after the user's yes", () => {
  const src = fs.readFileSync(path.join(__dirname, "../src/main/main.js"), "utf8");
  assert.match(src, /if \(id === "pair"\) pairPanel\.show\("mac"\);/);
  assert.match(src, /id === "pairPhone"\) pairPanel\.show\("phone"\)/);
  assert.match(src, /const unlinkMac = \(name\) => confirmThen\(MBW\.unlinkConfirm\(name\)/);
  assert.match(src, /const removePhone = \(row\) => confirmThen\(MBW\.forgetPhoneConfirm\(row\.device\)/);
  assert.match(src, /if \(r && r\.response === 0\) go\(\);/);
  assert.match(src, /phone\.auth\.onPhones\(\(\) => bar\.refresh\(\{ phones: phonesNow\(\) \}\)\)/);
});

// Agents in the menu (ruled 2026-12-21): a row per agent, its state under its name, a click opens its Terminal.
test("agent rows: roster order, state words, only this Mac's live panes can open", () => {
  const names = { A: "Graphics", B: "B Books", C: "Notes" };
  const agents = { A: { status: "working" }, B: { status: "needs" }, C: { status: "read", running: false } };
  const rows = M.agentRows({ agents, names, local: ["A", "B", "C"] });
  assert.deepEqual(rows.map((r) => [r.key, r.label, r.sublabel, r.enabled]),
    [["A", "Graphics", "Working", true], ["B", "B Books", "Waiting on you", true], ["C", "Notes", "Offline", false]]);
  assert.equal(M.agentRows({ agents, names, local: ["B"] })[0].enabled, false, "no pane here: listed, not openable");
  assert.equal(M.agentState({ status: "done" }), "Idle");
  const ids = M.menuModel({ agents, names, local: ["A"] }).map((r) => (r.sep ? "-" : r.id));
  assert.deepEqual(ids.slice(0, 6), ["status", "-", "agent", "agent", "agent", "-"]);
  assert.ok(!M.menuModel({}).some((r) => r.id === "agent"), "no agents: no rows and no extra line");
});

test("tray draws an agent's state as the row's sublabel", () => {
  let tpl = null;
  const bar = createMenuBar({ Tray: class { setToolTip() {} setContextMenu() {} setTitle() {} }, Menu: { buildFromTemplate: (t) => { tpl = t; return t; } },
    nativeImage: { createFromPath: () => ({ isEmpty: () => false, setTemplateImage() {} }) }, iconFile: "x" });
  bar.start({ agents: { A: { status: "working" } }, names: { A: "Graphics" }, local: ["A"] });
  const row = tpl.find((i) => i.label === "Graphics");
  assert.equal(row.sublabel, "Working");
  assert.equal(row.enabled, true);
});

test("the bar's shade: asked of macOS only while a coloured picture is up; a moved answer redraws; no answer falls back to the Mac's appearance", () => {
  const { createBarShade, parse, SCRIPT, OSASCRIPT } = require("../src/main/barshade");
  assert.equal(parse("dark\n"), "dark"); assert.equal(parse("light"), "light"); assert.equal(parse("unknown\n"), ""); assert.equal(parse(""), ""); assert.equal(parse("darker"), "");
  assert.match(SCRIPT, /statusItemWithLength\(0\)/, "an empty zero-width item");
  assert.match(SCRIPT, /removeStatusItem/, "removed before it exits");
  const calls = [], ticks = [], cleared = []; let answer = [null, "dark\n"], changed = 0, sysDark = false;
  const execFile = (bin, args, opts, cb) => { calls.push([bin, args.slice(0, 3).join(" "), opts.timeout]); cb(...answer); };
  const timers = { setInterval: (fn, ms) => { ticks.push([fn, ms]); return { unref() {} }; }, clearInterval: (h) => cleared.push(h) };
  const shade = createBarShade({ execFile, fallback: () => sysDark, onChange: () => changed++, every: 30000, timers });
  assert.equal(shade.dark(), false, "nothing asked yet: the Mac's appearance");
  sysDark = true; assert.equal(shade.dark(), true);
  shade.nudge(); assert.equal(calls.length, 0, "nothing watching: nothing asked");
  shade.watch(true); shade.watch(true);
  assert.deepEqual(calls, [[OSASCRIPT, "-l JavaScript -e", 8000]]);
  assert.equal(ticks.length, 1); assert.equal(ticks[0][1], 30000);
  assert.equal(changed, 1); assert.equal(shade.dark(), true);
  answer = [null, "light\n"]; ticks[0][0]();
  assert.equal(changed, 2); assert.equal(shade.dark(), false, "Dark Mode over a light wallpaper: a light bar");
  ticks[0][0](); assert.equal(changed, 2, "the same answer redraws nothing");
  answer = [new Error("timed out"), ""]; shade.nudge();
  assert.equal(changed, 2); assert.equal(shade.dark(), false, "a read that did not run keeps the last answer");
  answer = [null, "unknown\n"]; shade.nudge();
  assert.equal(changed, 3); assert.equal(shade.dark(), true, "an item macOS never placed: the Mac's appearance again");
  shade.watch(false); shade.watch(false);
  assert.equal(cleared.length, 1); assert.equal(shade.watching(), false);

  // The tray says when the shade matters, and draws the other picture when asked to refresh after it moved.
  const set = [], watched = [];
  class Tray { setToolTip() {} setContextMenu() {} setImage(img) { set.push(path.basename(img.p)); } destroy() {} }
  const nativeImage = { createFromPath: (p) => ({ p, isEmpty: () => !fs.existsSync(p), setTemplateImage() {} }) };
  let dark = true;
  const bar = createMenuBar({ Tray, Menu: { buildFromTemplate: (r) => r }, nativeImage, iconFile: path.join(DIR, "menubarTemplate.png"), dark: () => dark, watch: (on) => watched.push(on) });
  bar.start({ agents: {} });
  assert.deepEqual(watched, [false], "the plain glyph is a template: macOS tints it");
  bar.refresh({ agents: { A: { running: true, status: "working" } } });
  assert.equal(watched.at(-1), true);
  dark = false; bar.refresh();
  assert.deepEqual(set, ["menubar-on-working-dark.png", "menubar-on-working-light.png"]);
  bar.stop();
  assert.equal(watched.at(-1), false);
});
