"use strict";
// The water's moving parts (src/renderer/themes/aquarium/water.js, SPEC "Themes" › Aquarium › Water) run in a sandbox
// against canvases that record what is drawn: the net of light and the shafts never add more light than the contrast
// test models (one palette ray over one palette caustic), nothing is redone before it is due, reduced motion draws
// once, and the plan limit's own light fades the shafts out.
const test = require("node:test");
const assert = require("node:assert/strict");
require("../src/lib/aquarium").setAssign(require("./fixtures/fish.json"));   // config fish, as the sample roster has it
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const A = require("../src/lib/aquarium");
const Wt = require("../src/lib/aquariumwater");

const ROOT = path.join(__dirname, "..", "src");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");
const SRC = read("renderer", "themes", "aquarium", "water.js");
const alphaOf = (s) => Number(String(s).match(/[\d.]+/g)[3]);

// A canvas whose 2d context records each fill (with the alpha and blend it was drawn at) and each clear.
function fakeCanvas() {
  const calls = [];
  const g = { globalAlpha: 1, globalCompositeOperation: "source-over", fillStyle: "",
    setTransform() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, putImageData() {},
    clearRect() { calls.push({ op: "clear" }); },
    fill() { calls.push({ op: "fill", a: g.globalAlpha, mix: g.globalCompositeOperation }); },
    fillRect() { calls.push({ op: "rect", a: g.globalAlpha, mix: g.globalCompositeOperation }); },
    drawImage() { calls.push({ op: "img", a: g.globalAlpha, mix: g.globalCompositeOperation }); },
    createRadialGradient: () => ({ addColorStop() {} }),
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    createPattern: () => ({}), createLinearGradient: () => ({ addColorStop() {} }) };
  return { width: 0, height: 0, style: { cssText: "", opacity: "" }, calls, removed: false, getContext: () => g, remove() { this.removed = true; } };
}

function rig({ mode = "dark", reduced = false, phone = false, W = 400, H = 600, light = Wt.lightOf(12, 0) } = {}) {
  const made = [], inserted = [];
  let now = 0;
  const sb = { document: { createElement: () => { const c = fakeCanvas(); made.push(c); return c; } }, performance: { now: () => (now += 0.5) } };
  sb.globalThis = sb;
  vm.runInNewContext(SRC, sb);
  const S = { Wt, t: 0, W, H, floorY: H - 30, P: A.PALETTE[mode], reduced, phone, quiet: false,
    insert: (c) => inserted.push(c), light: () => light, muted: () => S.quiet,
    fish: new Map(), bubbles: [], drawn: 0, D: { bubble() { S.drawn++; } }, noVent: false, free: true, added: [],
    addBubble: (x, y, r, v, q) => { const b = { x, y, r, v, w: 0, burst: !q, span: Math.max(200, y), x0: x, y0: y }; S.bubbles.push(b); S.added.push(b); },
    sandLift: () => 0, avoid: () => [], ventOff: () => S.noVent, canGulp: () => S.free, nestSide: () => -1,
    weeds: [], plants: () => S.weeds, personalityOf: A.personalityOf,
    nightLvl: 0, night: () => S.nightLvl, insertGlow: (c) => { S.glowIn = c; } };
  const wat = sb.AquaWater.create(S);
  wat.resize();
  const [shaftCv, netCv] = inserted;
  const run = (sec, dt = 1 / 60) => { for (let i = 0; i < Math.round(sec / dt); i++) { S.t += dt; wat.draw(); } };
  // The scene's step, as far as the air goes: a fish heads for its gulp spot at `pace` px/s, then the air steps.
  const live = (sec, { dt = 0.05, pace = 40, each } = {}) => { for (let i = 0; i < Math.round(sec / dt); i++) {
    S.t += dt;
    for (const f of S.fish.values()) { const p = wat.gulpTarget(f); if (p && pace) { const d = Math.hypot(p.x - f.x, p.y - f.y) || 1, v = Math.min(d, pace * dt); f.x += (p.x - f.x) / d * v; f.y += (p.y - f.y) / d * v; } }
    wat.step(dt);
    if (each) each();
  } };
  const add = (key, id, y = 300, working = true) => { const f = { key, sp: { ...A.SPECIES[id], id }, x: 200, y, face: 1, depth: 1, base: { bubbles: working }, beh: { mode: "roam" } }; S.fish.set(key, f); return f; };
  return { S, wat, made, inserted, shaftCv, netCv, run, live, add };
}

