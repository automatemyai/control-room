"use strict";
// Things to click (SPEC "Aquarium events" › Things to click): the hit boxes (A.propsOf, A.propAt) per prop and window
// size, the rotation and easing (A.nextGag, A.gagEnv), and gags.js run in a sandbox: a tap plays one gag that ends on
// time, a second tap while it plays does nothing, reduced motion plays none, every override stays a finite number.
const test = require("node:test");
const assert = require("node:assert/strict");
require("../src/lib/aquarium").setAssign(require("./fixtures/fish.json"));   // config fish, as the sample roster has it
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const A = require("../src/lib/aquarium");

const SRC = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "themes", "aquarium", "gags.js"), "utf8");
const canvas = () => new Proxy({}, { get: (o, k) => (k in o ? o[k] : () => ({ addColorStop() {} })), set: (o, k, v) => { o[k] = v; return true; } });

// A scene laid out the way scene.js lays it out at width W (floor 54 px of sand under a 700 px window).
function layout(W) {
  const floorY = 700 - 54, by = floorY + 9;
  const WEEDS = [[0.05, 66, 7], [0.11, 44, 6], [0.3, 34, 5], [0.57, 50, 6], [0.86, 80, 8], [0.93, 48, 6], [0.97, 30, 5]];
  return {
    wreck: { x: W * 0.44, w: Math.min(200, W * 0.24), y: by },
    treasure: { clam: W * 0.7, chest: W * 0.78, y: floorY + 12 },
    crab: { x: W * 0.2, y: floorY + 7, len: 34, wall: 0 },
    turtle: { x: W * 0.5, y: 200, len: 60 * 0.85 },
    weeds: WEEDS.map(([x, h, w]) => ({ x: W * x, top: by - h, base: by, w })),
    season: [{ x: W * 0.2, y: by }, { x: W * 0.62, y: by }],
    holiday: { x: W * 0.8, y: by },
  };
}

for (const W of [400, 900, 1600]) for (const phone of [false, true]) {
  test(`propAt: every prop is hit at its centre and at its padded edge, W ${W} ${phone ? "phone" : "desktop"}`, () => {
    const ps = A.propsOf(layout(W)), m = phone ? A.PROP_MIN.phone : A.PROP_MIN.desk;
    assert.ok(ps.length >= 10);
    for (const p of ps) {
      const others = ps.filter((q) => q !== p);
      // The centre: this prop, unless another's centre sits exactly as close (never with these layouts).
      assert.equal(A.propAt(p.cx, p.cy, ps, phone), p, `${p.id}:${p.i} centre`);
      // Every box is at least the minimum target in both directions.
      const hw = Math.max(p.w, m) / 2, hh = Math.max(p.h, m) / 2;
      assert.ok(hw * 2 >= m && hh * 2 >= m);
      // Just inside the box's edge something is hit; just outside it this prop is not.
      assert.ok(A.propAt(p.cx + hw - 0.5, p.cy, ps, phone));
      const out = A.propAt(p.cx + hw + 0.5, p.cy, ps, phone);
      assert.ok(out !== p, `${p.id}:${p.i} outside`);
      if (out) assert.ok(others.includes(out));
    }
  });
}

test("propAt: open water far from every prop is a miss (food)", () => {
  const ps = A.propsOf(layout(900));
  assert.equal(A.propAt(450, 60, ps, true), null);
  assert.equal(A.propAt(-100, -100, ps, false), null);
  assert.equal(A.propAt(10, 10, [], true), null);
});

test("propAt: where boxes overlap, the nearer centre wins", () => {
  const ps = [{ id: "a", i: 0, cx: 100, cy: 100, w: 10, h: 10 }, { id: "b", i: 0, cx: 130, cy: 100, w: 10, h: 10 }];
  assert.equal(A.propAt(112, 100, ps, true).id, "a");
  assert.equal(A.propAt(118, 100, ps, true).id, "b");
});

