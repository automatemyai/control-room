"use strict";
// Aquarium theme (SPEC "Themes"): each agent keeps its creature, states map to the right behaviour, changes between
// redraws are spotted once, home stays inside the rows box, and nothing the scene paints behind text drops an ink
// below 4.5:1.
const test = require("node:test");
const assert = require("node:assert/strict");
require("../src/lib/aquarium").setAssign(require("./fixtures/fish.json"));   // config fish, as the sample roster has it
const fs = require("fs");
const path = require("path");
const A = require("../src/lib/aquarium");
const C = require("../src/lib/contrast");

const tokens = C.tokenBlocks(fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "themes", "aquarium", "tokens.css"), "utf8"));
const INKS = ["--fg", "--muted", "--faint-text", "--mint-ink", "--blue-ink", "--orange-ink", "--red-ink", "--amber-ink"];
const MIN = 4.5;

test("every roster agent has its own creature, and an unknown agent gets a guppy", () => {
  const keys = ["A", "B", "C", "D", "E", "F", "G", "Integrator", "Researcher", "Assistant", "Fixer"];
  const ids = keys.map((k) => A.speciesFor(k).id);
  assert.equal(new Set(ids).size, keys.length, "no two agents share a species");
  assert.equal(A.speciesFor("Integrator").id, "manta");
  assert.equal(A.speciesFor("Fixer").id, "crab");
  assert.equal(A.speciesFor("Assistant").id, "jelly");
  assert.equal(A.speciesFor("Researcher").id, "octopus");
  assert.equal(A.speciesFor("Somebody new").id, "guppy");
  for (const s of Object.values(A.SPECIES)) assert.ok(s.len > 0 && s.speed > 0 && s.light && s.dark);
});

test("config fish: only species ids and agent-shaped keys stay; unset means every agent a guppy", () => {
  assert.deepEqual(A.assignFrom({ A: "tang", B: "dragon", "": "manta", "x\ny": "betta", C: 7 }), { A: "tang" });
  assert.deepEqual(A.assignFrom(null), {});
  assert.deepEqual(A.assignFrom(["tang"]), {});
  assert.deepEqual(A.assignFrom({ toString: "manta", constructor: "nope" }), { toString: "manta" });
  try {
    A.setAssign(null);
    assert.equal(A.speciesFor("Integrator").id, "guppy");
    assert.equal(A.speciesFor("toString").id, "guppy", "an inherited name is never a species");
    A.setAssign({ Integrator: "shark" });
    assert.equal(A.speciesFor("Integrator").id, "shark");
    assert.deepEqual(A.ASSIGN, { Integrator: "shark" }, "the exported table is the live one");
  } finally { A.setAssign(require("./fixtures/fish.json")); }
});

test("a linked Mac's agents in view wear that Mac's creatures, this Mac's own table first, and clear on the way back", () => {
  const mine = A.speciesFor("A").id;
  try {
    assert.equal(A.speciesFor("A@Desk").id, "guppy", "unknown until that Mac's table arrives");
    A.setLinkedAssign({ "A@Desk": "shark", "B@Mum's Mac": "octopus", "C@Desk": "unicorn", "D@Desk": 5, A: "crab", ["x".repeat(129)]: "tang" });
    assert.equal(A.speciesFor("A@Desk").id, "shark");
    assert.equal(A.speciesFor("B@Mum's Mac").id, "octopus", "a Mac's name may hold what an agent key may not");
    assert.equal(A.speciesFor("C@Desk").id, "guppy", "only a creature this app draws");
    assert.equal(A.speciesFor("D@Desk").id, "guppy");
    assert.equal(A.speciesFor("x".repeat(129)).id, "guppy");
    assert.equal(A.speciesFor("A").id, mine, "this Mac's own agent keeps its creature");
    A.setLinkedAssign({ "B@Desk": "tang" });
    assert.equal(A.speciesFor("A@Desk").id, "guppy", "replaced whole");
    for (const none of [null, undefined, [], "x"]) { A.setLinkedAssign({ "A@Desk": "shark" }); A.setLinkedAssign(none); assert.equal(A.speciesFor("A@Desk").id, "guppy"); }
  } finally { A.setLinkedAssign(null); }
});

test("no config fish (a new install): each roster agent its own creature, in roster order", () => {
  const d = A.defaultAssign(["Hymnal", "WeeklyFit", "LBC Giving", "Hymnal", "bad\nkey", 7, "Keeper"]);
  assert.deepEqual(d, { Hymnal: "manta", WeeklyFit: "tang", "LBC Giving": "angel", Keeper: "puffer" });
  const many = A.defaultAssign(Array.from({ length: 12 }, (_, i) => "a" + i));
  assert.equal(new Set(Object.values(many).slice(0, 11)).size, 11, "the first eleven all differ");
  assert.equal(many.a11, "manta", "then round again");
  for (const id of Object.values(many)) assert.ok(A.SPECIES[id] && id !== "crab" && id !== "turtle");
  assert.deepEqual(A.defaultAssign(null), {});
});

test("state maps to behaviour: working roams, needs comes to the glass, compacted sleeps, idle goes home", () => {
  const b = (look, extra = {}) => A.behaviour({ key: "A", look, muted: false, running: true, ...extra });
  assert.equal(b("working").mode, "roam");
  assert.ok(b("working").bubbles);
  assert.equal(b("needs").mode, "attention");
  assert.ok(b("needs").glow && b("needs").depth > 1);
  assert.equal(b("compacted").mode, "sleep");
  assert.ok(b("compacted").zzz);
  for (const l of ["unread", "peer", "read"]) assert.equal(b(l).mode, "home", l);
  assert.ok(b("unread").perk && !b("read").perk);
  // Muted shows only working and needs (CRState.look turns the rest into "read").
  assert.equal(b("read", { muted: true }).mode, "rest");
  assert.equal(b("working", { muted: true }).mode, "roam");
  assert.equal(b("needs", { muted: true }).mode, "attention");
  assert.ok(b("read", { muted: true }).alpha < b("read").alpha, "muted is dimmer");
  assert.equal(b("working", { running: false }).mode, "away");
  assert.equal(A.behaviour(null).mode, "away");
});

test("changes: a peer message, a finished turn and a new needs-you show once; first sight shows nothing", () => {
  const ag = (looks) => Object.entries(looks).map(([key, look]) => ({ key, look }));
  assert.deepEqual(A.changes(null, ag({ A: "peer" })), []);
  assert.deepEqual(A.changes({ A: "working" }, ag({ A: "working" })), []);
  assert.deepEqual(A.changes({ A: "read", B: "working", C: "read", D: "working" }, ag({ A: "peer", B: "unread", C: "needs", D: "compacted" })),
    [{ type: "peer", key: "A" }, { type: "done", key: "B" }, { type: "alert", key: "C" }, { type: "done", key: "D" }]);
  assert.deepEqual(A.changes({ A: "working" }, ag({ A: "peer" })), [{ type: "peer", key: "A" }], "peer wins over done");
  assert.deepEqual(A.looksOf(ag({ A: "read", B: "needs" })), { A: "read", B: "needs" });
});

