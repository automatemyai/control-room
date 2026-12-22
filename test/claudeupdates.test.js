"use strict";
// Settings › Claude Code updates, the pure half (src/lib/claudeupdates.js): what ~/.claude/settings.json says now,
// and the patch each choice writes, keeping every other key.

const test = require("node:test");
const assert = require("node:assert/strict");
const U = require("../src/lib/claudeupdates");

test("pick: off from either switch, else the channel; unset is Claude Code's own default, latest", () => {
  assert.equal(U.updatesPick(null), "latest");
  assert.equal(U.updatesPick("junk"), "latest");
  assert.equal(U.updatesPick({}), "latest");
  assert.equal(U.updatesPick({ autoUpdatesChannel: "stable" }), "stable");
  assert.equal(U.updatesPick({ autoUpdatesChannel: "latest" }), "latest");
  assert.equal(U.updatesPick({ autoUpdatesChannel: "beta" }), "latest");
  assert.equal(U.updatesPick({ autoUpdatesChannel: "stable", env: { DISABLE_AUTOUPDATER: "1" } }), "off");
  assert.equal(U.updatesPick({ env: { DISABLE_UPDATES: "true" } }), "off");
  assert.equal(U.updatesPick({ autoUpdatesChannel: "stable", env: { DISABLE_AUTOUPDATER: "0" } }), "stable");
  assert.equal(U.updatesPick({ env: { DISABLE_AUTOUPDATER: "" } }), "latest");
});

test("unset: no channel and no off switch", () => {
  assert.equal(U.updatesUnset({}), true);
  assert.equal(U.updatesUnset(null), true);
  assert.equal(U.updatesUnset({ env: { OTHER: "1" }, hooks: {} }), true);
  assert.equal(U.updatesUnset({ autoUpdatesChannel: "latest" }), false);
  assert.equal(U.updatesUnset({ env: { DISABLE_AUTOUPDATER: "1" } }), false);
  assert.equal(U.DEFAULT_PICK, "stable");
});

test("channel: off and stable compare against stable, latest against latest", () => {
  assert.equal(U.channelUrl("off"), "https://downloads.claude.ai/claude-code-releases/stable");
  assert.equal(U.channelUrl("stable"), "https://downloads.claude.ai/claude-code-releases/stable");
  assert.equal(U.channelUrl("latest"), "https://downloads.claude.ai/claude-code-releases/latest");
  assert.equal(U.channelOf(undefined), "stable");
});

test("patch: off sets the switch and keeps the channel; every other key kept; input untouched", () => {
  const s = { hooks: { Stop: [{ hooks: [{ command: "node cr-hook.mjs" }] }] }, autoUpdatesChannel: "stable", env: { FOO: "bar" } };
  const frozen = JSON.parse(JSON.stringify(s));
  const out = U.updatesPatch(s, "off", "2.1.352");
  assert.deepEqual(s, frozen);
  assert.deepEqual(out, { ...frozen, env: { FOO: "bar", DISABLE_AUTOUPDATER: "1" } });
  assert.equal(U.updatesPick(out), "off");
  assert.deepEqual(U.updatesPatch({}, "off"), { env: { DISABLE_AUTOUPDATER: "1" } });
});

test("patch: latest → stable floors minimumVersion at the installed copy, never lowering a higher floor", () => {
  assert.deepEqual(U.updatesPatch({}, "stable", "2.1.352"), { autoUpdatesChannel: "stable", minimumVersion: "2.1.352" });
  assert.deepEqual(U.updatesPatch({ autoUpdatesChannel: "latest", minimumVersion: "2.1.300" }, "stable", "2.1.352"),
    { autoUpdatesChannel: "stable", minimumVersion: "2.1.352" });
  assert.deepEqual(U.updatesPatch({ minimumVersion: "2.1.400" }, "stable", "2.1.352"), { autoUpdatesChannel: "stable", minimumVersion: "2.1.400" });
  // Already on stable: no floor change. Unknown installed version: no floor.
  assert.deepEqual(U.updatesPatch({ autoUpdatesChannel: "stable", env: { DISABLE_AUTOUPDATER: "1" } }, "stable", "2.1.352"), { autoUpdatesChannel: "stable" });
  assert.deepEqual(U.updatesPatch({}, "stable", null), { autoUpdatesChannel: "stable" });
  assert.deepEqual(U.updatesPatch({}, "stable", "garbage"), { autoUpdatesChannel: "stable" });
});

