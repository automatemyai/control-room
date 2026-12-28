"use strict";
// lib/rehearsal.js (SPEC "The move: the switch" › Rehearsal): one switch keeps a scratch copy of the app off the
// port, tmux servers, link schemes and launchd jobs it would share with the real app. Plus the pins that keep each
// shared thing going through it.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const R = require("../src/lib/rehearsal");
const M = require("../src/lib/move");

const ROOT = path.join(__dirname, "..");
const HOME = "/tmp/cr-reh/home", REAL = "/Users/someone";
const env = (over = {}) => ({ CR_REHEARSAL: "one", HOME, CFFIXED_USER_HOME: HOME, CR_PORT: "4790", ...over });
const read = (over, home = HOME, realHome = REAL) => R.read({ env: env(over), home, realHome });

test("no switch: the app as it always was", () => {
  assert.deepEqual(R.read({ env: {}, home: REAL, realHome: REAL }), { on: false });
  assert.deepEqual(R.read({ env: { CR_REHEARSAL: "", CR_PORT: "4790" }, home: REAL, realHome: REAL }), { on: false });
  assert.equal(R.portOr(4180, { env: { CR_PORT: "4790" }, home: REAL, realHome: REAL }), 4180, "CR_PORT alone moves nothing");
});

test("on: its own port and tmux folder, and what an app opened from here must get", () => {
  const r = read({ CR_INSTALL_TO: HOME + "/Applications" });
  assert.equal(r.on, true);
  assert.equal(r.port, 4790);
  assert.equal(r.tmuxDir, HOME + "/tmux");
  assert.deepEqual(r.carry, [`HOME=${HOME}`, `CFFIXED_USER_HOME=${HOME}`, "CR_REHEARSAL=one", "CR_PORT=4790", `TMUX_TMPDIR=${HOME}/tmux`, `CR_INSTALL_TO=${HOME}/Applications`]);
  assert.ok(r.carry.every(R.carryOk));
  assert.equal(R.portOr(4180, { env: env(), home: HOME, realHome: REAL }), 4790);
});

test("refused unless the home is a scratch one and every part is the rehearsal's own", () => {
  const no = (r, re) => { assert.equal(r.on, false); assert.match(r.refused, re); };
  no(read({}, REAL, REAL), /real one/);
  no(R.read({ env: env({ HOME: "/Users", CFFIXED_USER_HOME: "/Users" }), home: "/Users", realHome: REAL }), /real one/);
  no(read({ CFFIXED_USER_HOME: undefined }), /both name/);
  no(read({ HOME: REAL }), /both name/);
  no(read({ CR_REHEARSAL: "Two words" }), /plain word/);
  for (const p of [undefined, "", "80", "4180", "4181", "70000", "47x0"]) no(read({ CR_PORT: p }), /CR_PORT/);
  no(read({ TMUX_TMPDIR: "/tmp" }), /TMUX_TMPDIR/);
  no(read({ CR_INSTALL_TO: "/Applications" }), /CR_INSTALL_TO/);
  const long = "/tmp/" + "x".repeat(R.MAX_HOME);
  no(R.read({ env: env({ HOME: long, CFFIXED_USER_HOME: long }), home: long, realHome: REAL }), /too long/);
  no(R.read({ env: env({ HOME: "/tmp/a/../b", CFFIXED_USER_HOME: "/tmp/a/../b" }), home: "/tmp/a/../b", realHome: REAL }), /whole path/);
  assert.equal(R.portOr(4180, { env: env({ CR_PORT: "4180" }), home: HOME, realHome: REAL }), 4180);
});

test("the move's shell hands the switch on to each app it opens, and runs nothing from a pair that is not whole", () => {
  const t = { v: 1, state: "going", from: "/tmp/cr-reh/home/Applications/Control Room.app", to: "/tmp/cr-reh/home/Applications/Switchboard.app", fromExec: "/x", at: 1, pid: 4242, uid: 501, port: 4790, paused: [], hidden: false };
  const where = { home: HOME, appData: HOME + "/Library/Application Support" };
  const carry = read().carry, s = M.shellScript(t, { ...where, openEnv: carry });
  const flags = carry.map((v) => `--env '${v}' `).join("");
  assert.ok(s.includes(`/usr/bin/open ${flags}'${t.to}'`), "the new app");
  assert.ok(s.endsWith(`/usr/bin/open ${flags}'${t.from}'`), "the old app, put back");
  assert.ok(s.includes("http://127.0.0.1:4790/"), "the rehearsal's own port is the one asked");
  assert.equal(M.shellScript(t, where), M.shellScript(t, { ...where, openEnv: [] }), "no rehearsal: the script as before");
  assert.ok(!M.shellScript(t, where).includes("--env"));
  for (const bad of [["HOME"], ["a=b"], ["X=a\nb"], [7], "HOME=/x"]) assert.equal(M.shellScript(t, { ...where, openEnv: bad }), "");
  assert.ok(M.shellScript(t, { ...where, openEnv: ["CR_INSTALL_TO=/tmp/it's"] }).includes(`--env 'CR_INSTALL_TO=/tmp/it'\\''s' `), "quoted for the shell");
});

