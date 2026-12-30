#!/usr/bin/env node
"use strict";
const { crHome } = require("../lib/home"); // the app's home folder (lib/home.js)
// The background restarter's tick (SPEC "Background restarter"): the launchd job the user turned on runs this every
// minute (every 15 s inside that run while a boot is being handled: ticks) as
// `ELECTRON_RUN_AS_NODE=1 <app binary> <app>/src/bin/restarter.js`. It reads the Mac, asks lib/restarter.js
// plan() what to do, and does it. Plain node only: nothing here may load electron.
//
// Files (~/.control-room/restarter/): state.json (plan's state; `at` = the last tick, read by the account switch's
// "why not back yet"), log.txt (capped), lock/ (one tick at a time; stale after 5 minutes), signed-out.json (Claude Code
// signed out, confirmed on 2 ticks: { since, count, alertedAt }, the lanes watchdog's shape; gone on the first good tick).
// A config naming watchdogDir has its own lanes watchdog: this exits at once and does nothing.

const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const { execFile } = require("child_process");

const R = require("../lib/restarter");
const { TMUX_SESSION, PANE_FORMAT, createRoster, sessionName, looksLikeClaude, buildSockMap } = require("../lib/agents");
const { pidsFromSessionFiles, sessionsByKey, mergeSockMaps, needsPs } = require("../lib/sessions");
const { inputBox, typeKeys } = require("../lib/prompt");
const { parseDialog } = require("../lib/dialog");
const OB = require("../lib/onboard");
const { limitOfRow } = require("../lib/limits");
const { loggedInOf } = require("../lib/signalcheck");
const TEAM = require("../addons/integrator/main");
const TN = require("../lib/tailnet");
const { waitingClear } = require("../lib/clearlock");

const HOME = os.homedir();
const DIR = path.join(crHome(HOME), "restarter");
const STALE_LOCK_MS = 5 * 60 * 1000;
const LOG_CAP = 256 * 1024;
const EVENTS_TAIL = 2 * 1024 * 1024;
const TRANSCRIPT_TAIL = 512 * 1024;
const TMUX_CANDIDATES = ["/opt/homebrew/bin/tmux", "/usr/local/bin/tmux", "/usr/bin/tmux"]; // main.js's list
const EXIT_DIALOG = /Exit and stop tasks/;
const BG_WORK = "background work running"; // main/claudeact.js
const CR_PORT = require("../lib/rehearsal").portOr(4180); // main/phone/server.js PORT
const SHELLS = new Set(["zsh", "bash", "sh", "fish", "-zsh", "-bash", "-sh", "login"]);
// The screen of the session the user ran /login in, until someone presses Enter (it reads as busy).
const LOGIN_DONE = /Login successful\. Press Enter to continue/;
// A finished turn kept busy only by background work: the footer counts a shell or monitor ("· 1 shell", "· 1 monitor";
// the lanes watchdog's reading, measured 2026-11-14) and nothing says "esc to interrupt".
const BG_FOOTER = /·\s*\d+\s+(?:shells?|monitors?)\b/;
const BACK_WAIT_MS = 120000; // a restarted agent's box back on screen, before its text is typed back
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;
// The Mac notifications for an outage (fixed words; the agents' word is not known here, so "agent").
const SIGNED_OUT_TITLE = "Claude Code is signed out";
const SIGNED_OUT_BODY = "No agent on this Mac can work. Type /login in any agent's window and sign in.";
const SIGNED_IN_TITLE = "Claude Code is signed in again";

const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const readText = (p) => { try { return fs.readFileSync(p, "utf8"); } catch { return ""; } };

// The last `bytes` of a file as whole lines (the first, cut, line dropped when the read started mid-file).
function tailLines(file, bytes) {
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const size = fs.fstatSync(fd).size, start = Math.max(0, size - bytes);
    const buf = Buffer.alloc(size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    const lines = buf.toString("utf8").split("\n");
    if (start > 0) lines.shift();
    return lines.filter((l) => l.trim());
  } catch { return []; } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch { /* closed */ } }
}

// `sysctl -n kern.boottime` → its seconds ("{ sec = 1765160000, usec = 123 } Mon Dec  8 …"), or null.
const bootOf = (out) => { const m = String(out || "").match(/\bsec\s*=\s*(\d+)/); return m ? Number(m[1]) : null; };

// The signed-in account: "email|organization", or the email alone when no organization is named; null when unknown. Two
// organizations under one email are two accounts (the lanes watchdog's rule). authAccountOf reads `claude auth status
// --json` (email, orgId), what the sign-in check already runs each tick; accountOf reads ~/.claude.json's oauthAccount,
// the fallback when that gives no answer (measured 2026-12-08: the two name the same account in the same form).
function authAccountOf(stdout) {
  try {
    const j = JSON.parse(String(stdout));
    if (!j || j.loggedIn !== true || typeof j.email !== "string" || !j.email) return null;
    return typeof j.orgId === "string" && j.orgId ? `${j.email}|${j.orgId}` : j.email;
  } catch { return null; }
}
function accountOf(text) {
  try {
    const o = JSON.parse(text).oauthAccount || {};
    const e = o.emailAddress, org = o.organizationUuid;
    if (typeof e !== "string" || !e) return null;
    return typeof org === "string" && org ? `${e}|${org}` : e;
  } catch { return null; }
}

// The input box from a capture with escapes → its text: "" empty, one plain line, or null (not on screen, a card over
// it, more than one row, a picture chip: nothing to type back safely).
function boxOf(b) {
  if (!b.found || b.card) return null;
  if (b.empty) return "";
  return b.rows === 1 && !b.chips && !b.clipped && !b.scrolled && !b.hidden && !String(b.text).includes("\n") ? b.text : null;
}
// The box holds text whose every row is on screen and typed (no card, chip, clipped or scrolled rows): what isOwnLine
// may judge. → its characters with whitespace removed, or "".
const wholeTyped = (b) => (b.found && !b.card && !b.empty && !b.chips && !b.clipped && !b.scrolled && !b.hidden ? String(b.typed || "") : "");
const bgOnlyScreen = (plainScreen, box) => box === "" && !/esc to interrupt/i.test(plainScreen) && BG_FOOTER.test(plainScreen);