test("patch: an update channel clears both off switches; an env it emptied goes, one with other keys stays", () => {
  assert.deepEqual(U.updatesPatch({ env: { DISABLE_AUTOUPDATER: "1", DISABLE_UPDATES: "1" } }, "latest"), { autoUpdatesChannel: "latest" });
  assert.deepEqual(U.updatesPatch({ env: { DISABLE_AUTOUPDATER: "1", FOO: "x" } }, "latest"), { env: { FOO: "x" }, autoUpdatesChannel: "latest" });
  assert.deepEqual(U.updatesPatch({ env: {} }, "latest"), { env: {}, autoUpdatesChannel: "latest" });
  assert.deepEqual(U.updatesPatch({ autoUpdatesChannel: "stable", minimumVersion: "2.1.352" }, "latest", "2.1.352"),
    { autoUpdatesChannel: "latest", minimumVersion: "2.1.352" });
  assert.throws(() => U.updatesPatch({}, "beta"), /unknown updates pick/);
});

// ---------- the file half (src/main/claudeupdates.js), on a scratch HOME ----------
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createClaudeUpdates, BAD_JSON } = require("../src/main/claudeupdates");
const io = {
  read: (p) => fs.readFileSync(p, "utf8"),
  writeAtomic: (p, t) => { let mode = 0o600; try { mode = fs.statSync(p).mode & 0o777; } catch { /* new */ } fs.writeFileSync(`${p}.tmp`, t, { mode }); fs.renameSync(`${p}.tmp`, p); },
};
const scratch = (text) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "cr-updates-"));
  if (text !== undefined) { fs.mkdirSync(path.join(home, ".claude")); fs.writeFileSync(path.join(home, ".claude", "settings.json"), text, { mode: 0o644 }); }
  const cu = createClaudeUpdates({ home, files: io, exists: (p) => fs.existsSync(p), mkdir: (p) => fs.mkdirSync(p, { recursive: true }), version: async () => "2.1.352" });
  return { home, cu, json: () => JSON.parse(fs.readFileSync(cu.file, "utf8")) };
};

test("file: no file → unset latest; the default writes Stable once, floored at the installed copy", async () => {
  const { cu, json } = scratch();
  assert.deepEqual(cu.get(), { ok: true, pick: "latest", unset: true });
  assert.deepEqual(await cu.ensureDefault(), { ok: true, changed: true, error: undefined });
  assert.deepEqual(json(), { autoUpdatesChannel: "stable", minimumVersion: "2.1.352" });
  assert.deepEqual(await cu.ensureDefault(), { ok: true, changed: false });
});

test("file: a choice keeps hooks and the file's mode, and is never overwritten by the default", async () => {
  const { cu, json } = scratch(JSON.stringify({ hooks: { Stop: [] }, env: { FOO: "1" } }));
  assert.deepEqual(await cu.set("off"), { ok: true, pick: "off" });
  assert.deepEqual(json(), { hooks: { Stop: [] }, env: { FOO: "1", DISABLE_AUTOUPDATER: "1" } });
  assert.equal(fs.statSync(cu.file).mode & 0o777, 0o644);
  assert.deepEqual(await cu.ensureDefault(), { ok: true, changed: false });
  assert.deepEqual(await cu.set("latest"), { ok: true, pick: "latest" });
  assert.deepEqual(json(), { hooks: { Stop: [] }, env: { FOO: "1" }, autoUpdatesChannel: "latest" });
  assert.deepEqual(await cu.set("beta"), { ok: false, error: "Unknown choice." });
});

test("file: invalid JSON is never touched", async () => {
  const { cu } = scratch("{ not json");
  assert.deepEqual(cu.get(), { ok: false, error: BAD_JSON });
  assert.deepEqual(await cu.set("stable"), { ok: false, error: BAD_JSON });
  assert.deepEqual(await cu.ensureDefault(), { ok: false, changed: false });
  assert.equal(fs.readFileSync(cu.file, "utf8"), "{ not json");
});
