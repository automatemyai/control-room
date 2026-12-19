"use strict";
// Start yourself over (SPEC "Restart agent" › Start yourself over): an agent asks, mid-turn, to be started again in a NEW
// chat once its turn ends. The keeper needs it most: its window has no shell, /exit closes it, Start resumes its last
// chat, and a background script it starts does not outlive its turn. The door is main.js (restart.sock, the caller found
// from its own session id); the restart is claudeact.js restartOne with { fresh: true } (no --resume, same --name and
// launch profile). Pure rules here, so the tests need no app.

const GIVE_UP_MS = 10 * 60 * 1000;   // idle but blocked (text in its box, a dialog, the pane busy) this long → dropped
const WAKE_WAIT_MS = 3 * 60 * 1000;  // the new chat must show, idle with an empty box, within this
const SESSION_RE = /^[0-9a-f-]{36}$/i, PANE_RE = /^%\d+$/;

// Why it cannot be queued, or null. Each answer finishes "Can't start <name> over: …".
function refusal({ remote, running, claude, pane }) {
  if (remote) return "it runs on another Mac.";
  if (!running) return "it isn't running.";
  if (!claude) return "Claude Code isn't found on this Mac.";
  if (!PANE_RE.test(String(pane || ""))) return "its window wasn't found.";
  return null;
}

const queuedLine = (name) => `Queued: when this turn ends, Control Room starts ${name || "you"} over in a new chat. End your turn now.`;
const refusedLine = (name, why) => `Can't start ${name || "it"} over: ${why}`;

// One tick's decision for a queued request q = { at, sessionId, blockedSince? }.
// facts: { now, running, idle, boxClear, sessionId } → "go" | "wait" | "drop:<why>" | "done"
// "done": its session already changed (a /clear or another restart did the job).
function step(q, f) {
  if (!f.running) return "drop:it stopped running before its turn ended.";
  // Its turn ended and a new one began (the user sent it something): never start over a task it was just given.
  if (q.turnEnded && !f.idle) return "drop:a new turn began before it could start over.";
  if (q.sessionId && SESSION_RE.test(String(f.sessionId || "")) && f.sessionId !== q.sessionId) return "done";
  if (f.idle && f.boxClear) return "go";
  if (f.idle && q.blockedSince && f.now - q.blockedSince >= GIVE_UP_MS) return "drop:its message box had text or a question in it for 10 minutes.";
  return "wait";
}

// Its handoff note asks to be woken: written in the turn that asked (NOTE_FRESH_MS before the request, or after it), line 1
// CURRENT TASK: and not an idle one. An older note is a past task's and never wakes it. turnSince (the Mac's since for the
// turn that asked, 0 when unknown) tightens the bound: a note from before that turn (a self-clear's, already used) is old.
const NOTE_FRESH_MS = 10 * 60 * 1000, TURN_SLACK_MS = 2000;
function wakeWanted(text, mtimeMs, requestedAt, noteIdle, turnSince = 0) {
  const from = Math.max(requestedAt - NOTE_FRESH_MS, turnSince > 0 ? turnSince - TURN_SLACK_MS : 0);
  if (text == null || !(mtimeMs >= from)) return false;
  const first = String(text).split("\n")[0] || "";
  return /^[\s#*>_`-]*CURRENT TASK\b[^\n:]*:/.test(first) && !noteIdle(text); // same head as selfclear noteHead
}

module.exports = { refusal, queuedLine, refusedLine, step, wakeWanted, GIVE_UP_MS, WAKE_WAIT_MS, NOTE_FRESH_MS };
