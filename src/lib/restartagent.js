"use strict";
// Restart one agent (SPEC "Restart agent"): the words and rules both doors share, the app's row menu (main.js
// restartAgent) and the keeper's command (src/bin/restart-agent.js). The restart itself is claudeact.js restartOne:
// /exit, then the agent's CURRENT session resumed by id with its launch profile. Never the id on a process's command
// line (the one it was LAUNCHED with; every /clear since made a new one), never --continue, and no prompt is sent.

const BG_WORK = "background work running"; // main/claudeact.js
const PANE_RE = /^%\d+$/, SESSION_RE = /^[0-9a-f-]{36}$/i;

// Why it is not restarted now, or null. Each answer finishes the sentence "Didn't restart <name>: …".
function refusal({ running, remote, claude, pane, sessionId, idle, boxClear }) {
  if (remote) return "it runs on another Mac. Restart it there.";
  if (!running) return "it isn't running.";
  if (!claude) return "Claude Code isn't found on this Mac.";
  if (!PANE_RE.test(String(pane || "")) || !SESSION_RE.test(String(sessionId || ""))) return "its window or its chat wasn't found.";
  if (!idle) return "it's busy. Try again when it stops.";
  if (!boxClear) return "its message box has text or a question in it. Clear that first.";
  return null;
}

// restartOne's (or the pane lock's) error, in the same words.
function failWords(error) {
  const why = String((error && error.message) || error || "").split("\n")[0];
  if (why === BG_WORK) return "it has background work running. Wait for that, or stop it first.";
  if (why === "it didn't exit") return "it didn't exit. Look at its window.";
  if (why === "no pane or session") return "its window or its chat wasn't found.";
  if (/^busy \(/.test(why)) return "something else is typing into it. Try again in a moment.";
  return why ? `${why.slice(0, 160)}${/[.!?]$/.test(why) ? "" : "."}` : "no answer.";
}

// The quiet line in its chat. A restart that worked says nothing: the chat's own "resumed" divider is the proof.
const note = (name, r) => (r && r.why ? `Didn't restart ${name || "it"}: ${r.why}` : "");

// More flags for the resume line: Remote Control stays on when the running session had it linked.
const extra = ({ rc, name } = {}) => (!rc ? [] : name ? ["--remote-control", name] : ["--remote-control"]);

module.exports = { refusal, failWords, note, extra, BG_WORK };