test("tmux keeps every socket in TMUX_TMPDIR: the default one and a -L one", { skip: !fs.existsSync("/opt/homebrew/bin/tmux") && !fs.existsSync("/usr/local/bin/tmux") }, () => {
  const tmux = fs.existsSync("/opt/homebrew/bin/tmux") ? "/opt/homebrew/bin/tmux" : "/usr/local/bin/tmux";
  const dir = fs.mkdtempSync("/tmp/cr-reh-");
  const e = { ...process.env, TMUX_TMPDIR: dir }; delete e.TMUX; delete e.TMUX_PANE;
  const run = (args) => execFileSync(tmux, args, { env: e, stdio: "ignore", timeout: 10000 });
  try {
    run(["new-session", "-d", "-s", "a", "sleep 30"]);
    run(["-L", "crrun", "new-session", "-d", "-s", "b", "sleep 30"]);
    assert.deepEqual(fs.readdirSync(path.join(dir, `tmux-${process.getuid()}`)).sort(), ["crrun", "default"]);
  } finally {
    for (const a of [["kill-server"], ["-L", "crrun", "kill-server"]]) { try { run(a); } catch { /* never started */ } }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("pins: each thing a scratch copy would share goes through the switch", () => {
  const src = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
  const main = src("src/main/main.js");
  assert.ok(main.indexOf('require("../lib/rehearsal").read()') < main.indexOf('require("./move").firstStart('), "read before anything touches a folder");
  assert.match(main, /if \(REHEARSAL\.refused\) \{[^\n]*process\.exit\(1\)/);
  assert.match(main, /process\.env\.TMUX_TMPDIR = REHEARSAL\.tmuxDir/);
  assert.match(main, /if \(!REHEARSAL\.on\) for \(const scheme of SCHEMES\)/);
  assert.equal(main.split("setAsDefaultProtocolClient(").length - 1, 1, "one place registers the schemes");
  // launchctl: every call in main is the jobs' runner or one of the two guarded kicks.
  assert.equal(main.split('"/bin/launchctl"').length - 1, 2);
  assert.match(main, /if \(!job \|\| REHEARSAL\.on\) return;/);
  assert.match(main, /if \(!restarterJob \|\| REHEARSAL\.on\) return;/);
  assert.match(main, /const jobRun = \(bin, args\) => \(REHEARSAL\.on \? Promise\.reject/);
  assert.equal(main.split("run: jobRun,").length - 1, 2, "the restarter's job and the login jobs");
  assert.match(main, /hold: \(bundle\) => \(REHEARSAL\.on \? \{ held: \[\], jobs: \[\], release\(\) \{\} \}/);
  assert.match(main, /openEnv: REHEARSAL\.on \? REHEARSAL\.carry : \[\]/);
  assert.match(src("src/main/phone/server.js"), /const PORT = require\("\.\.\/\.\.\/lib\/rehearsal"\)\.portOr\(4180\)/);
  assert.match(src("src/bin/restarter.js"), /const CR_PORT = require\("\.\.\/lib\/rehearsal"\)\.portOr\(4180\)/);
  assert.match(src("src/main/move.js"), /openEnv: d\.openEnv \|\| \[\]/);
});

test("a rehearsal build: its own folder, a throwaway id, no config, and no link schemes in the plist", () => {
  const build = fs.readFileSync(path.join(ROOT, "scripts/build-app.mjs"), "utf8");
  assert.match(build, /const out = REH \? path\.join\(REH, ID\.app\) : path\.join\(root, "dist", ID\.app\)/);
  assert.match(build, /const idPrefix = REH \? REH_PREFIX : AppId\.appIdPrefix\(cfg\)/);
  assert.match(build, /if \(!process\.argv\.includes\("--release"\) && !REH\) try \{ cfg = /, "no config is read");
  assert.match(build, /if \(!REH\) run\("plutil", \["-replace", "CFBundleURLTypes"/);
  assert.match(build, /p\.startsWith\("\/Applications"\) \|\| process\.argv\.includes\("--release"\) \|\| !process\.argv\.includes\("--no-install"\)\) throw/);
  const bad = (args) => { try { execFileSync(process.execPath, [path.join(__dirname, "..", "scripts", "build-app.mjs"), ...args], { stdio: "ignore", timeout: 20000 }); return false; } catch { return true; } };
  assert.ok(bad(["--rehearsal-out", "/Applications/x", "--no-install"]), "never into Applications");
  assert.ok(bad(["--rehearsal-out", "relative", "--no-install"]), "a whole path only");
});
