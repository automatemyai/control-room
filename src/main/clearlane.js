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
// Control Room's own runner (SPEC "Self-clear"), used where the project has no script of its own and selfClear is on.
const CR_SCRIPT = path.join(__dirname, "..", "..", "hooks", "cr-clear.mjs");
const NODE_CANDIDATES = ["/opt/homebrew/bin/node", "/usr/local/bin/node"];
const TIMEOUT_MS = 8 * 60 * 1000; // the script's own waits after a sign-off: ~60 s for /clear, up to 3 min for the wake
const EXTRA_PATH = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"; // the script runs tmux and python3 by name

const clearArgs = (script, pane) => script === CR_SCRIPT ? [script, "--self", pane, "--yes"] : [script, "--self", pane, "--clear", "--yes"];
const lastLine = (s) => String(s || "").split("\n").map((l) => l.trim()).filter(Boolean).pop() || "";

function clearEnv(env) {
  const e = { ...env };
  delete e.TMUX_PANE;
  e.LANE_COMPACT_CHILD = "1";
  e.CR_CLEAR_CHILD = "1";
  e.PATH = e.PATH ? `${EXTRA_PATH}:${e.PATH}` : EXTRA_PATH;
  return e;
}

// Does this agent's project have the self-clear script, or is Control Room's own self-clear on (deps.selfClearOn)? The page draws Clear only then (compact.js): without it the
// button would send the notes message and then fail. Asked on every push, so one answer per folder is kept 30 s.
const CAN_TTL_MS = 30 * 1000;
const canMemo = new Map(); // cwd -> { at, ok }
// → "project" (its own script runs, its own note path), "cr" (Control Room's runner, note under ~/.control-room/handoff)
// or null (no Clear). The project's script wins, as in clearLane.
function clearKind(cwd, deps = {}) {
  if (typeof cwd !== "string" || !path.isAbsolute(cwd)) return null;
  const now = deps.now ? deps.now() : Date.now(), memo = deps.memo || canMemo, hit = memo.get(cwd);
  let own;
  if (hit && now - hit.at < CAN_TTL_MS) own = hit.ok;
  else {
    const exists = deps.exists || ((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } });
    own = !!exists(path.join(cwd, SCRIPT));
    memo.set(cwd, { at: now, ok: own });
  }
  // A project listed in selfClear.projects (deps.listed) is Control Room's even where its own script still sits.
  if (deps.listed && deps.selfClearOn) return "cr";
  return own ? "project" : deps.selfClearOn ? "cr" : null;
}
const canClear = (cwd, deps = {}) => clearKind(cwd, deps) !== null;

// deps (tests): { exec?(file, args, opts, cb), exists?(p), node?, env? }. pane: "%12"; cwd: the lane's repo.
// → Promise<{ code, line }>; throws only on a pane or repo it refuses.
function clearLane({ pane, cwd }, deps = {}) {
  if (!/^%\d+$/.test(String(pane || ""))) throw new Error("No terminal pane for that agent.");
  const exists = deps.exists || ((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } });
  const own = cwd && path.isAbsolute(cwd) ? path.join(cwd, SCRIPT) : "";
  const abs = cwd && path.isAbsolute(cwd);
  const script = abs && deps.listed && deps.selfClearOn ? CR_SCRIPT : own && exists(own) ? own : abs && deps.selfClearOn ? CR_SCRIPT : "";
  if (!script) throw new Error("Clear is not set up for this agent.");
  // No node on the Mac (a disk-image install): the app's own binary runs the script as node.
  const found = deps.node || findBin(NODE_CANDIDATES, "node", { env: deps.env || process.env, isFile: exists });
  const node = found || (script === CR_SCRIPT && process.versions.electron ? process.execPath : "node");
  const exec = deps.exec || execFile;
  return new Promise((resolve) => {
    const env = clearEnv(deps.env || process.env);
    if (!found && node === process.execPath && process.versions.electron) env.ELECTRON_RUN_AS_NODE = "1";
    exec(node, clearArgs(script, pane), { cwd, env, timeout: TIMEOUT_MS, maxBuffer: 1 << 20 }, (err, stdout, stderr) => {
      const code = err ? (Number.isInteger(err.code) ? err.code : null) : 0;
      const line = lastLine(stdout) || lastLine(stderr) || (err && err.killed ? "TIMEOUT Control Room stopped waiting" : "");
      resolve({ code, line });
    });
  });
}

// The page's failure line for the script's answer; "" for a clean clear (his 12-09: success shows no note; the chat's
// Cleared bar is the proof, and nothing under it means it stays idle).
function clearNote(name, { code, line }) {
  if (code === 0 && /^CLEARED /.test(line)) return "";
  // It got a fresh session some other way while this run waited (its own self-clear; the Integrator, the user's
  // phone 2026-12-17 4:16 PM CST: a red "Didn't clear" with two raw session ids). The Cleared bar is the proof: no note.
  // A clear already queued on the pane (its own self-clear; 12-18 1:33 PM CST: red under the Cleared bar that run made)
  // gives the same proof: no note.
  if (/^SKIP (this pane's session changed|this pane was already cleared|a clear is already waiting on this pane)/.test(line)) return "";
  if (/^SKIP /.test(line)) return `Didn't clear ${name}: ${line.slice(5)}.`;
  if (/^CLEARED /.test(line)) return `${name} cleared, but the wake line didn't go in. Send it a message to start it.`;
  return `Clear of ${name} didn't finish${line ? ": " + line : "."}`;
}

module.exports = { clearLane, clearNote, clearEnv, canClear, clearKind, SCRIPT, CR_SCRIPT };
