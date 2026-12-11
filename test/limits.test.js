"use strict";
// The plan limit (SPEC "Status line" › Paused, "Account switch" › At the limit): the notice in a transcript
// (lib/limits.js, lib/transcript.js), the lane's status words (lib/state.js), the app-wide limit (stepLimit), the
// banner and the other account's room (lib/acctview.js), and the switch that skips the note at the limit.

const test = require("node:test");
const assert = require("node:assert/strict");
const Lim = require("../src/lib/limits");
const T = require("../src/lib/transcript");
const S = require("../src/lib/state");
const V = require("../src/lib/acctview");
const L = require("../src/lib/account");

// 4:28 PM CST on 2026-11-05; the session window resets 5:00 PM CST (23:00Z).
const AT = Date.parse("2026-11-05T22:28:12.572Z"), FIVE = Date.parse("2026-11-05T23:00:00Z");
// The measured row's shape (Claude Code 2.1.x), with its words; no message content of anyone's.
const row = (over = {}) => ({ type: "assistant", uuid: "u1", timestamp: new Date(AT).toISOString(), isApiErrorMessage: true, error: "rate_limit",
  apiErrorStatus: 429, quotaLimits: { status: "rejected", resetsAt: FIVE / 1000, rateLimitType: "five_hour" },
  message: { role: "assistant", model: "<synthetic>", content: [{ type: "text", text: "You've hit your session limit · resets 5pm (America/Chicago)" }] }, ...over });

test("the notice: a session limit row becomes a quiet note with its scope and reset, never a reply", () => {
  assert.deepEqual(Lim.limitOfRow(row()), { scope: "session", resetsAt: FIVE });
  const items = T.parseLine(JSON.stringify(row()));
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, "note");
  assert.equal(items[0].text, "Session limit reached · resets 5:00 PM");
  assert.deepEqual(items[0].limit, { scope: "session", resetsAt: FIVE });
  assert.equal(items[0].ts, AT);
});

test("the notice: the week by its rate-limit type or its words; the reset from the words when the row has none", () => {
  const wedSeven = Date.parse("2026-11-12T01:00:00Z"); // Wed Nov 11, 7:00 PM CST
  assert.deepEqual(Lim.limitOfRow(row({ quotaLimits: { status: "rejected", resetsAt: wedSeven / 1000, rateLimitType: "seven_day" } })), { scope: "week", resetsAt: wedSeven });
  const words = row({ quotaLimits: undefined, message: { content: [{ type: "text", text: "You've hit your weekly limit · resets Wed 7pm (America/Chicago)" }] } });
  assert.deepEqual(Lim.limitOfRow(words), { scope: "week", resetsAt: wedSeven });
  const noType = row({ quotaLimits: undefined });
  assert.deepEqual(Lim.limitOfRow(noType), { scope: "session", resetsAt: FIVE }, "\"resets 5pm\" is the next 5 PM Central");
  assert.match(T.parseLine(JSON.stringify(row({ quotaLimits: { status: "rejected", resetsAt: wedSeven / 1000, rateLimitType: "seven_day" } })))[0].text, /^Weekly limit reached · resets Wed 7:00 PM$/);
});

test("the notice: other API errors and plain replies are not limits", () => {
  assert.equal(Lim.limitOfRow(row({ error: "overloaded", quotaLimits: undefined, message: { content: [{ type: "text", text: "API Error: overloaded" }] } })), null);
  assert.equal(Lim.limitOfRow(row({ isApiErrorMessage: undefined, error: undefined, quotaLimits: undefined, message: { content: [{ type: "text", text: "You've hit your session limit" }] } })), null,
    "an agent writing the words is not the notice");
  assert.equal(T.parseLine(JSON.stringify(row({ isApiErrorMessage: false, error: undefined, quotaLimits: undefined })))[0].kind, "assistant");
});

test("reset words across a DST change: 'resets 7am' the morning after fall back is 7 AM CST", () => {
  const sat = Date.parse("2026-10-31T23:00:00Z"); // Sat Oct 31, 6 PM CDT; DST ends Sun Nov 1 2 AM
  assert.equal(new Date(Lim.resetFromText("resets 7am", sat)).toISOString(), "2026-11-01T13:00:00.000Z");
});

