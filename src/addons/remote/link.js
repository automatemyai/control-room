"use strict";
const { crHome } = require("../../lib/home"); // the app's home folder (lib/home.js)
// Remote agents (SPEC § Remote agents): the ssh half. Per host: a poll every POLL_MS (its tmux panes and live session
// files), one `tail -F` of its hook events, and one `tail -F` per transcript being read, each mirrored into
// ~/.control-room/remote/<host>/. Every process reconnects on its own (lib-remote backoff). Nothing here types into,
// writes to or starts anything on the other Mac: every command it runs there only reads.

const fs = require("fs");
const path = require("path");
const os = require("os");
const R = require("./lib-remote");

const POLL_MS = 3000;
const STALE_MS = 30000;       // a host's last good poll is kept this long after polls start failing, then its agents drop
const SWEEP_MS = 10 * 60000;  // a transcript mirror no poll or event asked for in this long stops
const QUEUE_MAX = 5000;

function lineSplitter(onLine) {
  let buf = "";
  return (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (line) onLine(line); }
    if (buf.length > 4 << 20) buf = ""; // one over-long line: dropped, never held forever
  };
}

// rows: roster rows with `remote`. d (all optional, for tests): { spawn, execFile, now, later(fn, ms) → handle,
// cancel(handle), root, cmDir, store (get/set), onChange, paneFormat, sshBin }.
function createRemote(rows, d = {}) {
  const now = d.now || Date.now;
  const later = d.later || ((fn, ms) => { const t = setTimeout(fn, ms); if (t.unref) t.unref(); return t; });
  const cancel = d.cancel || clearTimeout;
  const spawn = d.spawn || require("child_process").spawn;
  const execFile = d.execFile || require("child_process").execFile;
  const root = d.root || path.join(crHome(os.homedir()), "remote");
  const cmDir = d.cmDir || path.join(root, "cm");
  const sshBin = d.sshBin || "/usr/bin/ssh";
  const onChange = d.onChange || (() => {});
  const store = d.store || { get: () => undefined, set: () => {} };
  const mine = rows.filter((r) => r && r.remote && R.validHost(r.remote.host));
  const remoteKeys = new Set(mine.map((r) => r.key));
  const hosts = new Map(); // host -> { rows, poll, pollAt, home, state, why, since, tries, timer, events: child, evTries, seen }
  const mirrors = new Map(); // remote path -> { host, local, offset, child, tries, wantedAt, timer, stopped }
  const queue = [];
  let stopped = false;

  try { fs.mkdirSync(cmDir, { recursive: true, mode: 0o700 }); } catch { /* the first ssh says why */ }
  const ssh = (host, cmd) => [...R.sshArgs(host, cmDir), cmd];
  const savedTs = () => store.get("remoteEventTs") || {};

  for (const r of mine) {
    const h = hosts.get(r.remote.host) || { rows: [], poll: null, pollAt: 0, home: null, state: "connecting", why: null, since: now(), tries: 0,
      timer: null, events: null, evTries: 0, evTimer: null, seen: R.createSeen(savedTs()[r.remote.host]) };
    h.rows.push(r);
    hosts.set(r.remote.host, h);
  }

  function setState(host, h, state, why) {
    if (h.state === state && h.why === why) return;
    h.state = state; h.why = why || null; h.since = now();
    onChange();
  }

  // ---- the poll ----
  function pollOnce(host, h) {
    if (stopped) return;
    execFile(sshBin, ssh(host, R.pollCommand(d.paneFormat || require("../../lib/agents").PANE_FORMAT)), { timeout: 10000, maxBuffer: 4 << 20 }, (err, stdout, stderr) => {
      if (stopped) return;
      if (err) {
        h.tries++;
        if (h.poll && now() - h.pollAt > STALE_MS) { h.poll = null; onChange(); }
        setState(host, h, "down", whyOf(err, stderr));
        h.timer = later(() => pollOnce(host, h), R.backoff(h.tries - 1));
        return;
      }
      const poll = R.parsePoll(stdout);
      h.tries = 0; h.poll = poll; h.pollAt = now(); h.home = poll.home || h.home;
      setState(host, h, h.home ? "up" : "down", h.home ? null : "the other Mac did not say its home folder");
      if (h.home && !h.events && !h.evTimer) startEvents(host, h);
      onChange();
      h.timer = later(() => pollOnce(host, h), POLL_MS);
    });
  }

  // ---- the events stream ----
  function startEvents(host, h) {
    if (stopped) return;
    h.evTimer = null;
    const child = spawn(sshBin, ssh(host, R.eventsCommand(200)), { stdio: ["ignore", "pipe", "pipe"] });
    h.events = child;
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", lineSplitter((line) => {
      h.evTries = 0;
      let ts = null;
      try { ts = JSON.parse(line).ts; } catch { return; }
      if (!h.seen.fresh(line, ts)) return;
      const ev = R.rewriteEvent(line, { host, home: h.home, root });
      if (!ev) return;
      if (ev.remoteTranscript) mirror(host, ev.remoteTranscript);
      queue.push(ev);
      if (queue.length > QUEUE_MAX) queue.splice(0, queue.length - QUEUE_MAX);
    }));
    child.stderr.resume();
    const again = () => {
      if (h.events !== child) return;
      h.events = null;
      if (stopped) return;
      h.evTries++;
      h.evTimer = later(() => startEvents(host, h), R.backoff(h.evTries - 1));
    };
    child.on("exit", again);
    child.on("error", again);
  }

  // ---- transcript mirrors ----
  // The local mirror of a remote transcript, started (or kept) now. → its local path, or null for a path that is not
  // Claude Code's own on that host.
  function mirror(host, remote) {
    const h = hosts.get(host);
    const t = h && R.remoteTranscript(remote, h.home);
    if (!t) return null;
    let m = mirrors.get(remote);
    if (!m) {
      const local = R.mirrorPath(root, host, t);
      try { fs.mkdirSync(path.dirname(local), { recursive: true, mode: 0o700 }); fs.writeFileSync(local, "", { mode: 0o600 }); } catch { return null; }
      m = { host, local, offset: null, child: null, tries: 0, wantedAt: now(), timer: null, stopped: false };
      mirrors.set(remote, m);
      startMirror(remote, m);
    }
    m.wantedAt = now();
    return m.local;
  }

  function startMirror(remote, m) {
    if (stopped || m.stopped) return;
    m.timer = null;
    const child = spawn(sshBin, ssh(m.host, R.transcriptCommand(remote, { from: m.offset })), { stdio: ["ignore", "pipe", "pipe"] });
    m.child = child;
    let head = "", started = false, skip = false;
    child.stdout.on("data", (buf) => {
      if (m.child !== child) return;
      m.tries = 0;
      if (!started) {
        head += buf.toString("latin1");
        const i = head.indexOf("\n");
        if (i < 0) { if (head.length > 40) child.kill(); return; }
        const at = Number(head.slice(0, i));
        if (!Number.isFinite(at) || at < 0) { child.kill(); return; }
        started = true;
        skip = m.offset === null && at > 0; // a tail that starts mid-line: the partial first line is dropped
        if (m.offset !== null && at < m.offset) { try { fs.writeFileSync(m.local, ""); } catch { /* next append says */ } } // the remote file shrank: start over
        m.offset = at;
        buf = Buffer.from(head.slice(i + 1), "latin1");
      }
      if (skip) {
        const nl = buf.indexOf(0x0a);
        if (nl < 0) { m.offset += buf.length; return; }
        m.offset += nl + 1; buf = buf.subarray(nl + 1); skip = false;
      }
      if (!buf.length) return;
      try { fs.appendFileSync(m.local, buf); m.offset += buf.length; } catch { child.kill(); }
    });
    child.stderr.resume();
    const again = () => {
      if (m.child !== child) return;
      m.child = null;
      if (stopped || m.stopped) return;
      m.tries++;
      m.timer = later(() => startMirror(remote, m), R.backoff(m.tries - 1));
    };
    child.on("exit", again);
    child.on("error", again);
  }

  function sweep() {
    const t = now();
    for (const [remote, m] of mirrors) {
      if (t - m.wantedAt < SWEEP_MS) continue;
      m.stopped = true;
      if (m.timer) cancel(m.timer);
      if (m.child) m.child.kill();
      mirrors.delete(remote);
    }
  }

  // ---- what core reads ----
  // Every host's last good poll, merged: { agents, panes, sessions } (lib-remote readPoll), each session with its
  // local mirror path (started now) as `transcript`.
  function merged() {
    const out = { agents: new Map(), panes: new Map(), sessions: new Map() };
    for (const [host, h] of hosts) {
      if (!h.poll) continue;
      const r = R.readPoll(h.rows, h.poll);
      for (const [k, v] of r.agents) out.agents.set(k, v);
      for (const [k, v] of r.panes) out.panes.set(k, v);
      for (const [k, info] of r.sessions) {
        const local = info.remoteTranscript ? mirror(host, info.remoteTranscript) : null;
        out.sessions.set(k, { ...info, transcript: local });
      }
    }
    sweep();
    return out;
  }

  // The events read since the last call, oldest first; the newest `ts` per host is saved so a restart does not apply
  // them twice.
  function takeEvents() {
    if (!queue.length) return [];
    const out = queue.splice(0, queue.length);
    const ts = { ...savedTs() };
    for (const [host, h] of hosts) if (h.seen.last) ts[host] = h.seen.last;
    store.set("remoteEventTs", ts);
    return out;
  }

  // Each host's link for the Mac's Settings and the agent rows: { host, state: connecting | up | down, why, since, keys }.
  const links = () => [...hosts].map(([host, h]) => ({ host, state: h.state, why: h.why, since: h.since, keys: h.rows.map((r) => r.key) }));
  const linkOf = (key) => links().find((l) => l.keys.includes(key)) || null;

  function start() { for (const [host, h] of hosts) pollOnce(host, h); }
  function stop() {
    stopped = true;
    for (const h of hosts.values()) { if (h.timer) cancel(h.timer); if (h.evTimer) cancel(h.evTimer); if (h.events) h.events.kill(); }
    for (const m of mirrors.values()) { m.stopped = true; if (m.timer) cancel(m.timer); if (m.child) m.child.kill(); }
  }

  return { remoteKeys, start, stop, merged, takeEvents, links, linkOf, mirror, root,
    blockedCall: (args) => R.blockedCall(args, remoteKeys) };
}

// Why ssh failed, in plain words (stderr is never shown raw: it can carry a host's banner).
function whyOf(err, stderr) {
  const s = String(stderr || "");
  if (err && err.killed) return "the other Mac did not answer in time";
  if (/Permission denied|publickey/i.test(s)) return "its ssh key was not accepted";
  if (/Could not resolve|Name or service not known|nodename nor servname/i.test(s)) return "this Mac cannot find that name";
  if (/timed out|No route|Connection refused|Host is down|unreachable/i.test(s)) return "not reachable (awake, same network, Remote Login on?)";
  if (/Host key verification failed/i.test(s)) return "its host key is not known yet: connect once in Terminal";
  return "the connection failed";
}

module.exports = { createRemote, whyOf, POLL_MS, STALE_MS };