test("propsOf: the crab climbing the glass is not a toy; missing props and bad numbers are skipped", () => {
  const on = A.propsOf({ crab: { x: 100, y: 600, len: 34, wall: 0.2 } }), up = A.propsOf({ crab: { x: 100, y: 300, len: 34, wall: 0.9 } });
  assert.deepEqual(on.map((p) => p.id), ["crab"]);
  assert.deepEqual(up, []);
  assert.deepEqual(A.propsOf({}), []);
  assert.deepEqual(A.propsOf({ turtle: { x: NaN, y: 1, len: 50 }, treasure: { clam: 10, chest: null, y: 600 } }).map((p) => p.id), ["clam"]);
});

test("nextGag rotates through a prop's gags; unknown props have none", () => {
  for (const [id, list] of Object.entries(A.GAGS)) {
    for (let n = 0; n < list.length * 2; n++) assert.equal(A.nextGag(id, n), list[n % list.length]);
    for (const g of list) assert.ok(A.GAG_S[g] > 0 && A.GAG_S[g] <= 2, `${g} ≤ 2 s`);
  }
  assert.equal(A.nextGag("nope", 0), null);
});

test("gagEnv: 0 at both ends, 1 in the middle, rises then falls without a jump", () => {
  assert.equal(A.gagEnv(0), 0); assert.equal(A.gagEnv(1), 0); assert.equal(A.gagEnv(-1), 0); assert.equal(A.gagEnv(NaN), 0);
  assert.equal(A.gagEnv(0.5), 1);
  let prev = 0;
  for (let k = 0.001; k <= 0.5; k += 0.001) { const v = A.gagEnv(k); assert.ok(v >= prev - 1e-12); assert.ok(v - prev < 0.05); prev = v; }
  for (let k = 0.5; k < 1; k += 0.001) { const v = A.gagEnv(k); assert.ok(v <= prev + 1e-12); assert.ok(prev - v < 0.05); prev = v; }
});

function rig({ reduced = false } = {}) {
  const sb = { globalThis: {}, Math, Map, Object, Number, Array };
  sb.globalThis = sb;
  vm.runInNewContext(SRC, sb);
  const D = { wreckSpot: (x, y, w, p) => ({ x: x + p.u * w / 2, y: y - 10 }), parts: { eye() {} }, creature() {} };
  const S = { A, D, t: 0, W: 900, P: A.PALETTE.light, mode: "light", reduced, schedules: 0, bubbles: 0,
    schedule() { S.schedules++; }, addBubble() { S.bubbles++; } };
  const gags = sb.AquaGags.create(S);
  const run = (sec, dt = 0.05) => { for (let i = 0; i < sec / dt; i++) { S.t += dt; gags.step(); draw(); } };
  const g = canvas();
  const draw = () => { gags.drawClam(g, 100, 600); gags.drawChest(g, 130, 600); gags.drawWreck(g, { x: 400, y: 655, w: 200 });
    for (let i = 0; i < 7; i++) gags.drawPlant(g, i, 100, 590, 655); gags.drawHoliday(g, 700, 655); };
  return { S, gags, run };
}

test("gags.js: a tap plays the prop's next gag, a tap while it plays does nothing, it ends on time, then the next one plays", () => {
  const { S, gags, run } = rig();
  assert.equal(gags.busy(), false);
  assert.equal(gags.play({ id: "chest", i: 0 }), "coins");
  assert.equal(gags.busy(), true);
  assert.ok(S.schedules > 0);
  assert.equal(gags.play({ id: "chest", i: 0 }), null);
  run(A.GAG_S.coins + 0.1);
  assert.equal(gags.busy(), false);
  assert.equal(gags.play({ id: "chest", i: 0 }), "crab");
  run(2.1);
  assert.equal(gags.play({ id: "chest", i: 0 }), "burp");
  run(0.5);
  assert.ok(S.bubbles > 0, "the burp lets bubbles go");
  run(2);
  assert.equal(gags.play({ id: "chest", i: 0 }), "coins");
});

