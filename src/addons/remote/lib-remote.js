"use strict";
// Remote agents (SPEC § Remote agents): the pure half. An agent whose roster row says `remote: { host }` runs in tmux on
// another Mac; Control Room reads it over ssh (link.js) and mirrors its transcript and hook events here, so core reads
// a remote agent exactly like a local one. Nothing here runs a process.

const path = require("path");
const { projectDirName, parseTmuxField } = require("../../lib/sessions");

// An ssh host: an ~/.ssh/config alias or user@name. Never starts with "-" (no option injection), one word.
const HOST_RE = /^[A-Za-z0-9_][A-Za-z0-9._@-]{0,99}$/;
const WORD_RE = /^[A-Za-z0-9_-]{1,32}$/;
const SID_RE = /^[0-9a-f-]{36}$/i;
const validHost = (h) => typeof h === "string" && HOST_RE.test(h);

// Sends, answers, self-clear and Start to a remote agent are off (SPEC: until its state is read over the link and
// typing over ssh is measured). The one line every refusal shows.
const OFF_LINE = "This agent runs on another Mac. Sending to it from Control Room is off for now: type in its own terminal.";

// The ssh options every call uses. BatchMode: never a password prompt (there is no terminal to type it in); a key the
// user set up is the only door. One shared connection per host (ControlMaster), kept 2 minutes after the last use.
function sshArgs(host, cmDir) {
  return ["-o", "BatchMode=yes", "-o", "ConnectTimeout=6", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=2",
    "-o", "ControlMaster=auto", "-o", "ControlPersist=120", "-o", `ControlPath=${path.join(cmDir, "%C")}`, "--", host];
}

// The remote shell's PATH: a non-interactive ssh shell on a Mac lacks Homebrew's folders (where tmux lives).
const PATH_LINE = "export PATH=/opt/homebrew/bin:/usr/local/bin:$PATH";
const HOME_MARK = "@@CR-HOME@@";
const SESS_MARK = "@@CR-SESSIONS@@";
const q = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;

// One poll: the remote home, its tmux panes, then each LIVE Claude Code session file as one line.
function pollCommand(paneFormat) {
  return [PATH_LINE, `echo ${HOME_MARK}"$HOME"`, `tmux -u list-panes -a -F ${q(paneFormat)} 2>/dev/null`, `echo ${SESS_MARK}`,
    `for f in "$HOME"/.claude/sessions/*.json; do [ -f "$f" ] || continue; p="\${f##*/}"; p="\${p%.json}"; kill -0 "$p" 2>/dev/null && { tr -d '\\n' < "$f"; echo; }; done`,
  ].join("; ");
}

// The events stream: the last `back` lines (dropped below when already seen), then everything new.
const eventsCommand = (back = 200) => `tail -n ${Math.max(0, Math.min(2000, back | 0))} -F "$HOME"/.control-room/events/events.jsonl 2>/dev/null`;

// A remote transcript path, only one Claude Code itself would write: <home>/.claude/projects/<dir>/<uuid>.jsonl.
function remoteTranscript(p, home) {
  const s = String(p || "");
  if (!home || !s.startsWith(home + "/.claude/projects/")) return null;
  const rest = s.slice(home.length + "/.claude/projects/".length).split("/");
  if (rest.length !== 2 || !/^[A-Za-z0-9._-]{1,255}$/.test(rest[0]) || rest[0].startsWith(".") || !/^[0-9a-f-]{36}\.jsonl$/i.test(rest[1])) return null;
  return { dir: rest[0], file: rest[1] };
}
const mirrorPath = (root, host, t) => path.join(root, host, "projects", t.dir, t.file);

// Mirror a transcript: the remote size first (one line), then from `from` (a byte offset) or the last `tail` bytes.
function transcriptCommand(remote, { from = null, tail = 4 << 20 } = {}) {
  const start = Number.isFinite(from) && from >= 0 ? `${Math.floor(from)}` : `$(( s > ${tail} ? s - ${tail} : 0 ))`;
  return `s=$(wc -c < ${q(remote)} 2>/dev/null | tr -d ' '); [ -n "$s" ] || exit 3; o=${start}; [ "$o" -le "$s" ] || o=0; echo "$o"; tail -c +$((o + 1)) -F ${q(remote)} 2>/dev/null`;
}

// The poll's output → { home, panes: [{ session, paneId, panePid, window, title, command }], sessions: [session file] }.
function parsePoll(stdout) {
  const out = { home: null, panes: [], sessions: [] };
  let part = "head";
  for (const line of String(stdout || "").split("\n")) {
    if (line.startsWith(HOME_MARK)) { const h = line.slice(HOME_MARK.length).trim(); out.home = h.startsWith("/") ? h : null; part = "panes"; continue; }
    if (line === SESS_MARK) { part = "sessions"; continue; }
    if (part === "panes" && line.trim()) {
      const p = line.split("|");
      if (p.length < 6) continue;
      out.panes.push({ session: p[0], paneId: p[1], panePid: Number(p[2]) || null, window: p[3], title: p.slice(4, -1).join("|"), command: p[p.length - 1] });
    } else if (part === "sessions" && line.trim()) {
      try { const s = JSON.parse(line); if (s && typeof s === "object") out.sessions.push(s); } catch { /* a file mid-write */ }
    }
  }
  return out;
}

