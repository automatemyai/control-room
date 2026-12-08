"use strict";
// Live settings (lib/configlive.js, main/config.js watchConfig): what takes effect at once, what needs a restart, and
// the folder watch that keeps the old settings while the file is half-written. Never reads the real file.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { configChange, LIVE } = require("../src/lib/configlive");
const C = require("../src/main/config");

test("configChange: live keys apart from startup keys; key order inside a value never counts", () => {
  const old = { groupNames: { agents: "A", desk: "D" }, roster: [{ key: "x" }], tmuxSession: "cc" };
  assert.deepEqual(configChange(old, { groupNames: { desk: "D", agents: "A" }, roster: [{ key: "x" }], tmuxSession: "cc" }), { live: [], restart: [] });
  assert.deepEqual(configChange(old, { ...old, groupNames: { agents: "Team", desk: "D" }, fish: { x: "crab" } }), { live: ["fish", "groupNames"], restart: [] });
  assert.deepEqual(configChange(old, { ...old, roster: [{ key: "x" }, { key: "y" }], userName: "Sam" }), { live: [], restart: ["roster", "userName"] });
  assert.deepEqual(configChange(old, { groupNames: old.groupNames, roster: old.roster }), { live: [], restart: ["tmuxSession"] }, "a removed key counts");
  assert.ok(!LIVE.includes("userName"), "userName is taken by value at startup");
});

test("strictConfig: only a JSON object; anything else keeps the old settings", () => {
  assert.deepEqual(C.strictConfig('{"a":1}'), { a: 1 });
  for (const bad of ["", "{\"a\":", "[1]", "null", "3", undefined]) assert.equal(C.strictConfig(bad), null);
});

test("watchConfig: an atomic save is read again; a broken one keeps the old settings", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-cfg-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "config.json");
  fs.writeFileSync(file, '{"fish":{}}');
  let cache = { fish: {} };
  const seen = [];
  const stop = C.watchConfig((old, next) => seen.push([old, next]), { file, debounceMs: 40, get: () => cache, set: (c) => { cache = c; } });
  t.after(stop);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const save = (text) => { const tmp = path.join(dir, "config.json.tmp"); fs.writeFileSync(tmp, text); fs.renameSync(tmp, file); };
  // macOS may deliver a late event for the write made before the watch began (the full suite, 2026-12-08): a read with
  // no change, harmless. So: let the watch arm, poll up to 5 s for the save, and count reads from there.
  await wait(150);
  save('{"fish":{"A":"crab"}}');
  for (let i = 0; i < 100 && !(cache.fish && cache.fish.A); i++) await wait(50);
  assert.deepEqual(cache, { fish: { A: "crab" } });
  assert.deepEqual(seen[seen.length - 1], [{ fish: {} }, { fish: { A: "crab" } }]);
  const n = seen.length;
  fs.writeFileSync(file, '{"fish":');
  await wait(300);
  assert.deepEqual(cache, { fish: { A: "crab" } }, "half-written: the old settings stay");
  assert.equal(seen.length, n);
  fs.writeFileSync(path.join(dir, "other.json"), "{}");
  await wait(300);
  assert.equal(seen.length, n, "another file in the folder is ignored");
});
