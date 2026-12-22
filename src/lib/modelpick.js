"use strict";
// The model switch's file half (SPEC "Model switch"). With a lanes watchdog (config watchdogDir) Control Room never
// restarts a lane itself (without one it does, main.js selfSwitch, pick.self): it writes <watchdogDir>/model-requests/<slug>.json and the lanes watchdog, the only restarter,
// relaunches the lane with --model when it is idle, then writes model-results/<same file>. Keyed by the session's
// NAME ("B: Platform & Invoicing"): a /clear changes the id before the request runs.

const fs = require("fs");
const path = require("path");
const { MODEL_PICKS, modelMatches, modelPickLabel } = require("./ui");

const OK_WAIT_MS = 5 * 60000;   // after ok, the lane's own report has this long to show the new model
const ERR_SHOW_MS = 2 * 60000;  // a failure stays on the label this long
const GIVE_UP_MS = 40 * 60000;  // the watchdog fails a request at 30 min; past this nothing will answer
const NUDGE_EVERY_MS = 10000;   // while a fresh pick waits, the watchdog is started this often (its own beat is 60 s)
const NUDGE_FOR_MS = 3 * 60000; // after this a still-busy lane is left to the watchdog's own beat

const slug = (name) => String(name || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "lane";
const isPick = (m) => MODEL_PICKS.some((x) => x.alias === m);

// Atomic (tmp + rename; the tmp name never ends in .json, the only files the watchdog reads). → { file, requestedAt }.
function writeRequest(dir, { name, sessionId, model }, now = Date.now()) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = `${slug(name)}.json`, out = path.join(dir, file), tmp = `${out}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ name, sessionId, model, requestedAt: new Date(now).toISOString() }), { mode: 0o600 });
  fs.renameSync(tmp, out);
  return { file, requestedAt: now };
}

function readResult(dir, file) {
  try { const r = JSON.parse(fs.readFileSync(path.join(dir, path.basename(file)), "utf8")); return r && typeof r === "object" ? r : null; } catch { return null; }
}

// One lane's pick after a poll. pick: { want, file, requestedAt, result? } | null; result: the watchdog's file or null;
// laneModel: what the lane reports (status line id, else the transcript). → the next pick, or null when it is over.
function settle(pick, result, laneModel, now) {
  if (!pick) return null;
  if (pick.result) {
    if (pick.result.ok) return modelMatches(pick.want, laneModel) || now - pick.result.at > OK_WAIT_MS ? null : pick;
    return now - pick.result.at > ERR_SHOW_MS ? null : pick;
  }
  const at = result ? Date.parse(result.at) : NaN;
  if (result && result.model === pick.want && at >= pick.requestedAt) {
    const ok = result.ok === true;
    return { ...pick, result: ok ? { ok, at: now } : { ok, at: now, error: String(result.error || "The switch failed.").slice(0, 200) } };
  }
  if (now - pick.requestedAt > GIVE_UP_MS) return { ...pick, result: { ok: false, at: now, error: pick.self ? "The lane never went idle, so it wasn't restarted." : "The lanes watchdog never answered." } };
  return pick;
}

// Is any pick still worth hurrying? Unanswered and fresh. The watchdog restarts a lane only when two ticks in a row
// see it idle with the same prompt, so ticks 10 s apart turn a 1-2 min switch into 10-20 s.
function wantsNudge(picks, now) {
  return Object.values(picks || {}).some((p) => p && !p.result && now - p.requestedAt >= 0 && now - p.requestedAt < NUDGE_FOR_MS);
}

// The lane's model-switch log (store modelSwitches[key], newest last, at most MAX_SWITCH_LOG): the watchdog's ok result
// for the lane is added once (by its time). A switch keeps the conversation (--resume), so no new transcript and no
// divider: the chat shows each as a note line at its time, "Switched to Fable" (ruled 2:05 PM CST 2026-12-07).
const MAX_SWITCH_LOG = 20;
const LABEL = { haiku: "Haiku" }; // plus every pick (ui.js MODEL_PICKS): "Opus", "Opus 5.5" …
for (const m of MODEL_PICKS) LABEL[m.alias] = modelPickLabel(m.alias);
function logSwitch(list, result) {
  const log = Array.isArray(list) ? list : [];
  const at = result ? Date.parse(result.at) : NaN;
  if (!result || result.ok !== true || !LABEL[result.model] || !Number.isFinite(at) || log.some((e) => e && e.at === at)) return log;
  return [...log, { at, to: result.model }].slice(-MAX_SWITCH_LOG);
}
// → mergeNotes' events: { at, text, id }.
const switchNotes = (list) => (Array.isArray(list) ? list : []).filter((e) => e && LABEL[e.to] && Number.isFinite(e.at))
  .map((e) => ({ at: e.at, text: `Switched to ${LABEL[e.to]}`, id: `model-switch:${e.at}` }));

// selfSwitch's choice (main.js, no lanes watchdog), pure: each waiting pick of its own whose lane runs, is idle, is not
// already restarting and has no result newer than the ask → [{ key, want, lane }]. The lane carries the session id
// Control Room sees NOW (a /clear since the pick changed it; the watchdog's twin finds the lane by name, not a stale id).
// ctx: { running: Set, isRunning(key), idle(key), results: { key: { at } }, session(key) → { sessionId, cwd }, pane(key),
// name(key) }
function selfDue(picks, ctx) {
  const out = [];
  for (const [key, p] of Object.entries(picks || {})) {
    if (!p || !p.self || p.result || ctx.running.has(key) || !ctx.isRunning(key) || !ctx.idle(key)) continue;
    const r = ctx.results[key];
    if (r && Date.parse(r.at) >= p.requestedAt) continue;
    const s = ctx.session(key) || {};
    out.push({ key, want: p.want, lane: { key, pane: ctx.pane(key), sessionId: s.sessionId, cwd: s.cwd, name: ctx.name(key) } });
  }
  return out;
}

module.exports = { selfDue, logSwitch, switchNotes, MAX_SWITCH_LOG, wantsNudge, NUDGE_EVERY_MS, NUDGE_FOR_MS, slug, isPick, writeRequest, readResult, settle, OK_WAIT_MS, ERR_SHOW_MS, GIVE_UP_MS };
