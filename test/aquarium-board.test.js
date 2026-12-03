"use strict";
// The feeding leaderboard (lib/aquarium.js centralDay / fedStore / fedEat / fedRows / plaqueSpot; themes/aquarium/board.js):
// counts per fish (all time, today, best day, streak, last fed), a new day starts today over, a damaged store keeps every
// good field, the window's old tally is imported once, every pellet a fish eats in events.js reaches the board, the page
// batches its pellets to main's store (window.cr.aquariumEat), the sign sits on the sand or above what covers it, and its
// tap (or Settings) opens the placard card.
const test = require("node:test");
const assert = require("node:assert/strict");
require("../src/lib/aquarium").setAssign(require("./fixtures/fish.json"));   // config fish, as the sample roster has it
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const A = require("../src/lib/aquarium");

const DIR = path.join(__dirname, "..", "src", "renderer", "themes", "aquarium");

test("centralDay is the Central calendar day", () => {
  assert.equal(A.centralDay(Date.parse("2026-11-11T05:30:00Z")), "2026-11-10");   // 11:30 PM CST
  assert.equal(A.centralDay(Date.parse("2026-11-11T06:30:00Z")), "2026-11-11");   // 12:30 AM CST
});

test("fedEat counts all time, today, best day and streak; a new day starts today over", () => {
  let s = A.fedEat(null, "A", 2, "2026-11-10", 100);
  s = A.fedEat(s, "A", 1, "2026-11-10", 200); s = A.fedEat(s, "B", 1, "2026-11-10", 300);
  assert.deepEqual(s.fish.A, { all: 3, day: "2026-11-10", today: 3, best: 3, bestDay: "2026-11-10", streak: 1, last: 200 });
  s = A.fedEat(s, "A", 1, "2026-11-11", 400);
  assert.deepEqual(s.fish.A, { all: 4, day: "2026-11-11", today: 1, best: 3, bestDay: "2026-11-10", streak: 2, last: 400 });
  s = A.fedEat(s, "A", 5, "2026-11-14", 500);   // two days missed: the streak starts over, a new best day
  assert.deepEqual([s.fish.A.streak, s.fish.A.best, s.fish.A.bestDay, s.fish.A.all], [1, 5, "2026-11-14", 9]);
  assert.deepEqual(A.fedEat(s, "A", 0, "2026-11-14", 1), s);   // nothing eaten, a bad day, a bad key: unchanged
  assert.deepEqual(A.fedEat(s, "A", 1, "today", 1), s); assert.deepEqual(A.fedEat(s, "", 1, "2026-11-14", 1), s);
  assert.equal(A.fedTotal(s), 10);
  assert.equal(A.dayBefore("2026-03-01"), "2026-02-28");
});

test("fedStore salvages every good field: one bad field never costs the tally", () => {
  assert.deepEqual(A.fedStore(null), { v: A.FED_V, imported: false, fish: {} });
  assert.deepEqual(A.fedStore(7), { v: A.FED_V, imported: false, fish: {} });
  const s = A.fedStore({ v: 2, imported: true, fish: { A: { all: 40, day: "oops", today: 9, best: 12, bestDay: "2026-11-01", streak: -3, last: "x" }, B: { all: -1, day: "2026-11-10", today: 4 }, C: 5, D: {} } });
  assert.equal(s.imported, true);
  assert.deepEqual(s.fish.A, { all: 40, day: "", today: 0, best: 12, bestDay: "2026-11-01", streak: 0, last: 0 });   // the all-time count survives its bad day
  assert.deepEqual(s.fish.B, { all: 4, day: "2026-11-10", today: 4, best: 4, bestDay: "2026-11-10", streak: 1, last: 0 });   // all time is never under a day's count
  assert.ok(!("C" in s.fish)); assert.equal(s.fish.D.all, 0);
});

test("fedImport adds the window's old tally once and keeps each good count of a damaged one", () => {
  const old = { v: 1, day: "2026-11-13", today: { A: 3, B: 2 }, all: { A: 90, B: 71, C: "many", D: -4 } };   // v1's validTally threw all of this away
  let s = A.fedEat(null, "A", 1, "2026-11-13", 50);   // a pellet main heard before the import
  s = A.fedImport(s, old);
  assert.equal(s.imported, true);
  assert.deepEqual([s.fish.A.all, s.fish.A.today, s.fish.A.best, s.fish.A.last], [91, 4, 4, 50]);
  assert.deepEqual([s.fish.B.all, s.fish.B.today, s.fish.B.day, s.fish.B.streak], [71, 2, "2026-11-13", 1]);
  assert.ok(!("C" in s.fish) && !("D" in s.fish));
  assert.deepEqual(A.fedImport(s, old), s);   // a second import changes nothing
  assert.equal(A.fedTotal(A.fedImport(null, "junk")), 0);
});