// The usage limit's reset from a transcript's tail: the last limit notice row (lib/limits.js), or null. A finished
// background task's notification is written as a user row with no turn behind it (measured on a 2026-12-04 transcript:
// two of them 28 s after the notice, nothing after): it answers nothing unless the agent replied after it.
const taskNote = (o) => { const c = o.message && o.message.content; const t = typeof c === "string" ? c : Array.isArray(c) && c[0] && typeof c[0].text === "string" ? c[0].text : ""; return t.trimStart().startsWith("<task-notification>"); };
function resetFromTranscript(lines) {
  let replied = false;
  for (let i = lines.length - 1; i >= 0; i--) {
    let o; try { o = JSON.parse(lines[i]); } catch { continue; }
    const l = limitOfRow(o);
    if (l) return l.scope === "model" ? null : l.resetsAt;
    if (!o || o.isSidechain) continue;
    if (o.type === "assistant") replied = true;
    if (o.type === "user" && !o.isMeta && (replied || !taskNote(o))) return null; // a newer prompt: that notice is answered
  }
  return null;
}

// One tick at a time: a lock folder; one older than 5 minutes was left by a tick that died.
function takeLock(dir, now) {
  const lock = path.join(dir, "lock");
  try { fs.mkdirSync(lock); return () => { try { fs.rmdirSync(lock); } catch { /* gone */ } }; } catch (e) {
    if (!e || e.code !== "EEXIST") return null;
    let age = 0;
    try { age = now - fs.statSync(lock).mtimeMs; } catch { return null; }
    if (age < STALE_LOCK_MS) return null;
    try { fs.rmdirSync(lock); fs.mkdirSync(lock); } catch { return null; }
    return () => { try { fs.rmdirSync(lock); } catch { /* gone */ } };
  }
}

// Over LOG_CAP: keep the newer half, from a line start. Also launchd.log, the job's stdout and stderr, where Electron run
// as node under launchd prints one harmless codesign line every run (measured 2026-12-08): uncapped it grows forever.
function capLog(file) {
  try { if (isFile(file) && fs.statSync(file).size > LOG_CAP) { const keep = readText(file).slice(-LOG_CAP / 2); fs.writeFileSync(file, keep.slice(keep.indexOf("\n") + 1), { mode: 0o600 }); } } catch { /* best effort */ }
}

function appendLog(file, lines, now) {
  if (!lines.length) return;
  const stamp = new Date(now).toISOString();
  try {
    capLog(file);
    fs.appendFileSync(file, lines.map((l) => `${stamp} ${l}\n`).join(""), { mode: 0o600 });
  } catch { /* the log is best effort */ }
}

function run(bin, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: opts.timeout || 5000, maxBuffer: 8 << 20, env: opts.path ? { ...process.env, PATH: opts.path } : process.env },
      (err, stdout, stderr) => (err ? reject(Object.assign(err, { stdout, stderr })) : resolve(String(stdout))));
  });
}

