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

module.exports = { install };
