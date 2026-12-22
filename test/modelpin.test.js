"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const P = require("../src/lib/modelpin");

const proj = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "cr-pin-")); fs.mkdirSync(path.join(d, ".claude")); return d; };
const put = (d, f, j) => fs.writeFileSync(path.join(d, ".claude", f), typeof j === "string" ? j : JSON.stringify(j));

test("readPin: the local file wins, then the shared one; no folder, no file or no model → null", () => {
  const d = proj();
  assert.equal(P.readPin(d), null);
  put(d, "settings.json", { model: "claude-opus-5-6" });
  assert.equal(P.readPin(d), "claude-opus-5-6");
  put(d, "settings.local.json", { model: "claude-opus-5-5", permissions: {} });
  assert.equal(P.readPin(d), "claude-opus-5-5");
  assert.equal(P.readPin(null), null);
});

test("writePin: lock and unlock keep every other key; bad JSON and a bad id are refused", () => {
  const d = proj();
  put(d, "settings.local.json", { permissions: { allow: ["Bash(ls)"] } });
  assert.deepEqual(P.writePin(d, "claude-opus-5-5[1m]"), { pin: "claude-opus-5-5[1m]" });
  const j = JSON.parse(fs.readFileSync(path.join(d, ".claude", "settings.local.json"), "utf8"));
  assert.deepEqual(j, { permissions: { allow: ["Bash(ls)"] }, model: "claude-opus-5-5[1m]" });
  assert.deepEqual(P.writePin(d, null), { pin: null });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(d, ".claude", "settings.local.json"), "utf8")), { permissions: { allow: ["Bash(ls)"] } });
  assert.throws(() => P.writePin(d, "rm -rf /"), /not a model/);
  put(d, "settings.local.json", "{oops");
  assert.throws(() => P.writePin(d, "claude-opus-5-5"), /not valid JSON/);
  assert.equal(fs.readFileSync(path.join(d, ".claude", "settings.local.json"), "utf8"), "{oops");
});

test("writePin: a project with no .claude folder gets one", () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "cr-pin-"));
  assert.deepEqual(P.writePin(d, "claude-opus-5-5"), { pin: "claude-opus-5-5" });
});
