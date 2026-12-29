"use strict";
// App icon variants (SPEC "App icon"): every variant has its rendered pictures; a stored value outside the list is the
// default; the phone is served this Mac's pick under the same public paths; main marks Finder only for a real bundle
// and only when it disagrees at start; Settings shows the picker on the Mac alone.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const Icons = require("../src/lib/appicons");
const { createAppIcon, bundleOf } = require("../src/main/appicon");
const { createPhoneServer } = require("../src/main/phone/server");
const { createAuth } = require("../src/main/phone/auth");
const { RP_ID } = require("./fixtures/phone-host");

const ICONS = path.join(__dirname, "../src/icons");

test("every variant has its four pictures, PNG, and the default is first", () => {
  assert.equal(Icons.VARIANTS[0].id, Icons.DEFAULT);
  assert.equal(new Set(Icons.IDS).size, Icons.IDS.length);
  for (const id of Icons.IDS) for (const f of ["mac.png", "phone-180.png", "phone-512.png", "tile.png"]) {
    const b = fs.readFileSync(path.join(ICONS, id, f));
    assert.equal(b.subarray(1, 4).toString(), "PNG", `${id}/${f}`);
    // The phone's pictures carry NO alpha channel (colour type 2): iOS draws one that has it small on a white plate.
    if (f.startsWith("phone-")) assert.equal(b[25], 2, `${id}/${f}: RGB, no alpha channel`);
  }
  for (const want of ["aquarium", "frosted"]) assert.ok(Icons.IDS.includes(want), want);
});

test("the app's own file carries the default icon", () => {
  const read = (p) => fs.readFileSync(path.join(__dirname, "..", p));
  assert.ok(read("build/icon.png").equals(read(`src/icons/${Icons.DEFAULT}/mac.png`)), "run scripts/render-icons.mjs");
});

test("a stored value outside the list is the default; names for the Settings row", () => {
  assert.equal(Icons.pick("blue"), "blue");
  for (const bad of [undefined, null, "", "../x", "Blue", 3]) assert.equal(Icons.pick(bad), "dark", String(bad));
  assert.equal(Icons.pick("default"), "default", "a cream icon picked by hand stays");
  assert.equal(Icons.nameOf("default"), "Light");
  assert.equal(Icons.nameOf("aquarium"), "Aquarium");
  assert.equal(Icons.nameOf("nope"), "Dark");
});

test("the SVG: the Mac's has the Dock's margin and clip, the phone's is full-bleed; the same cord and jacks on every ground, in the variant's own colours", () => {
  for (const id of Icons.IDS) {
    const mac = Icons.svg(id, { mac: true }), phone = Icons.svg(id);
    assert.match(mac, /clipPath id="c"><rect x="100" y="100" width="824" height="824" rx="185"/);
    assert.doesNotMatch(phone, /clipPath/);
    const v = Icons.byId(id);
    for (const s of [mac, phone]) {
      assert.ok(s.includes('<path d="M76 24H50a13 13 0 0 0 0 26a13 13 0 0 1 0 26H24" fill="none"'), `${id} cord`);
      assert.equal((s.match(/<circle cx="(24|50|76)" cy="(24|50|76)"/g) || []).length, 6, `${id}: three jacks on the cord's board, three spare`);
      for (const c of [v.ink, v.a, v.b, v.c]) assert.ok(s.includes(c), `${id} ${c}`);
    }
  }
});

