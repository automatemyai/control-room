"use strict";
// The phone's keyboard fit (src/phone/viewport.js) and edge swipe back (src/phone/swipeback.js), SPEC "Phone",
// run in a sandbox with a fake visualViewport and fake touches. The real iPhone pass is his.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", "src", f), "utf8");
const CRSpace = require("../src/phone/space");

function listeners() {
  const on = {};
  return { on, add: (t, f) => { (on[t] ||= []).push(f); }, fire: (t, e) => (on[t] || []).forEach((f) => f(e)) };
}
const classList = () => { const s = new Set(); return { s, toggle: (c, v) => (v ? s.add(c) : s.delete(c)), add: (c) => s.add(c), remove: (...c) => c.forEach((x) => s.delete(x)), contains: (c) => s.has(c) }; };

test("keyboard open: the shell follows visualViewport (top = offsetTop), body.kb on even when iOS shrinks innerHeight, the page unscrolled", () => {
  const vvL = listeners(), docL = listeners(), winL = listeners();
  const vv = { height: 844, offsetTop: 0, scale: 1, addEventListener: vvL.add };
  const app = { style: {} }, body = { classList: classList(), appendChild() {} };
  let focused = null, scrolled = [];
  const win = { visualViewport: vv, scrollY: 0, scrollX: 0, addEventListener: winL.add, scrollTo: (x, y) => { scrolled.push([x, y]); win.scrollY = 0; },
    matchMedia: () => ({ matches: true }), requestAnimationFrame: (f) => f(), setTimeout: (f) => f() };
  const document = { body, documentElement: { clientHeight: 844 }, getElementById: () => app, addEventListener: docL.add,
    createElement: () => ({ setAttribute() {}, style: {}, get offsetHeight() { return 844; } }),
    get activeElement() { return focused; }, querySelectorAll: () => [] };
  const sb = { window: win, document, matchMedia: win.matchMedia, requestAnimationFrame: win.requestAnimationFrame, setTimeout: win.setTimeout };
  Object.setPrototypeOf(sb, null);
  vm.runInNewContext(read("phone/viewport.js"), Object.assign(sb, { Math, Object, CRSpace }));
  assert.equal(app.style.height, "844px"); assert.equal(body.classList.contains("kb"), false);
  // iOS: keyboard up, innerHeight (not used) shrinks too, the visual viewport panned 120px, the page scrolled 50px.
  focused = { matches: () => true }; vv.height = 470; vv.offsetTop = 120; win.scrollY = 50;
  vvL.fire("resize"); vvL.fire("scroll");
  assert.equal(app.style.height, "470px"); assert.equal(app.style.top, "120px");
  assert.equal(body.classList.contains("kb"), true, "kb is measured against the large viewport, not innerHeight");
  assert.deepEqual(scrolled[0], [0, 0], "iOS's scroll to the box is undone");
  // The keyboard leaves and iOS keeps the box focused: kb goes off with the keyboard, so the text box keeps its bottom gap.
  vv.height = 844; vv.offsetTop = 0; vvL.fire("resize");
  assert.equal(app.style.height, "844px");
  assert.equal(body.classList.contains("kb"), false, "a focused box with no keyboard is not a keyboard");
  focused = null; vvL.fire("resize");
  assert.equal(body.classList.contains("kb"), false); assert.equal(app.style.top, "0px");
  assert.doesNotMatch(read("phone/viewport.js"), /const kb = [^;]*typing|const kb = [^;]*&& t\b/, "kb is never read from focus");
});

