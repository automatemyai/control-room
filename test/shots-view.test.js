"use strict";
// The Screenshots list (src/renderer/shots.js, SPEC "Screenshots") in a sandbox, with notes.js for the sheet's host:
// a tile is its picture with no word buttons, the top level reads by day, the sheet carries the tools and follows a
// file into Keep/, Send to attaches and never sends, Delete closes what was open on the file.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const SRC = path.join(__dirname, "..", "src");
const read = (f) => fs.readFileSync(path.join(SRC, f), "utf8");
const NOW = Date.parse("2026-11-30T22:05:00Z");   // Mon 4:05 PM CST
const tick = () => new Promise((r) => setImmediate(r));

function el(id) {
  return { id, hidden: false, textContent: "", innerHTML: "", dataset: {}, style: { setProperty() {} }, isConnected: true, className: "",
    setAttribute() {}, remove() { this.gone = true; }, classList: { toggle() {}, add() {}, remove() {} }, focus() {} };
}

function make({ phone = false, on = true, act = async () => ({ ok: true }) } = {}) {
  const els = Object.fromEntries(["app", "notes", "nt-toggle", "nt-count", "nt-list", "nt-cap-err", "nt-box", "nt-sheet", "sh-list", "sh-body"].map((id) => [id, el(id)]));
  let items = [
    { name: "a <1>.png", kind: "image", kept: false, cloud: false, at: NOW - 60000, thumb: "data:a" },
    { name: "clip.mov", kind: "video", kept: false, cloud: false, at: NOW - 86400000, thumb: "data:b" },
    { name: "late.png", kind: "image", kept: false, cloud: true, at: NOW - 86400000, thumb: null },
    { name: "old.png", kind: "image", kept: true, cloud: false, at: NOW - 40 * 86400000, thumb: "data:c" },
  ];
  const handlers = {}, calls = [], timers = [], drafts = {};
  class FakeDate extends Date { static now() { return NOW; } }
  const cr = {
    notes: async () => ({ mine: [], lanes: [], history: [] }), setSetting() {},
    shots: async () => ({ items }),
    shotAct: async (a, name, kept) => {
      calls.push([a, name, kept]);
      const r = await act(a, name, kept);
      if (r.ok && (a === "keep" || a === "unkeep")) items = items.map((i) => (i.name === name ? { ...i, kept: a === "keep" } : i));
      return r.ok && a === "attach" ? { ok: true, path: "/up/" + name } : r;
    },
  };
  const doc = {};
  const ctx = vm.createContext({
    document: Object.assign(doc, { getElementById: (id) => els[id] || null, addEventListener: (n, f) => { (handlers[n] = handlers[n] || []).push(f); },
      createElement: () => el(""), body: { appendChild: (n) => { els[n.id] = n; n.remove = () => { delete els[n.id]; }; } } }),
    window: phone ? { cr, CR_PHONE: true } : { cr }, setInterval: () => 0, setTimeout: (f) => { timers.push(f); return timers.length; }, clearTimeout() {}, Date: FakeDate, console, Intl,
    esc: (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])),
    CRState: { rowTime: () => "" }, CRUi: { mark: require("../src/lib/ui.js").mark, sidebarOrder: (r) => r, gestureAxis: require("../src/lib/ui.js").gestureAxis }, CRHold: { busy: () => false, later() {}, keepFocus: (e, f) => f() },
    roster: [{ key: "lane-d", letter: "D", name: "Leasing" }, { key: "lane-g", letter: "G", name: "Field" }], settings: {}, focusedId: null,
    draft: (k) => (drafts[k] = drafts[k] || { files: [] }), openByKey: (k) => calls.push(["openByKey", k]), openHere: (k) => calls.push(["openHere", k]), syncComposer() {},
  });
  for (const f of ["lib/notes.js", "renderer/notes.js", "lib/shots.js", "renderer/shots.js"]) vm.runInContext(read(f), ctx);
  const run = (code) => vm.runInContext(code, ctx);
  if (on) run("sh.on = true");   // Screenshots is off until main's state says a folder is set
  const click = (attrs) => {
    const b = { dataset: attrs, title: "", isConnected: true, classList: { add() {}, remove() {} }, querySelector: () => null };
    const target = { closest: (sel) => (sel.includes("[data-sh]") && attrs.sh ? b : null) };
    for (const f of handlers.click) f({ target, stopPropagation() {}, preventDefault() {} });
    return b;
  };
  const fire = (name, e) => { for (const f of handlers[name] || []) f(e); return e; };
  return { els, calls, drafts, timers, run, click, fire, doc, open: async () => { run(`nt.open = true; ${phone ? 'sh.side = "shots";' : ""} shLoad()`); await tick(); } };
}

