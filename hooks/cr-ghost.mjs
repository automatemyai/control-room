#!/usr/bin/env node
// Control Room ghost-task hook (SPEC § Hook signals › Ghost tasks). Claude Code runs it on Stop, NOT async: it is the one
// CR hook that may send a turn back. Why (ruled 2026-11-19, "we can't have ghost tasks that lanes aren't
// able to close"): Claude Code keeps a lane's background tasks running across /clear, and the fresh conversation never saw
// them start, so it never stops them (a lane's held site browser, 11-19).
//
// A task in Stop's background_tasks whose id never appears in this conversation's transcript is a ghost. Each ghost is
// named to the lane ONCE per session (a decision:block whose reason says TaskStop <id>), then never again, so a task the
// lane chooses to keep costs one extra turn. Skipped: stop_hook_active (another Stop hook already sent this turn back),
// a sign-off reply (the project's sign-off gate owns that turn; the next session is told instead), a subagent.
//
// Prints nothing and exits 0 on any error or doubt: a broken hook must never trap a lane.
// CR_GHOST_FILE overrides the told-ids file (tests).

import { readFileSync, writeFileSync, writeSync, mkdirSync, openSync, readSync, fstatSync, closeSync, renameSync, unlinkSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { createRequire as homeRequire } from "node:module";
const { crHome } = homeRequire(import.meta.url)("../src/lib/home.js"); // the app's home folder (src/lib/home.js)

const TOLD = process.env.CR_GHOST_FILE || join(crHome(homedir()), "ghost-told.json");
const KEEP_SESSIONS = 40;
const TAIL_BYTES = 64 * 1024 * 1024; // a transcript past this is read from its end only

const quiet = () => process.exit(0);
setTimeout(quiet, 4000).unref();

const word = (v, n = 80) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");
const idOf = (t) => (t && typeof t === "object" ? word(t.id || t.task_id || t.taskId || t.shell_id, 40) : "");

function transcriptText(path) {
  if (typeof path !== "string" || !path) return null;
  let fd;
  try {
    fd = openSync(path, "r");
    const size = fstatSync(fd).size;
    const len = Math.min(size, TAIL_BYTES);
    const buf = Buffer.alloc(len);
    readSync(fd, buf, 0, len, size - len);
    return buf.toString("utf8");
  } catch { return null; } finally { if (fd !== undefined) try { closeSync(fd); } catch {} }
}

function loadTold() {
  try { const j = JSON.parse(readFileSync(TOLD, "utf8")); return j && typeof j === "object" && !Array.isArray(j) ? j : {}; } catch { return {}; }
}

function saveTold(told) {
  const keys = Object.keys(told).sort((a, b) => (told[a].at || 0) - (told[b].at || 0));
  for (const k of keys.slice(0, Math.max(0, keys.length - KEEP_SESSIONS))) delete told[k];
  const tmp = `${TOLD}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(told), { mode: 0o600 });
  renameSync(tmp, TOLD); // whole file or none: a reader never sees half
}

// Every lane shares the told file, so its read-change-write runs under an exclusive lock: two lanes ending turns at
// once must not wipe each other's entry (a lost entry = the same ghost named again). A lock older than LOCK_STALE_MS
// is a crashed hook's and is taken over. No lock within LOCK_WAIT_MS → null: no block this turn, never a repeat.
const LOCK = `${TOLD}.lock`;
const LOCK_WAIT_MS = 1000;
const LOCK_STALE_MS = 10000;
export function withToldLock(fn) {
  mkdirSync(dirname(TOLD), { recursive: true, mode: 0o700 });
  const nap = new Int32Array(new SharedArrayBuffer(4));
  const until = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try { closeSync(openSync(LOCK, "wx", 0o600)); break; } catch (e) { if (e.code !== "EEXIST") throw e; }
    try { if (Date.now() - statSync(LOCK).mtimeMs > LOCK_STALE_MS) { unlinkSync(LOCK); continue; } } catch {}
    if (Date.now() >= until) return null;
    Atomics.wait(nap, 0, 0, 20);
  }
  try { return fn(); } finally { try { unlinkSync(LOCK); } catch {} }
}

// The sign-off rule is the app's own (lib/turns.js signedOff, as cr-hook's signoffOf): the reply's last line, any run of
// trailing periods or none, never a "Not ready:" reply. A broken require reads as a sign-off: never block on a guess.
function signedOff(text) {
  try { return createRequire(import.meta.url)("../src/lib/turns.js").signedOff(text, /^Ready to (?:clear|compact|switch)\.*$/); } catch { return true; }
}

// An Artifact publish auto-arms a live-updates watch whose id never enters the transcript, so it always looked like a
// ghost (false positive 1:56 PM CST 11-19). The harness owns it: skip (lib/bgtasks.js harnessOwned, shared with cr-hook).
// A broken require names nothing: never block on a guess.
function harnessOwned(t) {
  try { return createRequire(import.meta.url)("../src/lib/bgtasks.js").harnessOwned(t); } catch { return true; }
}

// transcript: the text, null (unreadable), or a function returning either. The function is called only when a running
// task is left to check (the user's yes 2026-11-21: the old hook read up to 64 MB on every lane's turn end,
// task or none).
export function ghostsOf(input, transcript) {
  if (!input || input.hook_event_name !== "Stop" || input.stop_hook_active === true) return [];
  if (typeof input.agent_id === "string" && input.agent_id) return [];
  if (!Array.isArray(input.background_tasks) || !input.background_tasks.length) return [];
  if (typeof input.last_assistant_message === "string" && signedOff(input.last_assistant_message)) return [];
  const live = input.background_tasks.filter((t) => idOf(t) && (!t.status || t.status === "running") && !harnessOwned(t));
  if (!live.length) return [];
  const text = typeof transcript === "function" ? transcript() : transcript;
  if (typeof text !== "string") return []; // no transcript to check against: never guess
  return live.filter((t) => !text.includes(idOf(t))).map((t) => ({ id: idOf(t), description: word(t.description) }));
}

export function reasonFor(ghosts) {
  const one = (g) => `${g.id}${g.description ? ` (${g.description})` : ""}`;
  const names = ghosts.map(one).join(", ");
  const ids = ghosts.map((g) => g.id).join(", ");
  return `Background task${ghosts.length > 1 ? "s" : ""} ${names} ${ghosts.length > 1 ? "are" : "is"} still running from before this ` +
    `conversation (likely started before a /clear), so nothing here will ever stop ${ghosts.length > 1 ? "them" : "it"}. ` +
    `Stop ${ghosts.length > 1 ? "each" : "it"} with TaskStop (task_id ${ids}) unless you still need ${ghosts.length > 1 ? "them" : "it"}; ` +
    `then end your turn as before. You will not be told about ${ghosts.length > 1 ? "these" : "this"} again.`;
}

function run(raw) {
  let input;
  try { input = JSON.parse(raw); } catch { return; }
  if (!input || typeof input !== "object" || typeof input.session_id !== "string") return;
  const found = ghostsOf(input, () => transcriptText(input.transcript_path));
  if (!found.length) return;
  const fresh = withToldLock(() => {
    const told = loadTold();
    const mine = told[input.session_id] || { at: 0, ids: [] };
    const news = found.filter((g) => !mine.ids.includes(g.id));
    if (!news.length) return [];
    mine.ids = [...mine.ids, ...news.map((g) => g.id)].slice(-50);
    mine.at = Date.now();
    told[input.session_id] = mine;
    saveTold(told); // before printing: a failed save means no block, never a repeat
    return news;
  });
  if (!fresh || !fresh.length) return;
  writeSync(1, JSON.stringify({ decision: "block", reason: reasonFor(fresh) }) + "\n"); // sync: quiet() exits next
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let raw = "";
  try {
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c) => { raw += c; });
    process.stdin.on("end", () => { try { run(raw); } catch {} quiet(); });
    process.stdin.on("error", quiet);
  } catch { quiet(); }
}