test("two canvases go under the fish, at half size: the shafts, then the net", () => {
  const { inserted, made, shaftCv, netCv } = rig();
  assert.equal(inserted.length, 2, "two layers inserted");
  assert.equal(made.length, 5, "plus the net's two tiles, never inserted, and the plankton's canvas (its own door)");
  for (const c of [shaftCv, netCv]) { assert.equal(c.width, 200); assert.equal(c.height, 300); assert.match(c.style.cssText, /pointer-events:none/); }
});

for (const mode of ["light", "dark"]) {
  test(`${mode}: the net is two tiles added at half strength each, and never brighter than the palette's caustic`, () => {
    const { S, wat, netCv, run } = rig({ mode });
    const cap = alphaOf(A.PALETTE[mode].caustic);
    wat.draw();
    const rects = netCv.calls.filter((c) => c.op === "rect");
    assert.deepEqual(rects.map((c) => [c.mix, c.a]), [["lighter", 0.5], ["lighter", 0.5], ["destination-in", 1]], "two fills, then the depth mask");
    for (let i = 0; i < 40; i++) {   // across a cloud's whole swing
      run(8, 0.1);
      const op = Number(netCv.style.opacity);
      assert.ok(op <= cap + 1e-9, `opacity ${op} is over the caustic's ${cap} at t ${S.t.toFixed(0)}`);
      assert.ok(Math.abs(op - cap * Wt.cloud(S.t)) < 0.03 * cap + 0.0006, `opacity ${op} follows the cloud at t ${S.t.toFixed(0)}`);
    }
  });

  test(`${mode}: each shaft is three nested wedges at a third of its strength, in the palette's ray color only`, () => {
    const { S, wat, shaftCv } = rig({ mode });
    wat.draw();
    const fills = shaftCv.calls.filter((c) => c.op === "fill");
    const want = Wt.shafts(S.t, S.W, S.light(), Wt.cloud(S.t));
    assert.equal(want.length, 3, "a 400 px tank has three shafts");
    assert.equal(fills.length, want.length * 3);
    assert.equal(wat.stats().shafts, want.length);
    fills.forEach((f, i) => {
      const s = want[Math.floor(i / 3)];
      assert.equal(f.mix, "source-over");
      assert.ok(f.a <= s.a / 3 + 1e-9 && f.a <= 1 / 3, `wedge ${i} drawn at ${f.a}, its shaft is ${s.a}`);
    });
    assert.equal(shaftCv.getContext().fillStyle.constructor, Object, "filled with the fading gradient, not a flat color");
  });
}

test("nothing is redone before it is due: one tile a tick in turn, the shafts on their own beat", () => {
  const { S, wat, shaftCv } = rig();
  wat.draw();
  assert.equal(wat.stats().tiles, 2, "both tiles on the first frame");
  const shaftDraws = () => shaftCv.calls.filter((c) => c.op === "clear").length;
  const before = shaftDraws();
  S.t += 0.01; wat.draw();
  assert.equal(wat.stats().tiles, 2, "a frame 10 ms later recomputes no tile");
  assert.equal(shaftDraws(), before, "and leaves the shafts alone");
  S.t += 0.05; wat.draw();
  assert.equal(wat.stats().tiles, 3, "one tile once the tick is due");
  S.t += 0.02; wat.draw();
  assert.equal(shaftDraws(), before + 1, "the shafts after theirs");
  const phone = rig({ phone: true });
  phone.wat.draw(); phone.S.t += 0.06; phone.wat.draw();
  assert.equal(phone.wat.stats().tiles, 2, "the phone's tick is slower");
  phone.S.t += 0.03; phone.wat.draw();
  assert.equal(phone.wat.stats().tiles, 3);
});

