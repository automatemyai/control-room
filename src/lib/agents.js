"use strict";
// The roster: the user's own agents, from private config (main/config.js roster). tmux window names are the keys;
// a row with a letter is a lane ("A: Data Ingest"), a desk row sits on the desk. Nothing here names anyone's agents.

const { same } = require("./configlive");
const TMUX_SESSION = "cc"; // the default; config tmuxSession names another (main/config.js)
const KEY_RE = /^[A-Za-z0-9_-]{1,32}$/;
const LETTER_RE = /^[A-Za-z0-9]{1,3}$/;
const RESERVED = new Set(["Inbox"]); // the desk's own pane key (lib/desk.js INBOX_KEY)
// A row's folder: absolute or under home ("~/…"), one line. Its Start button runs claude there (main/agentstart.js).
const DIR_RE = /^(\/|~\/)[^\0\r\n]{0,1023}$/;
// A row's launch env (SPEC "Start button" › Launch profile): marker names the project's hooks know an agent by, each
// value a plain word (the Run windows' laneMarks rule), at most 8. Anything else drops that one pair.
const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const ENV_VAL_RE = /^[\w.-]{1,40}$/;
function launchEnv(env) {
  if (!env || typeof env !== "object" || Array.isArray(env)) return null;
  const pairs = Object.entries(env).filter(([k, v]) => ENV_NAME_RE.test(k) && typeof v === "string" && ENV_VAL_RE.test(v)).slice(0, 8);
  return pairs.length ? Object.fromEntries(pairs) : null;
}

// A row's remote agent (SPEC § Remote agents, the remote add-on): { host, window, session } — an ssh host (alias or
// user@name, never "-…"), the tmux window there (default: the row's key) and its tmux session (default cc). Anything
// else → false (the row is dropped, never guessed at); no `remote` → null.
const HOST_RE = /^[A-Za-z0-9_][A-Za-z0-9._@-]{0,99}$/;
function remoteOf(v, key) {
  if (v === undefined || v === null) return null;
  if (typeof v !== "object" || Array.isArray(v) || typeof v.host !== "string" || !HOST_RE.test(v.host)) return false;
  const word = (w, d) => (w === undefined || w === "" ? d : typeof w === "string" && KEY_RE.test(w) ? w : false);
  const window = word(v.window, key), session = word(v.session, TMUX_SESSION);
  return window === false || session === false ? false : { host: v.host, window, session };
}

// Config rows → [{ key, letter, name, desk, muted, dir?, settings?, env?, remote? }] (remote: remoteOf; a remote row
// keeps no dir, settings or env — its Start button would run claude on THIS Mac) (settings: a --settings file, absolute or ~/; env: launchEnv). A row that is not an object, has a bad or repeated key, or a bad
// letter is dropped (never guessed at). name defaults to the key; desk and muted are true only when set true; a bad
// dir is left off (the row stays, with no Start button).
function parseRoster(rows) {
  const out = [];
  const seen = new Set();
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || typeof r !== "object" || Array.isArray(r)) continue;
    const key = typeof r.key === "string" ? r.key : "";
    if (!KEY_RE.test(key) || RESERVED.has(key) || seen.has(key)) continue;
    const letter = r.letter === undefined || r.letter === "" ? "" : typeof r.letter === "string" && LETTER_RE.test(r.letter) ? r.letter : null;
    if (letter === null) continue;
    const remote = remoteOf(r.remote, key);
    if (remote === false) continue;
    const name = typeof r.name === "string" && r.name.trim() && r.name.length <= 60 ? r.name.trim() : key;
    seen.add(key);
    const dir = !remote && typeof r.dir === "string" && DIR_RE.test(r.dir) ? r.dir : null;
    const settings = !remote && typeof r.settings === "string" && DIR_RE.test(r.settings) ? r.settings : null;
    const env = remote ? null : launchEnv(r.env);
    out.push({ key, letter, name, desk: r.desk === true, muted: r.muted === true, ...(dir ? { dir } : {}), ...(settings ? { settings } : {}), ...(env ? { env } : {}), ...(remote ? { remote } : {}) });
  }
  return out;
}

