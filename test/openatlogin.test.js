"use strict";
// Settings › Quit and restart › Open at login (SPEC "Quit and restart"): the login job under its own name, with a
// fake launchd, and the wiring read from the source.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { createLoginJob } = require("../src/main/loginjob");

const read = (f) => fs.readFileSync(path.join(__dirname, "../src", f), "utf8");

function fakeLaunchd({ bootstrapFails = false } = {}) {
  const disk = new Map(), ran = [], loaded = new Set();
  const d = { home: "/home/sam", appDir: "/Applications/Control Room.app/Contents/Resources/app", cfg: { appIdPrefix: "com.example" }, uid: 501, name: "login", flags: ["-g"],
    run: async (bin, args) => {
      ran.push(args.join(" "));
      if (args[0] === "print") { if (!loaded.has(args[1])) throw new Error("not loaded"); return ""; }
      if (args[0] === "bootstrap") { if (bootstrapFails) throw new Error("Bootstrap failed: 5: Input/output error\nmore"); loaded.add("gui/501/com.example.login"); return ""; }
      if (args[0] === "bootout") { if (!loaded.delete(args.at(-1))) throw new Error("none"); return ""; }
      return "";
    },
    files: { read: (p) => { if (!disk.has(p)) { const e = new Error("none"); e.code = "ENOENT"; throw e; } return disk.get(p); }, write: (p, t) => disk.set(p, t),
      unlink: (p) => { if (!disk.delete(p)) { const e = new Error("none"); e.code = "ENOENT"; throw e; } }, mkdir() {} } };
  return { d, disk, ran, loaded };
}

test("the job: its own label, opened behind what is in front and never hidden, once at login", async () => {
  const f = fakeLaunchd(), job = createLoginJob(f.d);
  assert.equal(job.label, "com.example.login");
  assert.equal(job.plist, "/home/sam/Library/LaunchAgents/com.example.login.plist");
  assert.deepEqual(await job.reconcile(false), { ok: true });
  assert.equal(f.ran.length, 0, "never chosen and no job: nothing run");
  assert.deepEqual(await job.on(), { ok: true });
  const text = f.disk.get(job.plist);
  assert.match(text, /<string>\/usr\/bin\/open<\/string><string>-g<\/string><string>-a<\/string><string>\/Applications\/Control Room\.app<\/string>/);
  assert.ok(!text.includes("<string>-j</string>"), "a Mac with a window opens its window");
  assert.match(text, /<key>RunAtLoad<\/key><true\/>/);
  assert.ok(!/KeepAlive|StartInterval/.test(text));
  assert.ok(f.loaded.has("gui/501/com.example.login"));
  const n = f.ran.length;
  assert.deepEqual(await job.reconcile(true), { ok: true });
  assert.deepEqual(f.ran.slice(n), ["print gui/501/com.example.login"], "unchanged and loaded: nothing rewritten");
  assert.deepEqual(await job.off(), { ok: true });
  assert.equal(f.disk.size, 0);
  assert.equal(f.loaded.size, 0);
});

test("the job: a Turn on that cannot take says why", async () => {
  const src = createLoginJob({ ...fakeLaunchd().d, appDir: "/home/sam/src/control-room" });
  assert.deepEqual(await src.on(), { ok: false, error: "not installed in Applications" });
  const r = await createLoginJob(fakeLaunchd({ bootstrapFails: true }).d).on();
  assert.equal(r.ok, false);
  assert.equal(r.error, "macOS didn't take the login job (Bootstrap failed: 5: Input/output error)");
});

test("the no-window Mac's job is unchanged: its own label, hidden", async () => {
  const f = fakeLaunchd(), job = createLoginJob({ ...f.d, name: undefined, flags: undefined });
  assert.equal(job.label, "com.example.device");
  f.d.run = async (bin, args) => { if (args[0] === "print") throw new Error("not loaded"); return ""; };
  await createLoginJob({ ...f.d, name: undefined, flags: undefined }).on();
  assert.match(f.disk.get(job.plist), /<string>-g<\/string><string>-j<\/string><string>-a<\/string>/);
});

test("main: an app setting, off until chosen, followed at every start; a failed Turn on flips it back", () => {
  const main = read("main/main.js");
  assert.match(main, /openAtLogin: \[true, false\],/);
  assert.match(main, /if \(!DEVICE_ONLY\) \{\s*openLoginJob = require\("\.\/loginjob"\)\.createLoginJob\(\{ \.\.\.loginDeps, name: "login", flags: \["-g"\] \}\);\s*openLoginJob\.reconcile\(\(store\.get\("settings"\) \|\| \{\}\)\.openAtLogin === true\)/);
  assert.match(main, /if \(!devSnapshot\.snapshotMode\(\)\) \{[^\n]*\n\s*const loginDeps = /, "the dev snapshot never touches launchd");
  assert.match(main, /if \(name === "openAtLogin"\) setOpenAtLogin\(value\);/);
  assert.match(main, /if \(!r\.ok && value === true\) \{ store\.set\("settings", \{ \.\.\.\(store\.get\("settings"\) \|\| \{\}\), openAtLogin: false \}\); loginError = /);
  assert.match(main, /restarterError, loginError, /, "the state carries why");
  assert.ok(!/PHONE_SETTINGS = \[[^\]]*openAtLogin/.test(read("main/phone/routes.js")), "never the phone's to set");
});

test("the page: one switch, first on Quit and restart, the Mac only", () => {
  const menu = read("renderer/settings-menu.js");
  assert.match(menu, /smCard\("", smToggle\("data-open-login", "Open at login", settings\.openAtLogin === true\)/);
  assert.match(menu, /const closed = smLoginCard\(\) \+ group\(CRSettings\.closeGroup\(\)/);
  assert.match(menu, /id: "lanepower"[\s\S]*?if \(window\.CR_PHONE \|\| typeof lanesRestart === "undefined"\) return "";/);
  assert.match(menu, /window\.cr\.setSetting\("openAtLogin", on\);\s*smSetToggle\(lg, on\);/);
  assert.match(read("renderer/app.js"), /smNotifyTake\(s\); smLoginTake\(s\);/);
});
