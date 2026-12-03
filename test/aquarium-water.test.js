"use strict";
// The Aquarium's water (SPEC "Themes" › Aquarium › Water): the current stays gentle and surges rarely, light leans
// with the hour and only ever dims, shafts never overlap, the net's points each go their own way, bubbles grow and
// pop at the top, the vent breathes, specks wrap, and fish move the water only when and where they should.
const test = require("node:test");
const assert = require("node:assert/strict");
require("../src/lib/aquarium").setAssign(require("./fixtures/fish.json"));   // config fish, as the sample roster has it
const Wt = require("../src/lib/aquariumwater");

const seq = (...v) => { let i = 0; return () => v[i++ % v.length]; };

test("the current stays within 6 px/s and its surges are 60 to 140 s apart", () => {
  const starts = [];
  let was = 0;
  for (let t = 0; t < 3000; t += 0.25) {
    const w = Wt.water(t);
    assert.ok(Math.abs(w.cx) <= 6 && Math.abs(w.cy) <= 1.2, `current at ${t}`);
    assert.ok(Math.abs(w.surge) <= 1 && w.sx === w.surge * Wt.SURGE_PX);
    if (w.surge !== 0 && was === 0) starts.push(t);
    was = w.surge;
  }
  assert.ok(starts.length >= 20);
  for (let i = 1; i < starts.length; i++) { const gap = starts[i] - starts[i - 1]; assert.ok(gap >= 59 && gap <= 141, `gap ${gap}`); }
  assert.deepEqual(Wt.water(123.4), Wt.water(123.4));
  assert.equal(Wt.currentLean(Wt.STILL), 0);
  assert.ok(Math.abs(Wt.currentLean({ cx: 6, surge: 1 })) <= 0.14);
  assert.ok(Wt.currentLean({ cx: 4, surge: 0 }) > 0 && Wt.currentLean({ cx: -4, surge: 0 }) < 0);
});

test("light leans left before noon and right after; the sun and the moon never shine together; cloud only dims", () => {
  assert.ok(Wt.lightOf(8).lean < 0 && Wt.lightOf(16).lean > 0);
  assert.equal(Wt.lightOf(12).lean, 0);
  assert.deepEqual(Wt.lightOf(12, 0), { lean: 0, sun: 1, moon: 0 });
  for (let n = 0; n <= 1.001; n += 0.05) { const l = Wt.lightOf(22, n); assert.ok(!(l.sun > 0 && l.moon > 0), `night ${n}`); assert.ok(l.moon <= 0.5); }
  assert.equal(Wt.lightOf(2, 1).sun, 0);
  for (let t = 0; t < 4000; t += 3) { const c = Wt.cloud(t); assert.ok(c >= 0.55 - 1e-9 && c <= 1 + 1e-9); }
});

test("shafts keep to their own lanes at the top and the bottom, so no two ever overlap", () => {
  for (const W of [390, 760, 1280, 2400]) for (let t = 0; t < 2000; t += 7) {
    const list = Wt.shafts(t, W, Wt.lightOf(15), Wt.cloud(t));
    assert.equal(list.length, W < 500 ? 3 : W < 1000 ? 4 : 5);
    list.forEach((s, i) => {
      assert.ok(s.a >= 0 && s.a <= 1);
      const lane = W / list.length, l = i * lane, r = l + lane;
      for (const half of [s.w / 2, (s.w * s.spread) / 2]) assert.ok(s.x - half >= l && s.x + half <= r, `W ${W} t ${t} shaft ${i}`);
    });
  }
  const night = Wt.shafts(10, 1280, Wt.lightOf(1, 1), 1);
  assert.equal(night.length, 1);
  assert.ok(night[0].a <= 0.5);
  assert.deepEqual(Wt.shafts(10, 1280, Wt.lightOf(20, 0.6), 1), []);   // dusk: the sun is down, the moon not yet up
  assert.deepEqual(Wt.shafts(10, 0, Wt.lightOf(12), 1), []);
});