// Settings › Agents edits the FILE's rows (config roster as written, never parseRoster's rows: a row's folder, launch
// profile and any key this app does not read stay as they are, and a row parseRoster drops stays where it is).
// keptAt: each kept row's index in the file's rows, by key (the first good row of a key, as parseRoster keeps).
function keptAt(rows) {
  const at = new Map();
  (Array.isArray(rows) ? rows : []).forEach((r, i) => { const p = parseRoster([r])[0]; if (p && !at.has(p.key)) at.set(p.key, i); });
  return at;
}
// One row's name → the new rows, or undefined (no such agent).
function renameRow(rows, key, name) {
  const at = keptAt(rows).get(key);
  if (at === undefined || typeof name !== "string" || !name) return undefined;
  const out = rows.slice(); out[at] = { ...rows[at], name };
  return out;
}
// keys: every kept row's key once, in the new order → the new rows (the kept rows take the kept rows' places in that
// order), or undefined when keys is not exactly those keys.
function reorderRows(rows, keys) {
  const at = keptAt(rows);
  if (!Array.isArray(keys) || keys.length !== at.size || new Set(keys).size !== keys.length || keys.some((k) => !at.has(k))) return undefined;
  const slots = [...at.values()].sort((a, b) => a - b), out = rows.slice();
  keys.forEach((k, i) => { out[slots[i]] = rows[at.get(k)]; });
  return out;
}

// The name a roster row gives its Claude Code session (`claude --name`): what agent listings and the Claude app show
// in place of Claude Code's own auto-name. "<letter>: <name>" like the lanes watchdog's --remote-control names, else
// the name. Measured 12-08 on 2.1.337: it survives /clear, and --name on a --resume replaces the session's name.
const sessionName = (a) => (a ? (a.letter ? `${a.letter}: ${a.name}` : a.name || a.key || "") : "");

// session | pane id | pane pid | window | title (free text, may hold "|") | command
const PANE_FORMAT = "#{session_name}|#{pane_id}|#{pane_pid}|#{window_name}|#{pane_title}|#{pane_current_command}";
// `ps -A -o pid=,ppid=` → Map(pid -> key). Peer addresses look like `uds:/tmp/cc-socks/<pid>.sock`, where pid
// is the claude process: a child of the pane's shell, or the pane process itself.
function buildSockMap(psOut, agents) {
  const byPanePid = new Map();
  for (const [key, a] of agents || []) if (a && a.panePid) byPanePid.set(a.panePid, key);
  const map = new Map(byPanePid);
  for (const line of String(psOut || "").split("\n")) {
    const m = line.trim().match(/^(\d+)\s+(\d+)/);
    if (!m) continue;
    const key = byPanePid.get(Number(m[2]));
    if (key) map.set(Number(m[1]), key);
  }
  return map;
}

// Who sent a prompt. `<cross-session-message from="uds:…" name="E: Accounting" …>` is a peer message;
// `[Cross-session idle notice] "E: Accounting", …` is Claude Code saying that peer went idle.
// Claude Code may lead with "Another Claude session sent a message:" and name the sender `from-name` (2026-11-05).
function peerFromPrompt(head) {
  const s = String(head || "").trimStart().replace(/^Another Claude session sent a message:\s*/, "");
  const msg = s.match(/^<cross-session-message\b([^>]*)/);
  if (msg) {
    const attr = (n) => { const m = msg[1].match(new RegExp(`(?:^|\\s)${n}="([^"]*)"`)); return m ? m[1] : null; };
    return { idle: false, from: attr("from"), name: attr("name") || attr("from-name") };
  }
  if (s.startsWith("[Cross-session idle notice]")) {
    const m = s.match(/^\[Cross-session idle notice\]\s*"([^"]*)"/);
    return { idle: true, from: null, name: m ? m[1] : null };
  }
  return null;
}

// Which agent an event belongs to. Agents are identified by tmux window name and session_id, never
// by %pane id (SPEC Rules). A session_id an agent already reported wins: it survives a pane being
// renumbered, and replayed events after a tmux restart may carry pane ids that now mean another window.
// Otherwise the event's pane is resolved against the LATEST tmux poll (paneToKey, rebuilt every poll).
function resolveAgentKey(ev, paneToKey, records) {
  if (!ev || typeof ev !== "object") return null;
  if (ev.session_id) {
    for (const [k, r] of Object.entries(records || {})) if (r && r.sessionId === ev.session_id) return k;
  }
  return (ev.pane && paneToKey && paneToKey.get(ev.pane)) || null;
}

