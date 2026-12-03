"use strict";
// Food types and the food tin (SPEC "Aquarium events" › Food types; Round 9 piece 3): the pure side (A.FOODS, nextFood,
// foodMix, flakeFloor, foodLikes, tinSpot, the tin's hit box) and events.js in a sandbox: a click drops the tin's food,
// flakes hang near the top, shrimp reach the sand first, a broadcast drops a mix, every item eaten counts once, the
// phone's tap leaves a splash ring; gags.js: the tin's lid opens and shuts, never under reduced motion.
const test = require("node:test");
const assert = require("node:assert/strict");
require("../src/lib/aquarium").setAssign(require("./fixtures/fish.json"));   // config fish, as the sample roster has it
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const A = require("../src/lib/aquarium");

const DIR = path.join(__dirname, "..", "src", "renderer", "themes", "aquarium");
const canvas = () => new Proxy({}, { get: (o, k) => (k in o ? o[k] : () => ({ addColorStop() {} })), set: (o, k, v) => { o[k] = v; return true; } });

test("foods: three, cycling flakes → pellets → shrimp → flakes; anything unknown is pellets", () => {
  assert.deepEqual(A.FOODS, ["flakes", "pellets", "shrimp"]);
  assert.equal(A.nextFood("flakes"), "pellets");
  assert.equal(A.nextFood("pellets"), "shrimp");
  assert.equal(A.nextFood("shrimp"), "flakes");
  assert.equal(A.validFood("caviar"), "pellets");
  assert.equal(A.validFood(null), "pellets");
  assert.equal(A.nextFood(undefined), "shrimp", "a bad stored value starts from pellets");
});

test("foods: a broadcast's mix holds an even share of each, whatever the shuffle", () => {
  for (const r of [0, 0.5, 0.999]) {
    const mix = A.foodMix(12, () => r);
    assert.equal(mix.length, 12);
    for (const k of A.FOODS) assert.equal(mix.filter((m) => m === k).length, 4, `${k} at rnd ${r}`);
  }
  assert.deepEqual(A.foodMix(0, Math.random), []);
});

test("foods: flakes stop near the top for a broadcast, a little below where he drops them mid-water", () => {
  assert.equal(A.flakeFloor(-20), A.FOOD_MOVE.flakes.stop);
  assert.equal(A.flakeFloor(300), 312);
  assert.equal(A.flakeFloor(NaN), A.FOOD_MOVE.flakes.stop);
  assert.ok(A.FOOD_MOVE.shrimp.vy0 > A.FOOD_MOVE.pellets.vy0 * 3, "shrimp sink fast");
  assert.ok(A.FOOD_MOVE.flakes.vy0 < A.FOOD_MOVE.pellets.vy0, "flakes barely sink");
});

test("foods: the crab and bottom fish go for a shrimp over a nearer pellet; a midwater fish takes the nearer one", () => {
  const list = [{ x: 120, y: 500, kind: "pellets" }, { x: 160, y: 500, kind: "shrimp" }];
  for (const id of ["crab", "parrot", "octopus"]) assert.equal(A.nearestPellet(80, 500, list, A.foodLikes(id)), 1, id);
  assert.equal(A.nearestPellet(80, 500, list, A.foodLikes("guppy")), 0);
  assert.equal(A.nearestPellet(80, 500, list), 0, "no likes: plain distance (the old call)");
});

test("tin: in a wide sidebar it stands past the chest; too narrow, none; without a sidebar right of the clam", () => {
  const side = A.treasureSpot({ x: 0, y: 0, width: 260, height: 800 }, 1200, 746, false);
  assert.deepEqual(A.tinSpot(side, { x: 0, width: 260 }, 1200), { x: side.chest + 50, y: side.y });
  assert.ok(side.chest + 32 + A.TIN.w / 2 <= 260, "inside the sidebar");
  const narrow = A.treasureSpot({ x: 0, y: 0, width: A.TREASURE_MIN_W, height: 800 }, 1200, 746, false);
  assert.equal(A.tinSpot(narrow, { x: 0, width: A.TREASURE_MIN_W }, 1200), null, "a sidebar too narrow for it has none");
  const phone = A.treasureSpot(null, 390, 700, true);
  const t = A.tinSpot(phone, null, 390);
  assert.deepEqual(t, { x: phone.clam + 48, y: phone.y });
  assert.ok(t.x + A.TIN.w / 2 <= 390);
  assert.equal(A.tinSpot(A.treasureSpot(null, 60, 300, false), null, 60), null, "a sliver of a window has none");
  assert.equal(A.tinSpot(null, null, 400), null);
});

test("tin: a prop with a hit box padded to the tap size, and it never steals the clam's tap", () => {
  for (const phone of [false, true]) {
    const tre = A.treasureSpot(null, 390, 700, true), tin = A.tinSpot(tre, null, 390);
    const props = A.propsOf({ treasure: tre, tin });
    const box = props.find((p) => p.id === "tin");
    assert.ok(box, "listed");
    assert.equal(A.propAt(tin.x, tin.y - 8, props, phone).id, "tin");
    const m = (phone ? A.PROP_MIN.phone : A.PROP_MIN.desk) / 2;
    assert.equal(A.propAt(tin.x + m - 1, box.cy, props, phone)?.id, "tin", "padded to the tap size");
    assert.equal(A.propAt(tre.clam, tre.y - 3, props, phone).id, "clam", "the clam's own centre stays the clam's");
  }
  assert.equal(A.nextGag("tin", 5), "lid");
  assert.ok(A.GAG_S.lid <= 2);
});