test("the net's points stay on the tile and each moves its own way, never as one sheet", () => {
  const a = Wt.netPoints(10, 3), b = Wt.netPoints(12, 3);
  assert.equal(a.length, 12);
  for (let t = 0; t < 500; t += 1.7) for (const [x, y] of Wt.netPoints(t, 3)) assert.ok(x >= 0 && x < 128 && y >= 0 && y < 128);
  // A sheet would move every point by the same step. Here the steps differ in size and in direction.
  const wrap = (d) => (d > 64 ? d - 128 : d < -64 ? d + 128 : d);
  const steps = a.map((p, i) => [wrap(b[i][0] - p[0]), wrap(b[i][1] - p[1])]);
  const xs = steps.map((s) => s[0]), ys = steps.map((s) => s[1]);
  assert.ok(Math.max(...xs) - Math.min(...xs) > 4 && Math.max(...ys) - Math.min(...ys) > 4);
  assert.ok(xs.some((v) => v > 0.5) && xs.some((v) => v < -0.5) && ys.some((v) => v > 0.5) && ys.some((v) => v < -0.5));
  assert.deepEqual(Wt.netPoints(10, 3), a);
  assert.notDeepEqual(Wt.netPoints(10, 4), a);
});

test("the net is bright only along the lines between points, and wraps", () => {
  const size = 32, out = new Uint8ClampedArray(size * size);
  Wt.netAlpha([[8, 8], [24, 8]], size, out);
  assert.equal(out[8 * size + 8], 0);          // at a point: dark
  assert.equal(out[8 * size + 16], 255);       // halfway between the two: the line
  assert.equal(out[8 * size + 0], 255);        // and halfway round the wrap
  assert.ok(out[8 * size + 14] > 0 && out[8 * size + 14] < 255);
});

test("a bubble grows up to 15%, speeds up as it grows, leans with the current, and pops at the top", () => {
  const q = { x: 100, y: 600, r: 2, v: 30, w: 0 }, still = { x: 100, y: 600, r: 2, v: 30, w: 0 };
  let popped = false, steps = 0, lastR = 2, early = null;
  while (!popped && steps < 5000) {
    popped = Wt.bubbleStep(q, 1 / 30, { cx: 5, cy: 0, surge: 0, sx: 0 }, steps / 30); Wt.bubbleStep(still, 1 / 30, null, steps / 30);
    assert.ok(q.r >= lastR && q.r <= 2 * (1 + Wt.GROW) + 1e-9); lastR = q.r;
    if (steps === 30) early = 600 - q.y;
    steps++;
  }
  assert.ok(popped && q.y - q.r <= 0);
  assert.ok(q.r > 2.2);
  assert.ok(steps / 30 < 600 / 30, "it rose faster than its starting pace");
  assert.ok(early > 0 && early < 40);
  assert.ok(q.x > still.x + 20, "carried by the current");
  // A push from a wake fades away.
  const p = { x: 0, y: 300, r: 2, v: 20, w: 0, px: 30, py: 0 };
  for (let i = 0; i < 90; i++) Wt.bubbleStep(p, 1 / 30, null, 0);
  assert.ok(Math.abs(p.px) < 0.5);
});

test("the vent breathes: a thin column for 6.5 s, then a pause until the next breath", () => {
  assert.ok(Wt.ventOn(0) && Wt.ventOn(6.4) && !Wt.ventOn(6.6) && !Wt.ventOn(10.9) && Wt.ventOn(11));
  assert.ok(Math.abs(Wt.ventNext(1, seq(0)) - 1.25) < 1e-9);
  assert.ok(Math.abs(Wt.ventNext(1, seq(1)) - 1.6) < 1e-9);
  assert.equal(Wt.ventNext(6.4, seq(0.5)), 11 + 0.15);
  let t = 0, n = 0; const r = seq(0.2, 0.7, 0.4);
  while (t < 110) { t = Wt.ventNext(t, r); assert.ok(Wt.ventOn(t), `at ${t}`); n++; }
  assert.ok(n > 100 && n < 200);
  assert.equal(Wt.ventSpot(1000), 620);
  assert.equal(Wt.ventSpot(400, true), 200);
  assert.equal(Wt.ventSpot(1000, false, [600]), 640);
  assert.equal(Wt.ventSpot(1000, false, [600, 650]), 690);
  assert.ok(Wt.ventSpot(40, false, [30]) <= 24);
});

