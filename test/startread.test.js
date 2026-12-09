"use strict";
// Start-read meter (SPEC "Lean start" › Start-read meter): recording a start once per transcript, the 7-day window, the
// median of the earlier starts, the ring's hover words, and the self-check line. Numbers made up.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const SR = require("../src/lib/startread");
const SC = require("../src/lib/selfcheck");
const U = require("../src/lib/usage");
const { LineTailer } = require("../src/lib/tailer");

const DAY = 24 * 3600000, NOW = Date.UTC(2026, 11, 9, 6);
const starts = (...ks) => ks.map((k, i) => ({ sid: "s" + i, at: NOW - (ks.length - i) * 3600000, tokens: k * 1000 }));

test("startTokens: input + cache write + cache read, never output", () => {
  assert.equal(SR.startTokens({ input: 3, cacheWrite: 20000, cacheRead: 34000, output: 900 }), 54003);
  assert.equal(SR.startTokens(null), 0);
});

test("record: one per session, oldest first, the last 7 days only; nothing new = same list", () => {
  const a = SR.record([], { sid: "x", at: NOW - DAY, tokens: 40000 }, NOW);
  assert.deepEqual(a, [{ sid: "x", at: NOW - DAY, tokens: 40000 }]);
  assert.equal(SR.record(a, { sid: "x", at: NOW, tokens: 99000 }, NOW), a, "a re-read of the same transcript never counts twice");
  assert.equal(SR.record(a, { sid: "y", at: NOW, tokens: 0 }, NOW), a, "no usage, no start");
  const b = SR.record([{ sid: "old", at: NOW - 8 * DAY, tokens: 1 }, ...a], { sid: "y", at: NOW - 2 * DAY, tokens: 41000 }, NOW);
  assert.deepEqual(b.map((e) => e.sid), ["y", "x"], "a week-old start drops; sorted by time");
});

test("judge: the newest against the median of the earlier ones; needs three earlier", () => {
  assert.equal(SR.judge(starts(40, 41, 54), NOW).median, null);
  const j = SR.judge(starts(40, 42, 41, 54), NOW);
  assert.equal(j.median, 41000);
  assert.equal(j.latest.tokens, 54000, "newest is the last");
  assert.equal(j.earlier, 3);
  assert.equal(j.over, true);
});

test("judge: more than 20% above is over, 20% exactly is not", () => {
  assert.equal(SR.judge(starts(40, 40, 40, 48), NOW).over, false);
  assert.equal(SR.judge(starts(40, 40, 40, 49), NOW).over, true);
  assert.equal(SR.judge(starts(40, 50, 60, 40), NOW).over, false);
});

test("tipOf and kLabel: the ring's hover words", () => {
  assert.equal(SR.tipOf(starts(54.2), NOW), "started at 54k");
  assert.equal(SR.kLabel(8240), "8.2k");
  assert.equal(SR.tipOf([], NOW), "");
  assert.equal(SR.tipOf([{ sid: "a", at: NOW - 8 * DAY, tokens: 50000 }], NOW), "", "older than a week");
  assert.equal(U.ctxTip({ pct: 5.4, size: 1000000, tokens: 54000, start: "started at 54k" }), "5% of context used (54k of 1M tokens) · started at 54k");
});

test("startReadCheck: unknown without history, pass within 20%, fail names the agent and the numbers", () => {
  assert.equal(SC.startReadCheck([{ name: "B", list: starts(40, 41) }], NOW).result, "unknown");
  const ok = SC.startReadCheck([{ name: "B", list: starts(40, 41, 42, 44) }, { name: "C", list: [] }], NOW);
  assert.equal(ok.result, "pass");
  assert.match(ok.reason, /^1 agent within 20%/);
  const bad = SC.startReadCheck([{ name: "B", list: starts(40, 41, 42, 54) }, { name: "C", list: starts(30, 30, 30, 31) }], NOW, { one: "lane", many: "lanes" });
  assert.equal(bad.id, "start-read");
  assert.equal(bad.result, "fail");
  assert.equal(bad.reason, "B started at 54k, 32% above its 7-day median of 41k");
});

test("LineTailer.fromStart: true only when reading began at the file's first byte", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cr-startread-"));
  const small = path.join(dir, "a.jsonl"), big = path.join(dir, "b.jsonl");
  fs.writeFileSync(small, "{}\n");
  fs.writeFileSync(big, "x".repeat(5000) + "\n{}\n");
  const a = new LineTailer(small, { tailBytes: 4096 }), b = new LineTailer(big, { tailBytes: 4096 });
  await a.poll(); await b.poll();
  assert.equal(a.fromStart, true);
  assert.equal(b.fromStart, false, "a long transcript tailed mid-file has no first call to see");
  assert.equal(new LineTailer(small, { offset: 10 }).fromStart, false);
});
