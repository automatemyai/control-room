"use strict";
// The add-on loader (src/main/addons.js): which configured add-ons turn on, and why one stays off.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const A = require("../src/main/addons");
const C = require("../src/main/config");

test("parseAddonNames: folder-shaped strings, once each, else []", () => {
  assert.deepEqual(A.parseAddonNames(["robots", "robots", "link-router"]), ["robots", "link-router"]);
  assert.deepEqual(A.parseAddonNames(["../x", "A", "", 3, null, "a/b"]), []);
  for (const bad of ["robots", {}, null, undefined, 3]) assert.deepEqual(A.parseAddonNames(bad), []);
  assert.equal(typeof C.addons, "function");
});

test("parseManifest: must name its own folder", () => {
  assert.deepEqual(A.parseManifest('{"name":"robots","needs":["robotOwnersFile"],"settings":["serverRobotsUrl"]}', "robots"),
    { name: "robots", needs: ["robotOwnersFile"], settings: ["serverRobotsUrl"], conflicts: [], mail: null, role: null, links: [] });
  assert.equal(A.parseManifest('{"name":"a","role":"mail","links":["side-tank","../x",3]}', "a").role, "mail");
  assert.deepEqual(A.parseManifest('{"name":"a","role":"../x","links":["side-tank","../x",3]}', "a"), { name: "a", needs: [], settings: [], conflicts: [], mail: null, role: null, links: ["side-tank"] });
  assert.equal(A.parseManifest('{"name":"a","mail":"postbox"}', "a").mail, "postbox");
  assert.equal(A.parseManifest('{"name":"a","mail":"../x"}', "a").mail, null);
  assert.deepEqual(A.parseManifest('{"name":"a","conflicts":["b","a","../x"]}', "a").conflicts, ["b"]);
  assert.equal(A.parseManifest('{"name":"other"}', "robots"), null);
  assert.equal(A.parseManifest("nope", "robots"), null);
  assert.deepEqual(A.parseManifest('{"name":"robots","needs":["../x",3]}', "robots").needs, []);
});

test("mailApp: the first turned-on add-on that names a mail folder gives that folder's mail.json; none or unreadable = null", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-addons-"));
  for (const [name, m] of [["plain", {}], ["reader", { mail: "postbox" }], ["postbox", { mail: "postbox" }], ["lost", { mail: "ghost" }]]) {
    fs.mkdirSync(path.join(dir, name));
    fs.writeFileSync(path.join(dir, name, "manifest.json"), JSON.stringify({ name, ...m }));
  }
  const def = { word: "postbox", name: "Postbox", app: "postbox://app.example/#c/", web: "https://mail.example/#c/" };
  fs.writeFileSync(path.join(dir, "postbox", "mail.json"), JSON.stringify(def));
  const on = (names) => A.resolve(names, {}, dir).on;
  assert.deepEqual(A.mailApp(on(["plain", "reader"]), dir), def, "another add-on's folder holds it");
  assert.deepEqual(A.mailApp(on(["postbox"]), dir), def);
  assert.equal(A.mailApp(on(["plain"]), dir), null);
  assert.equal(A.mailApp(on(["lost", "reader"]), dir), null, "an unreadable file is none, never the next one");
  assert.equal(A.mailApp(undefined, dir), null);
  // The shipped mail add-ons all point at one file, and the chat rules accept it.
  const CF = require("../src/lib/chatfiles");
  for (const name of fs.readdirSync(A.DIR)) {
    let m = null;
    try { m = A.parseManifest(fs.readFileSync(path.join(A.DIR, name, "manifest.json"), "utf8"), name); } catch { /* not an add-on */ }
    if (m && m.mail) assert.ok(CF.mailAppFrom(A.mailApp([{ name, manifest: m }])), name);
  }
});

test("resolve: on when listed with a manifest and its needs set; off with a reason otherwise", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-addons-"));
  fs.mkdirSync(path.join(dir, "robots"));
  fs.writeFileSync(path.join(dir, "robots", "manifest.json"), '{"name":"robots","needs":["robotOwnersFile"]}');
  fs.mkdirSync(path.join(dir, "bad"));
  fs.writeFileSync(path.join(dir, "bad", "manifest.json"), '{"name":"robots"}');
  const ok = A.resolve(["robots"], { robotOwnersFile: "/x.json" }, dir);
  assert.deepEqual(ok.on.map((a) => a.name), ["robots"]);
  assert.deepEqual(ok.off, []);
  const unset = A.resolve(["robots"], {}, dir);
  assert.deepEqual(unset.off, [{ name: "robots", why: "config unset: robotOwnersFile" }]);
  assert.deepEqual(A.resolve(["bad", "ghost"], {}, dir).off.map((o) => o.why), ["no valid manifest", "no valid manifest"]);
  assert.deepEqual(A.resolve(undefined, {}, dir), { on: [], off: [] });
});