test("gags.js: each plant keeps its own rotation and can play at once; unknown props play nothing", () => {
  const { gags } = rig();
  assert.equal(gags.play({ id: "plant", i: 0 }), "rustle");
  assert.equal(gags.play({ id: "plant", i: 3 }), "rustle");
  assert.equal(gags.dev.live().length, 2);
  assert.equal(gags.play({ id: "nope", i: 0 }), null);
  assert.equal(gags.play(null), null);
});

test("gags.js: reduced motion plays no gag", () => {
  const { gags } = rig({ reduced: true });
  assert.equal(gags.play({ id: "wreck", i: 0 }), null);
  assert.equal(gags.busy(), false);
});

test("gags.js: every override is a finite number all the way through every gag, and quiet when none plays", () => {
  const { S, gags } = rig();
  assert.equal(gags.clamOpen(), null); assert.equal(gags.chestOpen(), null); assert.equal(gags.crabBody(), null); assert.equal(gags.holiday(), null);
  assert.equal(gags.wreckRock(), 0); assert.equal(gags.plantShear(0), 0); assert.equal(gags.turtleShell(), 0); assert.equal(gags.seasonTilt(0), 0);
  const fin = (v, what) => assert.ok(Number.isFinite(v), `${what} = ${v}`);
  for (const [id, list] of Object.entries(A.GAGS)) for (let n = 0; n < list.length; n++) {
    const gag = gags.play({ id, i: 0 });
    assert.equal(gag, list[n]);
    const dur = A.GAG_S[gag];
    for (let k = 0; k <= dur + 0.05; k += 0.02) {
      S.t += 0.02; gags.step();
      const c = gags.clamOpen(), h = gags.chestOpen(), cb = gags.crabBody(), hol = gags.holiday();
      if (c != null) { fin(c, `${gag} clam`); assert.ok(c >= 0 && c <= 1); }
      if (h != null) { fin(h, `${gag} chest`); assert.ok(h >= 0 && h <= 1); }
      if (cb) for (const v of Object.values(cb)) fin(v, `${gag} crab`);
      if (hol) for (const v of Object.values(hol)) fin(v, `${gag} holiday`);
      fin(gags.wreckRock(), gag); fin(gags.plantShear(0), gag); fin(gags.seasonTilt(0), gag);
      const sh = gags.turtleShell(); fin(sh, gag); assert.ok(sh >= 0 && sh <= 1);
      const g = canvas();
      gags.drawClam(g, 100, 600); gags.drawChest(g, 130, 600); gags.drawWreck(g, { x: 400, y: 655, w: 200 }); gags.drawPlant(g, 0, 100, 590, 655); gags.drawHoliday(g, 700, 655);
    }
    assert.equal(gags.busy(), false, `${gag} ended`);
  }
});

test("gags.js: the lids ease shut at the end (no snap back when the gag lets go)", () => {
  const { S, gags } = rig();
  for (const id of ["clam", "clam", "chest", "chest", "chest"]) {
    const gag = gags.play({ id, i: 0 }), dur = A.GAG_S[gag];
    let lastV = null;
    while (gags.busy()) { S.t += 0.01; const v = id === "clam" ? gags.clamOpen() : gags.chestOpen(); if (v != null) lastV = v; gags.step(); }
    assert.ok(lastV < 0.05, `${gag} ends shut (${lastV})`);
    assert.ok(dur > 0);
  }
});

// ---------- fish gags (Round 9 piece 2) ----------
const fishOf = (key, id, x = 300, y = 300, depth = 1) => ({ key, sp: { id, len: A.SPECIES[id].len }, x, y, depth, faceA: 1 });

test("fishGag: every swimming species has its own gag; the crab and turtle are props; any other is a guppy's flip", () => {
  for (const id of Object.keys(A.SPECIES)) {
    if (id === "crab" || id === "turtle") assert.equal(A.fishGag(id), null, id);
    else assert.ok(A.FISH_GAG_S[A.fishGag(id)] > 0, id);
  }
  assert.equal(A.fishGag("whatever"), "flip");
  const swimmers = Object.keys(A.SPECIES).filter((id) => id !== "crab" && id !== "turtle" && id !== "guppy");
  assert.equal(new Set(swimmers.map(A.fishGag)).size, swimmers.length, "no two species share a gag");
});

