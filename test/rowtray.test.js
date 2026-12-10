"use strict";
// A row's swipe tray on the Mac (src/renderer/rowtray.js, SPEC "Sidebar · Swipe a row", gesture G1): a two-finger
// swipe left on a sidebar row uncovers Mute, Compact and Broadcast; a swipe right, a click elsewhere, Esc or a scroll
// closes it; a redraw of the sidebar keeps it open; the phone's page runs none of it.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const U = require("../src/lib/ui");
const CODE = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "rowtray.js"), "utf8");

function page({ phone = false } = {}) {
  const on = {}, calls = [], made = [];
  const mk = (extra = {}) => Object.assign({ style: {}, dataset: {}, isConnected: true, offsetLeft: 8, offsetTop: 40, offsetHeight: 46, offsetWidth: 256, offsetParent: null,
    setAttribute() {}, remove() { this.isConnected = false; calls.push("tray removed"); }, querySelector: () => null }, extra);
  const state = { rows: {} };
  const draw = () => { state.rows = {}; for (const k of ["A", "B"]) { state.rows[k] = mk(); state.rows[k].dataset.id = k; } for (const t of made) t.isConnected = false; };
  draw();
  const box = { clientWidth: 272, appendChild(t) { t.isConnected = true; }, querySelectorAll: () => Object.values(state.rows) };
  const document = { addEventListener: (n, f) => { (on[n] = on[n] || []).push(f); }, getElementById: () => box,
    createElement: () => { const t = mk(); made.push(t); return t; } };
  const bc = { open: false, kind: "", picked: null };
  const ctx = { document, CRUi: U, window: phone ? { CR_PHONE: true } : {}, byKey: { A: { name: "Lane A" } }, muted: {}, ICON: { bell: "<bell>", bellOff: "<belloff>" },
    ringSvg: (p) => `<ring ${p}>`, rec: () => ({ ctx: { pct: 61 } }), setTimeout: (f) => f(), bc,
    toggleMute: (k) => calls.push("mute " + k), showCompactConfirm: (at, k) => calls.push("compact " + k), openBc: () => calls.push("bcast"), closeBc() {},
    renderRail: () => { calls.push("draw"); draw(); } };
  vm.createContext(ctx);
  vm.runInContext(CODE, ctx);
  const fire = (n, e) => (on[n] || []).forEach((f) => f(e));
  let now = 0;
  // One swipe: three wheel events 16 ms apart, then a quiet gap.
  const swipe = (target, dx, dy = 0, more = {}) => { const evs = [];
    for (let i = 0; i < 3; i++) { const e = { target, deltaX: dx, deltaY: dy, deltaMode: 0, timeStamp: (now += 16), prevented: false, preventDefault() { this.prevented = true; }, ...more }; fire("wheel", e); evs.push(e); }
    now += 1000; return evs; };
  const onRow = (k) => ({ closest: (q) => (q.includes("#rows .row") ? state.rows[k] : null) });
  const onTray = (sw) => ({ closest: (q) => (q.includes("[data-sw]") ? (sw ? { dataset: { sw } } : null) : q.includes(".sw-tray") ? {} : null) });
  const click = (target) => { const e = { target, stopped: false, prevented: false, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; } }; fire("click", e); return e; };
  return { on, calls, made, state, ctx, bc, fire, swipe, onRow, onTray, click, last: () => made[made.length - 1] };
}

test("Mac: a two-finger swipe left on a sidebar row uncovers Mute, Compact, Broadcast; a swipe right closes it", () => {
  const p = page();
  const evs = p.swipe(p.onRow("A"), 30);
  assert.equal(p.state.rows.A.style.transform, "translateX(-168px)", "three 56 px buttons");
  assert.ok(evs.every((e) => e.prevented), "a sideways swipe on a row is ours");
  const tray = p.last();
  assert.match(tray.innerHTML, /data-sw="mute"[\s\S]*Mute[\s\S]*data-sw="compact"[\s\S]*<ring 61>[\s\S]*data-sw="bcast"[\s\S]*Broadcast/);
  assert.equal(tray.className, "sw-tray");
  assert.deepEqual([tray.style.top, tray.style.height, tray.style.right, tray.style.width], ["40px", "46px", "8px", "168px"], "under the row's right end");
  p.swipe(p.onRow("B"), 30);
  assert.ok(!p.state.rows.A.style.transform, "one row open at a time");
  assert.equal(p.state.rows.B.style.transform, "translateX(-168px)");
  p.swipe(p.onTray(null), -30);
  assert.ok(!p.state.rows.B.style.transform, "a swipe right over the tray closes it");
  assert.deepEqual(p.calls.filter((c) => !c.startsWith("tray")), [], "a swipe alone does nothing to a lane");
});

