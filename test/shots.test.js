"use strict";
// Screenshots (SPEC "Screenshots"): the pure rules (src/lib/shots.js) and main's folder work (src/main/shots.js) on a
// throwaway folder with stand-ins for Electron: which names show and are acted on, the order and cap, Keep/ moves that
// never overwrite, and that a name never reaches outside the folder.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const os = require("os");
const S = require("../src/lib/shots");
const { createShots } = require("../src/main/shots");

test("names: only a bare, visible .png/.jpg/.jpeg/.mov", () => {
  for (const ok of ["Screenshot 2026-11-26 at 9.41.02 PM.png", "a.JPG", "b.jpeg", "clip.mov"]) assert.ok(S.validName(ok), ok);
  for (const bad of ["", ".hidden.png", "../x.png", "a/b.png", "a\\b.png", "x.gif", "x.png.txt", "Keep", " x.png", "x\0.png", null, 3, "x".repeat(300) + ".png"]) {
    assert.ok(!S.validName(bad), String(bad));
  }
  assert.equal(S.kindOf("a.PNG"), "image");
  assert.equal(S.kindOf("a.mov"), "video");
  assert.equal(S.kindOf("a.mp4"), null);
});

test("entries: iCloud placeholders read as cloud files; other hidden files are skipped", () => {
  assert.deepEqual(S.fromEntry(".Shot 1.png.icloud"), { name: "Shot 1.png", cloud: true });
  assert.deepEqual(S.fromEntry("Shot 1.png"), { name: "Shot 1.png", cloud: false });
  assert.equal(S.dataless({ size: 819465, blocks: 0 }), true);   // in iCloud only, under its own name
  assert.equal(S.dataless({ size: 819465, blocks: 1608 }), false);
  assert.equal(S.dataless({ size: 0, blocks: 0 }), false);
  assert.equal(S.dataless(null), false);
  assert.equal(S.fromEntry(".DS_Store"), null);
  assert.equal(S.fromEntry("Icon\r"), null);
  assert.equal(S.fromEntry(".notes.txt.icloud"), null);
});

test("newest first, ties by name, capped, the input untouched", () => {
  const items = [{ name: "b", at: 1 }, { name: "a", at: 3 }, { name: "c", at: 3 }];
  assert.deepEqual(S.newestFirst(items).map((i) => i.name), ["a", "c", "b"]);
  assert.deepEqual(items.map((i) => i.name), ["b", "a", "c"]);
  const many = Array.from({ length: 70 }, (_, n) => ({ name: "s" + n, at: n }));
  assert.equal(S.newestFirst(many).length, S.CAP);
  assert.equal(S.newestFirst(many)[0].name, "s69");
});

test("time labels are Central: today, yesterday, this week, older, another year", () => {
  const now = Date.parse("2026-11-26T22:00:00Z");   // Thu 4:00 PM CST
  assert.equal(S.timeLabel(Date.parse("2026-11-26T15:41:00Z"), now), "9:41 AM");
  assert.equal(S.timeLabel(Date.parse("2026-11-26T05:30:00Z"), now), "Yesterday 11:30 PM");   // still the 25th in Central
  assert.equal(S.timeLabel(Date.parse("2026-11-23T20:41:00Z"), now), "Mon 2:41 PM");
  assert.equal(S.timeLabel(Date.parse("2026-11-03T18:00:00Z"), now), "Nov 3");
  assert.equal(S.timeLabel(Date.parse("2025-12-30T18:00:00Z"), now), "Dec 30, 2025");
  assert.equal(S.timeLabel(NaN, now), "");
});