test("specks are carried by the current, sink a little and wrap at every edge", () => {
  const box = { W: 300, floorY: 200 }, list = Wt.specks(40, box, seq(0.1, 0.5, 0.9, 0.3));
  assert.equal(list.length, 40);
  for (const s of list) assert.ok(s.x >= 0 && s.x <= 300 && s.y >= 0 && s.y <= 200 && s.z >= 0.4 && s.z <= 1);
  const a = { x: 100, y: 100, z: 1 }, far = { x: 100, y: 100, z: 0.4 };
  Wt.speckStep(a, 1, { cx: 5, cy: 0, sx: 0, surge: 0 }, box); Wt.speckStep(far, 1, { cx: 5, cy: 0, sx: 0, surge: 0 }, box);
  assert.ok(a.x > far.x && far.x > 100 && a.y > 100);
  assert.equal(Wt.speckStep({ x: 303, y: 50, z: 1 }, 1, { cx: 5, cy: 0, sx: 0, surge: 0 }, box).x, 0);
  assert.equal(Wt.speckStep({ x: -3, y: 50, z: 1 }, 1, { cx: -5, cy: 0, sx: 0, surge: 0 }, box).x, 300);
  assert.ok(Wt.speckStep({ x: 50, y: 199.5, z: 1 }, 1, null, box).y < 0);
  for (let i = 0; i < 4000; i++) { Wt.speckStep(a, 0.05, Wt.water(i * 0.05), box); assert.ok(a.x >= -4 && a.x <= 304 && a.y >= -4 && a.y <= 200); }
});

test("only a fish going well over its cruising pace leaves a wake, and the wake fades with distance", () => {
  const fish = { x: 100, y: 100, vx: 30, vy: 0, len: 40, cruise: 30 };
  assert.equal(Wt.wakeOf(fish), null);
  assert.equal(Wt.wakeOf({ ...fish, vx: 0 }), null);
  const wk = Wt.wakeOf({ ...fish, vx: 60 });
  assert.ok(wk && wk.ux === 1 && wk.uy === 0 && wk.x === 88 && wk.reach === 60 && wk.force === 30);
  assert.equal(Wt.wakeOf({ ...fish, vx: 60, wide: true }).reach, 96);
  assert.equal(Wt.wakeOf({ ...fish, vx: 500 }).force, 40);
  const near = Wt.wakePush(wk, 90, 104), mid = Wt.wakePush(wk, 88, 130);
  assert.ok(near.x > 0 && near.x > mid.x && mid.y > 0);
  assert.equal(Wt.wakePush(wk, 88, 161), null);
  const speck = Wt.pushed({ x: 90, y: 104, px: 0, py: 0 }, [wk, wk]);
  assert.equal(speck.px, near.x);            // two wakes never add past the strongest
  assert.deepEqual(Wt.pushed({ x: 500, y: 500, px: 0, py: 0 }, [wk]), { x: 500, y: 500, px: 0, py: 0 });
});

test("a plant bends the way a passing fish goes, more for the manta, never past its limit", () => {
  const f = { x: 100, y: 180, vx: 40, len: 40 };
  assert.ok(Wt.plantBend(100, 150, 220, [f]) > 0);
  assert.ok(Wt.plantBend(100, 150, 220, [{ ...f, vx: -40 }]) < 0);
  assert.equal(Wt.plantBend(100, 150, 220, [{ ...f, y: 100 }]), 0);      // well above its top
  assert.equal(Wt.plantBend(100, 150, 220, [{ ...f, x: 200 }]), 0);      // out of reach
  assert.equal(Wt.plantBend(100, 150, 220, [{ ...f, vx: 0 }]), 0);
  assert.equal(Wt.plantBend(160, 150, 220, [f]), 0);
  assert.ok(Wt.plantBend(160, 150, 220, [{ ...f, wide: true, beat: 1 }]) > 0);   // the manta reaches further
  assert.ok(Wt.plantBend(100, 150, 220, Array(9).fill(f)) <= Wt.BEND_MAX);
});

test("a sand puff rises, falls back and is gone in under a second", () => {
  const g = Wt.sandPuff(50, 200, seq(0.2, 0.8, 0.5, 0.1), 8);
  assert.equal(g.length, 8);
  for (const q of g) assert.ok(q.vy < 0 && Math.abs(q.x - 50) <= 4 && q.y === 200);
  const q = g[0]; let gone = false, top = 200, n = 0;
  while (!gone && n < 100) { gone = Wt.grainStep(q, 1 / 30, null); top = Math.min(top, q.y); n++; }
  assert.ok(gone && n / 30 <= Wt.PUFF_S + 0.05 && top < 200);
});