test("a new size or mode redraws at once; the clock going backwards never freezes it", () => {
  const { S, wat, run } = rig();
  run(1);
  const n = wat.stats().tiles;
  wat.setColors(); wat.draw();
  assert.equal(wat.stats().tiles, n + 2, "new colors: both tiles again");
  S.W = 500; wat.resize(); wat.draw();
  assert.equal(wat.stats().tiles, n + 4, "new size: drawn again");
  S.t = 0.001; wat.draw();
  assert.equal(wat.stats().tiles, n + 5, "t before the last draw still draws");
});

test("reduced motion: drawn once, still, then nothing until asked again", () => {
  const { S, wat, shaftCv, netCv, run } = rig({ reduced: true });
  wat.draw();
  assert.equal(wat.stats().tiles, 2);
  assert.equal(shaftCv.calls.filter((c) => c.op === "fill").length, 9, "the shafts are there, still");
  const calls = shaftCv.calls.length + netCv.calls.length;
  run(3);
  assert.equal(wat.stats().tiles, 2, "no tile recomputed");
  assert.equal(shaftCv.calls.length + netCv.calls.length, calls, "nothing drawn");
  wat.redraw(); wat.draw();
  assert.equal(wat.stats().tiles, 4, "redraw() draws once more");
});

test("the plan limit keeps its own light: the shafts ease out over about 2 s and come back", () => {
  const { S, wat, shaftCv, run } = rig();
  wat.draw();
  S.quiet = true;
  run(1);
  const mid = wat.stats().mute;
  assert.ok(mid > 0.3 && mid < 0.7, `half way after 1 s (${mid})`);
  run(1.3);
  assert.equal(wat.stats().mute, 1);
  shaftCv.calls.length = 0;
  run(1);
  assert.ok(shaftCv.calls.length > 5, "still on its beat");
  assert.ok(shaftCv.calls.every((c) => c.op === "clear"), "only cleared: no shaft drawn");
  S.quiet = false;
  run(2.3);
  assert.equal(wat.stats().mute, 0);
  shaftCv.calls.length = 0;
  run(0.2);
  assert.ok(shaftCv.calls.some((c) => c.op === "fill"), "the shafts are back");
});

test("night: one pale moonbeam; unmount takes both canvases away", () => {
  const { wat, shaftCv, netCv } = rig({ light: Wt.lightOf(2, 1) });
  wat.draw();
  assert.equal(shaftCv.calls.filter((c) => c.op === "fill").length, 3, "one shaft");
  wat.unmount();
  assert.ok(shaftCv.removed && netCv.removed);
});

test("the tank's old drifting sheets and fixed rays are gone; every door loads the water rules", () => {
  const scene = read("renderer", "themes", "aquarium", "scene.js");
  assert.ok(!/causticTile/.test(scene), "scene.js no longer lays the caustic tiles");
  assert.ok(!/\banims\b/.test(scene), "nor animates them");
  assert.match(scene, /D\.background\(gb, W, H, floorY, P, \{ rays: false \}\)/, "the tank's background has no fixed rays");
  assert.match(scene, /themes\/aquarium\/water\.js/);
  assert.match(read("renderer", "themes", "aquarium", "draw.js"), /function paintWater\(g, W, H, floorY, P, \{ rays = true \} = \{\}\)/);
  assert.match(read("renderer", "index.html"), /<script src="\.\.\/lib\/aquariumwater\.js"><\/script>/);
  assert.match(read("phone", "index.html"), /<script src="\/lib\/aquariumwater\.js"><\/script>/);
});

