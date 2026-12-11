"use strict";
// Robots, main's side (SPEC "Robots"): reads the user's Mac automations (~/Library/LaunchAgents/<prefix>*.plist), launchd's
// live state for each, and log-file mtimes, and hands lib/robots.js the facts. READ ONLY: it never loads, unloads,
// starts or stops anything (no launchctl verb but `list` and `print`). 🚨 Never opens a log: only stat (mtime) and a
// folder listing to find a robot's dated run logs; arguments and env from the plist or `launchctl print` are parsed
// in memory and dropped; the stdout/stderr paths reach a page only inside a "Have X fix it" ask (and "Show log" reveals
// one in Finder on the Mac, the user's click). Refreshed every minute and on the panel's open (at most every 5 s then).
// "Have X fix it" sends main's ask to the lane without opening its chat and follows it to an answer (lib/robotfix.js):
// the records live in the store (`robotFixes`), so a window reload or a relaunch keeps them.

const fs = require("fs");
const path = require("path");
const os = require("os");
const { execFile } = require("child_process");
const R = require("./lib");
const F = require("./fix");
const Button = require("../../lib/buttontag");
const CFG = require("../../main/config");

const ownersFile = () => CFG.absPath(CFG.config(), "robotOwnersFile");

const EVERY_MS = 60000, FORCE_MS = 5000, EXEC_MS = 5000;
const SELF_CHECK_STALE = 7 * R.DAY + 2 * R.HOUR;

const run = (cmd, args) => new Promise((resolve) => {
  execFile(cmd, args, { timeout: EXEC_MS, maxBuffer: 4 << 20 }, (err, stdout) => resolve({ ok: !err, out: String(stdout || "") }));
});
const mtimeOf = async (p) => { try { return (await fs.promises.stat(p)).mtimeMs; } catch { return null; } };

// The owning lane (null: no button) and, while the robot needs a look, the ask its "Have X fix it" button drafts. The
// ask is the only place a log PATH reaches a page; a log's contents never do.
function withOwner(row, m, registry) {
  const owner = R.ownerOf(row.id, registry);
  const ask = owner ? R.fixAsk({ ...row, label: m && m.label, logs: m ? m.logs : [] }) : "";
  return { ...row, owner, unregistered: !owner && R.isRobot(row.id), ask: ask || null };
}

