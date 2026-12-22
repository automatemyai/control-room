"use strict";
// The phone's live stream dying right after each reopen while probes answer looped resyncs with no pause (sweep 2026-11-21).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const C = require("../src/lib/conn");

test("first drop resyncs at once; quick drops after it wait longer, capped; a stream that lived resets", () => {
  const t0 = 1_000_000;
  let r = C.streamRetry(0, t0, t0 + 500);
  assert.deepEqual(r, { quickDrops: 1, wait: 0 });
  r = C.streamRetry(r.quickDrops, t0, t0 + 500);
  assert.deepEqual(r, { quickDrops: 2, wait: 1000 });
  r = C.streamRetry(r.quickDrops, t0, t0 + 500);
  assert.deepEqual(r, { quickDrops: 3, wait: 2000 });
  let n = r.quickDrops;
  for (let i = 0; i < 20; i++) n = C.streamRetry(n, t0, t0 + 1).quickDrops;
  assert.equal(C.streamRetry(n, t0, t0 + 1).wait, C.MAX_MS);
  assert.deepEqual(C.streamRetry(n, t0, t0 + C.STREAM_MIN_MS), { quickDrops: 0, wait: 0 }, "lived long enough");
  assert.deepEqual(C.streamRetry(5, null, t0), { quickDrops: 0, wait: 0 }, "never opened: no count");
});

test("shim: a stream error goes through streamRetry and closes the stream while it waits", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "src", "phone", "shim.js"), "utf8");
  const onerr = src.slice(src.indexOf("es.onerror"), src.indexOf("es.onerror") + 500);
  assert.match(onerr, /C\.streamRetry\(quickDrops, openedAt, Date\.now\(\)\)/);
  assert.match(onerr, /es\.close\(\);\s*dropTimer = setTimeout/);
  assert.match(src, /openedAt = Date\.now\(\);[\s\S]{0,200}es = PAGES \? window\.CRSse\.open\([\s\S]{0,200}: new EventSource/); // the neutral page reads the stream over fetch (phone/sse.js)
});
