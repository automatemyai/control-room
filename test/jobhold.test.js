"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { holdJobs, jobsFor, runningIn } = require("../src/lib/jobhold");

const APP = "/Applications/Control Room.app";
const plist = (label, exec) => `<plist><dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key>
  <array><string>${exec}</string><string>${APP}/Contents/Resources/app/src/bin/restarter.js</string></array>
</dict></plist>`;

// A fake Mac: plists by file name, loaded labels with how many prints each stays "running", a clock that moves on sleep.
function fakeMac({ files, loaded = {}, failBootout = [] }) {
  const calls = [], logs = [];
  let t = 0;
  const left = { ...loaded };
  const deps = {
    agentsDir: "/LA", uid: 501,
    list: () => Object.keys(files),
    read: (p) => files[p.replace("/LA/", "")] || "",
    launchctl: (args) => {
      calls.push(args.join(" "));
      const label = (args[1] || "").split("/").pop();
      if (args[0] === "print") {
        if (!(label in left)) throw new Error("not loaded");
        const running = left[label] === Infinity || left[label]-- > 0;
        return `\tstate = ${running ? "running" : "not running"}\n`;
      }
      if (args[0] === "bootout" && failBootout.includes(label)) throw new Error("no");
      return "";
    },
    sleep: (ms) => { t += ms; }, now: () => t, log: (l) => logs.push(l), waitMs: 2000,
  };
  return { deps, calls, logs };
}

test("finds only jobs whose program is the app's own binary", () => {
  assert.deepEqual(jobsFor(APP, [
    plist("com.x.restarter", `${APP}/Contents/MacOS/Electron`),
    plist("com.x.other", "/usr/bin/true"),
    plist("com.x.lookalike", "/Applications/Control Room.app.old/Contents/MacOS/Electron"),
  ]), ["com.x.restarter"]);
});

test("reads launchctl's running state", () => {
  assert.equal(runningIn("\tstate = running\n"), true);
  assert.equal(runningIn("\tstate = not running\n"), false);
});

test("an idle loaded job is unloaded before the swap and loaded back after", () => {
  const { deps, calls } = fakeMac({ files: { "r.plist": plist("com.x.restarter", `${APP}/Contents/MacOS/Electron`) }, loaded: { "com.x.restarter": 0 } });
  const h = holdJobs(APP, deps);
  assert.deepEqual(h.held, ["com.x.restarter"]);
  assert.deepEqual(calls, ["print gui/501/com.x.restarter", "bootout gui/501/com.x.restarter"]);
  h.release();
  assert.equal(calls.at(-1), "bootstrap gui/501 /LA/r.plist");
});

test("a job mid-run is waited for, then held", () => {
  const { deps, calls } = fakeMac({ files: { "r.plist": plist("com.x.restarter", `${APP}/Contents/MacOS/Electron`) }, loaded: { "com.x.restarter": 2 } });
  const h = holdJobs(APP, deps);
  assert.deepEqual(h.held, ["com.x.restarter"]);
  assert.equal(calls.filter((c) => c.startsWith("print")).length, 3);
});

test("a job still running when the wait ends is never killed and left loaded", () => {
  const { deps, calls, logs } = fakeMac({ files: { "r.plist": plist("com.x.restarter", `${APP}/Contents/MacOS/Electron`) }, loaded: { "com.x.restarter": Infinity } });
  const h = holdJobs(APP, deps);
  assert.deepEqual(h.held, []);
  assert.ok(!calls.some((c) => c.startsWith("bootout")));
  assert.match(logs[0], /still running/);
  h.release();
  assert.ok(!calls.some((c) => c.startsWith("bootstrap")));
});

test("a job that is not loaded, or will not unload, is not loaded back", () => {
  const { deps, calls } = fakeMac({
    files: { "a.plist": plist("com.x.a", `${APP}/Contents/MacOS/Electron`), "b.plist": plist("com.x.b", `${APP}/Contents/MacOS/Electron`) },
    loaded: { "com.x.b": 0 }, failBootout: ["com.x.b"],
  });
  holdJobs(APP, deps).release();
  assert.ok(!calls.some((c) => c.startsWith("bootstrap")));
});

test("swapInstall releases the hold even when the swap fails", () => {
  const fs = require("fs"), os = require("os"), path = require("path");
  const { swapInstall } = require("../src/lib/swapinstall");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hold-"));
  const dest = path.join(dir, "Live.app");
  fs.mkdirSync(dest);
  const seen = [];
  const hold = (d) => { seen.push("hold " + path.basename(d)); return { release: () => seen.push("release") }; };
  assert.throws(() => swapInstall(path.join(dir, "none"), dest, () => { fs.mkdirSync(dest + ".installing"); fs.mkdirSync(dest + ".old"); fs.writeFileSync(dest + ".old/x", "busy"); }, () => {}, hold));
  assert.deepEqual(seen, ["hold Live.app", "release"]);
  swapInstall(dest, dest + "2", (a, b) => fs.cpSync(a, b, { recursive: true }), () => {}, hold);
  assert.deepEqual(seen, ["hold Live.app", "release"], "a first install (nothing at dest) holds nothing");
});
