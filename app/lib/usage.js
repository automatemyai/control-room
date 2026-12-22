"use strict";
// Labels and thresholds for the context ring and the plan-usage meters (SPEC "Context ring + usage").
// Pure functions, shared with the renderer (a plain script there, so the block keeps names out of global scope).

{
const CTX_AMBER = 60; // the Context check broadcast's "past about 60% full"
const CTX_RED = 85;

// "" | "amber" | "red"
function ctxLevel(pct) {
  if (typeof pct !== "number") return "";
  return pct >= CTX_RED ? "red" : pct >= CTX_AMBER ? "amber" : "";
}

// 44098 → "44k", 1000000 → "1M", 1250000 → "1.3M"
function tokens(n) {
  if (typeof n !== "number" || !Number.isFinite(n)) return "?";
  if (n >= 1e6) return +(n / 1e6).toFixed(1) + "M";
  if (n >= 1e3) return Math.round(n / 1e3) + "k";
  return String(Math.round(n));
}

function ctxTip(c) {
  if (!c || typeof c.pct !== "number") return "";
  const of = typeof c.size === "number" ? ` (${tokens(c.tokens)} of ${tokens(c.size)} tokens)` : "";
  return `${Math.round(c.pct)}% of context used${of}${typeof c.start === "string" && c.start ? ` · ${c.start}` : ""}`; // start: lib/startread.js tipOf
}

// The self-clear bands at the default clear point (lib/selfclear.js FRACTIONS × 250k; a project's own context-size hook uses
// the same four, test/usage-hook.test.js checks when it is on this Mac): drawn as faint marks on the compact confirm's bar,
// scaled to the reading's clearAt when self-clear is on.
const LINES = [
  { k: 100, label: "100k: clears at the next piece (asks you when you're here)" },
  { k: 150, label: "150k: clears at the next step" },
  { k: 200, label: "200k: clears now when you're away" },
  { k: 250, label: "250k: clears now" },
];

// The compact confirm's bar → { used, size, pct, text, marks: [{ at (% of the bar), label }] }, or null without a size.
function ctxBar(c) {
  if (!c || typeof c.tokens !== "number" || typeof c.size !== "number" || c.size <= 0) return null;
  const pct = Math.max(0, Math.min(100, typeof c.pct === "number" ? c.pct : (c.tokens / c.size) * 100));
  const f = typeof c.clearAt === "number" && c.clearAt > 0 ? c.clearAt / 250000 : 1;
  // A listed project's own band list (c.bands, lib/selfclear.js ringCtx) fills the steps from the top; a short list
  // leaves out the mildest ones.
  const own = Array.isArray(c.bands) && c.bands.length ? c.bands : null, pad = own ? LINES.length - own.length : 0;
  const at = (l, i) => (own ? (i < pad ? null : own[i - pad]) : Math.round(l.k * 1000 * f));
  const marks = LINES.map((l, i) => ({ n: at(l, i), label: l.label }))
    .filter((l) => typeof l.n === "number").map((l) => ({ n: l.n, label: l.label.replace(/^\d+k/, tokens(l.n)) }))
    .filter((l) => l.n < c.size).map((l) => ({ at: +((l.n / c.size) * 100).toFixed(2), label: l.label }));
  return { pct, text: `${tokens(c.tokens)} of ${tokens(c.size)} tokens`, marks };
}

const CTZ = typeof module !== "undefined" && module.exports ? require("./central.js") : globalThis.CRCentral;

// Unix seconds → "resets 4:10 PM" today, else "resets Mon 8:00 AM" (Central).
function resetLabel(sec, now = Date.now()) {
  if (typeof sec !== "number" || !Number.isFinite(sec)) return "";
  const ms = sec * 1000;
  const time = CTZ.time(ms);
  return CTZ.sameDay(ms, now) ? `resets ${time}` : `resets ${CTZ.weekday(ms)} ${time}`;
}

// The meters to draw from snapshot().usage: [{ label, pct, reset }], empty when the plan reports none. A window the
// status line leaves out while the other has a reading draws 0%, "no use yet": right after the week rolled over Claude
// Code sends the week as null until the new week's first use, and the chip lost its week meter (2026-12-02 7:00 PM CST).
const NO_USE = "no use yet";
function meters(usage, now = Date.now()) {
  const has = (k) => !!(usage && usage[k] && typeof usage[k].pct === "number");
  if (!has("five_hour") && !has("seven_day")) return [];
  return [["five_hour", "Session · 5 hr"], ["seven_day", "Week"]]
    .map(([k, label]) => has(k)
      ? { label, pct: Math.max(0, Math.min(100, usage[k].pct)), reset: usage[k].justReset ? "just reset" : resetLabel(usage[k].resetsAt, now) }
      : { label, pct: 0, reset: NO_USE });
}

// The meters come from whichever agent wrote a status last (usually the Integrator), so they can be old:
// "as of 3:24 PM" (Central; "as of Nov 30, 5:21 PM" from another day) once the newest file is past 30 minutes, else "" (ruled 2026-11-05: show it only when it may really be stale).
const STALE_MS = 30 * 60 * 1000;
function asOf(usage, now = Date.now()) {
  const ts = usage && typeof usage.ts === "number" && usage.ts > 0 ? usage.ts : 0;
  if (!ts || now - ts <= STALE_MS) return "";
  return "as of " + CTZ.timeOrDate(ts, now);
}

// The usage chip's account mark (tidy-up 3+4, his yes 11:39 PM CST 2026-11-26): "jane.doe@x" → "JD", "ab@x" → "AB",
// "margaret@x" → "M" (a long one-word name keeps one letter, so ab@ and margaret@ never draw the same mark).
function initials(email) {
  const local = String(email || "").split("@")[0];
  const parts = local.split(/[._+-]+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  if (!local) return "";
  return (local.length <= 3 ? local : local[0]).toUpperCase();
}

const api = { CTX_AMBER, CTX_RED, LINES, ctxLevel, tokens, ctxTip, ctxBar, resetLabel, meters, asOf, initials };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRUsage = api;
}