test("fishLevel: a tap within 3 s of the last gag ending escalates, capped; later starts over; never past 2 s", () => {
  assert.equal(A.fishLevel(null, 10), 0);
  assert.equal(A.fishLevel({ end: 10, level: 0 }, 12.9), 1);
  assert.equal(A.fishLevel({ end: 10, level: 1 }, 11), 2);
  assert.equal(A.fishLevel({ end: 10, level: 2 }, 11), A.FISH_LEVEL_MAX);
  assert.equal(A.fishLevel({ end: 10, level: 2 }, 13.1), 0);
  for (const gag of Object.keys(A.FISH_GAG_S)) for (let l = 0; l <= A.FISH_LEVEL_MAX; l++) {
    const d = A.fishGagS(gag, l);
    assert.ok(d > 0 && d <= 2, `${gag} level ${l}: ${d}`);
    if (l) assert.ok(d >= A.fishGagS(gag, l - 1));
  }
});

for (const phone of [false, true]) test(`fishAt: centre and padded edge hit; a body hit beats a padded one; ${phone ? "phone" : "desktop"}`, () => {
  const m = phone ? A.PROP_MIN.phone : A.PROP_MIN.desk;
  const boxes = Object.keys(A.SPECIES).filter((id) => A.fishGag(id)).map((id, i) => A.fishBox({ key: id, id, x: 100 + i * 140, y: 300, len: A.SPECIES[id].len * 0.6 }));
  for (const b of boxes) {
    assert.equal(A.fishAt(b.cx, b.cy, boxes, phone).key, b.key);
    assert.equal(A.fishAt(b.cx, b.cy, boxes, phone).body, true);
    const hh = Math.max(b.h, m) / 2;
    assert.equal(A.fishAt(b.cx, b.cy + hh - 0.5, boxes, phone)?.key, b.key, `${b.key} padded edge`);
    assert.equal(A.fishAt(b.cx, b.cy + hh + 0.5, boxes, phone), null, `${b.key} just past`);
  }
  // a small fish's padded box overlaps a big one's body: the body wins even though the small centre is nearer
  const big = A.fishBox({ key: "big", id: "shark", x: 300, y: 300, len: 64 }), small = { key: "small", cx: 300, cy: 318, w: 10, h: 6 };
  const hit = A.fishAt(300, 305, [small, big], phone);
  assert.equal(hit.key, "big"); assert.equal(hit.body, true);
  assert.equal(A.fishAt(300, 300, [{ key: "nan", cx: NaN, cy: 300, w: 10, h: 10 }], phone), null);
});

test("tapTarget: a fish's body beats a prop; a prop beats a fish's padding; neither is food", () => {
  const prop = { id: "wreck", i: 0 }, body = { key: "A", body: true }, pad = { key: "A", body: false };
  assert.deepEqual(A.tapTarget(body, prop), { fish: body });
  assert.deepEqual(A.tapTarget(pad, prop), { prop });
  assert.deepEqual(A.tapTarget(pad, null), { fish: pad });
  assert.deepEqual(A.tapTarget(null, prop), { prop });
  assert.equal(A.tapTarget(null, null), null);
});