test("home sits just past the sidebar, level with its row, inside the rows box; a row scrolled away waits at the edge", () => {
  const box = { x: 0, y: 100, width: 272, height: 400 };
  const h = A.homeOf({ x: 8, y: 200, width: 256, height: 60 }, box, 30);
  assert.equal(h.y, 230);
  assert.ok(h.x > 264 && h.x < 300, "just past the row's end: " + h.x);
  assert.equal(h.hidden, false);
  const below = A.homeOf({ x: 8, y: 700, width: 256, height: 60 }, box, 30);
  assert.equal(below.y, 490);
  assert.equal(below.hidden, true);
  assert.equal(A.homeOf(null, box, 30), null);
});

test("loop rate and the hourly visitor", () => {
  assert.equal(A.fpsFor([{ mode: "home" }, { mode: "sleep" }]), 30);
  assert.equal(A.fpsFor([{ mode: "home" }, { mode: "roam" }]), 60);
  const now = 1e12;
  assert.equal(A.nextVisit(now, 0), now + 45 * 60000);
  assert.equal(A.nextVisit(now, 1), now + 75 * 60000);
});

// The shipwreck's colors lie behind text like the sand (SPEC Water › Light budget).
const wreckInks = (P) => [P.wreck.wood, P.wreck.seam, P.wreck.hole, ...P.wreck.coral, P.wreck.worm, P.wreck.goby];
// The season and holiday props lie on the sand too.
const seasonInks = (P) => Object.values(P.season).flat();

