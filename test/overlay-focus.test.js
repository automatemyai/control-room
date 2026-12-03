"use strict";
// renderer/run.js overlay section: the dialog takes focus, Tab stays inside, closing gives focus back.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const src = fs.readFileSync(path.join(__dirname, "../src/renderer/run.js"), "utf8");
const section = src.slice(src.indexOf("let ovl = null;"), src.indexOf("// ---------- code blocks ----------"));

// A tiny DOM: enough nodes for focus, contains, querySelectorAll and remove.
function load() {
  let active = null, keydown = null;
  const node = (tag, kids = []) => {
    const n = { tag, kids, parent: null, isConnected: false, offsetParent: {}, dataset: {},
      focus() { active = n; }, contains(x) { for (let c = x; c; c = c.parent) if (c === n) return true; return false; },
      querySelectorAll(sel) { const out = []; const walk = (k) => { for (const c of k.kids) { if (sel.includes(c.tag)) out.push(c); walk(c); } }; walk(n); return out; },
      remove() { const mark = (x) => { x.isConnected = false; x.kids.forEach(mark); }; mark(n); if (active && n.contains(active)) active = body; },
      addEventListener() {} };
    kids.forEach((k) => { k.parent = n; });
    return n;
  };
  const body = node("body"); body.isConnected = true;
  const composer = node("textarea"); composer.parent = body; composer.isConnected = true;
  let built = null;
  const document = {
    get activeElement() { return active; }, body,
    addEventListener(type, fn) { if (type === "keydown") keydown = fn; },
    createElement() {
      const w = node("div");
      Object.defineProperty(w, "innerHTML", { set() {
        const a = node("button"), b = node("button");
        const dlg = node("div", [a, b]); dlg.parent = w; w.kids = [dlg];
        built = { dlg, a, b };
      } });
      Object.defineProperty(w, "firstElementChild", { get: () => w.kids[0] });
      return w;
    },
  };
  body.appendChild = (w) => { w.parent = body; const mark = (x) => { x.isConnected = true; x.kids.forEach(mark); }; mark(w); };
  const ctx = { document, esc: (s) => String(s), closeMenu() {}, Motion: { play() {} } };
  vm.createContext(ctx);
  vm.runInContext(section + ";this.api={openOverlay,closeOverlay,cancelOverlay}", ctx);
  composer.focus();
  const key = (k, shiftKey = false) => { let prevented = false; keydown({ key: k, shiftKey, target: active, preventDefault() { prevented = true; }, stopImmediatePropagation() {} }); return prevented; };
  return { api: ctx.api, composer, key, built: () => built, active: () => active };
}

test("opening focuses the dialog, not the composer behind it", () => {
  const t = load();
  t.api.openOverlay("", null, "X");
  assert.equal(t.active(), t.built().dlg);
});

test("Tab and Shift-Tab wrap inside the dialog", () => {
  const t = load();
  t.api.openOverlay("", null, "X");
  const { a, b } = t.built();
  assert.ok(t.key("Tab")); assert.equal(t.active(), a, "from the dialog itself to its first control");
  assert.ok(!t.key("Tab"), "a to b is the browser's own move"); b.focus();
  assert.ok(t.key("Tab")); assert.equal(t.active(), a, "past the last wraps to the first");
  assert.ok(t.key("Tab", true)); assert.equal(t.active(), b, "before the first wraps to the last");
});

test("closing and Esc give focus back; a replacing dialog keeps the first one's place", () => {
  let t = load();
  t.api.openOverlay("", null, "X"); t.built().a.focus();
  t.api.closeOverlay();
  assert.equal(t.active(), t.composer);
  t = load();
  t.api.openOverlay("", null, "X");
  t.api.openOverlay("", null, "Y");
  t.key("Escape");
  assert.equal(t.active(), t.composer);
});
