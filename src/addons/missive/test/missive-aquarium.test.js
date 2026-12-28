"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
require("../../../lib/aquarium").setAssign(require("../../../../test/fixtures/fish.json"));   // config fish, as the sample roster has it
const fs = require("fs");
const os = require("os");
const path = require("path");
const MA = require("../lib-aquarium");
const MB = require("../lib-bounds");
const { createMissiveAquarium, OUT_S } = require("../missive-aquarium");
// A partner add-on's thread-state reader, as main.js would pass one: working while its process lives.
const READER = { stateOf: (e, now, alive) => (e && e.state === "working" && alive(e.pid) ? "working" : "idle"), DESK_KEY: "desk" };

const PNG = "data:image/png;base64,iVBORw0KGgo=";
test("bounds reader asks CoreGraphics for owner/layer/bounds only and requires both normal windows", () => {
  assert.match(MB.SCRIPT, /CGWindowListCopyWindowInfo/); assert.match(MB.SCRIPT, /kCGWindowBounds/);
  assert.doesNotMatch(MB.SCRIPT, /kCGWindowName|title/i);
  const live = JSON.stringify([["Missive", 0, { X: 0, Y: 0, Width: 1920, Height: 1080 }], ["Control Room", 0, { X: 1920, Y: 0, Width: 1920, Height: 1080 }]]);
  assert.deepEqual(MB.parse(live), { missive: { x: 0, y: 0, width: 1920, height: 1080 }, controlRoom: { x: 1920, y: 0, width: 1920, height: 1080 } });
  for (const bad of ["", "{}", "[]", JSON.stringify([["Missive", 1, {}]])]) assert.equal(MB.parse(bad), null);
});

const BOUNDS = { missive: { x: 0, y: 0, width: 1400, height: 900 }, controlRoom: { x: 1400, y: 0, width: 1000, height: 900 } };

test("glass: the left nav and the right rail's icon strip clear like the other panels", () => {
  const css = MA.css({ sprites: { tang: PNG } });
  for (const s of [".missive-view-account", ".missive-view-account .bg-color-surface-base", ".integration-list", ".missive-view-integrations"])
    assert.ok(css.includes(`:root[data-theme="dark"] ${s}`), s);
});

