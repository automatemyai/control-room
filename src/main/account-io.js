"use strict";
const { crHome } = require("../lib/home"); // the app's home folder (lib/home.js)
// The account switch's reads and writes of files and commands (account.js takes these as deps; tests pass fakes).
// Nothing here touches a keychain (keychain.js) or carries a secret.

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { execFile } = require("child_process");
const { parseStatus } = require("../lib/status");
const { findBin, loggedInOf } = require("../lib/signalcheck");

const HOME = os.homedir();
const { claudeBins } = require("./claudebin"); // the self-updating copy first once it is the installed one
const SESSIONS_DIR = path.join(HOME, ".claude", "sessions");
// The lanes watchdog's manifest and logs (config watchdogDir / watchdogLogs); unset → "" and nothing is read.
const CONFIG = require("./config");
const WD_MANIFEST = CONFIG.watchdogDir() && path.join(CONFIG.watchdogDir(), "manifest.json");
const WD_LOGS = CONFIG.watchdogLogs();
// The parked accounts (config parkedDirs): each signed in once with CLAUDE_CONFIG_DIR=<dir> claude /login. Unset → none.
const PARKED_DIRS = CONFIG.parkedDirs();

const files = {
  read: (p) => fs.readFileSync(p, "utf8"),
  // Temp file beside it, same mode, then rename: a reader never sees half a file.
  writeAtomic(p, text) {
    let mode = 0o600;
    try { mode = fs.statSync(p).mode & 0o777; } catch { /* new file */ }
    const tmp = path.join(path.dirname(p), `.${path.basename(p)}.cr-${process.pid}-${crypto.randomBytes(4).toString("hex")}.tmp`);
    try {
      fs.writeFileSync(tmp, text, { mode });
      fs.renameSync(tmp, p);
    } catch (e) { try { fs.unlinkSync(tmp); } catch { /* not made */ } throw e; }
  },
};

// The email Claude Code reports for a config dir (null = the default), or null when signed out or unreadable.
// `claude auth status` reads ~/.claude.json's oauthAccount locally (measured 2026-11-05: same answer with no network).
function authStatus(configDir) {
  const bin = findBin(claudeBins(), "claude", { env: process.env, isFile: (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } } }) || "claude";
  const env = { ...process.env };
  delete env.CLAUDE_CONFIG_DIR;
  if (configDir) env.CLAUDE_CONFIG_DIR = configDir;
  return new Promise((resolve) => {
    execFile(bin, ["auth", "status", "--json"], { env, timeout: 15000, maxBuffer: 1 << 20 }, (err, stdout) => {
      if (err) { resolve(null); return; }
      try { const j = JSON.parse(String(stdout)); resolve(j && j.loggedIn && typeof j.email === "string" ? j.email : null); } catch { resolve(null); }
    });
  });
}

// Does a config dir's sign-in actually work (null = the default, the lanes' own)? `claude auth status` cannot say: it
// reads ~/.claude.json only, so a dead token still reports the email (2026-12-04: a switch moved an expired account
// login live and stranded every lane). One real, tiny request instead, from Switchboard's own process, which reads
// the same keychain items as the lanes: haiku, no tools, no MCP, no user hooks, no transcript (measured 2026-12-04:
// signed in → "OK", exit 0, ~1.5 s; signed out → "Not logged in · Please run /login", exit 1). An expired access token
// is refreshed by that call, as the lanes' own next call would. → { ok: true } | { ok: false, why }
function loginWorks(configDir) {
  const bin = findBin(claudeBins(), "claude", { env: process.env, isFile: (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } } }) || "claude";
  const env = { ...process.env };
  delete env.CLAUDE_CONFIG_DIR;
  if (configDir) env.CLAUDE_CONFIG_DIR = configDir;
  const args = ["-p", "Reply with the word OK.", "--model", "haiku", "--no-session-persistence", "--setting-sources", "project",
    "--strict-mcp-config", "--tools", ""];
  return new Promise((resolve) => {
    execFile(bin, args, { env, cwd: os.tmpdir(), timeout: 60000, maxBuffer: 1 << 20 }, (err, stdout, stderr) => {
      if (!err) { resolve({ ok: true }); return; }
      const said = String(stdout || stderr || "").split("\n").map((l) => l.trim()).find(Boolean) || "";
      resolve({ ok: false, why: err.killed ? "no answer within 60 seconds" : (said.slice(0, 160) || `exit ${err.code ?? "unknown"}`) });
    });
  });
}

