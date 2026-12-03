"use strict";
// The aquarium's plan-limit states (SPEC "Aquarium" › Plan limit): the pure side (src/lib/aquarium.js) and the moving
// parts (src/renderer/themes/aquarium/limit.js) in a sandbox against fake fish: enter, hold, the revival once per
// window (never on a reload), taps, reduced motion.
const test = require("node:test");
const assert = require("node:assert/strict");
require("../src/lib/aquarium").setAssign(require("./fixtures/fish.json"));   // config fish, as the sample roster has it
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const A = require("../src/lib/aquarium");

const SRC = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "themes", "aquarium", "limit.js"), "utf8");
const canvas = () => new Proxy({}, { get: (o, k) => (k in o ? o[k] : () => ({ addColorStop() {}, width: 40 })), set: (o, k, v) => { o[k] = v; return true; } });
const FIVE = Date.parse("2026-11-05T23:00:00Z");

function rig({ reduced = false, limit = null } = {}) {
  const els = [];
  const document = { createElement: () => { const e = { style: {}, remove() { e.gone = true; } }; els.push(e); return e; } };
  const sb = { globalThis: {}, Math, Date, Set, Map, Object, Number, Array, String, document };
  sb.globalThis = sb;
  vm.runInNewContext(SRC, sb);
  const fish = new Map();
  ["Integrator", "A", "B", "C", "Fixer"].forEach((key, index) => fish.set(key, { key, index, sp: A.speciesFor(key), x: 100 + index * 60, y: 300, vx: 0, vy: 0,
    depth: 1, faceA: 1, seed: index, beh: { mode: "home" } }));
  const S = { A, D: { sign: (...a) => S.signs.push(a[5] + ":" + a[3]) }, fish, t: 0, W: 800, H: 600, floorY: 570, P: A.PALETTE.light, reduced, ex: { limit },
    bubbles: 0, signs: [], free: { x: 500, y: 520 }, schedule() {}, addBubble() { S.bubbles++; }, extras: () => S.ex, rest: () => 9, insert() {}, drawCreature() {},
    freeSpot: () => S.free };
  const lim = sb.AquaLimit.create(S);
  const run = (sec, dt = 0.05) => { for (let i = 0; i < sec / dt; i++) {
    S.t += dt; lim.step(dt);
    for (const f of fish.values()) { const p = lim.target(f); if (p) { const d = Math.hypot(p.x - f.x, p.y - f.y) || 1, v = Math.min(d, 120 * dt); f.x += (p.x - f.x) / d * v; f.y += (p.y - f.y) / d * v; } if (f.loop > 0) f.loop = Math.max(0, f.loop - dt * 5); }
    lim.drawFar(canvas()); lim.drawNear(canvas());
  } };
  return { S, lim, fish, run, els };
}
const SESSION = { scope: "session", resetsAt: FIVE }, WEEK = { scope: "week", resetsAt: Date.parse("2026-11-12T01:00:00Z") };

test("limitMoment: the first look plays nothing; entering plays enter; ending plays the revival once", () => {
  let r = A.limitMoment(undefined, SESSION);
  assert.deepEqual(r, { moment: null, seen: "session" }, "a reload mid-limit: no replay");
  assert.deepEqual(A.limitMoment(undefined, null), { moment: null, seen: "" });
  r = A.limitMoment("", WEEK); assert.equal(r.moment, "enter");
  r = A.limitMoment(r.seen, WEEK); assert.equal(r.moment, null);
  r = A.limitMoment(r.seen, null); assert.equal(r.moment, "revive");
  r = A.limitMoment(r.seen, null); assert.equal(r.moment, null, "once");
  assert.equal(A.limitMoment("session", WEEK).moment, "enter", "the session limit turning into the week's");
});