test("fedRows: every fish in the tank plus past eaters, by all time or by today, ranked with a bar share", () => {
  let s = A.fedImport(null, { v: 1, day: "2026-11-10", today: { B: 3, A: 1 }, all: { A: 9, B: 3, Gone: 4 } });
  const rows = A.fedRows(s, "2026-11-10", ["A", "B", "C"]);
  assert.deepEqual(rows.map((r) => [r.key, r.all, r.today, r.rank]), [["A", 9, 1, 1], ["Gone", 4, 0, 2], ["B", 3, 3, 3], ["C", 0, 0, 0]]);
  assert.deepEqual([rows[0].label, rows[0].sp, rows[0].share, rows[2].share], ["blue tang", A.speciesFor("A").id, 1, 3 / 9]);
  const td = A.fedRows(s, "2026-11-10", ["A", "B", "C"], "today");
  assert.deepEqual(td.map((r) => [r.key, r.rank]), [["B", 1], ["A", 2], ["Gone", 0], ["C", 0]]);
  const next = A.fedRows(s, "2026-11-11", []);   // tomorrow: today reads 0, yesterday's streak still stands
  assert.ok(next.every((r) => r.today === 0)); assert.equal(next.find((r) => r.key === "B").streak, 1);
  assert.equal(A.fedRows(s, "2026-11-12", []).find((r) => r.key === "B").streak, 0);
});

test("fedShort and fedWhen", () => {
  assert.deepEqual([0, 999, 1000, 1234, 12999, 1250000].map(A.fedShort), ["0", "999", "1k", "1.2k", "12k", "1.2m"]);
  const at = Date.parse("2026-11-13T20:10:00Z");   // 2:10 PM CST
  assert.equal(A.fedWhen(at, at + 3600e3), "2:10 PM"); assert.equal(A.fedWhen(at, at + 86400e3), "Nov 13"); assert.equal(A.fedWhen(0, at), "");
});

test("plaqueSpot: on the sand when open, else just above what covers the sidebar's bottom; post always reaches the sand", () => {
  const box = { x: 0, y: 44, width: 272, height: 600 };
  const sand = A.plaqueSpot(box, 700, null);
  assert.deepEqual(sand, { x: 14, y: 708 - A.PLAQUE.h, w: A.PLAQUE.w, h: A.PLAQUE.h, postTo: 718 });
  const up = A.plaqueSpot(box, 700, 600);
  assert.equal(up.y, 600 - A.PLAQUE.h - 6); assert.equal(up.postTo, 718);
  assert.equal(A.plaqueSpot(null, 700, null), null);
  assert.ok(A.inPlaque(sand, 20, sand.y + 5)); assert.ok(!A.inPlaque(sand, 200, sand.y + 5)); assert.ok(!A.inPlaque(null, 0, 0));
});

test("events.js reports every pellet a fish eats", () => {
  const sb = { Math, Date, Set, Map, Object, Number, Array }; sb.globalThis = sb;
  vm.runInNewContext(fs.readFileSync(path.join(DIR, "events.js"), "utf8"), sb);
  const fish = new Map([["A", { key: "A", sp: A.speciesFor("A"), x: 100, y: 200, vx: 0, vy: 0, depth: 1, alpha: 1, faceA: 1, beh: { mode: "home" } }]]);
  const eaten = [];
  const S = { A, D: {}, fish, t: 0, W: 400, H: 600, floorY: 570, P: A.PALETTE.dark, reduced: false, schedule() {}, visit() {}, drawCreature() {},
    extras: () => null, treasure: () => ({ clam: 288, chest: 322, y: 579 }), onEat: (k) => eaten.push(k) };
  const ev = sb.AquaEvents.create(S);
  ev.drop(100, 200);
  for (let i = 0; i < 400; i++) { S.t += 0.05; ev.step(0.05); const f = fish.get("A"), p = ev.target(f);
    if (p) { const d = Math.hypot(p.x - f.x, p.y - f.y) || 1, v = Math.min(d, 4.5); f.x += (p.x - f.x) / d * v; f.y += (p.y - f.y) / d * v; } }
  assert.ok(eaten.length >= 1); assert.equal(eaten.length, fish.get("A").fed); assert.ok(eaten.every((k) => k === "A"));
});

