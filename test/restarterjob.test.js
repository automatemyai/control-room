"use strict";
// The background restarter's launchd job (src/main/restarterjob.js), with fake files and launchctl.

const test = require("node:test");
const assert = require("node:assert/strict");
const { createRestarterJob } = require("../src/main/restarterjob");

function fakes({ loaded = false, bootstrapFails = false } = {}) {
  const files = new Map(), calls = [];
  let isLoaded = loaded;
  const d = {
    home: "/home/u", appDir: "/Applications/Control Room.app/Contents/Resources/app", execPath: "/Applications/Control Room.app/Contents/MacOS/Control Room",
    cfg: { appIdPrefix: "com.example" }, uid: 501,
    run: async (bin, args) => {
      calls.push(args.join(" "));
      if (args[0] === "print") { if (!isLoaded) throw new Error("not found"); return ""; }
      if (args[0] === "bootout") { const was = isLoaded; isLoaded = false; if (!was) throw new Error("no such job"); return ""; }
      if (args[0] === "bootstrap") { if (bootstrapFails) throw new Error("Bootstrap failed: 5: Input/output error"); isLoaded = true; return ""; }
      return "";
    },
    files: {
      read: (p) => { if (!files.has(p)) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" }); return files.get(p); },
      write: (p, t) => files.set(p, t), mkdir: () => {},
      unlink: (p) => { if (!files.delete(p)) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" }); },
    },
  };
  return { d, files, calls, loaded: () => isLoaded };
}

test("on: writes the plist under the app id and bootstraps it; again is a no-op", async () => {
  const f = fakes(), job = createRestarterJob(f.d);
  assert.equal(job.label, "com.example.restarter");
  assert.equal(job.plist, "/home/u/Library/LaunchAgents/com.example.restarter.plist");
  assert.deepEqual(await job.on(), { ok: true });
  const text = f.files.get(job.plist);
  assert.match(text, /<string>\/Applications\/Control Room.app\/Contents\/MacOS\/Control Room<\/string>/);
  assert.match(text, /src\/bin\/restarter.js<\/string>/);
  assert.ok(f.calls.includes("bootstrap gui/501 /home/u/Library/LaunchAgents/com.example.restarter.plist"));
  assert.ok(f.loaded());
  f.calls.length = 0;
  assert.deepEqual(await job.on(), { ok: true });
  assert.deepEqual(f.calls, ["print gui/501/com.example.restarter"]);
});

test("on: a changed app path rewrites the plist and reloads it", async () => {
  const f = fakes(), job = createRestarterJob(f.d);
  await job.on();
  f.d.execPath = "/Applications/Other.app/Contents/MacOS/Control Room";
  f.calls.length = 0;
  assert.deepEqual(await job.on(), { ok: true });
  assert.deepEqual(f.calls, ["bootout gui/501/com.example.restarter", "bootstrap gui/501 /home/u/Library/LaunchAgents/com.example.restarter.plist"]);
  assert.match(f.files.get(job.plist), /Other.app/);
});

test("on: refused from a disk image or a translocated copy", async () => {
  const f = fakes();
  f.d.appDir = "/Volumes/Control Room/Control Room.app/Contents/Resources/app";
  const r = await createRestarterJob(f.d).on();
  assert.equal(r.ok, false);
  assert.equal(f.files.size, 0);
});

test("on: a failed bootstrap is reported", async () => {
  const f = fakes({ bootstrapFails: true });
  const r = await createRestarterJob(f.d).on();
  assert.equal(r.ok, false);
  assert.match(r.error, /didn't start/);
});

test("off: unloads and removes; reconcile(false) touches nothing when none is installed", async () => {
  const f = fakes(), job = createRestarterJob(f.d);
  await job.on();
  assert.deepEqual(await job.off(), { ok: true });
  assert.equal(f.files.size, 0);
  assert.equal(f.loaded(), false);
  f.calls.length = 0;
  assert.deepEqual(await job.reconcile(false), { ok: true });
  assert.deepEqual(f.calls, []);
  assert.deepEqual(await job.reconcile(true), { ok: true });
  assert.ok(f.loaded());
});

test("no prefix: the label is local.restarter", () => {
  const f = fakes();
  f.d.cfg = {};
  assert.equal(createRestarterJob(f.d).label, "local.restarter");
});
