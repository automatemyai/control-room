"use strict";
// lib/home.js (SPEC "The move: one helper finds the folders"): the app's two folders, each under its old name until the
// move leaves its mark in the new one. Plus the pin that keeps every caller going through it.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const H = require("../src/lib/home");
const DL = require("../src/lib/deeplink");
const { isMain } = require("../src/main/stalelock");

const ROOT = path.join(__dirname, "..");
const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), "cr-home-"));

test("crHome: the old folder until the new one carries the mark", () => {
  const home = scratch();
  assert.equal(H.crHome(home), path.join(home, ".control-room"), "nothing there yet");
  fs.mkdirSync(path.join(home, ".switchboard"));
  assert.equal(H.crHome(home), path.join(home, ".control-room"), "a folder of that name with no mark is someone else's");
  fs.writeFileSync(path.join(home, ".switchboard", "config.json"), "{}");
  assert.equal(H.crHome(home), path.join(home, ".control-room"), "a config file is not the mark");
  fs.writeFileSync(path.join(home, ".switchboard", H.MARK), "{}");
  assert.equal(H.crHome(home), path.join(home, ".switchboard"), "marked: this Mac has moved");
  assert.equal(H.crHome(home, () => { throw new Error("disk"); }), path.join(home, ".control-room"), "a read that fails is not a move");
});

test("crHome and crPath default to this user's home", () => {
  assert.equal(path.dirname(H.crHome()), os.homedir());
  assert.equal(H.crPath("events", "events.jsonl"), path.join(H.crHome(), "events", "events.jsonl"));
});

test("movedDataDir: null on an unmoved Mac, the marked new folder on a moved one", () => {
  const appData = scratch();
  assert.equal(H.movedDataDir(appData), null);
  fs.mkdirSync(path.join(appData, "Switchboard"));
  assert.equal(H.movedDataDir(appData), null, "another program's Switchboard folder is never taken");
  fs.writeFileSync(path.join(appData, "Switchboard", H.MARK), "{}");
  assert.equal(H.movedDataDir(appData), path.join(appData, "Switchboard"));
  assert.equal(H.movedDataDir(""), null);
  assert.equal(H.movedDataDir(undefined), null);
});

test("both link schemes are read as one", () => {
  const KEYS = ["C"];
  assert.deepEqual(H.SCHEMES, ["controlroom", "switchboard"]);
  for (const s of H.SCHEMES) {
    assert.deepEqual(DL.fromUrl(`${s}://inbox`, KEYS), { kind: "inbox" }, s);
    assert.deepEqual(DL.fromUrl(`${s.toUpperCase()}://lane/C`, KEYS), { kind: "lane", key: "C" }, s);
    assert.equal(DL.urlInArgv(["/x/app", "--flag", `${s}://inbox`]), `${s}://inbox`, s);
    assert.equal(isMain(`/x/app ${s}://inbox`, "/x/app"), true, s);
  }
  assert.equal(DL.fromUrl("switchboards://inbox", KEYS), null);
  assert.equal(DL.fromUrl("myswitchboard://inbox", KEYS), null);
  const build = fs.readFileSync(path.join(ROOT, "scripts", "build-app.mjs"), "utf8");
  assert.match(build, /CFBundleURLSchemes: \["controlroom", "switchboard"\]/, "the built app claims both");
});

// The pin: code builds a path under the home folder only through crHome. A new hand-spelled one fails here.
// Allowed: the helper itself; the readiness check, which names the OLD folder on purpose; the file guard, which blocks
// both names; a made-up path in the dev snapshot's sample data. Words on a screen and commands run on ANOTHER Mac may
// still say ~/.control-room (the move leaves a link under that name), so only quoted path parts are held.
test("no caller spells the home folder by hand", () => {
  const ALLOWED = new Set(["src/lib/home.js", "hooks/cr-move.mjs", "src/lib/fileallow.js", "src/main/snapshot-files.js"]);
  let out = "";
  try { out = execFileSync("git", ["grep", "-n", "-E", "\"\\.(control-room|switchboard)\"", "--", "hooks", "src", "scripts", ":!*.md", ":!*test*"], { cwd: ROOT, encoding: "utf8" }); } catch (e) { if (e.status !== 1) throw e; }
  const bad = out.split("\n").filter(Boolean).filter((l) => !ALLOWED.has(l.split(":")[0]));
  assert.deepEqual(bad, []);
});

test("the helper app (Swift) follows the same mark", () => {
  const swift = fs.readFileSync(path.join(ROOT, "linkrouter", "main.swift"), "utf8");
  assert.ok(swift.includes(`"${H.MARK}"`), "same mark file");
  assert.ok(swift.includes(`"${H.NEW_HOME}"`) && swift.includes(`"${H.OLD_HOME}"`), "same two folder names");
  assert.equal((swift.match(/appendingPathComponent\("\.control-room/g) || []).length, 1, "the old name is spelled once, in crHome");
});

test("the file guard blocks the home folder under both names", () => {
  const { fileRule } = require("../src/lib/fileallow");
  const home = "/Users/jane";
  for (const dir of [H.OLD_HOME, H.NEW_HOME]) {
    assert.deepEqual(fileRule(`${home}/${dir}/config.json`, { home }), { ok: false, reason: "blocked" }, dir);
    assert.deepEqual(fileRule(`${home}/${dir}/uploads/2026-12-01/a.png`, { home }), { ok: true }, dir + " uploads");
  }
});
