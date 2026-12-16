"use strict";
// Workflows (SPEC "Workflows"): the pure rules. A workflow is a named process with steps, one lead agent and helpers.
// The user's config lists each workflow (`workflows`: id, the strip's name, the folder its run files live in); the
// lead writes one small JSON file per RUN there, and every run whose status is "open" gets its own strip. Control
// Room only reads: nothing here, or in main.js, writes a file, drives a step or reaches an agent.

const { runAgo } = require("../../lib/ui");
const DAY = 86400000;
const ID = /^[a-z][a-z0-9-]{0,39}$/;
const MAX_WORKFLOWS = 12, MAX_STEPS = 100, MAX_HELPERS = 40, MAX_WAITING = 20, MAX_STRIPS = 8;
const STATUSES = ["open", "closed", "cancelled"];
const STEP_STATUSES = ["todo", "current", "done", "skipped", "blocked"];

// One line of at most `max` characters (control characters and line breaks become spaces), else "".
function line(v, max) {
  if (typeof v !== "string" && typeof v !== "number") return "";
  return String(v).replace(/[\x00-\x1f\x7f\u{2028}\u{2029}]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

// The config's `workflows`: up to 12 of { id (lower-case letters, digits, dashes), name (the strip's words, at most
// 40), dir (absolute, no ".." part) }, the first of each id; anything else is dropped.
function parseWorkflows(v) {
  const out = [];
  for (const w of Array.isArray(v) ? v : []) {
    if (!w || typeof w !== "object" || Array.isArray(w)) continue;
    const name = line(w.name, 40), dir = typeof w.dir === "string" ? w.dir : "";
    if (typeof w.id !== "string" || !ID.test(w.id) || !name || out.some((o) => o.id === w.id)) continue;
    if (!dir.startsWith("/") || dir.length > 1024 || /\0/.test(dir) || dir.split("/").includes("..")) continue;
    out.push({ id: w.id, name, dir: dir.length > 1 ? dir.replace(/\/+$/, "") : dir });
    if (out.length === MAX_WORKFLOWS) break;
  }
  return out;
}

// A count the lead wrote as a number or as the list itself: a whole number ≥ 0, else null.
function count(v) {
  const n = Array.isArray(v) ? v.length : v;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}

// A time the lead wrote as an ISO string or as milliseconds: ms, else null.
function when(v) {
  const t = typeof v === "number" ? v : typeof v === "string" && v ? Date.parse(v) : NaN;
  return Number.isFinite(t) && t > 0 ? t : null;
}

// One run file's text → the run, or null when it is not one (bad JSON, not an object, another workflow's file, no
// known status). Unknown fields are ignored, so a lead may keep its own beside these. `file` is the file's name
// without ".json": the run id when the file states none.
function parseRun(text, entry, file) {
  let j;
  try { j = JSON.parse(text); } catch { return null; }
  if (!j || typeof j !== "object" || Array.isArray(j) || !STATUSES.includes(j.status)) return null;
  if (j.workflow != null && j.workflow !== entry.id) return null;
  const steps = (Array.isArray(j.steps) ? j.steps : []).filter((s) => s && typeof s === "object" && !Array.isArray(s)).slice(0, MAX_STEPS).map((s) => ({
    id: line(s.id, 40), title: line(s.title, 60), status: STEP_STATUSES.includes(s.status) ? s.status : "todo",
    appliesTo: count(s.applies_to), done: count(s.done), retry: count(s.retry) || 0, startedAt: when(s.started_at) }));
  const helpers = (Array.isArray(j.helpers) ? j.helpers : []).map((h) => (typeof h === "string" ? { name: h } : h))
    .filter((h) => h && typeof h === "object" && line(h.name, 40)).slice(0, MAX_HELPERS)
    .map((h) => ({ name: line(h.name, 40), state: line(h.state, 40), for: line(h.for, 80) }));
  const waiting = (Array.isArray(j.waiting_on) ? j.waiting_on : []).filter((w) => w && typeof w === "object" && line(w.who, 40)).slice(0, MAX_WAITING)
    .map((w) => ({ who: line(w.who, 40), step: line(w.step, 40), what: line(w.what, 200), since: when(w.since) }));
  return { workflow: entry.id, runId: line(j.run_id, 60) || line(file, 60), title: line(j.title, 60), status: j.status,
    lead: line(j.lead, 40), helpers, currentStep: line(j.current_step, 40), steps, waiting, updatedAt: when(j.updated_at), startedAt: when(j.started_at) };
}

// The step the run is on: the one `current_step` names, else the first marked current; -1 when neither.
function currentIndex(run) {
  const byId = run.currentStep ? run.steps.findIndex((s) => s.id === run.currentStep) : -1;
  return byId >= 0 ? byId : run.steps.findIndex((s) => s.status === "current");
}

const plural = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;

// One open run → its strip. o: { now, leadTurnAt (the lead's last finished turn, ms; null when Control Room does
// not know the lead: then now), mtime (the file's, when it states no updated_at) }.
//   name   "Release · 4.2"            the workflow's name and the run (its title, else its id)
//   pos    "Step 5 of 11"             the current step's place
//   line   "Gates · 5 of 7 · retry 2" the current step's title, its count, "blocked", its retry
//   count  "5 of 7"                   `done` of `applies_to`: what THAT step applies to, never the whole roster
//   needs  true while waiting_on names the user; `what` is the first thing it waits for
//   stale  the file is older than its lead's last turn by a day: drawn as stale, not as truth
//   segs   one letter per step for the bar: d done, s skipped, c current, b blocked, t to do
//   stepFor "12m"   since the current step's `started_at`; total "1h 48m" since the run's `started_at`; wait "47m" since
//           the earliest `since` among the rows waiting on the user. Each "" when the lead wrote no such time, when
//           the time is ahead of now, or on a stale strip (its clock would count a run nobody is moving).
function stripOf(run, entry, o = {}) {
  const i = currentIndex(run), step = i >= 0 ? run.steps[i] : null;
  const updated = run.updatedAt || o.mtime || 0, ref = o.leadTurnAt || o.now || 0;
  const stale = !!updated && ref - updated > DAY;
  const count = !stale && step && step.appliesTo ? `${Math.min(step.done || 0, step.appliesTo)} of ${step.appliesTo}` : "";
  const parts = [];
  if (step) {
    if (step.title) parts.push(step.title);
    if (count) parts.push(count);
    if (step.status === "blocked") parts.push("blocked");
    if (step.retry) parts.push(`retry ${step.retry}`);
  }
  const mine = run.waiting.filter((w) => w.who.toLowerCase() === "user");
  const days = stale ? Math.max(1, Math.floor(((o.now || ref) - updated) / DAY)) : 0;
  const since = (t) => (!stale && t && o.now ? runAgo(o.now - t) : "");
  const waits = mine.map((w) => w.since).filter(Boolean);
  return {
    key: `${entry.id}/${run.runId}`, name: [entry.name, run.title || run.runId].filter(Boolean).join(" · "),
    pos: !stale && step ? `Step ${i + 1} of ${run.steps.length}` : "",
    line: stale ? `No update in ${plural(days, "day")}` : parts.join(" · "), count,
    needs: mine.length > 0, what: (mine[0] && mine[0].what) || "", stale,
    stepFor: since(step && step.startedAt), total: since(run.startedAt), wait: waits.length ? since(Math.min(...waits)) : "",
    lead: run.lead, helpers: run.helpers.map((h) => (h.state ? `${h.name} (${h.state})` : h.name)),
    segs: run.steps.map((s, n) => (n === i ? (s.status === "blocked" ? "b" : "c") : s.status === "done" ? "d" : s.status === "skipped" ? "s" : s.status === "blocked" ? "b" : "t")).join(""),
  };
}

// Every open run, in config order then by run id, at most 8.
function stripsOf(found, o = {}) {
  const out = [];
  for (const { entry, runs } of found) {
    for (const r of runs.filter((x) => x.run.status === "open").sort((a, b) => a.run.runId.localeCompare(b.run.runId, "en", { numeric: true }))) {
      out.push(stripOf(r.run, entry, { now: o.now, mtime: r.mtime, leadTurnAt: o.leadTurnAt ? o.leadTurnAt(r.run.lead) : null }));
    }
  }
  return out.slice(0, MAX_STRIPS);
}

module.exports = { DAY, MAX_STRIPS, parseWorkflows, parseRun, currentIndex, stripOf, stripsOf };