// ---------- the air ----------
test("the vent breathes a thin column from one spot in the sand: quiet bubbles that never raise the frame rate", () => {
  const { S, wat, live } = rig();
  live(60);
  const v = wat.dev.vent();
  assert.equal(v.x, Wt.ventSpot(400, false, [])); assert.equal(v.y, S.floorY + 3);
  assert.ok(S.added.length > 40, `a steady column (${S.added.length} in a minute)`);
  assert.ok(S.added.every((b) => !b.burst), "all quiet");
  assert.equal(wat.bursts(), 0);
  assert.ok(S.added.every((b) => Math.abs(b.x0 - v.x) <= 1.5 && b.y0 === v.y), "all from the one spot");
  assert.ok(S.bubbles.filter((b) => b.y > S.floorY - 40).every((b) => Math.abs(b.x - v.x) < 30), "a column where it leaves the sand (higher up it leans with the current)");
  // Nothing while the limit shows, in the weekly limit's quiet, or under reduced motion.
  for (const set of [(r) => { r.S.quiet = true; }, (r) => { r.S.noVent = true; }]) { const r = rig(); set(r); r.live(30); assert.equal(r.S.added.length, 0); }
  const still = rig({ reduced: true }); still.live(30); assert.equal(still.S.added.length, 0, "reduced motion: no bubbles");
});

test("every bubble grows as it rises and pops into a small ring at the top edge; a big burst never floods it with rings", () => {
  const { S, wat, live } = rig();
  S.noVent = true;
  S.addBubble(200, 120, 2, 40);
  let most = 0, grew = 0;
  live(6, { each: () => { most = Math.max(most, wat.dev.rings()); if (S.bubbles[0]) grew = S.bubbles[0].r; } });
  assert.ok(grew > 2 && grew <= 2 * (1 + Wt.GROW) + 1e-9, `it grew (${grew})`);
  assert.equal(S.bubbles.length, 0, "gone at the surface");
  assert.equal(most, 1, "one ring where it popped");
  assert.equal(wat.dev.rings(), 0, "and the ring fades");
  for (let i = 0; i < 90; i++) S.addBubble(10 + i * 4, 30 + (i % 5), 3, 90);
  assert.equal(wat.stats().bubbles, 90);
  live(0.05); assert.ok(wat.bursts() > 12, "a burst is counted (the scene holds 60 fps for it)");
  most = 0; live(3, { each: () => { most = Math.max(most, wat.dev.rings()); } });
  assert.ok(most > 0 && most <= 24, `rings capped (${most})`);
});

test("the betta goes up for a gulp while it works: a ring, one bubble, two more in its nest, never past its cap", () => {
  const { S, wat, live, add } = rig();
  S.noVent = true;
  const f = add("D", "betta"), other = add("A", "tang");
  live(35);
  assert.ok(f.gulpGo > 0 || f.nest >= 2, "it sets off within its first half minute");
  live(20);
  assert.equal(f.nest, 2, "the first gulp starts the nest");
  assert.ok(f.y <= Wt.GULP_Y + 8, "taken at the top edge");
  assert.equal(S.added.length, 1, "one bubble let go"); assert.equal(S.added[0].burst, false);
  assert.equal(f.gulp, 1, "it gulps"); assert.equal(wat.gulpTarget(f), null, "and goes back to its own way");
  assert.ok(f.gulpAt > S.t && f.gulpAt - S.t <= 90, "the next is 40 to 90 s after the gulp (up to 38 s ago here)");
  assert.equal(other.nest, undefined, "only the betta");
  for (let i = 0; i < 12; i++) { f.y = 300; wat.dev.gulp(); live(30); }
  assert.equal(f.nest, Wt.NEST_MAX, "the nest stops at its cap");
  const g = fakeCanvas().getContext(); g.ellipse = () => {}; g.stroke = () => {};
  wat.drawFar(g);
  assert.equal(S.drawn, Wt.NEST_MAX, "every nest bubble drawn");
  // It stops working: no more gulps, and the nest thins away.
  f.base = { bubbles: false }; wat.dev.gulp(); live(30);
  assert.equal(wat.gulpTarget(f), null);
  assert.ok(f.nest < Wt.NEST_MAX && f.nest > Wt.NEST_MAX - 2, `thinning (${f.nest})`);
  live(Wt.NEST_MAX * Wt.NEST_THIN_S);
  assert.equal(f.nest, 0);
});

