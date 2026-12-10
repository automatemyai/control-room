"use strict";
// Moving a split (src/renderer/panedrag.js, SPEC "Layout › Moving a split"): the grabbed pane follows the pointer, the
// others slide aside as it passes their middles, the drop lands in the gap (the last place too), Esc puts it back,
// and the stage is rebuilt once, at the drop.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const read = (f) => fs.readFileSync(path.join(__dirname, "..", "src", f), "utf8");
const CODE = read("renderer/panedrag.js");

function cls() { const s = new Set(); return { add: (c) => s.add(c), remove: (c) => s.delete(c), has: (c) => s.has(c) }; }

// Three panes a, b, c on a stage from x=200: widths 300, 500, 200.
function make({ reduced = true } = {}) {
  const on = {}, calls = [], timers = [];
  const stage = { classList: cls() }, body = { classList: cls() };
  const mk = (k, left, width) => {
    const p = { dataset: { pane: k }, style: { transform: "" }, isConnected: true, getBoundingClientRect: () => ({ left, width }) };
    p.title = { dataset: { drag: k }, captured: null, setPointerCapture(id) { this.captured = id; },
      closest: (sel) => (sel === "[data-drag]" ? p.title : sel === ".pane" ? p : null) };
    return p;
  };
  const els = [mk("a", 200, 300), mk("b", 500, 500), mk("c", 1000, 200)];
  const document = { body,
    addEventListener: (t, f) => { (on[t] = on[t] || []).push(f); },
    getElementById: () => stage,
    querySelectorAll: () => els.filter((p) => p.isConnected) };
  const ctx = { document, calls, panes: ["a", "b", "c"], Motion: { reduced: () => reduced },
    renderStage: () => calls.push("render"), saveLayout: () => calls.push("save"),
    setTimeout: (f, ms) => { timers.push({ f, ms }); } };
  vm.createContext(ctx);
  vm.runInContext(CODE + "\n;globalThis.__pd = { pdOrder, pdShifts, PD_SETTLE, state: () => pd };", ctx);
  const fire = (t, e = {}) => { const ev = { pointerId: 1, button: 0, preventDefault() { ev.prevented = true; }, stopImmediatePropagation() { ev.stopped = true; }, ...e }; (on[t] || []).forEach((f) => f(ev)); return ev; };
  const by = Object.fromEntries(els.map((p) => [p.dataset.pane, p]));
  return { ctx, fire, by, stage, body, calls, timers, pd: ctx.__pd };
}
const x = (p) => Number((p.style.transform.match(/translateX\((-?[\d.]+)px\)/) || [0, 0])[1]);

test("the order follows the grabbed pane's leading edge: any place, the last included", () => {
  const { pd } = make();
  const rects = [{ k: "a", left: 200, width: 300 }, { k: "b", left: 500, width: 500 }, { k: "c", left: 1000, width: 200 }];
  assert.deepEqual(pd.pdOrder(rects, "a", 0), ["a", "b", "c"]);
  assert.deepEqual(pd.pdOrder(rects, "a", 240), ["a", "b", "c"]);
  assert.deepEqual(pd.pdOrder(rects, "a", 260), ["b", "a", "c"]);  // a's right edge (760) past b's middle (750)
  assert.deepEqual(pd.pdOrder(rects, "a", 601), ["b", "c", "a"]);  // past c's middle (1100): the far right
  assert.deepEqual(pd.pdOrder(rects, "b", 200), ["a", "c", "b"]);  // the widest pane, held at the stage's end, still gets there
  assert.deepEqual(pd.pdOrder(rects, "c", -660), ["c", "a", "b"]); // c's left edge (340) left of a's middle (350)
  // Every pane keeps its own width in the new order.
  assert.deepEqual({ ...pd.pdShifts(rects, ["b", "c", "a"]) }, { b: -300, c: -300, a: 700 });
  assert.deepEqual({ ...pd.pdShifts(rects, ["a", "b", "c"]) }, { a: 0, b: 0, c: 0 });
});

test("a press that barely moves is a click: nothing lifts, nothing is rebuilt", () => {
  const { fire, by, stage, calls, pd } = make();
  fire("pointerdown", { target: by.a.title, clientX: 300 });
  fire("pointermove", { clientX: 303 });
  assert.equal(stage.classList.has("pd-moving"), false);
  fire("pointerup", { clientX: 303 });
  assert.equal(pd.state(), null);
  assert.deepEqual(calls, []);
});

