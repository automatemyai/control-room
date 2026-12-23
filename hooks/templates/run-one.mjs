#!/usr/bin/env node
// The one-at-a-time runner the "oneHeavy" template steers to (keeper hook-templates.md); not a hook itself.
//   node run-one.mjs <command> [args…]     (or one quoted string, run by /bin/sh)
//   node run-one.mjs --status              (who holds each queue, for how long, who waits)
// Runs the command once no other heavy job holds its queue on this Mac, prints its output as it comes, stops it past
// its time limit (exit 124) or its memory limit, ends every process it left behind, frees the queue and exits with the
// command's exit code. Two test suites or builds at once is how a Mac runs out of memory and freezes.
//
// Two queues: a browser job (a word in browserCommands, default playwright) takes the browser lock, so one hung browser
// test never holds up a type check. Lock format (shared with any shell runner using the same folder): a folder holding
// pid, cmd, start (epoch seconds); a dead holder, or no pid after 30 s, is taken over; a legacy owner.json is still
// read. Waiters: <lock>.wait/<pid>.
//
// Options come from ~/.control-room/config.json hookTemplates.oneHeavy (an object; read whether the hook is on or
// not): lock, browserLock, browserCommands, maxRunSec (600), waitSec (1800; exit 75), maxHeapMb (sets node's heap cap
// in NODE_OPTIONS, replacing any other), groupKillMb (all of the job's processes summed). Env CR_RUN_ONE_LOCK,
// CR_RUN_ONE_MAX_S and CR_RUN_ONE_WAIT_S override (tests, a long gate run).
import { mkdirSync, writeFileSync, readFileSync, rmSync, statSync, readdirSync, realpathSync } from "node:fs";
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { basename, join } from "node:path";
import { HOME, expand } from "./_lib.mjs";
import { createRequire as homeRequire } from "node:module";
const { crHome } = homeRequire(import.meta.url)("../../src/lib/home.js"); // the app's home folder (src/lib/home.js)

const CONFIG = () => process.env.CR_CONFIG_FILE || join(crHome(HOME), "config.json");
const num = (v, d) => (Number(v) > 0 ? Number(v) : d);

export function settings(env = process.env) {
  let o = {};
  try {
    const v = JSON.parse(readFileSync(CONFIG(), "utf8")).hookTemplates.oneHeavy;
    if (v && typeof v === "object" && !Array.isArray(v)) o = v;
  } catch { /* defaults */ }
  const lock = (env.CR_RUN_ONE_LOCK || expand(o.lock) || join(crHome(HOME), "run-one.lock")).replace(/\/+$/, "");
  const browserLock = (env.CR_RUN_ONE_LOCK ? "" : expand(o.browserLock)) || browserLockFor(lock);
  return {
    lock, browserLock,
    browserCommands: Array.isArray(o.browserCommands) && o.browserCommands.length ? o.browserCommands.map(String) : ["playwright"],
    maxRunSec: num(env.CR_RUN_ONE_MAX_S, num(o.maxRunSec, 600)),
    waitSec: num(env.CR_RUN_ONE_WAIT_S, num(o.waitSec, 1800)),
    maxHeapMb: num(o.maxHeapMb, 0),
    groupKillMb: num(o.groupKillMb, 0),
  };
}

// "/tmp/x.lock" → "/tmp/x-browser.lock"; a name without ".lock" gets "-browser" at its end.
export const browserLockFor = (lock) => (/\.lock$/.test(lock) ? lock.replace(/\.lock$/, "-browser.lock") : lock + "-browser");

// The queue a command takes: the browser one when any word's base name is a browser command.
export const queueFor = (args, s) => (args.join(" ").split(/\s+/).some((w) => s.browserCommands.includes(basename(w))) ? s.browserLock : s.lock);

// NODE_OPTIONS with every heap cap replaced by this one.
export const withHeap = (opts, mb) => `${String(opts || "").replace(/--max-old-space-size=\d+/g, "").trim()} --max-old-space-size=${mb}`.trim();