test("the betta never goes up while it may not, and gives up a gulp it cannot reach", () => {
  const { S, wat, live, add } = rig();
  S.noVent = true; S.free = false;
  const f = add("D", "betta");
  wat.dev.gulp(); live(10);
  assert.equal(wat.gulpTarget(f), null, "on a trip, following him or eating: it stays");
  S.free = true; live(1);
  assert.ok(wat.gulpTarget(f), "free again: it goes");
  assert.equal(wat.gulpTarget(f).y, Wt.GULP_Y);
  live(26, { pace: 0 });   // held where it is
  assert.equal(wat.gulpTarget(f), null, "given up after 25 s");
  assert.equal(f.nest || 0, 0);
  S.quiet = true; wat.dev.gulp(); live(5);
  assert.equal(wat.gulpTarget(f), null, "never while the plan limit shows");
});

test("a fish that eats near the top lets one or two bubbles go, and leaves a ring only right at the surface", () => {
  const { S, wat, add } = rig();
  const f = add("A", "tang", 30);
  wat.ate(f);
  assert.ok(S.added.length >= 1 && S.added.length <= 2); assert.ok(S.added.every((b) => !b.burst));
  assert.equal(wat.dev.rings(), 1);
  f.y = 70; S.added.length = 0; wat.ate(f);
  assert.ok(S.added.length >= 1); assert.equal(wat.dev.rings(), 1, "below the surface: bubbles, no ring");
  f.y = 200; S.added.length = 0; wat.ate(f); wat.ate(null);
  assert.equal(S.added.length, 0, "deeper: nothing");
  const still = rig({ reduced: true }); still.wat.ate(still.add("A", "tang", 30));
  assert.equal(still.S.added.length, 0);
});

test("the scene: no fish trails bubbles, the air steps once a frame, only bursts hold 60 fps", () => {
  const scene = read("renderer", "themes", "aquarium", "scene.js");
  assert.ok(!/bubbleAt/.test(scene), "the fish trail is gone");
  assert.match(scene, /wat\.step\(dt\);/);
  assert.match(scene, /wat\.bursts\(\) > 12/);
  assert.ok(!/bubbles\.length > 12/.test(scene));
  assert.match(scene, /burst: !quiet/);
  assert.match(scene, /const up = wat\.gulpTarget\(f\); if \(up\) return up;/);
  assert.ok(scene.indexOf("wat.gulpTarget(f)") > scene.indexOf("if (follower === f && pointer) return"), "the gulp comes after the follower");
  assert.ok(typeof A.PALETTE.dark.rock === "string" && typeof A.PALETTE.light.rock === "string", "the vent's mouth has its color");
});

// ---------- the drift ----------
// A context that records each small square drawn: { style, a, x, y, d }.
function dots() {
  const out = [], g = fakeCanvas().getContext();
  g.ellipse = () => {}; g.stroke = () => {};
  g.fillRect = (x, y, d) => out.push({ style: g.fillStyle, a: g.globalAlpha, x, y, d });
  return { g, out };
}

test("specks hang in the water: 40 (the phone 18), carried and wrapped inside it, never brighter than a bubble", () => {
  for (const mode of ["light", "dark"]) {
    const { S, wat, live } = rig({ mode });
    S.noVent = true;
    const at = wat.dev.specks().map((q) => q.x + q.y);
    assert.equal(at.length, 40);
    live(60);
    const now = wat.dev.specks();
    assert.ok(now.some((q, i) => Math.abs(q.x + q.y - at[i]) > 5), "they drift");
    assert.ok(now.every((q) => q.x >= -4.001 && q.x <= S.W + 4.001 && q.y >= -4.001 && q.y <= S.floorY + 0.001), "all inside the water");
    const { g, out } = dots();
    wat.drawFar(g);
    assert.equal(out.length, 40, "each drawn once, and no sand in still water");
    const cap = alphaOf(A.PALETTE[mode].bubble);
    assert.ok(out.every((q) => q.a <= cap + 1e-9 && q.a > 0 && q.d <= 2.8), "small, and at most a bubble's own strength");
    assert.equal(wat.stats().specks, 40);
  }
  assert.equal(rig({ phone: true }).wat.dev.specks().length, 18);
});