test("by day, Central: the group's label, the tile's clock time, the sheet's title, the day an unkept file goes", () => {
  const now = Date.parse("2026-11-30T22:05:00Z");   // Mon 4:05 PM CST
  const at = (iso) => Date.parse(iso);
  assert.equal(S.clockLabel(at("2026-11-30T22:04:00Z")), "4:04 PM");
  assert.equal(S.clockLabel(NaN), "");
  assert.equal(S.dayLabel(at("2026-11-30T07:00:00Z"), now), "Today");          // 1:00 AM Central
  assert.equal(S.dayLabel(at("2026-11-30T05:30:00Z"), now), "Yesterday");      // still the 29th in Central
  assert.equal(S.dayLabel(at("2026-11-28T18:00:00Z"), now), "Sat, Nov 28");
  assert.equal(S.dayLabel(at("2025-12-30T18:00:00Z"), now), "Tue, Dec 30, 2025");
  assert.equal(S.whenLabel(at("2026-11-30T22:04:00Z"), now), "Today, 4:04 PM");
  assert.equal(S.whenLabel(NaN, now), "");
  assert.equal(S.GONE_DAYS, 30);
  assert.equal(S.goneLabel(at("2026-11-30T22:04:00Z"), now), "Dec 30");
  assert.equal(S.goneLabel(at("2026-12-20T18:00:00Z"), now), "Jan 19, 2027");
  const items = [{ name: "a", at: at("2026-11-30T22:04:00Z") }, { name: "b", at: at("2026-11-30T07:00:00Z") }, { name: "c", at: at("2026-11-30T05:30:00Z") }, { name: "d", at: at("2026-11-28T18:00:00Z") }];
  assert.deepEqual(S.byDay(items, now).map((g) => [g.label, g.items.map((i) => i.name).join("")]), [["Today", "ab"], ["Yesterday", "c"], ["Sat, Nov 28", "d"]]);
  assert.deepEqual(S.byDay([], now), []);
  assert.deepEqual(S.byDay(null, now), []);
});

// ---------- main/shots.js on a temp folder ----------

// A JPEG's first bytes: start, an APP0 block, then the frame header carrying height and width.
const jpegOf = (w, h) => Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 0, 0, 0, 0, 0]);
const JPG = jpegOf(480, 300);
// getSize answers the box asked for, as Electron's does: the shape must come from the JPEG's bytes.
function fakeImage(empty = false) {
  return { isEmpty: () => empty, toJPEG: () => JPG, resize: () => fakeImage(empty), getSize: () => ({ width: 480, height: 480 }) };
}

test("jpegRatio: width / height off the frame header, null on anything else", () => {
  assert.equal(S.jpegRatio(jpegOf(480, 300)), 1.6);
  assert.equal(S.jpegRatio(jpegOf(152, 480)), 0.317);
  assert.equal(S.jpegRatio(jpegOf(480, 105)), 4.571);
  for (const bad of [null, undefined, Buffer.from("jpg"), Buffer.alloc(0), Buffer.from([0xff, 0xd8, 0xff, 0xda, 0, 2, 0, 0, 0, 0, 0, 0]), jpegOf(0, 300)]) assert.equal(S.jpegRatio(bad), null);
});
function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cr-shots-test-"));
  const dir = path.join(root, "Screenshots");
  fs.mkdirSync(path.join(dir, "Keep"), { recursive: true });
  const calls = [];
  const shots = createShots({
    dir,
    nativeImage: {
      createThumbnailFromPath: async (p) => { calls.push(["thumb", path.basename(p)]); return fakeImage(); },
      createFromPath: (p) => { calls.push(["img", path.basename(p)]); return fakeImage(); },
      createFromBitmap: () => fakeImage(),
    },
    shell: {
      openPath: async (p) => { calls.push(["open", p]); return ""; },
      showItemInFolder: (p) => calls.push(["reveal", p]),
      trashItem: async (p) => { calls.push(["trash", p]); fs.unlinkSync(p); },
    },
    clipboard: { writeImage: () => calls.push(["clip"]) },
    copyIn: (p) => { calls.push(["copyIn", p]); return "/uploads/x.png"; },
    spawn: (cmd, args) => { calls.push(["spawn", cmd, ...args]); return { on() {}, unref() {} }; },
    onChange: () => calls.push(["changed"]),
  });
  const put = (rel, at) => { const p = path.join(dir, rel); fs.writeFileSync(p, "x"); const t = new Date(at); fs.utimesSync(p, t, t); return p; };
  return { root, dir, shots, calls, put };
}