const alive = (pid) => { if (!(pid > 0)) return false; try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
const read = (f) => { try { return readFileSync(f, "utf8").trim(); } catch { return ""; } };

// The holder of a lock folder: { pid, cmd, start } from pid/cmd/start, else a legacy owner.json, else null.
export function holder(lock) {
  const pid = parseInt(read(join(lock, "pid")), 10);
  if (pid > 0) return { pid, cmd: read(join(lock, "cmd")), start: parseInt(read(join(lock, "start")), 10) || 0 };
  try {
    const o = JSON.parse(readFileSync(join(lock, "owner.json"), "utf8"));
    if (o && o.pid > 0) return { pid: o.pid, cmd: String(o.cmd || ""), start: o.at ? Math.floor(o.at / 1000) : 0 };
  } catch { /* none */ }
  return null;
}

export function status(s, now = Math.floor(Date.now() / 1000)) {
  const out = [];
  for (const [name, lock] of [["heavy", s.lock], ["browser", s.browserLock]]) {
    const h = holder(lock);
    out.push(h && alive(h.pid) ? `${name}: pid ${h.pid} for ${h.start ? `${now - h.start}s` : "an unknown time"}: ${h.cmd}` : `${name}: free`);
    let waiters = [];
    try { waiters = readdirSync(lock + ".wait"); } catch { /* none */ }
    for (const f of waiters) {
      const pid = parseInt(f, 10);
      if (alive(pid)) out.push(`  waiting: pid ${pid}: ${read(join(lock + ".wait", f))}`);
      else rmSync(join(lock + ".wait", f), { force: true });
    }
  }
  return out.join("\n");
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (t) => process.stderr.write(`run-one: ${t}\n`);

// Group memory in MB: every process whose group is the job's.
function groupMb(pgid) {
  try {
    let kb = 0;
    for (const l of execFileSync("/bin/ps", ["-A", "-o", "pgid=,rss="], { encoding: "utf8", timeout: 5000 }).split("\n")) {
      const [g, r] = l.trim().split(/\s+/).map(Number);
      if (g === pgid) kb += r || 0;
    }
    return Math.round(kb / 1024);
  } catch { return 0; }
}
function freeMb() {
  try {
    const t = execFileSync("/usr/bin/vm_stat", { encoding: "utf8", timeout: 5000 });
    const page = Number((/page size of (\d+)/.exec(t) || [])[1]) || 16384;
    let pages = 0;
    for (const m of t.matchAll(/Pages (free|inactive|speculative):\s+(\d+)/g)) pages += Number(m[2]);
    return Math.round((pages * page) / 1048576);
  } catch { return null; }
}
const groupAlive = (pgid) => { try { process.kill(-pgid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
async function endGroup(pgid) {
  if (!groupAlive(pgid)) return;
  try { process.kill(-pgid, "SIGTERM"); } catch { /* gone */ }
  await sleep(2000);
  try { process.kill(-pgid, "SIGKILL"); } catch { /* gone */ }
}

async function acquire(lock, shown, waitSec) {
  const waitFile = join(lock + ".wait", String(process.pid));
  try { mkdirSync(lock + ".wait", { recursive: true }); writeFileSync(waitFile, shown); } catch { /* status only */ }
  const begun = Date.now();
  let said = 0;
  try {
    for (;;) {
      try {
        mkdirSync(lock);
        writeFileSync(join(lock, "pid"), String(process.pid));
        writeFileSync(join(lock, "cmd"), shown);
        writeFileSync(join(lock, "start"), String(Math.floor(Date.now() / 1000)));
        return true;
      } catch (e) { if (e.code !== "EEXIST") throw e; }
      const h = holder(lock);
      if (h && !alive(h.pid)) { rmSync(lock, { recursive: true, force: true }); continue; }
      if (!h) {
        let age = 0;
        try { age = Date.now() - statSync(lock).mtimeMs; } catch { continue; }
        if (age > 30000) { rmSync(lock, { recursive: true, force: true }); continue; }
      }
      if (Date.now() - begun >= waitSec * 1000) {
        say(`gave up after ${waitSec}s; ${h ? `pid ${h.pid} still holds the queue: ${h.cmd}` : "the queue is still held"}`);
        return false;
      }
      if (Date.now() - said >= 60000) { say(`waiting for ${h ? `pid ${h.pid}: ${h.cmd}` : "the queue"}…`); said = Date.now(); }
      await sleep(h ? 2000 : 500);
    }
  } finally { rmSync(waitFile, { force: true }); }
}

async function cli(args) {
  const s = settings();
  if (args[0] === "--status") { process.stdout.write(status(s) + "\n"); return 0; }
  if (!args.length) { say("give the command to run"); return 64; }
  const shown = args.join(" ").slice(0, 200);
  const lock = queueFor(args, s);
  if (!(await acquire(lock, shown, s.waitSec))) return 75;
  const release = () => { if (holder(lock)?.pid === process.pid) rmSync(lock, { recursive: true, force: true }); };
  const env = { ...process.env };
  if (s.maxHeapMb) env.NODE_OPTIONS = withHeap(env.NODE_OPTIONS, s.maxHeapMb);
  const child = args.length === 1 && /\s/.test(args[0])
    ? spawn("/bin/sh", ["-c", args[0]], { stdio: "inherit", detached: true, env })
    : spawn(args[0], args.slice(1), { stdio: "inherit", detached: true, env });
  let stopped = null, finishing = false;
  const t0 = Date.now();
  const watch = setInterval(() => {
    if (stopped || !child.pid) return;
    if (Date.now() - t0 >= s.maxRunSec * 1000) {
      stopped = "time";
      say(`TIMED OUT after ${s.maxRunSec}s, stopped so the next job can run: ${shown}`);
      endGroup(child.pid);
      return;
    }
    if (s.groupKillMb) {
      const mb = groupMb(child.pid);
      if (mb > s.groupKillMb) {
        stopped = "memory";
        say(`the job reached ${mb} MB (limit ${s.groupKillMb}); stopping it`);
        try { process.kill(-child.pid, "SIGKILL"); } catch { /* gone */ }
      }
    }
  }, 1000);
  const finish = async (code) => {
    if (finishing) return;
    finishing = true;
    clearInterval(watch);
    if (child.pid) await endGroup(child.pid);
    release();
    const free = freeMb();
    if (free != null) say(`done; Mac free: ${free} MB`);
    process.exit(code);
  };
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => finish(130));
  child.on("error", (e) => { say(e.message); finish(127); });
  child.on("exit", (code, sig) => finish(stopped === "time" ? 124 : code ?? (sig ? 128 : 1)));
  return null;
}

// Runs only when started as a script (a test importing it gets the functions alone).
let self = "", ran = "";
try { self = realpathSync(fileURLToPath(import.meta.url)); ran = realpathSync(process.argv[1] || ""); } catch { /* imported */ }
if (self && self === ran) {
  const code = await cli(process.argv.slice(2));
  if (code != null) process.exit(code);
}