test("specks keep their place across a resize, and hang still under reduced motion", () => {
  const { S, wat } = rig();
  const was = wat.dev.specks().map((q) => ({ x: q.x, y: q.y }));
  S.W = 800; S.floorY = 285;
  const now = wat.dev.specks();
  assert.equal(now.length, 40);
  now.forEach((q, i) => { assert.ok(Math.abs(q.x - was[i].x * 2) < 1e-6); assert.ok(Math.abs(q.y - was[i].y / 2) < 1e-6); });
  const still = rig({ reduced: true });
  const at = still.wat.dev.specks().map((q) => q.x + q.y);
  still.live(10);
  assert.deepEqual(still.wat.dev.specks().map((q) => q.x + q.y), at, "not stepped");
  const { g, out } = dots();
  still.wat.drawFar(g);
  assert.equal(out.length, 40, "but drawn");
});

test("a hurrying fish drags the specks and bubbles near it along; one at its cruising pace does not", () => {
  const { S, wat, live, add } = rig();
  S.noVent = true;
  const f = add("A", "tang", 300);
  const sp = wat.dev.specks()[0];
  const put = () => { sp.x = 185; sp.y = 300; sp.px = sp.py = 0; };
  put(); f.vx = 34; f.vy = 0; live(0.05);
  assert.equal(wat.dev.wakes().length, 0, "cruising: no wake");
  assert.equal(sp.px, 0);
  put(); f.vx = 100; live(0.05);
  assert.equal(wat.dev.wakes().length, 1);
  assert.ok(sp.px > 5, `the speck behind it is carried its way (${sp.px})`);
  S.addBubble(186, 300, 2, 30, true); f.vx = 100; live(0.05);
  assert.ok(S.bubbles[0].px > 5, "and so is a bubble");
  f.vx = 0; live(4);
  assert.ok(Math.abs(sp.px) < 0.1, "the push fades");
  // The crab leaves none, and nothing moves the limit's quiet water.
  const c = add("C", "crab", S.floorY + 7); c.vx = 100; f.vx = 0; live(0.05);
  assert.equal(wat.dev.wakes().length, 0);
  f.vx = 100; S.quiet = true; live(0.05);
  assert.equal(wat.dev.wakes().length, 0);
});

test("sand flies up where a fish comes to rest near the bottom: once, a few grains, gone in under a second", () => {
  const { S, wat, live, add } = rig();
  S.noVent = true;
  const f = add("A", "tang", S.floorY - 25);
  f.beh = { mode: "sleep" }; f.vx = 0;
  live(1);
  assert.equal(wat.dev.grains().length, 0, "one that was already still raises nothing");
  f.vx = 20; live(0.5); assert.equal(wat.dev.grains().length, 0, "nor one still swimming");
  f.vx = 1; live(0.05);
  assert.equal(wat.dev.grains().length, 8, "it settles: one puff");
  assert.ok(wat.dev.grains().every((q) => Math.abs(q.x - f.x) < 12), "under it");
  live(0.3); assert.equal(wat.dev.grains().length, 8, "no second puff while it stays");
  const { g, out } = dots();
  wat.drawFar(g);
  assert.equal(out.filter((q) => q.style === S.P.sand[0]).length, 8, "drawn in the sand's color");
  live(Wt.PUFF_S); assert.equal(wat.dev.grains().length, 0, "settled again");
  // Not high in the water, not a working fish stopping, not while the limit shows.
  f.y = 200; f.vx = 20; live(0.2); f.vx = 0; live(0.2); assert.equal(wat.dev.grains().length, 0);
  f.y = S.floorY - 25; f.beh = { mode: "roam" }; f.vx = 20; live(0.2); f.vx = 0; live(0.2); assert.equal(wat.dev.grains().length, 0);
  f.beh = { mode: "away" }; S.quiet = true; f.vx = 20; live(0.2); f.vx = 0; live(0.2); assert.equal(wat.dev.grains().length, 0);
});

