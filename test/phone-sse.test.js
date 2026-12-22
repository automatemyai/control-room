"use strict";
// The neutral page's fetch-streamed event reader (src/phone/sse.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../src/phone/sse.js");

test("parser: names, joined data, comments, split blocks, CRLF", () => {
  const feed = S.parser();
  assert.deepEqual(feed(": hello\n\nevent: state\ndata: {\"a\":1}\n\n"), [{ type: "state", data: "{\"a\":1}" }]);
  assert.deepEqual(feed("event: transcript\ndata: x"), []);
  assert.deepEqual(feed("\ndata: y\n\n"), [{ type: "transcript", data: "x\ny" }]);
  assert.deepEqual(feed("data:z\r\n\r\n"), [{ type: "message", data: "z" }]);
  assert.deepEqual(feed("event: empty\n\n"), [], "no data: no event");
});

function body(chunks) {
  const enc = new TextEncoder();
  let i = 0;
  return { getReader: () => ({ read: async () => (i < chunks.length ? { done: false, value: enc.encode(chunks[i++]) } : { done: true }) }) };
}
const tick = () => new Promise((r) => setImmediate(r));

test("open: fires open, then each event; a drop calls onerror and retries; close stops it", async () => {
  const got = [], timers = [];
  let starts = 0, signal = null;
  const es = S.open((s) => { starts++; signal = s; return Promise.resolve({ ok: true, body: body(["event: state\ndata: 1\n\nevent: tr", "anscript\ndata: 2\n\n"]) }); },
    { setTimer: (fn) => { timers.push(fn); return timers.length; }, clearTimer: () => {} });
  es.addEventListener("open", () => got.push("open"));
  es.addEventListener("state", (e) => got.push("state " + e.data));
  es.addEventListener("transcript", (e) => got.push("transcript " + e.data));
  es.onerror = () => got.push("error");
  for (let i = 0; i < 10; i++) await tick();
  assert.deepEqual(got, ["open", "state 1", "transcript 2", "error"]);
  assert.ok(signal && typeof signal.aborted === "boolean", "the fetch gets an abort signal");
  assert.equal(timers.length, 1, "one retry queued");
  timers[0]();
  for (let i = 0; i < 10; i++) await tick();
  assert.equal(starts, 2);
  es.close();
  assert.equal(signal.aborted, true);
});

test("open: a refused answer (401) is an error, never an open", async () => {
  const got = [];
  const es = S.open(() => Promise.resolve({ ok: false, status: 401, body: null }), { setTimer: () => 1, clearTimer: () => {} });
  es.addEventListener("open", () => got.push("open"));
  es.onerror = () => got.push("error");
  for (let i = 0; i < 5; i++) await tick();
  assert.deepEqual(got, ["error"]);
  es.close();
});

test("open: a closed stream fires nothing more", async () => {
  const got = [];
  let release;
  const es = S.open(() => new Promise((r) => { release = r; }), { setTimer: () => 1, clearTimer: () => {} });
  es.addEventListener("open", () => got.push("open"));
  es.onerror = () => got.push("error");
  es.close();
  release({ ok: true, body: body(["data: 1\n\n"]) });
  for (let i = 0; i < 5; i++) await tick();
  assert.deepEqual(got, []);
});
