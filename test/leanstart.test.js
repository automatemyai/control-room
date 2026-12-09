"use strict";
// lib/leanstart.js + src/keeper/lean-settings.json (SPEC § Lean start): the shipped profile and the installed copy.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const L = require("../src/lib/leanstart");

const SHIPPED = fs.readFileSync(path.join(__dirname, "..", "src", "keeper", "lean-settings.json"), "utf8");

test("the shipped profile carries only user-neutral keys", () => {
  const s = JSON.parse(SHIPPED);
  assert.deepEqual(Object.keys(s).sort(), ["env", "includeGitInstructions", "skillOverrides"]);
  assert.equal(s.includeGitInstructions, false);
  for (const v of Object.values(s.skillOverrides)) assert.ok(v === "off" || v === "name-only", v);
  for (const v of Object.values(s.env)) assert.equal(v, "1");
  // user-dependent: never shipped (artifacts for mockup users, connectors, a tool deny list)
  for (const k of ["enableArtifact", "deniedMcpServers", "permissions"]) assert.ok(!(k in s), k);
  assert.ok(!SHIPPED.includes("mcp__"), "no connector tool names");
});

test("merge: objects key by key, extra wins; arrays join without repeats; scalars replaced", () => {
  const base = { a: 1, o: { x: "off", y: "off" }, arr: ["p", "q"] };
  const extra = { a: 2, o: { y: "on", z: "off" }, arr: ["q", "r"], n: true };
  assert.deepEqual(L.merge(base, extra), { a: 2, o: { x: "off", y: "on", z: "off" }, arr: ["p", "q", "r"], n: true });
  assert.deepEqual(base, { a: 1, o: { x: "off", y: "off" }, arr: ["p", "q"] }, "base untouched");
  assert.deepEqual(L.merge({ o: { x: 1 } }, { o: null }), { o: null });
});

test("parseExtra: none, broken and non-object", () => {
  assert.deepEqual(L.parseExtra(null), { extra: null, error: null });
  assert.deepEqual(L.parseExtra("  \n"), { extra: null, error: null });
  assert.match(L.parseExtra("{nope").error, /^lean-extra\.json is not JSON/);
  assert.equal(L.parseExtra("[1]").error, "lean-extra.json is not a JSON object");
  assert.deepEqual(L.parseExtra('{"enableArtifact":false}'), { extra: { enableArtifact: false }, error: null });
});

function disk(files = {}) {
  const writes = [];
  return { files, writes, read: (p) => { if (!(p in files)) throw new Error("ENOENT"); return files[p]; },
    write: (p, t) => { writes.push(p); files[p] = t; }, rename: (a, b) => { files[b] = files[a]; delete files[a]; } };
}

test("install: writes base + extra, atomically, then not again until something changes", () => {
  const d = disk({ "/c/lean-extra.json": '{"enableArtifact":false,"skillOverrides":{"run":"off"}}' });
  const r = L.install({ dir: "/c", baseText: SHIPPED, ...d });
  assert.deepEqual(r, { path: "/c/lean-settings.json", wrote: true, error: null });
  assert.deepEqual(d.writes, ["/c/lean-settings.json.tmp"]);
  assert.ok(!("/c/lean-settings.json.tmp" in d.files));
  const out = JSON.parse(d.files["/c/lean-settings.json"]);
  assert.equal(out.enableArtifact, false);
  assert.equal(out.skillOverrides.run, "off");
  assert.equal(out.skillOverrides.dataviz, "off");
  assert.ok(d.files["/c/lean-settings.json"].endsWith("}\n"));
  assert.equal(L.install({ dir: "/c", baseText: SHIPPED, ...d }).wrote, false);
  d.files["/c/lean-extra.json"] = "{}";
  assert.equal(L.install({ dir: "/c", baseText: SHIPPED, ...d }).wrote, true);
  assert.equal(d.files["/c/lean-settings.json"], JSON.stringify(JSON.parse(SHIPPED), null, 2) + "\n");
});

test("install: a broken extra installs the base alone and says why; a broken base throws", () => {
  const d = disk({ "/c/lean-extra.json": "{oops" });
  const r = L.install({ dir: "/c", baseText: SHIPPED, ...d });
  assert.equal(r.wrote, true);
  assert.match(r.error, /not JSON/);
  assert.deepEqual(JSON.parse(d.files["/c/lean-settings.json"]), JSON.parse(SHIPPED));
  assert.throws(() => L.install({ dir: "/c", baseText: "{", ...disk() }));
});

test("settingsOf: unset or malformed = off; on → enforce unless false", () => {
  for (const c of [null, {}, { leanStart: true }, { leanStart: { on: "yes" } }, { leanStart: [] }]) assert.deepEqual(L.settingsOf(c), { on: false, enforce: false });
  assert.deepEqual(L.settingsOf({ leanStart: { on: true } }), { on: true, enforce: true });
  assert.deepEqual(L.settingsOf({ leanStart: { on: true, enforce: false } }), { on: true, enforce: false });
  assert.deepEqual(L.settingsOf({ leanStart: { on: false, enforce: true } }), { on: false, enforce: false });
});