// ---------- the lane's status ----------

const LIMIT = { scope: "session", resetsAt: FIVE, at: AT };
// The lane was working when the limit cut it off: no Stop came, so the record still says working.
const cut = (extra = {}) => ({ ...S.initialRecord(), status: "working", since: AT - 300000, turnAt: AT - 300000, waitingOn: { C: AT - 600000 }, limit: LIMIT, ...extra });

test("paused: no timer, no spinner word; the wait pill stays; muted words with the reset in Central; the row looks read", () => {
  const now = AT + 312000;
  const line = S.statusLine(cut(), { now });
  assert.deepEqual(line, { kind: "paused", text: "Paused · resets 5:00 PM", scope: "session" });
  const m = S.rowModel(cut({ lastReply: { text: "Working on the import", at: AT - 1000 } }), { now });
  assert.equal(m.label, "Paused · resets 5:00 PM");
  assert.equal(m.tone, "muted");
  assert.equal(m.chip.text, "Waiting on C", "a wait is a side fact: its pill stays while paused (ruled 2026-11-05 10:16 PM CST)");
  assert.ok(!m.time || !m.time.fmt, "no ticking time");
  assert.equal(m.head, "Paused · resets 5:00 PM"); assert.equal(m.headTime, false);
  assert.equal(S.look(cut(), false), "read");
});

test("paused: the week's words; after the reset it says when it reset; a new turn after the notice ends it", () => {
  const wk = { scope: "week", resetsAt: Date.parse("2026-11-12T01:00:00Z"), at: AT };
  assert.equal(S.statusLine(cut({ limit: wk }), { now: AT + 1000 }).text, "Paused · week resets Wed 7:00 PM");
  assert.equal(S.statusLine(cut(), { now: FIVE + 60000 }).text, "Paused · limit reset at 5:00 PM");
  // The watchdog's wake 2 minutes after the reset: UserPromptSubmit lands (maybe before the transcript row).
  const woke = S.applyEvent(cut(), { event: "UserPromptSubmit", prompt_head: "continue", ts: FIVE + 120000 });
  assert.equal(S.statusLine({ ...woke, limit: LIMIT }, { now: FIVE + 125000 }).kind, "working");
  // A Stop that lands after the notice (the cut-off turn's own) does not end the pause.
  const stopped = S.applyEvent(cut(), { event: "Stop", ts: AT + 500 });
  assert.equal(S.statusLine({ ...stopped, limit: LIMIT }, { now: AT + 1000 }).kind, "paused");
  assert.equal(S.statusLine({ ...S.initialRecord() }, { now: AT }).kind, "idle", "no limit, no pause");
});

// ---------- the app-wide limit ----------

const meter = (pct, resetsAt = FIVE, ts = AT) => ({ five_hour: { pct, resetsAt: resetsAt / 1000 }, seven_day: { pct: 40, resetsAt: Date.parse("2026-11-10T12:00:00Z") / 1000 }, ts });

test("stepLimit: a full meter or a lane's notice starts it; the week wins over the session", () => {
  let s = Lim.stepLimit(null, { usage: meter(100), now: AT });
  assert.deepEqual(s, { scope: "session", resetsAt: FIVE, since: AT });
  assert.equal(Lim.stepLimit(s, { usage: meter(100), now: AT + 1000 }), s, "unchanged while it holds");
  s = Lim.stepLimit(null, { usage: meter(97), notices: [LIMIT], now: AT + 1000 });
  assert.equal(s.scope, "session", "the notice beats a meter that has not caught up");
  const wk = { scope: "week", resetsAt: Date.parse("2026-11-12T01:00:00Z"), at: AT };
  assert.equal(Lim.stepLimit(null, { usage: meter(100), notices: [wk], now: AT }).scope, "week");
  assert.equal(Lim.stepLimit(null, { usage: meter(80), notices: [], now: AT }), null);
});