test("spots, sign and timeline: the session sleeps on the sand, the week floats at the surface; Central words", () => {
  const s = A.limitSpot("session", 2, 5, 800, 570, 9), w = A.limitSpot("week", 2, 5, 800, 570, 9);
  assert.equal(s.y, 562); assert.ok(w.y < 80);
  assert.ok(s.x > 0 && s.x < 800 && w.x > 0 && w.x < 800);
  const now = Date.parse("2026-11-05T22:30:00Z");
  assert.equal(A.limitSign(SESSION, now), "Back at 5:00 PM");
  assert.equal(A.limitSign(WEEK, now), "Back Wed 7:00 PM");
  assert.ok(A.reviveAt(1) > A.reviveAt(0) && A.reviveEnd(11) >= A.REVIVE.DART);
  assert.equal(A.fpsFor([{ mode: "roam" }], "still"), 15);
});

test("session limit watched: the fish go to sleep on the sand, closed eyes, z's, moonlight, the sign; no visits", () => {
  const { S, lim, fish, run } = rig();
  lim.poll(true);                       // first look: nothing
  S.ex = { limit: SESSION }; lim.poll(true);
  assert.equal(lim.active(), true);
  run(8);
  for (const f of fish.values()) { assert.ok(Math.abs(f.y - (f.sp.id === "crab" ? 577 : 562)) < 2, `${f.key} on the sand`); assert.equal(lim.body(f).eyes, "closed"); }
  assert.equal(lim.state().k > 0.9, true);
  assert.equal(lim.blocksVisits(), true);
  assert.ok(S.signs.includes("session:Back at 5:00 PM") || S.signs.some((x) => /^session:Back /.test(x)), S.signs[0]);
  assert.equal(lim.front(fish.get("A")), 1, "sleepers drawn sharp, over the dusk");
  S.free = null; run(2.5); S.signs.length = 0; run(1);   // re-measured within 2 s
  assert.deepEqual(S.signs, [], "no open water for it (the phone's list): no sign; the banner says the time");
  assert.equal(lim.quiet(), false, "the clam still breathes; the fish don't trail bubbles (scene)");
  assert.equal(lim.still(), true, "settled: the loop slows");
});

test("weekly limit watched: X eyes, belly-up at the surface, bubbles stop, the turtle in its shell; a tap twitches a fish", () => {
  const { S, lim, fish, run } = rig();
  lim.poll(true);
  S.ex = { limit: WEEK }; lim.poll(true);
  run(10);
  for (const f of fish.values()) { assert.ok(f.sp.id === "crab" ? f.y > 570 : f.y < 80, `${f.key} at the surface (the crab on its back on the sand)`); assert.equal(lim.body(f).eyes, "x"); assert.ok(f.roll > 3, "belly-up"); }
  assert.equal(lim.quiet(), true);
  assert.equal(lim.state().turtle, true);
  const a = fish.get("A");
  assert.equal(lim.tap(a.x + 3, a.y), true);
  assert.ok(a.twitch > 0 && lim.busy());
  assert.equal(lim.tap(5, 590), false, "no fish there");
});

test("revival: once per window, a flash and a bubble burst, each fish flips upright in turn, then back to normal", () => {
  const { S, lim, fish, run } = rig();
  lim.poll(true); S.ex = { limit: WEEK }; lim.poll(true); run(10);
  S.ex = { limit: null }; lim.poll(true);
  assert.equal(lim.reviving(), true);
  run(0.3);
  assert.ok(S.bubbles >= 80, "a burst of bubbles");
  const flips = [];
  for (let i = 0; i < 40; i++) { run(0.05); for (const f of fish.values()) if (f.flipped && !flips.includes(f.key)) flips.push(f.key); }
  assert.deepEqual(flips, ["Integrator", "A", "B", "C", "Fixer"], "one after another, in sidebar order");
  run(A.reviveEnd(5) + 1);
  assert.equal(lim.reviving(), false);
  for (const f of fish.values()) { assert.ok(Math.abs(f.roll) < 0.01, "upright"); assert.equal(lim.target(f), null, "normal swimming"); assert.equal(lim.body(f).eyes, null); }
  const before = S.bubbles;
  lim.poll(true); run(1);
  assert.equal(S.bubbles, before, "not again");
});

