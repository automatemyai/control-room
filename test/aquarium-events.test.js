"use strict";
// The aquarium's moments (src/renderer/themes/aquarium/events.js, SPEC "Aquarium") run in a sandbox against fake
// fish and a canvas that records nothing: feeding ends with every pellet eaten, the finale and the pearl play once
// per flush and never on a reload, babies come and go with helpers, a stuck fish taps twice, reduced motion skips.
const test = require("node:test");
const assert = require("node:assert/strict");
require("../src/lib/aquarium").setAssign(require("./fixtures/fish.json"));   // config fish, as the sample roster has it
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const A = require("../src/lib/aquarium");

const SRC = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "themes", "aquarium", "events.js"), "utf8");
const canvas = () => new Proxy({}, { get: (o, k) => (k in o ? o[k] : () => ({ addColorStop() {} })), set: (o, k, v) => { o[k] = v; return true; } });

function rig({ reduced = false, extras = { flush: null, broadcasts: [] } } = {}) {
  const sb = { globalThis: {}, Math, Date, Set, Map, Object, Number, Array };
  sb.globalThis = sb;
  vm.runInNewContext(SRC, sb);
  const fish = new Map();
  const mk = (key, x, y, mode = "home") => fish.set(key, { key, sp: A.speciesFor(key), x, y, vx: 0, vy: 0, depth: 1, alpha: 1, faceA: 1,
    beh: { mode, full: false } });
  mk("A", 100, 200); mk("B", 300, 250, "sleep"); mk("C", 200, 120, "attention");
  const S = { A, D: {}, fish, t: 0, W: 400, H: 600, floorY: 570, P: A.PALETTE.dark, reduced, visits: 0, ex: extras, eats: [], onEat: (key) => S.eats.push(key),
    schedule() {}, visit() { S.visits++; }, drawCreature() {}, extras: () => S.ex, treasure: () => S.tre };
  S.tre = { clam: 288, chest: 322, y: 579 };
  const ev = sb.AquaEvents.create(S);
  const run = (sec, dt = 0.05) => { for (let i = 0; i < sec / dt; i++) {
    S.t += dt; ev.step(dt);
    for (const f of fish.values()) { const p = ev.target(f); if (p) { const d = Math.hypot(p.x - f.x, p.y - f.y) || 1, v = Math.min(d, 90 * dt); f.x += (p.x - f.x) / d * v; f.y += (p.y - f.y) / d * v; } }
    ev.drawFar(canvas()); ev.drawNear(canvas());
  } };
  return { S, ev, fish, run };
}
const ag = (key, extra) => ({ key, running: true, status: "read", subagents: [], ...extra });

test("feeding: a broadcast sent while watching drops pellets every calm fish chases and eats; the one that needs him stays", () => {
  const { S, ev, fish, run } = rig();
  ev.update([ag("A"), ag("B"), ag("C")]);           // first look: what is already there never feeds
  assert.equal(ev.busy(), false);
  S.ex = { flush: null, broadcasts: [{ id: "b1", kind: "wrap", at: Date.now() }] };
  ev.poll(true);
  assert.equal(ev.busy(), true, "pellets are falling");
  assert.ok(ev.target(fish.get("B")), "a sleeper wakes for it");
  assert.equal(ev.target(fish.get("C")), null, "needs-you keeps its post");
  ev.target(fish.get("A"));
  assert.equal(ev.speedMul(fish.get("A")), 2.4, "it rushes to its pellet");
  run(35);
  assert.equal(ev.busy(), false, "feeding ends (eaten, or faded on the sand)");
  assert.ok((fish.get("A").fed || 0) + (fish.get("B").fed || 0) > 0, "fish ate");
  assert.equal(ev.target(fish.get("A")), null, "back to normal");
  ev.poll(true);
  assert.equal(ev.busy(), false, "the same broadcast never feeds twice");
});

test("finale and pearl play once per flush, only for a window that watched; never after a reload", (t) => {
  t.mock.method(Math, "random", () => 0.99); // the 1-in-3 chest pick is random: this test is the pearl's
  const { S, ev, run } = rig({ extras: { flush: { n: 4, phase: "running", step: 3 }, broadcasts: [] } });
  ev.update([ag("A")]);
  S.ex = { flush: { n: 4, phase: "running", step: 4 }, broadcasts: [] }; ev.poll(true);
  assert.equal(ev.clamOpen(), 1, "the clam opens on the pearl");
  run(6);
  assert.equal(ev.clamOpen(), null, "and closes a few seconds later");
  S.ex = { flush: { n: 4, phase: "done", step: 8 }, broadcasts: [] }; ev.poll(true); ev.poll(true); run(2);
  assert.equal(S.visits, 1, "the turtle crosses once");
  const fresh = rig({ extras: { flush: { n: 4, phase: "done", step: 8 }, broadcasts: [] } });
  fresh.ev.update([ag("A")]); fresh.ev.poll(true);
  assert.equal(fresh.S.visits, 0); assert.equal(fresh.ev.clamOpen(), null);
});

test("babies follow their parent while a helper runs and swim off-screen when it ends", () => {
  const { ev, run, fish } = rig();
  ev.update([ag("A", { subagents: ["h1", "h2", "h3", "h4"] })]);
  assert.equal(ev.dev.babies(), 3, "capped at three");
  run(4);
  ev.update([ag("A", { subagents: [] })]);
  assert.equal(ev.dev.babies(), 3, "they swim away first");
  fish.get("A").x = 30; run(12);
  assert.equal(ev.dev.babies(), 0, "gone once off-screen");
});

