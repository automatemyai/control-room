"use strict";
// Start-read meter (SPEC "Lean start" › Start-read meter): how big each agent is right after a start or a clear, so a
// start that grew is seen. A start = the first API call of a new transcript (a Start, a restart, a /clear all open a new
// file); its size = that call's input (fresh + cache write + cache read, lib/selfclear.js contextTokens' measure), read
// only when the app read that transcript from its first byte (a long one tailed mid-file has no first call to see).
//
// Kept per agent in the store as [{ sid, at, tokens, shape }] (sid = the transcript's session id, so a re-read never
// counts a start twice), the last 7 days only. Shown on the ring's hover ("started at 54k"); the weekly self-check names
// an agent whose newest start is more than 20% above the median of its earlier LIKE starts that week. Numbers only:
// never a path or a word of the chat. Pure.
//
// Like starts (measured 2026-12-10: one agent's starts sat at 22k, 31k and 36k with its own files unchanged): Claude
// Code adds its own lists to the first call, or only to the second: the tools still to load, the agent types, the
// connectors' notes, the skills, the auto-mode rules. Which of them made the first call, and how many connectors were
// up, moves a start by thousands of tokens that no file of the user's explains. A start's shape names what rode along;
// only starts of one shape are compared. A start stored before shapes were kept has none and is never compared.

const DAY_MS = 24 * 3600000;
const WINDOW_MS = 7 * DAY_MS;
const MAX_KEPT = 60;      // per agent: a busy week of clears is well under this
const MIN_EARLIER = 3;    // earlier starts needed before a median means anything
const OVER = 0.2;         // newest more than 20% above that median

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

// A ctx item's usage ({ input, cacheWrite, cacheRead, output }) → the call's input size; 0 when there is none.
const startTokens = (usage) => (usage && typeof usage === "object" ? num(usage.input) + num(usage.cacheWrite) + num(usage.cacheRead) : 0);

// What Claude Code itself attaches before a transcript's first call, by attachment type → the shape's letter. The two
// whose size follows the connectors that were up (not the user's files) carry it, in thousands of characters.
const RIDERS = { auto_mode_rules: "r", deferred_tools_delta: "d", agent_listing_delta: "a", mcp_instructions_delta: "m", skill_listing: "s" };
const SIZED = new Set(["deferred_tools_delta", "mcp_instructions_delta"]);
const MAX_SHAPE_LINE = 200000;

// Feed a transcript's raw lines in order, from its first byte: state = newShape(); shapeFeed(state, lines); state.done
// once its first call is passed; shapeText(state) → "a d12 m12 r s", or "-" when nothing rode along. Reads only each
// attachment's type and the line's length.
const newShape = () => ({ done: false, parts: {} });
function shapeFeed(state, lines) {
  if (!state || state.done) return state;
  for (const line of lines || []) {
    if (typeof line !== "string") continue;
    if (line.includes('"type":"assistant"') && line.includes('"usage"')) { state.done = true; break; }
    if (line.length > MAX_SHAPE_LINE || !line.includes('"type":"attachment"')) continue;
    let o; try { o = JSON.parse(line); } catch { continue; }
    const type = o && o.type === "attachment" && o.attachment && o.attachment.type;
    if (typeof type !== "string" || !Object.hasOwn(RIDERS, type)) continue;
    state.parts[type] = (state.parts[type] || 0) + line.length;
  }
  return state;
}
function shapeText(state) {
  const parts = state && state.parts ? Object.keys(state.parts) : [];
  if (!parts.length) return "-";
  return parts.map((t) => RIDERS[t] + (SIZED.has(t) ? Math.round(state.parts[t] / 1000) : "")).sort().join(" ");
}

// list + one start → the new list (same list when nothing changes): one per sid, oldest first, last 7 days, capped.
function record(list, entry, now) {
  const prev = Array.isArray(list) ? list : [];
  if (!entry || !entry.sid || !(entry.tokens > 0) || !Number.isFinite(entry.at)) return prev;
  if (prev.some((e) => e && e.sid === entry.sid)) return prev;
  const since = now - WINDOW_MS;
  const kept = { sid: String(entry.sid), at: entry.at, tokens: Math.round(entry.tokens) };
  if (typeof entry.shape === "string" && entry.shape) kept.shape = entry.shape.slice(0, 40);
  return [...prev.filter((e) => e && e.at >= since), kept]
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

// list → { latest, median, over, earlier } for the last 7 days as of now. median: of the starts before the newest that
// have its shape (null with fewer than MIN_EARLIER, or when the newest has no shape); over: the newest is more than 20%
// above it.
function judge(list, now) {
  const since = now - WINDOW_MS;
  const inWeek = (Array.isArray(list) ? list : []).filter((e) => e && e.at >= since && e.tokens > 0);
  if (!inWeek.length) return { latest: null, median: null, over: false, earlier: 0 };
  const latest = inWeek[inWeek.length - 1], earlier = latest.shape ? inWeek.slice(0, -1).filter((e) => e.shape === latest.shape) : [];
  const med = earlier.length >= MIN_EARLIER ? median(earlier.map((e) => e.tokens)) : null;
  return { latest, median: med, over: med != null && latest.tokens > med * (1 + OVER), earlier: earlier.length };
}

// The ring's hover addition: "started at 54k", or "" with no start seen this week.
function tipOf(list, now) {
  const j = judge(list, now);
  return j.latest ? `started at ${kLabel(j.latest.tokens)}` : "";
}

module.exports = { WINDOW_MS, MIN_EARLIER, OVER, startTokens, newShape, shapeFeed, shapeText, record, median, kLabel, judge, tipOf };