const plain = (o) => JSON.parse(JSON.stringify(o));   // out of the vm realm, for deepEqual
// The page side: a fake DOM, a fake window.cr backed by lib rules (main's store), timers run by hand.
function boardRig({ freeFrom = 0, store = {}, fixedTank = false, main = null, cr } = {}) {
  const els = [], timers = [];
  const el = () => { const e = { style: {}, attrs: {}, className: "", innerHTML: "", setAttribute(k, v) { e.attrs[k] = v; }, remove() { els.splice(els.indexOf(e), 1); },
    addEventListener(k, f) { e["on" + k] = f; }, contains: (x) => x === e, getBoundingClientRect: () => ({ left: 0, top: 0, width: 330, height: 120 }) }; return e; };
  const water = { matches: (s) => s.includes(".rows") }, text = { matches: () => false };
  const listeners = {}, calls = [];
  const state = { store: main || A.fedStore(null), down: false };
  const api = cr === undefined ? {
    aquariumFed: async () => { calls.push(["fed"]); return state.store; },
    aquariumEat: async (c) => { calls.push(["eat", c]); if (state.down) return { ok: false, offline: true };
      for (const [k, n] of Object.entries(c)) state.store = A.fedEat(state.store, k, n, A.centralDay(Date.now()), Date.now()); return state.store; },
    aquariumFedImport: async (old) => { calls.push(["import", old]); state.store = A.fedImport(state.store, old); return state.store; },
  } : cr;
  const sb = { Math, Date, Set, Map, Object, Number, Array, JSON, String, Promise,
    setTimeout: (f, ms) => { const t = { f, ms }; timers.push(t); return t; }, clearTimeout: (t) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); },
    setInterval: () => 1, clearInterval: () => {},
    window: { innerWidth: 390, innerHeight: 800, devicePixelRatio: 2 },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; } },
    document: { createElement: el, body: { appendChild: (e) => els.push(e) }, elementFromPoint: (x, y) => (y >= freeFrom ? (freeFrom ? text : water) : water) },
    addEventListener: (k, f) => { listeners[k] = f; }, removeEventListener: (k) => { delete listeners[k]; } };
  sb.globalThis = sb;
  vm.runInNewContext(fs.readFileSync(path.join(DIR, "board.js"), "utf8"), sb);
  const S = { A, cr: api, fish: new Map([["A", {}], ["B", {}]]), t: 5, W: 1200, floorY: 700, mode: "light", fixedTank,
    layer: { getBoundingClientRect: () => ({ left: 0, top: 0 }) }, box: () => (fixedTank ? null : { x: 0, y: 44, width: 272, height: 600 }) };
  const b = sb.AquaBoard.create(S);
  const tick = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
  const run = async () => { for (const t of timers.splice(0)) t.f(); await tick(); };   // every waiting timer fires, replies land
  return { b, S, els, store, listeners, calls, state, timers, tick, run };
}

test("board: pellets go to main's store in one batch and the page shows them at once; a reload reads them back", async () => {
  const r = boardRig();
  await r.tick();
  r.b.eat("A"); r.b.eat("A"); r.b.eat("B");
  assert.deepEqual([r.b.dev.store().fish.A.all, plain(r.b.dev.pending())], [2, { A: 2, B: 1 }]);   // shown before main answers
  await r.run();
  assert.deepEqual(plain(r.calls.filter((c) => c[0] === "eat")), [["eat", { A: 2, B: 1 }]]);
  assert.deepEqual([r.state.store.fish.A.all, r.state.store.fish.B.all, plain(r.b.dev.pending())], [2, 1, {}]);
  const again = boardRig({ main: r.state.store }); await again.tick();
  assert.equal(again.b.dev.store().fish.A.all, 2);
});

test("board: the phone's fish count too, into the same store, and the phone never imports", async () => {
  const mac = boardRig(); await mac.tick(); mac.b.eat("A"); await mac.run();
  const phone = boardRig({ fixedTank: true, main: mac.state.store, store: { "cr.aquarium.fed": JSON.stringify({ v: 1, day: "", today: {}, all: { A: 50 } }) } });
  await phone.tick();
  phone.b.eat("A"); await phone.run();
  assert.equal(phone.state.store.fish.A.all, 2);
  assert.ok(!phone.calls.some((c) => c[0] === "import"));
});