// deps: { dir?, uid?, exec?(cmd, args) → { ok, out }, now?, store?, onChange?, selfCheck?() → { at, running } | null,
//   signals?() → the signals check's robot row (lib/signalcheck.js robotRow) | null,
//   lanes?: { send(key, text) → Promise<{ ok, error? }>, lane(key) → { status, since } | null (not running), items(key) → chat items },
//   reveal?(path) (the Mac's Finder), catalog? (config robots: prefix, runDir, ownerKey, names, words, purposes, runLogs),
//   owners? ({ keys: the roster's keys, keeper: config keeper }; unset → left as set) }
// The catalog's runDir holds the robots' own run files; unset → none read.
function createRobots(d = {}) {
  const dir = d.dir || path.join(os.homedir(), "Library", "LaunchAgents");
  const catalog = d.catalog || CFG.robots();
  R.setCatalog(catalog);
  if (d.owners) R.setOwners(d.owners);
  const runDir = catalog.runDir || "";
  const uid = d.uid ?? process.getuid();
  const exec = d.exec || run, now = d.now || Date.now;
  let last = null, lastAt = 0, inflight = null, timer = null, startedAt = now();
  // launchd's run counter per label, to see a quiet run happen: { runs, at (sample time), ran (ms | null), from (first
  // sample: how long it has been watched) }.
  const seen = { ...((d.store && d.store.get("robotsSeen")) || {}) };
  // "Have X fix it", one per robot id (lib/robotfix.js). A stored "sending" one was cut off by a relaunch: restore().
  const fixes = {};
  for (const [id, f] of Object.entries((d.store && d.store.get("robotFixes")) || {})) { const r = F.restore(f); if (r && r.robot === id) fixes[id] = r; }
  const sending = new Set(); // robot ids with a send in flight (one at a time each)
  let logsOf = {};           // id → its log paths, from the last read (Show log); never sent to a page

  async function readPlists() {
    let names = [];
    try { names = (await fs.promises.readdir(dir)).filter((n) => R.isRobot(n) && n.endsWith(".plist")); } catch { return []; }
    const out = [];
    for (const n of names.sort()) {
      const file = path.join(dir, n);
      const r = await exec("/usr/bin/plutil", ["-convert", "json", "-o", "-", file]);
      let m = null;
      try { m = r.ok ? R.plistModel(JSON.parse(r.out)) : null; } catch { m = null; }
      if (m) out.push({ ...m, since: await mtimeOf(file) });
    }
    return out;
  }

  // The newest mtime among its launchd logs and its own dated run logs beside them (names matched, never opened).
  async function lastLogAt(m) {
    const match = R.runLogMatcher(m.label);
    let best = null;
    const take = (t) => { if (t && (!best || t > best)) best = t; };
    for (const p of m.logs) take(await mtimeOf(p));
    for (const folder of new Set(m.logs.map((p) => path.dirname(p)))) {
      let names = [];
      try { names = (await fs.promises.readdir(folder)).filter(match).sort().reverse().slice(0, 6); } catch { continue; }
      for (const n of names) take(await mtimeOf(path.join(folder, n)));
    }
    return best;
  }

  // The robot's own run file (lib/robots.js parseRunFile): a plain file only (never a link), small; untrusted.
  async function runFileOf(label, t) {
    if (!runDir) return null;
    const file = path.join(runDir, label + ".json");
    try {
      const st = await fs.promises.lstat(file);
      if (!st.isFile() || st.size > 4096) return null;
      return R.parseRunFile(await fs.promises.readFile(file, "utf8"), label, t);
    } catch { return null; }
  }

  // A run counter that grew since the last sample: a run happened in between. This session's sample (a minute ago)
  // dates it now; one stored by an earlier launch only bounds it from below.
  // up: when it was first seen running in this stretch (a lower bound: "Running · 2 min").
  function noteRuns(label, runs, t, running) {
    const p = seen[label];
    const up = running ? (p && Number.isFinite(p.up) ? p.up : t) : null;
    if (!Number.isFinite(runs)) { if (p) seen[label] = { ...p, up }; return { ran: p ? p.ran : null, watchedMs: 0, up }; }
    let ran = p ? p.ran : null;
    if (p && runs > p.runs) ran = p.at >= startedAt ? t : p.at;
    const from = p && runs >= p.runs && Number.isFinite(p.from) ? p.from : t; // a reload resets launchd's count: watch anew
    seen[label] = { runs, at: t, ran, from, up };
    return { ran, watchedMs: t - from, up };
  }

  async function read() {
    const t = now();
    const plists = await readPlists();
    let registry = {}; // the owner rows (config robotOwnersFile); unreadable → every robot unregistered
    try { registry = JSON.parse(await fs.promises.readFile(d.ownersFile || ownersFile(), "utf8")); } catch { /* none */ }
    const listed = await exec("/bin/launchctl", ["list"]);
    const live = listed.ok ? R.parseList(listed.out) : null;
    const rows = [], logs = {};
    for (const m of plists) {
      const l = live && live.get(m.label);
      const pr = await exec("/bin/launchctl", ["print", `gui/${uid}/${m.label}`]);
      const p = pr.ok ? R.parsePrint(pr.out) : null;
      const loaded = live ? !!l : !!p;
      const exit = l && Number.isFinite(l.status) ? l.status : p ? (p.signal ? -p.signal : p.lastExit) : null;
      const running = !!((l && l.pid) || (p && (p.pid || p.state === "running")));
      const { ran, watchedMs, up } = noteRuns(m.label, p && p.runs, t, running);
      const logAt = await lastLogAt(m);
      let launchdAt = ran || 0; // launchd's own last run: its counter, or its stdout/stderr (it touches them at each launch)
      for (const lp of m.logs) launchdAt = Math.max(launchdAt, (await mtimeOf(lp)) || 0);
      const file = await runFileOf(m.label, t);
      const lastRun = Math.max(ran || 0, logAt || 0, file ? file.at : 0) || null;
      const row = { schedule: m.schedule, loaded, running, exit, lastRun, since: m.since, disabled: m.disabled, watchedMs };
      const verdict = R.healthOf(row, t);
      const judged = R.judgeByRunFile(verdict, file, launchdAt, m.schedule, t);
      const out = { id: m.label, name: m.name, purpose: R.purposeOf(m.label), schedule: m.schedule.words, ...(judged || verdict), lastRun,
        exit: Number.isFinite(exit) ? exit : null, runs: p && Number.isFinite(p.runs) ? p.runs : null, app: false, runningSince: up };
      rows.push(withOwner(out, m, registry));
      logs[m.label] = m.logs;
    }
    rows.push(...appRows(t));
    logsOf = logs;
    if (d.store) d.store.set("robotsSeen", seen);
    return { at: t, robots: R.sortRobots(rows) };
  }

  // Control Room's own scheduled work: the Monday self-check (selfcheck.js).
  function appRows(t) {
    const sc = d.selfCheck ? d.selfCheck() : null;
    // The Claude Code signals check (signalcheck.js): a failing check reads like a failing robot, owner lane H.
    const sig = d.signals ? d.signals() : null;
    const sigRows = sig ? [withOwner({ purpose: R.purposeOf(sig.id), ...sig }, null)] : [];
    if (!sc) return sigRows;
    const schedule = { kind: "calendar", words: "Mon 3:30 AM, and after a Claude Code update", staleMs: SELF_CHECK_STALE };
    let h = R.healthOf({ schedule, loaded: true, running: !!sc.running, exit: 0, lastRun: sc.at || null, since: startedAt }, t);
    // A check that needs a look reads like a failing robot, so its card gets "Have H fix it" (ruled 2026-11-12 11:27 AM
    // CST). Names and reasons only: the checks' reasons hold counts and field names, never message text.
    const fails = !sc.running && Array.isArray(sc.fails) ? sc.fails : [];
    if (fails.length) h = { health: "failed", why: R.selfCheckWhy(fails, sc.version), problems: R.selfCheckProblems(fails) };
    return [withOwner({ id: "control-room.selfcheck", name: "Control Room self-check", purpose: R.purposeOf("control-room.selfcheck"), schedule: schedule.words, ...h,
      lastRun: sc.at || null, exit: null, runs: null, app: true, runningSince: null }, null), ...sigRows];
  }

  // force: the panel opened (at most every FORCE_MS); else at most once a minute. One read at a time.
  function refresh(force) {
    if (inflight) return inflight;
    if (last && now() - lastAt < (force ? FORCE_MS : EVERY_MS)) return Promise.resolve(last);
    inflight = read().then((r) => {
      const before = JSON.stringify(view());
      last = r; lastAt = r.at;
      tick();
      if (d.onChange && JSON.stringify(view()) !== before) d.onChange();
      return r;
    }).catch((e) => { console.error("robots:", e.message); return last || { at: now(), robots: [] }; })
      .finally(() => { inflight = null; });
    return inflight;
  }

  // The snapshot's part (both doors): counts for the menu row's badge and the gear's dot, and the sidebar's Robots group.
  function view() { return last ? R.summary(decorate(last).robots) : null; }

  // ---------- "Have X fix it" ----------

  const saveFixes = () => { if (d.store) d.store.set("robotFixes", { ...fixes }); };
  const laneOf = (key) => { try { return d.lanes ? d.lanes.lane(key) : null; } catch { return null; } };
  async function sendFor(id) {
    const f0 = fixes[id];
    sending.add(id);
    let r;
    try { r = d.lanes ? await d.lanes.send(f0.lane, f0.ask, Button.of("robotFix")) : { ok: false, error: "Sending is off." }; } catch (e) { r = { ok: false, error: String(e && e.message || e) }; }
    finally { sending.delete(id); }
    if (!fixes[id] || fixes[id].startedAt !== f0.startedAt) return; // dropped or replaced meanwhile
    fixes[id] = F.sent(fixes[id], r, now());
    saveFixes();
  }

  // Every refresh and every panel read: held ones retried when free, each one stepped, old answers dropped.
  function tick() {
    const t = now();
    let changed = false;
    const byId = new Map(((last && last.robots) || []).map((r) => [r.id, r]));
    for (const id of Object.keys(fixes)) {
      let f = fixes[id];
      if (F.expired(f, t, byId.get(id))) { delete fixes[id]; changed = true; continue; }
      const lane = laneOf(f.lane);
      if (F.retryDue(f, lane, t) && !sending.has(id) && f.ask) {
        fixes[id] = f = { ...f, triedAt: t };
        changed = true;
        sendFor(id).catch(() => {});
      }
      let seenIt = false;
      if (f.phase === "sent" && Number.isFinite(f.msgAt) && f.ask && d.lanes) {
        try { seenIt = F.seenIn(d.lanes.items(f.lane), f.ask, f.msgAt); } catch { seenIt = false; }
      }
      const r = byId.get(id);
      const next = F.step(f, { lane, seen: seenIt, robot: r ? { health: r.health, lastRun: r.lastRun, exit: r.exit } : null }, t);
      if (next !== f) { fixes[id] = next; changed = true; }
    }
    if (changed) saveFixes();
  }

  // The page's rows: the list's one line and group, and the fix's words. Paths stay here.
  function decorate(r) {
    if (!r) return r;
    const t = now(), when = (ms) => R.shortWhen(ms, t);
    return { ...r, robots: R.sortRobots(r.robots.map((b0) => {
      const f = fixes[b0.id];
      const b = F.awaiting(f, b0) ? { ...b0, ...F.waitingRow(f, b0, f.lane, when) } : b0; // fixed: off "Needs a look"
      return { ...b, line: R.rowLine(b, t), group: R.groupOf(b.health), hasLogs: !b.app && !!(logsOf[b.id] || []).length,
        fix: f ? { ...F.view(f, f.lane, when), lane: f.lane } : null };
    })) };
  }

  // The user's click (either door): send the robot's ask to its lane, never opening the chat. A fix already under way is
  // answered with its words, never sent twice.
  async function fix(id) {
    const r = await refresh(true);
    const b = r && r.robots.find((x) => x.id === id);
    if (!b) return { ok: false, error: "No such robot." };
    if (!b.owner || !b.ask) return { ok: false, error: "Nothing to fix, or no lane owns it." };
    if (F.active(fixes[id])) return { ok: true, fix: decorate({ robots: [b] }).robots[0].fix };
    fixes[id] = { ...F.begin(b, b.owner, now()), ask: b.ask };
    saveFixes();
    await sendFor(id);
    tick();
    return { ok: true, fix: decorate({ robots: [b] }).robots[0].fix };
  }

  // Show log (the Mac only, the user's click): Finder shows the file; the app never opens it.
  async function reveal(id) {
    const ps = logsOf[id] || [];
    for (const p of [...ps].reverse()) if (await mtimeOf(p)) { if (d.reveal) d.reveal(p); return { ok: true }; }
    return { ok: false, error: ps.length ? "Its log file is not there yet." : "This robot has no log file." };
  }

  return {
    refresh, view, fix, reveal,
    // serverLink: the page listing the server's own robots (config serverRobotsUrl), or "" for no link.
    list: async () => { const r = await refresh(true); tick(); return { ...decorate(r), serverLink: CFG.serverRobotsUrl() }; },
    start() { startedAt = now(); refresh(false); timer = setInterval(() => refresh(false), EVERY_MS); },
    stop() { clearInterval(timer); timer = null; },
  };
}

module.exports = { createRobots };
