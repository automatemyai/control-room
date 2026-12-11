"use strict";
// The pairing panel of a Mac with no window (SPEC "Menu bar icon"): the code goes only to the panel's own top frame;
// closing the panel closes its code and no other; a linked Mac or a closed code is told to the page.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { createPairing } = require("../door");
const { createPairPanel, SETTLE_MS, WATCH_MS } = require("../pairpanel");

function rig() {
  let t = 1000;
  const ticks = new Set();
  const timers = { setInterval: (fn) => { const h = { fn }; ticks.add(h); return h; }, clearInterval: (h) => ticks.delete(h) };
  const step = (ms) => { for (let d = 0; d < ms; d += WATCH_MS) { t += WATCH_MS; for (const h of [...ticks]) h.fn(); } };
  const pairing = createPairing({ now: () => t });
  let peers = ["Laptop"];
  const link = { openPairing: pairing.open, closePairing: pairing.close, pairingHolds: pairing.holds, peerNames: () => peers };
  const wins = [], handlers = {}, listeners = {};
  class BrowserWindow {
    constructor(o) { this.o = o; this.sent = []; this.shown = 0; this.ev = {}; this.dead = false; wins.push(this);
      const frame = {}; this.webContents = { mainFrame: frame, send: (c, p) => this.sent.push([c, p]), setWindowOpenHandler: (f) => { this.openHandler = f; }, on: () => {} }; }
    once(n, f) { this.ev[n] = f; } on(n, f) { this.ev[n] = f; }
    loadFile(f) { this.file = f; } show() { this.shown++; } isDestroyed() { return this.dead; }
    close() { this.dead = true; this.ev.closed(); }
  }
  const ipcMain = { handle: (c, f) => { handlers[c] = f; }, on: (c, f) => { listeners[c] = f; } };
  const focused = [];
  const panel = createPairPanel({ BrowserWindow, ipcMain, app: { focus: (o) => focused.push(o) }, nativeTheme: { shouldUseDarkColors: false }, link,
    me: () => ({ name: "Graphics Mac", host: "graphics.example.ts.net" }), timers, now: () => t });
  const from = (w) => ({ sender: w.webContents, senderFrame: w.webContents.mainFrame });
  return { panel, pairing, wins, handlers, listeners, step, from, ticks, focused, addPeer: (n) => { peers = [...peers, n]; }, advance: (ms) => { t += ms; } };
}

test("the panel is a small locked window of its own, and its page loads nothing from the network", () => {
  const r = rig();
  const w = r.panel.show();
  assert.equal(r.wins.length, 1);
  assert.ok(w.o.width <= 400 && w.o.height <= 340);
  assert.equal(w.o.resizable, false);
  assert.deepEqual([w.o.webPreferences.contextIsolation, w.o.webPreferences.nodeIntegration, w.o.webPreferences.sandbox], [true, false, true]);
  assert.deepEqual(w.openHandler({ url: "https://example.com" }), { action: "deny" });
  assert.match(w.file, /pairpanel\.html$/);
  const html = fs.readFileSync(path.join(__dirname, "../pairpanel.html"), "utf8");
  assert.match(html, /default-src 'none'; script-src 'self'; style-src 'self'"/);
  for (const m of html.matchAll(/(?:src|href)="([^"]+)"/g)) assert.ok(fs.existsSync(path.join(__dirname, "..", m[1])), m[1]);
  assert.equal(r.panel.show(), w); // a second click brings the same panel forward
  assert.equal(r.wins.length, 1);
});

test("the code is given to the panel's own top frame only", () => {
  const r = rig();
  const w = r.panel.show();
  const other = { sender: {}, senderFrame: {} };
  assert.deepEqual(r.handlers["pp:open"](other), { ok: false, error: "Not from the pairing panel." });
  assert.equal(r.pairing.isOpen(), false);
  assert.equal(r.handlers["pp:open"]({ sender: w.webContents, senderFrame: {} }).ok, false); // a frame inside it
  const a = r.handlers["pp:open"](r.from(w));
  assert.equal(a.ok, true);
  assert.match(a.code, /^\d{6}$/);
  assert.equal(a.host, "graphics.example.ts.net");
  assert.equal(r.pairing.holds(a.code), true);
  r.listeners["pp:close"](other); // not the panel: stays
  assert.equal(w.dead, false);
});

test("closing the panel closes its code, and never a code opened since by another door", () => {
  const r = rig();
  let w = r.panel.show();
  const a = r.handlers["pp:open"](r.from(w));
  r.listeners["pp:close"](r.from(w));
  assert.equal(w.dead, true);
  assert.equal(r.pairing.isOpen(), false);
  assert.equal(r.ticks.size, 0);
  assert.equal(r.panel.isOpen(), false);
  w = r.panel.show();
  assert.equal(r.wins.length, 2); // made fresh each time: nothing is kept while it is shut
  r.handlers["pp:open"](r.from(w));
  const term = r.pairing.open(); // the Terminal command's code replaces the panel's
  w.close();
  assert.equal(r.pairing.holds(term.code), true);
  assert.notEqual(term.code, a.code === term.code ? "" : a.code);
});

test("a Mac linked while the code shows is told to the page by name", () => {
  const r = rig();
  const w = r.panel.show();
  const a = r.handlers["pp:open"](r.from(w));
  r.step(1000);
  assert.deepEqual(w.sent, []);
  assert.equal(r.pairing.take(a.code), true); // the other Mac typed it
  r.addPeer("Office Mac");
  r.step(WATCH_MS);
  assert.deepEqual(w.sent, [["pp:linked", "Office Mac"]]);
  assert.equal(r.ticks.size, 0);
});

test("a code closed under the panel (replaced, 5 wrong tries) is told once, after the wait for a new Mac", () => {
  const r = rig();
  const w = r.panel.show();
  r.handlers["pp:open"](r.from(w));
  for (let i = 0; i < 5; i++) r.pairing.take("000000x");
  assert.equal(r.pairing.isOpen(), false);
  r.step(SETTLE_MS);
  assert.deepEqual(w.sent, []);
  r.step(WATCH_MS);
  assert.deepEqual(w.sent, [["pp:ended", undefined]]);
  const b = r.handlers["pp:open"](r.from(w)); // New Code
  assert.equal(r.pairing.holds(b.code), true);
  assert.equal(r.ticks.size, 1);
});

test("pairing.holds and close(code): one opener never ends another's code", () => {
  const p = createPairing({ now: () => 5 });
  const a = p.open();
  assert.equal(p.holds(a.code), true);
  assert.equal(p.holds("nope"), false);
  p.close("nope");
  assert.equal(p.isOpen(), true);
  p.close(a.code);
  assert.equal(p.isOpen(), false);
  p.open(); p.close();
  assert.equal(p.isOpen(), false);
});