test("seasonOf: the season and the holiday from the Central day alone, every window's edges", () => {
  const s = (d) => A.seasonOf(d).season, h = (d) => A.seasonOf(d).holiday;
  for (const [d, want] of [["2026-03-19", "winter"], ["2026-03-20", "spring"], ["2026-06-20", "spring"], ["2026-06-21", "summer"],
    ["2026-09-21", "summer"], ["2026-09-22", "fall"], ["2026-11-30", "fall"], ["2026-12-01", "winter"], ["2027-01-15", "winter"]]) assert.equal(s(d), want, d);
  // first day, last day, the day after (and the day before) of every window
  for (const [name, before, first, last, after] of [
    ["newyear", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"],
    ["valentine", "2027-02-09", "2027-02-10", "2027-02-14", "2027-02-15"],
    ["stpat", "2027-03-14", "2027-03-15", "2027-03-17", "2027-03-18"],
    ["easter", "2026-03-29", "2026-03-30", "2026-04-05", "2026-04-06"],
    ["easter", "2027-03-21", "2027-03-22", "2027-03-28", "2027-03-29"],
    ["july4", "2027-06-30", "2027-07-01", "2027-07-04", "2027-07-05"],
    ["halloween", "2026-10-23", "2026-10-24", "2026-10-31", "2026-11-01"],
    ["thanksgiving", "2026-11-21", "2026-11-22", "2026-11-26", "2026-11-27"],
    ["thanksgiving", "2027-11-20", "2027-11-21", "2027-11-25", "2027-11-26"],
    ["christmas", "2026-12-09", "2026-12-10", "2026-12-26", "2026-12-27"]]) {
    assert.equal(h(first), name, name + " first " + first); assert.equal(h(last), name, name + " last " + last);
    assert.notEqual(h(before), name, name + " before " + before); assert.notEqual(h(after), name, name + " after " + after);
  }
  assert.deepEqual(A.easterOf(2026), [4, 5]); assert.deepEqual(A.easterOf(2027), [3, 28]);
  assert.equal(h("2026-11-14"), null);
  for (const bad of ["garbage", "2026-02-30", "2026-13-01", "", null, undefined, 20261114]) assert.deepEqual(A.seasonOf(bad), { season: null, holiday: null }, String(bad));
  // the Central day, not UTC: 11:30 PM Central on 12-09 is 12-10 in UTC
  assert.equal(h(A.centralDay(Date.UTC(2026, 11, 10, 5, 30))), null);
  for (const n of A.HOLIDAYS) assert.ok(typeof n === "string");
});

test("the shipwreck grows one piece a Central day and one per 10 flushes, never past full", () => {
  assert.equal(A.wreckStage("2026-11-14", 1250), 0);
  assert.equal(A.wreckStage("2026-11-13", 0), 0, "before it sank: bare, never negative");
  assert.equal(A.wreckStage("2026-11-15", null), 1);
  assert.equal(A.wreckStage("2026-11-14", 1259), 0);
  assert.equal(A.wreckStage("2026-11-14", 1260), 1);
  assert.equal(A.wreckStage("2026-11-16", 1275), 4);
  // across the DST change (Nov 1 2026 was before WRECK_SINCE; the next is Mar 8 2027): whole days, no drift
  assert.equal(A.wreckStage("2026-12-01", 0), 17);
  assert.equal(A.wreckStage("2027-03-09", 0), A.WRECK_FULL);
  assert.equal(A.wreckStage("2026-12-20", 1250), 36);
  assert.equal(A.wreckStage("2026-12-20", 1300), A.WRECK_FULL, "clamped");
  assert.equal(A.wreckStage("garbage", 1250), 0);
  let prev = -1;
  for (let d = 0; d < 60; d++) { const day = new Date(Date.UTC(2026, 10, 14 + d, 12)).toISOString().slice(0, 10), s = A.wreckStage(day, 1250 + d * 3);
    assert.ok(s >= prev, "monotonic: " + day); prev = s; }
  // the Central day, not UTC: 11:30 PM Central on 11-14 is 11-15 in UTC
  assert.equal(A.wreckStage(A.centralDay(Date.UTC(2026, 10, 15, 5, 30)), 0), 0);
});

test("the shipwreck's pieces are fixed, in growing order, the goby last", () => {
  const a = A.wreckPieces(), b = A.wreckPieces();
  assert.deepEqual(a, b);
  assert.equal(a.length, A.WRECK_FULL);
  assert.equal(a[0].kind, "barnacle");
  assert.equal(a[a.length - 1].kind, "goby");
  const order = ["barnacle", "sponge", "fan", "anemone", "coral", "star", "worm", "goby"];
  for (let i = 1; i < a.length; i++) assert.ok(order.indexOf(a[i].kind) >= order.indexOf(a[i - 1].kind), "ordered at " + i);
  for (const p of a) { assert.ok(p.u >= 0 && p.u <= 1, "u " + p.u); assert.ok(p.kind === "fan" ? p.v < 0 : p.v >= 0 && p.v <= 1, p.kind + " v " + p.v); }
});

test(`the water, light, sand and plants keep every ink at ${MIN}:1 or better, in both modes`, () => {
  const fails = [];
  for (const mode of ["light", "dark"]) {
    const t = tokens[mode], P = A.PALETTE[mode];
    const ink = (n) => C.parse(t[n]);
    const water = P.water.map(C.parse);
    // Light added over the brightest water (caustics and a sun ray can stack) and the sand, plants and rock.
    const lit = (w) => C.over(C.parse(P.ray), C.over(C.parse(P.caustic), w));
    const ground = [...P.sand, ...P.plants, P.rock, ...wreckInks(P), ...seasonInks(P)].map(C.parse);
    const surfaces = [...water.map((w, i) => [`water${i}`, w]), ...water.map((w, i) => [`lit water${i}`, lit(w)]),
      ...ground.map((g, i) => [`ground${i}`, g])];
    for (const n of INKS) for (const [s, v] of surfaces) {
      const r = C.ratio(ink(n), v);
      if (r < MIN) fails.push(`${mode}: ${n} on ${s} = ${r.toFixed(2)}`);
    }
    // Fish are never under text without glass in between: the next test checks them through it.
  }
  assert.deepEqual([...new Set(fails)], []);
});

// The whole window is the tank: every surface is frosted glass (a tint over the blurred scene), and chat text sits on
// a plate. Blur mixes a fish with the water around it, so half-and-half mixes are checked too.
test(`text on the glass and on the chat plates keeps ${MIN}:1 over anything in the tank, in both modes`, () => {
  const fails = [];
  const half = (a, b) => [0, 1, 2].map((i) => (a[i] + b[i]) / 2).concat(1);
  for (const mode of ["light", "dark"]) {
    const t = tokens[mode], P = A.PALETTE[mode], ink = (n) => C.parse(t[n]);
    const water = P.water.map(C.parse);
    const scene = [...water, ...water.map((w) => C.over(C.parse(P.ray), C.over(C.parse(P.caustic), w))),
      ...[...P.sand, ...P.plants, P.rock, ...wreckInks(P), ...seasonInks(P)].map(C.parse)];
    for (const s of Object.values(A.SPECIES)) for (const p of ["body", "fin", "belly"]) {
      const c = C.parse(s[mode][p]); c[3] = P.fishAlpha;
      for (const w of water) { const f = C.over(c, w); scene.push(f, half(f, w)); }
    }
    const needs = C.parse(P.needs); needs[3] = P.fishAlpha;
    for (const w of water) scene.push(C.over(needs, w), C.over(C.parse(P.glow), w));
    // The events' marks: pellets and the pearl's glow (the pearl itself is a 4px dot for 5 s, like a bubble).
    for (const w of water) scene.push(C.over(C.parse(P.pellet), w), C.over(C.parse(P.pearlGlow), w));
    // The chest stands soft behind the glass wherever its spot is covered; its glow shows for 5 s like the pearl's.
    scene.push(...[P.chest.wood, P.chest.lid, P.chest.band, P.chest.gold].map(C.parse));
    for (const w of water) scene.push(C.over(C.parse(P.chestGlow), w));
    // Day and night: the veil over the whole scene at every level (A.nightVeil), darkest included.
    const day = scene.slice();
    // The plan limit's light (A.limitOverlays: silt, moonlight, the revival's flash), alone and under the darkest night.
    const darkest = (() => { const v = A.nightVeil(mode, 1), c = C.parse(v.color); c[3] = v.alpha; return c; })();
    for (const stack of A.limitOverlays(mode)) {
      const lit = day.map((x) => stack.map(C.parse).reduce((under, ov) => C.over(ov, under), x));
      scene.push(...lit, ...lit.map((x) => C.over(darkest, x)));
    }
    for (const level of [0.25, 0.5, 0.75, 1]) {
      const v = A.nightVeil(mode, level), veil = C.parse(v.color); veil[3] = v.alpha;
      scene.push(...day.map((x) => C.over(veil, x)));
      // Night plankton (water.js "glow") lies ABOVE the veil: one spark's peak over the veiled water, by day's water too.
      for (const w of water) scene.push(C.over(C.parse(P.plankton), C.over(veil, w)), C.over(C.parse(P.plankton), w));
    }
    for (const glass of ["--aq-glass-side", "--aq-glass-pane", "--aq-glass-focus", "--aq-plate", "--aq-bubble-me", "--aq-note"]) {
      const g = C.parse(t[glass]);
      assert.ok(g && g[3] < 1, `${mode} ${glass} is a translucent color`);
      for (const n of INKS) {
        const worst = Math.min(...scene.map((s) => C.ratio(ink(n), C.over(g, s))));
        if (worst < MIN) fails.push(`${mode}: ${n} on ${glass} = ${worst.toFixed(2)}`);
      }
    }
  }
  assert.deepEqual(fails, []);
});

// ---------- events (SPEC "Aquarium") ----------

test("feeding: a new broadcast he sent feeds once; a reload, an old one or a Hold never does", () => {
  const now = 1e12, b = (id, at, kind = "wrap") => ({ id, at, kind });
  let r = A.feeding(null, [b("x", now - 1000)], now);
  assert.equal(r.feed, false, "first look (reload, reconnect) never feeds");
  r = A.feeding(r.seen, [b("y", now - 500), b("x", now - 1000)], now);
  assert.equal(r.feed, true);
  r = A.feeding(r.seen, [b("y", now - 500), b("x", now - 1000)], now + 100);
  assert.equal(r.feed, false, "the same one again: no second feeding");
  assert.equal(A.feeding(r.seen, [b("z", now - A.FEED_FRESH_MS - 1)], now).feed, false, "an old one found late");
  assert.equal(A.feeding(r.seen, [b("h", now, "hold")], now).feed, false, "Hold is an emergency stop");
  assert.equal(A.feeding(r.seen, [b("q", now - 30000)], now, now - 5000).feed, false, "sent before this window started");
});

test("pellets spread across the tank from the surface; each fish goes for the nearest uneaten one", () => {
  let i = 0; const rnd = () => [0.1, 0.9, 0.5][i++ % 3];
  const ps = A.pellets(10, 400, rnd);
  assert.equal(ps.length, 10);
  assert.ok(ps.every((p) => p.y <= 0 && p.x >= 0 && p.x <= 400 && p.vy > 0 && !p.eaten));
  assert.ok(Math.max(...ps.map((p) => p.x)) - Math.min(...ps.map((p) => p.x)) > 300, "across the whole width");
  assert.equal(A.pelletCount(2), 8); assert.equal(A.pelletCount(11), 22); assert.equal(A.pelletCount(40), 24);
  const list = [{ x: 0, y: 0, eaten: false }, { x: 100, y: 0, eaten: true }, { x: 200, y: 0, eaten: false }];
  assert.equal(A.nearestPellet(110, 0, list), 2, "an eaten pellet is skipped");
  assert.equal(A.nearestPellet(0, 0, [{ x: 1, y: 1, eaten: true }]), -1);
});

test("the clam and the chest: beside the Fed sign on a wide sidebar, else where the clam always was; the phone's on the sand's crest", () => {
  const side = A.treasureSpot({ x: 0, y: 0, width: 260, height: 800 }, 1200, 746, false);
  assert.deepEqual(side, { clam: 94, chest: 148, y: 755, side: true });
  assert.ok(side.clam - 12 > 14 + A.PLAQUE.w, "clear of the sign"); assert.ok(side.chest + 12 < 260, "inside the sidebar");
  assert.ok(A.treasureSpot({ x: 0, y: 0, width: A.TREASURE_MIN_W, height: 800 }, 1200, 746, false).chest + 12 <= A.TREASURE_MIN_W, "the narrowest sidebar that takes them holds both");
  for (const box of [null, { x: 0, y: 0, width: A.TREASURE_MIN_W - 1, height: 800 }])
    assert.deepEqual(A.treasureSpot(box, 1000, 746, false), { clam: 720, chest: 666, y: 755, side: false }, "no room: the old place, soft unless open water");
  assert.deepEqual(A.treasureSpot({ x: 0, y: 0, width: 390, height: 800 }, 390, 700, true), { clam: 281, chest: 227, y: 702, side: false }, "the phone: no sidebar, on the crest above the composer");
  assert.equal(A.treasureSpot(null, 60, 300, false).chest, null, "a sliver of a window has no chest");
});

test("a flush going live: the chest about one time in three, never without a chest, else the pearl", () => {
  assert.equal(A.flushPrize(0, true), "chest"); assert.equal(A.flushPrize(A.CHEST_ODDS - 0.001, true), "chest");
  assert.equal(A.flushPrize(A.CHEST_ODDS, true), "pearl"); assert.equal(A.flushPrize(0.99, true), "pearl");
  assert.equal(A.flushPrize(0, false), "pearl");
  let n = 0; for (let i = 0; i < 3000; i++) if (A.flushPrize(i / 3000, true) === "chest") n++;
  assert.equal(n, 1000);
});

test("flush moments: the pearl when the live check passes, the finale on done, once each, only to a window that watched", () => {
  const run = (step) => ({ n: 7, phase: "running", step }), done = { n: 7, phase: "done", step: 8 };
  assert.deepEqual(A.flushMoments(null, run(4)), [], "a reload mid-flush plays nothing");
  assert.deepEqual(A.flushMoments(A.flushSeen(run(2)), run(3)), []);
  assert.deepEqual(A.flushMoments(A.flushSeen(run(3)), run(4)), ["pearl"]);
  assert.deepEqual(A.flushMoments(A.flushSeen(run(4)), run(5)), [], "once");
  assert.deepEqual(A.flushMoments(A.flushSeen(run(7)), done), ["finale"]);
  assert.deepEqual(A.flushMoments(A.flushSeen(done), done), [], "a redraw after done plays nothing");
  assert.deepEqual(A.flushMoments(A.flushSeen(run(2)), done), ["pearl", "finale"], "both when the window missed the middle");
  assert.deepEqual(A.flushMoments(A.flushSeen(run(7)), { n: 8, phase: "done", step: 8 }), [], "another flush's done");
  assert.deepEqual(A.flushMoments(A.flushSeen(run(7)), null), []);
});

test("babies: one per running helper, at most three per parent, none for a lane that is not running", () => {
  const plan = A.babyPlan([{ key: "A", running: true, subagents: ["a1", "a2", "a3", "a4"] }, { key: "B", running: true, subagents: [] },
    { key: "C", running: false, subagents: ["c1"] }, { key: "D", running: true, subagents: ["d1"] }]);
  assert.deepEqual(plan, [{ key: "A", id: "a1", slot: 0 }, { key: "A", id: "a2", slot: 1 }, { key: "A", id: "a3", slot: 2 }, { key: "D", id: "d1", slot: 0 }]);
  assert.equal(A.BABY_CAP, 3);
});

test("wake: compacted -> anything else gives a stretch; context nearly full swims slower and rounder", () => {
  const ag = (key, look, extra = {}) => ({ key, look, running: true, ...extra });
  assert.deepEqual(A.changes({ A: "compacted", B: "compacted" }, [ag("A", "unread"), ag("B", "working")]), [{ type: "wake", key: "A" }, { type: "wake", key: "B" }]);
  assert.deepEqual(A.changes({ A: "compacted" }, [ag("A", "read", { running: false })]), [], "a stopped lane is not waking");
  assert.deepEqual(A.changes({ A: "compacted" }, [ag("A", "needs")]), [{ type: "alert", key: "A" }]);
  const b = (pct) => A.behaviour({ key: "C", look: "working", running: true, ctxPct: pct });
  assert.equal(b(84).full, false); assert.equal(b(85).full, true); assert.equal(b(null).full, false);
  assert.ok(b(90).speed < b(50).speed);
  assert.equal(A.behaviour({ key: "C", look: "read", running: false, ctxPct: 99 }).full, false, "a resting lane is not drawn full");
});

test("stuck lanes tap the glass: once on getting stuck, again every 5 minutes, never when moving", () => {
  const now = 1e12, ag = (key, extra) => ({ key, status: "working", running: true, stepSince: now - 60000, ...extra });
  assert.equal(A.stuckOf(ag("A"), now), false);
  assert.equal(A.stuckOf(ag("A", { stepSince: now - A.STUCK_MS }), now), true, "one step for 20 minutes");
  assert.equal(A.stuckOf(ag("A", { running: false }), now), true, "died mid-turn");
  assert.equal(A.stuckOf(ag("A", { status: "read", running: false }), now), false, "stopped while idle is not stuck");
  const list = [ag("A", { stepSince: now - A.STUCK_MS - 1 }), ag("B")];
  let r = A.taps({}, list, now);
  assert.deepEqual(r.due, ["A"]);
  r = A.taps(r.last, list, now + 60000);
  assert.deepEqual(r.due, [], "not again within 5 minutes");
  r = A.taps(r.last, list, now + A.TAP_EVERY_MS);
  assert.deepEqual(r.due, ["A"]);
  assert.deepEqual(A.taps(r.last, [ag("A")], now + A.TAP_EVERY_MS + 1).last, {}, "unstuck forgets it");
});

test("day and night follow Central time: bright by day, dimming in the evening, darkest late at night", () => {
  assert.equal(A.nightLevel(12), 0); assert.equal(A.nightLevel(7), 0); assert.equal(A.nightLevel(17.9), 0);
  assert.ok(A.nightLevel(19) > 0 && A.nightLevel(19) < A.nightLevel(21) && A.nightLevel(21) < 1);
  assert.equal(A.nightLevel(23.5), 1); assert.equal(A.nightLevel(2), 1);
  assert.ok(A.nightLevel(5) < 1 && A.nightLevel(5) > A.nightLevel(6.5) && A.nightLevel(6.9) > 0);
  // 2026-11-04 04:30 UTC is 10:30 PM Central (CST, UTC-6); 2026-07-01 17:00 UTC is noon Central (CDT, UTC-5).
  assert.equal(A.centralHour(Date.UTC(2026, 10, 4, 4, 30)), 22.5);
  assert.equal(A.centralHour(Date.UTC(2026, 6, 1, 17, 0)), 12);
  for (const mode of ["light", "dark"]) {
    assert.equal(A.nightVeil(mode, 0).alpha, 0);
    assert.equal(A.nightVeil(mode, 1).alpha, A.PALETTE[mode].night.max);
  }
  assert.ok(A.PALETTE.dark.night.max > A.PALETTE.light.night.max, "the light tank can dim only a little and keep its text readable");
});

test("an open chat's fish comes forward: larger, a muted one swims up, eased over 0.6 s, kept above the phone's composer", () => {
  const open = new Set(["Researcher"]), fo = A.focusOf("Researcher", open), other = A.focusOf("A", open);
  assert.equal(fo.depth, 1.35);
  assert.deepEqual([other.depth, other.alpha], [0.86, 0.55], "the others recede as before");
  const muted = A.behaviour({ running: true, look: "read", muted: true });
  assert.equal(muted.mode, "rest");
  const up = A.focused(muted, fo);
  assert.equal(up.mode, "home", "a muted open fish leaves the sand");
  assert.ok(up.alpha >= 0.9, "at full presence, not dimmed");
  assert.equal(A.focused(muted, other), muted, "the others keep their state");
  assert.equal(A.focused(A.behaviour({ running: true, look: "working" }), fo).mode, "roam");

  const none = A.focusOf("Researcher", new Set());
  let s = A.focusEase(null, none, 0);
  assert.equal(s.cur.depth, 1);
  const E = A.FOCUS_EASE, half = (1 + 1.35) / 2;
  assert.ok(E >= 1.8 && E <= 2.5, "slow enough to read as swimming nearer, not a snap: " + E);
  s = A.focusEase(s, fo, 0.05);
  assert.ok(s.cur.depth > 1 && s.cur.depth < 1.005, "no snap: starts slowly " + s.cur.depth);
  const front0 = s.cur.front;
  s = A.focusEase(s, fo, E / 2 - 0.05);
  assert.ok(Math.abs(s.cur.depth - half) < 0.01, "halfway at half the ease " + s.cur.depth);
  assert.ok(Math.abs(s.cur.front - 0.5) < 0.01 && front0 < 0.01, "sharpness moves with size " + s.cur.front);
  s = A.focusEase(s, fo, E / 4);
  assert.ok(s.cur.depth < 1.35, "still on its way at three quarters " + s.cur.depth);
  s = A.focusEase(s, fo, E / 4);
  assert.equal(s.cur.depth, 1.35, "there at FOCUS_EASE s");
  assert.equal(s.cur.front, 1);
  s = A.focusEase(s, none, E / 2);
  assert.ok(Math.abs(s.cur.depth - half) < 0.01, "eases back out " + s.cur.depth);
  s = A.focusEase(s, fo, 0);
  assert.ok(Math.abs(s.cur.depth - half) < 0.01, "a retarget starts from where it is");

  // phone, 844 px tall: header bottom 100, composer top 680; a 36 px fish keeps clear of both
  const band = A.openBand(60, 744, 100, 680, 36);
  assert.ok(band.top >= 100 + 18 && band.bottom <= 680 - 18, JSON.stringify(band));
  assert.deepEqual(A.openBand(60, 744, null, null, 36), { top: 60, bottom: 744 }, "nothing to clear: the usual band");
  const squeezed = A.openBand(60, 744, 300, 310, 36);
  assert.equal(squeezed.top, squeezed.bottom, "no room: one line");
});

// Ruled 2026-11-05: the fish stopped chasing the pointer over a chat message. Fake elements: matches/closest only.
test("the fish follow the pointer anywhere over the chat area, read without taking events from it", () => {
  const { followsPointer } = require("../src/lib/aquarium");
  const el = (cls, parent = null) => ({ cls, parent,
    matches(sel) { return sel.split(",").map((s) => s.trim().slice(1)).includes(this.cls); },
    closest(sel) { for (let e = this; e; e = e.parent) if (e.matches(sel)) return e; return null; } });
  const app = el("app"), stage = el("stage", app), log = el("log", el("pane", stage));
  const msgText = el("md-p", el("msg", log)), button = el("copy-btn", el("msg", log));
  const rail = el("rail", app), row = el("row", el("rows", rail));
  assert.equal(followsPointer(msgText), true, "over a message's text");
  assert.equal(followsPointer(button), true, "over a button in the chat");
  assert.equal(followsPointer(log), true, "an empty stretch of the log");
  assert.equal(followsPointer(rail), true, "the sidebar's empty water");
  assert.equal(followsPointer(row), true, "over a sidebar row too (ruled 2026-11-10 4:19 PM CST)");
  const { emptyWater } = require("../src/lib/aquarium");
  assert.equal(emptyWater(log), true, "food drops on empty water");
  assert.equal(emptyWater(msgText), false, "never on text");
  assert.equal(emptyWater(row), false, "never on a row");
  const notes = el("nt-panel", app), list = el("nt-list", notes);
  assert.equal(emptyWater(list), true, "the Notes panel's empty water feeds too");
  assert.equal(emptyWater(notes), true);
  assert.equal(emptyWater(el("nt-slip", list)), false, "never on a slip");
  assert.equal(followsPointer(el("nt-slip", list)), true, "a fish follows the pointer over the Notes panel");
  assert.equal(followsPointer(null), false);
  const scene = fs.readFileSync(path.join(__dirname, "../src/renderer/themes/aquarium/scene.js"), "utf8");
  assert.match(scene, /window\.addEventListener\("pointermove", onMove, \{ passive: true, capture: true \}\)/, "window level, passive");
  assert.match(scene, /requestAnimationFrame\(readMove\)/, "one read per frame");
  assert.doesNotMatch(scene, /preventDefault|stopPropagation/, "never takes an event");
});

test("only a quick, still press is a tap that feeds: a swipe, a drag or a long press is not", () => {
  const A = require("../src/lib/aquarium");
  const d = { cx: 100, cy: 100, at: 0 };
  assert.equal(A.isTap(d, { cx: 103, cy: 98, at: 150 }), true, "a tap");
  assert.equal(A.isTap(d, { cx: 100, cy: 160, at: 200 }), false, "a scroll swipe");
  assert.equal(A.isTap(d, { cx: 101, cy: 100, at: 700 }), false, "a long press (copying text)");
  assert.equal(A.isTap(null, { cx: 100, cy: 100, at: 10 }), false);
});

// ---------- steering (ruled 2026-11-13 11:23 AM CST: "fish swim backwards") ----------
const MODES = [["working", {}], ["needs", {}], ["compacted", {}], ["read", {}], ["read", { muted: true }], ["off", { running: false }]];
const TURNERS = Object.keys(A.SPECIES).filter((id) => !["jelly", "octopus", "crab"].includes(id));
// 60 s of steer() at 60 fps. → the longest run of travel (px) against the drawn facing, and how near it got.
function swim(sp, speed, targetAt, opts = {}) {
  const dt = 1 / 60, s = { x: 300, y: 200, vx: 0, vy: 0, face: 1, faceA: 1 };
  let run = 0, worst = 0, nearest = Infinity;
  for (let i = 0; i < 3600; i++) {
    const p = targetAt(i * dt, s), st = A.steer(s, p, { speed, dt, len: sp.len, ...opts });
    Object.assign(s, { vx: st.vx, vy: st.vy, face: st.face, faceA: st.faceA });
    s.x += s.vx * dt; s.y += s.vy * dt;
    const against = Math.abs(s.vx) > A.faceLimit(speed) && Math.sign(s.vx) !== Math.sign(s.faceA);
    run = against ? run + Math.abs(s.vx) * dt : 0; worst = Math.max(worst, run);
    nearest = Math.min(nearest, st.d);
  }
  return { worst, nearest, s };
}

test("no fish travels tail-first: every species in every mood turns before it swims the other way", () => {
  for (const id of TURNERS) for (const [look, extra] of MODES) {
    const sp = A.SPECIES[id], b = A.behaviour({ look, running: true, ...extra }), speed = sp.speed * b.speed;
    // a target that jumps to the far side of the fish every 4 s (near, then far), and a slow drifting one (lazyPoint)
    const jump = swim(sp, speed, (t, s) => ({ x: (Math.floor(t / 4) % 2 ? 80 : 520) + (Math.floor(t / 8) % 2 ? 0 : s.x > 300 ? -200 : 200) * 0, y: 200 + (Math.floor(t / 4) % 3) * 30 }));
    assert.ok(jump.worst < 3, `${id} ${b.mode}: ${jump.worst.toFixed(2)} px tail-first chasing a jumping target`);
    const close = swim(sp, speed, (t, s) => ({ x: s.x + (Math.floor(t / 3) % 2 ? -1 : 1) * sp.len * 0.8, y: 200 }));
    assert.ok(close.worst < 3, `${id} ${b.mode}: ${close.worst.toFixed(2)} px tail-first, target just behind`);
    const lazy = swim(sp, speed, (t) => A.lazyPoint(3.3, t * 20, 600, 60, 400, 200));
    assert.ok(lazy.worst < 3, `${id} ${b.mode}: ${lazy.worst.toFixed(2)} px tail-first trailing a drifting point`);
  }
});

test("a fish still gets where it is going, and an idle one is never forced to look left", () => {
  const sp = A.SPECIES.tang, r = swim(sp, sp.speed, () => ({ x: 60, y: 120 }));
  assert.ok(r.nearest < 6, `reached its target (${r.nearest.toFixed(1)} px)`);
  // home: trailing a point that drifts right, slowly: it faces right the whole way
  const home = swim(sp, sp.speed * 0.75, (t) => ({ x: 310 + t * 3, y: 200 }));
  assert.equal(home.s.face, 1); assert.ok(home.s.faceA > 0.9);
  // needing him: once at its row it looks at the row (left)
  const need = swim(sp, sp.speed * 1.7, () => ({ x: 400, y: 200 }), { settle: -1 });
  assert.equal(need.s.face, -1);
  // following the pointer: it looks at it whichever way it moves
  assert.equal(A.steer({ x: 0, y: 0, vx: 30, vy: 0, face: 1, faceA: 1 }, { x: 50, y: 0 }, { speed: 30, dt: 0.016, len: 40, look: -1 }).face, -1);
});

test("the turn comes first: no forward thrust while the drawn turn still faces the old way", () => {
  const s = { x: 0, y: 0, vx: 0, vy: 0, face: 1, faceA: 1 };
  const st = A.steer(s, { x: -200, y: 0 }, { speed: 30, dt: 1 / 60, len: 40 });
  assert.equal(st.face, -1); assert.equal(st.vx, 0, "turning, not yet moving");
  const up = A.steer(s, { x: -200, y: 0 }, { speed: 30, dt: 1 / 60, len: 40, turns: false });
  assert.ok(up.vx < 0, "a jellyfish has no front: it just goes");
});

test("personal space slides fish past each other and can never turn or reverse one", () => {
  const f = { x: 100, y: 100, seed: 2, len: 40 }, o = { x: 104, y: 100, seed: 1, len: 40 };
  const p = A.spacing(f, [f, o], 30), q = A.spacing(o, [f, o], 30);
  assert.ok(Math.abs(p.x) <= 0.9 * A.faceLimit(30) + 1e-9, "sideways stays under the facing limit");
  assert.ok(p.y > 0 && q.y < 0, "level neighbours take opposite sides");
  assert.ok(Math.abs(p.y) <= 0.6 * 30 + 1e-9);
  assert.deepEqual(A.spacing(f, [f, { x: 400, y: 100, seed: 1, len: 40 }], 30), { x: 0, y: 0 });
  assert.deepEqual(A.spacing(f, [f, { ...o, sp: { id: "crab", len: 34 } }], 30), { x: 0, y: 0 }, "the crab on the sand is no neighbour");
  assert.equal(A.flipOf(0.01), 0.12); assert.equal(A.flipOf(-0.05), -0.12); assert.equal(A.flipOf(-0.8), -0.8);
  assert.equal(A.tiltOf(30, 0, false), 0); assert.equal(A.tiltOf(600, 0, true), 0.25);
});

// Round 1c, slice 4: the window on the screen.
test("tankMove: a resize shifts the tank so its fish hold the screen; a drag carries it along", () => {
  const at = { x: 100, y: 50, w: 1000, h: 800 };
  assert.deepEqual(A.tankMove(null, at), { at, shift: null, drag: null, sized: false }, "first look: nothing to compare");
  assert.deepEqual(A.tankMove(at, { ...at }), { at, sized: false, shift: null, drag: null });
  const drag = A.tankMove(at, { ...at, x: 130, y: 40 });
  assert.deepEqual(drag.drag, { x: 30, y: -10 }); assert.equal(drag.shift, null); assert.equal(drag.sized, false);
  const left = A.tankMove(at, { x: 60, y: 50, w: 1040, h: 800 });   // the left edge pulled 40 px out
  assert.deepEqual(left.shift, { x: 40, y: 0 }, "everything moves 40 px right in the layer: still on the screen");
  assert.equal(left.drag, null); assert.equal(left.sized, true);
  const right = A.tankMove(at, { ...at, w: 1200 });   // the right edge: the top-left never moved
  assert.equal(right.shift, null); assert.equal(right.sized, true);
  assert.deepEqual(A.tankMove(at, { x: NaN, y: 0, w: 1, h: 1 }), { at, shift: null, drag: null, sized: false }, "a bad read changes nothing");
});

test("dune: only the lower window slopes, up to DUNE_MAX; beyond that it is a step", () => {
  assert.equal(A.duneOf(null), null); assert.equal(A.duneOf({ side: "up", rise: 40 }), null);
  assert.equal(A.duneOf({ side: "left", rise: 0 }), null, "level sand");
  assert.equal(A.duneOf({ side: "left", rise: -60 }), null, "the mail app is the lower window: nothing to draw here");
  assert.equal(A.duneOf({ side: "left", rise: A.DUNE_MAX + 1 }), null, "too tall: a step");
  const d = A.duneOf({ side: "left", rise: 60 });
  assert.deepEqual(d, { side: "left", rise: 60, width: 240 });
  assert.equal(A.duneAt(0, 1000, d), 60, "meets the neighbour's sand at the shared edge");
  assert.equal(A.duneAt(240, 1000, d), 0); assert.equal(A.duneAt(900, 1000, d), 0);
  assert.ok(A.duneAt(60, 1000, d) > A.duneAt(180, 1000, d));
  const r = A.duneOf({ side: "right", rise: 80 });
  assert.equal(A.duneAt(1000, 1000, r), 80); assert.equal(A.duneAt(0, 1000, r), 0);
  assert.equal(A.duneWidth(300, r), 120, "never more than 0.4 of a narrow window");
  assert.equal(A.duneAt(500, 1000, null), 0);
});

test("personalities: each species picks its roam spot its own way, always inside the roam box", () => {
  const box = { W: 1200, floorY: 700, len: 40 }, lo = 40 * 0.6 + 6, hi = 1200 - lo, top = 58, bot = 700 - 28;
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (const id of Object.keys(A.SPECIES)) {
    let at = { x: 600, y: 300, dir: 0 };
    for (let i = 0; i < 200; i++) {
      const n = A.roamNext(id, at, box, rnd);
      assert.ok(n.x >= lo && n.x <= hi && n.y >= top && n.y <= bot && n.hold > 0, `${id} stays in the box`);
      at = { x: n.x, y: n.y, dir: n.dir };
    }
  }
  // the shark patrols end to end, turning each time
  let s = A.roamNext("shark", { x: 200, y: 300, dir: 0 }, box, rnd);
  assert.equal(s.x, hi); assert.equal(s.dir, 1);
  s = A.roamNext("shark", { x: s.x, y: s.y, dir: s.dir }, box, rnd);
  assert.equal(s.x, lo); assert.equal(s.dir, -1);
  // the tang hops short, the parrotfish keeps to the bottom 30 px, the octopus to the low third, the manta to the upper water
  for (let i = 0; i < 50; i++) {
    const d = A.roamNext("tang", { x: 600, y: 300 }, box, rnd);
    assert.ok(Math.hypot(d.x - 600, d.y - 300) <= 160 && d.hold <= 3);
    assert.ok(A.roamNext("parrot", { x: 600, y: 300 }, box, rnd).y >= bot - 30);
    assert.ok(A.roamNext("octopus", { x: 600, y: 300 }, box, rnd).y >= top + (bot - top) * 0.66);
    assert.ok(A.roamNext("manta", { x: 200, y: 300 }, box, rnd).x >= (lo + hi) / 2);
    assert.ok(A.roamNext("manta", { x: 200, y: 300 }, box, rnd).y <= top + (bot - top) * 0.4);
    assert.ok(Math.abs(A.roamNext("jelly", { x: 600, y: 300 }, box, rnd).x - 600) <= 40);
  }
  assert.equal(A.personalityOf("angel"), null);
  // a tiny tank still answers inside itself
  const tiny = A.roamNext("shark", { x: 5, y: 5 }, { W: 40, floorY: 60, len: 64 }, rnd);
  assert.ok(Number.isFinite(tiny.x) && Number.isFinite(tiny.y));
});

test("the shy puffer backs straight away from a near pointer and ignores a far one", () => {
  const box = { W: 1200, floorY: 700, len: 36 };
  assert.equal(A.shyPoint({ x: 600, y: 300 }, { x: 900, y: 300 }, box), null);
  assert.equal(A.shyPoint({ x: 600, y: 300 }, null, box), null);
  const p = A.shyPoint({ x: 600, y: 300 }, { x: 650, y: 300 }, box);
  assert.ok(p.x < 600 && Math.abs(p.y - 300) < 1e-9 && Math.abs(650 - p.x - A.SHY_PX * 1.3) < 1e-9);
  const up = A.shyPoint({ x: 600, y: 250 }, { x: 600, y: 300 }, box);
  assert.ok(up.y < 250);
  const cornered = A.shyPoint({ x: 30, y: 60 }, { x: 60, y: 80 }, box);   // against the wall: clamped inside the box
  assert.ok(cornered.x >= 36 * 0.6 + 6 && cornered.y >= 58);
  const onIt = A.shyPoint({ x: 300, y: 300 }, { x: 300, y: 300 }, box);
  assert.ok(onIt.x > 300);
});

test("just the tank: the Back pill names who waits, and no key reaches the hidden app", () => {
  assert.equal(A.tankNeeds([]), "");
  assert.equal(A.tankNeeds(null), "");
  assert.equal(A.tankNeeds([{ key: "A", name: "Data Ingest", look: "working" }]), "");
  assert.equal(A.tankNeeds([{ key: "A", name: "Data Ingest", look: "needs" }, { key: "B", look: "unread" }]), "Data Ingest needs you");
  assert.equal(A.tankNeeds([{ key: "A", look: "needs" }]), "A needs you");
  assert.equal(A.tankNeeds([{ key: "A", look: "needs" }, { key: "B", look: "needs" }, null]), "2 need you");
  assert.equal(A.tankKey("Escape", false), "exit");
  assert.equal(A.tankKey("Escape", true), "pass", "the leaderboard card closes first");
  for (const k of ["Enter", "a", "k", " ", "Tab"]) assert.equal(A.tankKey(k, false), "swallow");
  // The page half: the app's surfaces go inert and step back, the scene stays, and both doors share the one row.
  const read = (...p) => fs.readFileSync(path.join(__dirname, "..", "src", ...p), "utf8");
  const scene = read("renderer", "themes", "aquarium", "scene.js"), css = read("renderer", "themes", "aquarium", "theme.css"), menu = read("renderer", "settings-menu.js");
  assert.match(scene, /c !== layer\) c\.inert = true/);
  assert.match(scene, /c !== layer\) c\.inert = false/);
  assert.match(scene, /unmount\(\) \{\s*tankOff\(\)/, "a theme switch or reload never leaves the app hidden");
  assert.match(css, /\.aq-tank \.app > :not\(\.theme-scene\) \{ opacity: 0; pointer-events: none;/);
  assert.match(menu, /data-aq-tank/);
  assert.match(menu, /AquaTank\?\.on/);
  assert.match(menu, /T\.showing\(\)[\s\S]{0,260}stopImmediatePropagation/, "the key guard lives outside the scene");
});

// ---------- the school (SPEC "Themes" › School) ----------
test("a running flush schools its lanes: leader first, two or more, only the ones free to swim", () => {
  const ag = (key, o = {}) => ({ key, running: true, look: "working", muted: false, ...o });
  const roster = [ag("A"), ag("B"), ag("C"), ag("Integrator"), ag("Fixer"), ag("E")];
  const run = { n: 9, phase: "running", step: 2, keys: ["A", "B", "Integrator", "Fixer"] };
  assert.deepEqual(A.schoolOf(run, roster, "Integrator"), ["Integrator", "A", "B"], "the lead leads; the crab stays on the sand; C and E are not in the flush");
  assert.deepEqual(A.schoolOf({ ...run, keys: ["A", "B"] }, roster, "Integrator"), ["A", "B"], "the lead not in it: the first in sidebar order leads");
  assert.equal(A.schoolOf(run, roster)[0], roster.find((a) => run.keys.includes(a.key) && a.running).key, "no lead: sidebar order");
  assert.deepEqual(A.schoolOf({ ...run, phase: "done" }, roster), [], "done: it breaks up");
  assert.deepEqual(A.schoolOf(null, roster), []);
  assert.deepEqual(A.schoolOf({ n: 9, phase: "running", step: 2 }, roster), [], "no keys (an older main): none");
  assert.deepEqual(A.schoolOf({ ...run, keys: ["A", "Fixer"] }, roster), [], "one swimmer is not a school");
  const out = [ag("A", { look: "needs" }), ag("B", { look: "compacted" }), ag("C", { muted: true }), ag("E", { running: false }), ag("Integrator"), ag("F", { look: "read" })];
  assert.deepEqual(A.schoolOf({ ...run, keys: ["A", "B", "C", "E", "F", "Integrator"] }, out, "Integrator"), ["Integrator", "F"], "needing him, compacted, muted and not running are out; idle is in");
  assert.deepEqual(A.flushSeen(run), { n: 9, phase: "running", step: 2 }, "the flush's moments never carry the keys");
});

test("the school's leader loops the middle water slowly, the same for one flush, and the slots trail it inside the roam box", () => {
  for (const W of [260, 700, 1500]) {
    const top = 60, bottom = 400;
    let prev = A.schoolLead(1249, 0, W, top, bottom), fastest = 0, minX = Infinity, maxX = -Infinity;
    for (let t = 0.1; t < 900; t += 0.1) {
      const p = A.schoolLead(1249, t, W, top, bottom);
      assert.ok(p.x >= 0 && p.x <= W && p.y >= top && p.y <= bottom && Math.abs(p.dir) <= 1, `in the water at W ${W}`);
      fastest = Math.max(fastest, Math.hypot(p.x - prev.x, p.y - prev.y) / 0.1);
      if (Math.abs(p.dir) > 0.1 && Math.abs(prev.dir) > 0.1) assert.equal(Math.sign(p.x - prev.x), Math.sign(p.dir), "dir points the way it travels");
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); prev = p;
    }
    assert.ok(fastest <= A.SCHOOL_LEAD * 1.25, `never faster than the slowest swimmer can follow (W ${W}: ${fastest.toFixed(1)} px/s)`);
    assert.ok(maxX - minX > W * 0.6, "a wide loop");
  }
  assert.deepEqual(A.schoolLead(1249, 33, 700, 60, 400), A.schoolLead(1249, 33, 700, 60, 400), "stable across redraws");
  assert.notDeepEqual(A.schoolLead(1249, 33, 700, 60, 400), A.schoolLead(1250, 33, 700, 60, 400), "its own per flush");

  const box = { W: 700, floorY: 420 }, lead = { x: 350, y: 220 }, len = 60;
  const s1 = A.schoolSlot(1, lead, 1, len, box), s2 = A.schoolSlot(2, lead, 1, len, box), s3 = A.schoolSlot(3, lead, 1, len, box);
  assert.ok(s1.x < lead.x && s2.x < lead.x, "heading right: behind is left");
  assert.ok(s1.y < lead.y && s2.y > lead.y, "one above, one below");
  assert.equal(s1.x, s2.x, "two to a row");
  assert.ok(s3.x < s1.x && s3.y < s1.y, "the next row is further back and further out");
  assert.ok(A.schoolSlot(1, lead, -1, len, box).x > lead.x, "heading left: behind is right");
  assert.equal(A.schoolSlot(1, lead, 0, len, box).x, lead.x, "at the turn the rows close up");
  for (let i = 1; i <= 10; i++) for (const d of [-1, 1]) for (const l of [{ x: 5, y: 10 }, { x: 695, y: 600 }]) {
    const q = A.schoolSlot(i, l, d, len, box);
    assert.ok(q.x >= len * 0.6 + 6 && q.x <= box.W - len * 0.6 - 6 && q.y >= 58 && q.y <= box.floorY - 28, "always inside the roam box");
  }
});

