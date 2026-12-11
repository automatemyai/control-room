"use strict";
// A dev snapshot (CR_SNAPSHOT) must never put anything on his screen, a crash included (2026-11-05: a half-edited
// main file threw at load and Electron showed its "A JavaScript error occurred in the main process" dialog). main.js
// installs this before it requires any of its own modules: Electron's error box is replaced, and an uncaught
// exception is logged (its message only) and ends the run. A syntax error in main.js itself is parsed before this
// runs: run `node --check` on every main file touched before any launch.

function install({ env = process.env, dialog, proc = process, exit, log = (m) => console.error(m) } = {}) {
  if (!env.CR_SNAPSHOT) return false;
  if (dialog) dialog.showErrorBox = () => {};
  const bail = (e) => { log("snapshot: main process error: " + String((e && e.message) || e).slice(0, 300)); if (exit) exit(1); };
  proc.on("uncaughtException", bail);
  proc.on("unhandledRejection", bail);
  return true;
}

// A dev snapshot never types into, answers, restarts or changes a real agent's pane (2026-12-11: the files run's made-up
// held message was sent to a real agent, because that one run had not switched the page's own sender off). The stop is
// here, under every caller: main's one tmux function asks this first, and in a snapshot only tmux commands that read
// are let through. CR_TMUX_SESSION (a scratch session named by the developer) lifts it.
const TMUX_READS = new Set(["list-panes", "list-windows", "list-sessions", "list-clients", "display", "display-message", "capture-pane",
  "has-session", "show-options", "show-option", "show-environment", "show-window-options", "-V"]);
const TMUX_REFUSAL = "A dev snapshot never types into or changes an agent's pane.";
// → "" (run it) or the refusal's words. args: one tmux command's arguments.
function tmuxRefusal(args, env = process.env) {
  if (!env.CR_SNAPSHOT || env.CR_TMUX_SESSION) return "";
  const list = Array.isArray(args) ? args : [];
  if (list.includes(";")) return TMUX_REFUSAL; // a second command chained on a read
  return TMUX_READS.has(String(list[0] ?? "")) ? "" : TMUX_REFUSAL;
}

module.exports = { install, tmuxRefusal, TMUX_REFUSAL };
