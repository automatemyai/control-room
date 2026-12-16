"use strict";
// registry.json (SPEC § Proposals (g) › Registry; step 1 of linked Control Rooms, his yes 2026-12-10 7:21 PM CST):
// which roster agent is which live Claude Code session on this Mac, written by Control Room alone each time its
// tmux poll maps the sessions (main.js adoptSessionTranscripts). For a script or hook that cannot run cr-agents (no
// node, no tmux access) and for the link to come. Written only when an agent's session changes, never on a timer, so
// `updated` is the time of the last change. Agents never store an address from it: they resolve one when they send.
// `pane` is the agent's tmux pane id ("%7"), which a /clear does not change: a hook that must know which agent it runs
// in matches its own TMUX_PANE against it (the sessionId is new after a clear until the next poll, a few seconds).
//   { version: 1, device: "<macName or host name>", updated: <ms>, agents: [{ key, letter, name, running, session,
//     sessionId, pid, cwd, pane }] }  (null = not known or not running; every field always present)
const fs = require("fs");
const path = require("path");

const VERSION = 1;

// Roster rows joined to sessionsByKey's map (key -> { pid, sessionId, cwd, name }). Remote rows are left out.
function registryRows(agents, sessionInfo) {
  return (agents || []).filter((a) => a && a.key && !a.remote).map((a) => {
    const s = sessionInfo && sessionInfo.get ? sessionInfo.get(a.key) : null;
    return { key: a.key, letter: a.letter || null, name: a.name || a.key, running: !!s,
      session: (s && s.name) || null, sessionId: (s && s.sessionId) || null, pid: (s && s.pid) || null, cwd: (s && s.cwd) || null,
      pane: (s && s.pane) || null };
  });
}

// Writes the file (0600, temp file + rename) when its agents differ from what is there. → true when written.
function writeRegistry(file, device, rows, now = Date.now()) {
  const body = JSON.stringify(rows);
  let old = null;
  try { old = JSON.parse(fs.readFileSync(file, "utf8")); } catch { /* none yet, or unreadable: rewrite */ }
  if (old && old.version === VERSION && old.device === device && JSON.stringify(old.agents) === body) return false;
  const doc = JSON.stringify({ version: VERSION, device, updated: now, agents: rows }, null, 2) + "\n";
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, doc, { mode: 0o600 });
  fs.renameSync(tmp, file);
  return true;
}

module.exports = { VERSION, registryRows, writeRegistry };
