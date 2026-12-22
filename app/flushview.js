"use strict";
// The flush view's core half (SPEC "Flush view"). The view itself is the flush add-on
// (src/addons/flush/renderer.js): it redeclares the `function` shims below with the real ones (a later classic script's
// function declaration replaces the global), so with the add-on off every caller (app.js, compose.js, bcast.js,
// bcast-replies.js, compact.js, themer.js) sees no flush: the two plain groups, no stage lines, no composer lock.
// Kept in core: `flush` (snapshot().flush, set by app.js takeState; null without the add-on), the lock icon the composer
// and broadcast draw, and FLIP (rows and group headers slide to new places across rebuilds).

ICON.lock = '<svg class="lock" width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="3" y="7" width="10" height="7" rx="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/></svg>';

let flush = null; // the derived view from main, or null

// ---------- shims the add-on replaces (keep each a `function` declaration: a const cannot be replaced) ----------

function flushMode() { return null; }       // "grouped" | "done" | null
function flushLane() { return null; }       // this agent's place in the flush, or null (its normal row)
function lockOf() { return ""; }            // the lock stage's name while the lane is held, else ""
function lockWhy() { return null; }         // { line, full, wait } for the composer's lock line, or null
function flushGroups() { return null; }     // the flush's sidebar groups while grouped, else null
function stageHtml() { return ""; }         // the row's stage line, "" for a normal row
function stageClass() { return ""; }        // the row's stage classes
function renderTracker() {}                 // the tracker atop the sidebar
function afterFlushState() {}               // held "Send when free" messages go out once their lane is free

// A lane's stage words, the same on the desktop rows and the phone's Flush screen: "Waiting on commit", "Needs you".
function stageText(l) {
  return l.stage;
}

// Sidebar groups: the flush's while grouped (the add-on), else the two config groupNames headings.
function railGroups() {
  const g = flushGroups();
  if (!g) return [[groupNames.agents, roster.filter((a) => !a.desk)], [groupNames.desk, roster.filter((a) => a.desk)]].map(([label, list]) => ({ label, list })).filter((g) => g.list.length);
  return g;
}

// ---------- FLIP: rows and group headers slide to their new places across rebuilds ----------

const FLIP_MS = 600, FLIP_EASE = "cubic-bezier(.2,.8,.2,1)";
const flipAt = {}; // key → the slide in flight
const flipKey = (el) => el.dataset.id ? "r:" + el.dataset.id : "g:" + el.dataset.gid;
const flipEls = () => document.querySelectorAll("#rows .row[data-id], #rows .group[data-gid]");

function flipMeasure() {
  const m = {};
  flipEls().forEach((el) => { m[flipKey(el)] = el.getBoundingClientRect().top; });
  return m;
}

// before: positions as drawn (mid-slide included). A slide whose target has not moved is replayed from where it
// was (since = its start), so the 4×/s sidebar rebuilds never restart or snap it.
function flipPlay(before) {
  if (Motion.reduced()) return;
  const t = performance.now();
  flipEls().forEach((el) => {
    const k = flipKey(el), top = el.getBoundingClientRect().top, was = before[k];
    let f = flipAt[k];
    if (f && (t - f.t >= FLIP_MS || Math.abs(f.top - top) > 1)) { delete flipAt[k]; f = null; }
    if (!f && was !== undefined && Math.abs(was - top) > 1) f = flipAt[k] = { dy: was - top, t, top };
    if (!f && was === undefined && el.dataset.gid) f = flipAt[k] = { fade: true, t, top };
    if (!f) return;
    const frames = f.fade ? [{ opacity: 0 }, { opacity: 1 }] : [{ transform: `translateY(${f.dy}px)` }, { transform: "none" }];
    Motion.play(el, frames, { dur: FLIP_MS, since: f.t, easing: FLIP_EASE });
  });
}
