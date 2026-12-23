"use strict";
const { crHome } = require("./home"); // the app's home folder (lib/home.js)
// Shared dev servers (SPEC § "Dev servers"): one `next dev` per project folder, run by Switchboard outside every
// lane. Used by main (the rail's Start/Stop, the idle stop) and by the lane command (src/bin/devserver.js), so both
// start a server the same way and two callers start one.
//
// Running = Next's own <dir>/.next/dev/lock ({pid, port}) names a live pid (a server started anywhere). Ours = our
// state file <stateDir>/<id>.json ({pid, startedAt, lastUsed, logOffset}) names a live pid; only ours has a log.
//
// deps (tests pass fakes): { servers (parseDevServers rows), stateDir, nodeBin (absolute or null), env (the caller's),
//   launchMarks ([env names]), read(path) → text|null, write(path, text), mkdir(path) → true | false when it exists,
//   rmdir(path) (recursive, quiet), mtime(path) → ms|null, readFrom(path, offset) → { text, size }, emptyFile(path),
//   spawn(cmd, args, { cwd, env, logPath }) → pid (detached: its own process group), alive(pid) → bool,
//   kill(pid, signal) (negative pid = the group), parentOf(pid) → { ppid, args }|null, httpStatus(url) → Promise<number>,
//   now(), sleep(ms), selfPid, selfCmd }

const START_WAIT_MS = 180000;
const STARTING_STALE_MS = 3 * 60 * 1000;
const SICK_RESTART_MS = 10 * 60 * 1000;
const IDLE_MS = 30 * 60 * 1000;
const IN_USE_MS = 5 * 60 * 1000;   // used this recently → "In use"; after → "Idle 12m" (his 12-07: "Used 0m ago" said nothing)
const TERM_WAIT_MS = 15000;
const STOP_LOCK_EMPTY_STALE_MS = 30000; // heavy.sh: a lock with no pid file older than 30 s is taken over
const REQ_RE = /^\s*(GET|POST|PUT|PATCH|DELETE|HEAD) \//m;

// The config's devServers rows, checked: bad rows are dropped.
function parseDevServers(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const id = typeof r.id === "string" && /^[A-Za-z0-9-]{1,40}$/.test(r.id) ? r.id : null;
    const name = typeof r.name === "string" && r.name.trim() && r.name.length <= 40 ? r.name.trim() : null;
    const dir = typeof r.dir === "string" && r.dir.startsWith("/") ? r.dir.replace(/\/+$/, "") : null;
    const port = Number.isInteger(r.port) && r.port > 0 && r.port < 65536 ? r.port : null;
    if (!id || !name || !dir || !port || seen.has(id)) continue;
    const readyPath = typeof r.readyPath === "string" && r.readyPath.startsWith("/") ? r.readyPath : "/";
    const stopLock = typeof r.stopLock === "string" && r.stopLock.startsWith("/") ? r.stopLock.replace(/\/+$/, "") : null;
    seen.add(id);
    out.push({ id, name, dir, port, readyPath, stopLock });
  }
  return out;
}

// Node by absolute path: a Finder-opened app's PATH has none.
function findNode(exists, envPath) {
  const dirs = ["/opt/homebrew/bin", "/usr/local/bin", ...String(envPath || "").split(":").filter((p) => p.startsWith("/"))];
  for (const d of dirs) if (exists(`${d}/node`)) return `${d}/node`;
  return null;
}

// The server's env: the caller's minus CLAUDE*, NODE_ENV and the launch marks (a lane's marker never rides along).
function serverEnv(env, launchMarks) {
  const drop = new Set(["NODE_ENV", ...(launchMarks || [])]);
  const out = {};
  for (const [k, v] of Object.entries(env || {})) if (!k.startsWith("CLAUDE") && !drop.has(k)) out[k] = v;
  return out;
}

const ago = (ms) => {
  const m = Math.max(0, Math.floor(ms / 60000));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
};

