"use strict";
// A Switchboard left over from before the Mac's display server restarted (SPEC "Deep links" › Leftover copy).
// Seen 2026-11-19: WindowServer restarted 2026-11-18 1:29 PM CST and the copy started 11-14 lived on with no window,
// still holding the single-instance lock, so every Dock click started a new copy that deferred to it and quit.
// A launch that is refused the lock therefore looks for a holder OLDER than the running WindowServer: such a copy can
// never draw again. It ends only those pids (TERM, then KILL), and main.js asks for the lock once more. A holder
// started after WindowServer is a healthy copy and is left alone, as before.

const WINDOW_SERVER = "/System/Library/PrivateFrameworks/SkyLight.framework/Resources/WindowServer";
const TERM_WAIT_MS = 5000; // app.exit can hang in teardown (relaunch.js), so KILL follows
const KILL_WAIT_MS = 2000;
const STEP_MS = 100;

// One row of `ps -Ao pid=,lstart=,args=`: "  619 Wed Nov 18 13:29:21 2026     /path/to/thing --flag".
function parseRow(line) {
  const m = /^\s*(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]+\s+\d{4})\s+(.*)$/.exec(String(line));
  if (!m) return null;
  const started = Date.parse(m[2].replace(/\s+/g, " "));
  return Number.isFinite(started) ? { pid: Number(m[1]), started, args: m[3].trimEnd() } : null;
}

// A main Switchboard process: this executable alone, or followed only by switches or a controlroom:// link. Its
// helpers carry --type=, and a script it runs as Node (an add-on's helper) carries a path: neither is a holder.
function isMain(args, exe) {
  if (args !== exe && !args.startsWith(exe + " ")) return false;
  const rest = args.slice(exe.length).split(" ").filter(Boolean);
  if (rest.some((a) => a.startsWith("--type="))) return false;
  return rest.every((a) => a.startsWith("--") || a.startsWith("controlroom:") || a.startsWith("switchboard:"));
}

// The pids of other main copies of `exe` that started before the running WindowServer. No WindowServer row (the
// answer is unknown) gives none.
function staleHolders({ psText, exe, selfPid }) {
  const rows = String(psText || "").split("\n").map(parseRow).filter(Boolean);
  const ws = rows.find((r) => r.args === WINDOW_SERVER || r.args.startsWith(WINDOW_SERVER + " "));
  if (!ws) return [];
  return rows.filter((r) => r.pid !== selfPid && isMain(r.args, exe) && r.started < ws.started).map((r) => r.pid);
}

const sleepSync = (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

// deps: { exec(cmd, args) → text, kill(pid, signal), alive(pid) → bool, sleep(ms), exe, selfPid }
// Ends each stale holder and returns true when there was one and none is left. Any error gives false: the caller
// then quits, exactly as it did before this existed.
function clearStaleHolders({ exec, kill, alive, sleep = sleepSync, exe, selfPid }) {
  try {
    const pids = staleHolders({ psText: exec("/bin/ps", ["-Ao", "pid=,lstart=,args="]), exe, selfPid });
    if (!pids.length) return false;
    const left = () => pids.filter((p) => alive(p));
    const waitGone = (ms) => { for (let t = 0; t < ms && left().length; t += STEP_MS) sleep(STEP_MS); return !left().length; };
    for (const p of pids) { try { kill(p, "SIGTERM"); } catch { /* already gone */ } }
    if (waitGone(TERM_WAIT_MS)) return true;
    for (const p of left()) { try { kill(p, "SIGKILL"); } catch { /* already gone */ } }
    return waitGone(KILL_WAIT_MS);
  } catch {
    return false;
  }
}

module.exports = { parseRow, isMain, staleHolders, clearStaleHolders, WINDOW_SERVER };
