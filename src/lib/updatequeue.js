"use strict";
// Restart at next idle (SPEC "Self-check" › the Claude Code card's Restart; field report 2026-12-15: the button waited
// up to 30 s per agent and a busy agent was only skipped). The click only QUEUES every agent on an older Claude Code and
// returns at once; main's 1 s tick (main.js updateQueue) restarts each when it is idle with an empty box
// (claudeact.js restartOne: `--resume <current id>`, its launch profile, Remote Control as the row menu's restart). It
// never wakes an agent on its own. A busy agent hears it once per session (hooks/cr-context.mjs, from the marker) and
// may ask for a wake line after the restart by touching its `.wake` file.
//
// The markers ARE the queue, so a queue survives an app restart: ~/.control-room/update-wait/<pane number>.json
// { key, version, at, pid }. `<n>.wake`: the agent asked to be woken; `<n>.told`: the session ids already told;
// `<n>.pause`: when it was asked to pause its background tasks (ms). Deleted on done or drop.
//
// Background work (his design 2026-12-21: "it tells the agent to pause its tasks and when agent says ready to restart
// … control room does it"): an agent idle but for its background tasks is asked once (PAUSE_LINE, typed under the pane
// lock); once its reply says READY TO RESTART, it restarts (stopping anything left) and is woken with REARM_LINE. Pure rules here, so the tests need no app.

const DIR = "update-wait";
const WAKE_WAIT_MS = 3 * 60 * 1000; // the resumed chat must show idle with an empty box within this, else no wake
// Idle must hold this long before the restart (field report 2026-12-19: a message landed, the agent answered, and the
// restart 9 s later cut the answer off his screen). A message that lands starts a turn, so the clock starts over.
const QUIET_MS = 45 * 1000;
// /exit still saw background work the row's count missed (field report 2026-12-21: E's restart was dropped 3 times that
// morning and went only on his next tap, 40 min after its watcher stopped): it stays queued and tries again after this.
const BG_RETRY_MS = 5 * 60 * 1000;
// Once the pause ask is in its chat, its READY TO RESTART is the go: /exit is tried again only this rarely (field report
// 2026-12-22: home's 5-min /exits piled up as lines in its chat while it never answered).
const ASKED_RETRY_MS = 30 * 60 * 1000;
// The pause ask must show in its chat within this, else it is typed again (field report 2026-12-22: home's ask at
// 00:27Z is in none of its transcripts, so it never answered and every /exit bounced). At most ASK_TRIES asks.
const LAND_MS = 2 * 60 * 1000, ASK_TRIES = 3;
const PANE_RE = /^%(\d+)$/, SESSION_RE = /^[0-9a-f-]{36}$/i;
const WAKE_LINE = "[Control Room · automatic: Updated]\nRestarted on the newer Claude Code. Continue where you left off."; // the label line first (his 12-17)

const PAUSE_LINE = "[Control Room · automatic: Update waiting]\nControl Room will restart you on the newer Claude Code: the " +
  "same chat, resumed, nothing lost. Only your background tasks are holding it. Pause them now (stop any watcher, loop, " +
  "scheduled reminder or background shell, and note what to re-arm), then reply with exactly: READY TO RESTART";
const REARM_LINE = "[Control Room · automatic: Updated]\nRestarted on the newer Claude Code. Re-arm the background tasks you " +
  "paused for the restart, then continue where you left off.";
const READY_RE = /\bREADY TO RESTART\b/;

const paneNum = (pane) => { const m = PANE_RE.exec(String(pane || "")); return m ? m[1] : null; };
const files = (pane) => { const n = paneNum(pane); return n ? { marker: `${n}.json`, wake: `${n}.wake`, told: `${n}.told`, pause: `${n}.pause` } : null; };

// A marker's parsed object → it, or null when it is not one of ours.
function readMarker(o) {
  if (!o || typeof o !== "object" || Array.isArray(o)) return null;
  if (typeof o.key !== "string" || !o.key || !/^\d+\.\d+\.\d+/.test(String(o.version || "")) || !Number.isInteger(o.pid)) return null;
  return { key: o.key, version: o.version, at: Number(o.at) || 0, pid: o.pid };
}