function createDevServers(d) {
  const byId = new Map(d.servers.map((s) => [s.id, s]));
  const statePath = (id) => `${d.stateDir}/${id}.json`;
  const logPath = (id) => `${d.stateDir}/${id}.log`;
  const startingPath = (id) => `${d.stateDir}/${id}.starting`;
  const sickPath = (id) => `${d.stateDir}/${id}.sick`; // when up last restarted it for a 5xx (ms)
  const json = (text) => { try { const v = JSON.parse(text); return v && typeof v === "object" ? v : null; } catch { return null; } };
  const livePid = (v) => (v && Number.isInteger(v.pid) && v.pid > 0 && d.alive(v.pid) ? v.pid : null);
  const busy = {}; // id -> "starting" | "stopping" | "waiting" (this process only)

  function readState(id) { return json(d.read(statePath(id))); }
  function writeState(id, st) { d.write(statePath(id), JSON.stringify(st)); }

  // { running, pid, port, ours, startedAt, lastUsed } for one server.
  function status(id) {
    const s = byId.get(id);
    const lock = json(d.read(`${s.dir}/.next/dev/lock`));
    const lockPid = livePid(lock);
    const st = readState(id);
    const ourPid = livePid(st);
    // Ours when our process is alive and Next's lock (when it names one) is held by a process under it.
    const ours = !!ourPid && (!lockPid || lockPid === ourPid || isUnder(lockPid, ourPid));
    const running = !!lockPid || ours;
    return {
      running, ours, pid: lockPid || ourPid || null,
      port: (lock && Number.isInteger(lock.port) && lock.port) || s.port,
      startedAt: ours ? st.startedAt : null, lastUsed: ours ? st.lastUsed : null,
    };
  }
  function isUnder(pid, root) {
    for (let p = pid, n = 0; p && p > 1 && n < 8; n++) {
      if (p === root) return true;
      const par = d.parentOf(p);
      p = par && par.ppid;
    }
    return false;
  }

  const url = (s, st) => `http://localhost:${(st && st.port) || s.port}`;

  // The lane command's `up`: running → stamp lastUsed and say so; else start it.
  async function up(id) {
    const s = byId.get(id);
    if (!s) return { ok: false, line: `No dev server named ${id}.` };
    const st = status(id);
    if (st.running) {
      // Alive but broken (B's report 2026-12-09 11:39 AM CST: every page 500, Turbopack "Failed to write app endpoint …
      // No such file or directory", and `up` said running): readyPath answering 5xx → stop and start it again, at most
      // once per SICK_RESTART_MS. A page a lane broke stays 500 after the restart: then said, never restarted in a loop.
      const code = await d.httpStatus(`http://127.0.0.1:${st.port}${s.readyPath}`).catch(() => 0);
      if (code >= 500) {
        const last = Number(d.read(sickPath(id))) || 0;
        if (d.now() - last < SICK_RESTART_MS) return { ok: false, line: `${s.name} is running but ${s.readyPath} answers ${code}, also after a restart ${ago(d.now() - last)} ago${lastLogLine(id)}.` };
        d.write(sickPath(id), String(d.now()));
        const down = await stop(id, { wait: true });
        if (!down.ok) return { ok: false, line: `${s.name} answers ${code} on ${s.readyPath} and couldn't be restarted: ${down.line}` };
        const r = await start(id);
        return r.ok ? { ...r, line: `restarted: it answered ${code} · ${r.line.replace(/^started: /, "")}` } : r;
      }
      if (st.ours) { const o = readState(id); if (o) writeState(id, { ...o, lastUsed: d.now() }); }
      const how = st.ours ? `running ${ago(d.now() - st.startedAt)}` : "running (an agent started it, not Switchboard)";
      return { ok: true, already: true, line: `up: ${s.name} · ${url(s, st)} · ${how}` };
    }
    return start(id);
  }

  async function start(id) {
    const s = byId.get(id);
    if (!s) return { ok: false, line: `No dev server named ${id}.` };
    if (status(id).running) return { ok: false, line: `${s.name} is already running.` };
    if (!d.nodeBin) return { ok: false, line: "Node isn't installed where Switchboard looks (/opt/homebrew/bin, /usr/local/bin, PATH)." };
    const nextBin = `${s.dir}/node_modules/next/dist/bin/next`;
    if (d.read(nextBin) == null) return { ok: false, line: `Next isn't installed in ${s.dir}.` };
    // Two callers start one: the second waits for the first's server instead.
    if (!d.mkdir(startingPath(id))) {
      const m = d.mtime(startingPath(id));
      if (m != null && d.now() - m < STARTING_STALE_MS) return waitFor(id, s, null, "already starting");
      d.rmdir(startingPath(id));
      if (!d.mkdir(startingPath(id))) return waitFor(id, s, null, "already starting");
    }
    busy[id] = "starting";
    const t0 = d.now();
    try {
      d.emptyFile(logPath(id));
      const pid = d.spawn(d.nodeBin, [nextBin, "dev", "-p", String(s.port), "-H", "0.0.0.0"], {
        cwd: s.dir, env: serverEnv(d.env, d.launchMarks), logPath: logPath(id),
      });
      if (!pid) return { ok: false, line: `${s.name} didn't start.` };
      writeState(id, { pid, startedAt: t0, lastUsed: t0, logOffset: 0 });
      return await waitFor(id, s, pid, null, t0);
    } catch (e) {
      return { ok: false, line: `${s.name} didn't start (${String((e && e.message) || e).slice(0, 120)}).` };
    } finally {
      d.rmdir(startingPath(id));
      delete busy[id];
    }
  }

  // Waits for readyPath → 200 (≤ 180 s). pid: ours, given up on when it dies.
  async function waitFor(id, s, pid, note, t0 = d.now()) {
    const target = `http://127.0.0.1:${s.port}${s.readyPath}`;
    while (d.now() - t0 < START_WAIT_MS) {
      if (pid && !d.alive(pid)) return { ok: false, line: `${s.name} stopped while starting${lastLogLine(id)}.` };
      const code = await d.httpStatus(target).catch(() => 0);
      if (code === 200) {
        const secs = Math.max(1, Math.round((d.now() - t0) / 1000));
        return { ok: true, line: `started: ${s.name} · ${url(s)} · ready in ${secs}s${note ? ` (${note} elsewhere)` : ""}` };
      }
      await d.sleep(1000);
    }
    return { ok: false, line: `${s.name} wasn't ready after ${START_WAIT_MS / 1000}s${lastLogLine(id)}.` };
  }
  function lastLogLine(id) {
    const r = d.readFrom(logPath(id), 0);
    const last = String((r && r.text) || "").split("\n").map((l) => l.trim()).filter(Boolean).pop();
    return last ? `; its log ends: "${last.slice(0, 120)}"` : "";
  }

  // heavy.sh's lock: mkdir; pid, cmd, start files; a dead holder's (or an empty one's, after 30 s) taken over.
  function takeStopLock(s) {
    if (!s.stopLock) return true;
    for (let i = 0; i < 2; i++) {
      if (d.mkdir(s.stopLock)) {
        d.write(`${s.stopLock}/pid`, String(d.selfPid));
        d.write(`${s.stopLock}/cmd`, d.selfCmd || "control-room devserver stop");
        d.write(`${s.stopLock}/start`, String(Math.floor(d.now() / 1000)));
        return true;
      }
      const holder = parseInt(String(d.read(`${s.stopLock}/pid`) || "").trim(), 10);
      const m = d.mtime(s.stopLock);
      const dead = Number.isInteger(holder) ? !d.alive(holder) : m != null && d.now() - m > STOP_LOCK_EMPTY_STALE_MS;
      if (!dead) return false;
      d.rmdir(s.stopLock);
    }
    return false;
  }
  function releaseStopLock(s) {
    if (s.stopLock && String(d.read(`${s.stopLock}/pid`) || "").trim() === String(d.selfPid)) d.rmdir(s.stopLock);
  }

  // Stop: { wait } retries the build lock for 60 s (the button), else one try (the idle stop).
  async function stop(id, { wait = false } = {}) {
    const s = byId.get(id);
    if (!s) return { ok: false, line: `No dev server named ${id}.` };
    const st = status(id);
    if (!st.running) { d.rmdir(statePath(id)); return { ok: true, line: `${s.name} is stopped.` }; }
    let got = takeStopLock(s);
    if (!got && wait) {
      busy[id] = "waiting";
      const until = d.now() + 60000;
      while (!got && d.now() < until) { await d.sleep(1000); got = takeStopLock(s); }
    }
    if (!got) { delete busy[id]; return { ok: false, busy: true, line: "Waiting for a build to finish." }; }
    busy[id] = "stopping";
    try {
      const pids = [];
      if (st.ours) {
        const o = readState(id);
        pids.push(o.pid);
        sig(-o.pid, "SIGTERM");
      } else {
        pids.push(st.pid);
        const par = d.parentOf(st.pid);
        if (par && par.ppid > 1 && /\bnext\b.*\bdev\b/.test(par.args || "")) { pids.push(par.ppid); sig(par.ppid, "SIGTERM"); }
        sig(st.pid, "SIGTERM");
      }
      const left = () => pids.filter((p) => d.alive(p));
      const t0 = d.now();
      while (left().length && d.now() - t0 < TERM_WAIT_MS) await d.sleep(250);
      if (left().length) {
        if (st.ours) sig(-pids[0], "SIGKILL");
        for (const p of left()) sig(p, "SIGKILL");
        await d.sleep(500);
      }
      if (st.ours) d.rmdir(statePath(id));
      return left().length ? { ok: false, line: `${s.name} didn't stop.` } : { ok: true, line: `${s.name} stopped.` };
    } finally {
      releaseStopLock(s);
      delete busy[id];
    }
  }
  function sig(pid, signal) { try { d.kill(pid, signal); } catch { /* already gone */ } }

  // Main, every 60 s: our log's request lines move lastUsed; ours idle 30 min → stop (a busy build lock → next tick).
  async function tick() {
    let changed = false;
    for (const s of d.servers) {
      if (busy[s.id]) continue;
      const st = status(s.id);
      if (!st.running || !st.ours) continue;
      const o = readState(s.id);
      const r = d.readFrom(logPath(s.id), o.logOffset || 0);
      if (r && r.size !== o.logOffset) {
        const next = { ...o, logOffset: r.size };
        if (REQ_RE.test(r.text)) next.lastUsed = d.now();
        writeState(s.id, next);
        if (next.lastUsed !== o.lastUsed) changed = true;
      }
      const lastUsed = (readState(s.id) || o).lastUsed;
      if (d.now() - lastUsed > IDLE_MS) { const res = await stop(s.id); if (res.ok) changed = true; }
    }
    return changed;
  }

  // The rail's rows.
  function view() {
    return d.servers.map((s) => {
      const st = status(s.id);
      const phase = busy[s.id] || (st.running ? "running" : "stopped");
      let words;
      if (phase === "starting") words = "Starting…";
      else if (phase === "stopping") words = "Stopping…";
      else if (phase === "waiting") words = "waiting for a build to finish";
      else if (!st.running) words = "Off";
      else if (st.ours) words = d.now() - st.lastUsed < IN_USE_MS ? "In use" : `Idle ${ago(d.now() - st.lastUsed)}`;
      else words = "Started by an agent · won't turn off on its own";
      return { id: s.id, name: s.name, port: st.port, phase, running: st.running, ours: st.ours, words };
    });
  }

  return { status, up, start, stop, tick, view, ids: () => d.servers.map((s) => s.id) };
}

