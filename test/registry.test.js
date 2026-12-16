"use strict";
// lib/registry.js (SPEC § Agent lookup › registry.json): roster agents joined to their live sessions, written only on a change.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { VERSION, registryRows, writeRegistry } = require("../src/lib/registry");

const AGENTS = [{ key: "hymnal", name: "Hymnal", letter: "H" }, { key: "web", name: "Church Website" }, { key: "far", name: "Far", remote: { host: "mini" } }];
const INFO = new Map([["hymnal", { pid: 42, sessionId: "11111111-1111-4111-8111-111111111111", cwd: "/p", name: "H: Hymnal", pane: "%3" }], ["far", { pid: 7 }]]);

test("rows: every local roster agent, every field present, null when not running; a remote row is left out", () => {
  assert.deepEqual(registryRows(AGENTS, INFO), [
    { key: "hymnal", letter: "H", name: "Hymnal", running: true, session: "H: Hymnal", sessionId: "11111111-1111-4111-8111-111111111111", pid: 42, cwd: "/p", pane: "%3" },
    { key: "web", letter: null, name: "Church Website", running: false, session: null, sessionId: null, pid: null, cwd: null, pane: null },
  ]);
  assert.deepEqual(registryRows(null, null), []);
});

test("write: 0600, the device and version kept, rewritten only when the agents change", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-registry-"));
  const file = path.join(dir, "sub", "registry.json");
  const rows = registryRows(AGENTS, INFO);
  assert.equal(writeRegistry(file, "Desk", rows, 1000), true);
  const doc = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.deepEqual(doc, { version: VERSION, device: "Desk", updated: 1000, agents: rows });
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(writeRegistry(file, "Desk", rows, 2000), false, "same agents: not rewritten");
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).updated, 1000);
  assert.equal(writeRegistry(file, "Laptop", rows, 3000), true, "a new device name rewrites");
  assert.equal(writeRegistry(file, "Laptop", registryRows(AGENTS, new Map()), 4000), true, "an agent stopping rewrites");
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).updated, 4000);
  fs.writeFileSync(file, "not json");
  assert.equal(writeRegistry(file, "Laptop", rows, 5000), true, "an unreadable file is rewritten");
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ["registry.json"], "no temp file left behind");
});
