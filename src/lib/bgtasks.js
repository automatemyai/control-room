"use strict";
// Background tasks (shells, monitors) a lane is running, from its transcript items (transcript.js). Main keeps one tracker per open
// transcript beside the sub-agents one (subagents.js); a new transcript, a tailer reset or a new Claude pid empties it.
//
// Measured on Claude Code 2.1.285 transcripts (2026-11-05, shapes only): a Bash call with input.run_in_background
// true comes back at once with toolUseResult.backgroundTaskId (e.g. "bbis5ata7"; the text says "Command running in
// background with ID: …"). It ends at the <task-notification> whose <task-id> is that id (status completed, killed or
// failed; a user row with origin.kind "task-notification" and/or a queued_command attachment; <tool-use-id> names the
// call), or when the lane calls TaskStop { task_id } (KillShell { shell_id } on older versions). A lane whose shell
// runs is "busy" to Claude Code, so the project's watchdog will not restart it (2026-11-05: 25+ minutes after a switch).

const MAX_AGE_MS = 6 * 60 * 60 * 1000; // a task with no end seen in 6 hours is history (its end fell outside the tail)

const MAX_FG = 50; // running foreground commands remembered at once

const createBg = () => new Map(); // toolId -> { toolId, taskId, description, since }

// Feeds one item; true when the set changed. bg.lastAt: the newest such change's row time (bgCount).
function applyBgItem(bg, it, now = Date.now()) {
  const changed = applyBgRow(bg, it, now);
  if (changed) bg.lastAt = Math.max(bg.lastAt || 0, Number.isFinite(it.ts) ? it.ts : now);
  return changed;
}
function applyBgRow(bg, it, now) {
  if (!it || typeof it !== "object") return false;
  if (it.kind === "tool" && it.bg && it.toolId) {
    if (bg.has(it.toolId)) return false;
    bg.set(it.toolId, { toolId: it.toolId, taskId: null, description: it.summary || "", since: it.ts || now, browser: !!it.hold });
    return true;
  }
  if (it.kind === "tool" && it.stopId) return endTask(bg, it.stopId, null);
  // A command that began in the foreground can be moved to the background while it runs: the user's Background button,
  // its time limit, or a message for the agent. Its result then carries the task's id (measured 2026-12-29: the same
  // toolUseResult.backgroundTaskId, no run_in_background on the call), so running Bash calls are remembered by id.
  if (it.kind === "tool" && it.name === "Bash" && it.toolId) {
    if (!bg.fg) bg.fg = new Map();
    bg.fg.set(it.toolId, { description: it.summary || "", since: it.ts || now });
    if (bg.fg.size > MAX_FG) bg.fg.delete(bg.fg.keys().next().value); // calls whose result never came
    return false;
  }
  if (it.kind === "result" && it.toolId && bg.fg && bg.fg.has(it.toolId)) {
    const c = bg.fg.get(it.toolId);
    bg.fg.delete(it.toolId);
    if (!it.bgTaskId || it.error) return false;
    bg.set(it.toolId, { toolId: it.toolId, taskId: it.bgTaskId, description: c.description, since: c.since, browser: false });
    return true;
  }
  if (it.kind === "result" && it.toolId && bg.has(it.toolId)) {
    const t = bg.get(it.toolId);
    if (it.bgTaskId && !it.error) { if (t.taskId === it.bgTaskId) return false; t.taskId = it.bgTaskId; return true; }
    bg.delete(it.toolId); // it ran in the foreground after all, or the launch failed
    return true;
  }
  if (it.kind === "taskdone") {
    // Every end is kept by id, tracked or not: a task this transcript never saw start (one from before a /clear) still
    // ends the Stop's count for it (bgCount; G's row kept "1 task" after its ghost completed, 2026-11-19).
    if (it.taskId) { if (!bg.ended) bg.ended = new Map(); bg.ended.set(it.taskId, Number.isFinite(it.ts) ? it.ts : now); }
    return endTask(bg, it.taskId, it.toolUseId);
  }
  return false;
}