// Sign a config dir in (null = the default, the lanes' own) without a terminal (his 2026-12-04 ask, "guide me in a log
// in … gives me a button"). `claude auth login` with piped stdio prints the sign-in page's address and then reads the
// code that page shows from stdin (measured 2026-12-04, 2.1.322: "If the browser didn't open, visit: <url>" then
// "Paste code here if prompted >"; a wrong code → "Login failed: …", exit 1). BROWSER is a no-op so the Mac never opens
// a page by itself; the card's button does, on whichever door he taps. → { url: Promise<string|null>, send(code),
// done: Promise<{ ok, why }>, kill() }. Nothing it prints is kept but the address and the last line.
function startLogin(configDir, email) {
  const { spawn } = require("child_process");
  const bin = findBin(claudeBins(), "claude", { env: process.env, isFile: (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } } }) || "claude";
  const env = { ...process.env, BROWSER: "/usr/bin/true" };
  delete env.CLAUDE_CONFIG_DIR;
  if (configDir) env.CLAUDE_CONFIG_DIR = configDir;
  const args = ["auth", "login", "--claudeai", ...(email ? ["--email", email] : [])];
  let p;
  try { p = spawn(bin, args, { env, cwd: os.tmpdir(), stdio: ["pipe", "pipe", "pipe"] }); }
  catch (e) { const why = String(e && e.message || e); return { url: Promise.resolve(null), send() {}, done: Promise.resolve({ ok: false, why }), kill() {} }; }
  let out = "", gotUrl, settled = false;
  const url = new Promise((r) => { gotUrl = r; });
  const read = (b) => {
    out = (out + String(b)).slice(-20000);
    const m = out.replace(/\u001b\]8;[^\u0007\u001b]*(\u0007|\u001b\\)/g, " ").match(/https:\/\/[^\s\u001b]+/);
    if (m) gotUrl(m[0]);
  };
  p.stdout.on("data", read); p.stderr.on("data", read);
  const timer = setTimeout(() => { try { p.kill(); } catch { /* gone */ } }, 15 * 60 * 1000);
  if (timer.unref) timer.unref();
  const done = new Promise((resolve) => {
    const end = (code, err) => {
      if (settled) return; settled = true; clearTimeout(timer); gotUrl(null);
      const last = out.replace(/\u001b\][^\u0007\u001b]*(\u0007|\u001b\\)|\u001b\[[0-9;?]*[A-Za-z]/g, "").split("\n")
        .map((l) => l.replace(/^.*>\s*/, "").trim()).filter(Boolean).pop() || "";
      resolve(code === 0 ? { ok: true } : { ok: false, why: err || last.slice(0, 200) || `exit ${code ?? "unknown"}` });
    };
    p.on("error", (e) => end(null, String(e && e.message || e)));
    p.on("exit", (code) => end(code));
  });
  p.stdin.on("error", () => { /* it already ended */ });
  return { url, done, send(code) { try { p.stdin.write(`${code}\n`); } catch { /* ended */ } }, kill() { try { p.kill(); } catch { /* gone */ } } };
}

// Is Claude Code signed in (the default config dir)? → true | false | null (no answer: claude missing, an older one, a
// timeout). The same local read as authStatus; a signed-out claude exits 1 and still prints the JSON, so stdout decides.
function signedIn() {
  const bin = findBin(claudeBins(), "claude", { env: process.env, isFile: (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } } });
  if (!bin) return Promise.resolve(null);
  const env = { ...process.env };
  delete env.CLAUDE_CONFIG_DIR;
  return new Promise((resolve) => {
    execFile(bin, ["auth", "status", "--json"], { env, timeout: 15000, maxBuffer: 1 << 20 }, (err, stdout) => resolve(loggedInOf(stdout)));
  });
}

// Every status reading Switchboard's status hook left (~/.control-room/status/<session>.json): [{ usage, ts }], the
// plan-usage fields only (lib/status.js parseStatus). For the account screen's backfill of an account with no kept reading.
const STATUS_DIR = path.join(crHome(HOME), "status");
function statusReadings() {
  let names = [];
  try { names = fs.readdirSync(STATUS_DIR).filter((n) => /^[A-Za-z0-9_-]{1,100}\.json$/.test(n)); } catch { return []; }
  const out = [];
  for (const n of names) {
    try { const s = parseStatus(fs.readFileSync(path.join(STATUS_DIR, n), "utf8")); if (s && s.usage) out.push({ usage: s.usage, ts: s.ts }); } catch { /* gone */ }
  }
  return out;
}

// Every Claude Code session record, the fields the switch reads only.
function sessions() {
  let names = [];
  try { names = fs.readdirSync(SESSIONS_DIR).filter((n) => /^\d+\.json$/.test(n)); } catch { return []; }
  const out = [];
  for (const n of names) {
    try {
      const s = JSON.parse(fs.readFileSync(path.join(SESSIONS_DIR, n), "utf8"));
      if (!s || !Number.isInteger(s.pid)) continue;
      out.push({ pid: s.pid, sessionId: s.sessionId, startedAt: s.startedAt, bridgeSessionId: s.bridgeSessionId ? true : false,
        status: s.status, entrypoint: typeof s.entrypoint === "string" ? s.entrypoint : "" });
    } catch { /* half-written or gone */ }
  }
  return out;
}