test("the crab kicks up a little sand as it walks, the parrotfish as it grazes; never more than the cap", () => {
  const { S, wat, live, add } = rig();
  S.noVent = true;
  const c = add("C", "crab", S.floorY + 7);
  c.vx = 0; live(2); assert.equal(wat.dev.grains().length, 0, "standing: none");
  c.vx = 12; live(0.55); assert.equal(wat.dev.grains().length, 3, "walking: a small one about every half second");
  c.y = S.floorY - 100; live(2); assert.equal(wat.dev.grains().length, 0, "on the glass: none");
  c.vx = 0;
  const p = add("P", "parrot", S.floorY - 30); p.vx = 20;
  live(0.4); assert.equal(wat.dev.grains().length, 3, "grazing");
  p.y = 200; live(2); assert.equal(wat.dev.grains().length, 0, "up in the water: none");
  for (let i = 0; i < 40; i++) wat.dev.puff(100);
  assert.ok(wat.dev.grains().length <= 90, `capped (${wat.dev.grains().length})`);
});

test("a plant leans with the current and bends the way a passing fish goes, then eases back", () => {
  const { S, wat, live, add } = rig();
  S.noVent = true; S.weeds = [{ x: 200, top: 500, base: 570 }, { x: 40, top: 520, base: 570 }];
  live(1);
  assert.ok(Math.abs(wat.shear(0) - Wt.currentLean(wat.current())) < 1e-9, "no fish: the current alone");
  assert.ok(Math.abs(wat.shear(0)) <= 0.14);
  const f = add("A", "tang", 540); f.vx = 50;
  live(1.5);
  const bent = wat.shear(0) - Wt.currentLean(wat.current());
  assert.ok(bent > 0.08 && bent <= Wt.BEND_MAX, `bent the way it swims (${bent})`);
  assert.ok(Math.abs(wat.shear(1) - Wt.currentLean(wat.current())) < 1e-6, "a plant out of its reach is not");
  f.vx = -50; live(1.5);
  assert.ok(wat.shear(0) - Wt.currentLean(wat.current()) < -0.08, "the other way");
  f.x = 380; live(3);
  assert.ok(Math.abs(wat.shear(0) - Wt.currentLean(wat.current())) < 0.005, "it eases back once the fish has gone");
  f.x = 200; live(1); S.quiet = true; live(3);
  assert.ok(Math.abs(wat.shear(0)) < 0.005, "the limit's quiet water: upright");
});

test("small fish step aside for the shark: the darters and plain swimmers ahead of its nose, no one else", () => {
  const { S, wat, add } = rig();
  const shark = add("S", "shark", 300); shark.x = 150; shark.face = 1;
  const tang = add("A", "tang", 310); tang.x = 220;
  const p = wat.fleeTarget(tang);
  assert.deepEqual(p, Wt.fleePoint({ x: 220, y: 310, len: tang.sp.len }, { x: 150, y: 300, face: 1, len: shark.sp.len }, { W: S.W, floorY: S.floorY }));
  assert.ok(p && Math.abs(p.y - shark.y) >= 50, "well off its line");
  const betta = add("D", "betta", 290); betta.x = 210;
  assert.ok(wat.fleeTarget(betta), "a plain swimmer too");
  tang.x = 80; assert.equal(wat.fleeTarget(tang), null, "behind it: no");
  tang.x = 220;
  for (const id of ["puffer", "jelly", "octopus", "manta", "parrot"]) { const o = add(id, id, 310); o.x = 220; assert.equal(wat.fleeTarget(o), null, `${id} does not`); }
  assert.equal(wat.fleeTarget(shark), null, "nor the shark from itself");
  shark.beh = { mode: "sleep" }; assert.equal(wat.fleeTarget(tang), null, "a sleeping shark scares no one");
  shark.beh = { mode: "roam" }; shark.riding = true; assert.equal(wat.fleeTarget(tang), null, "nor one away in the other window");
  shark.riding = false; S.quiet = true; assert.equal(wat.fleeTarget(tang), null, "never while the plan limit shows");
  S.quiet = false; assert.ok(wat.fleeTarget(tang));
  const still = rig({ reduced: true }); const s2 = still.add("S", "shark", 300); s2.x = 150; const t2 = still.add("A", "tang", 310); t2.x = 220;
  assert.equal(still.wat.fleeTarget(t2), null, "reduced motion: everyone stays parked");
});