test("a stuck lane's fish taps the glass twice (two rings), comes to the front, then goes back", () => {
  const { ev, run, fish } = rig();
  ev.update([ag("A", { status: "working", stepSince: Date.now() - A.STUCK_MS - 1 })]);
  const f = fish.get("A");
  assert.ok(f.tap, "tapping");
  run(1.0);
  assert.ok(ev.front(f) > 0.5, "at the front glass");
  run(2);
  assert.equal(f.tap, null);
  assert.equal(ev.front(f), 0);
});

test("the chest opens instead of the clam, for the same few seconds; never where there is no chest", () => {
  const { S, ev, run } = rig();
  ev.dev.chest();
  assert.equal(ev.chestOpen(), 1); assert.equal(ev.clamOpen(), null, "one or the other, never both");
  assert.equal(ev.busy(), true); assert.equal(ev.nearBusy(), true, "its glow is drawn sharp");
  run(6);
  assert.equal(ev.chestOpen(), null, "and shuts");
  ev.dev.pearl();
  assert.equal(ev.clamOpen(), 1); assert.equal(ev.chestOpen(), null);
  run(6);
  S.tre = { clam: 288, chest: null, y: 579 };
  ev.dev.chest();
  assert.equal(ev.chestOpen(), null); assert.equal(ev.clamOpen(), 1, "no chest here: the pearl");
  const r = rig({ reduced: true }); r.ev.dev.chest();
  assert.equal(r.ev.chestOpen(), null, "reduced motion: it stays shut");
});

test("reduced motion: no feeding, pearl, finale or taps; babies drawn still by the parent", () => {
  const { S, ev, fish } = rig({ reduced: true, extras: { flush: { n: 1, phase: "running", step: 3 }, broadcasts: [] } });
  ev.update([ag("A", { subagents: ["h1"], status: "working", running: false })]);
  S.ex = { flush: { n: 1, phase: "done", step: 8 }, broadcasts: [{ id: "x", kind: "wrap", at: Date.now() }] }; ev.poll(true);
  assert.equal(ev.busy(), false); assert.equal(S.visits, 0); assert.equal(ev.clamOpen(), null); assert.equal(fish.get("A").tap, undefined);
  assert.equal(ev.dev.babies(), 0, "a stopped lane has no babies");
  ev.update([ag("A", { subagents: ["h1"] })]);
  assert.equal(ev.dev.babies(), 1);
  ev.drawFar(canvas());
});

test("a click drops food where he clicked: only nearby fish come, and an eater stays forward until the feeding ends", () => {
  const { ev, fish, run } = rig();
  ev.update([ag("A"), ag("B"), ag("C")]);
  fish.get("B").x = 390; fish.get("B").y = 560;      // far from the click
  ev.drop(90, 190);
  assert.equal(ev.busy(), true);
  assert.ok(ev.target(fish.get("A")), "the nearby fish comes");
  assert.equal(ev.target(fish.get("B")), null, "a far one stays");
  assert.equal(ev.eating(fish.get("A")), true, "comes forward while eating");
  assert.equal(ev.eating(fish.get("B")), false);
  run(25);
  assert.equal(ev.busy(), false);
  assert.equal(ev.eating(fish.get("A")), false, "back where it was after");
});

test("each pellet takes a fish a second to eat, and a fish leaves a pellet another is heading for", () => {
  const { ev, fish, run } = rig();
  ev.update([ag("A"), ag("B"), ag("C")]);
  fish.get("B").x = 120; fish.get("B").y = 210; fish.get("B").beh.mode = "home";   // both near the click
  ev.drop(110, 200);
  ev.target(fish.get("A")); ev.target(fish.get("B"));
  assert.notEqual(fish.get("A").feedI, fish.get("B").feedI, "two fish go for two pellets");
  run(2.5);
  const a = fish.get("A").fed || 0, b = fish.get("B").fed || 0;
  assert.ok(a <= 3 && b <= 3, `no fish sweeps the clump at once (A ${a}, B ${b})`);
  assert.ok(a >= 1 && b >= 1, `both get a turn (A ${a}, B ${b})`);
  const bitten = [...fish.values()].find((f) => f.chew > 0);
  if (bitten) assert.equal(ev.speedMul(bitten), 1, "a chewing fish does not rush");
});

test("a fish not heading for a pellet does not rush (feedI null: null >= 0 is true in JS)", () => {
  const { S, ev, fish } = rig();
  ev.drop(100, 200);
  const far = fish.get("B"); far.x = 399; far.y = 560; far.feedI = null;   // out of the click's reach
  assert.equal(ev.target(far), null);
  assert.equal(ev.speedMul(far), 1, "it keeps its own pace");
  assert.equal(ev.eating(far), false);
  const near = fish.get("A"); ev.target(near);
  assert.equal(ev.speedMul(near), 2.4, "the one going for the pellet still rushes");
});

test("Fed N counts pellets: one fish eating a whole drop is counted once per pellet", () => {
  const { S, ev, fish, run } = rig();
  ev.update([ag("A"), ag("B"), ag("C")]);
  fish.get("B").x = 390; fish.get("B").y = 560;      // out of the click's reach; C needs him and keeps its post
  ev.drop(100, 200);
  run(25);
  assert.equal(ev.busy(), false);
  assert.deepEqual(S.eats, ["A", "A", "A", "A", "A"], "five pellets, five counts, all the one fish's");
  assert.equal(fish.get("A").fed, 5);
});