// The real deps for main and the lane command (tests never call this).
function nodeDeps({ servers, home, env = process.env, launchMarks = [], selfCmd }) {
  const fs = require("fs");
  const cp = require("child_process");
  const http = require("http");
  const stateDir = `${crHome(home)}/devservers`;
  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  return {
    servers, stateDir, env, launchMarks, selfPid: process.pid, selfCmd,
    nodeBin: findNode((p) => { try { fs.accessSync(p, fs.constants.X_OK); return true; } catch { return false; } }, env.PATH),
    read: (p) => { try { return fs.readFileSync(p, "utf8"); } catch { return null; } },
    write: (p, t) => fs.writeFileSync(p, t, { mode: 0o600 }),
    mkdir: (p) => { try { fs.mkdirSync(p); return true; } catch (e) { if (e.code === "EEXIST") return false; throw e; } },
    rmdir: (p) => { try { fs.rmSync(p, { recursive: true, force: true }); } catch { /* gone */ } },
    mtime: (p) => { try { return fs.statSync(p).mtimeMs; } catch { return null; } },
    readFrom: (p, offset) => {
      let fd;
      try {
        fd = fs.openSync(p, "r");
        const size = fs.fstatSync(fd).size;
        const from = offset > size ? 0 : offset; // emptied at a start → read from the top
        const n = Math.min(size - from, 4 * 1024 * 1024);
        const buf = Buffer.alloc(Math.max(0, n));
        if (n > 0) fs.readSync(fd, buf, 0, n, size - n);
        return { text: buf.toString("utf8"), size };
      } catch { return { text: "", size: offset }; } finally { if (fd != null) fs.closeSync(fd); }
    },
    emptyFile: (p) => fs.writeFileSync(p, "", { mode: 0o600 }),
    spawn: (cmd, args, { cwd, env: e, logPath }) => {
      const fd = fs.openSync(logPath, "a", 0o600);
      try {
        const child = cp.spawn(cmd, args, { cwd, env: e, detached: true, stdio: ["ignore", fd, fd] });
        child.on("error", () => {});
        child.unref();
        return child.pid;
      } finally { fs.closeSync(fd); }
    },
    alive: (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } },
    kill: (pid, signal) => process.kill(pid, signal),
    parentOf: (pid) => {
      try {
        const out = cp.execFileSync("/bin/ps", ["-o", "ppid=,args=", "-p", String(pid)], { encoding: "utf8", timeout: 3000 });
        const m = /^\s*(\d+)\s+(.*)$/.exec(out.trim());
        if (!m) return null;
        const args = cp.execFileSync("/bin/ps", ["-o", "args=", "-p", m[1]], { encoding: "utf8", timeout: 3000 }).trim();
        return { ppid: Number(m[1]), args };
      } catch { return null; }
    },
    httpStatus: (u) => new Promise((resolve) => {
      const req = http.get(u, { timeout: 5000 }, (res) => { res.resume(); resolve(res.statusCode || 0); });
      req.on("timeout", () => { req.destroy(); resolve(0); });
      req.on("error", () => resolve(0));
    }),
    now: () => Date.now(),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  };
}

// The address another computer opens a dev server at (Open on laptop): the Mac's Tailscale name when the phone door
// has one (it works on any network), else this Mac's private-network IPv4 (os.networkInterfaces() shape), else "".
function remoteHost(phoneHost, ifaces) {
  if (phoneHost) return phoneHost;
  const priv = (a) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a);
  for (const list of Object.values(ifaces || {})) for (const i of list || []) {
    if (i && (i.family === "IPv4" || i.family === 4) && !i.internal && priv(i.address)) return i.address;
  }
  return "";
}

module.exports = { parseDevServers, findNode, serverEnv, createDevServers, ago, remoteHost, REQ_RE, IDLE_MS, nodeDeps };