// The Stop's ids that ended after that Stop (a task-notification since): they no longer run.
function endedSince(bg, stop) {
  if (!bg || !bg.ended || !stop || !Array.isArray(stop.bgIds)) return [];
  return stop.bgIds.filter((id) => bg.ended.has(id) && bg.ended.get(id) >= stop.at);
}

function endTask(bg, taskId, toolUseId) {
  for (const [k, t] of bg) {
    if ((taskId && t.taskId === taskId) || (toolUseId && k === toolUseId)) { bg.delete(k); return true; }
  }
  return false;
}

// Drops tasks older than maxAge; true when any went.
function pruneBg(bg, now = Date.now(), maxAge = MAX_AGE_MS) {
  let gone = false;
  for (const [k, t] of bg) if (now - t.since > maxAge) { bg.delete(k); gone = true; }
  return gone;
}

// For the snapshot: oldest first; the chat's own one-line summary (its description, else its command) and times.
function listBg(bg) {
  return [...bg.values()].sort((a, b) => a.since - b.since).map((t) => ({ id: t.taskId || t.toolId, description: t.description, since: t.since, browser: !!t.browser }));
}

// How many background tasks the lane runs now. stop: the lane's newest Stop (lib/state.js lastStop): its bgTasks (the
// hook's count of Claude Code's own background_tasks) wins when it is newer than the transcript's last background-task
// row and from the running process (at or after since, its start; a Stop before a restart counts tasks that died with
// it). Otherwise, or from an older hook (no count), the transcript's tracker.
function bgCount(bg, stop, since = 0) {
  const tracked = bg ? bg.size : 0;
  if (!stop || !Number.isInteger(stop.bgTasks) || !Number.isFinite(stop.at) || stop.at < since) return tracked;
  return stop.at > ((bg && bg.lastAt) || 0) ? Math.max(0, stop.bgTasks - endedSince(bg, stop).length) : tracked;
}

// The row's list, padded to the lane's own count: a task the transcript never showed (one started before the tracker
// opened, or a kind it does not parse) still shows as "Background task" (2026-11-14: the Integrator's Stop said 1 task
// and its row showed none). list: listBg's; n: bgCount's. ids: the Stop's own task ids (lastStop.bgIds, the hook's bg_list):
// a pad names the first id the list lacks ("Background task bw90rdlow"), so a ghost from before a clear can be told apart.
// names: the Stop's descriptions by id (lastStop.bgNames, 12-07): a pad with one shows it instead of the id.
function withCount(list, n, ids, names) {
  const out = Array.isArray(list) ? list.slice() : [];
  const have = new Set(out.map((t) => t && t.id)); // an ended id never reaches here: bgCount already took it off n
  const spare = (Array.isArray(ids) ? ids : []).filter((id) => typeof id === "string" && id && !have.has(id));
  for (let i = out.length; i < (Number.isInteger(n) ? n : 0); i++) {
    const id = spare.shift();
    const named = id && names && typeof names[id] === "string" && names[id] ? names[id] : null;
    out.push(id ? { id, description: named || `Background task ${id}`, since: null, browser: false } : { id: `untracked-${i}`, description: "Background task", since: null, browser: false });
  }
  return out;
}

// An Artifact publish auto-arms a live-updates watch (task_type monitor_ws, "… (auto-armed on publish)") whose id never
// enters the transcript. The harness owns it and it survives /clear, so it is never the lane's task: cr-ghost skips it and
// cr-hook leaves it out of the Stop's bg_tasks / bg_list (D's cleared row showed "2 tasks", both watches, 10:07 AM CST 11-20).
const AUTO_ARMED = /auto-armed on publish/i;
function harnessOwned(t) {
  if (!t || typeof t !== "object") return false;
  const kind = t.type || t.task_type || t.taskType || t.kind;
  if (kind === "monitor_ws") return true;
  return [t.description, t.command].some((s) => typeof s === "string" && AUTO_ARMED.test(s));
}

module.exports = { bgCount, harnessOwned, createBg, applyBgItem, pruneBg, listBg, withCount, MAX_AGE_MS };
