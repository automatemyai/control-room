"use strict";
// The app's two identities (SPEC "The move: two builds"): the one table, the pin an old app holds the new one to, the
// new app's start with no move under way, and the build files' own lines. Scratch folders and fakes only: no app is
// built, opened or signed here.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const H = require("../src/lib/home");
const M = require("../src/lib/move");
const I = require("../src/lib/identity");
const { firstStart, verifyNew } = require("../src/main/move");

const ROOT = path.join(__dirname, "..");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");
const NOW = 1800000000000;

function scratch() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cr-identity-")));
  const home = path.join(root, "home"), appData = path.join(home, "Library", "Application Support");
  fs.mkdirSync(appData, { recursive: true });
  return { root, home, appData, newHome: path.join(home, H.NEW_HOME), newData: path.join(appData, H.NEW_DATA),
    oldHome: path.join(home, H.OLD_HOME), oldData: path.join(appData, H.OLD_DATA),
    appDir: (name) => path.join(root, "Applications", name, "Contents", "Resources", "app") };
}

test("two identities: name, id and certificate differ; the move's own name for the new app is the table's", () => {
  assert.deepEqual([I.OLD.app, I.OLD.id, I.OLD.cert], ["Control Room.app", "controlroom", "Control Room Local"]);
  assert.deepEqual([I.NEW.app, I.NEW.id, I.NEW.cert], ["Switchboard.app", "switchboard", "Switchboard Local"]);
  assert.equal(M.NEW_APP, I.NEW.app);
  assert.equal(I.NEW.name, H.NEW_DATA, "the new settings folder carries the new app's name");
  assert.ok(I.isLeaf(I.NEW_LEAF));
});

test("pick: --identity new or old; none is the old one; anything else stops the build", () => {
  assert.equal(I.pick(["node", "build-app.mjs"]), I.OLD);
  assert.equal(I.pick(["x", "--identity", "old"]), I.OLD);
  assert.equal(I.pick(["x", "--release", "--identity", "new"]), I.NEW);
  assert.throws(() => I.pick(["x", "--identity"]), /old or new/);
  assert.throws(() => I.pick(["x", "--identity", "New"]), /old or new/);
});

test("ofBundle: only a folder named Switchboard.app is the new identity", () => {
  assert.equal(I.ofBundle("/Applications/Switchboard.app"), I.NEW);
  assert.equal(I.ofBundle("/x/Switchboard.app/"), I.NEW);
  for (const b of ["/Applications/Control Room.app", "/Applications/My Switchboard.app", "/Applications/Switchboard.app.old", "", null]) assert.equal(I.ofBundle(b), I.OLD, String(b));
});

test("movedId keeps the prefix; requirement is empty unless both parts read whole", () => {
  assert.equal(I.movedId("local.controlroom"), "local.switchboard");
  assert.equal(I.movedId("org.example.team.controlroom"), "org.example.team.switchboard");
  for (const bad of ["controlroom", ".controlroom", "local.switchboard", "local.controlroom.link", "", null, 'a".controlroom']) assert.equal(I.movedId(bad), "", String(bad));
  assert.equal(I.requirement("local.switchboard", I.NEW_LEAF), `identifier "local.switchboard" and certificate leaf = H"${I.NEW_LEAF}"`);
  for (const [id, leaf] of [["", I.NEW_LEAF], ["local.switchboard", ""], ["local.switchboard", I.NEW_LEAF.toUpperCase()], ["local.switchboard", I.NEW_LEAF.slice(1)], ['x" or anchor apple', I.NEW_LEAF]]) assert.equal(I.requirement(id, leaf), "");
});