test("the scene: plants take the water's shear, the step aside comes last and only for roaming or idling fish", () => {
  const scene = read("renderer", "themes", "aquarium", "scene.js");
  assert.match(scene, /k = reduced \? 0 : lean - wat\.shear\(i\) \+ gags\.plantShear\(i\);/);
  assert.match(scene, /if \(k\) \{ g\.save\(\); g\.transform\(1, 0, k, 1, -k \* by, 0\); \}/);
  assert.match(scene, /if \(\(b\.mode === "roam" \|\| b\.mode === "home"\) && !\(f\.chew > 0\) && !\(si != null && school\.shark\)\) \{ const aside = wat\.fleeTarget\(f\); if \(aside\) \{ f\.fleeAt = t; return aside; \} \}/);
  const at = (s) => { const i = scene.indexOf(s); assert.ok(i > 0, s); return i; };
  const flee = at("wat.fleeTarget(f)");
  for (const before of ["const lt = lim.target(f)", "if (tripping(f) && f.sp.id !== \"crab\")", "if (f.sp.id === \"crab\") { const fed", "if (fed) return fed;", "if (follower === f && pointer) return", "wat.gulpTarget(f)"])
    assert.ok(at(before) < flee, `${before} comes first`);
  assert.match(scene, /if \(f\.fleeAt === t\) speed = Math\.max\(speed, sp\.speed \* 1\.7\);/);
  assert.match(scene, /plants: \(\) => WEEDS\.map/);
  assert.match(scene, /personalityOf: A\.personalityOf/);
});

// Night plankton (water.js "glow", SPEC "Themes" › Night plankton).
test("night plankton: nothing by day; at night a swimming fish trails sparks, never past one spark's peak; the limit clears it", () => {
  for (const mode of ["light", "dark"]) {
    const { S, wat, made } = rig({ mode });
    const glow = made[4];
    assert.equal(S.glowIn, glow, "its own canvas, through insertGlow (above the veil)");
    assert.equal(glow.width, 200);
    const f = S.fish.size ? null : (() => { const k = { key: "a", sp: { ...A.SPECIES.tang, id: "tang" }, x: 200, y: 300, vx: 0, vy: 0, face: 1, depth: 1, base: {}, beh: { mode: "roam" } }; S.fish.set("a", k); return k; })();
    f.vx = A.SPECIES.tang.speed * 2;
    const go = (sec) => { for (let i = 0; i < sec * 20; i++) { S.t += 0.05; wat.step(0.05); wat.draw(); } };
    go(5);
    assert.equal(wat.dev.sparks().length, 0, "day: no sparks");
    assert.equal(glow.calls.length, 0, "day: never drawn, not even cleared");
    S.nightLvl = 1; go(3);
    assert.ok(wat.dev.sparks().length > 5, `night: sparks behind it (${wat.dev.sparks().length})`);
    assert.ok(wat.dev.sparks().length <= 90);
    // The fish's own sparks (its row): the vent sparks now and then too, at the sand far below it (the rare red).
    for (const q of wat.dev.sparks().filter((s) => Math.abs(s.y - f.y) < 50)) assert.ok(q.x < f.x, "behind its tail (it faces +x)");
    const imgs = glow.calls.filter((c) => c.op === "img");
    assert.ok(imgs.length > 0);
    for (const c of imgs) { assert.ok(c.a > 0 && c.a <= 1); assert.equal(c.mix, "source-over", "drawn over each other: overlaps stay ≤ 1"); }
    assert.equal(Number(glow.style.opacity), alphaOf(A.PALETTE[mode].plankton), "the canvas is the palette's peak");
    f.vx = 0; S.quiet = true; go(1);
    assert.equal(wat.dev.sparks().length, 0, "the plan limit: gone");
    const n = glow.calls.length; go(1);
    assert.equal(glow.calls.length, n, "nothing lit: nothing redrawn");
  }
});
