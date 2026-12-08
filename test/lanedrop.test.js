"use strict";
// Drop on a lane (src/renderer/lanedrop.js, SPEC "Drop on a lane"): a file dropped on a lane's row opens that lane and
// attaches (never sends); a note dropped on a row or a pane is Send to that lane; hovering a row springs it open;
// a pane-header reorder is not ours; a press in a note's words never makes the card draggable.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const CODE = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "lanedrop.js"), "utf8");

// A tiny element: closest() walks a parent chain by matching the selectors this file uses.
function node(kind, data = {}, parent = null) {
  const cls = new Set();
  const n = { kind, dataset: data, parent, draggable: false,
    classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c), has: (c) => cls.has(c) },
    contains: (o) => { for (let x = o; x; x = x.parent) if (x === n) return true; return false; },
    closest(sel) {
      for (let x = n; x; x = x.parent) {
        if (sel.includes("#rows .row") && x.kind === "row") return x;
        if (sel.includes(".pane") && x.kind === "pane") return x;
        if (sel.includes(".nt-slip") && x.kind === "slip") return (sel.includes(":not(.nt-old)") && x.old) ? null : x;
        if (sel.includes("[data-nt-txt]") && (x.kind === "words" || x.kind === "button")) return x;
      }
      return null;
    } };
  return n;
}

function make() {
  const on = {}, calls = [], timers = [];
  const rows = [node("row", { id: "a" }), node("row", { id: "b" })];
  const pane = node("pane", { pane: "c" });
  const slip = node("slip", { ntSlip: "n1" }), words = node("words", {}, slip);
  const document = {
    addEventListener: (t, f) => { (on[t] = on[t] || []).push(f); },
    querySelectorAll: (sel) => (sel.includes(".drop-on") ? rows.filter((r) => r.classList.has("drop-on")) : rows),
  };
  const ctx = { document, focusedId: "z", calls,
    setTimeout: (f) => { timers.push(f); return timers.length; }, clearTimeout: (i) => { timers[i - 1] = null; },
    openByKey: (k, split) => { calls.push(["open", k, split]); ctx.focusedId = k; },
    attachFiles: (k, files) => calls.push(["attach", k, files.length]),
    ntSend: (id, k) => calls.push(["send", id, k]) };
  vm.createContext(ctx);
  vm.runInContext(CODE, ctx);
  const fire = (t, target, dt, extra = {}) => {
    const e = { target, dataTransfer: dt, prevented: false, preventDefault() { this.prevented = true; }, stopPropagation() {}, ...extra };
    (on[t] || []).forEach((f) => f(e));
    return e;
  };
  const files = (n = 1) => ({ types: ["Files"], files: Array.from({ length: n }, () => ({})), dropEffect: "" });
  const note = (id) => { const d = { [ "application/x-cr-note" ]: id }; return { types: ["application/x-cr-note"], files: [], dropEffect: "",
    getData: (t) => d[t] || "", setData: (t, v) => { d[t] = v; }, effectAllowed: "" }; };
  return { ctx, calls, timers, rows, pane, slip, words, fire, files, note };
}

test("a file dropped on a lane's row opens that lane and attaches it — never a send", () => {
  const t = make();
  const over = t.fire("dragover", t.rows[1], t.files());
  assert.equal(over.prevented, true);
  assert.equal(t.rows[1].classList.has("drop-on"), true);
  const drop = t.fire("drop", t.rows[1], t.files(2));
  assert.equal(drop.prevented, true);
  assert.deepEqual(t.calls, [["open", "b", false], ["attach", "b", 2]]);
  assert.equal(t.calls.some((c) => c[0] === "send"), false);
  assert.equal(t.rows[1].classList.has("drop-on"), false);
});

test("hovering a row springs its lane open once; moving to another row starts over", () => {
  const t = make();
  t.fire("dragover", t.rows[0], t.files());
  t.fire("dragover", t.rows[0], t.files());
  assert.equal(t.timers.filter(Boolean).length, 1);
  t.fire("dragover", t.rows[1], t.files());
  assert.equal(t.timers[0], null);
  assert.equal(t.rows[0].classList.has("drop-on"), false);
  t.timers.filter(Boolean).forEach((f) => f());
  assert.deepEqual(t.calls, [["open", "b", false]]);
});

test("a spring on the lane already in front opens nothing", () => {
  const t = make(); t.ctx.focusedId = "a";
  t.fire("dragover", t.rows[0], t.files());
  t.timers.filter(Boolean).forEach((f) => f());
  assert.deepEqual(t.calls, []);
});

test("a note dropped on a row or on an open pane is Send to that lane", () => {
  const t = make();
  t.fire("drop", t.rows[0], t.note("n1"));
  assert.deepEqual(t.calls, [["open", "a", false], ["send", "n1", "a"]]);
  t.calls.length = 0;
  assert.equal(t.fire("dragover", t.pane, t.note("n1")).prevented, true);
  t.fire("drop", t.pane, t.note("n2"));
  assert.deepEqual(t.calls, [["send", "n2", "c"]]);
});

test("a drag that is neither files nor a note (a pane-header reorder) is left alone", () => {
  const t = make();
  const dt = { types: ["text/plain"], files: [] };
  assert.equal(t.fire("dragover", t.rows[0], dt).prevented, false);
  assert.equal(t.fire("drop", t.rows[0], dt).prevented, false);
  assert.deepEqual(t.calls, []);
});

test("a note card drags only from outside its words, and carries its id", () => {
  const t = make();
  t.fire("mousedown", t.words);
  assert.equal(t.slip.draggable, false);
  t.fire("mousedown", t.slip);
  assert.equal(t.slip.draggable, true);
  const dt = t.note("");
  t.fire("dragstart", t.slip, dt);
  assert.equal(dt.getData("application/x-cr-note"), "n1");
  t.fire("dragend", t.slip, dt);
  assert.equal(t.slip.draggable, false);
});

test("the Mac page loads lanedrop.js; the phone (no rail) does not", () => {
  const read = (p) => fs.readFileSync(path.join(__dirname, "..", "src", p), "utf8");
  assert.match(read("renderer/index.html"), /<script src="lanedrop\.js"><\/script>/);
  assert.doesNotMatch(read("phone/index.html"), /lanedrop/);
});