test("stepLimit: it ends on a fresh reading after the reset, on a meter that dropped before it (a switch), or 15 min late", () => {
  const s = Lim.stepLimit(null, { usage: meter(100), now: AT });
  const justReset = { five_hour: { pct: 0, resetsAt: null, justReset: true }, seven_day: null, ts: AT };
  assert.deepEqual(Lim.stepLimit(s, { usage: justReset, now: FIVE + 60000 }), s, "past the reset with no new reading: still at the limit");
  assert.equal(Lim.stepLimit(s, { usage: { ...meter(3, FIVE + 5 * 3600000, FIVE + 130000) }, now: FIVE + 130000 }), null, "a fresh reading: back");
  assert.equal(Lim.stepLimit(s, { usage: justReset, now: FIVE + Lim.GRACE_MS }), null, "nobody ran a thing: back anyway");
  assert.equal(Lim.stepLimit(s, { usage: meter(4, FIVE + 3600000, AT + 600000), now: AT + 600000 }), null, "another account's meters");
});

// ---------- the banner and the other account's room ----------

const reading = (session, week, extra = {}) => ({ session: session == null ? null : { pct: session, resetsAt: FIVE / 1000 + 3600, reset: false },
  week: week == null ? null : { pct: week, resetsAt: Date.parse("2026-11-10T12:00:00Z") / 1000, reset: false }, ts: AT, ...extra });
const accts = (r) => [{ email: "me@example.com", short: "me@", live: true, reading: reading(100, 60) }, { email: "work@example.com", short: "work@", live: false, reading: r }];

test("room: ok under 90%, 'Switch anyway' with the fact from 90%, no switch from 99%; a window that reset reads 0%", () => {
  assert.equal(V.roomOf("work@", reading(10, 40)).level, "ok");
  const warn = V.roomOf("work@", reading(0, 96), AT);
  assert.equal(warn.level, "warn");
  assert.equal(warn.nums, "work@: week 96%, session 0%");
  assert.equal(warn.line, "work@ is at 96% for the week, resets Tue 6:00 AM");
  assert.equal(V.roomOf("work@", reading(92, 50), AT).line, "work@ is at 92% for the session, resets 6:00 PM");
  assert.equal(V.roomOf("work@", reading(5, 99)).level, "none");
  assert.equal(V.roomOf("work@", { session: { pct: 100, resetsAt: null, reset: true }, week: { pct: 40, resetsAt: null, reset: false }, ts: AT }).level, "ok");
  assert.equal(V.roomOf("work@", null).level, "unknown");
});

test("banner: the fact always; the other account's numbers; its switch only with room, 'Switch anyway' near its own limit", () => {
  const lim = { scope: "session", resetsAt: FIVE };
  let b = V.limitBanner(lim, accts(reading(0, 40)), AT);
  assert.equal(b.text, "Session limit reached · resets 5:00 PM");
  assert.equal(b.button, "Switch to work@"); assert.equal(b.warn, ""); assert.equal(b.nums, "work@: week 40%, session 0%");
  b = V.limitBanner(lim, accts(reading(0, 96)), AT);
  assert.equal(b.button, "Switch anyway"); assert.equal(b.warn, "work@ is at 96% for the week, resets Tue 6:00 AM");
  b = V.limitBanner(lim, accts(reading(0, 100)), AT);
  assert.equal(b.button, null, "no room: just the fact"); assert.match(b.warn, /100% for the week/);
  b = V.limitBanner({ scope: "week", resetsAt: Date.parse("2026-11-12T01:00:00Z") }, accts(reading(0, 20)), AT);
  assert.equal(b.text, "Weekly limit reached · week resets Wed 7:00 PM");
  assert.equal(V.limitBanner(null, accts(reading(0, 20)), AT), null);
  assert.equal(V.limitBanner(lim, accts(null), AT).button, "Switch to work@", "no reading for it: a plain switch, no anyway");
});

// ---------- switching at the limit: no note ----------