test("back from the background: a stale keyboard-sized visualViewport no longer leaves the shell short (the usage meters stay at the rail's bottom)", () => {
  const vvL = listeners(), docL = listeners(), winL = listeners();
  const vv = { height: 844, offsetTop: 0, scale: 1, addEventListener: vvL.add };
  const app = { style: {} }, body = { classList: classList(), appendChild() {} };
  let focused = null;
  const later = [];
  const win = { visualViewport: vv, scrollY: 0, scrollX: 0, addEventListener: winL.add, scrollTo() {}, matchMedia: () => ({ matches: true }),
    requestAnimationFrame: (f) => f(), setTimeout: (f) => later.push(f) };
  const document = { body, visibilityState: "visible", documentElement: { clientHeight: 844 }, getElementById: () => app, addEventListener: docL.add,
    createElement: () => ({ setAttribute() {}, style: {}, get offsetHeight() { return 844; } }),
    get activeElement() { return focused; }, querySelectorAll: () => [] };
  const sb = { window: win, document, matchMedia: win.matchMedia, requestAnimationFrame: win.requestAnimationFrame, setTimeout: win.setTimeout };
  Object.setPrototypeOf(sb, null);
  vm.runInNewContext(read("phone/viewport.js"), Object.assign(sb, { Math, Object, CRSpace }));
  // Typing, then away with the keyboard up: the shell is the keyboard-short visual viewport.
  focused = { matches: () => true }; vv.height = 470; vv.offsetTop = 120; vvL.fire("resize");
  assert.equal(app.style.height, "470px");
  document.visibilityState = "hidden"; docL.fire("visibilitychange");
  // Back: the box lost focus, iOS still reports the old visual viewport and fires no resize.
  focused = null; document.visibilityState = "visible"; docL.fire("visibilitychange");
  assert.equal(app.style.height, "844px", "full height at once: the rail (and its meters) reach the bottom");
  assert.equal(app.style.top, "0px");
  assert.equal(body.classList.contains("kb"), false);
  // It refits again as iOS settles, with no resize event.
  assert.ok(later.length >= 3, "delayed refits are queued after the return");
  for (const ev of ["pageshow", "orientationchange", "resize"]) assert.ok(winL.on[ev]?.length, ev + " refits");
  // Still typing on return: visualViewport is trusted as it is (the keyboard may really be up), the delayed refits catch it.
  focused = { matches: () => true }; docL.fire("visibilitychange");
  assert.equal(app.style.height, "470px");
  vv.height = 844; vv.offsetTop = 0; later.splice(0).forEach((f) => f());
  assert.equal(app.style.height, "844px");
});

test("a visualViewport that lied, then sits at the full page with the keyboard up: the text box keeps the last keyboard's room past the guess", () => {
  // phone-chat.log 2026-12-12 11:25:54-11:26:13 PM: "t=0 vv=-62", then "t=1 vv=894 ih=894 kb=415 box=479" and, the guess over, "box=894".
  const vvL = listeners(), docL = listeners(), winL = listeners();
  const vv = { height: 894, offsetTop: 0, scale: 1, addEventListener: vvL.add };
  const app = { style: {} }, body = { classList: classList(), appendChild() {} };
  let focused = null, now = 1e6;
  const store = { "cr-kb-height": "415" };
  const win = { visualViewport: vv, innerHeight: 894, scrollY: 0, scrollX: 0, addEventListener: winL.add, scrollTo() {}, matchMedia: () => ({ matches: true }),
    requestAnimationFrame: (f) => f(), setTimeout: () => 0 };
  const document = { body, visibilityState: "visible", documentElement: { clientHeight: 894 }, getElementById: () => app, addEventListener: docL.add,
    createElement: () => ({ setAttribute() {}, style: {}, get offsetHeight() { return 956; } }),
    get activeElement() { return focused; }, querySelectorAll: () => [] };
  const sb = { window: win, document, matchMedia: win.matchMedia, requestAnimationFrame: win.requestAnimationFrame, setTimeout: win.setTimeout,
    localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } }, Date: { now: () => now }, Number, String };
  Object.setPrototypeOf(sb, null);
  vm.runInNewContext(read("phone/viewport.js"), Object.assign(sb, { Math, Object, CRSpace }));
  const typingBox = { matches: () => true };
  // No lie yet: a focused box with no keyboard reported goes back to the full page once the guess is over (a hardware keyboard).
  focused = typingBox; docL.fire("focusin"); assert.equal(app.style.height, "479px");
  now += 2000; vvL.fire("resize"); assert.equal(app.style.height, "894px");
  focused = null; vvL.fire("resize");
  // The lie, with no box focused: the page's own height.
  vv.height = -62; vvL.fire("resize"); assert.equal(app.style.height, "894px");
  // Then the keyboard comes up and iOS reports nothing.
  vv.height = 894; focused = typingBox; docL.fire("focusin"); assert.equal(app.style.height, "479px");
  now += 5000; vvL.fire("resize");
  assert.equal(app.style.height, "479px", "the box stays above the keyboard after the guess");
  assert.equal(body.classList.contains("kb"), true);
  focused = null; vvL.fire("resize"); assert.equal(app.style.height, "894px", "no box focused: the full page again");
  // A keyboard it measures ends the distrust.
  focused = typingBox; vv.height = 500; vvL.fire("resize"); assert.equal(app.style.height, "500px"); assert.equal(store["cr-kb-height"], "394");
  vv.height = 894; now += 5000; vvL.fire("resize"); assert.equal(app.style.height, "894px", "trusted again: the keyboard left with the box focused");
});