test("board: the window's old tally is sent to main once and left in place", async () => {
  const old = JSON.stringify({ v: 1, day: "2026-11-13", today: { A: 3 }, all: { A: 90, B: 71 } });
  const r = boardRig({ store: { "cr.aquarium.fed": old } });
  await r.tick();
  assert.deepEqual(r.calls.map((c) => c[0]), ["import"]);
  assert.equal(A.fedTotal(r.b.dev.store()), 161);
  assert.deepEqual([r.store["cr.aquarium.fed"], r.store["cr.aquarium.fed.moved"]], [old, "1"]);
  const again = boardRig({ store: r.store, main: r.state.store }); await again.tick();
  assert.deepEqual(again.calls.map((c) => c[0]), ["fed"]);
  assert.equal(A.fedTotal(again.b.dev.store()), 161);
});

test("board: pellets the Mac did not answer for are kept and sent again; none is counted twice", async () => {
  const r = boardRig(); await r.tick();
  r.state.down = true;
  r.b.eat("A"); r.b.eat("A"); await r.run();
  assert.deepEqual([plain(r.b.dev.pending()), r.b.dev.store().fish.A.all, r.timers.length, r.timers[0].ms], [{ A: 2 }, 2, 1, 30000]);
  r.state.down = false;
  r.b.eat("A");   // the next pellet takes the waiting ones with it
  assert.equal(r.timers[0].ms, 400);
  await r.run();
  assert.deepEqual([r.state.store.fish.A.all, r.b.dev.store().fish.A.all, plain(r.b.dev.pending())], [3, 3, {}]);
});

test("board: the scene going sends what main has not heard", async () => {
  const r = boardRig(); await r.tick();
  r.b.eat("B"); r.b.stop(); await r.tick();
  assert.equal(r.state.store.fish.B.all, 1);
});

test("board: the sign sits on open sand, climbs above a covering panel, and its tap opens and closes the card", async () => {
  const { b, els, listeners, tick } = boardRig();
  await tick();
  const p = b.dev.spot();
  assert.equal(p.y, 708 - A.PLAQUE.h);
  assert.ok(b.hit(p.x + 4, p.y + 4));
  b.eat("B");
  b.toggle();
  assert.equal(els.length, 1);
  const h = els[0].innerHTML;
  assert.match(h, /<li class="aq-row m1"><span class="aq-rank" aria-label="Rank 1">1<\/span><canvas class="aq-fish" data-key="B"/);
  assert.match(h, /<b>B<\/b><i>angelfish<\/i><\/span><span class="aq-num"><b>1<\/b><i>1 today<\/i>/);
  assert.match(h, /1 pellets all time · 1 today/); assert.match(h, /Not fed yet/);
  assert.ok(h.indexOf('data-key="B"') < h.indexOf('data-key="A"'));   // most eaten first
  assert.equal(els[0].style.top, Math.max(8, p.y - 120 - 8) + "px");   // above the sign
  els[0].onclick({ target: { closest: (s) => (s === "[data-by]" ? { getAttribute: () => "today" } : null) } });
  assert.match(els[0].innerHTML, /data-by="today" role="tab" aria-selected="true" class="on"/);
  assert.match(els[0].innerHTML, /<b>1<\/b><i>1 all time<\/i>/);
  listeners.keydown({ key: "Escape" });
  assert.equal(els.length, 0);
  const up = boardRig({ freeFrom: 600 }).b.dev.spot();   // a panel covers y ≥ 600
  assert.ok(up && up.y + A.PLAQUE.h < 600 && up.postTo === 718);
});

test("board: the phone has no sign; Settings opens its card in the middle of the screen", async () => {
  const { b, els, tick } = boardRig({ fixedTank: true });
  await tick();
  assert.equal(b.dev.spot(), null);
  b.toggle(); assert.equal(els.length, 0);   // no sign, so no tap
  b.show();
  assert.equal(els.length, 1);
  assert.deepEqual([els[0].style.left, els[0].style.top], ["30px", "340px"]);   // (390 − 330) / 2, (800 − 120) / 2
  els[0].onclick({ target: { closest: (s) => (s === "[data-close]" ? {} : null) } });
  assert.equal(els.length, 0);
});

test("board: a page without window.cr (a preview) still counts for the session and never throws", () => {
  const { b } = boardRig({ cr: null });
  b.eat("A"); b.eat("A");
  assert.equal(b.dev.store().fish.A.all, 2);
});
