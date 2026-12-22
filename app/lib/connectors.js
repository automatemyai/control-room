"use strict";
// Connectors (SPEC § Connectors, ruled 2026-11-13 10:02 AM CST): a lane that came up missing its tools. Pure — main
// reads the files and passes their text in. Measured on 2.1.322:
// - Logs: ~/Library/Caches/claude-cli-nodejs/<cwd slug>/mcp-logs-<server slug>/<ISO>.jsonl, one file per process per
//   server, every server's file from one process named by the SAME <ISO> (process start). Lines are JSON
//   {debug|error, timestamp, sessionId, cwd}; a /clear changes sessionId but keeps the file.
// - The last connect line decides: "Successfully connected …" = up; "Connection failed (<CODE>): …" (an error line) =
//   down; "Transient … retry n/3" after it = still trying.
// - Baseline: a server that never connected anywhere under that cwd is not "missing" (claude-artifacts, Slack …).
// Shared with the renderer (a plain script there; the block keeps names out of global scope).

{
const UP = /^Successfully connected\b/;
const FAILED = /^Connection failed \(([^)]+)\)/;
const RETRY = /^Transient\b.*\bretry \d+\/\d+/;

// "/Users/x/Developer/Work/Acme App" → "-Users-x-Developer-Work-Acme-App".
function cwdSlug(cwd) {
  return String(cwd || "").replace(/[^A-Za-z0-9]/g, "-");
}

// Log slug or /mcp row name → the compare key (non-alphanumerics as "-"): "claude.ai Claude Data" ↔ "claude-ai-Claude-Data".
function nameKey(s) {
  return String(s || "").replace(/[^A-Za-z0-9]/g, "-");
}

// "claude-ai-Claude-Data" → "Claude Data"; "claude-artifacts" stays as is.
function displayName(slug) {
  const s = String(slug || "");
  return /^claude-ai-/.test(s) ? s.slice(10).replace(/-/g, " ") : s;
}

function parseLines(text) {
  const out = [];
  for (const raw of String(text || "").split("\n")) {
    if (!raw.trim()) continue;
    try {
      const o = JSON.parse(raw);
      if (o && typeof o === "object") out.push(o);
    } catch { /* a half-written last line */ }
  }
  return out;
}

const msgOf = (o) => String(o.debug != null ? o.debug : o.error != null ? o.error : "");

// One process file's text → { state: "up"|"trying"|"down"|null, code, at (ms) }. null = no connect line yet.
function serverState(text) {
  let res = { state: null, code: null, at: null };
  for (const o of parseLines(text)) {
    const m = msgOf(o), at = Date.parse(o.timestamp);
    if (UP.test(m)) res = { state: "up", code: null, at };
    else if (o.error != null && FAILED.test(m)) res = { state: "down", code: m.match(FAILED)[1], at };
    else if (RETRY.test(m) && res.state === "down") res = { state: "trying", code: res.code, at };
  }
  return res;
}

const hasConnected = (text) => parseLines(text).some((o) => UP.test(msgOf(o)));
const holdsSession = (text, sid) => !!sid && String(text || "").includes(`"sessionId":"${sid}"`);

// files: [{ server, iso, text }] for one cwd. The lane's process = the newest <ISO> among files holding its sessionId.
function processIso(files, sessionId) {
  let best = null;
  for (const f of files || []) if (holdsSession(f.text, sessionId) && (best == null || f.iso > best)) best = f.iso;
  return best;
}

// → null (no claim) or { iso, servers: [{ server, name, state, code, at, baseline }], missing: [server…] }.
// baseline: a Set of server slugs known to have connected at least once (main caches it); when omitted, it is read
// from `files`.
function laneConnectors(files, sessionId, baseline) {
  const iso = processIso(files, sessionId);
  if (iso == null) return null;
  const base = baseline || new Set((files || []).filter((f) => hasConnected(f.text)).map((f) => f.server));
  const servers = (files || []).filter((f) => f.iso === iso)
    .map((f) => ({ server: f.server, name: displayName(f.server), ...serverState(f.text), baseline: base.has(f.server) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const missing = servers.filter((s) => s.state === "down" && s.baseline).map((s) => s.server);
  return { iso, servers, missing };
}

// "D came up without Supabase, Vercel, Linear, Claude Data."
function missingText(lane, conn) {
  if (!conn || !conn.missing.length) return "";
  const names = conn.missing.map(displayName);
  return `${lane} came up without ${names.join(", ")}.`;
}

// The name Claude Code knows the server by (what `/mcp reconnect <name>` matches exactly): "claude-ai-Claude-Data" →
// "claude.ai Claude Data". Any other slug is passed as is (a local server's name is usually its slug).
function serverName(slug) {
  const s = String(slug || "");
  return /^claude-ai-/.test(s) ? `claude.ai ${displayName(s)}` : s;
}

const api = { cwdSlug, nameKey, displayName, serverName, parseLines, serverState, hasConnected, processIso, laneConnectors, missingText };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRConnectors = api;
}