test("verifyNew: the same prefix's new id and the named certificate, or the reason", () => {
  const calls = [], codesign = (args) => { calls.push(args); };
  const base = { ownId: "local.controlroom", newId: "local.switchboard", leaf: I.NEW_LEAF, release: true, newApp: "/a/Switchboard.app", codesign };
  verifyNew(base);
  assert.deepEqual(calls, [["--verify", "--deep", "--strict", `-R=identifier "local.switchboard" and certificate leaf = H"${I.NEW_LEAF}"`, "/a/Switchboard.app"]]);
  for (const newId of ["local.controlroom", "other.switchboard", "local.switchboard.x", ""]) assert.throws(() => verifyNew({ ...base, newId }), /not Switchboard/);
  assert.throws(() => verifyNew({ ...base, ownId: "local.switchboard" }), /not Switchboard/, "a new app never moves again");
  assert.throws(() => verifyNew({ ...base, leaf: "" }), /does not know Switchboard's certificate/, "a release with no pin moves nowhere");
  assert.throws(() => verifyNew({ ...base, leaf: undefined }), /does not know/);
  assert.throws(() => verifyNew({ ...base, codesign: () => { throw new Error("x"); } }), /not signed by Switchboard's certificate/);
  // A Mac that built for itself and holds no such certificate: the signature must still be whole.
  calls.length = 0;
  verifyNew({ ...base, leaf: "", release: false });
  assert.deepEqual(calls, [["--verify", "--deep", "--strict", "/a/Switchboard.app"]]);
  assert.throws(() => verifyNew({ ...base, leaf: "", release: false, codesign: () => { throw new Error("x"); } }), /signature does not check out/);
});

test("freshStart: a Mac that never had the old app gets both folders, marked; lib/home then answers with them", () => {
  const s = scratch();
  assert.equal(H.crHome(s.home), s.oldHome);
  assert.equal(M.freshStart({ home: s.home, appData: s.appData, version: "1.2.3", now: () => NOW }), "fresh");
  assert.equal(H.crHome(s.home), s.newHome);
  assert.equal(H.movedDataDir(s.appData), s.newData);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(s.newHome, H.MARK), "utf8")), { from: "", at: NOW, version: "1.2.3" });
  assert.equal(fs.statSync(s.newHome).mode & 0o777, 0o700);
  assert.equal(M.freshStart({ home: s.home, appData: s.appData }), "moved", "the second start changes nothing");
});

test("freshStart: the old app's folders, unmarked, are never run over; another program's folder is set aside", () => {
  for (const which of ["oldHome", "oldData"]) {
    const s = scratch();
    fs.mkdirSync(s[which], { recursive: true });
    assert.equal(M.freshStart({ home: s.home, appData: s.appData }), "unmoved", which);
    assert.ok(!fs.existsSync(s.newHome) && !fs.existsSync(s.newData), "nothing was made");
  }
  const s = scratch();
  fs.mkdirSync(s.newData);
  fs.writeFileSync(path.join(s.newData, "theirs.txt"), "another program");
  assert.equal(M.freshStart({ home: s.home, appData: s.appData, now: () => NOW }), "fresh");
  assert.equal(fs.readFileSync(path.join(`${s.newData}.before-move-${NOW}`, "theirs.txt"), "utf8"), "another program");
  assert.deepEqual(fs.readdirSync(s.newData), [H.MARK]);
});

test("a moved Mac (the old name is a link, the new folder marked) reads as moved", () => {
  const s = scratch();
  M.freshStart({ home: s.home, appData: s.appData });
  fs.symlinkSync(H.NEW_HOME, s.oldHome);
  fs.mkdirSync(s.oldData);
  assert.equal(M.freshStart({ home: s.home, appData: s.appData }), "moved");
});

test("firstStart, the new identity with no move: fresh sets up; unmoved says why once and quits with 0; the old identity is not asked", () => {
  const s = scratch(), exits = [], said = [];
  const run = (name, over = {}) => firstStart({ home: s.home, appData: s.appData, appDir: s.appDir(name), version: "1", exit: (c) => exits.push(c), refuse: (w) => said.push(w),
    take: () => ({ ok: true, took: false }), ...over });
  assert.deepEqual(run("Control Room.app", { fresh: () => { throw new Error("never asked"); } }), { ok: true, took: false });
  assert.deepEqual(run("Switchboard.app", { take: () => ({ ok: true, took: true }), fresh: () => { throw new Error("never asked"); } }), { ok: true, took: true }, "a move just taken in needs nothing more");
  assert.deepEqual(run("Switchboard.app"), { ok: true, took: false, fresh: "fresh" });
  assert.ok(fs.existsSync(path.join(s.newHome, H.MARK)));
  assert.deepEqual([exits, said], [[], []]);
  const u = scratch();
  fs.mkdirSync(u.oldHome);
  firstStart({ home: u.home, appData: u.appData, appDir: u.appDir("Switchboard.app"), exit: (c) => exits.push(c), refuse: (w) => said.push(w), take: () => ({ ok: true, took: false }) });
  assert.deepEqual(exits, [0]);
  assert.deepEqual(said, [M.UNMOVED]);
  assert.match(M.UNMOVED, /Open Control Room/, "the refusal names its one fix");
  // Folders that cannot be made, or a dialog that throws: it still does not run.
  exits.length = 0;
  run("Switchboard.app", { fresh: () => { throw new Error("EACCES"); }, refuse: () => { throw new Error("no display"); } });
  assert.deepEqual(exits, [0]);
  // A take-in that failed exits 1 and never reaches the fresh start.
  exits.length = 0;
  run("Switchboard.app", { take: () => ({ ok: false, error: "x" }), fresh: () => { throw new Error("never asked"); } });
  assert.deepEqual(exits, [1]);
});