test("list: top level then Keep/, newest first, placeholders download once, other files skipped", async () => {
  const { root, dir, shots, calls, put } = setup();
  try {
    put("old.png", 1_000_000_000_000); put("new.png", 1_700_000_000_000); put("clip.mov", 1_600_000_000_000);
    put("Keep/kept.jpg", 1_500_000_000_000); put(".DS_Store", 1); put("notes.txt", 1); put(".late.png.icloud", 1_650_000_000_000);
    put(".new.png.icloud", 1);                                                  // downloaded since: the real file wins
    fs.symlinkSync("/etc/hosts", path.join(dir, "link.png"));                    // never a link
    const { items } = await shots.list();
    assert.deepEqual(items.map((i) => [i.name, i.kind, i.kept, i.cloud]),
      [["new.png", "image", false, false], ["late.png", "image", false, true], ["clip.mov", "video", false, false], ["old.png", "image", false, false], ["kept.jpg", "image", true, false]]);
    assert.equal(items[0].thumb, "data:image/jpeg;base64," + JPG.toString("base64"));
    assert.equal(items[1].thumb, null);
    assert.equal(items[0].ratio, 1.6, "the thumbnail's shape rides the list");
    assert.equal(items[1].ratio, null);
    await shots.list();
    assert.deepEqual(calls.filter((c) => c[0] === "spawn"), [["spawn", "/usr/bin/brctl", "download", path.join(dir, "late.png")]]);
    assert.equal(calls.filter((c) => c[0] === "thumb" && c[1] === "new.png").length, 1, "the thumbnail is cached by path and mtime");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("actions take a bare name only and stay inside the folder", async () => {
  const { root, dir, shots, calls, put } = setup();
  try {
    put("a.png", 1_700_000_000_000);
    put(".cloud.png.icloud", 1);
    fs.writeFileSync(path.join(root, "outside.png"), "x");
    for (const name of ["../outside.png", "Keep/../../outside.png", "/etc/hosts", ".a.png", "a.txt"]) {
      const r = await shots.act("open", name, false);
      assert.deepEqual(r, { ok: false, error: "That is not a screenshot." }, name);
    }
    assert.match((await shots.act("open", "cloud.png", false)).error, /Still downloading/);
    assert.match((await shots.act("open", "gone.png", false)).error, /gone/);
    assert.match((await shots.act("nuke", "a.png", false)).error, /Unknown action/);
    assert.equal((await shots.act("open", "a.png", "yes")).ok, true, "only true itself means Keep/: anything else is the top level");
    assert.match((await shots.act("open", "a.png", true)).error, /gone/);
    assert.deepEqual(await shots.act("attach", "a.png", false), { ok: true, path: "/uploads/x.png" });
    assert.ok(calls.some((c) => c[0] === "copyIn" && c[1] === path.join(dir, "a.png")));
    assert.equal((await shots.act("reveal", "a.png", false)).ok, true);
    assert.match((await shots.act("copy", "a.mov", false)).error, /pictures only/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("keep and unkeep move the file and never overwrite; trash goes through the shell", async () => {
  const { root, dir, shots, calls, put } = setup();
  try {
    put("a.png", 1_700_000_000_000); put("b.png", 1_700_000_000_000); put("Keep/b.png", 1_700_000_000_000);
    assert.equal((await shots.act("keep", "a.png", false)).ok, true);
    assert.ok(fs.existsSync(path.join(dir, "Keep", "a.png")) && !fs.existsSync(path.join(dir, "a.png")));
    assert.match((await shots.act("keep", "b.png", false)).error, /Keep already has a file with that name/);
    assert.ok(fs.existsSync(path.join(dir, "b.png")), "the refused file stays");
    put("a.png", 1_700_000_000_000);
    assert.match((await shots.act("unkeep", "a.png", true)).error, /already has a file with that name/);
    fs.unlinkSync(path.join(dir, "a.png"));
    assert.equal((await shots.act("unkeep", "a.png", true)).ok, true);
    assert.ok(fs.existsSync(path.join(dir, "a.png")));
    const before = shots.rev();
    assert.equal((await shots.act("trash", "a.png", false)).ok, true);
    assert.ok(calls.some((c) => c[0] === "trash" && c[1] === path.join(dir, "a.png")));
    assert.ok(shots.rev() > before, "a change bumps the stamp the state push carries");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("drag starts a native drag of the checked file only", async () => {
  const { root, dir, shots, put } = setup();
  try {
    put("a.png", 1_700_000_000_000);
    await shots.list();
    const drags = [];
    const sender = { startDrag: (o) => drags.push(o) };
    shots.drag(sender, "a.png", false);
    shots.drag(sender, "../a.png", false);
    shots.drag(sender, "a.png", true);   // not in Keep/
    assert.equal(drags.length, 1);
    assert.equal(drags[0].file, path.join(dir, "a.png"));
    assert.ok(drags[0].icon && !drags[0].icon.isEmpty());
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("lib: served types and the phone's addresses", () => {
  assert.equal(S.typeOf("a.PNG"), "image/png");
  assert.equal(S.typeOf("a.jpeg"), "image/jpeg");
  assert.equal(S.typeOf("a.mov"), "video/quicktime");
  assert.equal(S.shotUrl({ name: "Shot 1 #2.png", kept: false, at: 7 }, "thumb"), "/api/shot/t/0/Shot%201%20%232.png?at=7");
  assert.equal(S.shotUrl({ name: "a.mov", kept: true, at: 7 }, "full"), "/api/shot/f/1/a.mov");
});

test("the phone: its list carries no thumbnail bytes, its taps are Keep, Unkeep, Delete and Send to only", async () => {
  const { root, dir, shots, calls, put } = setup();
  try {
    put("a.png", 1_700_000_000_000); put(".b.png.icloud", 1);
    const { items } = await shots.list({ phone: true });
    assert.deepEqual(items.map((i) => [i.name, i.thumb]), [["a.png", true], ["b.png", false]]);
    for (const a of ["open", "copy", "reveal", "nuke"]) assert.deepEqual(await shots.phoneAct(a, "a.png", false), { ok: false, error: "Not on the phone." }, a);
    assert.ok(!calls.some((c) => c[0] === "open" || c[0] === "reveal" || c[0] === "clip"));
    assert.deepEqual(await shots.phoneAct("attach", "a.png", false), { ok: true, path: "/uploads/x.png" });
    assert.equal((await shots.phoneAct("keep", "a.png", false)).ok, true);
    assert.ok(fs.existsSync(path.join(dir, "Keep", "a.png")));
    // serve: the thumb's bytes and the file itself, checked again; never a link or a name outside.
    const th = await shots.serve("a.png", true, "thumb");
    assert.deepEqual([th.ok, th.type, Buffer.compare(th.body, JPG)], [true, "image/jpeg", 0]);
    const full = await shots.serve("a.png", true, "full");
    assert.equal(full.ok, true); assert.equal(full.type, "image/png"); assert.equal(full.size, 1);
    fs.closeSync(full.fd);
    fs.symlinkSync("/etc/hosts", path.join(dir, "l.png"));
    for (const [n, k, w] of [["l.png", false, "full"], ["../a.png", false, "full"], ["a.png", false, "full"], ["a.png", true, "other"], ["b.png", false, "full"]]) {
      assert.deepEqual(await shots.serve(n, k, w), { ok: false }, `${n} ${k} ${w}`);
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("phone routes: the two Screenshots calls are the phone's own, the taps' arguments checked", () => {
  const { ROUTES } = require("../src/main/phone/routes");
  assert.equal(ROUTES.phoneShots.phoneOnly, true);
  assert.equal(ROUTES.phoneShots.passive, true);
  const a = ROUTES.phoneShotAct;
  assert.equal(a.phoneOnly, true);
  assert.ok(!a.passive);
  assert.deepEqual(a.args(["keep", "a.png", false]), ["keep", "a.png", false]);
  for (const bad of [["open", "a.png", false], ["copy", "a.png", false], ["reveal", "a.png", false], ["keep", "a.png", "yes"], ["keep", 3, false], ["keep", "x".repeat(300), false]]) {
    assert.equal(a.args(bad), null, JSON.stringify(bad).slice(0, 40));
  }
  assert.equal(ROUTES.shots, undefined); assert.equal(ROUTES.shotAct, undefined);
});

test("the phone page: the bottom bar carries the Screenshots tab, the Notes screen the list; the viewer closes on Back", () => {
  const SRC = path.join(__dirname, "..", "src"), read = (f) => fs.readFileSync(path.join(SRC, f), "utf8");
  const ph = read("phone/index.html");
  assert.ok(ph.includes('href="/shots.css"') && ph.includes('id="sh-list"') && /id="sh-toggle" data-ptab="shots"/.test(ph) && !ph.includes("data-sh-tab"));
  assert.match(read("phone/shim.js"), /shots: \(\) => call\("phoneShots", \[\]\)/);
  assert.match(read("phone/phone.js"), /shViewOpen\(\)\) \{ shViewClose\(\); return; \}/);
  assert.match(read("main/shots.js"), /phoneShots: \(\) => list\(\{ phone: true \}\)/);
  assert.match(read("main/main.js"), /\.\.\.updateApi, \.\.\.shotsApi \}/);
});

test("the Mac's split: two thirds Notes unless dragged, never under a fifth for either part", () => {
  assert.equal(S.clampSplit(undefined), S.SPLIT);
  for (const bad of [null, "0.5", NaN, Infinity, {}]) assert.equal(S.clampSplit(bad), S.SPLIT, String(bad));
  assert.equal(S.clampSplit(0.5), 0.5);
  assert.equal(S.clampSplit(0.01), S.SPLIT_MIN);
  assert.equal(S.clampSplit(0.99), S.SPLIT_MAX);
  assert.equal(S.clampSplit(0.33333), 0.333);
  // the list's top at 100, the panel's bottom at 709, a 9px divider: 600px to divide
  assert.equal(S.splitAt(404.5, 100, 709, 9), 0.5);
  assert.equal(S.splitAt(504.5, 100, 709, 9), 0.667);
  assert.equal(S.splitAt(0, 100, 709, 9), S.SPLIT_MIN);
  assert.equal(S.splitAt(5000, 100, 709, 9), S.SPLIT_MAX);
  assert.equal(S.splitAt(300, 100, 100, 9), S.SPLIT);   // no room measured: the default, never NaN
});

test("the Mac's fold and order: either part folds, either is on top, the split stays Notes' share", () => {
  assert.deepEqual(S.FOLDS, ["", "notes", "shots", "notes shots"]);
  for (const bad of [undefined, null, "both", "shots notes", 1]) assert.equal(S.foldOf(bad), "", String(bad));
  for (const bad of [undefined, null, "top", 1]) assert.equal(S.orderOf(bad), "notes", String(bad));
  assert.equal(S.orderOf("shots"), "shots");
  assert.equal(S.foldToggle("", "notes"), "notes");
  assert.equal(S.foldToggle("", "shots"), "shots");
  assert.equal(S.foldToggle("notes", "shots"), "notes shots");
  assert.equal(S.foldToggle("shots", "notes"), "notes shots");
  assert.equal(S.foldToggle("notes shots", "notes"), "shots");
  assert.equal(S.foldToggle("notes shots", "shots"), "notes");
  assert.equal(S.foldToggle("notes", "notes"), "");
  assert.equal(S.foldToggle("notes", "other"), "notes");
  for (const f of S.FOLDS) for (const p of S.ORDERS) assert.ok(S.FOLDS.includes(S.foldToggle(f, p)), "a toggle is always a value main accepts");
  assert.ok(S.folded("notes shots", "shots") && !S.folded("notes", "shots") && !S.folded("junk", "notes"));
  assert.equal(S.splitFor("notes", 0.6), 0.6);
  assert.equal(S.splitFor("shots", 0.6), 0.4);       // Screenshots on top takes 60%: Notes keeps 40%
  assert.equal(S.splitFor("shots", 0.99), S.SPLIT_MIN);
  assert.equal(S.splitFor("shots", 0.01), S.SPLIT_MAX);
});

test("the Mac page: Notes over Screenshots with a divider, no tabs; the split is a checked, Mac-only setting", () => {
  const SRC = path.join(__dirname, "..", "src"), read = (f) => fs.readFileSync(path.join(SRC, f), "utf8");
  const mac = read("renderer/index.html");
  assert.ok(!mac.includes("data-sh-tab"), "no tabs on the Mac");
  assert.ok(mac.indexOf('id="nt-list"') < mac.indexOf('id="sh-split"') && mac.indexOf('id="sh-split"') < mac.indexOf('id="sh-body"'));
  assert.ok(!/id="sh-body"[^>]*hidden/.test(mac), "Screenshots shows with Notes");
  assert.match(read("main/main.js"), /sideSplit: null, sideFold: \["", "notes", "shots", "notes shots"\], sideOrder: \["notes", "shots"\]/);
  assert.match(read("phone/shim.js"), /MAC_ONLY = \[[^\]]*"sideFold", "sideOrder"/);
  for (const id of ["sh-swap", "sh-bar-notes", "sh-bar-shots"]) assert.ok(mac.includes(`id="${id}"`), id);
  assert.ok(mac.indexOf('id="sh-bar-notes"') < mac.indexOf('id="nt-box"') && mac.indexOf('id="sh-body"') < mac.indexOf('id="sh-bar-shots"'));
  const phone = read("phone/index.html");
  assert.ok(!phone.includes("data-sh-fold") && !phone.includes("data-sh-swap"), "the phone keeps its tabs: no fold, no swap");
  assert.ok(!read("main/main.js").includes("sidePane"));
  assert.match(read("phone/shim.js"), /MAC_ONLY = \[[^\]]*"sideSplit"/);
  assert.match(read("main/state-api.js"), /name === "sideSplit" && !\(Number\.isFinite\(value\) && value >= 0\.2 && value <= 0\.8\)\) return;/);
  assert.equal(S.SPLIT_MIN, 0.2); assert.equal(S.SPLIT_MAX, 0.8);
});

test("the page: shots load after notes and before app.js; app.js and notes.js guard their calls", () => {
  const SRC = path.join(__dirname, "..", "src"), read = (f) => fs.readFileSync(path.join(SRC, f), "utf8");
  const mac = read("renderer/index.html");
  assert.ok(mac.indexOf('<script src="notes.js"></script>') < mac.indexOf('<script src="../lib/shots.js"></script>'));
  assert.ok(mac.indexOf('<script src="../lib/shots.js"></script>') < mac.indexOf('<script src="shots.js"></script>'));
  assert.ok(mac.indexOf('<script src="shots.js"></script>') < mac.indexOf('<script src="app.js"></script>'));
  assert.ok(mac.includes('href="shots.css"') && mac.includes('id="sh-list"'));
  assert.match(read("renderer/app.js"), /typeof shTake === "function"\) shTake\(s\)/);
  assert.match(read("renderer/notes.js"), /typeof shOpened === "function"\) shOpened\(nt\.open\)/);
  for (const m of read("renderer/shots.css").replace(/\/\*[^]*?\*\//g, "").matchAll(/(?<![\w-])\.([a-z][\w-]*)/g)) {
    assert.ok(/^(sh-|nt-)/.test(m[1]) || /^\d/.test(m[1]), "class is sh-…: ." + m[1]);
  }
});

test("off by default: no folder set means nothing is read or watched and every door refuses", async () => {
  const fsCalls = [];
  for (const dir of [undefined, "", "Screenshots", 3, null]) {
    const off = createShots({ dir, nativeImage: { createThumbnailFromPath: async () => { fsCalls.push("thumb"); return null; } }, spawn: () => fsCalls.push("spawn") });
    assert.deepEqual([off.on, off.dir, off.rev()], [false, "", 0], String(dir));
    assert.deepEqual(await off.list(), { ok: false, error: "Screenshots are off." });
    assert.deepEqual(await off.act("open", "a.png", false), { ok: false, error: "Screenshots are off." });
    assert.deepEqual(await off.phoneApi.phoneShots(), { ok: false, error: "Screenshots are off." });
    assert.deepEqual(await off.phoneApi.phoneShotAct("trash", "a.png", false), { ok: false, error: "Screenshots are off." });
    assert.deepEqual(await off.serve("a.png", false, "full"), { ok: false });
    off.watch(); off.drag({ startDrag: () => assert.fail("dragged while off") }, "a.png", false); off.stop();
    assert.throws(() => off.resolve("a.png", false), /Screenshots are off/);
  }
  assert.deepEqual(fsCalls, []);
  const SRC = path.join(__dirname, "..", "src"), read = (f) => fs.readFileSync(path.join(SRC, f), "utf8");
  const shotsJs = read("main/shots.js"), main = read("main/main.js");
  assert.ok(!shotsJs.includes("Mobile Documents") && !/require\("os"\)/.test(shotsJs), "no folder is built in: only the config names one");
  assert.equal(require("../src/main/shots").DIR, undefined);
  assert.match(main, /: CONFIG\.screenshotsDir\(\),/);
  assert.match(main, /shots: shots\.on \? \{ rev: shots\.rev\(\) \} : null,/, "the state says off with null");
  assert.match(main, /shots: devSnapshot\.snapshotMode\(\) \|\| !shots\.on \? null : shots, prompts:/, "the mail sidebar gets none");
  assert.match(main, /files: chatFiles, shots: shots\.on \? shots : null, host:/, "nor the phone's picture route");
  const C = require("../src/main/config");
  assert.equal(typeof C.screenshotsDir, "function");
  assert.match(read("main/config.js"), /\/\/   screenshotsDir   the user's screenshots folder \(absolute;/);
  assert.ok(fs.existsSync(path.join(SRC, "keeper", "screenshots.md")), "the keeper's steps ship with the app");
});

test("on: the folder the config names is the one read", async () => {
  const { root, shots, dir } = setup();
  try { assert.deepEqual([shots.on, shots.dir], [true, dir]); } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
