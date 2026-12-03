"use strict";
// The one formatter set on the Mac's clock (src/lib/central.js), and that every door loads it before the files that read it.
// The suite runs with TZ=America/Chicago (package.json), so every date pinned in a test holds on any Mac; the last tests
// here start node in other zones.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const C = require("../src/lib/central.js");

const sp = (s) => s.replace(/[  ]/g, " ");

test("central: time, weekday, month-day in Central whatever the machine's zone", () => {
  const ms = Date.UTC(2026, 10, 21, 15, 12); // 9:12 AM CST, Sat Nov 21
  assert.equal(sp(C.time(ms)), "9:12 AM");
  assert.equal(C.weekday(ms), "Sat");
  assert.equal(C.monthDay(ms), "Nov 21");
  assert.equal(C.dayKey(ms), "2026-11-21");
});

test("central: the day turns at Central midnight, not UTC's", () => {
  const lateCentral = Date.UTC(2026, 10, 22, 5, 30); // 11:30 PM CST Nov 21 = Nov 22 in UTC
  const earlyCentral = Date.UTC(2026, 10, 21, 6, 30); // 12:30 AM CST Nov 21
  assert.equal(C.dayKey(lateCentral), "2026-11-21");
  assert.ok(C.sameDay(lateCentral, earlyCentral));
  assert.ok(!C.sameDay(lateCentral, lateCentral + 60 * 60 * 1000));
});

test("central: every door loads central.js before the first file that reads it", () => {
  const src = path.join(__dirname, "..", "src");
  const readers = ["state.js", "usage.js", "acctview.js", "inboxview.js", "sidechat.js", "util.js"];
  const pages = {
    desktop: fs.readFileSync(path.join(src, "renderer/index.html"), "utf8"),
    phone: fs.readFileSync(path.join(src, "phone/index.html"), "utf8"),
  };
  for (const [door, html] of Object.entries(pages)) {
    const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
    const at = srcs.findIndex((s) => s.endsWith("/central.js"));
    assert.ok(at >= 0, `${door} loads central.js`);
    srcs.forEach((s, i) => {
      if (readers.some((r) => s.endsWith("/" + r))) assert.ok(i > at, `${door}: ${s} loads after central.js`);
    });
  }
});

// ---------- other zones: the app follows the Mac's clock ----------
const { execFileSync } = require("node:child_process");
const ROOT = path.join(__dirname, "..");
const inZone = (tz, code) => JSON.parse(execFileSync(process.execPath, ["-e", code], { cwd: ROOT, env: { ...process.env, TZ: tz }, encoding: "utf8" }));

test("zone: the Mac's own zone and its plain name, not Central", () => {
  assert.equal(C.TZ, "America/Chicago"); assert.equal(C.label, "Central");
  const read = 'const c = require("./src/lib/central.js"); console.log(JSON.stringify([c.TZ, c.label, c.time(Date.UTC(2026, 10, 21, 18, 5))]))';
  assert.deepEqual(inZone("America/Los_Angeles", read).map(sp), ["America/Los_Angeles", "Pacific", "10:05 AM"]);
  assert.deepEqual(inZone("America/New_York", read).map(sp), ["America/New_York", "Eastern", "1:05 PM"]);
});

test("zone: a page handed the Mac's zone uses it over the device's, and a bad one is ignored", () => {
  const read = (z) => `globalThis.CR_TZ = ${JSON.stringify(z)}; const c = require("./src/lib/central.js"); console.log(JSON.stringify(c.TZ))`;
  assert.equal(inZone("America/Los_Angeles", read("America/Chicago")), "America/Chicago");
  assert.equal(inZone("America/Los_Angeles", read("Not/AZone")), "America/Los_Angeles");
});

test("zone: the phone's sign-in ends at 3:00 AM on the Mac's clock, in any zone and across both clock changes", () => {
  const code = 'const { nextCutoff } = require("./src/main/phone/auth.js"); const ts = [Date.UTC(2026, 10, 21, 18), Date.UTC(2026, 2, 8, 6), Date.UTC(2026, 10, 1, 5)];' +
    'console.log(JSON.stringify(ts.map((t) => new Date(nextCutoff(t)).toISOString())))';
  assert.deepEqual(inZone("America/Chicago", code), ["2026-11-22T09:00:00.000Z", "2026-03-08T08:00:00.000Z", "2026-11-01T09:00:00.000Z"]);
  assert.deepEqual(inZone("America/Los_Angeles", code), ["2026-11-22T11:00:00.000Z", "2026-03-08T10:00:00.000Z", "2026-11-01T11:00:00.000Z"]);
  assert.deepEqual(inZone("Asia/Kolkata", code), ["2026-11-21T21:30:00.000Z", "2026-03-08T21:30:00.000Z", "2026-11-01T21:30:00.000Z"]);
});

test("zone: a robot's next calendar run is worked out on the Mac's clock, half-hour zones included", () => {
  const code = 'const R = require("./src/addons/robots/lib.js"); console.log(JSON.stringify(new Date(R.nextCalendarRun([{ Hour: 9, Minute: 15 }], Date.UTC(2026, 10, 21, 18))).toISOString()))';
  assert.equal(inZone("America/Chicago", code), "2026-11-22T15:15:00.000Z");
  assert.equal(inZone("America/Los_Angeles", code), "2026-11-22T17:15:00.000Z");
  assert.equal(inZone("Asia/Kolkata", code), "2026-11-22T03:45:00.000Z");
});
