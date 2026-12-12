"use strict";
// The Face ID sheet's options-refresh timer (src/phone/resign.js) stops for good once its sheet is closed: after a
// sign-in it neither throws on the nulled sheet nor wakes again when a later sign-out opens a new sheet.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const SRC = fs.readFileSync(path.join(__dirname, "..", "src", "phone", "resign.js"), "utf8");

function page(o = {}) {
  const timers = [], listeners = new Set(), posts = [];
  const body = { kids: new Set(), appendChild(n) { this.kids.add(n); n.parent = this; } };
  const mkEl = () => {
    const msg = { textContent: "" };
    const n = { className: "", setAttribute() {}, parent: null,
      set innerHTML(_v) { /* fixed markup */ },
      get isConnected() { return this.parent === body && body.kids.has(this); },
      remove() { body.kids.delete(this); this.parent = null; } };
    const btn = { hidden: false, addEventListener(_t, f) { n.go = f; } };
    const home = { hidden: true, textContent: "", addEventListener(_t, f) { n.home = f; } };
    n.msg = msg; n.btn = btn; n.homeBtn = home;
    n.querySelector = (s) => (s === "[data-rs-go]" ? btn : s === "[data-rs-msg]" ? msg : s === "[data-rs-home]" ? home : null);
    return n;
  };
  const document = { body, visibilityState: "visible", activeElement: null, documentElement: { classList: { remove() {} } },
    createElement: mkEl, addEventListener: (_t, f) => listeners.add(f), removeEventListener: (_t, f) => listeners.delete(f) };
  const window = { SimpleWebAuthnBrowser: { startAuthentication: async (a) => { asked.push(a.optionsJSON); return { id: "x" }; } }, ...(o.window || {}) };
  const asked = [], calls = [], store = new Map(Object.entries(o.store || {}));
  const localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  const ctx = { document, window, localStorage, navigator: {}, matchMedia: () => ({ matches: false }), console,
    setInterval: (f) => { timers.push({ f, live: true }); return timers.length - 1; },
    clearInterval: (i) => { if (timers[i]) timers[i].live = false; },
    fetch: async (u, init) => { const body = JSON.parse(init.body); posts.push(body.step); calls.push({ url: u, credentials: init.credentials, body });
      return { ok: true, json: async () => (o.answer ? o.answer(body) : { challenge: "c" }) }; } };
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx);
  return { window, timers, listeners, posts, body, calls, asked, store };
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

// One phone, every Mac directly: the sheet over another Mac's view.
const direct = (extra = {}) => { const did = []; return { did, crMac: { base: "https://air.other-example.ts.net", view: "air.other-example.ts.net", macs: () => [{ name: "Air", host: "air.other-example.ts.net" }],
  homeName: () => "Studio", showHome: () => did.push("home"), remove: (h) => did.push("remove:" + h), ...extra } }; };

test("home Mac in view: the stored passkey kind is sent, the answer's kind is kept only after Face ID passes and never reaches the prompt", async () => {
  const p = page({ store: { "cr.phone.scope": "host" }, answer: (b) => (b.step === "options" ? { challenge: "c", scope: "tailnet" } : { ok: true }) });
  p.window.crReauth();
  await tick();
  assert.equal(p.calls[0].url, "/auth/login");
  assert.equal(p.calls[0].credentials, "same-origin");
  assert.equal(p.calls[0].body.scope, "host");
  assert.equal(p.store.get("cr.phone.scope"), "host", "not kept before the sign-in");
  const sheet = [...p.body.kids][0];
  assert.equal(sheet.homeBtn.hidden, true, "no way-home button on the home Mac");
  await sheet.go();
  await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(p.asked[0])), { challenge: "c" });
  assert.equal(p.store.get("cr.phone.scope"), "tailnet");
});

test("another Mac in view: the sheet signs in to that Mac, keeps its kind under its own key, and always offers the way home", async () => {
  const d = direct();
  const p = page({ window: { crMac: d.crMac }, store: { "cr.phone.scope": "host", "cr.phone.scope.air.other-example.ts.net": "tailnet" },
    answer: (b) => (b.step === "options" ? { challenge: "c", scope: "tailnet" } : { ok: true }) });
  p.window.crReauth();
  await tick();
  assert.equal(p.calls[0].url, "https://air.other-example.ts.net/auth/login");
  assert.equal(p.calls[0].credentials, "include");
  assert.equal(p.calls[0].body.scope, "tailnet");
  const sheet = [...p.body.kids][0];
  assert.equal(sheet.homeBtn.hidden, false);
  assert.equal(sheet.homeBtn.textContent, "Show Studio");
  sheet.home();
  assert.deepEqual(d.did, ["home"]);
  assert.equal(p.store.get("cr.phone.scope"), "host", "the home Mac's kind is untouched");
});

test("another Mac that forgot this phone: the home Mac's shell is never dropped; the button removes that Mac", async () => {
  const d = direct();
  let forgot = 0;
  const p = page({ window: { crMac: d.crMac, crForgotten: () => { forgot++; } }, answer: () => ({ none: true }) });
  p.window.crReauth();
  await tick();
  const sheet = [...p.body.kids][0];
  assert.equal(forgot, 0);
  assert.equal(sheet.msg.textContent, "This phone is no longer paired with Air.");
  assert.equal(sheet.btn.hidden, true, "no Face ID button for a Mac that has no passkey of this phone");
  const before = p.calls.length;
  await sheet.go();
  assert.equal(p.calls.length, before, "and its tap asks nothing");
  sheet.home();
  assert.deepEqual(d.did, ["remove:air.other-example.ts.net"]);
});

test("the home Mac forgot this phone: as before, its shell is dropped", async () => {
  let forgot = 0;
  const p = page({ window: { crForgotten: () => { forgot++; } }, answer: () => ({ none: true }) });
  p.window.crReauth();
  await tick();
  assert.equal(forgot, 1);
});
