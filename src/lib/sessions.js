"use strict";
// Each running Claude Code process keeps ~/.claude/sessions/<pid>.json naming its session id and cwd. That
// finds every agent's transcript on app open, and after a resume, without waiting for its next hook event.

const fs = require("fs");
const path = require("path");

// Claude Code's project folder name: the cwd with every non-alphanumeric character turned into "-".
const projectDirName = (cwd) => String(cwd).replace(/[^a-zA-Z0-9]/g, "-");

// pidToKey: Map(pid -> agent key), as buildSockMap returns. Returns Map(key -> { pid, sessionId, cwd, startedAt (ms, 0
// unknown), name (the session's name, the address peers send to: "C: Mail", "acme-app-c6"; null unknown),
// status (Claude Code's own "busy" / "idle" / …, null unknown), statusAt (ms it last changed, 0 unknown), pane }).
// pane: the file's `tmux` field, else keyToPane's (Map(key -> pane id), this poll's tmux list): a session file can
// lack the field (a report, 2026-12-28: the laptop's keeper after a restart, so the registry said pane null), and ps
// found that process under the agent's pane. Of two files ps maps to one key (the agent and a headless `claude -p`
// it started), the interactive one that started first is the agent.
function sessionsByKey(pidToKey, sessionsDir, keyToPane) {
  const found = new Map();
  for (const [pid, key] of pidToKey || []) {
    let s;
    try { s = JSON.parse(fs.readFileSync(path.join(sessionsDir, `${pid}.json`), "utf8")); } catch { continue; }
    if (!s || typeof s.sessionId !== "string" || !/^[0-9a-f-]{36}$/i.test(s.sessionId) || typeof s.cwd !== "string" || !path.isAbsolute(s.cwd)) continue;
    const startedAt = typeof s.startedAt === "number" ? s.startedAt : 0, cur = found.get(key);
    if (cur && (s.kind !== undefined && s.kind !== "interactive" || (cur.startedAt && (!startedAt || startedAt >= cur.startedAt)))) continue;
    const name = typeof s.name === "string" && s.name.trim() && s.name.length <= 120 ? s.name.trim() : null;
    found.set(key, { pid, sessionId: s.sessionId, cwd: s.cwd, startedAt, name,
      status: typeof s.status === "string" ? s.status : null, statusAt: typeof s.statusUpdatedAt === "number" ? s.statusUpdatedAt : 0,
      pane: (parseTmuxField(s.tmux) || {}).pane || (keyToPane && keyToPane.get && keyToPane.get(key)) || null });
  }
  return found;
}

// A SendMessage target or idle notice that names a lane by its session name, not "C: Mail" (ruled 2026-11-06 10:17 PM
// CST: C asked H with notify_when_idle, addressed "acme-app-c6", and C's row never showed "Waiting on H").
// byKey: sessionsByKey's map. → the one key whose session carries that name, or null (none, or two share it).
function keyFromSessionName(name, byKey) {
  const s = String(name || "").replace(/\s*\[[^\]\n]{1,40}\]\s*$/, "").trim(); // a trailing " [ref]"
  if (!s) return null;
  const hits = [...(byKey || [])].filter(([, info]) => info && info.name === s).map(([k]) => k);
  return hits.length === 1 ? hits[0] : null;
}

// Claude Code's own "busy" / "idle" for an agent (the `status` field of its session file), or null when no
// file mapped to that key says. The Stop button and Hold read it: a custom status line hides the screen's
// "esc to interrupt" hint.
function sessionStatus(pidToKey, key, sessionsDir) {
  for (const [pid, k] of pidToKey || []) {
    if (k !== key) continue;
    try {
      const s = JSON.parse(fs.readFileSync(path.join(sessionsDir, `${pid}.json`), "utf8"));
      if (s && typeof s.status === "string") return s.status;
    } catch { /* no file for this pid */ }
  }
  return null;
}

// sessionStatus corrected by the lane's hook record (state.js): a background sub-agent that outlives a /clear keeps the
// session file at "busy" while the fresh session sits idle at its prompt (the Integrator, 2026-11-10 10:34 AM CST: its
// self-clear's wake waited 3 minutes). So "busy" reads "idle" while the record's session began with a clear and has had
// no prompt or turn end since. Any other status passes through.
function trustedStatus(raw, rec) {
  if (raw !== "busy" || !rec || !rec.clearStart || rec.clearStart.sessionId !== rec.sessionId) return raw;
  if (rec.status === "working" || rec.status === "needs" || (rec.since || 0) > rec.clearStart.at) return raw;
  return "idle";
}

// A session file's `tmux` field, "cc:@7.%7" (session:window_id.pane_id; Claude Code 2.1.285) → { session, window, pane }
// or null.
function parseTmuxField(v) {
  const m = String(v ?? "").match(/^([^:]+):(@\d+)\.(%\d+)$/);
  return m ? { session: m[1], window: m[2], pane: m[3] } : null;
}