test("the build files: one table decides the name, id and certificate; the new identity is never installed by the build", () => {
  const build = read("scripts", "build-app.mjs");
  assert.match(build, /const ID = Identity\.pick\(process\.argv\)/);
  assert.match(build, /path\.join\(root, "dist", ID\.app\)/);
  assert.match(build, /\["CFBundleIdentifier", `\$\{idPrefix\}\.\$\{ID\.id\}`\]/);
  assert.match(build, /"find-certificate", "-c", ID\.cert\]/);
  assert.match(build, /if \(ID\.key === "new" && !process\.argv\.includes\("--no-install"\)\) throw/);
  assert.match(build, /if \(ID\.key === "old"\) stamp\.move = \{ leaf: process\.argv\.includes\("--release"\) \? Identity\.NEW_LEAF : certLeaf\(Identity\.NEW\.cert\) \}/);
  assert.ok(build.indexOf("stamp.move =") < build.indexOf('"app/build.json"), JSON.stringify(stamp)'), "named before the stamp is written");
  assert.doesNotMatch(build.replace(/^\s*\/\/.*$/gm, ""), /Control Room/, "no name spelled by hand outside comments");
  const rel = read("scripts", "release.mjs");
  assert.match(rel, /"--no-install", "--release", "--identity", ID\.key\]/);
  assert.match(rel, /leaf !== Identity\.NEW_LEAF/, "an old image that does not name the new certificate is not released");
  assert.match(rel, /Identity\.requirement\(Identity\.movedId\(`local\.\$\{Identity\.OLD\.id\}`\), Identity\.NEW_LEAF\)/, "a new image must be what an old app accepts");
  assert.match(rel, /ID\.key === "new" && adhoc/);
  assert.doesNotMatch(read("build", "dmg", "settings.py").replace(/^#.*$/gm, ""), /Control Room|Switchboard/);
  assert.match(read("src", "main", "release.js"), /const appName = ofBundle\(bundle\)\.app, app = path\.join\(mount, appName\)/, "each identity updates only to its own name");
  assert.match(read("src", "main", "main.js"), /require\("\.\/move"\)\.verifyNew\(\{ ownId: bundleId\(/);
});

test("install.sh: an unknown word stops; Switchboard is refused beside a Control Room that has not moved (nothing downloaded)", () => {
  const sh = path.join(ROOT, "install.sh");
  const run = (args, env = {}) => { try { return { code: 0, out: execFileSync("/bin/bash", [sh, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { PATH: "/usr/bin:/bin:/usr/sbin", CR_RELEASE_FEED: "http://not-https.invalid/", ...env } }) }; } catch (e) { return { code: e.status, out: String(e.stderr) }; } };
  assert.deepEqual(run(["nope"]), { code: 1, out: "Unknown choice: nope (leave it off, or no-window, or switchboard).\n" });
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cr-install-")));
  // The feed above is not https, so a run that got past the refusal would stop there, before any download.
  assert.match(run(["switchboard"], { CR_INSTALL_TO: dir }).out, /^The release feed must be an https link\.\n$/, "no Control Room here: it goes on");
  fs.mkdirSync(path.join(dir, "Control Room.app"));
  const r = run(["switchboard", "no-window"], { CR_INSTALL_TO: dir });
  assert.equal(r.code, 1);
  assert.match(r.out, /^This Mac already has Control Room\. It becomes Switchboard from inside that app, keeping its settings\. Nothing was installed\.\n$/);
  assert.match(run([], { CR_INSTALL_TO: dir }).out, /^The release feed must be an https link\.\n$/, "the old name is not refused by it");
  // After the move the old name is only a link: Switchboard's own install is not refused.
  fs.rmdirSync(path.join(dir, "Control Room.app"));
  fs.symlinkSync("Switchboard.app", path.join(dir, "Control Room.app"));
  assert.match(run(["switchboard"], { CR_INSTALL_TO: dir }).out, /^The release feed must be an https link\.\n$/);
  const text = fs.readFileSync(sh, "utf8");
  assert.match(text, /releases\/latest\}"\n/);
  assert.match(text, /automatemyai\/\$REPO\/releases\/latest/);
});