test("small darters and plain swimmers ahead of the shark step aside; nobody else does", () => {
  assert.ok(Wt.flees("dart") && Wt.flees(null) && Wt.flees(undefined));
  for (const p of ["patrol", "glide", "graze", "bob", "lurk", "shy"]) assert.equal(Wt.flees(p), false);
  const box = { W: 1000, floorY: 600 }, shark = { x: 400, y: 300, face: 1, len: 78 };
  const below = Wt.fleePoint({ x: 460, y: 320, len: 40 }, shark, box), above = Wt.fleePoint({ x: 460, y: 280, len: 40 }, shark, box);
  assert.deepEqual(below, { x: 490, y: 395 });
  assert.deepEqual(above, { x: 490, y: 205 });
  assert.equal(Wt.fleePoint({ x: 340, y: 300, len: 40 }, shark, box), null);                    // behind it
  assert.equal(Wt.fleePoint({ x: 340, y: 300, len: 40 }, { ...shark, face: -1 }, box).x, 310);  // ahead, it swims left
  assert.equal(Wt.fleePoint({ x: 520, y: 300, len: 40 }, shark, box), null);                    // too far
  assert.equal(Wt.fleePoint({ x: 460, y: 300, len: 90 }, shark, box), null);                    // bigger than it
  assert.equal(Wt.fleePoint({ x: 460, y: 300, len: 40 }, null, box), null);
  // Near the sand there is no room below: it goes over the shark instead.
  const low = Wt.fleePoint({ x: 460, y: 565, len: 40 }, { ...shark, y: 555 }, box);
  assert.ok(low.y < 555 - 50);
  // Always inside the roam box.
  for (let y = 60; y < 570; y += 30) for (const x of [10, 500, 990]) { const p = Wt.fleePoint({ x, y, len: 40 }, { x: x - 20, y, face: 1, len: 78 }, box);
    assert.ok(p && p.x >= 30 && p.x <= 970 && p.y >= 58 && p.y <= 572); }
});

test("the betta gulps every 40 to 90 s and its nest grows to 14, then thins once it stops working", () => {
  assert.equal(Wt.gulpNext(100, seq(0)), 140);
  assert.equal(Wt.gulpNext(100, seq(1)), 190);
  assert.deepEqual(Wt.gulpSpot(5, 800, 46), { x: 46, y: Wt.GULP_Y });
  assert.deepEqual(Wt.gulpSpot(790, 800, 46), { x: 754, y: Wt.GULP_Y });
  let n = 0;
  for (let i = 0; i < 12; i++) n = Wt.nestAfter(n, { gulp: true, working: true });
  assert.equal(n, Wt.NEST_MAX);
  assert.equal(Wt.nestAfter(4, { gulp: true, working: false }), 4);        // a gulp while not working adds nothing
  assert.equal(Wt.nestAfter(4, { working: true, dt: 100 }), 4);            // it holds while it works
  assert.equal(Wt.nestAfter(4, { working: false, dt: Wt.NEST_THIN_S }), 3);
  assert.equal(Wt.nestAfter(0.2, { working: false, dt: 60 }), 0);
  assert.equal(Wt.nestAfter(undefined), 0);
  assert.deepEqual(Wt.nestSpot(800, -1), { x: 30, y: 7 });
  assert.deepEqual(Wt.nestSpot(800, 1), { x: 770, y: 7 });
  const raft = Wt.nestBubbles(13.7, Wt.nestSpot(800, 1), 2);
  assert.equal(raft.length, 13);
  for (const b of raft) assert.ok(Math.abs(b.x - 770) < 14 && b.y >= 7 && b.y < 20 && b.r >= 1.5 && b.r <= 2.4);
  assert.deepEqual(Wt.nestBubbles(13.7, Wt.nestSpot(800, 1), 2), raft);
  assert.deepEqual(Wt.nestBubbles(0, Wt.nestSpot(800, 1)), []);
});

// Night plankton (SPEC "Themes" › Night plankton).
test("night plankton: none by day or at dusk, full in deep night, rising with the night", () => {
  const A = require("../src/lib/aquarium");
  for (const h of [8, 12, 17.9, 19, 6.5]) assert.equal(Wt.glowK(A.nightLevel(h)), 0, `hour ${h}`);
  for (const h of [22.5, 23.5, 1, 3.9]) assert.equal(Wt.glowK(A.nightLevel(h)), 1, `hour ${h}`);
  assert.equal(Wt.glowK(NaN), 0); assert.equal(Wt.glowK(undefined), 0); assert.equal(Wt.glowK(2), 1);
  let was = 0;
  for (let l = 0; l <= 1.0001; l += 0.05) { const k = Wt.glowK(l); assert.ok(k >= was && k >= 0 && k <= 1, `level ${l}`); was = k; }
});