// The roster's lookups, bound to one roster (parseRoster rows; anything else is parsed first).
function createRoster(rows) {
  const agents = parseRoster(rows);
  const byKey = new Map(agents.map((a) => [a.key, a]));

  const agentKeyForWindow = (windowName) => {
    const n = String(windowName || "").trim();
    return byKey.has(n) ? n : null;
  };

  // Parses `tmux list-panes -a -F PANE_FORMAT`, keeping only panes of `session` (default cc).
  // Returns { panes: Map(paneId -> key), agents: Map(key -> {paneId, panePid, title, command}) }.
  // A window holding several panes maps every pane id to the agent; the first pane is the agent's own.
  function parsePaneList(stdout, session = TMUX_SESSION) {
    const panes = new Map();
    const found = new Map();
    for (const line of String(stdout || "").split("\n")) {
      if (!line.trim()) continue;
      const parts = line.split("|");
      if (parts.length < 6) continue;
      const [sess, paneId, panePid, windowName] = parts;
      if (sess !== session) continue;
      const command = parts[parts.length - 1];
      const title = parts.slice(4, -1).join("|");
      const key = agentKeyForWindow(windowName);
      if (!key || !paneId || byKey.get(key).remote) continue; // a remote row's local window (an ssh terminal view) is not the agent: the remote add-on reads it
      panes.set(paneId, key);
      if (!found.has(key)) found.set(key, { paneId, panePid: Number(panePid) || null, title, command, windowName });
    }
    return { panes, agents: found };
  }

  // A lane's "<letter>: <name>", a desk name, or either name alone, with or without a trailing " [ref]" → key.
  function keyFromLabel(label) {
    const s = String(label || "").replace(/\s*\[[^\]\n]{1,40}\]\s*$/, "").trim();
    if (!s) return null;
    const lane = s.match(/^([A-Za-z0-9]{1,3}):\s/);
    if (lane) { const a = agents.find((x) => x.letter && x.letter === lane[1]); if (a) return a.key; }
    if (byKey.has(s)) return s;
    const low = s.toLowerCase();
    const byName = agents.find((a) => a.name.toLowerCase() === low);
    return byName ? byName.key : null;
  }

  // A SendMessage target or a peer `from` address → key. sockMap: Map(pid -> key).
  function keyFromAddress(addr, sockMap) {
    const s = String(addr || "").trim();
    const sock = s.match(/^uds:.*\/(\d+)\.sock$/);
    if (sock) return (sockMap && sockMap.get(Number(sock[1]))) || null;
    return keyFromLabel(s);
  }

  function keyFromPeer(peer, sockMap) {
    if (!peer) return null;
    return keyFromLabel(peer.name) || keyFromAddress(peer.from, sockMap);
  }

  const defaultMuted = agents.filter((a) => a.muted).map((a) => a.key);

  // A saved roster applied in place (SPEC "Settings take effect"): when it names the same keys and changes only names,
  // letters, desk, muted or order, every row object and both arrays are updated where they stand (the ~15 modules that
  // captured them see it on their next read) → true. A key added or removed, or a changed dir/settings/env/remote (each read
  // once by a launch or the link) → false and nothing changes: that save needs a restart.
  function update(rows) {
    const next = parseRoster(rows);
    if (next.length !== agents.length || next.some((r) => !byKey.has(r.key))) return false;
    if (next.some((r) => ["dir", "settings", "env", "remote"].some((f) => !same(r[f], byKey.get(r.key)[f])))) return false;
    for (const r of next) Object.assign(byKey.get(r.key), { letter: r.letter, name: r.name, desk: r.desk, muted: r.muted });
    agents.splice(0, agents.length, ...next.map((r) => byKey.get(r.key)));
    defaultMuted.splice(0, defaultMuted.length, ...agents.filter((a) => a.muted).map((a) => a.key));
    return true;
  }

  return { agents, defaultMuted, update, parsePaneList, keyFromLabel, keyFromAddress, keyFromPeer };
}

// Whether a pane's current command is Claude Code. An npm install reports "claude" or "claude.exe"; the native
// installer runs ~/.local/share/claude/versions/<version>, so tmux reports the bare version ("2.1.283").
function looksLikeClaude(command) {
  const c = String(command || "").trim();
  return /claude/i.test(c) || /^\d+\.\d+\.\d+$/.test(c);
}

module.exports = { TMUX_SESSION, PANE_FORMAT, looksLikeClaude, parseRoster, keptAt, renameRow, reorderRows, remoteOf, launchEnv, sessionName, createRoster, buildSockMap, peerFromPrompt, resolveAgentKey };