test("gags.js fish: every gag plays, stays finite, eases back to the fish's own look, and ends on time", () => {
  const { S, gags } = rig();
  const fin = (v, what) => assert.ok(v === undefined || Number.isFinite(v), `${what} = ${v}`);
  for (const id of Object.keys(A.SPECIES)) {
    const f = fishOf(id, id);
    const gag = gags.playFish(f);
    if (!A.fishGag(id)) { assert.equal(gag, null, id); continue; }
    assert.equal(gag, A.fishGag(id));
    assert.equal(gags.playFish(f), null, "a tap while it plays does nothing");
    const dur = A.fishGagS(gag, 0);
    let last = null;
    for (let k = 0; k <= dur + 0.05; k += 0.02) {
      S.t += 0.02; gags.step();
      const b = gags.fishBody(f);
      if (b) { for (const [n, v] of Object.entries(b)) fin(v, `${gag}.${n}`); last = b; }
      gags.drawFishFx(canvas(), () => f);
    }
    assert.equal(gags.fishBody(f), null, `${gag} ended`);
    // its last frame is (nearly) the fish's own look: no snap when the gag lets go
    const near = (v, want, what) => assert.ok(v === undefined || Math.abs(v - want) < 0.08, `${gag} ends ${what} ${v}`);
    near(last.dx, 0, "dx"); near(last.dy && last.dy / 10, 0, "dy"); near(last.sx, 1, "sx"); near(last.sy, 1, "sy"); near(last.alpha, 1, "alpha");
    near(last.puff, 0, "puff"); near(last.flare, 0, "flare");
    if (last.rot !== undefined) assert.ok(Math.abs(Math.sin(last.rot)) < 0.08 && Math.cos(last.rot) > 0.99, `${gag} rot ${last.rot}`);
    S.t += 5; gags.step();
  }
  assert.equal(gags.busy(), false, "ink and sand gone with their gags");
});

test("gags.js fish: a second tap within 3 s escalates (bigger), later starts over; reduced motion plays none", () => {
  const { S, gags } = rig(), f = fishOf("C", "puffer");
  const peak = () => { let m = 0; while (gags.fishBody(f)) { m = Math.max(m, gags.fishBody(f).puff); S.t += 0.02; gags.step(); } return m; };
  gags.playFish(f); const p0 = peak();
  S.t += 1; gags.playFish(f); const p1 = peak();
  assert.equal(gags.dev.fish().length, 0);
  assert.ok(p1 > p0, `${p1} > ${p0}`);
  S.t += 3.5; gags.playFish(f); assert.equal(gags.dev.fish()[0].level, 0);
  const r = rig({ reduced: true });
  assert.equal(r.gags.playFish(fishOf("A", "tang")), null);
  assert.equal(r.gags.busy(), false);
});

test("gags.js fish: the octopus leaves ink and the parrotfish a puff of sand, both gone by the end", () => {
  const { S, gags } = rig();
  gags.playFish(fishOf("Researcher", "octopus")); assert.ok(gags.dev.fx() > 0, "ink at once");
  S.t += 4; gags.step(); assert.equal(gags.dev.fx(), 0);
  const p = fishOf("E", "parrot");
  gags.playFish(p); assert.equal(gags.dev.fx(), 0);
  let most = 0;
  while (gags.fishBody(p)) { most = Math.max(most, gags.dev.fx()); S.t += 0.02; gags.step(); }
  assert.ok(most >= 9, `sand puffed (${most})`);
  S.t += 2; gags.step();
  assert.equal(gags.dev.fx(), 0);
  assert.equal(gags.busy(), false);
});

test("gags.js ink: the octopus jets off, its siphon streams ink while it goes, the cloud billows, stays finite, and clears", () => {
  const { S, gags } = rig(), f = { ...fishOf("Researcher", "octopus"), vx: 0, vy: 0 };
  assert.equal(gags.playFish(f), "ink");
  assert.ok(f.vy < -60 && Math.abs(f.vx) >= 30, "it jets up and to a side");
  const blob = gags.dev.fx();
  let most = 0;
  for (let k = 0; k < 0.5; k += 0.02) { S.t += 0.02; f.x += f.vx * 0.02; f.y += f.vy * 0.02; gags.step(() => f); most = Math.max(most, gags.dev.fx()); gags.drawFishFx(canvas(), () => f); }
  assert.ok(most >= blob + 25, `a stream behind it (${blob} → ${most})`);
  assert.ok(most <= 140, "capped");
  S.t += 2; gags.step(() => f); assert.ok(gags.dev.fx() > 0, "the cloud lingers past the gag");
  S.t += 2; gags.step(() => f); assert.equal(gags.dev.fx(), 0); assert.equal(gags.busy(), false);
});

