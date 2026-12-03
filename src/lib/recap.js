"use strict";
// The daily recap (SPEC "Today"): per lane, for today (Central): turns finished, time spent working, and the tokens
// its replies used, from the transcript's own usage rows. Claude Code reports plan use (the 5-hour and weekly %)
// for the whole account only, so a lane's share of the plan is NOT known; the recap shows each lane's share of
// today's tokens instead and says so. Pure; main feeds it every transcript item and keeps its state in the store.
//
// Each lane counts an item once: items at or before its `upTo` time were counted already (an app restart re-reads
// the transcript's tail), and the usage rows Claude Code repeats for each block of one reply count once (`msg`:
// a later row of the same reply adds only what grew).

const TZ = require("./central.js").TZ; // the Mac's zone
const MAX_TURN_MS = 3 * 60 * 60 * 1000; // a turn "longer" than this lost its end (a crash): counted as this

const dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const dayOf = (ts) => dayFmt.format(new Date(ts)); // "2026-11-04"

const emptyLane = () => ({ turns: 0, workMs: 0, input: 0, cacheWrite: 0, cacheRead: 0, output: 0, upTo: 0, from: 0, open: 0, msg: "", mu: null });
const FIELDS = ["input", "cacheWrite", "cacheRead", "output"];

function createRecap(saved, now = Date.now()) {
  const day = dayOf(now);
  if (saved && saved.day === day && saved.lanes && typeof saved.lanes === "object") {
    const lanes = {};
    for (const [k, l] of Object.entries(saved.lanes)) lanes[k] = { ...emptyLane(), ...l };
    return { day, lanes };
  }
  return { day, lanes: {} };
}

const num = (v) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);

// Returns true when the recap changed. A new Central day starts it over.
function applyRecapItem(state, key, it) {
  if (!state || !it || !Number.isFinite(it.ts)) return false;
  const d = dayOf(it.ts);
  if (d < state.day) return false;
  if (d > state.day) { state.day = d; state.lanes = {}; }
  const l = state.lanes[key] || (state.lanes[key] = emptyLane());
  if (it.ts <= l.upTo) return false;
  let changed = false;
  const start = () => { if (!l.from) l.from = it.ts; };
  if (it.kind === "ctx" && it.usage) {
    const same = !!it.msg && it.msg === l.msg && l.mu;
    const mu = {};
    for (const f of FIELDS) {
      mu[f] = num(it.usage[f]);
      const add = same ? Math.max(0, mu[f] - (l.mu[f] || 0)) : mu[f];
      l[f] += add;
      if (same) mu[f] = Math.max(mu[f], l.mu[f] || 0);
    }
    l.msg = it.msg || ""; l.mu = mu;
    start(); changed = true;
  } else if ((it.kind === "user" && !it.midTurn) || (it.kind === "note" && it.peer && it.from && !it.idle)) {
    if (!l.open) l.open = it.ts; // a turn starts with the user's message or a peer's
    start(); changed = true;
  } else if (it.kind === "stophook" && !it.blocked && l.open) {
    l.turns += 1; l.workMs += Math.min(MAX_TURN_MS, Math.max(0, it.ts - l.open)); l.open = 0;
    changed = true;
  }
  if (changed) l.upTo = it.ts;
  return changed;
}

const tokensOf = (l) => l.input + l.cacheWrite + l.output; // cache reads left out: they are re-reads, not new work

// → { day, from, total, lanes: [{ key, name, turns, workMs, tokens, output, cacheRead, share }] } busiest first;
// `working` (key → since) adds the turn in progress to time working. share is of today's tokens (0–100).
function recapView(state, names = {}, working = {}, now = Date.now()) {
  const lanes = [];
  let total = 0, from = 0;
  const today = dayOf(now);
  // Nothing has happened since midnight yet: yesterday's numbers are not today's.
  const src = state && state.day === today ? state.lanes : {};
  for (const [k, l] of Object.entries(src)) {
    const live = l.open && working[k] ? Math.min(MAX_TURN_MS, Math.max(0, now - l.open)) : 0;
    const row = { key: k, name: names[k] || k, turns: l.turns, workMs: l.workMs + live, tokens: tokensOf(l), output: l.output, cacheRead: l.cacheRead };
    if (!row.turns && !row.tokens && !row.workMs) continue;
    total += row.tokens;
    if (l.from && (!from || l.from < from)) from = l.from;
    lanes.push(row);
  }
  for (const r of lanes) r.share = total ? Math.round((r.tokens / total) * 1000) / 10 : 0;
  lanes.sort((a, b) => b.tokens - a.tokens || b.workMs - a.workMs);
  return { day: today, from, total, lanes };
}

module.exports = { TZ, dayOf, createRecap, applyRecapItem, recapView };