test("the school keeps the slowest swimmer's pace, not counting the ones that pulse", () => {
  assert.equal(A.schoolPace(["shark", "idol", "manta"]), Math.min(A.SPECIES.shark.speed, A.SPECIES.idol.speed, A.SPECIES.manta.speed));
  assert.equal(A.schoolPace(["shark", "jelly"]), A.SPECIES.shark.speed, "the jellyfish swims in its own bursts");
  assert.equal(A.schoolPace(["jelly", "octopus"]), 16);
  assert.ok(A.schoolPace(Object.values(A.ASSIGN).filter((id) => id !== "crab")) > A.SCHOOL_LEAD, "everyone that paces can keep up with the leader's point");
});

test("a reply that is only a code block keeps its width on the plates", () => {
  // A code block, table or pre is contain: inline-size, so a shrink-to-fit reply holding nothing else collapsed to a sliver.
  const read = (...p) => fs.readFileSync(path.join(__dirname, "..", "src", ...p), "utf8");
  assert.match(read("renderer", "styles.css"), /\.md \.cb, \.md table, \.md pre \{ contain: inline-size;/);
  const rule = ':root[data-skin="aquarium"] .turn.claude:has(pre), :root[data-skin="aquarium"] .turn.claude:has(table) { align-self: stretch; }';
  for (const f of [["renderer", "themes", "aquarium", "theme.css"]]) {
    const css = read(...f);
    assert.ok(css.includes(rule), f.join("/"));
    assert.ok(css.indexOf(rule) > css.indexOf("border-radius: 14px; align-self: flex-start; }"), f.join("/") + ": after the plate rule it overrides");
  }
});