// ---------- pulling a fish (Round 11) ----------
test("dragStep: the fish trails his finger on a spring, faces the way it is pulled, stays in the glass", () => {
  let f = { x: 100, y: 300, face: 1, faceA: 1 };
  const box = { W: 800, H: 600, len: 40 };
  for (let i = 0; i < 60; i++) f = { ...f, ...A.dragStep(f, { x: 400, y: 200 }, 1 / 60, box) };
  assert.ok(Math.abs(f.x - 400) < 5 && Math.abs(f.y - 200) < 5, "caught up within a second");
  for (let i = 0; i < 40; i++) f = { ...f, ...A.dragStep(f, { x: f.x - 8, y: f.y }, 1 / 60, box) };
  assert.equal(f.face, -1); assert.ok(f.faceA < -0.9, "nose first, never tail-first");
  const out = A.dragStep(f, { x: -500, y: 5000 }, 1, box); assert.ok(out.x >= 12 && out.y <= 596, "inside the glass");
  for (const v of Object.values(A.dragStep(f, { x: 1, y: 1 }, 0, box))) assert.ok(Number.isFinite(v));
  for (const v of Object.values(A.dragStep({ x: NaN, y: 1 }, { x: NaN, y: 1 }, 1 / 60, box))) assert.ok(Number.isFinite(v));
});
test("dragStep: a fast pull that stops dead carries the fish on past his finger and swings it back; a steady pull does not lean", () => {
  const box = { W: 2000, H: 600, len: 40 };
  let f = { x: 100, y: 300, vx: 0, vy: 0, face: 1, faceA: 1 }, hand = 100;
  for (let i = 0; i < 40; i++) { hand += 15; f = { ...f, ...A.dragStep(f, { x: hand, y: 300 }, 1 / 60, box) }; }   // 900 px/s
  assert.ok(f.x < hand, "a steady pull trails a little behind");
  assert.ok(Math.abs(f.lean) < 0.05, "no pitch on a level, steady pull");
  let most = -1e9, back = 1e9;
  for (let i = 0; i < 90; i++) { f = { ...f, ...A.dragStep(f, { x: hand, y: 300 }, 1 / 60, box) }; most = Math.max(most, f.x); if (most > hand) back = Math.min(back, f.x); }
  assert.ok(most > hand + 5, `overshoots on the stop (${(most - hand).toFixed(1)} px)`);
  assert.ok(back < most - 5, "and swings back");
  assert.ok(Math.abs(f.x - hand) < 2, "then settles under his finger");
  // Yanked upward and stopped: the nose pitches with the swing, within the cap; the tail lashes.
  let g = { x: 500, y: 400, vx: 0, vy: 0, face: 1, faceA: 1 }, peak = 0, whip = 0;
  for (let i = 0; i < 12; i++) { g = { ...g, ...A.dragStep(g, { x: 500, y: 400 - i * 15 }, 1 / 60, box) }; peak = Math.min(peak, g.lean); whip = Math.max(whip, g.whip); }
  assert.ok(peak < -0.05 && peak >= -A.DRAG_LEAN_MAX, "nose up while yanked up");
  assert.ok(whip > 0.2 && whip <= 1);
});
test("handV + flingOf: let go, it leaves at the faster of its own speed and his finger's; only a wild flick is capped", () => {
  assert.deepEqual(A.flingOf(30, 40, null), { vx: 30, vy: 40 });
  assert.deepEqual(A.flingOf(1500, 0, null), { vx: 1500, vy: 0 }, "a fast pull keeps its speed: no braking in his hand");
  assert.deepEqual(A.flingOf(900, 0, { vx: 0, vy: -1800 }), { vx: 0, vy: -1800 }, "his finger was faster: its speed and line");
  assert.deepEqual(A.flingOf(900, 0, { vx: 100, vy: 0 }), { vx: 900, vy: 0 }, "the fish was faster: its own");
  assert.ok(Math.abs(A.flingOf(9000, 0, null).vx - A.FLING_TOP) < 1e-6, "capped");
  assert.deepEqual(A.flingOf(NaN, 5, { vx: NaN, vy: 1 }), { vx: 0, vy: 5 });
  const trail = [{ x: 0, y: 0, at: 800 }, { x: 100, y: 0, at: 950 }, { x: 130, y: 0, at: 966 }, { x: 160, y: 10, at: 983 }, { x: 190, y: 20, at: 1000 }];
  const v = A.handV(trail, 1005);
  assert.ok(Math.abs(v.vx - 1800) < 1 && Math.abs(v.vy - 400) < 1, "the last 100 ms only");
  assert.equal(A.handV(trail, 1200), null, "he had stopped before letting go");
  assert.equal(A.handV(trail.slice(-1), 1005), null); assert.equal(A.handV(null, 5), null);
});
test("glideStep: a flick glides on, slowed by the water, nose first, bounces off the glass and the sand, and ends", () => {
  const box = { W: 800, H: 600, len: 40 };
  let f = { x: 400, y: 300 }, g = { vx: 240, vy: 0, age: 0 }, steps = 0, r;
  do { r = A.glideStep(f, g, 1 / 60, box, 30); f = { x: r.x, y: r.y }; g = r; steps++; } while (!r.done && steps < 1000);
  assert.ok(r.done && steps / 60 <= A.GLIDE_MAX_S + 0.02, "the glide ends");
  assert.ok(f.x > 450 && f.x < 600, `it travelled on (${f.x.toFixed(0)})`);
  assert.equal(r.hit, null);
  // A hard fling crosses the tank, comes back off the glass and is still going a second later.
  f = { x: 100, y: 300, face: 1, faceA: 1 }; g = { vx: 2000, vy: 0, age: 0 }; let hits = 0;
  for (let i = 0; i < 60; i++) { r = A.glideStep(f, g, 1 / 60, box, 30); if (r.hit) hits++; f = { x: r.x, y: r.y, face: r.face, faceA: r.faceA }; g = r; }
  assert.ok(hits >= 1 && !r.done && Math.hypot(r.vx, r.vy) > 200, `still gliding after a second (${Math.hypot(r.vx, r.vy).toFixed(0)} px/s, ${hits} bounces)`);
  const hit = A.glideStep({ x: 785, y: 300, face: 1, faceA: 1 }, { vx: 400, vy: 0 }, 0.1, box, 30);
  assert.ok(hit.x <= 788 && hit.vx < 0 && Math.abs(hit.vx) < 400 * 0.6, "off the glass, softer than it struck");
  assert.ok(hit.hit && !hit.hit.floor && hit.hit.v > 300 && hit.face === -1 && hit.faceA < 1, "it reports the strike and turns to face the way it now goes");
  const sand = A.glideStep({ x: 400, y: 590 }, { vx: 0, vy: 500 }, 0.1, box, 30);
  assert.ok(sand.hit.floor && sand.vy < 0, "off the sand");
});
test("scareOf: a fast finger near a fish startles it away; slow or far does nothing", () => {
  const hand = { x: 100, y: 100, ux: 1, uy: 0, speed: 900 };
  const k = A.scareOf({ x: 100, y: 140, len: 40 }, hand);
  assert.ok(k && k.vy > 0 && k.vx > 0, "away from the finger and a little along its line");
  assert.equal(A.scareOf({ x: 100, y: 140, len: 40 }, { ...hand, speed: 200 }), null);
  assert.equal(A.scareOf({ x: 100, y: 400, len: 40 }, hand), null);
  const under = A.scareOf({ x: 100, y: 100, len: 40 }, hand); assert.ok(under && Number.isFinite(under.vy) && Math.abs(under.vy) > 0, "right under: off to the side");
  assert.ok(Math.hypot(A.scareOf({ x: 100, y: 110, len: 40 }, hand).vy, 0) > Math.abs(A.scareOf({ x: 100, y: 160, len: 40 }, hand).vy), "nearer, harder");
  assert.equal(A.scareOf(null, hand), null); assert.equal(A.scareOf({ x: 1, y: 1 }, { ...hand, x: NaN }), null);
});

