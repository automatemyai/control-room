"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const { pathToFileURL } = require("url");

const load = () => import(pathToFileURL(path.join(__dirname, "..", "build.mjs")).href);
function fakeFs(has) {
  const calls = [];
  const rec = (name) => (...a) => { calls.push([name, String(a[0])]); };
  return { calls, existsSync: () => has, rmSync: rec("rm"), mkdirSync: rec("mkdir"), writeFileSync: rec("write"), copyFileSync: rec("copy") };
}

test("the install step without the mail app: one line, nothing touched, no throw", async () => {
  const { install } = await load();
  const fs = fakeFs(false), runs = [], lines = [];
  assert.equal(install({ fs, path, run: (...a) => runs.push(a), signId: "-", log: (l) => lines.push(l) }), false);
  assert.deepEqual(fs.calls, []);
  assert.deepEqual(runs, []);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /not in \/Applications/);
});

test("the install step with the mail app: makes the Dock app, copies the icon, signs it", async () => {
  const { install } = await load();
  const fs = fakeFs(true), runs = [], lines = [];
  assert.equal(install({ fs, path, run: (...a) => runs.push(a), signId: "ID", log: (l) => lines.push(l) }), true);
  assert.deepEqual(lines, []);
  assert.equal(fs.calls[0][0], "rm");
  assert.equal(fs.calls.filter((c) => c[0] === "copy").length, 1);
  assert.match(fs.calls.find((c) => c[0] === "copy")[1], /icon\.icns$/);
  assert.deepEqual(runs.map((r) => [r[0], r[1].slice(0, 3)]), [["codesign", ["--force", "--sign", "ID"]]]);
});

function fakeFsOff(plist) {
  const calls = [];
  return { calls, readFileSync: () => { if (plist === null) throw new Error("ENOENT"); return plist; }, rmSync: (p, o) => calls.push([String(p), o]) };
}

test("the cleanup step: removes the Dock app only when it is the one the install step made", async () => {
  const { uninstall } = await load();
  const ours = fakeFsOff("<key>CFBundleIdentifier</key><string>com.example.missive-aquarium</string>"), lines = [];
  assert.equal(uninstall({ fs: ours, path, idPrefix: "local", log: () => {} }), false, "another prefix's app is not ours");
  assert.equal(uninstall({ fs: ours, path, idPrefix: "com.example", log: (l) => lines.push(l) }), true);
  assert.deepEqual(ours.calls, [["/Applications/Missive Aquarium.app", { recursive: true, force: true }]]);
  assert.equal(lines.length, 1);
  const gone = fakeFsOff(null);
  assert.equal(uninstall({ fs: gone, path, log: (l) => lines.push(l) }), false);
  const other = fakeFsOff("<key>CFBundleIdentifier</key><string>com.someone.else</string>");
  assert.equal(uninstall({ fs: other, path, log: (l) => lines.push(l) }), false);
  assert.deepEqual([...gone.calls, ...other.calls], []);
  assert.equal(lines.length, 1);
});

test("the build runs a cleanup step only for add-ons a readable config leaves out", () => {
  const build = require("fs").readFileSync(path.join(__dirname, "..", "..", "..", "..", "scripts", "build-app.mjs"), "utf8");
  assert.match(build, /listed = cfgRead && Array\.isArray\(cfg\.addons\)/);
  assert.match(build, /for \(const name of listed \? [^\n]*\.filter\(\(n\) => !on\.includes\(n\)\) : \[\]\)/);
  assert.match(build, /typeof mod\.uninstall === "function"/);
  assert.match(build, /mod\.uninstall\(\{ fs, path, run, root, idPrefix \}\)/);
});