function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; }
}

// When the lanes watchdog last wrote its manifest (read only; another program writes it). No watchdogDir in config: the
// background restarter's last tick when the user turned it on (restarterOn; its state.json `at`, src/bin/restarter.js),
// else { none: true }: nothing here restarts an agent (lib/account.js notBackWhy).
const RS_STATE = path.join(crHome(HOME), "restarter", "state.json");
function watchdog(restarterOn = false) {
  if (!WD_MANIFEST && !restarterOn) return { none: true };
  // waits: the restarter's per-agent "why not back" this tick (lib/restarter.js state.waits: "consent" | "rc").
  if (!WD_MANIFEST) { try { const j = JSON.parse(fs.readFileSync(RS_STATE, "utf8")), at = Date.parse(j.at); const waits = j.waits && typeof j.waits === "object" ? j.waits : {}; return Number.isFinite(at) ? { at, restarter: true, waits } : { restarter: true }; } catch { return { restarter: true }; } }
  try { const m = JSON.parse(fs.readFileSync(WD_MANIFEST, "utf8")); const at = Date.parse(m.at); return Number.isFinite(at) ? { at } : null; } catch { return null; }
}

// The lanes watchdog's signed-out file (<watchdogDir>/signed-out.json, { since, count, alertedAt } ISO; canon: the
// watchdog's own doc, step 8): present with alertedAt = Claude Code signed out, confirmed on 2 ticks; deleted on its
// first good tick. → { since (ms), alertedAt (its ISO text, the outage's identity) } or null (none, unconfirmed, unset).
// No watchdogDir: the background restarter's file of the same shape (restarter/signed-out.json, lib/restarter.js
// signedOutPlan), read only while the user has it on (restarterOn), so a file left when it was turned off never shows.
const WD_SIGNED_OUT = CONFIG.watchdogDir() && path.join(CONFIG.watchdogDir(), "signed-out.json");
const RS_SIGNED_OUT = path.join(crHome(HOME), "restarter", "signed-out.json");
const signedOutPath = (restarterOn = false) => WD_SIGNED_OUT || (restarterOn ? RS_SIGNED_OUT : "");
function signedOutFile(file = WD_SIGNED_OUT) {
  if (!file) return null;
  try {
    const j = JSON.parse(fs.readFileSync(file, "utf8"));
    const alertedAt = typeof j.alertedAt === "string" && Number.isFinite(Date.parse(j.alertedAt)) ? j.alertedAt : "";
    if (!alertedAt) return null;
    const since = Date.parse(j.since);
    return { since: Number.isFinite(since) ? since : Date.parse(alertedAt), alertedAt };
  } catch { return null; }
}

// The launch env the watchdog's manifest records for the lane in tmux pane `pane` on cc (e.g. a config launchMarks name =1), or
// null. Only a row seen in the last 10 minutes: pane ids are reused after tmux restarts. runner.js laneMarks filters it.
function laneEnv(pane, now = Date.now(), file = WD_MANIFEST) {
  if (!file || typeof pane !== "string" || !/^%\d+$/.test(pane)) return null;
  try {
    const row = (JSON.parse(fs.readFileSync(file, "utf8")).rows || {})[pane];
    const seen = row && Date.parse(row.seenAt);
    return row && row.env && typeof row.env === "object" && Number.isFinite(seen) && now - seen < 10 * 60 * 1000 ? row.env : null;
  } catch { return null; }
}

// The watchdog's newest log line about this lane since `since` (ms), the text after its name; "" when none.
// Its logs carry lane names, session ids and reasons (read 2026-11-05); only the reason is shown.
function watchdogLine(name, since) {
  if (!WD_LOGS) return "";
  const days = [0, 1].map((n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10));
  for (const day of days) {
    let text = "";
    try {
      const f = path.join(WD_LOGS, `watchdog-${day}.log`), size = fs.statSync(f).size, fd = fs.openSync(f, "r");
      const len = Math.min(size, 64 << 10), buf = Buffer.alloc(len);
      try { fs.readSync(fd, buf, 0, len, size - len); } finally { fs.closeSync(fd); }
      text = buf.toString("utf8");
    } catch { continue; }
    const lines = text.split("\n").reverse();
    for (const line of lines) {
      const m = /^(\S+Z) (.*)$/.exec(line);
      if (!m || Date.parse(m[1]) < since || !m[2].startsWith(name + ": ")) continue;
      return m[2].slice(name.length + 2).replace(/\b[0-9a-f]{8}-[0-9a-f-]{27}\b/g, "its session").slice(0, 160);
    }
  }
  return "";
}

