"use strict";
// Missive (b) step (3): the missive-inbox add-on's Inbox watch. Pages by `until`, stops at 10
// pages ("500+"), counts guests, holds on 429, says when the token is refused, and never lets the token out.
const test = require("node:test");
const assert = require("node:assert/strict");
const W = require("../lib-watch");
const { createMissiveWatch, HOLD_MS } = require("../watch");

const TOKEN = "missive_pat-AbCdEf0123456789_xyz";
const conv = (i, at, extra = {}) => ({ id: `c${i}`, subject: `S${i}`, latest_message_subject: "", authors: [{ name: `A${i}`, address: "a@x" }], last_activity_at: at, ...extra });
const tokens = (t = TOKEN) => { let tok = t; return { exists: () => !!tok, peek: () => tok, state: () => (tok ? "ok" : "idle"), set: (v) => { tok = v; } }; };
const reply = (status, body, headers = {}) => ({ ok: status >= 200 && status < 300, status, json: async () => body,
  headers: { get: (k) => headers[k.toLowerCase()] ?? null } });

function harness(pagesFor, { tok = tokens(), now = () => 1_000_000 } = {}) {
  const calls = [], lines = [];
  const fetch = async (url, opts) => { calls.push({ url, opts }); return pagesFor(new URL(url), calls.length); };
  const w = createMissiveWatch({ tokens: tok, fetch, now, log: (m) => lines.push(m) });
  return { w, calls, lines };
}

test("lib-watch: a page parses subject (or latest_message_subject), first author, ms time; a guest row is flagged", () => {
  const p = W.parsePage({ conversations: [conv(1, 100), { id: "g", last_activity_at: 90 }, conv(3, 80, { subject: "", latest_message_subject: "Fwd: hi", authors: [] })] });
  assert.equal(p.last, true);
  assert.equal(p.oldest, 80);
  assert.deepEqual(p.convs[0], { id: "c1", subject: "S1", author: "A1", at: 100000, guest: false });
  assert.equal(p.convs[1].guest, true);
  assert.equal(p.convs[2].subject, "Fwd: hi");
  assert.equal(W.parsePage({ nope: 1 }), null);
  const full = W.parsePage({ conversations: Array.from({ length: 50 }, (_, i) => conv(i, 500)) });
  assert.equal(full.last, true, "one shared time cannot page further");
  assert.equal(W.subtitle([]), "Inbox zero");
  assert.equal(W.subtitle([{ subject: "new" }, { subject: "the oldest" }]), "Next: the oldest");
  assert.equal(W.subtitle([{ guest: true }]), "Next: (no access)");
  assert.equal(W.intervalMs({ visible: true }), 60000);
  assert.equal(W.intervalMs({}), 300000);
});

test("watch: pages back by the oldest time, drops the repeated boundary row, and the token rides only in the header", async () => {
  const { w, calls } = harness((u) => {
    if (!u.searchParams.get("until")) return reply(200, { conversations: Array.from({ length: 50 }, (_, i) => conv(i, 1000 - i)) });
    assert.equal(u.searchParams.get("until"), "951");
    return reply(200, { conversations: [conv(49, 951), conv(50, 940)] });
  });
  await w.tick();
  assert.equal(calls.length, 2);
  for (const c of calls) {
    assert.ok(!c.url.includes(TOKEN));
    assert.equal(c.opts.headers.authorization, `Bearer ${TOKEN}`);
    assert.equal(new URL(c.url).searchParams.get("inbox"), "true");
  }
  assert.deepEqual(w.view(), { count: 51, more: false, subtitle: "Next: S50", at: 1_000_000 });
  assert.equal(w.items().length, 51);
  assert.ok(!JSON.stringify(w.view()).includes(TOKEN));
});

test("watch: ten full pages stop the count at 500 with more; the cadence waits 5 min unlooked", async () => {
  let t = 1_000_000;
  const { w, calls } = harness((u) => {
    const until = Number(u.searchParams.get("until") || 100000);
    return reply(200, { conversations: Array.from({ length: 50 }, (_, i) => conv(`${until}-${i}`, until - 1 - i)) });
  }, { now: () => t });
  await w.tick();
  assert.equal(calls.length, 10);
  assert.equal(w.view().count, 500);
  assert.equal(w.view().more, true);
  t += 61_000;
  await w.tick();
  assert.equal(calls.length, 10, "not looked at: 5 min");
  t += 240_000;
  await w.tick();
  assert.equal(calls.length, 20);
});

test("watch: a 429 holds for Retry-After; a 401 says the token was refused; logs never hold the token", async () => {
  let t = 1_000_000, status = 429;
  const { w, calls, lines } = harness(() => reply(status, {}, { "retry-after": "30" }), { now: () => t });
  await w.tick();
  assert.equal(calls.length, 1);
  t += 20_000; await w.tick({ force: true });
  assert.equal(calls.length, 1, "held");
  t += 11_000; status = 401;
  await w.tick({ force: true });
  assert.equal(calls.length, 2);
  assert.equal(w.view().subtitle, W.WHY.refused);
  assert.equal(w.view().count, null);
  assert.ok(lines.length >= 1 && !lines.join("\n").includes(TOKEN));
  assert.ok(HOLD_MS > 0);
});

test("watch: no token = no entry and no read; a token replaced mid-read drops that read", async () => {
  const tok = tokens(null);
  const { w, calls } = harness(() => reply(200, { conversations: [conv(1, 5)] }), { tok });
  await w.tick();
  assert.equal(w.view(), null);
  assert.equal(calls.length, 0);
  tok.set(TOKEN);
  const h = harness(async () => { tok.set("other-token-0123456789"); return reply(200, { conversations: [conv(1, 5)] }); }, { tok });
  await h.w.tick();
  assert.equal(h.w.view().count, null);
  assert.deepEqual(h.w.items(), []);
});

test("watch: the dev snapshot's fake never fetches", async () => {
  let n = 0;
  const w = createMissiveWatch({ tokens: tokens(), fetch: async () => { n++; }, fake: true });
  await w.tick(); w.start(); w.stop();
  assert.equal(n, 0);
  assert.equal(w.view().count, 4);
  assert.equal(w.items()[2].guest, true);
});
