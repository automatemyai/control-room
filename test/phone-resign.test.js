"use strict";
// The Face ID sheet's options-refresh timer (src/phone/resign.js) stops for good once its sheet is closed: after a
// sign-in it neither throws on the nulled sheet nor wakes again when a later sign-out opens a new sheet.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const SRC = fs.readFileSync(path.join(__dirname, "..", "src", "phone", "resign.js"), "utf8");

function page() {
  const timers = [], listeners = new Set(), posts = [];
  const body = { kids: new Set(), appendChild(n) { this.kids.add(n); n.parent = this; } };
  const mkEl = () => {
    const msg = { textContent: "" };
    const n = { className: "", setAttribute() {}, parent: null,
      set innerHTML(_v) { /* fixed markup */ },
      get isConnected() { return this.parent === body && body.kids.has(this); },
      remove() { body.kids.delete(this); this.parent = null; } };
    const btn = { addEventListener(_t, f) { n.go = f; } };
    n.querySelector = (s) => (s === "[data-rs-go]" ? btn : s === "[data-rs-msg]" ? msg : null);
    return n;
  };
  const document = { body, visibilityState: "visible", activeElement: null, documentElement: { classList: { remove() {} } },
    createElement: mkEl, addEventListener: (_t, f) => listeners.add(f), removeEventListener: (_t, f) => listeners.delete(f) };
  const window = { SimpleWebAuthnBrowser: { startAuthentication: async () => ({ id: "x" }) } };
  const ctx = { document, window, navigator: {}, matchMedia: () => ({ matches: false }), console,
    setInterval: (f) => { timers.push({ f, live: true }); return timers.length - 1; },
    clearInterval: (i) => { if (timers[i]) timers[i].live = false; },
    fetch: async (_u, o) => { posts.push(JSON.parse(o.body).step); return { ok: true, json: async () => ({ challenge: "c" }) }; } };
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx);
  return { window, timers, listeners, posts, body };
}
const tick = () => new Promise((r) => setImmediate(r));

test("after a sign-in the sheet's timer clears itself instead of throwing, and a later sheet does not revive it", async () => {
  const p = page();
  p.window.crReauth();
  await tick();
  const first = [...p.body.kids][0];
  await first.go(); // signs in: verify → close()
  await tick();
  assert.equal(p.body.kids.size, 0, "sheet closed");
  assert.doesNotThrow(() => p.timers[0].f(), "the old timer must not read the nulled sheet");
  assert.equal(p.timers[0].live, false, "the old timer clears itself");
  assert.equal(p.listeners.size, 0, "its visibility listener is gone");
  p.window.crReauth(); // signed out again: a new sheet
  await tick();
  const before = p.posts.length;
  p.timers[0].f(); // a stray call of the old closure
  await tick();
  assert.equal(p.posts.length, before, "the old timer sends no options request for the new sheet");
});
