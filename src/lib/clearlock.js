"use strict";
// Is a self-clear run waiting on this pane? (SPEC "Self-clear" › A held clear says so.) Read from the run's own files in
// ~/.control-room/selfclear: lock-<n>.pid (the live run's pid) and run-<n>.log (its start line, with its flags).
// Used by the restarter and the update queue (never restart an agent under a waiting clear) and by hooks/cr-context.mjs
// (tell the agent its clear is held). Any error reads as "none waiting".
const fs = require("fs");
const os = require("os");
const path = require("path");
const S = require("./selfclear");

const START_SLACK_MS = 15000; // a run writes its start line, then takes the lock

// → { pid, startMs, yes } or null. yes: it never holds (--yes, or the Clear button's run, which logs no start line).
// bootMs: a lock from before this boot is a leftover, its pid maybe another program's now.
function waitingClear(dir, pane, { bootMs = Date.now() - os.uptime() * 1000, alive = S.pidAlive } = {}) {
  const m = /^%(\d+)$/.exec(String(pane || ""));
  if (!m) return null;
  try {
    const lock = path.join(dir, `lock-${m[1]}.pid`), startMs = fs.statSync(lock).mtimeMs;
    const pid = S.lockHolder(fs.readFileSync(lock, "utf8"), alive);
    if (!pid || startMs < bootMs) return null;
    let last = "";
    try { last = fs.readFileSync(path.join(dir, `run-${m[1]}.log`), "utf8").split("\n").filter((l) => / --self %\d+/.test(l)).pop() || ""; } catch { /* none */ }
    const own = Math.abs(startMs - Date.parse(last.split(" ")[0])) <= START_SLACK_MS;
    return { pid, startMs, yes: !own || / --yes\b/.test(last) };
  } catch { return null; }
}

module.exports = { waitingClear };