function rig({ food = "pellets", reduced = false } = {}) {
  const sb = { globalThis: {}, Math, Date, Set, Map, Object, Number, Array };
  sb.globalThis = sb;
  vm.runInNewContext(fs.readFileSync(path.join(DIR, "events.js"), "utf8"), sb);
  const fish = new Map();
  const S = { A, D: {}, fish, t: 0, W: 400, H: 600, floorY: 570, P: A.PALETTE.light, reduced, eats: [], onEat: (k) => S.eats.push(k), food: () => S.kind,
    kind: food, schedule() {}, visit() {}, drawCreature() {}, extras: () => ({ flush: null, broadcasts: S.bc || [] }), treasure: () => ({ clam: 288, chest: 322, y: 579 }) };
  const ev = sb.AquaEvents.create(S);
  const run = (sec, dt = 0.05) => { for (let i = 0; i < sec / dt; i++) {
    S.t += dt; ev.step(dt);
    for (const f of fish.values()) { const p = ev.target(f); if (p) { const d = Math.hypot(p.x - f.x, p.y - f.y) || 1, v = Math.min(d, 90 * dt); f.x += (p.x - f.x) / d * v; f.y += (p.y - f.y) / d * v; } }
    ev.drawFar(canvas()); ev.drawNear(canvas());
  } };
  return { S, ev, fish, run };
}

test("a click drops the tin's food: flakes hang where dropped, shrimp reach the sand well before pellets", () => {
  const fl = rig({ food: "flakes" });
  fl.ev.drop(200, 200);
  assert.equal(fl.ev.dev.food().length, 6);
  assert.ok(fl.ev.dev.food().every((p) => p.kind === "flakes"));
  fl.run(5);
  for (const p of fl.ev.dev.food()) assert.ok(p.y <= 230, `a flake hangs near where it fell (${p.y})`);
  const sh = rig({ food: "shrimp" }), pe = rig({ food: "pellets" });
  sh.ev.drop(200, 200); pe.ev.drop(200, 200);
  assert.equal(sh.ev.dev.food().length, 3);
  sh.run(9); pe.run(9);
  assert.ok(sh.ev.dev.food().every((p) => p.y >= 570), "shrimp on the sand in under 9 s");
  assert.ok(pe.ev.dev.food().every((p) => p.y < 570), "pellets still sinking");
});

test("a broadcast drops a mix; every item eaten is one count on the Fed sign", () => {
  const { S, ev, fish, run } = rig();
  fish.set("A", { key: "A", sp: A.speciesFor("A"), x: 100, y: 200, vx: 0, vy: 0, depth: 1, alpha: 1, faceA: 1, beh: { mode: "home", full: false } });
  ev.update([]);
  S.bc = [{ id: "b1", kind: "wrap", at: Date.now() }];
  ev.poll(true);
  const items = ev.dev.food();
  for (const k of A.FOODS) assert.ok(items.some((p) => p.kind === k), `the mix has ${k}`);
  run(40);
  assert.equal(ev.busy(), false);
  assert.equal(S.eats.length, fish.get("A").fed, "one count per item eaten, whatever the food");
  assert.ok(S.eats.length > 0);
});

test("the phone's tap leaves a splash ring where the finger lifted; the Mac's click none", () => {
  const ph = rig(), mac = rig();
  ph.ev.drop(200, 200, true); mac.ev.drop(200, 200, false);
  assert.equal(ph.ev.nearBusy(), true);
  assert.equal(mac.ev.nearBusy(), false);
  const rm = rig({ reduced: true });
  rm.ev.drop(200, 200, true);
  assert.equal(rm.ev.dev.food().length, 0, "reduced motion drops nothing");
});

test("tin gag: the lid opens and shuts inside its time; reduced motion plays none", () => {
  const mk = (reduced) => {
    const sb = { globalThis: {}, Math, Date, Set, Map, Object, Number, Array };
    sb.globalThis = sb;
    vm.runInNewContext(fs.readFileSync(path.join(DIR, "gags.js"), "utf8"), sb);
    const S = { A, D: {}, t: 0, W: 400, P: A.PALETTE.light, mode: "light", reduced, schedule() {}, addBubble() {} };
    return { S, gags: sb.AquaGags.create(S) };
  };
  const { S, gags } = mk(false);
  assert.equal(gags.tinLid(), 0);
  assert.equal(gags.play({ id: "tin", i: 0 }), "lid");
  let top = 0;
  for (let i = 0; i < 40; i++) { S.t += A.GAG_S.lid / 40; const v = gags.tinLid(); assert.ok(Number.isFinite(v) && v >= 0 && v <= 1); top = Math.max(top, v); gags.drawTin(canvas(), 200, 570, "shrimp"); gags.step(); }
  assert.equal(top, 1, "opens fully");
  S.t += 0.1; gags.step();
  assert.equal(gags.tinLid(), 0, "shut again");
  const r = mk(true);
  assert.equal(r.gags.play({ id: "tin", i: 0 }), null);
});

test("draw.js tin and every food draw without throwing in both modes", () => {
  const sb = { globalThis: {}, Math, Date, Set, Map, Object, Number, Array, Path2D: function () { return canvas(); } };
  sb.globalThis = sb;
  vm.runInNewContext(fs.readFileSync(path.join(DIR, "draw.js"), "utf8"), sb);
  const ev = rig().ev;
  for (const mode of ["light", "dark"]) {
    const P = A.PALETTE[mode];
    for (const k of A.FOODS) for (const lid of [0, 0.5, 1]) sb.AquaDraw.tin(canvas(), 100, 570, lid, P, (g, x, y) => ev.drawFood(g, k, x, y, 0.6, P));
    for (const k of ["flake", "shrimp", "shrimpBand"]) assert.match(P[k], /^#/, `${mode} ${k}`);
  }
});