const crAnswers = () => new Promise((resolve) => {
  const req = http.get({ host: "127.0.0.1", port: CR_PORT, path: "/", timeout: 2000 }, (res) => { res.resume(); resolve(true); });
  req.on("timeout", () => { req.destroy(); resolve(false); });
  req.on("error", () => resolve(false));
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Is Claude Code signed in, and as whom? `claude auth status --json` (the default config dir; a signed-out claude exits 1
// and still prints the JSON, so stdout decides) → { signedIn: true | false | null (no answer: missing, a timeout,
// unreadable), account: authAccountOf or null }.
const authNow = (claude) => !claude ? Promise.resolve({ signedIn: null, account: null }) : new Promise((resolve) => {
  const env = { ...process.env };
  delete env.CLAUDE_CONFIG_DIR;
  execFile(claude, ["auth", "status", "--json"], { env, timeout: 15000, maxBuffer: 1 << 20 }, (err, stdout) => resolve({ signedIn: loggedInOf(stdout), account: authAccountOf(stdout) }));
});

// A Mac notification; title and body passed as argv, never spliced into the script. → true when osascript ran.
const notifyMac = (title, body) => run("/usr/bin/osascript", ["-e", "on run argv", "-e", "display notification (item 2 of argv) with title (item 1 of argv)", "-e", "end run", title, body]).then(() => true, () => false);

// One tick's sign-in reading → signed-out.json kept or removed, and at most one notification (lib/restarter.js
// signedOutPlan). → log lines.
async function signedOutTick(d, signedIn) {
  let prev = null;
  try { prev = JSON.parse(readText(d.signedOutPath)); } catch { prev = null; }
  const { state, alert } = R.signedOutPlan(prev, signedIn, d.now());
  if (state && JSON.stringify(state) !== JSON.stringify(prev)) {
    fs.writeFileSync(d.signedOutPath + ".tmp", JSON.stringify(state) + "\n", { mode: 0o600 });
    fs.renameSync(d.signedOutPath + ".tmp", d.signedOutPath);
  } else if (!state && prev) fs.rmSync(d.signedOutPath, { force: true });
  const out = [];
  if (alert === "out") {
    const ok = await d.notify(SIGNED_OUT_TITLE, SIGNED_OUT_BODY);
    out.push(`Claude Code signed out since ${state.since} (${state.count} ticks); ${ok ? "notified" : "the notification failed"}`);
  } else if (alert === "back") {
    const min = Math.max(0, Math.round((d.now() - Date.parse(prev.since)) / 60000));
    const ok = await d.notify(SIGNED_IN_TITLE, `Signed out for ${min} min. The agents can work again.`);
    out.push(`Claude Code signed in again after ${min} min; ${ok ? "notified" : "the notification failed"}`);
  }
  return out;
}

// The Mac, read once per tick. → plan()'s input minus prev, plus what the acts need.
async function readMac(d) {
  const { tmux, session, roster } = d;
  const sessionUp = await tmux(["has-session", "-t", `=${session}`]).then(() => true, () => false);
  const panes = sessionUp ? roster.parsePaneList(await tmux(["list-panes", "-a", "-F", PANE_FORMAT]).catch(() => ""), session) : { panes: new Map(), agents: new Map() };
  const windows = sessionUp ? String(await tmux(["list-windows", "-t", `=${session}`, "-F", "#{window_name}"]).catch(() => "")).split("\n").filter(Boolean) : [];
  const sessionsDir = path.join(HOME, ".claude", "sessions");
  // The session files' tmux field first; an agent none names (a Claude Code started without it: the laptop's Keeper,
  // 2026-12-09, so an account switch never restarted it) is found as a child of its pane's process, as main.js does.
  const fromFiles = pidsFromSessionFiles(sessionsDir, panes.panes, session);
  const pidToKey = needsPs(fromFiles, panes.agents.keys()) ? mergeSockMaps(fromFiles, buildSockMap(await (d.ps || ((args) => run("/bin/ps", args)))(["-A", "-o", "pid=,ppid="]).catch(() => ""), panes.agents)) : fromFiles;
  const live = [];
  const now = d.now();
  for (const [key, s] of sessionsByKey(pidToKey, sessionsDir)) {
    const p = panes.agents.get(key);
    if (!p) continue;
    let rc = false, age = null;
    try {
      const rec = JSON.parse(readText(path.join(sessionsDir, `${s.pid}.json`)));
      rc = !!rec.bridgeSessionId;
      if (Number.isFinite(rec.startedAt)) age = now - rec.startedAt;
    } catch { /* none */ }
    const idle = s.status === "idle";
    const scr = String(await tmux(["capture-pane", "-p", "-e", "-t", p.paneId]).catch(() => ""));
    const ib = inputBox(scr), box = boxOf(ib), flat = scr.replace(ANSI, "");
    live.push({ key, pane: p.paneId, pid: s.pid, sessionId: s.sessionId, cwd: s.cwd, name: s.name || "", rc, idle, box, age,
      ...(waitingClear(path.join(crHome(HOME), "selfclear"), p.paneId) ? { clearing: true } : {}),
      ...(ib.found && !ib.card && !ib.empty ? { hasText: true } : {}), ...(R.isOwnLine(wholeTyped(ib), R.ownLines(d.team)) ? { own: true } : {}),
      bgOnly: !idle && bgOnlyScreen(flat, box), login: LOGIN_DONE.test(flat), moved: /belongs to another account/.test(flat) ? parseDialog(scr) : null, consent: R.consentOf(flat), notice: R.limitNotice(flat), ...(await driftOf(d, key, s)) });
  }
  const liveKeys = new Set(live.map((a) => a.key));
  const shells = [...panes.agents].filter(([k, p]) => !liveKeys.has(k) && SHELLS.has(String(p.command || "").trim())).map(([k]) => k);
  const turns = R.turnEnds(tailLines(path.join(crHome(HOME), "events", "events.jsonl"), EVENTS_TAIL));
  const liveIds = new Set(live.map((a) => a.sessionId));
  for (const [sid, t] of Object.entries(turns)) {
    if (!liveIds.has(sid)) { delete turns[sid]; continue; }
    t.resetsAt = t.event === "StopFailure" && t.planLimit && t.transcript ? resetFromTranscript(tailLines(t.transcript, TRANSCRIPT_TAIL)) : null;
  }
  const auth = await authNow(d.claude);
  // A team: the profile asks file, read only (never written here).
  let team = d.team || null;
  if (team && team.profileWakes) { let j = null; try { j = JSON.parse(readText(team.profileWakes)); } catch { j = null; } team = { ...team, profileWakes: j && typeof j === "object" ? j : {} }; }
  else if (team) team = { ...team, profileWakes: {} };
  return {
    now: d.now(), boot: bootOf(await run("/usr/sbin/sysctl", ["-n", "kern.boottime"]).catch(() => "")), crUp: await crAnswers(),
    power: R.readPower(readText(path.join(crHome(HOME), "lane-power.json"))),
    account: auth.account || accountOf(readText(path.join(HOME, ".claude.json"))),
    sessionUp, windows, live, shells, turns, signedIn: auth.signedIn, ...(team ? { team } : {}),
  };
}

// A team's profile drift for one live agent: its process's --settings and marker env (the roster rows' env names)
// against what its launch profile gives now (profile.want: null when that can't be read → no drift). → { drift, wantId }
// or {} (drift off, or unread). Drift is on for a team with drift, or for anyone with lean start enforced (config
// leanStart, SPEC "Lean start": d.leanEnforce).
async function driftOf(d, key, s) {
  if (!((d.team && d.team.drift) || d.leanEnforce) || !d.profile.want) return {};
  const row = d.roster.agents.find((x) => x.key === key);
  const want = row ? await d.profile.want(row).catch(() => null) : null;
  if (!want) return {};
  const keys = [...new Set(d.roster.agents.flatMap((x) => Object.keys(x.env || {})))];
  const ps = d.ps || ((args) => run("/bin/ps", args));
  const argsLine = await ps(["-o", "args=", "-p", String(s.pid)]).catch(() => null);
  const envLine = await ps(["eww", "-o", "command=", "-p", String(s.pid)]).catch(() => null);
  if (argsLine === null || envLine === null) return {};
  let settings = TEAM.parseSettings(argsLine);
  if (settings && !path.isAbsolute(settings)) settings = path.resolve(s.cwd || "/", settings);
  const w = { settings: want.settings || null, env: want.env || {} };
  // One file under two names is no change: after the move the home folder's old name is a link, and every agent
  // started before it still names its settings file through it (field report 2026-12-29: all were restarted).
  const real = (p) => { try { return fs.realpathSync(p); } catch { return p; } };
  if (settings && w.settings && real(settings) === real(w.settings)) settings = w.settings;
  return { drift: TEAM.drift({ settings, env: TEAM.parseEnv(envLine, keys) }, w, keys), wantId: `${w.settings || ""}|${keys.map((k) => `${k}=${w.env[k] ?? ""}`).join(",")}` };
}

// A team's registry: each row whose agent was /cleared by hand this tick moves to its new session (addons/integrator
// repoint). Written whole through a temp file. → log lines.
function repointTick(file, prevRows, live) {
  let reg;
  try { reg = JSON.parse(readText(file)); } catch { return []; }
  const changes = TEAM.repoint(reg, prevRows, live);
  if (!changes.length) return [];
  for (const c of changes) reg.lanes[c.lane].sessionId = c.to;
  fs.writeFileSync(file + ".tmp", JSON.stringify(reg, null, 2) + "\n");
  fs.renameSync(file + ".tmp", file);
  return changes.map((c) => `registry ${c.lane}: ${c.from} -> ${c.to} (cleared by hand)`);
}

// One agent's launch line: claude with its roster name, env and settings, resuming its session.
async function resumeLine(d, key, row) {
  const a = d.roster.agents.find((x) => x.key === key);
  const prof = await d.profile.of(a || { key }).catch(() => ({}));
  const name = a ? sessionName(a) : row.name;
  return [OB.launchLine({ claude: d.claude, name, ...prof }), "--resume", row.sessionId, ...(row.rc ? ["--remote-control", OB.shq(name)] : [])].join(" ");
}

async function launch(d, act, sessionMade) {
  const { tmux, session } = d, k = act.key, r = act.row;
  if (!isDir(r.cwd)) return `${k}: its folder isn't there (${r.cwd}); not started`;
  const line = await resumeLine(d, k, r);
  const pathEnv = OB.agentPath({ claude: d.claude, home: HOME, envPath: process.env.PATH });
  const up = sessionMade.up || await tmux(["has-session", "-t", `=${session}`]).then(() => true, () => false);
  const windows = up ? String(await tmux(["list-windows", "-t", `=${session}`, "-F", "#{window_name}"]).catch(() => "")).split("\n") : [];
  if (windows.includes(k)) {
    // Its window is still open (a shell pane claude exited in): type the line there, only into a shell.
    const t = `=${session}:=${k}`;
    const cmd = String(await tmux(["display-message", "-p", "-t", t, "#{pane_current_command}"]).catch(() => "")).trim();
    if (!cmd || looksLikeClaude(cmd)) return `${k}: its window is open with ${cmd || "nothing"} in it; not started`;
    await tmux(["send-keys", "-t", t, "-l", line]);
    await tmux(["send-keys", "-t", t, "Enter"]);
  } else if (up) await tmux(["new-window", "-d", "-t", `=${session}:`, "-n", k, "-c", r.cwd, line], { path: pathEnv });
  else { await tmux(["new-session", "-d", "-s", session, "-n", k, "-c", r.cwd, line], { path: pathEnv }); sessionMade.up = true; }
  return `${k}: started again, resuming its session (${act.why})`;
}

// /exit; Claude Code's "background work is running" dialog → Esc (stopping the user's tasks is never ours).
async function exitOne(d, a) {
  await d.tmux(["send-keys", "-t", a.pane, "-l", "/exit"]);
  await d.tmux(["send-keys", "-t", a.pane, "Enter"]);
  for (let i = 0; i < 10; i++) {
    await d.sleep(500);
    const scr = await d.tmux(["capture-pane", "-p", "-t", a.pane]).catch(() => "");
    if (EXIT_DIALOG.test(String(scr))) { await d.tmux(["send-keys", "-t", a.pane, "Escape"]); return false; }
  }
  return true;
}

// The "belongs to another account" menu: ↑/↓ to the pick, Enter only once the screen shows ❯ on it (else nothing more
// is pressed and the menu stays for the user, who also sees it as a card).
async function answerMoved(d, a, act) {
  const read = async () => parseDialog(String(await d.tmux(["capture-pane", "-p", "-t", a.pane]).catch(() => "")));
  const same = (x) => !!x && x.kind === "menu" && /^This session belongs to another account$/.test(x.title || "") && !!x.options[act.pick] && /^Continue, and don't ask again\b/.test(x.options[act.pick].label);
  let m = await read();
  if (!same(m)) return `${act.key}: its account question was gone; nothing pressed`;
  const moves = act.pick - m.cursor;
  for (let i = 0; i < Math.abs(moves); i++) await d.tmux(["send-keys", "-t", a.pane, moves > 0 ? "Down" : "Up"]);
  if (moves) { await d.sleep(300); m = await read(); }
  if (!same(m) || m.cursor !== act.pick) return `${act.key}: its account question didn't move to Continue; left for the user`;
  await d.tmux(["send-keys", "-t", a.pane, "Enter"]);
  return `${act.key}: answered its account question with Continue, and don't ask again (${act.why})`;
}

// Claude Code's "Continue this session as <account>?" (lib consentOf / consentPick): the same ❯-then-Enter as answerMoved.
async function answerConsent(d, a, act) {
  const read = async () => R.consentOf(String(await d.tmux(["capture-pane", "-p", "-t", a.pane]).catch(() => "")));
  const same = (x) => !!x && !!x.options[act.pick] && x.options[act.pick].label === "Continue";
  let m = await read();
  if (!same(m)) return `${act.key}: its account question was gone; nothing pressed`;
  const moves = act.pick - m.cursor;
  for (let i = 0; i < Math.abs(moves); i++) await d.tmux(["send-keys", "-t", a.pane, moves > 0 ? "Down" : "Up"]);
  if (moves) { await d.sleep(300); m = await read(); }
  if (!same(m) || m.cursor !== act.pick) return `${act.key}: its account question didn't move to Continue; left for the user`;
  await d.tmux(["send-keys", "-t", a.pane, "Enter"]);
  return `${act.key}: answered "Continue this session as ${m.email}?" with Continue (${act.why})`;
}

// Remote Control off on an idle agent: its record read first (linked → nothing typed: the linked menu is another one),
// /remote-control typed and sent, its menu's "Enable Remote Control" picked only once ❯ is on it (any other menu → Esc),
// then the link read back. Linked under another name than its roster one → /rename <name>. → log lines.
const RC_LINK_WAIT_MS = 15000;
async function enableRc(d, a, act) {
  const recOf = d.rec || ((pid) => { try { return JSON.parse(readText(path.join(HOME, ".claude", "sessions", `${pid}.json`))); } catch { return null; } });
  const linked = () => { const r = recOf(a.pid); return r && r.bridgeSessionId ? r : null; };
  if (linked()) return [`${act.key}: Remote Control already on; nothing typed`];
  // Typed and sent once (not typeLine: its second Enter would land on the menu).
  const b0 = await boxNow(d, a.pane);
  if (!(b0.found && b0.empty && !b0.card)) return [`${act.key}: its box isn't empty any more; Remote Control not turned on yet`];
  await d.tmux(["send-keys", "-t", a.pane, "-l", "/remote-control"]);
  if (!(await waitBox(d, a.pane, (x) => x.found && !x.empty))) return [`${act.key}: /remote-control didn't land; restarted with it next tick if still off`];
  await d.tmux(["send-keys", "-t", a.pane, "Enter"]);
  const plain = async () => String(await d.tmux(["capture-pane", "-p", "-t", a.pane]).catch(() => ""));
  let m = null;
  for (let i = 0; i < POLLS && !m; i++) { await d.sleep(POLL_MS); m = R.rcMenuOf(await plain()); }
  if (!m) {
    if (linked()) return [`${act.key}: Remote Control turned on (${act.why})`];
    // Still in the box (the Enter only closed a suggestion list): cleared, our own text only.
    const bx = await boxNow(d, a.pane);
    if (bx.found && !bx.empty && /^\/remote-control\s*$/.test(String(bx.text))) await d.tmux(["send-keys", "-t", a.pane, "C-u"]);
    return [`${act.key}: /remote-control showed no menu it knows; nothing more pressed`];
  }
  const want = m.options.findIndex((o) => o.label === "Enable Remote Control");
  if (want < 0) { await d.tmux(["send-keys", "-t", a.pane, "Escape"]); return [`${act.key}: /remote-control showed another menu; closed it with Esc`]; }
  const moves = want - m.cursor;
  for (let i = 0; i < Math.abs(moves); i++) await d.tmux(["send-keys", "-t", a.pane, moves > 0 ? "Down" : "Up"]);
  if (moves) { await d.sleep(300); m = R.rcMenuOf(await plain()); }
  if (!m || m.cursor !== want) { await d.tmux(["send-keys", "-t", a.pane, "Escape"]); return [`${act.key}: the Remote Control menu didn't move to Enable; closed it with Esc`]; }
  await d.tmux(["send-keys", "-t", a.pane, "Enter"]);
  const end = d.now() + RC_LINK_WAIT_MS;
  let rec = linked();
  while (!rec && d.now() < end) { await d.sleep(1000); rec = linked(); }
  if (!rec) return [`${act.key}: Remote Control enabled but not linked yet; restarted with it next tick if still off`];
  const out = [`${act.key}: Remote Control turned on (${act.why})`];
  const row = d.roster.agents.find((x) => x.key === act.key);
  const name = row ? sessionName(row) : "";
  if (name && rec.name !== name) {
    const t = await typeLine(d, a.pane, `/rename ${name}`);
    out.push(t === "landed" ? `${act.key}: renamed back to ${name}` : `${act.key}: /rename ${name} didn't land`);
  }
  return out;
}

// A wake line typed and sent, and seen to land: the box empty first (else "busy": nothing typed, never touching the
// user's text), the line seen in the box (else "missed": the keys never arrived), then Enter and the box empty again
// within 3 s; a second Enter, then its own line cleared (clearOwn: every row of it) and "missed". → "landed" | "busy" | "missed"
const POLL_MS = 500, POLLS = 6;
const boxNow = async (d, pane) => inputBox(await d.tmux(["capture-pane", "-p", "-e", "-t", pane]).catch(() => ""));
async function waitBox(d, pane, ok) {
  for (let i = 0; i < POLLS; i++) { await d.sleep(POLL_MS); if (ok(await boxNow(d, pane))) return true; }
  return false;
}
// This restarter's own unsent text cleared from a box: C-u until it reads empty, one press per read (Claude Code's C-u
// removes one screen row of a wrapped line, measured 2.1.341 2026-12-10), and only while what is there is still its own
// (isOwnLine against `templates`; `min` 1 for a line typed this very call). → the presses made, or -1 when the box
// changed under it (nothing more pressed) or 12 presses did not empty it.
const CLEAR_MAX = 12;
async function clearOwn(d, pane, templates, min) {
  for (let n = 0; n <= CLEAR_MAX; n++) {
    const b = await boxNow(d, pane);
    if (b.found && b.empty && !b.card) return n;
    if (n === CLEAR_MAX || !R.isOwnLine(wholeTyped(b), templates, min)) return -1;
    await d.tmux(["send-keys", "-t", pane, "C-u"]);
    await d.sleep(POLL_MS);
  }
  return -1;
}
async function typeLine(d, pane, line) {
  const b = await boxNow(d, pane);
  if (!(b.found && b.empty && !b.card)) return "busy";
  for (const args of typeKeys(pane, line)) await d.tmux(args);
  if (!(await waitBox(d, pane, (x) => x.found && !x.empty))) return "missed";
  for (let i = 0; i < 2; i++) {
    await d.tmux(["send-keys", "-t", pane, "Enter"]);
    if (await waitBox(d, pane, (x) => x.found && x.empty)) return "landed";
  }
  await clearOwn(d, pane, [line], 1);
  return "missed";
}

// After a restart: wait for the new process's box, then type the kept text back (never sent) or the follow-up line.
// → { line: log line or null, landed: the follow-up line landed }
async function afterRestart(d, a, act) {
  if (!act.keep && !act.then) return { line: null, landed: false };
  const end = d.now() + BACK_WAIT_MS;
  let b = null;
  for (;;) {
    // Claude Code running again first: the old screen's empty box can still be drawn above the shell's launch line.
    const cmd = String(await d.tmux(["display-message", "-p", "-t", a.pane, "#{pane_current_command}"]).catch(() => "")).trim();
    b = looksLikeClaude(cmd) ? inputBox(await d.tmux(["capture-pane", "-p", "-e", "-t", a.pane]).catch(() => "")) : { found: false };
    if (b.found && b.empty && !b.card) break;
    if (d.now() >= end) return { line: act.keep ? `${a.key}: its box didn't come back; its text wasn't typed back` : `${a.key}: its box didn't come back; not woken yet`, landed: false };
    await d.sleep(2000);
  }
  if (act.keep) {
    await d.tmux(["send-keys", "-t", a.pane, "-l", act.keep]);
    return { line: act.then ? `${a.key}: its text typed back unsent; not woken yet (its box has text)` : `${a.key}: its text typed back unsent`, landed: false };
  }
  const r = await typeLine(d, a.pane, act.then);
  return r === "landed" ? { line: `${a.key}: woken after the restart`, landed: true }
    : { line: `${a.key}: the wake after its restart didn't land; tried again next tick`, landed: false };
}

async function wake(d, a, line) {
  const r = await typeLine(d, a.pane, line);
  if (r === "busy") return `${a.key}: its box isn't empty any more; not woken yet`;
  return r === "landed" ? null : `${a.key}: the wake line didn't land; tried again next tick`;
}

// deps: { tmux(args, opts?), session, roster (createRoster), claude (path|null), profile ({ of(row) }), restartOne, now(),
//   sleep(ms), statePath, logPath, read(): readMac's result, signedOutPath (unset: no sign-in check), notify(title, body),
//   team (addons/integrator teamFrom: null = no team), ps(args) (tests; else /bin/ps), rec(pid) (tests; else the
//   session record ~/.claude/sessions/<pid>.json) }
async function tick(d) {
  const inp = await d.read(d);
  let prev = null;
  try { prev = JSON.parse(readText(d.statePath)); } catch { prev = null; }
  const out = R.plan({ ...inp, prev });
  const st = out.state, log = out.log.slice();
  if (d.shadow) return shadowTick(d, inp, prev, out);
  if (inp.team && inp.team.registry) log.push(...repointTick(inp.team.registry, prev && prev.rows, inp.live));
  const liveBy = new Map(inp.live.map((a) => [a.key, a]));
  const sessionMade = { up: inp.sessionUp };
  // One act → its log lines. A wake's `done` reaches the state only when its line landed (lib applyDone).
  const doAct = async (act) => {
    const a = liveBy.get(act.key), lines = [];
    try {
      if (act.do === "launch") lines.push(await launch(d, act, sessionMade));
      else if (act.do === "exit") {
        if (await exitOne(d, a)) lines.push(`${act.key}: stopped (${act.why})`);
        else { st.held[act.key] = a.pid; st.stopped = st.stopped.filter((k) => k !== act.key); lines.push(`${act.key}: has background work running; left on`); }
      } else if (act.do === "restart") {
        const a2 = d.roster.agents.find((x) => x.key === act.key);
        const prof = await d.profile.of(a2 || { key: act.key }).catch(() => ({}));
        const name = a2 ? sessionName(a2) : a.name;
        if (act.keep) await d.tmux(["send-keys", "-t", a.pane, "C-u"]); // cleared, so /exit lands alone; typed back after
        // The agent's PATH on every tmux call: respawn-pane gives the pane the CALLER's PATH (measured 12-09 on a scratch
        // socket), and launchd's is bare, so the laptop's keeper came back without Homebrew (field report 2026-12-09).
        const pathEnv = OB.agentPath({ claude: d.claude, home: HOME, envPath: process.env.PATH });
        await d.restartOne({ ...a, name, ...prof, ...(act.stopTasks ? { stopTasks: true } : {}) }, d.claude, { tmux: (args, o = {}) => d.tmux(args, { path: pathEnv, ...o }), sleep: d.sleep, now: d.now }, act.rc ? ["--remote-control", name] : []);
        lines.push(`${act.key}: restarted (${act.why})`);
        const more = await afterRestart(d, a, act);
        if (more.line) lines.push(more.line);
        if (act.then && act.done) {
          // Landed or not, the old account's reset never wakes it: one that didn't land is owed a wake next tick.
          R.applyDone(st, act.done, d.now());
          if (!more.landed && act.owe) st.wakeDue = { ...(st.wakeDue || {}), [act.key]: act.owe };
        }
      } else if (act.do === "moved") {
        lines.push(await answerMoved(d, a, act));
      } else if (act.do === "consent") {
        lines.push(await answerConsent(d, a, act));
      } else if (act.do === "rc") {
        lines.push(...await enableRc(d, a, act));
      } else if (act.do === "clear") {
        const n = await clearOwn(d, a.pane, R.ownLines(inp.team));
        lines.push(n > 0 ? `${act.key}: cleared this restarter's own unsent line from its box (${n} C-u)` : n === 0 ? `${act.key}: its box was empty already` : `${act.key}: its box changed while clearing; left as is`);
      } else if (act.do === "enter") {
        await d.tmux(["send-keys", "-t", a.pane, "Enter"]);
        lines.push(`${act.key}: pressed Enter on the login-done screen (${act.why})`);
      } else if (act.do === "wake") {
        const why = await wake(d, a, act.line);
        if (!why) R.applyDone(st, act.done, d.now());
        lines.push(why || `${act.key}: woken (${act.why})`);
      }
    } catch (e) {
      const why = String((e && e.message) || e).split("\n")[0].slice(0, 160);
      lines.push(why === BG_WORK ? `${act.key}: has background work running; not restarted` : `${act.key}: ${act.do} failed (${why})`);
      // The C-u cleared its box: put the text back so a failed restart loses nothing.
      if (act.do === "restart" && act.keep && a && (why === BG_WORK || why === "it didn't exit")) await d.tmux(["send-keys", "-t", a.pane, "-l", act.keep]).catch(() => {});
    }
    return lines;
  };
  if (out.acts.length && !d.claude) log.push("Claude Code isn't found; nothing started or restarted");
  else {
    // Everything but restarts one at a time, in order (launches share one tmux session's making); then the restarts
    // together, each waiting on its own agent, the team's lead (inp.team.lead) last. Logs keep the acts' order.
    const res = new Array(out.acts.length);
    const lead = inp.team && inp.team.lead;
    const idx = out.acts.map((act, i) => i);
    for (const i of idx.filter((i) => out.acts[i].do !== "restart")) res[i] = await doAct(out.acts[i]);
    const rs = idx.filter((i) => out.acts[i].do === "restart");
    const others = rs.filter((i) => out.acts[i].key !== lead), leads = rs.filter((i) => out.acts[i].key === lead);
    await Promise.all(others.map(async (i) => { res[i] = await doAct(out.acts[i]); }));
    for (const i of leads) res[i] = await doAct(out.acts[i]);
    for (const l of res) if (l) log.push(...l);
  }
  if (d.signedOutPath && !d.extra) log.push(...await signedOutTick(d, inp.signedIn === undefined ? null : inp.signedIn).catch((e) => [`signed-out check failed (${String((e && e.message) || e).slice(0, 120)})`]));
  fs.writeFileSync(d.statePath + ".tmp", JSON.stringify(st) + "\n", { mode: 0o600 });
  fs.renameSync(d.statePath + ".tmp", d.statePath);
  appendLog(d.logPath, log, d.now());
  return { ...out, log };
}

// One act in words, for the shadow run's log.
function actWords(act) {
  const then = act.then ? `, then type "${act.then}"` : act.keep ? ", then type its text back unsent" : "";
  if (act.do === "launch") return `start ${act.key} in its window, resuming ${act.row && act.row.sessionId}`;
  if (act.do === "exit") return `stop ${act.key} (${act.why})`;
  if (act.do === "restart") return `restart ${act.key}${act.rc ? " with Remote Control" : ""}${act.stopTasks ? ", stopping its background tasks" : ""} (${act.why})${then}`;
  if (act.do === "enter") return `press Enter in ${act.key} (${act.why})`;
  if (act.do === "moved") return `answer ${act.key}'s account question: Continue, and don't ask again (${act.why})`;
  if (act.do === "consent") return `answer ${act.key}'s "Continue this session as …?" with Continue (${act.why})`;
  if (act.do === "rc") return `type /remote-control in ${act.key} and enable it (${act.why})`;
  if (act.do === "clear") return `clear ${act.key}'s box (${act.why})`;
  if (act.do === "wake") return `wake ${act.key} with "${act.line}" (${act.why})`;
  return `${act.do} ${act.key}`;
}

// The shadow run (config restarterShadow, beside a lanes watchdog): the plan's acts are logged as "would: …" and
// never done; each act's `done` is applied as if it landed (the watchdog does the real work, so a wake is not owed again
// every minute); a registry re-point is logged, never written; no signed-out file, no notification. Its own state and
// log files (main), so the switch-over starts clean. It also logs "seen: …" lines (the trace); the real tick never does.
function shadowTick(d, inp, prev, out) {
  const st = out.state, log = out.log.slice();
  if (inp.team && inp.team.registry) {
    let reg = null;
    try { reg = JSON.parse(readText(inp.team.registry)); } catch { reg = null; }
    if (reg) for (const c of TEAM.repoint(reg, prev && prev.rows, inp.live)) log.push(`would: registry ${c.lane}: ${c.from} -> ${c.to} (cleared by hand)`);
  }
  // The trace: what this tick saw and held on, or found done by another hand (lib shadowSeen; its memory is st.seen).
  const tr = R.shadowSeen(inp, prev, out);
  log.push(...tr.lines);
  st.seen = tr.seen;
  const lead = inp.team && inp.team.lead;
  const order = [...out.acts.filter((a) => !(a.do === "restart" && a.key === lead)), ...out.acts.filter((a) => a.do === "restart" && a.key === lead)];
  for (const act of order) {
    log.push(`would: ${actWords(act)}`);
    if (act.done) R.applyDone(st, act.done, d.now());
  }
  fs.writeFileSync(d.statePath + ".tmp", JSON.stringify(st) + "\n", { mode: 0o600 });
  fs.renameSync(d.statePath + ".tmp", d.statePath);
  appendLog(d.logPath, log, d.now());
  return { ...out, log };
}

// Tailscale back on after a boot (lib/tailnet.js): where the phone door is set up, once per boot, only while it reads
// stopped and signed in. Real in a shadow run too (no other starter does it). Never throws.
// deps: { on, bin (path|null), run(bin, args, opts), boot() → seconds|null, now(), file, log(lines) }
async function tailnetTick(t) {
  try {
    if (!t.on || !t.bin) return null;
    let prev = null;
    try { prev = JSON.parse(readText(t.file)); } catch { prev = null; }
    const boot = await t.boot();
    if (!TN.due({ on: true, boot, now: t.now(), prev })) return null;
    const backend = TN.backendOf(await t.run(t.bin, ["status", "--json"], { timeout: 5000 }).catch((e) => (e && e.stdout) || ""));
    let out = TN.decide({ boot, now: t.now(), prev, backend });
    const log = out.log.slice();
    if (out.up) {
      const err = await t.run(t.bin, ["up"], { timeout: 20000 }).then(() => null, (e) => String((e && (e.stderr || e.message)) || "failed").trim());
      out = TN.after({ state: out.state, ok: !err, err, now: t.now() });
      log.push(...out.log);
    }
    fs.writeFileSync(t.file + ".tmp", JSON.stringify(out.state) + "\n", { mode: 0o600 });
    fs.renameSync(t.file + ".tmp", t.file);
    if (log.length) t.log(log);
    return out.state;
  } catch { return null; }
}

// One launchd run: a tick, and while a boot is still being handled (lib bootBusy) another every FAST_TICK_MS, on the
// run's own 15 s marks (a tick that overran one waits for the next), the last one starting by RUN_LAST_MS so the run is
// over before launchd's next start a minute after this one. One process, one tick at a time. → the ticks run.
const RUN_LAST_MS = 45000;
async function ticks(d, one = tick) {
  const start = d.now();
  let n = 0;
  for (;;) {
    // The sign-in check counts minutes ("2 ticks running"): once per run, on its first tick (d.extra on the rest).
    if (d.tailnet) await tailnetTick(d.tailnet);
    const out = await one(n ? { ...d, extra: true } : d);
    n++;
    if (!R.bootBusy(out && out.state, d.now())) return n;
    const next = (Math.floor((d.now() - start) / R.FAST_TICK_MS) + 1) * R.FAST_TICK_MS;
    if (next > RUN_LAST_MS) return n;
    await d.sleep(start + next - d.now());
  }
}

async function main() {
  capLog(path.join(DIR, "launchd.log"));
  const CONFIG = require("../main/config");
  // This Mac's lanes watchdog owns restarts: nothing, unless the shadow run is on (plan-only, its own files).
  const shadow = !!CONFIG.watchdogDir();
  if (shadow && !CONFIG.restarterShadow()) return 0;
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  const release = takeLock(DIR, Date.now());
  if (!release) return 0;
  try {
    const { pickTmux } = require("../lib/bundled");
    const tmuxBin = process.env.CR_TMUX || pickTmux(TMUX_CANDIDATES, { env: process.env, execPath: process.execPath, isFile });
    if (!tmuxBin) { appendLog(path.join(DIR, "log.txt"), ["tmux isn't found; nothing done"], Date.now()); return 0; }
    const { findClaude } = require("../main/claudebin");
    const { createLaunchProfile } = require("../main/launchprofile");
    const { restartOne } = require("../main/claudeact");
    const logPath = path.join(DIR, shadow ? "shadow-log.txt" : "log.txt");
    const roster = createRoster(CONFIG.rosterRows());
    const teamOn = require("../main/addons").resolve(CONFIG.addons(), CONFIG.config()).on.some((x) => x.name === "integrator");
    const d = {
      tmux: (args, o = {}) => run(tmuxBin, args, o), session: CONFIG.tmuxSession() || TMUX_SESSION,
      roster, claude: findClaude(), team: TEAM.teamFrom(CONFIG.config(), roster.agents, teamOn),
      leanEnforce: ((l) => l.on && l.enforce)(CONFIG.leanStart()),
      profile: createLaunchProfile({ home: HOME, template: CONFIG.launchSettings(), lean: (key) => require("../lib/leanstart").fileFor(CONFIG.leanStart(), path.join(crHome(HOME)), key), run: (argv) => run(argv[0], argv.slice(1), { timeout: 10000 }), exists: (p) => fs.existsSync(p), log: (l) => appendLog(logPath, [l], Date.now()) }),
      restartOne, now: Date.now, sleep, statePath: path.join(DIR, shadow ? "shadow-state.json" : "state.json"), logPath, read: readMac,
      ...(shadow ? { shadow: true } : { signedOutPath: path.join(DIR, "signed-out.json"), notify: notifyMac }),
      tailnet: { on: !!CONFIG.phoneHost(), bin: TN.BINS.find(isFile) || null, run, now: Date.now, file: path.join(DIR, TN.FILE),
        boot: async () => bootOf(await run("/usr/sbin/sysctl", ["-n", "kern.boottime"]).catch(() => "")), log: (lines) => appendLog(logPath, lines, Date.now()) },
    };
    await ticks(d);
  } finally { release(); }
  return 0;
}

if (require.main === module) main().then((c) => process.exit(c), (e) => { process.stderr.write(`restarter: ${String((e && e.stack) || e).slice(0, 400)}\n`); process.exit(1); });

module.exports = { tick, ticks, tailnetTick, RUN_LAST_MS, shadowTick, actWords, readMac, driftOf, repointTick, typeLine, clearOwn, wholeTyped, authAccountOf, signedOutTick, SIGNED_OUT_TITLE, SIGNED_OUT_BODY, SIGNED_IN_TITLE, capLog, bootOf, accountOf, boxOf, bgOnlyScreen, resetFromTranscript, tailLines, takeLock, LOGIN_DONE, DIR };