// The local pane id a remote pane goes by: never a real tmux id, so no local tmux call can reach it.
const paneRef = (host, paneId) => `r:${host}:${paneId}`;

// One host's rows ([{ key, remote: { host, window, session } }]) and its poll → what core merges:
// { agents: Map(key -> { paneId: null, remotePane, panePid: null, title, command, windowName, host }),
//   panes: Map(paneRef -> key), sessions: Map(key -> session info, transcript = the remote path) }.
function readPoll(rows, poll) {
  const agents = new Map(), panes = new Map(), sessions = new Map(), byPane = new Map();
  for (const r of rows) {
    const want = r.remote;
    for (const p of poll.panes) {
      if (p.session !== want.session || p.window !== want.window || !p.paneId) continue;
      panes.set(paneRef(want.host, p.paneId), r.key);
      byPane.set(p.paneId, r.key);
      if (!agents.has(r.key)) agents.set(r.key, { paneId: null, remotePane: p.paneId, panePid: null, title: p.title, command: p.command, windowName: p.window, host: want.host });
    }
  }
  const best = new Map();
  for (const s of poll.sessions) {
    if (s.kind !== undefined && s.kind !== "interactive") continue;
    if (typeof s.sessionId !== "string" || !SID_RE.test(s.sessionId) || typeof s.cwd !== "string" || !s.cwd.startsWith("/")) continue;
    const t = parseTmuxField(s.tmux), key = t && byPane.get(t.pane);
    const row = key && rows.find((r) => r.key === key);
    if (!row || t.session !== row.remote.session) continue;
    const startedAt = typeof s.startedAt === "number" ? s.startedAt : Infinity, cur = best.get(key);
    if (cur && cur.startedAt <= startedAt) continue;
    best.set(key, { startedAt, s });
  }
  for (const [key, { s }] of best) {
    const name = typeof s.name === "string" && s.name.trim() && s.name.length <= 120 ? s.name.trim() : null;
    sessions.set(key, { pid: Number(s.pid) || null, sessionId: s.sessionId, cwd: s.cwd, startedAt: typeof s.startedAt === "number" ? s.startedAt : 0, name,
      status: typeof s.status === "string" ? s.status : null, statusAt: typeof s.statusUpdatedAt === "number" ? s.statusUpdatedAt : 0,
      remoteTranscript: poll.home ? `${poll.home}/.claude/projects/${projectDirName(s.cwd)}/${s.sessionId}.jsonl` : null });
  }
  return { agents, panes, sessions };
}

// A remote hook line → the event core applies, or null: its pane renamed to paneRef, its transcript path to the local
// mirror (the caller starts that mirror), anything else as written. A transcript path that is not Claude Code's own is
// dropped (core would refuse it anyway).
function rewriteEvent(line, { host, home, root }) {
  let ev;
  try { ev = JSON.parse(line); } catch { return null; }
  if (!ev || typeof ev !== "object" || Array.isArray(ev)) return null;
  const out = { ...ev, remoteHost: host };
  if (typeof ev.pane === "string" && /^%\d+$/.test(ev.pane)) out.pane = paneRef(host, ev.pane); else delete out.pane;
  if (ev.transcript_path != null) {
    const t = remoteTranscript(ev.transcript_path, home);
    if (t) { out.transcript_path = mirrorPath(root, host, t); out.remoteTranscript = ev.transcript_path; } else delete out.transcript_path;
  }
  return out;
}

// Events already applied are not applied again after a reconnect replays the tail: anything at or before the newest
// `ts` seen is dropped, except lines at that same millisecond not seen yet (kept by their text).
function createSeen(lastTs = 0) {
  let last = Number.isFinite(lastTs) ? lastTs : 0, atLast = new Set();
  return {
    fresh(line, ts) {
      const t = Date.parse(ts);
      if (!Number.isFinite(t)) return false;
      if (t < last) return false;
      if (t === last) { if (atLast.has(line)) return false; atLast.add(line); return true; }
      last = t; atLast = new Set([line]);
      return true;
    },
    get last() { return last; },
  };
}

// Reconnect waits: 2 s doubling to a minute.
const backoff = (tries) => Math.min(60000, 2000 * 2 ** Math.max(0, Math.min(5, tries)));

// A refusal for a tmux call that would type into a remote agent's local window (an `ssh -t host tmux attach` terminal
// view named like the row): any key or paste aimed at `=<session>:=<key>` of a remote key. → the reason, or null.
const WRITERS = new Set(["send-keys", "send", "paste-buffer", "pasteb", "respawn-pane", "respawnp", "kill-pane", "killp", "kill-window", "killw"]);
function blockedCall(args, remoteKeys) {
  if (!Array.isArray(args) || !remoteKeys || !remoteKeys.size || !WRITERS.has(args[0])) return null;
  const i = args.indexOf("-t"), t = i >= 0 ? String(args[i + 1] || "") : "";
  const m = t.match(/^=?[^:]*:=?([^.:]+)/);
  return m && remoteKeys.has(m[1]) ? OFF_LINE : null;
}

module.exports = { HOST_RE, WORD_RE, OFF_LINE, validHost, sshArgs, pollCommand, eventsCommand, transcriptCommand, remoteTranscript, mirrorPath,
  parsePoll, paneRef, readPoll, rewriteEvent, createSeen, backoff, blockedCall };