test("night plankton: each speck flashes once in its own 15 to 35 s, up in 0.15 s and out over 1.2 s", () => {
  for (let i = 0; i < 20; i++) {
    let flashes = 0, on = false, peak = 0, lit = 0;
    for (let t = 0; t < 70; t += 0.01) { const v = Wt.twinkle(i, t);
      assert.ok(v >= 0 && v <= 1, `speck ${i} at ${t}`); peak = Math.max(peak, v); if (v > 0) lit += 0.01;
      if (v > 0.5 && !on) { flashes++; on = true; } else if (v === 0) on = false; }
    assert.ok(flashes >= 2 && flashes <= 5, `speck ${i}: ${flashes} flashes in 70 s`);
    assert.ok(peak > 0.9, `speck ${i} reaches its peak`);
    assert.ok(lit / flashes < Wt.TW_UP + Wt.TW_FADE + 0.05, `speck ${i} lit no longer than one flash`);
  }
  assert.equal(Wt.twinkle(3, 12.5), Wt.twinkle(3, 12.5), "the same every run");
});

test("night plankton: a slow fish sheds nothing, a faster one more, capped; the manta's wings × 1.6", () => {
  assert.equal(Wt.shedRate(0, 20), 0); assert.equal(Wt.shedRate(5.9, 20), 0); assert.equal(Wt.shedRate(NaN, 20), 0);
  let was = 0;
  for (let v = 6; v <= 120; v += 2) { const r = Wt.shedRate(v, 20); assert.ok(r >= was && r <= Wt.SHED_MAX, `v ${v}`); was = r; }
  assert.equal(Wt.shedRate(40, 20), Wt.SHED_MAX, "full at twice its cruise");
  assert.equal(Wt.shedRate(200, 20), Wt.SHED_MAX);
  assert.ok(Math.abs(Wt.shedRate(40, 20, true) - Wt.SHED_MAX * 1.6) < 1e-9);
  assert.ok(Wt.shedRate(10, 0) > 0, "no cruise known: still finite");
});

test("night plankton: a spark lives 0.8 to 1.6 s, flares in 0.1 s, fades out and drifts with the current", () => {
  const q = Wt.spark(100, 50, seq(0.5));
  assert.ok(Math.abs(q.life - 1.2) < 1e-9); assert.equal(q.lum, 0);
  let t = 0, peak = 0, dead = false;
  const cur = { cx: 5, cy: 0, sx: 0 };
  while (!dead && t < 3) { dead = Wt.sparkStep(q, 0.02, cur); t += 0.02; peak = Math.max(peak, q.lum);
    assert.ok(q.lum >= 0 && q.lum <= 1); if (t > 0.1 && !dead) assert.ok(q.lum < peak + 1e-9, "only fades after its flare"); }
  assert.ok(dead && Math.abs(t - 1.2) < 0.03, `dies at its life, ${t}`);
  assert.equal(q.lum, 0);
  assert.ok(peak > 0.7, `flares to ${peak}`);
  assert.ok(q.x > 103 && q.x < 104, `carried at 0.6 of the current: ${q.x}`);
  assert.ok(q.y > 52 && q.y < 53, `sinks 2 px/s: ${q.y}`);
  for (const r of [0, 0.999]) { const s = Wt.spark(0, 0, seq(r)); assert.ok(s.life >= 0.8 && s.life <= 1.6); }
});

test("swipeStep: a ring every RIPPLE_GAP px of his swipe, with a wake along its heading; nothing for a short move or bad input", () => {
  const W = require("../src/lib/aquariumwater.js");
  const last = { x: 100, y: 100, at: 1 };
  const short = W.swipeStep(last, 110, 100, 1.05);
  assert.equal(short.ring, false); assert.equal(short.last, last);
  const go = W.swipeStep(last, 100 + W.RIPPLE_GAP, 100, 1.1);
  assert.equal(go.ring, true); assert.deepEqual(go.last, { x: 100 + W.RIPPLE_GAP, y: 100, at: 1.1 });
  assert.ok(Math.abs(go.speed - W.RIPPLE_GAP / 0.1) < 1e-6, "its speed since the last ring");
  assert.equal(go.wake.ux, 1); assert.equal(go.wake.uy, 0); assert.ok(go.wake.force > 0 && go.wake.force <= 60);
  assert.ok(W.wakePush(go.wake, go.wake.x + 10, go.wake.y).x > 0, "it pushes specks the way he swiped");
  assert.equal(W.swipeStep(null, 1, 1, 1).ring, false);
  assert.equal(W.swipeStep(last, NaN, 1, 1).ring, false);
});