test("Mac: an up-and-down scroll, a pinch or a Cmd-scroll over a row is never a swipe", () => {
  const p = page();
  const evs = p.swipe(p.onRow("A"), 10, 40);
  assert.ok(evs.every((e) => !e.prevented), "the list scrolls as before");
  p.swipe(p.onRow("A"), 30, 0, { ctrlKey: true });
  p.swipe(p.onRow("A"), 30, 0, { metaKey: true });
  assert.ok(!p.state.rows.A.style.transform);
  assert.equal(p.made.length, 0);
});

test("Mac: a tray button does its action for that lane; any other click, Esc or a scroll only closes", () => {
  const p = page();
  p.swipe(p.onRow("A"), 30);
  let e = p.click(p.onTray("mute"));
  assert.ok(e.stopped, "the click never reaches the row under it");
  assert.deepEqual(p.calls.filter((c) => !c.startsWith("tray")), ["mute A"]);
  assert.ok(!p.state.rows.A.style.transform, "the row closes");

  p.swipe(p.onRow("A"), 30); p.click(p.onTray("compact"));
  assert.equal(p.calls.filter((c) => !c.startsWith("tray")).pop(), "compact A", "the usual confirm, nothing compacts here");
  p.swipe(p.onRow("B"), 30); p.click(p.onTray("bcast"));
  assert.equal(p.calls.filter((c) => !c.startsWith("tray")).pop(), "bcast");
  assert.deepEqual([p.bc.kind, [...p.bc.picked]], ["free", ["B"]], "the Broadcast box, addressed to that lane only");

  p.swipe(p.onRow("A"), 30);
  e = p.click(p.onRow("A"));
  assert.ok(e.stopped && e.prevented, "a click on the open row closes it and does not also open the lane");
  assert.ok(!p.state.rows.A.style.transform);
  p.swipe(p.onRow("A"), 30);
  e = p.click(p.onRow("B"));
  assert.ok(!e.stopped, "a click elsewhere closes it and still lands");
  assert.ok(!p.state.rows.A.style.transform);
  e = p.click(p.onRow("B"));
  assert.ok(!e.stopped, "with nothing open, clicks are untouched");

  p.swipe(p.onRow("A"), 30);
  let stopped = false;
  p.fire("keydown", { key: "Escape", stopImmediatePropagation() { stopped = true; } });
  assert.ok(stopped && !p.state.rows.A.style.transform, "Esc closes it and goes no further");
  p.swipe(p.onRow("A"), 30);
  p.fire("scroll", { target: p.ctx.document.getElementById("rows") });
  assert.ok(!p.state.rows.A.style.transform, "a scroll of the list closes it");
});

test("Mac: the sidebar's redraw keeps the open row open; a lane that left closes it", () => {
  const p = page();
  p.fire("DOMContentLoaded", {});
  p.swipe(p.onRow("A"), 30);
  const before = p.made.length;
  p.ctx.renderRail();
  assert.equal(p.state.rows.A.style.transform, "translateX(-168px)", "the new row is put back open");
  assert.equal(p.state.rows.A.style.transition, "none", "with no slide");
  assert.equal(p.made.length, before + 1, "under a fresh tray");
  assert.equal(p.last().style.width, "168px");
  const gone = p.made.length;
  p.ctx.renderRail = ((wrapped) => () => { wrapped(); })(p.ctx.renderRail);
  p.ctx.document.getElementById("rows").querySelectorAll = () => []; // the next redraw has no such lane
  p.ctx.renderRail();
  assert.equal(p.made.length, gone, "no row, no tray");
  const e = p.click(p.onRow("B"));
  assert.ok(!e.stopped, "and nothing is open any more");
});

test("the phone's page runs none of the Mac's driver, and both pages load the one tray", () => {
  const p = page({ phone: true });
  assert.deepEqual(Object.keys(p.on), [], "no wheel, click or key listener on the phone");
  assert.match(vm.runInContext('rowTrayHtml("A")', p.ctx), /data-sw="mute"[\s\S]*data-sw="compact"[\s\S]*data-sw="bcast"/, "the tray is still the phone's");
  const read = (f) => fs.readFileSync(path.join(__dirname, "..", "src", f), "utf8");
  assert.match(read("renderer/index.html"), /<script src="compact\.js"><\/script>\n<script src="rowtray\.js"><\/script>/);
  assert.match(read("phone/index.html"), /<script src="\/compact\.js"><\/script>\n<script src="\/rowtray\.js"><\/script>/);
  assert.match(read("phone/swipe.js"), /rowTrayHtml\(k\)[\s\S]*rowTrayAct\(b\.dataset\.sw, k,/, "the phone's swipe draws and acts through it");
  const css = read("renderer/styles.css");
  assert.match(css, /\n\.sw-tray \{/); assert.match(css, /body:not\(\.phone\) \.sw-tray button \{ width: 56px;/);
  assert.doesNotMatch(read("phone/extras.css"), /\n\.sw-tray \{/, "one copy of the tray's look");
});