test("a reload mid-limit shows the state at once and never plays a revival it did not see begin… but does play one it sees end", () => {
  const { S, lim, fish } = rig({ limit: WEEK });
  lim.poll(true);
  assert.equal(lim.state().k, 1);
  for (const f of fish.values()) assert.equal(f.roll, Math.PI);
  S.ex = { limit: null }; lim.poll(true);
  assert.equal(lim.reviving(), true);
  const r2 = rig({ limit: null }); r2.lim.poll(true);
  assert.equal(r2.lim.reviving(), false, "a fresh window after it ended: nothing");
});

test("reduced motion: the state is drawn still and the revival is skipped", () => {
  const { S, lim, fish, els } = rig({ reduced: true });
  lim.poll(true); S.ex = { limit: SESSION }; lim.poll(true);
  assert.equal(lim.state().k, 1);
  assert.equal(els[2].style.opacity, "1", "moonlight on, no easing");
  S.ex = { limit: null }; lim.poll(true);
  assert.equal(lim.reviving(), false);
  assert.equal(els[2].style.opacity, "0");
  for (const f of fish.values()) assert.equal(lim.target(f), null);
});

// ---------- carry over (SPEC "Updates"): the same fish continue after a reload ----------
test("scene state round-trips: positions as shares of the tank, phases and the limit; malformed → start fresh", () => {
  const fish = [{ key: "A", x: 300, y: 200, vx: 12, vy: -3, face: 1, faceA: 0.8, wagP: 4.2, seed: 7.1, roll: Math.PI, depth: 1.1, alpha: 0.9, ba: 0.9, bd: 1, tx: 10, ty: 20, retarget: 33 },
    { key: "Fixer", x: 900, y: 827, vx: 0, vy: 0, walk: 3, wall: 0 }];
  const s = A.packScene({ fish, W: 1200, H: 860, t: 812.5, weedT: 400, turtle: { x: 600, y: 300, dir: -1, wag: 2 }, limit: { seen: "week", scope: "week", k: 1 } });
  const back = JSON.parse(JSON.stringify(s));
  assert.equal(A.validScene(back), back);
  const a = A.carriedFish(back, "A", 1200, 860);
  assert.deepEqual([Math.round(a.x), Math.round(a.y), a.vx, a.faceA, a.wagP, a.seed, a.roll], [300, 200, 12, 0.8, 4.2, 7.1, Math.PI]);
  assert.equal(Math.round(A.carriedFish(back, "A", 600, 430).x), 150, "a smaller tank keeps the same place in it");
  assert.equal(A.carriedFish(back, "Nobody", 1200, 860), null);
  assert.equal(back.t, 812.5); assert.deepEqual(back.limit, { seen: "week", scope: "week", k: 1 });
  for (const bad of [null, {}, { ...back, v: 2 }, { ...back, t: "x" }, { ...back, fish: { A: { fx: NaN, fy: 0 } } }]) assert.equal(A.validScene(bad), null);
});

test("the limit's own state carries: a reload mid-limit neither re-enters nor replays", () => {
  const { S, lim } = rig();
  lim.poll(true); S.ex = { limit: WEEK }; lim.poll(true);
  const st = JSON.parse(JSON.stringify(lim.snapshot()));
  const r2 = rig({ limit: WEEK });
  r2.lim.restore(st); r2.lim.poll(true);
  assert.equal(r2.lim.reviving(), false); assert.equal(r2.lim.active(), true);
  r2.S.ex = { limit: null }; r2.lim.poll(true);
  assert.equal(r2.lim.reviving(), true, "it ended after the reload: the revival plays in the new page");
});