test("at the limit a lane stopped by it or idle is ready; a busy one blocks with its reason; the summary names the cut-off lanes", () => {
  assert.deepEqual(L.limitLane({ paused: true, status: "working" }), { state: "paused", reason: "" });
  assert.deepEqual(L.limitLane({ status: "read" }), { state: "ready", reason: "" });
  assert.deepEqual(L.limitLane({ status: "working", step: "Editing state.js" }), { state: "busy", reason: "Working · Editing state.js" });
  assert.deepEqual(L.limitLane({ status: "needs", needs: true }), { state: "busy", reason: "Prompt open" });
  assert.deepEqual(L.limitLane({ status: "read", bg: 1 }), { state: "busy", reason: "Background task running" });
  assert.equal(L.limitSwapDue([{ state: "paused" }, { state: "ready" }, { state: "offline" }]), true);
  assert.equal(L.limitSwapDue([{ state: "paused" }, { state: "busy" }]), false);
  assert.equal(L.limitSwapDue([{ state: "paused" }, { state: "busy", skipped: true }]), true);
  assert.match(L.summaryText({ ok: true, to: "work@example.org", lanes: [], cutOff: ["A", "Researcher"] }), /Cut off mid-task: A, Researcher\./);
  const sw = { atLimit: { scope: "session" }, phase: "preparing", lanes: [{ key: "A", state: "paused" }, { key: "B", state: "busy", reason: "Working" }] };
  assert.equal(V.laneLine(sw.lanes[0], {}, sw).word, "Paused by the limit");
  assert.equal(V.laneLine(sw.lanes[1], {}, sw).ask, false, "no Ask again: no note at the limit");
  assert.equal(V.summary(sw), "1 of 2 ready");
});

// Measured 2026-12-02 11:32 AM CST: Fable lanes stopped on "out of usage credits" while the Opus lanes ran on, and the
// server's per-minute limit row came in as error "rate_limit" too.
test("one model's limit is its own scope, never the session; the per-minute limit is no limit at all", () => {
  const fable = row({ quotaLimits: null, message: { model: "<synthetic>", content: [{ type: "text", text: "You're out of usage credits. /model to switch models." }] } });
  assert.deepEqual(Lim.limitOfRow(fable), { scope: "model", resetsAt: null });
  assert.equal(Lim.noticeText({ scope: "model", model: "Fable" }), "Fable limit reached");
  // 2026-12-11: the same stop with a seven_day quota type and a reset is still the model's own, never the week
  const fable2 = row({ quotaLimits: { status: "rejected", rateLimitType: "seven_day_overage_included", resetsAt: 1797336000 }, message: { model: "<synthetic>", content: [{ type: "text", text: "You've hit your Fable limit · resets Dec 15 at 6am (America/Chicago). /model to switch models." }] } });
  assert.deepEqual(Lim.limitOfRow(fable2), { scope: "model", resetsAt: 1797336000000 });
  assert.equal(Lim.noticeText({ scope: "model", model: "Fable", resetsAt: 1797336000000 }), "Fable limit reached · resets Tue 6:00 AM");
  assert.equal(Lim.stepLimit(null, { usage: null, notices: [{ scope: "model", resetsAt: 1797336000000, at: AT }], now: AT + 1000 }), null, "no weekly banner");
  assert.equal(Lim.modelName("claude-fable-5-2"), "Fable");
  assert.equal(S.limitWords ? S.limitWords({ scope: "model", model: "Fable" }) : S.statusLine({ status: "read", limit: { scope: "model", model: "Fable", resetsAt: null, at: AT } }).text, "Paused · Fable limit");
  const brief = row({ quotaLimits: null, message: { model: "<synthetic>", content: [{ type: "text", text: "API Error: Server is temporarily limiting requests (not your usage limit) · per-minute rate limit" }] } });
  assert.equal(Lim.limitOfRow(brief), null);
  assert.equal(Lim.stepLimit(null, { usage: null, notices: [{ scope: "model", resetsAt: null, at: AT }], now: AT + 1000 }), null, "no session banner, no sleeping tank");
});