// Tickle (ruled 7:33 PM CST 2026-11-14): short quick strokes back and forth over one fish.
function rub(points) { let r = null, at = 0; for (const [x, y, dt] of points) { at += dt; const o = A.rubStep(r, x, y, at); r = o.r; if (o.tickled) return at; } return null; }
const strokes = (n, amp, dt, y = 100) => { const out = []; let x = 100; for (let s = 0; s < n; s++) for (let i = 0; i < 4; i++) { x += (s % 2 ? -1 : 1) * amp / 4; out.push([x, y, dt]); } return out; };
test("rubStep: quick short strokes back and forth tickle; slow, long or one-way never do", () => {
  assert.ok(rub(strokes(5, 24, 25)) !== null, "four quick 24 px strokes tickle");
  assert.equal(rub(strokes(5, 24, 400)), null, "the same strokes over seconds do not");
  assert.equal(rub(strokes(5, 120, 20)), null, "long swings are a pull, not a rub");
  assert.equal(rub(Array.from({ length: 40 }, (_, i) => [100 + i * 3, 100, 20])), null, "one way is a swipe");
  assert.equal(rub(strokes(5, 1, 20)), null, "a tremble is not a stroke");
  // Drifting off: strokes that wander past RUB_SPAN start over.
  const wander = []; let x = 100; for (let s = 0; s < 8; s++) for (let i = 0; i < 4; i++) { x += (s % 2 ? -4 : 10); wander.push([x, 100 + s * 30, 25]); }
  assert.equal(rub(wander), null, "a rub that wanders off the fish starts over");
  assert.deepEqual(A.rubStep(null, NaN, 1, 0), { r: null, tickled: false });
});
test("the tank has no press-and-hold door; its quiet door is the fish under the usage meters", () => {
  const scene = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "themes", "aquarium", "scene.js"), "utf8");
  assert.doesNotMatch(scene, /HOLD_MS/);
  const app = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "app.js"), "utf8");
  assert.match(app, /data-aq-tank-door/);
  assert.match(app, /settings\.theme === "aquarium" && !!globalThis\.AquaTank/);
});