test("a tile is its picture: time on it, icons not words, the top level by day, Kept in its fold", async () => {
  const m = make(); await m.open();
  const h = m.els["sh-list"].innerHTML;
  assert.match(h, /<div class="sh-day"><span>Today<\/span><span class="sh-n">1<\/span><\/div>/);
  assert.match(h, /<div class="sh-day"><span>Yesterday<\/span><span class="sh-n">2<\/span><\/div>/);
  assert.match(h, /<span class="sh-time">4:04 PM<\/span>/);
  assert.ok(h.includes("a &lt;1&gt;.png") && !h.includes("a <1>.png"), "file names are escaped");
  assert.ok(!h.includes("sh-acts") && !/>(Send to…|Keep|Unkeep|Delete|Finder|Copy)</.test(h), "no word buttons on a tile");
  assert.equal((h.match(/class="sh-hover/g) || []).length, 2, "the Mac's hover icons, none on a file still downloading");
  assert.equal((h.match(/data-sh="copy"/g) || []).length, 1, "Copy is for pictures");
  assert.ok(h.includes("Downloading…") && !h.includes("sh-kept"));
  m.click({ sh: "kept" });
  assert.match(m.els["sh-list"].innerHTML, /class="sh-kept"[^]*<span class="sh-time">Oct 21<\/span>/);
});

test("the Mac: Send shows the letters under the picture; a letter attaches, opens the lane and sends nothing", async () => {
  const m = make(); await m.open();
  m.click({ sh: "pick", id: "t/a <1>.png" });
  assert.match(m.els["sh-list"].innerHTML, /class="sh-hover sh-on"[^]*<div class="sh-pick"><button type="button" data-sh="to" data-id="t\/a &lt;1&gt;.png" data-key="lane-d"/);
  m.click({ sh: "to", id: "t/a <1>.png", key: "lane-d" });
  await tick(); await tick();
  assert.deepEqual(m.calls, [["attach", "a <1>.png", false], ["openByKey", "lane-d"]]);
  assert.deepEqual(JSON.parse(JSON.stringify(m.drafts["lane-d"].files)), [{ name: "a <1>.png", path: "/up/a <1>.png", src: "data:a" }]);
  assert.ok(!m.els["sh-list"].innerHTML.includes('class="sh-pick"'));
});

test("the sheet: head, Send to, the Mac's rows, Delete alone in red; Keep moves the file and the sheet follows", async () => {
  const m = make(); await m.open();
  m.click({ sh: "sheet", id: "t/a <1>.png" });
  let s = m.els["nt-sheet"].innerHTML;
  assert.deepEqual([m.run("ntSheetUp()"), m.els["nt-sheet"].dataset.owner], [true, "sh"]);
  assert.match(s, /<div class="sh-head-t">Today, 4:04 PM<\/div><div class="sh-head-s">Screenshot · goes away Dec 30 unless kept<\/div>/);
  assert.match(s, /Send to<\/div><div class="nt-to nt-send"><div class="nt-to-[ln]"><button type="button" data-sh="to"/);
  assert.deepEqual([...s.matchAll(/class="nt-row-t">([^<]+)</g)].map((x) => x[1]), ["Show in Finder", "Copy", "Keep", "Delete"]);
  assert.match(s, /<div class="nt-rows"><button type="button" class="nt-red" data-sh="del"/);
  assert.ok(m.els["sh-list"].innerHTML.includes('data-sh="sheet" data-id="t/a &lt;1&gt;.png" aria-label="More" title="More" aria-expanded="true"'));
  m.click({ sh: "keep", id: "t/a <1>.png" });
  await tick(); await tick();
  s = m.els["nt-sheet"].innerHTML;
  assert.equal(m.run("sh.sheet"), "k/a <1>.png");
  assert.ok(s.includes("Screenshot · Kept") && s.includes(">Unkeep<") && s.includes('data-sh="unkeep" data-id="k/a &lt;1&gt;.png"'));
  m.click({ sh: "sheet-x" });
  assert.deepEqual([m.run("ntSheetUp()"), m.run("sh.sheet"), m.els["nt-sheet"].hidden], [false, null, true]);
});

test("the sheet: a refusal stays in it and under the tile; Delete closes it and leaves the Undo tile", async () => {
  const m = make({ act: async (a) => (a === "attach" ? { ok: false, error: "No <room>." } : { ok: true }) }); await m.open();
  m.click({ sh: "sheet", id: "t/clip.mov" });
  assert.ok(m.els["nt-sheet"].innerHTML.includes("Recording · goes away Dec 29 unless kept") && !m.els["nt-sheet"].innerHTML.includes(">Copy<"));
  m.click({ sh: "to", id: "t/clip.mov", key: "lane-g" });
  await tick(); await tick();
  assert.ok(m.els["nt-sheet"].innerHTML.includes('<div class="sh-err" role="alert">No &lt;room&gt;.</div>') && m.els["sh-list"].innerHTML.includes("No &lt;room&gt;."));
  assert.ok(m.run("ntSheetUp()") && !m.calls.some((c) => c[0] === "openByKey"));
  m.click({ sh: "del", id: "t/clip.mov" });
  assert.equal(m.run("ntSheetUp()"), false);
  assert.match(m.els["sh-list"].innerHTML, /class="sh-tile sh-gone" style="aspect-ratio:1.333"><span>Deleted<\/span> · <button type="button" data-sh="undo" data-id="t\/clip.mov">Undo/);
  assert.ok(!m.calls.some((c) => c[0] === "trash"), "nothing goes to the Trash before the Undo runs out");
});

test("the phone: a ⋯ on the tile, no hover icons; its sheet saves to Photos; the viewer always shows Send to", async () => {
  const m = make({ phone: true }); await m.open();
  const h = m.els["sh-list"].innerHTML;
  assert.ok(!h.includes("sh-hover") && !h.includes("draggable=\"true\""));
  assert.match(h, /<div class="sh-cap"><span class="sh-time">4:04 PM<\/span><button type="button" class="sh-more" data-sh="sheet"/);
  assert.ok(h.includes('src="/api/shot/t/0/a%20%3C1%3E.png?at='));
  m.click({ sh: "sheet", id: "t/a <1>.png" });
  assert.deepEqual([...m.els["nt-sheet"].innerHTML.matchAll(/class="nt-row-t">([^<]+)</g)].map((x) => x[1]), ["Save to Photos", "Keep", "Delete"]);
  m.click({ sh: "open", id: "t/a <1>.png" });
  assert.equal(m.run("ntSheetUp()"), false, "the viewer takes the sheet down");
  const v = m.els["sh-view"].innerHTML;
  assert.match(v, /<span class="sh-view-t">Today, 4:04 PM<\/span>/);
  assert.match(v, /<div class="sh-view-lab">Send to<\/div><div class="sh-pick"><button type="button" data-sh="to"/);
  assert.deepEqual([...v.matchAll(/<\/svg><span>([^<]+)<\/span><\/button>/g)].map((x) => x[1]), ["Save to Photos", "Keep", "Delete"]);
  m.click({ sh: "keep", id: "t/a <1>.png" });
  await tick(); await tick();
  assert.equal(m.run("sh.view"), "k/a <1>.png");
  assert.ok(m.els["sh-view"].innerHTML.includes(">Unkeep<"));
  m.click({ sh: "del", id: "k/a <1>.png" });
  assert.deepEqual([m.run("sh.view"), m.els["sh-view"]], [null, undefined]);
});

test("the phone's viewer: a sideways swipe steps through the screenshots, kept ones apart; ends, the edge and a short drag stay", async () => {
  const m = make({ phone: true }); await m.open();
  m.run("globalThis.requestAnimationFrame = (f) => f()");
  m.click({ sh: "open", id: "t/a <1>.png" });
  const body = { style: {}, contains: (t) => t === "pic" };
  const swipe = (from, to, { target = "pic", fingers = 1, dy = 0 } = {}) => {
    m.els["sh-view"].querySelector = () => body;
    const touches = (x, y) => Array.from({ length: fingers }, () => ({ clientX: x, clientY: y }));
    let stopped = false;
    m.fire("touchstart", { target, touches: touches(from, 300), timeStamp: 0 });
    m.fire("touchmove", { target, touches: touches((from + to) / 2, 300 + dy / 2), timeStamp: 200, preventDefault() { stopped = true; } });
    m.fire("touchmove", { target, touches: touches(to, 300 + dy), timeStamp: 400, preventDefault() { stopped = true; } });
    m.fire("touchend", { target, touches: [] });
    while (m.timers.length) m.timers.shift()();
    return stopped;
  };
  assert.deepEqual(JSON.parse(JSON.stringify(m.run("shViewIds()"))), ["t/a <1>.png", "t/clip.mov", "t/late.png"]);
  assert.equal(swipe(300, 100), true, "a sideways drag is ours, the page does not scroll");
  assert.equal(m.run("sh.view"), "t/clip.mov");
  assert.ok(m.els["sh-view"].innerHTML.includes("Videos play in Photos"));
  swipe(300, 100);
  assert.equal(m.run("sh.view"), "t/late.png");
  swipe(300, 100);
  assert.equal(m.run("sh.view"), "t/late.png", "the last one: nothing past it, Kept is not next");
  assert.equal(body.style.transform, "", "it springs back");
  swipe(100, 300);
  assert.equal(m.run("sh.view"), "t/clip.mov", "a swipe right goes back");
  swipe(300, 260);
  assert.equal(m.run("sh.view"), "t/clip.mov", "a short slow drag springs back");
  swipe(20, 300);
  assert.equal(m.run("sh.view"), "t/clip.mov", "the left edge is Back's");
  swipe(300, 100, { target: "foot" });
  swipe(300, 100, { fingers: 2 });
  assert.equal(swipe(300, 290, { dy: 200 }), false, "an up-and-down drag is left alone");
  assert.equal(m.run("sh.view"), "t/clip.mov", "off the picture, two fingers, up and down: no step");
  m.click({ sh: "pick", id: "t/clip.mov" });
  swipe(100, 300);
  assert.deepEqual([m.run("sh.view"), m.run("sh.pick")], ["t/a <1>.png", null]);
  swipe(100, 300);
  assert.equal(m.run("sh.view"), "t/a <1>.png", "the first one: nothing before it");
  // a kept one steps through Kept only; one waiting on its Undo is skipped
  m.run('sh.view = "k/old.png"');
  assert.deepEqual(JSON.parse(JSON.stringify(m.run("shViewIds()"))), ["k/old.png"]);
  m.run('sh.view = "t/a <1>.png"; sh.gone["t/clip.mov"] = 1');
  swipe(300, 100);
  assert.equal(m.run("sh.view"), "t/late.png");
  // the Mac has no viewer and takes no swipe
  const mac = make(); await mac.open();
  mac.run('sh.view = "t/a <1>.png"'); mac.els["sh-view"] = { querySelector: () => body };
  mac.fire("touchstart", { target: "pic", touches: [{ clientX: 300, clientY: 300 }], timeStamp: 0 });
  mac.fire("touchmove", { target: "pic", touches: [{ clientX: 100, clientY: 300 }], timeStamp: 300, preventDefault() {} });
  mac.fire("touchend", { touches: [] });
  assert.equal(mac.run("sh.view"), "t/a <1>.png");
});

// The Mac's menu beside the tile (notes.js ntPopPlace): the host as a 300 x 600 panel at the screen's right, the menu 230 x 200.
function menuHost(m) {
  const box = { style: {}, offsetWidth: 230, offsetHeight: 200 }, on = new Set(), host = m.els["nt-sheet"];
  host.classList = { on, toggle: (c, v) => { if (v) on.add(c); else on.delete(c); } };
  host.querySelector = () => box;
  host.getBoundingClientRect = () => ({ top: 0, left: 1000, width: 300, height: 600 });
  return { box, on };
}
const tileAt = (id, x, y) => ({ clientX: x, clientY: y, prevented: 0, preventDefault() { this.prevented++; },
  target: { closest: (sel) => (id && sel.includes("data-sh-drag") ? { dataset: { shDrag: id } } : null) } });

test("the Mac: the sheet is a menu beside its tile, without the picture; a right-click opens it at the pointer", async () => {
  const m = make(); await m.open();
  const { box, on } = menuHost(m), asked = [];
  let btn = { getBoundingClientRect: () => ({ top: 100, bottom: 122, right: 1290 }) };
  m.doc.querySelector = (sel) => { asked.push(sel); return btn; };
  m.click({ sh: "sheet", id: "t/a <1>.png" });
  const s = m.els["nt-sheet"].innerHTML;
  assert.ok(on.has("nt-pop") && !s.includes("<img") && s.includes('<div class="sh-head-t">Today, 4:04 PM</div>'), "the picture is beside it: the menu leaves it out");
  assert.equal(asked.at(-1), '#sh-list [data-sh="sheet"][data-id="t/a <1>.png"]');
  assert.deepEqual([box.style.top, box.style.left], ["126px", "60px"], "under the ⋯, its right edge on the ⋯'s");
  assert.equal(m.run("shMoreSel(" + JSON.stringify('t/a"b\\c.png') + ")"), '#sh-list [data-sh="sheet"][data-id="t/a\\"b\\\\c.png"]', "a name's quote cannot end the selector");
  // A right-click on another tile: that tile's menu, at the pointer, flipped above it near the panel's foot.
  const e = m.fire("contextmenu", tileAt("t/clip.mov", 1100, 500));
  assert.deepEqual([e.prevented, m.run("sh.sheet"), m.run("JSON.stringify(sh.pop)")], [1, "t/clip.mov", '{"x":1100,"y":500}']);
  assert.ok(m.els["nt-sheet"].innerHTML.includes("Recording · goes away"));
  assert.deepEqual([box.style.top, box.style.left], ["296px", "62px"]);
  // The ⋯ after a right-click hangs the menu from the ⋯ again; a scroll of the list shuts it.
  m.click({ sh: "sheet", id: "t/a <1>.png" });
  assert.deepEqual([m.run("sh.pop"), box.style.top], [null, "126px"]);
  m.fire("scroll", { target: m.els["nt-list"] });
  assert.equal(m.run("ntSheetUp()"), true, "the notes list scrolling is not this list");
  m.fire("scroll", { target: m.els["sh-list"] });
  assert.deepEqual([m.run("ntSheetUp()"), m.run("sh.sheet")], [false, null]);
  // No menu for a tile with nothing to act on, and a tile kept into the folded Kept takes its ⋯ menu with it.
  assert.equal(m.fire("contextmenu", tileAt(null, 5, 5)).prevented, 0);
  assert.equal(m.fire("contextmenu", tileAt("t/nope.png", 5, 5)).prevented, 0);
  m.click({ sh: "sheet", id: "t/a <1>.png" });
  btn = null;
  m.click({ sh: "keep", id: "t/a <1>.png" });
  await tick(); await tick();
  assert.deepEqual([m.run("ntSheetUp()"), m.run("sh.sheet")], [false, null]);
});

test("the phone: the sheet keeps its picture and stays a bottom sheet; a long press opens no menu", async () => {
  const m = make({ phone: true }); await m.open();
  const { on } = menuHost(m);
  m.click({ sh: "sheet", id: "t/a <1>.png" });
  assert.ok(m.els["nt-sheet"].innerHTML.includes('<div class="sh-head"><img src="/api/shot/t/0/') && !on.has("nt-pop"));
  m.click({ sh: "sheet-x" });
  assert.deepEqual([m.fire("contextmenu", tileAt("t/a <1>.png", 5, 5)).prevented, m.run("sh.sheet")], [0, null]);
});

test("the styles: no dead word-button rules left anywhere", () => {
  for (const f of ["renderer/shots.css", "phone/phone.css", "renderer/themes/aquarium/theme.css", "renderer/shots.js"]) assert.ok(!read(f).includes("sh-acts"), f);
  assert.match(read("renderer/shots.js"), /#notes \[data-sh\], #sh-view \[data-sh\], #nt-sheet \[data-sh\]/);
});

test("a tile takes its picture's own shape within limits, in two columns filled shortest first", async () => {
  const S = require("../src/lib/shots.js");
  assert.deepEqual(S.boxOf(1.6), { ratio: 1.6, whole: false });
  assert.deepEqual(S.boxOf(0.46), { ratio: 0.75, whole: false }, "a phone's tall shot: 3:4, cut from the top");
  assert.deepEqual(S.boxOf(6), { ratio: 2, whole: true }, "a strip: a 2:1 tile showing all of it");
  for (const bad of [null, undefined, 0, -1, NaN, "2"]) assert.deepEqual(S.boxOf(bad), { ratio: 1.333, whole: false });
  // Tall, then three wide: the wide ones stack beside the tall one instead of leaving a hole under it.
  const cols = S.columns([{ n: 1, ratio: 0.75 }, { n: 2, ratio: 2 }, { n: 3, ratio: 2 }, { n: 4, ratio: 2 }, { n: 5, ratio: 2 }]);
  assert.deepEqual(cols.map((c) => c.map((i) => i.n)), [[1, 5], [2, 3, 4]]);
  assert.deepEqual(S.columns([]), [[], []]);
  const m = make();
  m.run(`window.cr.shots = async () => ({ items: [
    { name: "strip.png", kind: "image", kept: false, cloud: false, at: ${NOW - 60000}, thumb: "data:a", ratio: 5 },
    { name: "tall.png", kind: "image", kept: false, cloud: false, at: ${NOW - 120000}, thumb: "data:b", ratio: 0.5 },
    { name: "plain.png", kind: "image", kept: false, cloud: false, at: ${NOW - 180000}, thumb: "data:c", ratio: 1.6 } ] })`);
  await m.open();
  const h = m.els["sh-list"].innerHTML;
  assert.match(h, /<div class="sh-grid"><div class="sh-col">.*strip\.png.*plain\.png.*<\/div><div class="sh-col">.*tall\.png/);
  assert.ok(h.includes('<div class="sh-pic sh-whole" style="aspect-ratio:2">'));
  assert.ok(h.includes('<div class="sh-pic" style="aspect-ratio:0.75">') && h.includes('<div class="sh-pic" style="aspect-ratio:1.6">'));
});

// ---------- off by default (SPEC "Screenshots" › Off) ----------
const SH_OFF_PARTS = ["sh-toggle", "sh-swap", "sh-split", "sh-bar-notes"];
function makeOff(opts) {
  const m = make({ on: false, ...opts });
  for (const id of SH_OFF_PARTS) m.els[id] = el(id);
  m.run("globalThis.shReads = 0; window.cr.shots = async () => { globalThis.shReads++; return { items: [] }; }");
  return m;
}

test("off: no icon, swap, divider, part or fold bar; Notes is never folded away; the folder is never read", async () => {
  const m = makeOff();
  m.run('nt.open = true; shTake({ shots: null, settings: { sideFold: "notes", sideOrder: "shots" } })');
  await tick();
  for (const id of [...SH_OFF_PARTS, "sh-body"]) assert.equal(m.els[id].hidden, true, id);
  assert.equal(m.els.notes.dataset.fold, undefined, "a saved fold counts for nothing");
  assert.deepEqual([m.run("shOn()"), m.run('shFolded("notes")'), m.run("shShowing()")], [false, false, false]);
  m.run('shTab("shots"); shShow("shots"); shLoad(); shOpened(true)');
  await tick();
  assert.equal(m.run("shReads"), 0);
  assert.equal(m.run("shRecent(8).length"), 0);
  // Turned on (the config names a folder, the app restarted): everything comes back, the saved fold with it.
  m.run("shTake({ shots: { rev: 1 }, settings: {} })");
  await tick();
  for (const id of [...SH_OFF_PARTS, "sh-body"]) assert.equal(m.els[id].hidden, false, id);
  assert.equal(m.els.notes.dataset.fold, "notes");
  assert.deepEqual([m.run("shOn()"), m.run("shReads")], [true, 1]);
  // And off again closes what was open on a screenshot.
  m.run('sh.sheet = "t/a.png"; sh.pick = "t/a.png"; shTake({ shots: null })');
  assert.deepEqual([m.run("sh.sheet"), m.run("sh.pick"), m.run("sh.items"), m.els["sh-body"].hidden], [null, null, null, true]);
});

test("off on the phone: no Screenshots tab, and the Notes screen never turns to its Screenshots side", async () => {
  const m = makeOff({ phone: true });
  m.run("nt.open = true; shTake({ shots: null })");
  m.run('shTab("shots")');
  await tick();
  assert.deepEqual([m.els["sh-toggle"].hidden, m.els["sh-body"].hidden, m.run("shSide()"), m.run("shReads")], [true, true, "notes", 0]);
  m.run("shTake({ shots: { rev: 1 } })");
  m.run('shTab("shots")');
  await tick();
  assert.deepEqual([m.els["sh-toggle"].hidden, m.els["sh-body"].hidden, m.run("shSide()"), m.run("shReads")], [false, false, "shots", 1]);
});

test("off: the + menu's row and Find's action ask shOn(), and the hidden controls take no room", () => {
  assert.match(read("renderer/picker.js"), /\.\.\.\(typeof shOn === "function" && shOn\(\) \? \[CRUi\.PLUS_SHOTS\] : \[\]\),/);
  assert.match(read("renderer/search.js"), /x\.id !== "shots" \|\| \(typeof shOn === "function" && shOn\(\)\)/);
  assert.match(read("renderer/shots.css"), /#sh-toggle\[hidden\], #sh-swap\[hidden\], #sh-split\[hidden\], #sh-bar-notes\[hidden\] \{ display: none; \}/);
  for (const page of ["renderer/index.html", "phone/index.html"]) assert.ok(read(page).includes('id="sh-body"'), page);
  assert.ok(read("phone/index.html").includes('id="sh-toggle"') && !read("renderer/index.html").includes('id="sh-toggle"'), "the Screenshots tab is the phone's; the Mac has one sidebar button");
});