test("tapping Send / + / a dialog answer while typing keeps the box focused (pointerdown and mousedown cancelled); only the click acts", () => {
  const docL = listeners();
  const app = { style: {} }, body = { classList: classList(), appendChild() {} };
  let focused = null;
  const document = { body, documentElement: { clientHeight: 844 }, getElementById: () => app, addEventListener: docL.add,
    createElement: () => ({ setAttribute() {}, style: {}, get offsetHeight() { return 844; } }),
    get activeElement() { return focused; }, querySelectorAll: () => [] };
  const win = { visualViewport: { height: 844, offsetTop: 0, scale: 1, addEventListener() {} }, scrollY: 0, scrollX: 0, addEventListener() {},
    scrollTo() {}, matchMedia: () => ({ matches: true }), requestAnimationFrame: (f) => f(), setTimeout: (f) => f() };
  const sb = { window: win, document, matchMedia: win.matchMedia, requestAnimationFrame: win.requestAnimationFrame, setTimeout: win.setTimeout };
  Object.setPrototypeOf(sb, null);
  vm.runInNewContext(read("phone/viewport.js"), Object.assign(sb, { Math, Object, CRSpace }));
  // A button carrying one attribute; closest(selector-list) matches when the list names it.
  const btn = (attr) => ({ closest: (sel) => (sel.split(",").map((s) => s.trim()).includes(`[${attr}]`) ? {} : null) });
  const press = (type, target) => { let n = 0; docL.fire(type, { target, preventDefault: () => n++ }); return n > 0; };
  const textarea = { isContentEditable: false, matches: (s) => /textarea/.test(s) };
  focused = textarea;
  for (const a of ["data-send", "data-plus", "data-ans-opt", "data-ans-q", "data-ans-send", "data-ans-dismiss", "data-sp"]) {
    assert.equal(press("pointerdown", btn(a)), true, a + ": pointerdown keeps focus");
    assert.equal(press("mousedown", btn(a)), true, a + ": mousedown keeps focus");
  }
  assert.equal(press("pointerdown", btn("data-mode")), false, "other buttons behave as before");
  assert.equal(press("pointerdown", { closest: () => null }), false, "a tap on the log is untouched");
  focused = null;
  assert.equal(press("pointerdown", btn("data-send")), false, "keyboard down: nothing to keep");
  assert.equal(docL.on.click, undefined, "viewport.js adds no click handler");
  // Only his tap (click) or Enter sends: compose.js wires sendDraft to click and keydown only, never pointer/mouse/touch.
  const compose = read("renderer/compose.js"), vp = read("phone/viewport.js");
  assert.doesNotMatch(vp, /sendDraft|sendAnswer|showPlusMenu/);
  const wired = (src, re) => [...src.matchAll(/(?:document|window)\.addEventListener\("(\w+)"[\s\S]*?\n\}(?:, true)?\);/g)].filter((m) => re.test(m[0])).map((m) => m[1]).sort();
  assert.deepEqual(wired(compose, /sendDraft\(|pressSend\(/), ["click", "keydown"]);
  // Send's popover (sendpop.js) picks on a click or Enter only (its pointerdown only closes it).
  const pop = read("renderer/sendpop.js");
  assert.deepEqual(wired(pop, /pickSend\(/), ["click", "keydown"]);
  // Enter: phone's capture-phase guard (Return types a new line) is unchanged.
  assert.match(read("phone/phone.js"), /e\.key === "Enter" && !e\.isComposing && e\.target\.matches\?\.\("textarea\[data-ta\]"\)\) e\.stopPropagation\(\)/);
});

function swipeRig(view, from = "agents") {
  const docL = listeners();
  const el = () => ({ style: {} });
  const screens = { ".stage": el(), ".pflushview": el(), ".rail": el(), ".ptabs": el() };
  const body = { classList: classList(), dataset: { pv: view } };
  let backs = 0, timers = [];
  const document = { body, addEventListener: docL.add, querySelector: (s) => screens[s], activeElement: null };
  const sb = { document, innerWidth: 390, PV: { from }, back: () => { backs++; body.dataset.pv = from; },
    CRUi: { gestureAxis: (dx, dy) => (Math.max(Math.abs(dx), Math.abs(dy)) < 10 ? null : Math.abs(dx) > Math.abs(dy) ? "x" : "y") },
    matchMedia: () => ({ matches: false }), window: { matchMedia: () => ({ matches: false }) }, setTimeout: (f) => timers.push(f), Math };
  sb.window.matchMedia = sb.matchMedia;
  vm.runInNewContext(read("phone/swipeback.js"), sb);
  let ts = 0, prevented = 0;
  const touch = (type, x, y) => docL.fire(type, { touches: type === "touchend" ? [] : [{ clientX: x, clientY: y }], timeStamp: (ts += 40),
    target: { closest: () => null }, preventDefault: () => prevented++ });
  const flush = () => { const t = timers; timers = []; t.forEach((f) => f()); };
  return { screens, body, touch, flush, backs: () => backs, prevented: () => prevented };
}

test("edge swipe back: only the chat moves, the Agents list shows beneath clipped to the strip; past 35% it goes back", () => {
  const r = swipeRig("chat");
  r.touch("touchstart", 8, 400);
  for (let x = 20; x <= 200; x += 10) r.touch("touchmove", x, 402);
  assert.equal(r.screens[".stage"].style.transform, "translateX(192px)");
  assert.ok(r.body.classList.contains("swiping")); assert.equal(r.body.dataset.under, "agents");
  assert.match(r.screens[".rail"].style.transform, /translateX\(-59\.4px\)/, "a slight parallax");
  assert.match(r.screens[".rail"].style.clipPath, /^inset\(0 \d+(\.\d+)?px 0 0\)$/);
  assert.ok(r.prevented() > 0, "the log does not scroll sideways meanwhile");
  r.touch("touchend", 200, 402); r.flush();
  assert.equal(r.backs(), 1);
  assert.equal(r.screens[".stage"].style.transform, "", "cleaned up");
  assert.equal(r.body.classList.contains("swiping"), false);
});

test("edge swipe: a short slow drag springs back, a vertical drag or one away from the edge is not a swipe", () => {
  let r = swipeRig("chat");
  r.touch("touchstart", 8, 400);
  for (let x = 12; x <= 90; x += 6) r.touch("touchmove", x, 400);
  r.touch("touchend", 90, 400); r.flush();
  assert.equal(r.backs(), 0); assert.equal(r.screens[".stage"].style.transform, "");
  r = swipeRig("chat");
  r.touch("touchstart", 8, 400); r.touch("touchmove", 10, 440); r.touch("touchmove", 12, 520); r.touch("touchend", 12, 520); r.flush();
  assert.equal(r.backs(), 0); assert.equal(r.prevented(), 0, "vertical: the chat scrolls as before");
  r = swipeRig("chat");
  r.touch("touchstart", 120, 400); for (let x = 140; x < 360; x += 20) r.touch("touchmove", x, 400); r.touch("touchend", 360, 400); r.flush();
  assert.equal(r.backs(), 0);
  r = swipeRig("agents");
  r.touch("touchstart", 8, 400); for (let x = 20; x < 360; x += 20) r.touch("touchmove", x, 400); r.touch("touchend", 360, 400); r.flush();
  assert.equal(r.backs(), 0, "nothing to go back to from Agents");
});

test("a fast flick goes back; a chat opened from the Flush screen reveals the Flush screen; Flush swipes to Agents", () => {
  let r = swipeRig("chat", "flush");
  r.touch("touchstart", 6, 400); r.touch("touchmove", 30, 400); r.touch("touchmove", 90, 400); r.touch("touchend", 90, 400); r.flush();
  assert.equal(r.backs(), 1, "flick");
  assert.equal(r.screens[".pflushview"].style.clipPath, "", "the flush screen was the one beneath, cleaned up");
  r = swipeRig("flush");
  r.touch("touchstart", 6, 400); for (let x = 20; x < 300; x += 20) r.touch("touchmove", x, 400); r.touch("touchend", 300, 400); r.flush();
  assert.equal(r.backs(), 1);
});

test("the home-screen app keeps one history entry (no pushState there), and the phone loads viewport.js and swipeback.js", () => {
  const phone = read("phone/phone.js");
  assert.match(phone, /const NAV_HISTORY = !\(navigator\.standalone === true/);
  for (const m of phone.matchAll(/history\.pushState\(/g)) {
    const line = phone.slice(phone.lastIndexOf("\n", m.index), m.index);
    const before = phone.slice(Math.max(0, m.index - 300), m.index);
    assert.match(before + line, /NAV_HISTORY/, "every pushState is behind NAV_HISTORY");
  }
  const html = read("phone/index.html");
  assert.match(html, /interactive-widget=resizes-content/);
  assert.ok(html.indexOf("/phone/viewport.js") < html.indexOf("/phone/phone.js") && html.indexOf("/phone/swipeback.js") < html.indexOf("/phone/phone.js"));
});

test("edge swipe back out of a chat: the bottom bar rides and clips with the list, so it never pops in after", () => {
  const r = swipeRig("chat");
  r.touch("touchstart", 8, 400);
  for (let x = 20; x <= 200; x += 10) r.touch("touchmove", x, 402);
  assert.equal(r.screens[".ptabs"].style.transform, r.screens[".rail"].style.transform);
  assert.equal(r.screens[".ptabs"].style.clipPath, r.screens[".rail"].style.clipPath);
  r.touch("touchend", 200, 402); r.flush();
  assert.equal(r.screens[".ptabs"].style.transform, "", "cleaned up");
  const f = swipeRig("chat", "flush");
  f.touch("touchstart", 8, 400);
  for (let x = 20; x <= 200; x += 10) f.touch("touchmove", x, 402);
  assert.equal(f.screens[".ptabs"].style.transform, undefined, "back to the flush screen: no bar there");
  const css = read("phone/phone.css");
  assert.match(css, /\.phone\.swiping\[data-pv="chat"\]\[data-under="agents"\] \.ptabs \{ display: flex; z-index: 1; \}/);
  assert.ok(css.indexOf('.phone.swiping[data-pv="chat"][data-under="agents"] .ptabs') > css.indexOf('.phone[data-pv="agents"] .ptabs'), "after the base rule");
});