test("sandBot: a pulled or flung fish stops belly-on-the-sand, never under it (his 10:13 PM CST 11-14 'flung past the ground')", () => {
  const box = { W: 800, H: 600, len: 40, floor: 540 }, bot = 540 - 40 * A.SAND_CLEAR;
  assert.equal(A.sandBot(600, 40, 540), bot);
  assert.equal(A.sandBot(600, 40, undefined), 596, "no floor given: the canvas's bottom, as before");
  let f = { x: 400, y: 300, face: 1, faceA: 1 }, g = { vx: 0, vy: A.FLING_TOP, age: 0 }, low = 0, hit = null;
  for (let i = 0; i < 240; i++) { const r = A.glideStep(f, g, 1 / 60, box, 30); low = Math.max(low, r.y); hit = hit || r.hit; f = { x: r.x, y: r.y, face: r.face, faceA: r.faceA }; g = r; }
  assert.ok(low <= bot, "the hardest fling straight down never passes the sand");
  assert.ok(hit && hit.floor && hit.y === bot, "it strikes the sand at the sand");
  let d = { x: 400, y: 500, vx: 0, vy: 0, face: 1, faceA: 1 }, deep = 0;
  for (let i = 0; i < 120; i++) { d = { ...d, ...A.dragStep(d, { x: 400, y: 600 }, 1 / 60, box) }; deep = Math.max(deep, d.y); }
  assert.ok(deep <= bot, "his finger on the sand cannot pull it under");
});
