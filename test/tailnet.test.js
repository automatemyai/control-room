"use strict";
// Tailscale back on after a boot (src/lib/tailnet.js), the restarter's step (src/bin/restarter.js tailnetTick) with a
// fake Tailscale, and the self-check's row (src/lib/selfcheck.js tailnetCheck).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const TN = require("../src/lib/tailnet");
const B = require("../src/bin/restarter");
const SC = require("../src/lib/selfcheck");

const BOOT = 1797016307, T0 = BOOT * 1000 + 60000;
const status = (s) => JSON.stringify({ BackendState: s, Self: {} });

function fake(o = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tn-"));
  const calls = [], logs = [];
  let backend = o.backend === undefined ? "Stopped" : o.backend, clock = o.now || T0;
  const t = {
    on: o.on !== false, bin: o.bin === undefined ? "/x/tailscale" : o.bin, file: path.join(dir, TN.FILE), now: () => clock,
    boot: async () => (o.boot === undefined ? BOOT : o.boot), log: (l) => logs.push(...l),
    run: async (bin, args) => {
      calls.push(args.join(" "));
      if (args[0] === "status") { if (backend == null) throw new Error("no answer"); return status(backend); }
      if (args[0] === "up") { if (o.upFails) throw Object.assign(new Error("x"), { stderr: "backend error: nope\nmore" }); backend = "Running"; return ""; }
      return "";
    },
  };
  return { t, calls, logs, set: (s) => { backend = s; }, at: (ms) => { clock = ms; }, rec: () => JSON.parse(fs.readFileSync(t.file, "utf8")) };
}

test("backendOf reads the state, and nothing from junk", () => {
  assert.equal(TN.backendOf(status("Stopped")), "Stopped");
  assert.equal(TN.backendOf("not json"), null);
  assert.equal(TN.backendOf("{}"), null);
});

test("stopped and signed in after a boot: turned on once, logged, and never again this boot", async () => {
  const m = fake();
  const st = await B.tailnetTick(m.t);
  assert.deepEqual(m.calls, ["status --json", "up"]);
  assert.equal(st.done, true);
  assert.equal(m.rec().why, "turned on");
  assert.deepEqual(m.logs, ["Tailscale was off after the restart; turned on"]);
  // The user turns it off a minute later: theirs, left alone.
  m.set("Stopped"); m.at(T0 + 60000);
  assert.equal(await B.tailnetTick(m.t), null);
  assert.equal(m.calls.length, 2);
});

test("already on: nothing run but the read, nothing logged, done for this boot", async () => {
  const m = fake({ backend: "Running" });
  await B.tailnetTick(m.t);
  assert.deepEqual(m.calls, ["status --json"]);
  assert.deepEqual(m.logs, []);
  assert.equal(m.rec().why, "on");
  m.set("Stopped");
  await B.tailnetTick(m.t);
  assert.equal(m.calls.length, 1);
});

test("a new boot is looked at again", async () => {
  const m = fake({ backend: "Running" });
  await B.tailnetTick(m.t);
  const m2 = { ...m.t, boot: async () => BOOT + 5000, now: () => (BOOT + 5000) * 1000 + 30000 };
  m.set("Stopped");
  await B.tailnetTick(m2);
  assert.deepEqual(m.calls, ["status --json", "status --json", "up"]);
});

test("signed out: never turned on, said once", async () => {
  const m = fake({ backend: "NeedsLogin" });
  await B.tailnetTick(m.t);
  await B.tailnetTick(m.t);
  assert.deepEqual(m.calls, ["status --json"]);
  assert.equal(m.logs.length, 1);
  assert.match(m.logs[0], /signed out/);
});

test("no answer yet (not open): read again next tick, then turned on", async () => {
  const m = fake({ backend: null });
  await B.tailnetTick(m.t);
  assert.equal(m.rec().done, false);
  m.set("Stopped");
  await B.tailnetTick(m.t);
  assert.deepEqual(m.calls, ["status --json", "status --json", "up"]);
});

test("past the window after a boot, off is the user's choice: nothing read", async () => {
  const m = fake({ now: BOOT * 1000 + TN.WINDOW_MS });
  assert.equal(await B.tailnetTick(m.t), null);
  assert.deepEqual(m.calls, []);
});

test("no phone door, or no Tailscale on this Mac: nothing", async () => {
  for (const o of [{ on: false }, { bin: null }, { boot: null }]) {
    const m = fake(o);
    assert.equal(await B.tailnetTick(m.t), null);
    assert.equal(m.calls.filter((c) => c === "up").length, 0);
  }
});

test("an up that fails is tried three times, then given up for this boot", async () => {
  const m = fake({ upFails: true });
  for (let i = 0; i < 5; i++) await B.tailnetTick(m.t);
  assert.equal(m.calls.filter((c) => c === "up").length, TN.TRIES);
  assert.equal(m.rec().why, "failed");
  assert.match(m.logs[0], /would not turn on \(backend error: nope\); trying again/);
  assert.match(m.logs[m.logs.length - 1], /given up for this boot/);
});

test("ticks runs the Tailscale step before each tick, and a tick without it is unchanged", async () => {
  const m = fake();
  let n = 0;
  await B.ticks({ now: () => T0, sleep: async () => {}, tailnet: m.t }, async () => { n++; return { state: null }; });
  assert.equal(n, 1);
  assert.deepEqual(m.calls, ["status --json", "up"]);
  await B.ticks({ now: () => T0, sleep: async () => {} }, async () => ({ state: null }));
});

test("self-check row: left out with no phone door; pass on; fail off or signed out; unknown with no answer", () => {
  assert.equal(SC.tailnetCheck(null), null);
  const on = SC.tailnetCheck({ backend: "Running", rec: { why: "turned on" }, restarter: true });
  assert.equal(on.result, "pass");
  assert.match(JSON.stringify(on), /turned back on after this Mac's last restart/);
  assert.match(JSON.stringify(SC.tailnetCheck({ backend: "Running", rec: null, restarter: false })), /background restarter is off/);
  assert.equal(SC.tailnetCheck({ backend: "Stopped", rec: null, restarter: true }).result, "fail");
  assert.match(JSON.stringify(SC.tailnetCheck({ backend: "Stopped", rec: { why: "failed" }, restarter: true })), /would not turn on by itself/);
  assert.equal(SC.tailnetCheck({ backend: "NeedsLogin", rec: null }).result, "fail");
  assert.equal(SC.tailnetCheck({ backend: null, rec: null }).result, "unknown");
  assert.equal(SC.tailnetCheck({ backend: "Running" }).id, "tailnet");
});