test("main: a real bundle only; at start Finder is touched only when its mark disagrees; a pick sets both", async () => {
  assert.equal(bundleOf("/Applications/Control Room.app/Contents/MacOS/Electron"), "/Applications/Control Room.app");
  assert.equal(bundleOf("/x/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"), null);
  assert.equal(bundleOf("/usr/local/bin/node"), null);
  const mk = (marked) => {
    const runs = [], docks = [];
    const ai = createAppIcon({ dock: { setIcon: (img) => docks.push(img.p) }, nativeImage: { createFromPath: (p) => ({ p, isEmpty: () => false }) },
      execPath: "/Applications/Control Room.app/Contents/MacOS/Electron", run: async (bin, args) => { runs.push([bin, ...args]); return "ok\n"; },
      exists: (p) => p === "/Applications/Control Room.app/Icon\r" && marked });
    return { ai, runs, docks };
  };
  let m = mk(false); await m.ai.start(undefined);
  assert.equal(m.runs.length, 0, "default and no mark: nothing to do");
  assert.match(m.docks[0], /icons\/dark\/mac\.png$/);
  m = mk(true); await m.ai.start("blue");
  assert.equal(m.runs.length, 0, "already marked: left alone");
  m = mk(false); await m.ai.start("blue");
  assert.equal(m.runs.length, 1, "a fresh install drops the mark: put back");
  assert.equal(m.runs[0][0], "/usr/bin/osascript");
  assert.match(m.runs[0][5], /icons\/blue\/mac\.png$/);
  assert.equal(m.runs[0][6], "/Applications/Control Room.app");
  m = mk(true); await m.ai.start("dark");
  assert.equal(m.runs[0][5], "", "back to default: the mark removed");
  m = mk(true); await m.ai.change("green");
  assert.equal(m.runs.length, 1); assert.match(m.docks[0], /icons\/green\/mac\.png$/);
  const dev = createAppIcon({ dock: null, nativeImage: {}, execPath: "/x/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron", run: async () => assert.fail("ran") });
  assert.deepEqual(await dev.change("blue"), { ok: false, why: "not a bundle" });
});

const get = (port, p) => new Promise((resolve, reject) => http.get({ host: "127.0.0.1", port, path: p }, (res) => {
  const chunks = []; res.on("data", (c) => chunks.push(c)); res.on("end", () => resolve({ status: res.statusCode, body: Buffer.concat(chunks) }));
}).on("error", reject));

test("the phone: the home-screen icon paths serve this Mac's pick, without a session; the worker's version follows it", async (t) => {
  let pick = "aquarium";
  const auth = createAuth({ rpID: RP_ID, store: { get: () => null, set: () => {} }, webauthn: {}, log: () => {} });
  const server = createPhoneServer({ api: {}, auth, port: 0, log: () => {}, appIcon: () => pick });
  const { port } = await server.listen();
  t.after(() => server.close());
  for (const [p, f] of [["/phone/icon-180.png", "phone-180.png"], ["/phone/icon-512.png", "phone-512.png"]]) {
    const r = await get(port, p);
    assert.equal(r.status, 200, p);
    assert.ok(r.body.equals(fs.readFileSync(path.join(ICONS, "aquarium", f))), p);
  }
  const v1 = (await get(port, "/sw.js")).body.toString().match(/const VERSION = "([0-9a-f]+)"/)[1];
  pick = "../../etc";
  assert.ok((await get(port, "/phone/icon-180.png")).body.equals(fs.readFileSync(path.join(ICONS, "dark", "phone-180.png"))), "unknown → default");
  const v2 = (await get(port, "/sw.js")).body.toString().match(/const VERSION = "([0-9a-f]+)"/)[1];
  assert.notEqual(v1, v2, "a new icon installs a fresh offline shell");
});

test("Settings: App icon is part of the Appearance page on the Mac only; main allows exactly the variants", () => {
  const S = require("../src/lib/settingsmenu");
  assert.deepEqual(S.layout(["alerts", "appearance", "appicon"]).map((g) => g.ids), [["appearance", "alerts"]]);
  assert.deepEqual(S.PAGES.appearance.parts, ["appearance", "appicon"]);
  const menu = fs.readFileSync(path.join(__dirname, "../src/renderer/settings-menu.js"), "utf8");
  assert.match(menu, /id: "appicon", label: "App icon",[\s\S]*?html: \(\) => \(window\.CR_PHONE \|\| typeof CRAppIcons === "undefined" \? "" :/);
  assert.match(fs.readFileSync(path.join(__dirname, "../src/renderer/index.html"), "utf8"), /<script src="\.\.\/lib\/appicons\.js"><\/script>/);
  const main = fs.readFileSync(path.join(__dirname, "../src/main/main.js"), "utf8");
  assert.match(main, /appIcon: require\("\.\.\/lib\/appicons"\)\.IDS \}/);
  assert.match(main, /if \(name === "appIcon" && appIcon\) appIcon\.change\(value\);/);
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, "../src/main/phone/routes.js"), "utf8"), /"appIcon"/, "the phone cannot change the Mac's icon");
});
