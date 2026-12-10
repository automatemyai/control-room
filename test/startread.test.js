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
const starts = (...ks) => ks.map((k, i) => ({ sid: "s" + i, at: NOW - (ks.length - i) * 3600000, tokens: k * 1000, shape: "a s" }));

test("startTokens: input + cache write + cache read, never output", () => {
  assert.equal(SR.startTokens({ input: 3, cacheWrite: 20000, cacheRead: 34000, output: 900 }), 54003);
  assert.equal(SR.startTokens(null), 0);
});

test("record: one per session, oldest first, the last 7 days only; nothing new = same list", () => {
  const a = SR.record([], { sid: "x", at: NOW - DAY, tokens: 40000 }, NOW);
  assert.deepEqual(a, [{ sid: "x", at: NOW - DAY, tokens: 40000 }]);
  assert.equal(SR.record([], { sid: "z", at: NOW, tokens: 5, shape: "a s" }, NOW)[0].shape, "a s");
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

const att = (type, pad = 0) => JSON.stringify({ type: "attachment", attachment: { type, content: "x".repeat(pad) } });
const call = JSON.stringify({ type: "assistant", message: { usage: { input_tokens: 2 } } });

test("shape: what rode along before the first call, fed over several polls, nothing after it", () => {
  const s = SR.newShape();
  SR.shapeFeed(s, [att("skill_listing", 500), att("instructions", 9000), "not json", att("mcp_instructions_delta", 12300)]);
  assert.equal(s.done, false);
  SR.shapeFeed(s, [att("deferred_tools_delta", 9900), null, call, att("auto_mode_rules", 50)]);
  assert.equal(s.done, true);
  SR.shapeFeed(s, [att("agent_listing_delta")]);
  assert.equal(SR.shapeText(s), "d10 m12 s", "the user's own instructions are no part of it; sizes only where connectors set them");
  assert.equal(SR.shapeText(SR.shapeFeed(SR.newShape(), [call])), "-", "nothing rode along");
  assert.equal(SR.shapeText(null), "-");
});

test("judge: only like starts are compared (measured 2026-12-10: 22k, 31k and 36k with the same files)", () => {
  const mixed = [22, 22, 22, 23, 31, 36].map((k, i) => ({ sid: "m" + i, at: NOW - (9 - i) * 3600000, tokens: k * 1000, shape: k < 30 ? "-" : k < 35 ? "a d10 m8 s" : "a d12 m12 r s" }));
  assert.equal(SR.judge(mixed, NOW).median, null, "the one full start has no like starts before it");
  const full = (k, i) => ({ sid: "f" + i, at: NOW - (3 - i) * 60000, tokens: k * 1000, shape: "a d12 m12 r s" });
  assert.equal(SR.judge([...mixed, full(36, 0), full(36, 1), full(37, 2)], NOW).over, false, "36k among its like is no growth");
  assert.equal(SR.judge([...mixed, full(36, 0), full(36, 1), full(45, 2)], NOW).over, true, "45k among its like is");
  assert.equal(SR.judge([40, 40, 40, 54].map((k, i) => ({ sid: "o" + i, at: NOW - (5 - i) * 60000, tokens: k * 1000 })), NOW).median, null, "starts stored before shapes are never compared");
  assert.equal(SC.startReadCheck([{ name: "E", list: mixed }], NOW).reason, "no agent has 4 like starts in the last 7 days");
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
