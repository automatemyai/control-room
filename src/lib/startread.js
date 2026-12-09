"use strict";
// Start-read meter (SPEC "Lean start" › Start-read meter): how big each agent is right after a start or a clear, so a
// start that grew is seen. A start = the first API call of a new transcript (a Start, a restart, a /clear all open a new
// file); its size = that call's input (fresh + cache write + cache read, lib/selfclear.js contextTokens' measure), read
// only when the app read that transcript from its first byte (a long one tailed mid-file has no first call to see).
//
// Kept per agent in the store as [{ sid, at, tokens }] (sid = the transcript's session id, so a re-read never counts a
// start twice), the last 7 days only. Shown on the ring's hover ("started at 54k"); the weekly self-check names an agent
// whose newest start is more than 20% above the median of its earlier starts that week. Numbers only: never a path or
// a word of the chat. Pure.

const DAY_MS = 24 * 3600000;
const WINDOW_MS = 7 * DAY_MS;
const MAX_KEPT = 60;      // per agent: a busy week of clears is well under this
const MIN_EARLIER = 3;    // earlier starts needed before a median means anything
const OVER = 0.2;         // newest more than 20% above that median

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

// A ctx item's usage ({ input, cacheWrite, cacheRead, output }) → the call's input size; 0 when there is none.
const startTokens = (usage) => (usage && typeof usage === "object" ? num(usage.input) + num(usage.cacheWrite) + num(usage.cacheRead) : 0);

// list + one start → the new list (same list when nothing changes): one per sid, oldest first, last 7 days, capped.
function record(list, entry, now) {
  const prev = Array.isArray(list) ? list : [];
  if (!entry || !entry.sid || !(entry.tokens > 0) || !Number.isFinite(entry.at)) return prev;
  if (prev.some((e) => e && e.sid === entry.sid)) return prev;
  const since = now - WINDOW_MS;
  return [...prev.filter((e) => e && e.at >= since), { sid: String(entry.sid), at: entry.at, tokens: Math.round(entry.tokens) }]
    .filter((e) => e.at >= since).sort((a, b) => a.at - b.at).slice(-MAX_KEPT);
}

function median(nums) {
  const s = nums.filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// "54k" (one decimal under 10k: "8.2k").
const kLabel = (n) => (n < 10000 ? (Math.round(n / 100) / 10).toFixed(1).replace(/\.0$/, "") : String(Math.round(n / 1000))) + "k";

// list → { latest, median, over, earlier } for the last 7 days as of now. median: of the starts before the newest (null
// with fewer than MIN_EARLIER); over: the newest is more than 20% above it.
function judge(list, now) {
  const since = now - WINDOW_MS;
  const inWeek = (Array.isArray(list) ? list : []).filter((e) => e && e.at >= since && e.tokens > 0);
  if (!inWeek.length) return { latest: null, median: null, over: false, earlier: 0 };
  const latest = inWeek[inWeek.length - 1], earlier = inWeek.slice(0, -1);
  const med = earlier.length >= MIN_EARLIER ? median(earlier.map((e) => e.tokens)) : null;
  return { latest, median: med, over: med != null && latest.tokens > med * (1 + OVER), earlier: earlier.length };
}

// The ring's hover addition: "started at 54k", or "" with no start seen this week.
function tipOf(list, now) {
  const j = judge(list, now);
  return j.latest ? `started at ${kLabel(j.latest.tokens)}` : "";
}

module.exports = { WINDOW_MS, MIN_EARLIER, OVER, startTokens, record, median, kLabel, judge, tipOf };
