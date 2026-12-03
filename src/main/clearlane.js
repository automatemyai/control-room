"use strict";
// The Clear button's last step (ruled 2026-11-10 8:46 AM CST: "clear is the new default"). Once the lane signed off
// "Ready to clear." (compact.js holds it until then), the project's own self-clear script clears it from OUTSIDE its
// pane: it re-checks the handoff note, the flush and the loop guard, types /clear, re-points the lane registry and types
// the wake line. No shell; TMUX_PANE removed so the script's own-pane check lets an outside caller through, and
// LANE_COMPACT_CHILD set so it runs in the foreground: its detached mode prints only "STARTED …" and exits 0, which read
// as "cleared" for every run, refusals included (the user's 2026-11-10 5:15 PM CST report: Assistant refused, shown cleared).
// Its one output line: CLEARED … | SKIP <why> | TIMEOUT …; exit 0 cleared and woken, 65 refused, 1 cleared but not woken.

const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");
const { findBin } = require("../lib/signalcheck");

const SCRIPT = path.join("web", "scripts", "lane-compact.mjs");
const NODE_CANDIDATES = ["/opt/homebrew/bin/node", "/usr/local/bin/node"];
const TIMEOUT_MS = 8 * 60 * 1000; // the script's own waits after a sign-off: ~60 s for /clear, up to 3 min for the wake
const EXTRA_PATH = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"; // the script runs tmux and python3 by name

const clearArgs = (script, pane) => [script, "--self", pane, "--clear", "--yes"];
const lastLine = (s) => String(s || "").split("\n").map((l) => l.trim()).filter(Boolean).pop() || "";

function clearEnv(env) {
  const e = { ...env };
  delete e.TMUX_PANE;
  e.LANE_COMPACT_CHILD = "1";
  e.PATH = e.PATH ? `${EXTRA_PATH}:${e.PATH}` : EXTRA_PATH;
  return e;
}

// Does this agent's project have the self-clear script? The page draws Clear only then (compact.js): without it the
// button would send the notes message and then fail. Asked on every push, so one answer per folder is kept 30 s.
const CAN_TTL_MS = 30 * 1000;
const canMemo = new Map(); // cwd -> { at, ok }
function canClear(cwd, deps = {}) {
  if (typeof cwd !== "string" || !path.isAbsolute(cwd)) return false;
  const now = deps.now ? deps.now() : Date.now(), memo = deps.memo || canMemo, hit = memo.get(cwd);
  if (hit && now - hit.at < CAN_TTL_MS) return hit.ok;
  const exists = deps.exists || ((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } });
  const ok = !!exists(path.join(cwd, SCRIPT));
  memo.set(cwd, { at: now, ok });
  return ok;
}

// deps (tests): { exec?(file, args, opts, cb), exists?(p), node?, env? }. pane: "%12"; cwd: the lane's repo.
// → Promise<{ code, line }>; throws only on a pane or repo it refuses.
function clearLane({ pane, cwd }, deps = {}) {
  if (!/^%\d+$/.test(String(pane || ""))) throw new Error("No terminal pane for that agent.");
  const exists = deps.exists || ((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } });
  const script = cwd && path.isAbsolute(cwd) ? path.join(cwd, SCRIPT) : "";
  if (!script || !exists(script)) throw new Error("Clear works only for the project's lanes.");
  const node = deps.node || findBin(NODE_CANDIDATES, "node", { env: deps.env || process.env, isFile: exists }) || "node";
  const exec = deps.exec || execFile;
  return new Promise((resolve) => {
    exec(node, clearArgs(script, pane), { cwd, env: clearEnv(deps.env || process.env), timeout: TIMEOUT_MS, maxBuffer: 1 << 20 }, (err, stdout, stderr) => {
      const code = err ? (Number.isInteger(err.code) ? err.code : null) : 0;
      const line = lastLine(stdout) || lastLine(stderr) || (err && err.killed ? "TIMEOUT Control Room stopped waiting" : "");
      resolve({ code, line });
    });
  });
}

// The page's note for the script's answer.
function clearNote(name, { code, line }) {
  // Its note said no task in progress (line 1 "CURRENT TASK: none", nothing IN FLIGHT): the script left it idle
  // (ruled 2026-11-10 2:20 PM CST).
  if (code === 0 && /\(idle note, not woken\)/.test(line)) return `${name} cleared. No task in progress, so it stays idle.`;
  if (code === 0 && /^CLEARED /.test(line)) return `${name} cleared. It is reading its handoff note.`;
  if (/^SKIP /.test(line)) return `Didn't clear ${name}: ${line.slice(5)}.`;
  if (/^CLEARED /.test(line)) return `${name} cleared, but the wake line didn't go in. Send it a message to start it.`;
  return `Clear of ${name} didn't finish${line ? ": " + line : "."}`;
}

module.exports = { clearLane, clearNote, clearEnv, canClear, SCRIPT };