// ---------- schedules at the swap (lib/schedules.js) ----------
// A lane's transcript can pass 2 GB (measured 2026-11-05), so it is never read whole: a binary search finds the first
// row near the process's start, and from there only rows holding one of the fixed marks are kept. Rows stay in memory
// for the count only; nothing is logged or stored.

// The time of the first row starting at or after byte `pos` (ms), or null when none is found within 8 MB.
function rowTimeAt(fd, size, pos) {
  const CHUNK = 256 << 10;
  let off = pos, carry = "", skipFirst = pos > 0;
  while (off < size && off - pos < (8 << 20)) {
    const len = Math.min(CHUNK, size - off), buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, off);
    off += len;
    const parts = (carry + buf.toString("utf8")).split("\n");
    carry = parts.pop();
    for (const line of parts) {
      if (skipFirst) { skipFirst = false; continue; }
      const m = /"timestamp":"([^"]{10,40})"/.exec(line);
      const t = m ? Date.parse(m[1]) : NaN;
      if (Number.isFinite(t)) return t;
    }
  }
  return null;
}

// The byte offset to read from: rows before it are older than since (less 10 minutes of slack).
function offsetFor(file, since) {
  const fd = fs.openSync(file, "r");
  try {
    const size = fs.fstatSync(fd).size, want = since - 10 * 60 * 1000;
    let lo = 0, hi = size;
    while (hi - lo > (1 << 20)) {
      const mid = Math.floor((lo + hi) / 2), t = rowTimeAt(fd, size, mid);
      if (t !== null && t < want) lo = mid; else hi = mid;
    }
    return lo;
  } finally { fs.closeSync(fd); }
}

// The transcript's marked rows written since `since` (ms) → Promise<string[]> (file order). Gives up after 30 s.
function scheduleLines(file, since) {
  const { marked } = require("../lib/schedules");
  const readline = require("readline");
  return new Promise((resolve, reject) => {
    let start = 0;
    try { start = offsetFor(file, Number(since) || 0); } catch (e) { reject(e); return; }
    const stream = fs.createReadStream(file, { start, encoding: "utf8" });
    const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
    const out = [];
    // Rejected first, so the close it causes cannot pass a partial read off as the whole.
    const timer = setTimeout(() => { reject(new Error("took too long")); rl.close(); stream.destroy(); }, 30000);
    rl.on("line", (line) => { if (marked(line)) out.push(line); });
    rl.on("close", () => { clearTimeout(timer); resolve(out); });
    stream.on("error", (e) => { clearTimeout(timer); reject(e); });
  });
}

// "Add an account" (SPEC "Add an account"): a fresh folder for the new sign-in under ~/.control-room, named for the
// email's first part (claude-<name>, then claude-<name>-2 …); a folder already holding a sign-in is never reused.
// Made private to the user (0700). → absolute path
function newParkedDir(email, { base = path.join(crHome(HOME)), exists = (p) => fs.existsSync(p) } = {}) {
  const slug = String(email || "").split("@")[0].toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30) || "account";
  for (let n = 1; n < 100; n++) {
    const dir = path.join(base, `claude-${slug}${n > 1 ? `-${n}` : ""}`);
    if (exists(path.join(dir, ".claude.json"))) continue;
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    return dir;
  }
  throw new Error("No free folder for the new account.");
}

// Keep a newly signed-in folder in config.json's parkedDirs (the account screen lists it from then on, after a restart
// too). Every other setting is kept as it is; the file stays private (0600); a file that does not read as JSON is left
// alone and this fails.
function rememberParked(dir, file = CONFIG.FILE) {
  let text = "";
  try { text = fs.readFileSync(file, "utf8"); } catch { /* none yet */ }
  const c = text.trim() ? CONFIG.strictConfig(text) : {};
  if (!c) throw new Error("config.json doesn't read as settings; left as it is.");
  const list = Array.isArray(c.parkedDirs) ? c.parkedDirs.filter((p) => typeof p === "string") : [];
  if (list.includes(dir)) return;
  c.parkedDirs = [...list, dir];
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  files.writeAtomic(file, JSON.stringify(c, null, 2) + "\n");
  try { fs.chmodSync(file, 0o600); } catch { /* best effort */ }
}

module.exports = { files, authStatus, loginWorks, startLogin, newParkedDir, rememberParked, signedIn, sessions, statusReadings, alive, watchdog, watchdogLine, signedOutFile, signedOutPath, laneEnv, scheduleLines, PARKED_DIRS, HOME };