const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return !!e && e.code === "EPERM"; } };

// Map(pid -> agent key) from the session files whose `tmux` field names a pane of `session` that paneToKey (this
// poll's tmux list) knows. Per pane: the live interactive process that started first, so a headless `claude -p`
// started inside a lane's pane (same TMUX_PANE) never stands in for the lane. Files without the field are skipped.
function pidsFromSessionFiles(sessionsDir, paneToKey, session, alive = pidAlive) {
  let names;
  try { names = fs.readdirSync(sessionsDir); } catch { return new Map(); }
  const best = new Map(); // pane -> { pid, startedAt }
  for (const name of names) {
    const m = name.match(/^(\d+)\.json$/);
    if (!m) continue;
    let s;
    try { s = JSON.parse(fs.readFileSync(path.join(sessionsDir, name), "utf8")); } catch { continue; }
    if (!s || typeof s !== "object") continue;
    const pid = Number(m[1]);
    if (s.pid !== undefined && s.pid !== pid) continue;
    if (s.kind !== undefined && s.kind !== "interactive") continue;
    const t = parseTmuxField(s.tmux);
    if (!t || t.session !== session || !(paneToKey && paneToKey.has(t.pane))) continue;
    if (!alive(pid)) continue; // a file left behind by a crashed process
    const startedAt = typeof s.startedAt === "number" ? s.startedAt : Infinity;
    const cur = best.get(t.pane);
    if (!cur || startedAt < cur.startedAt) best.set(t.pane, { pid, startedAt });
  }
  const out = new Map();
  for (const [pane, { pid }] of best) out.set(pid, paneToKey.get(pane));
  return out;
}

// The pid -> key map: the session files' `tmux` entries, plus ps-derived entries (buildSockMap) only for agents no
// session file named. needsPs: whether any running agent is still unnamed (the ps read can be skipped otherwise).
function mergeSockMaps(fromFiles, fromPs) {
  const named = new Set(fromFiles.values());
  const out = new Map(fromFiles);
  for (const [pid, key] of fromPs || []) if (!named.has(key) && !out.has(pid)) out.set(pid, key);
  return out;
}
const needsPs = (fromFiles, agentKeys) => { const named = new Set(fromFiles.values()); return [...agentKeys].some((k) => !named.has(k)); };

// The agents no session file names, found by process (hooks/cr-agents.mjs; main.js does the same with buildSockMap):
// per key, the live interactive session file of the pane's own process or one of its children, the first started.
// A file whose `tmux` field names a pane is never taken (it is that pane's, or pidsFromSessionFiles already refused it).
// panePidToKey: Map(pane pid -> key) of the unnamed agents; psOut: `ps -A -o pid=,ppid=`. → Map(pid -> key).
function pidsFromPanePids(sessionsDir, panePidToKey, psOut, alive = pidAlive) {
  const cand = new Map([...(panePidToKey || [])].map(([pid, key]) => [Number(pid), key]));
  for (const line of String(psOut || "").split("\n")) {
    const m = line.trim().match(/^(\d+)\s+(\d+)/);
    if (m && panePidToKey.has(Number(m[2])) && !cand.has(Number(m[1]))) cand.set(Number(m[1]), panePidToKey.get(Number(m[2])));
  }
  const best = new Map(); // key -> { pid, startedAt }
  for (const [pid, key] of cand) {
    let s;
    try { s = JSON.parse(fs.readFileSync(path.join(sessionsDir, `${pid}.json`), "utf8")); } catch { continue; }
    if (!s || typeof s !== "object" || (s.pid !== undefined && s.pid !== pid) || (s.kind !== undefined && s.kind !== "interactive")) continue;
    if (parseTmuxField(s.tmux) || !alive(pid)) continue;
    const startedAt = typeof s.startedAt === "number" ? s.startedAt : Infinity, cur = best.get(key);
    if (!cur || startedAt < cur.startedAt) best.set(key, { pid, startedAt });
  }
  return new Map([...best].map(([key, { pid }]) => [pid, key]));
}

// Returns Map(key -> transcript path) for files that exist.
function transcriptsFromSessions(pidToKey, sessionsDir, projectsDir) {
  const found = new Map();
  for (const [key, s] of sessionsByKey(pidToKey, sessionsDir)) {
    const file = path.join(projectsDir, projectDirName(s.cwd), `${s.sessionId}.jsonl`);
    if (fs.existsSync(file)) found.set(key, file);
  }
  return found;
}

module.exports = { transcriptsFromSessions, sessionsByKey, keyFromSessionName, sessionStatus, trustedStatus, projectDirName, parseTmuxField, pidsFromSessionFiles, pidsFromPanePids, mergeSockMaps, needsPs };