test("the model-limit banner: the model by name, one click to Opus for the lanes not yet moving, and the account switch", () => {
  const agents = { A: { running: true, limit: { scope: "model", model: "Fable" } }, C: { running: true, limit: { scope: "model", model: "Fable" }, modelPick: { want: "opus" } },
    D: { running: true, limit: null }, E: { running: false, limit: { scope: "model", model: "Fable" } } };
  const ml = V.modelLimitOf(agents);
  assert.deepEqual(ml, { model: "Fable", keys: ["A", "C"], moving: ["C"] });
  const b = V.modelBanner(ml, [{ live: true, short: "jg" }, { live: false, short: "ab", email: "ab@x", reading: { week: { pct: 10 }, session: { pct: 5 } } }], { one: "lane", many: "lanes" });
  assert.equal(b.text, "Fable limit reached · 2 lanes stopped");
  assert.equal(b.move, "Move 1 lane to Opus");
  assert.deepEqual(b.keys, ["A"]);
  assert.equal(b.moving, "Moving 1 lane to Opus when idle…");
  assert.equal(b.button, "Switch to ab");
  assert.equal(V.modelBanner(V.modelLimitOf({ A: { running: true, limit: { scope: "model", model: "Opus" } } }), [], null).move, null, "never Opus to Opus");
  assert.equal(V.modelLimitOf({ D: { running: true, limit: { scope: "session" } } }), null);
});

test("a lane stopped at a model's limit takes no send (his, a robot fix, a note) except /model", async () => {
  const { registerActions } = require("../src/main/actions");
  const sent = [], store = { get: () => undefined, set() {} };
  const api = registerActions({ ipc: { handle() {}, on() {} }, composer: { sendText: async (k, t) => { sent.push(t); } }, answerer: {}, fromApp: () => true,
    validKey: (k) => k === "C", records: { C: { status: "read" } }, isRunning: () => true, transcripts: {}, store,
    setLiveMode() {}, dialogChanged() {}, clearNeeds() {}, changed() {}, modelStop: () => "Fable" });
  const r = await api.send("C", "fix the robot");
  assert.equal(r.ok, false);
  assert.match(r.error, /stopped at its Fable limit, so nothing was sent\. Move it to Opus first: \+ then Model/);
  assert.deepEqual(sent, []);
});

// The lanes watchdog's 2026-12-01 case: a weekly limit written at 11:48 PM Central says "6am" — the next morning, 6 h
// ahead, not this morning (which woke H too early there). A clock-only reset is the first such time after the notice.
test("a clock-only reset is the first such time after the notice was written", () => {
  const at = Date.parse("2026-12-02T05:48:00Z"); // Tue Dec 1, 11:48 PM CST
  assert.equal(new Date(Lim.resetFromText("You've hit your weekly limit · resets 6am (America/Chicago)", at)).toISOString(), "2026-12-02T12:00:00.000Z");
  // The notice's own minute is the next day's.
  const noon = Date.parse("2026-12-02T18:00:00Z"); // 12:00 PM CST
  assert.equal(new Date(Lim.resetFromText("resets 12pm", noon)).toISOString(), "2026-12-03T18:00:00.000Z");
});

test("resetFromText: month-dated resets name that day (Central); Jan read in Dec is next year", () => {
  const dec = Date.parse("2026-12-08T18:00:00Z");
  assert.equal(new Date(Lim.resetFromText("resets Dec 10, 9am", dec)).toISOString(), "2026-12-10T15:00:00.000Z");
  assert.equal(new Date(Lim.resetFromText("You've hit your weekly limit · resets Jan 2, 4:30pm (America/Chicago)", dec)).toISOString(), "2027-01-02T22:30:00.000Z");
  // Summer (CDT): Oct 20, 9am = 14:00Z.
  assert.equal(new Date(Lim.resetFromText("resets Oct 20 at 9am", Date.parse("2026-10-01T12:00:00Z"))).toISOString(), "2026-10-20T14:00:00.000Z");
  assert.equal(Lim.resetFromText("resets Oct 20, 9am", NaN), null);
});