test("dragging the first pane to the far right: it rides the pointer, the others slide left, the drop commits once", () => {
  const { ctx, fire, by, stage, body, calls } = make();
  fire("pointerdown", { target: by.a.title, clientX: 300 });
  const mv = fire("pointermove", { clientX: 720 }); // a's right edge 500 + 420 = 920: past b's middle only
  assert.equal(mv.prevented, true);
  assert.equal(by.a.title.captured, 1);
  assert.ok(stage.classList.has("pd-moving") && body.classList.has("pd-on"));
  assert.equal(by.a.dataset.pdGrab, "1");
  assert.deepEqual([x(by.a), x(by.b), x(by.c)], [420, -300, 0]);
  fire("pointermove", { clientX: 5000 }); // held on the stage: a's right edge stops at the stage's (1200)
  assert.deepEqual([x(by.a), x(by.b), x(by.c)], [700, -300, -300]);
  assert.deepEqual(calls, [], "nothing is rebuilt mid-drag");
  fire("pointerup", { clientX: 5000 });
  assert.deepEqual([...ctx.panes], ["b", "c", "a"]);
  assert.deepEqual(calls, ["render", "save"]);
  assert.deepEqual([by.a, by.b, by.c].map((p) => p.style.transform), ["", "", ""]);
  assert.equal(by.a.dataset.pdGrab, undefined); assert.equal(by.a.dataset.pdDrop, undefined);
  assert.equal(stage.classList.has("pd-moving") || body.classList.has("pd-on"), false);
});

test("with motion on, the grabbed pane glides to its place before the one rebuild", () => {
  const { ctx, fire, by, calls, timers, pd } = make({ reduced: false });
  fire("pointerdown", { target: by.c.title, clientX: 1100 });
  fire("pointermove", { clientX: 300 }); // c's left edge 1000 - 800 = 200: left of a's middle (350)
  fire("pointerup", { clientX: 300 });
  assert.equal(by.c.dataset.pdDrop, "1"); assert.equal(by.c.dataset.pdGrab, undefined);
  assert.deepEqual([x(by.c), x(by.a), x(by.b)], [-800, 200, 200]);
  assert.deepEqual(calls, []);
  fire("pointerdown", { target: by.a.title, clientX: 300 }); // a second grab waits for the first to land
  assert.equal(pd.state().key, "c");
  assert.equal(timers.length, 1); assert.equal(timers[0].ms, pd.PD_SETTLE);
  timers[0].f();
  assert.deepEqual([...ctx.panes], ["c", "a", "b"]);
  assert.deepEqual(calls, ["render", "save"]);
});

test("Esc mid-drag puts every pane back and changes nothing; a drop in its own place rebuilds nothing", () => {
  const { ctx, fire, by, calls, pd } = make();
  fire("pointerdown", { target: by.b.title, clientX: 700 });
  fire("pointermove", { clientX: 100 });
  const esc = fire("keydown", { key: "Escape" });
  assert.equal(esc.stopped, true, "Esc is ours while a pane is held");
  assert.deepEqual([...ctx.panes], ["a", "b", "c"]);
  assert.deepEqual(calls, []);
  assert.equal(pd.state(), null);
  fire("pointerup", { clientX: 100 }); // the late release finds nothing to drop
  assert.deepEqual(calls, []);
  assert.equal(fire("keydown", { key: "Escape" }).stopped, undefined, "Esc is left alone when nothing is held");
  fire("pointerdown", { target: by.b.title, clientX: 700 });
  fire("pointermove", { clientX: 720 });
  fire("pointerup", { clientX: 720 });
  assert.deepEqual(calls, []);
});

test("a stage rebuilt under the drag ends it quietly; one pane alone has nothing to move", () => {
  const { ctx, fire, by, stage, calls, pd } = make();
  fire("pointerdown", { target: by.a.title, clientX: 300 });
  fire("pointermove", { clientX: 720 });
  by.a.isConnected = false;
  fire("pointermove", { clientX: 900 });
  assert.equal(pd.state(), null);
  assert.equal(stage.classList.has("pd-moving"), false);
  assert.deepEqual(calls, []);
  ctx.panes.splice(0, 3, "b");
  fire("pointerdown", { target: by.b.title, clientX: 700 });
  assert.equal(pd.state(), null);
});

test("the Mac page loads panedrag.js after app.js; the phone does not; no native drag is left on a pane title", () => {
  const desk = read("renderer/index.html");
  assert.ok(desk.indexOf('<script src="panedrag.js">') > desk.indexOf('<script src="app.js">'));
  assert.doesNotMatch(read("phone/index.html"), /panedrag/);
  // The two Inbox pane heads live in add-ons (one the shared copy does not carry): found by name, checked where they exist.
  const addons = path.join(__dirname, "..", "src", "addons");
  const heads = fs.readdirSync(addons).flatMap((a) => ["page-desk.js", "page-inbox.js"].map((n) => `addons/${a}/${n}`))
    .filter((f) => fs.existsSync(path.join(addons, "..", f)));
  for (const f of ["renderer/app.js", ...heads]) {
    assert.match(read(f), /data-drag="/, f);
    assert.doesNotMatch(read(f), /draggable="true" data-drag/, f);
  }
});