// The click: lanes [{ key, pane, sessionId, pid, version }] (running, this Mac) and the version a restart gives →
// { queue: [{ pane, marker }], failed: [keys] }. Only the older ones; one with no pane or chat can't be queued.
function plan(lanes, target, cmp, now) {
  const out = { queue: [], failed: [] };
  for (const l of lanes || []) {
    if (!l || !l.version || cmp(l.version, target) >= 0) continue;
    if (!paneNum(l.pane) || !SESSION_RE.test(String(l.sessionId || "")) || !Number.isInteger(l.pid)) { out.failed.push(l.key); continue; }
    out.queue.push({ pane: l.pane, marker: { key: l.key, version: target, at: now, pid: l.pid } });
  }
  return out;
}

// One tick for one marker m. facts: { alive (m.pid still runs), known (the app sees the agent running in that pane
// with a session), pid (its process now), idle, idleFor (ms idle without a break) } → "go" | "wait" | "done" (another
// restart or a /exit already replaced the process) | "drop:<why>". Not yet known (the app just started) waits: a
// reloaded queue is never dropped for that. Idle under QUIET_MS waits. holdUntil (ms; /exit saw background work) waits
// until now (f.now) passes it.
function step(m, f) {
  if (!f.alive) return "drop:it stopped running.";
  if (!f.known) return "wait";
  if (f.pid !== m.pid) return "done";
  if (Number(f.holdUntil) > Number(f.now)) return "wait";
  return f.idle && Number(f.idleFor) >= QUIET_MS ? "go" : "wait";
}

// Ask marker m's agent to pause its background tasks? f: { known, pid, laneIdle, laneIdleFor (ms), bg (its task count),
// held (/exit saw background work the count missed), asked } → true once: idle but for its tasks, quiet QUIET_MS.
function askPause(m, f) {
  if (f.asked || !f.known || f.pid !== m.pid || !f.laneIdle) return false;
  if (!(Number(f.bg) > 0) && !f.held) return false;
  return Number(f.laneIdleFor) >= QUIET_MS;
}

// Did the agent answer READY TO RESTART since `since` (ms)? items: its chat items ({ kind, text, ts }).
function readyAfter(items, since) {
  if (!Array.isArray(items) || !(Number(since) > 0)) return false;
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (!it || Number(it.ts) < since) break;
    if (it.kind === "assistant" && READY_RE.test(String(it.text || ""))) return true;
  }
  return false;
}

// Did the pause ask reach its chat since `since` (ms)? items: its chat items. The ask's words, not its label (a
// button-tagged row comes back with its tag taken off).
const ASK_WORDS = "Only your background tasks are holding it.";
function askLanded(items, since) {
  if (!Array.isArray(items) || !(Number(since) > 0)) return false;
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (!it || Number(it.ts) < since) break;
    if (it.kind === "user" && String(it.text || "").includes(ASK_WORDS)) return true;
  }
  return false;
}
// Ask again? f: { landed, askedFor (ms since the ask), tries (asks so far) }.
const askAgain = (f) => !f.landed && Number(f.askedFor) >= LAND_MS && Number(f.tries) < ASK_TRIES;
// The wait after /exit saw background work: longer once the ask is in its chat.
const retryMs = (asked) => (asked ? ASKED_RETRY_MS : BG_RETRY_MS);

// The note under the card after the click (w: groupNames).
function queuedWords(r, w) {
  const one = (w && w.one) || "agent", many = (w && w.many) || "agents", n = (k) => `${k} ${k === 1 ? one : many}`;
  const parts = [];
  if (r.queued) parts.push(`${n(r.queued)} restart as each goes idle`);
  if (r.failed && r.failed.length) parts.push(`${r.failed.length} couldn't restart (${r.failed.join(", ")})`);
  return parts.join(" · ") || `No ${many} on an older version`;
}

// What a busy agent is told once per session (hooks/cr-context.mjs). wakeCmd: the shell line that asks for the wake.
function waitWords(version, wakeCmd) {
  return `Control Room will restart you on Claude Code ${version} as soon as this turn ends: the same chat, resumed, ` +
    `nothing lost. Nothing to do now; it never interrupts a turn. If you will have more work to continue after the ` +
    `restart, run this once and you are told to continue when you're back: ${wakeCmd}`;
}

module.exports = { DIR, WAKE_WAIT_MS, QUIET_MS, BG_RETRY_MS, ASKED_RETRY_MS, LAND_MS, ASK_TRIES, askLanded, askAgain, retryMs, WAKE_LINE, PAUSE_LINE, REARM_LINE, askPause, readyAfter, paneNum, files, readMarker, plan, step, queuedWords, waitWords };
