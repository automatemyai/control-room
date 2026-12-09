"use strict";
// "Add an account" files (account-io.js newParkedDir, rememberParked) on a real temp folder.
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const io = require("../src/main/account-io");

test("newParkedDir: claude-<name>, never a folder already holding a sign-in, private", () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "cr-add-"));
  const a = io.newParkedDir("Jo.Smith+x@example.com", { base });
  assert.equal(a, path.join(base, "claude-jo-smith-x"));
  assert.equal(fs.statSync(a).mode & 0o777, 0o700);
  assert.equal(io.newParkedDir("jo.smith+x@example.com", { base }), a, "an empty folder is reused");
  fs.writeFileSync(path.join(a, ".claude.json"), "{}");
  assert.equal(io.newParkedDir("jo.smith+x@example.com", { base }), path.join(base, "claude-jo-smith-x-2"));
});

test("rememberParked: adds once, keeps every other setting, file private; a broken file is left alone", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-add-"));
  const file = path.join(dir, "config.json");
  fs.writeFileSync(file, JSON.stringify({ userName: "Pat", parkedDirs: ["/a"] }), { mode: 0o644 });
  io.rememberParked("/b", file);
  io.rememberParked("/b", file);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), { userName: "Pat", parkedDirs: ["/a", "/b"] });
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const none = path.join(dir, "none.json");
  io.rememberParked("/c", none);
  assert.deepEqual(JSON.parse(fs.readFileSync(none, "utf8")), { parkedDirs: ["/c"] });
  fs.writeFileSync(file, "{ half");
  assert.throws(() => io.rememberParked("/d", file), /doesn't read as settings/);
  assert.equal(fs.readFileSync(file, "utf8"), "{ half");
});