test("scenery: Control Room's floor picture over the water, no hand-drawn sand or plant shapes, glass panes", () => {
  const css = MA.css({ sprites: { tang: PNG, floor: PNG } });
  assert.match(css, /--cr-floor: url\("data:image\/png;base64,[^"]+"\) right bottom \/ 2560px 134px repeat-x/);
  assert.match(css, /background: var\(--cr-floor, none\), radial-gradient/, "the floor layers over the water");
  assert.doesNotMatch(css, /--cr-sand|--cr-weed|--cr-reef|border-bottom: 24px/, "the CSS-drawn sand, weeds and reef are gone");
  assert.doesNotMatch(MA.css({ sprites: { tang: PNG } }), /--cr-floor:/, "no floor picture yet: water only");
  const S = fs.readFileSync(path.join(__dirname, "../../../renderer/themes/aquarium/sprites.js"), "utf8");
  assert.match(S, new RegExp(`FLOOR_W = ${MA.FLOOR_W}, FLOOR_H = ${MA.FLOOR_H}`), "the picture is drawn at the size the sheet lays it");
  assert.equal(MA.safeCss(css), true); assert.equal(MA.safeCss(css + "\n@import 'x';"), false);
});

test("a trip swims Control Room's path in from the shared edge and back out, behind Missive's panels", () => {
  const path = MA.simulateTrip({ key: "A", side: "left", width: 1400, height: 900, y0: 400, vx0: -30, vy0: 2, random: () => 0.5 });
  const L = 40;   // A is the blue tang
  assert.deepEqual(path.frames[0].slice(0, 1), [1400 + L / 2], "starts with its nose at Missive's right edge, Control Room's side");
  assert.ok(Math.abs(path.frames[0][1] - 400) < 2, "at the height Control Room's copy left at");
  assert.ok(path.frames.some(([x]) => x < 1400 - 200), "swims well in");
  assert.ok(path.frames.at(-1)[0] > 1400 + L * 0.6, "ends fully out the same edge");
  assert.equal(path.back, undefined, "no hand-back point: Control Room plays this same path to its end");
  const gapped = MA.simulateTrip({ key: "A", side: "left", width: 1400, height: 900, y0: 400, gap: 30, random: () => 0.5 });
  assert.equal(gapped.frames[0][0], 1400 + 30 + L / 2, "a gap between the windows is swum through, not skipped");
  assert.ok(gapped.frames.at(-1)[0] > 1400 + 30 + L * 0.6, "and it ends wholly inside Control Room, past the gap");
  assert.ok(path.duration <= 61 && Math.abs(path.duration - (path.frames.length - 1) * MA.STEP) < 1e-9);
  assert.ok(path.frames.every(([, y]) => y >= 6 && y <= 900), "never above the top or below the window");
  const right = MA.simulateTrip({ key: "A", side: "right", width: 1000, height: 800, y0: 300, random: () => 0.2 });
  assert.equal(right.frames[0][0], -L / 2); assert.ok(right.frames.at(-1)[0] < -L * 0.6);
  const css = MA.css({ sprites: { tang: PNG }, gen: 7, trips: [{ key: "A", delay: 4, side: "left", path }],
    rows: [{ id: "12345678-1234-1234-1234-123456789abc", kind: "hatch" }] });
  assert.match(css, /animation:g7-cr-trip-0 [\d.]+s linear 4s 1 backwards;/, "a positive delay: Control Room's fish leaves first");
  assert.match(css, /transform:translate\(-9999px,0\)/, "before and after its path it is off the page, never parked");
  assert.match(css, /@keyframes g7-cr-trip-0 \{ 0% \{ transform:translate\(1388px,378px\) scale\(-0\.9,0\.9\)/, "Control Room's far depth, facing in");
  assert.doesNotMatch(css, /z-index:0/); assert.match(css, /html::before \{ content:""; position:fixed; z-index:-1;/, "a visitor swims behind Missive's text");
  assert.match(css, /g7-cr-row-12345678 2\.4s/, "a row effect is named by its thread, not its place in the list"); assert.equal(MA.tripRule({ key: "A", delay: 0 }, 0, { tang: PNG }), "", "no path: nothing");
});

test("an open chat's fish stays near and sharp on its trip into Missive", () => {
  const far = MA.simulateTrip({ key: "A", side: "left", width: 1400, height: 900, y0: 400, random: () => 0.5 });
  const near = MA.simulateTrip({ key: "A", side: "left", width: 1400, height: 900, y0: 400, near: true, random: () => 0.5 });
  assert.equal(far.near, false); assert.equal(near.near, true);
  assert.ok(Math.abs(near.depth - far.depth * 1.35) < 0.002, "as near as Control Room's focused fish");
  const SHARP = PNG.replace("base64,", "base64,QQ");
  const sharp = MA.tripRule({ key: "A", delay: 0, path: near }, 0, { tang: PNG, tangsharp: SHARP }, 1);
  assert.ok(sharp.includes(SHARP), "the unblurred picture");
  assert.ok(MA.tripRule({ key: "A", delay: 0, path: far }, 0, { tang: PNG, tangsharp: SHARP }, 1).includes(`url("${PNG}")`), "a far fish keeps the soft one");
  assert.ok(MA.tripRule({ key: "A", delay: 0, path: near }, 0, { tang: PNG }, 1).includes(PNG), "no sharp picture yet: the soft one");
});

// Stable names (ruled 2026-11-13 11:23 AM CST: fish in Missive "scoot away … then scoot back"): every rewrite used
// to rename every animation, replaying each fish and the crowd from a clock already stale by the apply lag.
const tripLines = (css, slot) => css.split("\n").filter((l) => new RegExp(`-cr-trip-${slot}\\b`).test(l)).join("\n");
test("a rewrite for one thing leaves every other rule byte-identical: names and delays belong to the thing", () => {
  const clock = { now: 50000 }; let n = 40;
  const { dir, aq } = manager(clock, { alive: () => true, inbox: () => n,
    agents: () => [{ key: "A", look: "working", running: true }, { key: "B", look: "working", running: true }] });
  fs.writeFileSync(path.join(dir, "missive-aquarium.pid"), "4242"); aq.setSprites({ ...ALL, angel: PNG }); aq.setBounds(BOUNDS);
  const sheet = () => fs.readFileSync(path.join(dir, "missive-aquarium.css"), "utf8");
  const crowdOf = (css) => css.split("\n").filter((l) => /-cr-crowd\b/.test(l)).join("\n");
  aq.schedule(); assert.equal(aq.gone("A", { fromBottom: 500, vx: -30, vy: 0 }), true);
  clock.now += 4000; assert.equal(aq.gone("B", { fromBottom: 400, vx: -30, vy: 0 }), true);
  const s1 = sheet(), a1 = tripLines(s1, 2), b1 = tripLines(s1, 1), c1 = crowdOf(s1);
  assert.match(a1, /g\w+-cr-trip-2 [\d.]+s linear -0\.1s 1 backwards/, "A keeps the delay frozen at its own first write, though B's entry rewrote the sheet 4 s on");
  assert.match(b1, /g\w+-cr-trip-1 [\d.]+s linear -0\.1s 1 backwards/); assert.match(c1, /gc13d-cr-crowd 160s/, "the crowd is named for its size and day or night");
  const nameA = a1.match(/g\w+-cr-trip-2/)[0], nameB = b1.match(/g\w+-cr-trip-1/)[0]; assert.notEqual(nameA.split("-")[0], nameB.split("-")[0]);
  n = 30; clock.now += 3000; aq.schedule();   // the count dropped: the crowd, the cleaner and a puff change
  const s2 = sheet(); assert.notEqual(s2, s1); assert.notEqual(crowdOf(s2), c1);
  assert.equal(tripLines(s2, 2), a1, "A's rule: untouched"); assert.equal(tripLines(s2, 1), b1, "B's rule: untouched");
  clock.now += 3000; aq.schedule(); aq.setSprites({ ...ALL, angel: PNG, whale: PNG });   // a forced rewrite, nothing else new
  const s3 = sheet();
  assert.equal(crowdOf(s3), crowdOf(s2), "an unchanged crowd keeps its name AND its delay (a newer delay under the same name jumped it ahead)");
  assert.equal(tripLines(s3, 2), a1); assert.equal(tripLines(s3, 1), b1);
  // The first trip to end leaves the other on its own element (it used to slide down a slot and restart).
  const ends = Object.fromEntries(aq.view().trips.map((v) => [v.key, v.ends])), first = ends.A <= ends.B ? "A" : "B";
  clock.now = Math.min(ends.A, ends.B) + 1; aq.schedule(); const s4 = sheet();
  assert.equal(tripLines(s4, first === "A" ? 2 : 1), "", "the ended trip is gone");
  assert.equal(tripLines(s4, first === "A" ? 1 : 2), first === "A" ? b1 : a1, "the other is byte-identical on its own slot");
  assert.doesNotMatch(s1 + s2 + s3 + s4, /cr-scatter/); aq.stop();
});

test("names: a trip's own gen and slot win over the sheet's, and nothing unsafe reaches a CSS name", () => {
  const path = MA.simulateTrip({ key: "A", side: "left", width: 1400, height: 900, y0: 400, random: () => 0.5 });
  const css = MA.css({ sprites: { ...ALL, angel: PNG }, crowd: 3, crowdGen: "c3d", gen: 9, trips: [{ key: "A", delay: -0.1, path, slot: 2, gen: "k2x;} *{" },
    { kind: "meet", key: "B", partner: "Desk", clam: false, side: "left", y: 40, delay: 0, slot: 0, gen: "m1" }] });
  assert.match(css, /body::before \{[^}]*animation:gk2x-cr-trip-2 /); assert.match(css, /gm1-cr-meet-0-x/); assert.match(css, /@keyframes gm1-cr-meet-fade/);
  assert.match(css, /gc3d-cr-crowd 160s/); assert.doesNotMatch(css, /g9-/, "nothing falls back to the sheet's gen");
  assert.equal(MA.safeCss(css), true);
});

test("water and caustics: Control Room's own pictures under the fish; sand meets at one height", () => {
  const css = MA.css({ sprites: { tang: PNG, water: "data:image/png;base64,V0FU", caustica: "data:image/png;base64,QQ==", causticb: "data:image/png;base64,Qg==" } });
  assert.match(css, /background: var\(--cr-floor, none\), url\("data:image\/png;base64,V0FU"\) 0 0 \/ 100% 100% no-repeat !important/);
  assert.doesNotMatch(css, /:root\[data-theme="dark"\] \{ background:[^}]*radial-gradient/, "no stand-in once the picture is here");
  assert.match(css, /head \{ display:block !important; position:fixed; inset:0; z-index:-2;/, "under the fish (z -1)");
  assert.match(css, /head::before \{ background:url\("data:image\/png;base64,QQ=="\) 0 0 \/ 160px 160px repeat; animation:cr-caus-a 70s/);
  assert.match(css, /head::after \{ background:url\("data:image\/png;base64,Qg=="\) 0 0 \/ 230px 230px repeat; animation:cr-caus-b 95s/);
  assert.equal(MA.safeCss(css), true);
  assert.match(MA.css({ sprites: { tang: PNG }, reduced: true }), /head::before, head::after \{ animation: none/);
  const scene = fs.readFileSync(path.join(__dirname, "../../../renderer/themes/aquarium/scene.js"), "utf8");
  const S = fs.readFileSync(path.join(__dirname, "../../../renderer/themes/aquarium/sprites.js"), "utf8");
  const sand = Number(scene.match(/const SAND = (\d+);/)[1]);
  assert.equal(sand, 54); assert.match(S, new RegExp(`FLOOR_SAND = ${sand};`)); assert.equal(MA.SAND_PX, sand);
});

// Round 4 "living water" in Missive's window: paint on <head>, CSS only.
test("the window's light: moving shafts that never overlap, drifting specks, no fixed rays left", () => {
  const A = require("../../../lib/aquarium");
  const sprites = { tang: PNG, water: "data:image/png;base64,V0FU", caustica: "data:image/png;base64,QQ==", causticb: "data:image/png;base64,Qg==" };
  const day = MA.css({ sprites }), night = MA.css({ sprites, night: true }), bare = MA.css({ sprites: { tang: PNG } });
  for (const css of [day, night, bare]) assert.equal(MA.safeCss(css), true);
  // The light budget (test/aquarium.test.js: ONE ray over ONE caustic): each shaft stays inside its own third, sway included.
  const lane = 100 / MA.SHAFTS.length;
  MA.SHAFTS.forEach((s, i) => {
    assert.ok(s.x - MA.SHAFT_W / 2 - MA.SHAFT_SWAY >= i * lane && s.x + MA.SHAFT_W / 2 + MA.SHAFT_SWAY <= (i + 1) * lane, `shaft ${i} keeps to its lane`);
    assert.ok(s.a > 0 && s.a <= 1, "never more than the palette's ray");
    assert.match(day, new RegExp(`@keyframes cr-shaft-x${i} \\{ from \\{ --cr-sx${i}:-${MA.SHAFT_SWAY}vw; \\} to \\{ --cr-sx${i}:${MA.SHAFT_SWAY}vw; \\} \\}`));
    assert.match(day, new RegExp(`@keyframes cr-shaft-a${i} \\{ from \\{ --cr-sa${i}:\\.35; \\} to \\{ --cr-sa${i}:1; \\} \\}`), "it only ever dims");
  });
  assert.equal(new Set(MA.SHAFTS.map((s) => s.sway)).size, 3); assert.equal(new Set(MA.SHAFTS.map((s) => s.fade)).size, 3);   // each on its own clock
  const head = (css, mode) => css.match(new RegExp(`${mode === "dark" ? ':root\\[data-theme="dark"\\]' : ':root:not\\(\\[data-theme="dark"\\]\\)'} head \\{ background:([^}]*); animation:([^}]*); \\}`));
  for (const mode of ["dark", "light"]) {
    const [, bg, anim] = head(day, mode), ray = A.PALETTE[mode].ray.match(/[\d.]+/g).map(Number);
    assert.equal((bg.match(/conic-gradient\(/g) || []).length, 3, "three shafts by day");
    assert.equal((bg.match(/radial-gradient\(/g) || []).length, MA.SPECK.n, "one tile of specks");
    let wedges = 0;
    for (const m of bg.matchAll(/rgb\((\d+) (\d+) (\d+) \/ calc\(([\d.]+) \* var\(--cr-sa\d, 1\)\)\)/g)) { wedges++;
      assert.deepEqual([+m[1], +m[2], +m[3]], ray.slice(0, 3), "the palette's ray color"); assert.ok(+m[4] <= ray[3] + 1e-9, "at most one ray"); }
    assert.equal(wedges, 3);
    assert.match(anim, /cr-shaft-x0 67s[^,]*infinite alternate, cr-shaft-a0 41s/); assert.match(anim, /cr-speck 170s linear infinite$/);
    const [, nbg, nanim] = head(night, mode);
    assert.equal((nbg.match(/conic-gradient\(/g) || []).length, 1, "night: one moonbeam"); assert.match(nanim, /^cr-shaft-x1 /);
    assert.doesNotMatch(nanim, /cr-shaft-x0|cr-shaft-x2/);
    // Night plankton: by day the specks are the bubble's color and still; at night the palette's plankton at its peak,
    // twinkling on their own registered variable.
    const pk = A.PALETTE[mode].plankton.match(/[\d.]+/g).map(Number);
    assert.doesNotMatch(anim, /cr-plankton/); assert.doesNotMatch(bg, /--cr-pk/);
    assert.match(nanim, new RegExp(`cr-plankton ${MA.PLANKTON_S}s ease-in-out infinite alternate$`));
    const dots = [...nbg.matchAll(/radial-gradient\(circle at \d+px \d+px, rgb\((\d+) (\d+) (\d+) \/ calc\(([\d.]+) \* var\(--cr-pk, 1\)\)\)/g)];
    assert.equal(dots.length, MA.SPECK.n);
    for (const m of dots) { assert.deepEqual([+m[1], +m[2], +m[3]], pk.slice(0, 3)); assert.ok(+m[4] <= pk[3] + 1e-9, "never past one spark's peak"); }
  }
  assert.match(day, /@property --cr-pk \{ syntax:"<number>"; inherits:false; initial-value:1; \}/);
  assert.match(day, /@keyframes cr-plankton \{ from \{ --cr-pk:\.25; \} to \{ --cr-pk:1; \} \}/);
  // Stable names: nothing about a trip, the crowd or a generation reaches the light, so a rewrite never restarts it.
  const light = (css) => css.split("\n").filter((l) => /cr-shaft|cr-speck|--cr-s[xap]/.test(l)).join("\n");
  assert.equal(light(MA.css({ sprites, crowd: 9, gen: "zz", now: 5e12 })), light(day));
  assert.match(day, /@property --cr-sx0 \{ syntax:"<length>"; inherits:false; initial-value:0px; \}/);
  assert.match(day, /var\(--cr-sx0, 0px\)/, "a still shaft, not a lost background, where the variable is unknown");
  assert.match(day, /@media \(prefers-reduced-motion: reduce\) \{ head \{ animation:none !important; \} \}/);
  assert.match(MA.css({ sprites, reduced: true }), /body::after, head, head::before, head::after \{ animation: none !important; \}/);
  assert.match(bare, /head \{ display:block !important; position:fixed; inset:0; z-index:-2;/, "the light needs no picture");
  // The old fixed rays would stack a second ray under a shaft: gone from the picture and from the stand-in.
  assert.doesNotMatch(bare, /105deg/);
  const S = fs.readFileSync(path.join(__dirname, "../../../renderer/themes/aquarium/sprites.js"), "utf8");
  assert.match(S, /AquaDraw\.paintWater\(c\.getContext\("2d"\), 400, 250, 250 \* \(1 - FLOOR_SAND \/ 900\), P, \{ rays: false \}\); out\.water/);
  // The sidebar frame is see-through onto this same light: it loads no water rules and draws no shafts of its own
  // (its own over the window's would be two rays on one spot).
  const { MISSIVE_FILES } = require("../phone-missive");
  assert.ok(!Object.values(MISSIVE_FILES).some(([rel]) => /aquariumwater|themes\/aquarium\/water\.js/.test(rel)));
});

test("sideOf and planTrip: a shared edge only; height within both windows; time from the species' speed", () => {
  assert.equal(MA.sideOf(BOUNDS), "left");
  assert.equal(MA.sideOf({ missive: { x: 1400, y: 0, width: 1000, height: 900 }, controlRoom: { x: 0, y: 0, width: 1400, height: 900 } }), "right");
  assert.equal(MA.sideOf({ missive: { x: 100, y: 0, width: 1400, height: 900 }, controlRoom: { x: 0, y: 0, width: 1400, height: 900 } }), null, "stacked");
  assert.equal(MA.sideOf({ missive: { x: 0, y: 0, width: 900, height: 400 }, controlRoom: { x: 900, y: 350, width: 900, height: 400 } }), null, "barely touching");
  assert.equal(MA.sideOf(null), null);
  const p = MA.planTrip(BOUNDS, "A", () => 0.5);
  assert.equal(p.side, "left"); assert.equal(p.reach, 45);
  assert.ok(p.y >= 8 && p.y <= 80); assert.ok(p.duration >= 16 && p.duration <= 60);
});

function manager(t, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-aq-")); const calls = [];
  const aq = createMissiveAquarium({ dir, electron: "/x", helper: "/h", platform: "linux", now: () => t.now, random: () => 0,
    agents: () => [{ key: "A", look: "working", running: true }], spawnImpl: () => { calls.push("spawn"); return { pid: 4242 }; }, ...extra });
  return { dir, aq, calls };
}

test("manager: no trip unless the holder lives and the windows share an edge; never launches from start", () => {
  const clock = { now: 1000 }; let up = true;
  const { dir, aq, calls } = manager(clock, { alive: () => up });
  assert.equal(aq.setSprites({ tang: PNG, floor: PNG }), true); aq.start(); assert.deepEqual(calls, []);
  assert.equal(aq.away("A"), false, "no holder: the fish stays in Control Room");
  fs.writeFileSync(path.join(dir, "missive-aquarium.pid"), "4242");
  aq.schedule(); assert.equal(aq.away("A"), false, "holder but no window bounds yet");
  aq.setBounds(BOUNDS); aq.schedule(); assert.equal(aq.away("A"), "left");
  assert.doesNotMatch(fs.readFileSync(path.join(dir, "missive-aquarium.css"), "utf8"), /cr-trip-\d/, "Missive's copy waits until Control Room's fish is gone");
  assert.equal(aq.trip("A"), null, "no path before Missive's copy swims");
  assert.equal(aq.gone("A", { x: 20, fromBottom: 500, vx: -30, vy: 0, faceA: -1 }), true); assert.equal(aq.gone("A"), false, "once");
  assert.match(fs.readFileSync(path.join(dir, "missive-aquarium.css"), "utf8"), /g\w+-cr-trip-2 [\d.]+s linear -0\.1s 1 backwards/, "the first single takes the top slot; its delay leads by the apply lag");
  // ONE tank: Control Room plays Missive's own path. In Control Room's px it starts exactly where its fish was.
  const tr = aq.trip("A"), c = BOUNDS.controlRoom;
  assert.ok(tr && tr.entered === clock.now && tr.end > clock.now && tr.step === MA.STEP && tr.ox === -1400 && tr.oy === -900);
  assert.equal(tr.frames[0][0], 0); assert.ok(Math.abs(tr.frames[0][1] + tr.ox - 20) < 0.11, "x: where Control Room's fish was");
  assert.ok(Math.abs(c.height + tr.oy + tr.frames[0][2] - (c.height - 500)) < 2, "y: its drawn height above the shared bottom");
  assert.ok(tr.frames.at(-1)[1] + tr.ox > 40 * 0.6, "the path ends wholly inside Control Room");
  assert.ok(tr.frames.every((f) => f.length === 5 && f.every(Number.isFinite)) && tr.frames.length <= 400);
  assert.equal(aq.trip("A"), tr, "built once per path");
  assert.equal(fs.statSync(path.join(dir, "missive-aquarium.css")).mode & 0o777, 0o600);
  up = false; clock.now += 200000; aq.schedule(); assert.equal(aq.away("A"), false, "trip over and Missive quit: no new trip"); aq.stop();
});

test("a fish follows his cursor into Missive: one crosses over, then re-steers at it as it moves", () => {
  const sim = MA.simulateTrip({ key: "A", side: "left", width: 1400, height: 900, x0: 900, y0: 300, chase: { x: 300, y: 600 }, random: () => 0.5 });
  const at = (s) => sim.frames[Math.round(s / MA.STEP)];
  assert.deepEqual(sim.frames[0].slice(0, 1), [900], "starts where it is, not at the edge");
  const there = sim.frames.findIndex(([x, y]) => Math.hypot(x - 322, y - 606) < 40);
  assert.ok(there > 0 && there * MA.STEP < MA.CHASE_MAX, "reaches the cursor's side within the chase");
  assert.ok(Math.hypot(at(there * MA.STEP + MA.CHASE_S - 1)[0] - 322, at(there * MA.STEP + MA.CHASE_S - 1)[1] - 606) < 60, "and stays by it a while");
  assert.ok(sim.frames.at(-1)[0] > 1400, "then goes home out the shared edge");
  const clock = { now: 1000 }; let pt = null;
  const { dir, aq } = manager(clock, { alive: () => true, cursor: () => pt });
  fs.writeFileSync(path.join(dir, "missive-aquarium.pid"), "4242"); aq.setSprites({ tang: PNG }); aq.setBounds(BOUNDS);
  const m = BOUNDS.missive;
  assert.equal(aq.chase(), false, "no cursor: nothing");
  pt = { x: m.x + m.width + 50, y: m.y + 200 }; assert.equal(aq.chase(), false, "cursor outside Missive: nothing");
  pt = { x: m.x + 300, y: m.y + 400 }; assert.equal(aq.chase(), true, "cursor in Missive: a fish heads over");
  assert.equal(aq.away("A"), "left");
  assert.equal(aq.gone("A", { fromBottom: 500, vx: -30, vy: 0 }), true);
  const sent = aq.trip("A").frames;   // it swims 1100 px in after his cursor: far from Control Room's window
  assert.ok(sent.some((f, i) => i && f[0] - sent[i - 1][0] > 1), "only the samples near Control Room's window are sent");
  clock.now += 400; assert.equal(aq.chase(), false, "a still cursor: no rewrite");
  const before = fs.readFileSync(path.join(dir, "missive-aquarium.css"), "utf8"), e1 = aq.trip("A").entered;
  clock.now += 400; pt = { x: m.x + 600, y: m.y + 200 }; assert.equal(aq.chase(), false, "moved, but its path is under 1.5 s old: not yet");
  clock.now += 900; assert.equal(aq.chase(), true, "1.7 s on, the cursor still live and far from where it heads: re-steered");
  assert.ok(aq.trip("A").entered === clock.now && aq.trip("A").entered !== e1, "Control Room gets the new path");
  const after = fs.readFileSync(path.join(dir, "missive-aquarium.css"), "utf8");
  assert.notEqual(after, before); assert.match(after, /cr-trip-2 [\d.]+s linear -0\.1s 1 backwards/, "fresh from where it is now, on the same slot");
  assert.notEqual(after.match(/g\w+-cr-trip-2/)[0], before.match(/g\w+-cr-trip-2/)[0], "a re-steered trip is a new animation");
  // It goes on from where Missive draws it now, 1.7 s in: BETWEEN the old path's samples 8 and 9, not back on 8.
  const pts = (css) => [...tripLines(css, 2).matchAll(/translate\(([-\d.]+)px,([-\d.]+)px\)/g)].map((q) => [Number(q[1]), Number(q[2])]);
  const old = pts(before), fresh = pts(after)[0], lo = Math.min(old[8][0], old[9][0]), hi = Math.max(old[8][0], old[9][0]);
  assert.ok(fresh[0] >= lo - 0.11 && fresh[0] <= hi + 0.11 && Math.abs(fresh[0] - (old[8][0] + old[9][0]) / 2) < 0.2, `x ${fresh[0]} between ${old[8][0]} and ${old[9][0]}`);
  assert.ok(Math.abs(fresh[1] - (old[8][1] + old[9][1]) / 2) < 0.3, "no jump in height: the bob runs on from the old clock");
  clock.now += 3500; assert.equal(aq.chase(), false, "a still cursor it already heads for: left alone");
  assert.ok(aq.trip("A") && aq.trip("A").end > clock.now, "Control Room still has the path it comes back on"); aq.stop();
});

// ONE giant tank (ruled 2026-11-13 11:54 AM CST): the fish following his pointer in Control Room is the one that
// crosses into Missive, and it heads for his cursor on the way.
test("the fish following his pointer is the one that crosses, at once; it aims at his cursor until it is in", () => {
  const clock = { now: 1000 }; let pt = null, changes = 0;
  const { dir, aq } = manager(clock, { alive: () => true, cursor: () => pt, onChange: () => changes++,
    agents: () => [{ key: "A", look: "idle", running: true }, { key: "B", look: "idle", running: true }] });
  fs.writeFileSync(path.join(dir, "missive-aquarium.pid"), "4242"); aq.setSprites({ ...ALL, angel: PNG }); aq.setBounds(BOUNDS);
  const m = BOUNDS.missive;
  pt = { x: m.x + m.width + 300, y: 200 }; assert.equal(aq.follow("B"), false, "his pointer left Control Room, but not into Missive yet");
  assert.equal(aq.follow(""), false); assert.equal(aq.follow(null), false);
  clock.now += 500; pt = { x: m.x + 600, y: m.y + 200 }; assert.equal(aq.chase(), true, "half a second on it is in Missive");
  assert.equal(aq.away("B"), "left", "B was following him: B crosses (a random pick would be A)"); assert.equal(aq.away("A"), false);
  assert.deepEqual(aq.aim("B"), { x: 600 - 1400, fromBottom: 700 }, "his cursor, in Control Room's terms: left of its window");
  assert.equal(aq.aim("A"), null); const seen = changes;
  clock.now += 500; pt = { x: m.x + 500, y: m.y + 300 }; aq.chase();
  assert.equal(changes, seen + 1, "the cursor moved before B is in: Control Room hears, so B re-aims");
  assert.deepEqual(aq.aim("B"), { x: -900, fromBottom: 600 });
  clock.now += 500; assert.equal(aq.follow("A"), true, "inside the 20 s gap after B, a named follower still goes");
  assert.equal(aq.away("A"), "left");
  assert.equal(aq.gone("B", { x: 20, fromBottom: 600, vx: -50, vy: 12, faceA: -1 }), true);
  assert.equal(aq.aim("B"), null, "once in, the path itself chases the cursor"); assert.ok(aq.trip("B"));
  aq.stop();
});

test("manager: the sheet is rewritten only when what it draws changes, and the crab never leaves the sand", () => {
  const clock = { now: 1000 };
  const { dir, aq } = manager(clock, { alive: () => true });
  fs.writeFileSync(path.join(dir, "missive-aquarium.pid"), "4242");
  aq.setSprites({ tang: PNG }); const sheet = path.join(dir, "missive-aquarium.css");
  aq.setBounds(BOUNDS); aq.schedule(); clock.now += 3000; assert.equal(aq.gone("A"), true); aq.schedule(); const first = fs.readFileSync(sheet, "utf8");
  fs.writeFileSync(sheet, "marker"); clock.now += 3000; aq.schedule();
  assert.equal(fs.readFileSync(sheet, "utf8"), "marker", "same trip: not rewritten");
  assert.match(first, /cr-trip-2/); aq.stop();
  const crab = createMissiveAquarium({ dir, electron: "/x", helper: "/h", platform: "linux", now: () => clock.now, random: () => 0, alive: () => true,
    agents: () => [{ key: "Fixer", look: "working", running: true }] });
  crab.setBounds(BOUNDS); crab.schedule();
  assert.equal(crab.away("Fixer"), false); crab.stop();
});

test("pipe command gate sends only the eight reviewed CSS-domain methods", async () => {
  const P = await import("../missive-pipe.mjs");
  assert.deepEqual(P.ALLOW, ["Target.setDiscoverTargets", "Target.attachToTarget", "Page.enable", "Page.getFrameTree", "DOM.enable", "CSS.enable", "CSS.createStyleSheet", "CSS.setStyleSheetText"]);
  for (const method of ["Browser.getWindowForTarget", "Browser.setWindowBounds", "Browser.getWindowBounds", "Browser.close", "Page.captureScreenshot", "Target.getTargets"]) assert.throws(() => P.command(method), /refused/);
  for (const method of P.ALLOW) assert.equal(P.command(method).method, method);
  for (const method of ["Runtime.evaluate", "Input.dispatchMouseEvent", "Network.enable", "DOM.getDocument"]) assert.throws(() => P.command(method), /refused/);
  const source = fs.readFileSync(path.join(__dirname, "../missive-pipe.mjs"), "utf8");
  assert.doesNotMatch(source, /send\(["'](?:Runtime|Input|Network)\./);
  assert.doesNotMatch(source, /send\(["']DOM\.(?!enable)/);
  assert.doesNotMatch(source, /send\(["']Browser\./);
  assert.match(source, /targets\.has\(info\.targetId\)/, "each page attached once, not on every title change");
  assert.match(source, /attached\.get\(sessionId\)/, "one stylesheet per page, its text replaced");
  assert.equal(P.isEntry("/Applications/Control Room.app/x.mjs", "file:///Applications/Control%20Room.app/x.mjs"), true,
    "the installed path's space is decoded before the entry-script check");
});

// ---------- Missive's scenes: the inbox crowd, the cleaner, the meetups (ruled 2026-11-10 7:46-7:50 AM CST) ----------
const MS = require("../lib-scenes");
const ALL = Object.fromEntries(["tang", "guppy", "jelly", "angler", "eel", "lantern", "hatchet", "anglerb", "eelb", "lanternb", "hatchetb",
  "wrasse", "snail", "weed", "bubble", "clamshut", "clamopen"].map((k) => [k, PNG]));
const UID = "12345678-1234-1234-1234-123456789abc";

test("crowd: more strange fish as the inbox fills, a ghost town at zero, nothing before a good read", () => {
  assert.equal(MS.crowdSize(null), null); assert.equal(MS.crowdSize(-1), null);
  assert.equal(MS.crowdSize(0), 0); assert.equal(MS.crowdSize(1), 2); assert.equal(MS.crowdSize(100), 18); assert.equal(MS.crowdSize(5000), 18);
  assert.ok(MS.crowdSize(10) < MS.crowdSize(50));
  const five = MS.crowdRule(5, "body::after", ALL, Date.UTC(2026, 10, 10, 13, 0, 7));
  assert.match(five, /^body::after \{ content:""; position:fixed; z-index:-1; pointer-events:none; left:0;/);
  assert.equal((five.match(/url\(/g) || []).length, 5 + MS.STREAMS, "five fish and the bubble streams");
  assert.doesNotMatch(five, /steps\(/, "linear, at the display's rate: no 15 fps steps"); assert.match(five, /mask-image:linear-gradient/);
  assert.match(five, /animation:g0-cr-crowd 160s linear -\d+(\.\d)?s infinite/, "a phase from a fixed epoch: a rewrite never jumps the crowd");
  assert.match(five, / -87s infinite/, "13:00:07 UTC is 87 s into a 160 s cycle");
  const ghost = MS.crowdRule(0, "body::after", ALL, 0);
  assert.equal((ghost.match(/url\(/g) || []).length, 3, "the snail, the weed and one slow stream"); assert.match(ghost, /linear-gradient\(180deg/, "dimmer water");
  assert.match(ghost, /calc\(100% - 14px\)/, "the snail on the sand");
  assert.equal(MS.crowdRule(3, "body::after", {}, 0), "", "no pictures yet: nothing");
  assert.deepEqual(MS.crowdFish(2), MS.crowdFish(2), "the same fish for the same layer, so a count change moves no one else");
  assert.equal(MA.safeCss(MA.css({ sprites: ALL, crowd: 9 })), true);
});

test("crowd: a swimmer wraps only in a hair-thin frame, never sweeping back across the list", () => {
  const css = MS.crowdRule(18, "body::after", ALL, 0);
  const stops = [...css.matchAll(/([\d.]+)% \{ background-position:([^;]+);/g)].map((m) => ({ p: Number(m[1]),
    xs: m[2].split(", ").map((v) => Number((v.match(/calc\(([\d.-]+)%/) || [])[1])),
    ys: m[2].split(", ").map((v) => Number((v.match(/\) calc\(([\d.-]+)%/) || [])[1])) }));
  assert.ok(stops.length > 41);
  for (let j = 1; j < stops.length; j++) {
    for (let i = 0; i < 18; i++) if (Math.abs(stops[j].xs[i] - stops[j - 1].xs[i]) > 50) assert.ok(stops[j].p - stops[j - 1].p <= 0.01, `layer ${i} jumps at ${stops[j].p}%`);
    for (let i = 18; i < 18 + MS.STREAMS; i++) if (Math.abs(stops[j].ys[i] - stops[j - 1].ys[i]) > 50) assert.ok(stops[j].p - stops[j - 1].p <= 0.01, `bubble ${i} falls back at ${stops[j].p}%`);
  }
});

test("cleaner and meetups: their own slots, behind the panels; a meetup takes three", () => {
  const clean = MS.cleanRule({ kind: "clean", y: 12, delay: 0 }, MA.SLOTS, 0, ALL);
  assert.match(clean, /html::before \{ content:""; position:fixed; z-index:-1;/); assert.match(clean, /cr-clean-0-x 14s 0s 1 both linear/);
  assert.match(clean, /86% \{ translate:44vw 0/, "across the crowd's side");
  const msg = { kind: "meet", key: "A", partner: "thread:" + UID, clam: false, side: "left", y: 40, delay: 0 };
  assert.equal(MS.slotsFor(msg), 3); assert.equal(MS.slotsFor({ kind: "meet", key: null, partner: "Desk" }), 2); assert.equal(MS.slotsFor({ key: "A" }), 1);
  const m = MS.meetRules(msg, MA.SLOTS, 0, ALL);
  assert.match(m, /html::before[^}]*cr-meet-0-x 18s/); assert.match(m, /html::after[^}]*cr-meet-1-x 18s/); assert.match(m, /body::before[^}]*cr-meet-2-fx 18s/);
  assert.match(m, /cr-meet-0-x \{ 0% \{ translate:100vw 0;[^}]*\} 30% \{ translate:calc\(86vw - 32px\) 0;/, "the lane's fish in from Control Room's edge");
  assert.match(m, /cr-meet-1-x \{ 0% \{ translate:calc\(44vw - 24px\) 0;[^}]*\} 30% \{ translate:calc\(81vw - 24px\) 0;/, "the thread's fish out from the list to meet it");
  assert.doesNotMatch(m, /clamopen|data:image\/png;base64,iVBORw0KGgo=\"\) -40px 0 \/ 30px/, "a message opens no clam");
  const draft = MS.meetRules({ ...msg, kind: "meet", clam: true }, MA.SLOTS, 0, { ...ALL, clamopen: "data:image/png;base64,QQ==" });
  assert.match(draft, /QQ==/, "a draft opens a clam"); assert.match(draft, /calc\(100% - 12px\)/);
  const css = MA.css({ sprites: ALL, crowd: 4, trips: [msg, { key: "B", duration: 30, delay: 0, y: 40, reach: 40, side: "left" }] });
  assert.doesNotMatch(css, /cr-trip-/, "no room left for a fourth fish: the trip waits"); assert.match(css, /cr-meet-fade/); assert.match(css, /body::after \{/);
  assert.equal(MA.safeCss(css), true);
});

test("manager: the crowd follows the inbox count, and the cleaner swims when it drops", () => {
  const clock = { now: 1000 }; let n = 40;
  const { dir, aq } = manager(clock, { alive: () => true, agents: () => [], inbox: () => n });
  fs.writeFileSync(path.join(dir, "missive-aquarium.pid"), "4242"); aq.setSprites(ALL); aq.setBounds(BOUNDS);
  const sheet = () => fs.readFileSync(path.join(dir, "missive-aquarium.css"), "utf8");
  aq.schedule(); assert.equal((sheet().match(/body::after \{[^}]*/)[0].match(/url\(/g) || []).length, MS.crowdSize(40) + MS.STREAMS);
  assert.doesNotMatch(sheet(), /cr-clean-/);
  n = 30; clock.now += 3000; aq.schedule(); assert.match(sheet(), /cr-clean-2-x/, "the count dropped: the cleaner sweeps");
  n = 0; clock.now += 3000; aq.schedule(); assert.match(sheet(), /linear-gradient\(180deg/, "inbox zero: the ghost town");
  assert.equal((sheet().match(/cr-clean-\d-x 14s/g) || []).length, 1, "one cleaner at a time");
  n = null; clock.now += 3000; aq.schedule(); assert.doesNotMatch(sheet(), /body::after \{/, "no good read: no crowd");
  aq.stop();
});

test("tank life: lanterns glow at night, bubbles puff, a fish darts in, a whale's shadow passes; the crowd never scatters", () => {
  const plain = MS.crowdRule(8, "body::after", ALL, 0, 3);
  assert.match(plain, /animation:g3-cr-crowd 160s linear -?\d+(\.\d)?s infinite; \}/, "the crowd's swim and nothing else");
  assert.doesNotMatch(plain, /scatter|scale|transform-origin/, "no whole-layer lurch (ruled 2026-11-13 11:35 AM CST)");
  assert.equal(MS.crowdRule(8, "body::after", ALL, 5000, 3), MS.crowdRule(8, "body::after", ALL, 5000, 3), "same gen and time: the same text");
  const lit = { ...ALL, lanternglow: "data:image/png;base64,TElU", lanternglowb: "data:image/png;base64,TElU" };
  assert.doesNotMatch(MS.crowdRule(18, "body::after", lit, 0), /TElU/, "day: the plain lanterns");
  assert.match(MS.crowdRule(18, "body::after", lit, 0, 0, { night: true }), /TElU/, "night: the bright lanterns");
  assert.doesNotMatch(MS.crowdRule(18, "body::after", ALL, 0, 0, { night: true }), /lanternglow/, "no bright picture yet: the plain one");
  assert.equal(MS.isNight(Date.UTC(2026, 10, 10, 2, 0)), true, "8 PM Central"); assert.equal(MS.isNight(Date.UTC(2026, 10, 10, 18, 0)), false, "noon Central");
  const puff = MS.puffRule({ kind: "puff", x: 20, delay: -0.1 }, MA.SLOTS, 1, ALL, "p1");
  assert.match(puff, /^html::after \{ content:""; position:fixed; z-index:-1; pointer-events:none; left:20vw; top:0; width:70px; height:100vh;/, "a column by the list, behind the text");
  assert.equal((puff.match(/url\(/g) || []).length, 5, "five bubbles"); assert.match(puff, /animation:gp1-cr-puff-1 5s -0\.1s 1 both linear;/);
  assert.match(puff, /@keyframes gp1-cr-puff-1 \{ 0% \{ background-position:12px calc\(100% - 60px\), -40px 100%,/, "the first rises off the sand; the rest wait off the column");
  assert.match(puff, /100% \{ background-position:-40px 100%, -40px 100%, -40px 100%, -40px 100%, -40px 100%; \}/, "all gone at the end");
  assert.equal(MS.puffRule({ kind: "puff", x: 20 }, MA.SLOTS, 1, {}, 1), "", "no bubble picture yet: nothing");
  const dart = MS.dartRule({ kind: "dart", id: "eel", x: 20, y: 30, delay: 0 }, MA.SLOTS, 1, ALL, 2);
  assert.match(dart, /^html::after \{ content:""; position:fixed; z-index:-1;/, "joins the crowd behind the text");
  assert.match(dart, /g2-cr-dart-1 2.6s 0s 1 both/); assert.match(dart, /0% \{ translate:-99px 0;/, "out of the dark at the left");
  assert.match(dart, /45% \{ translate:20vw/);
  assert.equal(MS.whaleRule({ kind: "whale", y: 10, delay: 0 }, MA.SLOTS, 0, ALL), "", "no whale picture yet: nothing");
  const whale = MS.whaleRule({ kind: "whale", y: 10, delay: 0 }, MA.SLOTS, 0, { ...ALL, whale: PNG });
  assert.match(whale, /z-index:-1;/, "behind the text"); assert.match(whale, /28s 0s 1 both linear/); assert.match(whale, /opacity:\.2;/, "faint: a shadow");
  const css = MA.css({ sprites: { ...ALL, whale: PNG }, crowd: 5, night: true, trips: [{ kind: "dart", key: "dart", id: "lantern", x: 20, y: 30, delay: 0 }, { kind: "whale", key: "whale", y: 10, delay: 0 }, { kind: "puff", key: "puff", x: 12, delay: 0 }] });
  assert.match(css, /cr-dart-0/); assert.match(css, /cr-whale-1/); assert.match(css, /cr-puff-2/); assert.doesNotMatch(css, /cr-scatter/); assert.equal(MA.safeCss(css), true);
});

test("manager: a drop brings the cleaner at once and a puff of bubbles, a rise darts a fish in, zero brings the whale", () => {
  const clock = { now: Date.UTC(2026, 10, 10, 18, 0) }; let n = 40;
  const { dir, aq } = manager(clock, { alive: () => true, agents: () => [], inbox: () => n });
  fs.writeFileSync(path.join(dir, "missive-aquarium.pid"), "4242"); aq.setSprites({ ...ALL, whale: PNG }); aq.setBounds(BOUNDS);
  const sheet = () => fs.readFileSync(path.join(dir, "missive-aquarium.css"), "utf8");
  aq.schedule(); assert.doesNotMatch(sheet(), /cr-puff|cr-dart|cr-whale|cr-clean/);
  n = 30; clock.now += 3000; aq.schedule();
  assert.match(sheet(), /cr-clean-2-x 14s -0\.1s/, "he archived: the cleaner enters now, no scatter first");
  assert.match(sheet(), /cr-puff-1 5s -0\.1s 1 both linear/, "and a few bubbles rise by the list");
  assert.doesNotMatch(sheet(), /cr-scatter|scale:1\.32/);
  clock.now += 7000; aq.schedule(); assert.doesNotMatch(sheet(), /cr-puff/, "the puff leaves the sheet once played");
  n = 31; clock.now += 3000; aq.schedule(); assert.match(sheet(), /cr-dart-1 2.6s -0\.1s/, "new mail: a fish darts in");
  assert.match(sheet(), /cr-puff-0 5s/, "a rise puffs too");
  n = 32; clock.now += 3000; aq.schedule(); assert.equal((sheet().match(/cr-dart-\d 2.6s/g) || []).length, 1, "one dart at a time, 8 s apart");
  assert.equal((sheet().match(/cr-puff-\d 5s/g) || []).length, 1, "and one puff");
  clock.now += 20000; aq.schedule(); assert.doesNotMatch(sheet(), /cr-dart|cr-puff/);
  n = 0; clock.now += 3000; aq.schedule(); assert.match(sheet(), /cr-whale-\d 28s -0\.1s 1 both linear/, "inbox zero: the whale passes");
  n = 2; clock.now += 3000; aq.schedule(); n = 0; clock.now += 3000; aq.schedule();
  assert.equal((sheet().match(/cr-whale-\d 28s/g) || []).length, 1, "at most one whale in ten minutes");
  aq.stop();
});

test("manager: a draft's meetup waits for the lane's fish to leave; a proposal and a thread agent's message bring the thread's fish", () => {
  const clock = { now: 1000 }, props = fs.mkdtempSync(path.join(os.tmpdir(), "cr-props-")), reg = path.join(props, "registry.json");
  fs.writeFileSync(reg, JSON.stringify({ enabled: true, threads: { [UID]: { state: "working", pid: 777 } } }));
  const { dir, aq } = manager(clock, { alive: () => true, agents: () => [], random: () => 0.99, proposals: props, registry: reg,
    threadState: READER.stateOf, deskKey: READER.DESK_KEY });
  fs.writeFileSync(path.join(dir, "missive-aquarium.pid"), "4242"); aq.setSprites(ALL); aq.setBounds(BOUNDS);
  const sheet = () => fs.readFileSync(path.join(dir, "missive-aquarium.css"), "utf8");
  aq.schedule();
  assert.equal(aq.draft("A", UID), true); assert.equal(aq.draft("A", UID), false, "the same meetup once");
  aq.schedule(); assert.equal(aq.away("A"), "left", "the lane's fish swims out of Control Room");
  assert.doesNotMatch(sheet(), /cr-meet-/, "Missive's side waits for it");
  assert.equal(aq.gone("A"), true); assert.match(sheet(), /cr-meet-0-x 18s/); assert.match(sheet(), /cr-meet-1-x 18s/);
  clock.now += 21000; aq.schedule(); assert.equal(aq.away("A"), false, "home again");
  fs.writeFileSync(path.join(props, "p1234567.json"), JSON.stringify({ v: 1, id: "p1234567", thread: UID, title: "never read", detail: "never read" }));
  fs.writeFileSync(path.join(props, "p1234567.decision.json"), "{}");
  clock.now += 3000; aq.schedule(); assert.match(sheet(), /cr-meet-0-x 18s/, "the proposal: the thread's fish to the edge");
  assert.doesNotMatch(sheet(), /never read/);
  clock.now += 21000; aq.schedule();
  assert.equal(aq.peer("B", "uds:/tmp/cc-socks/777.sock", "someone"), true, "the sender's pid is the thread agent's");
  assert.equal(aq.peer("B", "uds:/tmp/cc-socks/778.sock", "someone else"), false, "anyone else: no meetup");
  aq.stop();
});

test("the big title strip stays solid so the small scrolled title never shows through it", () => {
  const MA = require("../lib-aquarium");
  assert.ok(MA.BARS.includes(".conversation-title-content"));
  assert.ok(!MA.CLEAR.includes(".conversation-title-content"));
});

test("a trip crosses the seam at the angle it had: the path starts from the fish's own place, velocity and turn", () => {
  const MA = require("../lib-aquarium"), A = require("../../../lib/aquarium");
  let r = 0.37; const random = () => (r = (r * 9301 + 49297) % 233280 / 233280);
  for (const side of ["left", "right"]) {
    const vx0 = side === "left" ? -60 : 60, L = A.speciesFor("Lane A").len, x0 = side === "left" ? 1200 + L / 2 : -L / 2;
    const path = MA.simulateTrip({ key: "Lane A", side, width: 1200, height: 800, x0, y0: 610, vx0, vy0: 25, faceA0: Math.sign(vx0), random });
    const [f0, f1, f2] = path.frames;
    assert.equal(f0[0], x0, `${side}: starts where Control Room's copy is`);
    assert.ok(Math.abs(f0[1] - 610) < 0.001, `${side}: at its drawn height (${f0[1]})`);
    assert.equal(f0[3], A.tiltOf(vx0, 25, false), `${side}: angle out = angle in`); assert.notEqual(f0[3], 0);
    assert.ok(Math.sign(f0[2]) === Math.sign(vx0), `${side}: facing the way it swam`);
    assert.ok(f1[1] > f0[1] && f2[1] > f1[1], `${side}: still sinking as it was, not bent level (${f0[1]}, ${f1[1]}, ${f2[1]})`);
    assert.ok(Math.sign(f1[0] - f0[0]) === Math.sign(vx0), `${side}: still heading in`);
    assert.ok(Math.abs(f1[3] - f0[3]) < 0.2, `${side}: no snap of the tilt in the first step (${f0[3]} → ${f1[3]})`);
  }
});

// scene.js is a browser script: its seam rules are read from the source.
test("scene: Control Room's copy rides Missive's path; the level-seam rules are gone", () => {
  const scene = fs.readFileSync(path.join(__dirname, "../../../renderer/themes/aquarium/scene.js"), "utf8");
  assert.doesNotMatch(scene, /SEAM_L|seamY|takeBack|arriving|missiveBack/);
  assert.match(scene, /function ride\(f\)/); assert.match(scene, /const bob = f\.riding \? 0 : bobOf\(f, lb\)/, "a riding fish is drawn at the path's own height");
  assert.match(scene, /sideTankGone\?\.\(f\.key, \{ x: f\.x, fromBottom: H - \(f\.y \+ bobOf\(f\)\), vx: f\.vx, vy: f\.vy, faceA: f\.faceA/, "the handoff carries its place, drawn height, velocity and turn");
  assert.match(scene, /sideTankFollow\(follower\.key\)/, "the follower is named as the pointer leaves");
  assert.doesNotMatch(MA.simulateTrip.toString(), /SEAM_L/);
});

test("manager: a fish that never reaches the edge is called off, never drawn in both windows; a level crossing stays level", () => {
  const clock = { now: 1000 };
  const { dir, aq } = manager(clock, { alive: () => true });
  fs.writeFileSync(path.join(dir, "missive-aquarium.pid"), "4242");
  aq.setSprites({ tang: PNG }); aq.setBounds(BOUNDS); aq.schedule();
  assert.equal(aq.away("A"), "left"); clock.now += OUT_S * 1000 - 1; aq.schedule();
  assert.equal(aq.away("A"), "left", "still on its way out"); assert.equal(aq.trip("A"), null);
  clock.now += 3001; aq.schedule();
  assert.doesNotMatch(fs.readFileSync(path.join(dir, "missive-aquarium.css"), "utf8"), /cr-trip/, "Missive never draws a fish Control Room still shows");
  assert.equal(aq.trip("A"), null); aq.stop();
  // Level in, level on: the first stretch past the seam keeps the heading it crossed with.
  const m = BOUNDS.missive, p = MA.simulateTrip({ key: "A", side: "left", width: m.width, height: m.height, x0: m.width + 10, y0: 300, vx0: -30, vy0: 0, faceA0: -1, random: () => 0.9 });
  const early = p.frames.slice(0, 10).map((f) => f[1]);
  assert.ok(Math.max(...early) - Math.min(...early) < 6, "no climb or dive in the first 2 s: " + early.map((v) => v.toFixed(1)).join(","));
});

// ---------- Round 1c: where the windows are (ruled 2026-11-13 12:16-12:33 PM CST) ----------
test("bounds merge: CoreGraphics is the gate and Missive's rectangle; Control Room's own comes from Electron", () => {
  const own = { x: 900, y: 0, width: 700, height: 650 };
  assert.deepEqual(MB.merge({ os: BOUNDS, own }), { missive: BOUNDS.missive, controlRoom: own });
  assert.deepEqual(MB.merge({ os: BOUNDS }), BOUNDS);
  assert.equal(MB.merge({ os: null, own }), null, "CoreGraphics alone says both are on this desktop");
  assert.equal(MB.merge({ os: BOUNDS, own: false }), null);
  for (const gone of ["pipeRow", "pipeBox", "agrees"]) assert.equal(MB[gone], undefined, "the pipe reader is removed");
});

test("manager: Missive's rectangle is CoreGraphics', Control Room's is Electron's; a leftover bounds file is never read", () => {
  const clock = { now: 100000 }; let own = null;
  const { dir, aq } = manager(clock, { alive: () => true, platform: "darwin", ownBounds: () => own });
  fs.writeFileSync(path.join(dir, "missive-aquarium.pid"), "4242");
  fs.writeFileSync(path.join(dir, "missive-bounds.json"), JSON.stringify({ x: 100, y: 0, width: 1400, height: 900, state: "normal", at: clock.now }));
  assert.equal(aq.refresh(), null, "no CoreGraphics read: no doorway");
  aq.setBounds(BOUNDS); assert.deepEqual(aq.view().bounds.missive, BOUNDS.missive); assert.equal("missiveFrom" in aq.view(), false);
  own = { x: 1500, y: 40, width: 900, height: 800 }; assert.deepEqual(aq.refresh().controlRoom, own);
  own = false; assert.equal(aq.refresh(), null, "Control Room hidden, minimised or full screen");
});

// ---------- Round 1c, slice 2: the doorway (ruled 2026-11-13 12:16 PM CST) ----------
test("doorway: the shared height above the higher sand; 120 px gap limit; one screen only", () => {
  const box = (x, y, width, height) => ({ x, y, width, height });
  const d = MA.doorway({ missive: box(0, 0, 1400, 1000), controlRoom: box(1400, 200, 1000, 600) });
  assert.deepEqual(d, { side: "left", top: 200, floor: 800 - MA.SAND_PX, gap: 0 }, "the shorter window's top and its sand");
  assert.equal(MA.doorway({ missive: box(0, 0, 1400, 900), controlRoom: box(1520, 0, 900, 900) }).gap, 120);
  assert.equal(MA.doorway({ missive: box(0, 0, 1400, 900), controlRoom: box(1521, 0, 900, 900) }), null, "past 120 px apart: no visits");
  assert.equal(MA.doorway({ missive: box(0, 0, 1400, 500), controlRoom: box(1400, 381, 900, 500) }), null, "under 120 px shared");
  const screens = [box(0, 25, 2560, 1300), box(2560, 0, 1920, 1080)];
  const side = { missive: box(100, 100, 1200, 900), controlRoom: box(1300, 100, 1000, 900) };
  assert.equal(MA.doorway({ ...side, displays: screens }).top, 100);
  assert.equal(MA.doorway({ missive: box(2600, 100, 1200, 900), controlRoom: box(1500, 100, 1000, 900), displays: screens }), null, "Missive on the second display: closed");
  assert.equal(MA.doorway({ missive: box(100, 600, 1200, 900), controlRoom: box(1300, 600, 1000, 900), displays: screens }).floor, 1325, "the part below the screen is no doorway");
  assert.equal(MA.doorway({ missive: box(100, 1210, 1200, 200), controlRoom: box(1300, 1210, 1000, 200), displays: screens }), null, "under 120 px of it on the screen");
  assert.equal(MA.doorway({ missive: box(-1300, 100, 1200, 900), controlRoom: box(-100, 100, 2000, 900), displays: screens }), null, "the strip between them is off the screen");
  assert.equal(MA.sideOf(side), "left");
  const p = MA.planTrip({ missive: box(0, 0, 1400, 1000), controlRoom: box(1400, 600, 1000, 400) }, "A", () => 0.5);
  assert.ok(p.y >= 60 && p.y <= 95, "planned inside the doorway, as vh of Missive: " + p.y);
});

test("a trip passes the shared edge only inside the doorway, and never snaps", () => {
  const A = require("../../../lib/aquarium");
  let r = 0.11; const random = () => (r = (r * 9301 + 49297) % 233280 / 233280);
  const L = A.speciesFor("Lane A").len, W = 1200, door = { top: 500, bottom: 846 };
  for (const side of ["left", "right"]) for (let n = 0; n < 12; n++) {
    const inside = (x) => (side === "left" ? W - x : x), vx0 = side === "left" ? -60 : 60;
    const path = MA.simulateTrip({ key: "Lane A", side, width: W, height: 1300, x0: side === "left" ? W + L / 2 : -L / 2, y0: 700, vx0, vy0: 0, faceA0: Math.sign(vx0), gap: 40, door, random });
    const f = path.frames;
    for (let k = 0; k < f.length; k++) {
      if (inside(f[k][0]) < L / 2 - 1) assert.ok(f[k][1] >= door.top + 6 && f[k][1] <= door.bottom - 2, `${side} #${n}: past the edge at y ${f[k][1].toFixed(1)}, outside the doorway`);
      if (k) assert.ok(Math.hypot(f[k][0] - f[k - 1][0], f[k][1] - f[k - 1][1]) < 60, `${side} #${n}: a jump at sample ${k}`);
    }
    assert.ok(Math.max(...f.map((s) => inside(s[0]))) > L * 2, `${side} #${n}: it swam well into Missive`);
    assert.ok(inside(f[f.length - 1][0]) < -40, `${side} #${n}: it came home through the doorway (${f[f.length - 1][0].toFixed(0)})`);
  }
  // A fish handed over outside the band is never pushed into it: its first samples carry on from where it was drawn.
  const low = MA.simulateTrip({ key: "Lane A", side: "left", width: W, height: 1300, x0: W + L / 2, y0: 900, vx0: -60, vy0: 0, faceA0: -1, door, random });
  assert.ok(Math.abs(low.frames[0][1] - 900) < 0.001 && Math.abs(low.frames[1][1] - 900) < 6);
});

test("manager: the doorway reaches Control Room's fish while it swims out, and the trip's path keeps to it", () => {
  const clock = { now: 1000 };
  const { dir, aq } = manager(clock, { alive: () => true, displays: () => [{ x: 0, y: 0, width: 2560, height: 1440 }] });
  fs.writeFileSync(path.join(dir, "missive-aquarium.pid"), "4242");
  aq.setSprites({ tang: PNG }); aq.setBounds({ missive: { x: 0, y: 0, width: 1400, height: 1200 }, controlRoom: { x: 1400, y: 300, width: 1000, height: 600 } }); aq.schedule();
  assert.equal(aq.away("A"), "left");
  assert.deepEqual(aq.door("A"), { hi: 600, lo: MA.SAND_PX }, "from Control Room's top down to its own sand");
  assert.deepEqual(aq.view().bounds.displays, [{ x: 0, y: 0, width: 2560, height: 1440 }]);
  aq.gone("A", { x: 20, fromBottom: 300, vx: -40, vy: 0, faceA: -1 });
  assert.equal(aq.door("A"), null, "only while it is on its way out");
  const t = aq.trip("A"), L = require("../../../lib/aquarium").speciesFor("A").len;
  for (const [, x, y] of t.frames) if (x > 1400 - L / 2 + 1) assert.ok(y >= 300 && y <= 900 - MA.SAND_PX + 2, "in Control Room's water at y " + y);
  aq.stop();
  const none = manager(clock, { alive: () => true, displays: () => [{ x: 0, y: 0, width: 1500, height: 1440 }, { x: 1500, y: 0, width: 1500, height: 1440 }] });
  fs.writeFileSync(path.join(none.dir, "missive-aquarium.pid"), "4242");
  none.aq.setSprites({ tang: PNG }); none.aq.setBounds({ missive: { x: 0, y: 0, width: 1400, height: 900 }, controlRoom: { x: 1400, y: 0, width: 1000, height: 900 } }); none.aq.schedule();
  assert.equal(none.aq.away("A"), false, "windows on two displays: no visits"); none.aq.stop();
});

test("scene: a fish leaves only through the doorway", () => {
  const scene = fs.readFileSync(path.join(__dirname, "../../../renderer/themes/aquarium/scene.js"), "utf8");
  assert.match(scene, /function doorY\(f\)/); assert.match(scene, /f\.door = a\.tripDoor \|\| null/);
  assert.match(scene, /if \(dy && \(f\.y < dy\.top - 12 \|\| f\.y > dy\.low \+ 12\)\) f\.x = clamp\(f\.x, sp\.len \/ 2 \+ 1, W - sp\.len \/ 2 - 1\)/, "the edge is a wall outside the doorway");
  const themer = fs.readFileSync(path.join(__dirname, "../../../renderer/themer.js"), "utf8");
  assert.match(themer, /tripDoor: r\.tripDoor && Number\.isFinite\(r\.tripDoor\.hi\)/);
});

// ---------- Round 1c, slice 3: the windows move during a visit (ruled 2026-11-13 12:16-12:31 PM CST) ----------
test("sink: a fish with no doorway left shrinks to a dot and fades where it is; an ordinary trip's rule is unchanged", () => {
  const p = MA.sinkPath({ key: "A", at: { x: 400, y: 300, vx: -30, vy: 4, flip: -1, t: 12 } });
  assert.equal(p.frames.length, Math.round(MA.SINK_S / MA.STEP) + 1); assert.equal(p.duration, MA.SINK_S);
  assert.deepEqual(p.frames[0].slice(0, 3), [400, 300, -1]); assert.equal(p.frames[0][4], 1);
  assert.ok(Math.abs(p.frames.at(-1)[4] - 0.05) < 1e-9, "a dot at the end");
  for (let k = 1; k < p.frames.length; k++) { assert.ok(p.frames[k][4] < p.frames[k - 1][4]);
    assert.ok(Math.hypot(p.frames[k][0] - p.frames[k - 1][0], p.frames[k][1] - p.frames[k - 1][1]) < 8, "it stays where it is"); }
  const rule = MA.tripRule({ key: "A", path: p, slot: 1, gen: "z" }, 0, { tang: PNG });
  assert.match(rule, /100% \{ transform:[^}]*scale\(-0\.0\d+,0\.0\d+\)[^}]*opacity:0; \}/); assert.match(rule, /0% \{[^}]*opacity:0\.\d+; \}/);
  const plain = MA.simulateTrip({ key: "A", side: "left", width: 1400, height: 900, random: () => 0.4 });
  assert.doesNotMatch(MA.tripRule({ key: "A", path: plain, slot: 1, gen: "z" }, 0, { tang: PNG }).split("@keyframes")[1], /opacity/);
  assert.ok(MA.safeCss(rule));
});

const { STILL_MS, HOME_WAIT_MS } = require("../missive-aquarium");
function visiting(clock, extra = {}) {
  const m = manager(clock, { alive: () => true, ...extra });
  fs.writeFileSync(path.join(m.dir, "missive-aquarium.pid"), "4242");
  m.aq.setSprites({ tang: PNG }); m.aq.setBounds(BOUNDS); m.aq.schedule();
  return m;
}
test("manager: a window moved during a visit re-plans the fish from where it is, once the layout is still", () => {
  const clock = { now: 1000 }; let changes = 0;
  const { aq } = visiting(clock, { onChange: () => changes++ });
  aq.gone("A", { x: 20, fromBottom: 500, vx: -40, vy: 0, faceA: -1 });
  const first = aq.trip("A"); clock.now += 5000;
  const moved = { missive: BOUNDS.missive, controlRoom: { x: 1440, y: 100, width: 1000, height: 700 } };
  aq.setBounds(moved); aq.chase();
  assert.equal(aq.trip("A"), first, "not while the layout is still changing");
  clock.now += STILL_MS; const before = changes; aq.chase();
  const tr = aq.trip("A");
  assert.equal(tr.entered, clock.now, "a new path from now"); assert.equal(tr.ox, -1440); assert.equal(tr.oy, -800);
  assert.ok(changes > before, "Control Room is told");
  const L = require("../../../lib/aquarium").speciesFor("A").len;
  for (const [, x, y] of tr.frames) if (x > 1400 - L / 2 + 1) assert.ok(y >= 100 && y <= 800 - MA.SAND_PX + 2, "it comes home through the new doorway, at y " + y);
  assert.equal(aq.sunk("A"), false); aq.chase(); assert.equal(aq.trip("A"), tr, "one re-plan per layout"); aq.stop();
});

test("manager: the doorway gone during a visit: the fish sinks into the background in Missive, then returns home", () => {
  const clock = { now: 1000 };
  const { dir, aq } = visiting(clock);
  aq.gone("A", { x: 20, fromBottom: 500, vx: -40, vy: 0, faceA: -1 }); clock.now += 5000;
  aq.setBounds({ missive: BOUNDS.missive, controlRoom: { ...BOUNDS.controlRoom, x: 1400 + MA.GAP_MAX + 1 } });
  clock.now += STILL_MS; aq.chase();
  assert.equal(aq.sunk("A"), true); assert.equal(aq.trip("A"), null, "Control Room rides no path"); assert.equal(aq.away("A"), "left", "still away");
  assert.match(fs.readFileSync(path.join(dir, "missive-aquarium.css"), "utf8"), /cr-trip-2 2\.4s linear[^]*opacity:0; \}/, "Missive draws it shrinking to a dot");
  assert.equal(aq.back("A"), null);
  clock.now += MA.SINK_S * 1000 + HOME_WAIT_MS; aq.chase();
  assert.equal(aq.away("A"), false); assert.equal(aq.sunk("A"), false); assert.equal(aq.back("A"), clock.now, "sent home now");
  assert.doesNotMatch(fs.readFileSync(path.join(dir, "missive-aquarium.css"), "utf8"), /cr-trip/);
  aq.schedule(); assert.equal(aq.away("A"), false, "no doorway: no new visit");
  clock.now += 6001; assert.equal(aq.back("A"), null); aq.stop();
  // Missive closed (no rectangle at all) is the same: no doorway.
  const shut = visiting(clock); shut.aq.gone("A", { x: 20, fromBottom: 500, vx: -40, vy: 0, faceA: -1 }); clock.now += 5000;
  shut.aq.setBounds(null); clock.now += STILL_MS; shut.aq.chase(); assert.equal(shut.aq.sunk("A"), true); shut.aq.stop();
  // A fish whose centre is already in Control Room's window is simply Control Room's again.
  const near = visiting(clock); near.aq.gone("A", { x: 300, fromBottom: 500, vx: -40, vy: 0, faceA: -1 });
  near.aq.setBounds(null); clock.now += STILL_MS; near.aq.chase();
  assert.equal(near.aq.away("A"), false); assert.equal(near.aq.sunk("A"), false); assert.equal(near.aq.back("A"), null, "it never left"); near.aq.stop();
});

test("manager: a fish still on its way out takes the new doorway, or stays home; a moving doorway pauses new crossings", () => {
  const clock = { now: 1000 };
  const { aq } = visiting(clock);
  assert.deepEqual(aq.door("A"), { hi: 900, lo: MA.SAND_PX });
  aq.setBounds({ missive: { x: 0, y: 300, width: 1400, height: 900 }, controlRoom: BOUNDS.controlRoom }); clock.now += STILL_MS; aq.chase();
  assert.deepEqual(aq.door("A"), { hi: 600, lo: MA.SAND_PX }, "the doorway is now the lower 600 px");
  aq.setBounds({ missive: BOUNDS.missive, controlRoom: { ...BOUNDS.controlRoom, y: 2000 } });
  assert.equal(aq.gone("A", { x: 20, fromBottom: 300, vx: -40, vy: 0, faceA: -1 }), false, "no doorway as it reaches the edge: called off");
  assert.equal(aq.away("A"), false); aq.stop();
  const p = visiting({ now: 1000 }); p.aq.stop();
  const c2 = { now: 1000 }, q = manager(c2, { alive: () => true });
  fs.writeFileSync(path.join(q.dir, "missive-aquarium.pid"), "4242");
  q.aq.setSprites({ tang: PNG }); q.aq.setBounds(BOUNDS); q.aq.setBounds({ missive: BOUNDS.missive, controlRoom: { ...BOUNDS.controlRoom, y: 40 } }); q.aq.schedule();
  assert.equal(q.aq.away("A"), false, "the windows are moving: nobody sets out");
  c2.now += STILL_MS; q.aq.schedule(); assert.equal(q.aq.away("A"), "left"); q.aq.stop();
});

test("scene: a sunk fish shrinks into the background and grows back out at a spot in the tank", () => {
  const scene = fs.readFileSync(path.join(__dirname, "../../../renderer/themes/aquarium/scene.js"), "utf8");
  assert.match(scene, /f\.sunk = !!a\.tripSunk;/); assert.match(scene, /if \(a\.tripReturn && f\.backAt !== a\.tripReturn\)/);
  assert.match(scene, /f\.grow = \(f\.grow \?\? 1\) \+ \(\(f\.sunk \? 0 : 1\)/); assert.match(scene, /\* \(0\.05 \+ 0\.95 \* grow\)/);
  const themer = fs.readFileSync(path.join(__dirname, "../../../renderer/themer.js"), "utf8");
  assert.match(themer, /tripSunk: r\.tripSunk === true, tripReturn: Number\.isFinite\(r\.tripReturn\)/);
  const main = fs.readFileSync(path.join(__dirname, "../../../main/main.js"), "utf8");
  assert.match(main, /tripSunk: !!\(sideTank && sideTank\.sunk\(a\.key\)\)/); assert.match(main, /sideTank\.back\(a\.key\)/);
});

// Round 1c, slice 4.
test("neighbourFloor: how far Missive's sand sits above Control Room's, only where there is a doorway", () => {
  assert.deepEqual(MA.neighbourFloor(BOUNDS), { side: "left", rise: 0 });
  assert.deepEqual(MA.neighbourFloor({ missive: { x: 0, y: 0, width: 1400, height: 840 }, controlRoom: BOUNDS.controlRoom }), { side: "left", rise: 60 });
  assert.deepEqual(MA.neighbourFloor({ missive: { x: 2400, y: 0, width: 900, height: 1000 }, controlRoom: BOUNDS.controlRoom }), { side: "right", rise: -100 });
  assert.equal(MA.neighbourFloor({ missive: BOUNDS.missive, controlRoom: { ...BOUNDS.controlRoom, x: 1700 } }), null, "too far apart: no doorway, no dune");
  assert.equal(MA.neighbourFloor(null), null);
  const { aq } = visiting({ now: 1000 });
  assert.deepEqual(aq.view().floor, { side: "left", rise: 0 }); aq.stop();
});

test("scene: fish hold the screen on a resize, the sand has a dune, weeds lean on a drag", () => {
  const scene = fs.readFileSync(path.join(__dirname, "../../../renderer/themes/aquarium/scene.js"), "utf8");
  assert.match(scene, /A\.tankMove\(org, \{ x: window\.screenX, y: window\.screenY, w: window\.outerWidth, h: window\.outerHeight \}\)/);
  assert.match(scene, /if \(f\.riding \|\| !f\.placed\) continue; f\.x \+= s\.x; f\.y \+= s\.y;/);
  assert.match(scene, /f\.x = clamp\(f\.x, Math\.min\(-far, px\), Math\.max\(W \+ far, px\)\)/, "a fish left outside is never snapped to the edge");
  assert.match(scene, /if \(reduced\) still\(\); else drawFrame\(\);\n    \}\n    \/\/ The phone: how far/, "a resize redraws at once");
  assert.match(scene, /if \(dune\) D\.dune\(gb, W, H, floorY, P, dune\.rise, sandLift\)/);
  assert.match(scene, /k = reduced \? 0 : lean - wat\.shear\(i\) \+ gags\.plantShear\(i\);\s+if \(k\) \{ g\.save\(\); g\.transform\(1, 0, k, 1, -k \* by, 0\); \}/);   // the drag lean, with the water's own (water.js shear)
  assert.match(scene, /function track\(\) \{\n      if \(fixedTank\) return;/, "the phone has no window to move");
  const themer = fs.readFileSync(path.join(__dirname, "../../../renderer/themer.js"), "utf8");
  assert.match(themer, /return \{ flush: f, broadcasts: b, limit, tank, weather, lead \};/);
  const shim = fs.readFileSync(path.join(__dirname, "../../../renderer/inboxshim.js"), "utf8");
  assert.match(shim, /Number\.isFinite\(fl\.rise\) \? \{ side: fl\.side, rise: fl\.rise \} : null;/);
});

test("see-through sidebar frame: Missive's sheet gives the frame its own theme; the page adds no tint over the chat, words keep plates", () => {
  const sheet = MA.css({});
  assert.ok(sheet.includes(':root[data-theme="dark"] .integration-container iframe { color-scheme: dark; background: transparent !important; }'));
  assert.ok(sheet.includes(':root:not([data-theme="dark"]) .integration-container iframe { color-scheme: light; background: transparent !important; }'));
  assert.ok(MA.CLEAR.includes(".integration-container"), "the rail around the frame is clear");
  assert.equal(MA.safeCss(sheet), true);
  const page = fs.readFileSync(path.join(__dirname, "../door-sidebar.css"), "utf8");
  // Every theme is see-through (ruled 2:25 PM CST 2026-11-19): the glass rules are `:root <sel>`, plates Aquarium-only.
  const rule = (sel) => { let at = page.indexOf(':root[data-skin="aquarium"] ' + sel + " {"); if (at < 0) at = page.indexOf(":root " + sel + " {"); assert.ok(at >= 0, sel); return page.slice(at, page.indexOf("}", at)); };
  assert.match(page, /^html, body \{ background: transparent !important; \}$/m, "no ground under any theme");
  assert.doesNotMatch(page, /^body \{[^}]*background:/m, "the base body rule paints nothing");
  assert.match(rule(".ms-main"), /background: transparent;/, "the chat area: no tint over Missive's rail glass");
  const share = (sel) => Number(/var\(--panel\) (\d+)%/.exec(rule(sel))[1]);
  assert.ok(share(".ms-top") <= 40, "the header is light glass");
  for (const sel of [".turn.claude", ".turn.me", ".steps", ".composer.ms-comp"]) assert.ok(share(sel) >= 78, sel + " keeps its plate");
  // A reply that is only a code block or table has no width of its own: it takes the full column (the Mac's rule, test/aquarium.test.js).
  const wide = ':root[data-skin="aquarium"] .turn.claude:has(pre), :root[data-skin="aquarium"] .turn.claude:has(table) { align-self: stretch; }';
  assert.ok(page.indexOf(wide) > page.indexOf("border-radius: 14px; align-self: flex-start; }"), "after the plate rule it overrides");
  assert.match(page, /:root\[data-skin="aquarium"\] \.ask, :root\[data-skin="aquarium"\] \.ms-log \.iv-empty \{ background: color-mix\(in srgb, var\(--panel\) 92%, transparent\); \}/);
});

// Sweep 2026-11-21: on Missive's phone app the sidebar's tabs, Replied chip, rows, note button and composer buttons were 16–30px.
test("Missive sidebar on touch: every control reaches a 44px tap target; the draft box is 16px (no iOS zoom)", () => {
  const page = fs.readFileSync(path.join(__dirname, "../door-sidebar.css"), "utf8");
  const at = page.indexOf("@media (pointer: coarse) {"); assert.ok(at >= 0, "a coarse-pointer block");
  const block = page.slice(at, page.indexOf("\n}", at));
  const rule = (sel) => { const esc = sel.replace(/[.()[\]{]/g, "\\$&"); const m = block.match(new RegExp("^  [^{\\n]*" + esc + (sel.endsWith("{") ? "" : "[^{\\n]*\\{") + "([^}]*)\\}", "m")); assert.ok(m, sel); return m[1]; };
  const px = (body, prop) => { const m = body.match(new RegExp(prop + ": (-?\\d+)px")); return m ? +m[1] : null; };
  for (const sel of [".ms-rep-i", ".ms-lane", ".ms-lanes summary", ".ms-note", ".ms-menu button"]) assert.equal(px(rule(sel), "min-height"), 44, sel);
  // Small faces + an invisible ::after: face height + 2 × the outset = 44.
  assert.equal(px(rule(".ms-tabs button {"), "min-height") + 2 * 4, 44, "tabs");
  assert.match(block, /\.ms-tabs button::after[^{]*\{ content: ""; position: absolute; inset: -4px 0; \}/);
  assert.equal(px(rule(".ms-rep {"), "min-height") + 2 * 6, 44, "Replied chip");
  assert.match(block, /\.ms-rep::after \{ content: ""; position: absolute; inset: -6px -4px; \}/);
  assert.equal(px(rule(".ms-comp .ghost, .ms-comp .send:not"), "height") + 2 * 4, 44, "attach and send");
  assert.match(block, /\.ms-comp \.ghost::after, \.ms-comp \.send::after \{ content: ""; position: absolute; inset: -4px; \}/);
  assert.equal(px(block.match(/^  \.ms-rel-s \{([^}]*)\}/m)[1], "min-height") + 2 * 4, 44, "related subjects");
  assert.match(block, /\.ms-rel-s::after \{ content: ""; position: absolute; inset: -4px 0; \}/);
  assert.equal(px(rule(".ms-comp textarea"), "font-size"), 16, "no zoom on focus");
});

test("launch: the new Missive starts only after the old one has quit (its single-instance lock would turn it away)", async () => {
  const clock = { now: 1000 }; const order = []; let left = 2;   // the old Missive is still up for two looks
  const run = (file, args, cb) => { order.push(path.basename(file));
    if (file.endsWith("pgrep")) { if (left-- > 0) return cb(null, "77\n"); const e = new Error("none"); e.code = 1; return cb(e, ""); }
    cb(null, ""); };
  const { aq } = manager(clock, { platform: "darwin", run, sleep: async (ms) => { clock.now += ms; },
    spawnImpl: () => { order.push("spawn"); return { pid: 4242 }; } });
  assert.deepEqual(await aq.launch(), { ok: true });
  assert.deepEqual(order, ["pkill", "pgrep", "pgrep", "pgrep", "spawn"]);
  // A Missive that never quits: no second copy is started, and he is told.
  const order2 = []; const stuck = (file, args, cb) => { order2.push(path.basename(file)); cb(null, "77\n"); };
  const { aq: aq2 } = manager(clock, { platform: "darwin", run: stuck, sleep: async (ms) => { clock.now += ms; },
    spawnImpl: () => { order2.push("spawn"); return { pid: 1 }; } });
  const r = await aq2.launch(); assert.equal(r.ok, false); assert.match(r.error, /didn't quit/);
  assert.ok(!order2.includes("spawn"));
});

test("its shafts dim with the sky in quarters", () => {
  const Wx = require("../../../lib/aquariumweather");
  const alphas = (css) => [...css.matchAll(/calc\(([\d.]+) \* var\(--cr-sa/g)].map((m) => Number(m[1]));
  const clear = alphas(MA.lightRule(false)), dim = alphas(MA.lightRule(false, 0.25));
  assert.equal(clear.length, dim.length); assert.ok(clear.length > 0);
  clear.forEach((a, i) => assert.ok(Math.abs(dim[i] - a * 0.25) < 0.002, `${a} → ${dim[i]}`));
  assert.deepEqual(alphas(MA.lightRule(false, 7)), clear, "never brightens");
  assert.match(MA.css({ dim: Wx.dimOf({ sky: 0.9 }) }), new RegExp(`calc\\(${dim[0]} \\*`));
  const main = fs.readFileSync(path.join(__dirname, "..", "missive-aquarium.js"), "utf8");
  assert.match(main, /WX\.dimOf\(weather\(\)\)/); assert.match(main, /"\|" \+ dim;/, "a new quarter rewrites the sheet");
});