// His private desk add-on never ships in the shared repo, so core and the shareable add-ons never reach into it:
// only main.js's gated loader and the dev snapshots (his tools) may name it.
test("desk: nothing outside it requires it but main.js's gated loader and the dev snapshots", () => {
  const src = path.join(__dirname, "..", "src");
  // The mail sidebar's page's desk half reaches the mail add-on's door only as data main.js hands it.
  const allowed = new Set(["main/main.js", "main/snapshot.js", "main/snapshot-narrow.js", "main/snapshot-spacing.js"]);
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  const hits = walk(src).filter((f) => /\.(m?js|html)$/.test(f) && !f.includes(path.join("addons", "desk") + path.sep))
    .map((f) => path.relative(src, f).split(path.sep).join("/"))
    .filter((rel) => /desk\//.test(fs.readFileSync(path.join(src, rel), "utf8")) && !allowed.has(rel));
  assert.deepEqual(hits, []);
  assert.match(fs.readFileSync(path.join(src, "main", "main.js"), "utf8"), /const DeskAddon = ADDONS\.mainOf\(ADDONS_NOW\.on, "desk"\);/);
});

test("resolve: of two add-ons that conflict (either side may list it), the earlier name in config stays on", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-addons-"));
  for (const [n, m] of [["desk", '{"name":"desk"}'], ["inbox", '{"name":"inbox","conflicts":["desk"]}'], ["other", '{"name":"other"}']]) {
    fs.mkdirSync(path.join(dir, n));
    fs.writeFileSync(path.join(dir, n, "manifest.json"), m);
  }
  const a = A.resolve(["desk", "inbox", "other"], {}, dir);
  assert.deepEqual(a.on.map((x) => x.name), ["desk", "other"]);
  assert.deepEqual(a.off, [{ name: "inbox", why: "conflicts with desk" }]);
  const b = A.resolve(["inbox", "desk"], {}, dir);
  assert.deepEqual(b.on.map((x) => x.name), ["inbox"]);
  assert.deepEqual(b.off, [{ name: "desk", why: "conflicts with inbox" }]);
});

// Core loads an add-on's main half by the role its manifest names, never by the add-on's name.
test("byRole, mainOf and links: the first turned-on add-on with the role; its main.js; every action link once", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-roles-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [name, role, links] of [["postbox", "mail", ["side-tank"]], ["second", "mail", ["side-tank", "other"]], ["plain", null, null]]) {
    fs.mkdirSync(path.join(dir, name));
    fs.writeFileSync(path.join(dir, name, "manifest.json"), JSON.stringify({ name, ...(role ? { role } : {}), ...(links ? { links } : {}) }));
    fs.writeFileSync(path.join(dir, name, "main.js"), `module.exports = { who: ${JSON.stringify(name)} };`);
  }
  const { on } = A.resolve(["plain", "postbox", "second"], {}, dir);
  assert.equal(A.byRole(on, "mail").name, "postbox");
  assert.equal(A.byRole(on, "inbox"), null);
  assert.equal(A.byRole(null, "mail"), null);
  assert.deepEqual(A.mainOf(on, "mail"), { who: "postbox" });
  assert.equal(A.mainOf(on, "inbox"), null);
  assert.deepEqual(A.links(on), ["side-tank", "other"]);
  assert.deepEqual(A.links([]), []);
  // only an add-on with a renderer.js has a page half for the page to load
  fs.writeFileSync(path.join(dir, "second", "renderer.js"), "");
  assert.deepEqual(A.pages(on), ["second"]);
  assert.deepEqual(A.pages(null), []);
});

test("every add-on with a role ships a main.js that loads, and main.js names no add-on it loads by role", () => {
  const main = fs.readFileSync(path.join(__dirname, "..", "src", "main", "main.js"), "utf8");
  let roles = 0;
  for (const name of fs.readdirSync(A.DIR)) {
    let m = null;
    try { m = A.parseManifest(fs.readFileSync(path.join(A.DIR, name, "manifest.json"), "utf8"), name); } catch { /* not an add-on */ }
    if (!m || !m.role) continue;
    roles += 1;
    assert.equal(typeof require(path.join(A.DIR, name, "main.js")), "object", name);
    assert.ok(!main.includes(`addons/${name}/`), "main.js reaches into " + name);
    assert.match(main, new RegExp(`ADDONS\\.mainOf\\(ADDONS_NOW\\.on, "${m.role}"\\)`), m.role);
  }
  assert.ok(roles >= 2);
});