test("churnWake: a pulled or flung fish shoves more water than a fingertip: wider with its body, harder with speed, capped", () => {
  const st = Wt.swipeStep({ x: 0, y: 0, at: 0 }, 30, 0, 0.02);
  const wk = Wt.churnWake(st.wake, st.speed, 50);
  assert.equal(wk.reach, Wt.RIPPLE_REACH + 50); assert.equal(wk.force, Wt.CHURN_FORCE);
  assert.ok(wk.force > st.wake.force && wk.ux === 1 && wk.born === 0.02);
  assert.equal(Wt.churnWake(st.wake, 100, NaN).force, 30); assert.equal(Wt.churnWake(st.wake, NaN, NaN).reach, Wt.RIPPLE_REACH);
});

test("eddies: a stir sheds eddies off either side spinning opposite ways; the water between them follows the body", () => {
  const wk = { x: 100, y: 100, ux: 1, uy: 0 };
  const a = Wt.eddyOf(wk, 1000, 40, 1), b = Wt.eddyOf(wk, 1000, 40, -1);
  assert.ok(a.y > 100 && b.y < 100 && a.spin === 1 && b.spin === -1, "one each side, opposite spin");
  assert.ok(a.x < 100, "behind the body");
  const mid = { x: a.x, y: 100 }, pa = Wt.eddyPush(a, mid.x, mid.y), pb = Wt.eddyPush(b, mid.x, mid.y);
  assert.ok(pa.x > 0 && pb.x > 0, "between them the water goes the body's way");
  assert.ok(Wt.eddyPush(a, a.x, a.y + a.r * 2).x < 0, "outside it curls back");
  assert.equal(Wt.eddyPush(a, a.x + a.r * Wt.EDDY_REACH, a.y), null, "nothing past its reach");
  assert.equal(Wt.eddyPush(a, a.x, a.y), null, "nothing at its eye");
  assert.ok(a.force <= Wt.EDDY_FORCE && Wt.eddyOf(wk, 1e6, 40, 1).force === Wt.EDDY_FORCE, "capped");
  assert.ok(Wt.eddyOf(wk, 500, 0, 1).force < Wt.eddyOf(wk, 500, 40, 1).force, "a fingertip turns less water than a fish");
  for (const v of Object.values(Wt.eddyOf(wk, NaN, NaN, 0))) assert.ok(Number.isFinite(v));
  const x0 = a.x, r0 = a.r; let dead = false, n = 0;
  while (!dead && n < 1000) { dead = Wt.eddyStep(a, 1 / 60); n++; }
  assert.ok(Math.abs(n / 60 - Wt.EDDY_S) < 0.05 && a.x > x0 && a.r > r0, "carried along, widening, gone in EDDY_S");
  assert.ok(Math.hypot(Wt.eddyPush(a, a.x + 5, a.y).x, Wt.eddyPush(a, a.x + 5, a.y).y) < 1e-6, "a dead eddy turns nothing");
});

test("swirl and motes: a speck is carried round an eddy at a steady distance; a mote rides it and dies", () => {
  const e = Wt.eddyOf({ x: 0, y: 0, ux: 1, uy: 0 }, 800, 40, 1); e.vx = 0; e.vy = 0;
  const p = { x: e.x + e.r, y: e.y }, d0 = e.r; let turned = 0, prev = 0;
  for (let i = 0; i < 30; i++) { Wt.swirl(p, [e], 1 / 240); const an = Math.atan2(p.y - e.y, p.x - e.x); turned += Math.abs(an - prev) < 3 ? an - prev : 0; prev = an; }
  assert.ok(turned > 0.3, "it goes round (clockwise on screen for spin +1)");
  assert.ok(Math.abs(Math.hypot(p.x - e.x, p.y - e.y) - d0) < 3, "round, not away");
  assert.ok(p.sw > 0);
  assert.equal(Wt.swirl({ x: 9999, y: 9999 }, [e], 0.1).sw, 0);
  const m = Wt.mote(e.x + e.r, e.y, 0, 0, () => 0);
  assert.equal(m.life, Wt.MOTE_S[0]);
  let gone = false, n = 0; const y0 = m.y;
  while (!gone && n < 1000) { gone = Wt.moteStep(m, 1 / 60, [e], [], null); n++; }
  assert.ok(Math.abs(n / 60 - Wt.MOTE_S[0]) < 0.05 && m.y !== y0, "moved by the eddy, gone at its life");
});
