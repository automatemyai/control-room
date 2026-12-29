"use strict";
const { crHome } = require("../lib/home"); // the app's home folder (lib/home.js)
// The self-check, main's side (SPEC "Self-check"): reads the files Claude Code writes that the app depends on and
// asks lib/selfcheck.js whether their shapes still match. Runs every Monday 3:30 AM Central, once after launch when
// the installed Claude Code version differs from the last checked one, and on the user's "Run self-check" click in
// Settings. One run at a time, async, under a time budget; it never runs during startup (launch() waits
// LAUNCH_DELAY_MS) and never touches the keychain. READ ONLY: ~/.claude/settings.json, the events log, the lanes'
// transcripts (tails only) and ~/.claude/sessions/<pid>.json are opened for reading and never written. Nothing read
// is kept, logged or sent: the stored result holds check names, pass/fail/unknown and one line of counts each.

const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");
const { execFile } = require("child_process");
const SC = require("../lib/selfcheck");
const V = require("../lib/selfcheckview");
const { findBin } = require("../lib/signalcheck");

const BUDGET_MS = 60000;               // a run gives up (the rest "unknown") past this
const LAUNCH_DELAY_MS = 30000;         // the launch check waits until startup is long done
const CAPS_SINCE = "selfcheckCapsSince"; // store: when a start file was first found over its cap (lib capsHold)
const TICK_MS = 60000;                 // the Monday check is due-based, so a sleeping Mac runs it on wake
const EVENTS_TAIL_BYTES = 8 << 20;
const ACTIVITY_TAIL_BYTES = 1 << 20; // a lane's last turn sits under its idle bookkeeping rows
const TRANSCRIPT_TAIL_BYTES = 4 << 20; // main.js TRANSCRIPT_TAIL_BYTES: transcripts reach 2.6 GB, never read whole
const YIELD_EVERY = 2000;              // rows between yields, so main's polls keep running

const centralText = (ms) => new Date(ms).toLocaleString("en-US", { timeZone: SC.TZ, weekday: "short", month: "short", day: "numeric",
  hour: "numeric", minute: "2-digit", timeZoneName: "short" });
const pause = () => new Promise((r) => setImmediate(r));

// The last `bytes` of a file as complete lines (the first, cut, line dropped when the read did not start at 0).
async function tailLines(file, bytes) {
  const fh = await fs.promises.open(file, "r");
  try {
    const { size } = await fh.stat();
    const n = Math.min(size, bytes), buf = Buffer.alloc(n);
    await fh.read(buf, 0, n, size - n);
    const lines = buf.toString("utf8").split("\n");
    if (size > n) lines.shift();
    return lines;
  } finally { await fh.close(); }
}

// `claude --version` from the binary the lanes run (they start `claude` from the user's PATH: Homebrew's). Also the signals
// check's version trigger (signalcheck.js).
// A capped start file's length in characters (startCapsCheck); "~/" is the home folder; null when it can't be read.
function fileChars(p) {
  try { return fs.readFileSync(p.startsWith("~/") ? path.join(os.homedir(), p.slice(2)) : p, "utf8").length; } catch { return null; }
}

function claudeVersion(bins = require("./claudebin").claudeBins(), env = process.env) {
  const bin = findBin(bins, "claude", { env, isFile: (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } } });
  if (!bin) return Promise.resolve(null);
  return new Promise((resolve) => {
    execFile(bin, ["--version"], { timeout: 10000, maxBuffer: 1 << 16 }, (err, stdout) => resolve(err ? null : SC.parseVersion(stdout)));
  });
}

// The newest Claude Code on the channel Settings › Claude Code updates chose (lib/claudeupdates.js: Off and Stable read
// stable, Latest reads latest; a public URL, nothing about this Mac is sent). null when offline or odd.
const NEWEST_URL = "https://downloads.claude.ai/claude-code-releases/stable";
function chosenChannel(home = os.homedir()) {
  let s = null;
  try { s = JSON.parse(fs.readFileSync(path.join(home, ".claude", "settings.json"), "utf8")); } catch { s = null; }
  return require("../lib/claudeupdates").channelOf(require("../lib/claudeupdates").updatesPick(s));
}
async function newestVersion(url = require("../lib/claudeupdates").CHANNEL_URL[chosenChannel()] || NEWEST_URL) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
    return r.ok ? SC.parseVersion((await r.text()).slice(0, 200)) : null;
  } catch { return null; }
}

// The Tools row's reads (lib/selfcheck.js toolsCheck): two questions to Homebrew and the age of its own list. READ ONLY:
// HOMEBREW_NO_AUTO_UPDATE keeps Homebrew from fetching anything (measured 2026-12-15 on 7.0.19: its cached list's
// files kept their times), so the answer compares against the list it already has. null: no Homebrew on this Mac.
const BREW_BINS = ["/opt/homebrew/bin/brew", "/usr/local/bin/brew"];
async function toolsNow(env = process.env, home = os.homedir()) {
  const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
  const bin = findBin(BREW_BINS, "brew", { env, isFile });
  if (!bin) return null;
  const quiet = { ...env, HOMEBREW_NO_AUTO_UPDATE: "1", HOMEBREW_NO_ANALYTICS: "1", HOMEBREW_NO_ENV_HINTS: "1" };
  // `list --versions` exits 1 when one of the names is not installed and still prints the rest: only a kill is no answer.
  const ask = (args) => new Promise((resolve) => execFile(bin, args, { timeout: 15000, maxBuffer: 4 << 20, env: quiet, cwd: os.tmpdir() },
    (err, stdout) => resolve(err && (err.killed || typeof err.code !== "number") ? null : String(stdout || ""))));
  const installed = await ask(["list", "--versions", ...SC.TOOLS]);
  const outdated = installed == null ? null : await ask(["outdated", "--json=v2"]);
  // When Homebrew last fetched its list: the newest of its checkout's FETCH_HEAD and its cached API files.
  let listAt = null;
  const seen = (p) => { try { const st = fs.statSync(p); if (st.isFile() && !(st.mtimeMs <= listAt)) listAt = st.mtimeMs; } catch { /* none */ } };
  try { seen(path.join(path.dirname(path.dirname(fs.realpathSync(bin))), ".git", "FETCH_HEAD")); } catch { /* none */ }
  for (const dir of [path.join(env.HOMEBREW_CACHE || path.join(home, "Library", "Caches", "Homebrew"), "api")].flatMap((a) => [a, path.join(a, "internal")])) {
    let names = [];
    try { names = fs.readdirSync(dir); } catch { /* none */ }
    for (const n of names) seen(path.join(dir, n));
  }
  return { installed, outdated, listAt, now: Date.now() };
}

// The self-check code this app runs: a hash of its two files, read once at load (an install replaces the app; the
// next launch reads the new ones). A stored result from other code is stale and runs again at launch, so a fail a fix
// already cleared never lingers in the banner after the user's Update click (ruled 2026-11-12 12:48 PM CST).
function codeIdOf(files = [path.join(__dirname, "..", "lib", "selfcheck.js"), __filename]) {
  const h = crypto.createHash("sha256");
  for (const f of files) { try { h.update(fs.readFileSync(f)); } catch { h.update("missing:" + path.basename(f)); } }
  return h.digest("hex").slice(0, 16);
}
const CODE_ID = codeIdOf();

const parse = (line) => { try { const o = JSON.parse(line); return o && typeof o === "object" && !Array.isArray(o) ? o : null; } catch { return null; } };

// deps: { store, codeId? (tests; default CODE_ID), lanes() → [{ key, pid, sessionId, transcriptPath, panes: [pane ids] }] (running agents only),
//         tracked() → [transcript paths the app has open], onChange(), home?, now?, log?, version?() (tests),
//         claudeBins?, signals? (signalcheck.js: run(trigger), running, check()), install?() (claudebin.js install shape),
//         folderAccess?() → the stored folder answer (lib/folders.js), keeper?() → the keeper's roster key or null,
//         startReads?() → [{ name, list }] (lib/startread.js, per agent),
//         tailnet?() → Promise of lib/selfcheck.js tailnetCheck's input, or null (no phone door),
//         phoneDirect?() → the words when config phoneDirect is set and ignored, else "" (phone/direct.js mode, read at start),
//         tools?() → Promise of lib/selfcheck.js toolsCheck's input, or null (no Homebrew; toolsNow),
//         models?() → [{ name, model }] each running agent's resolved model (lib/selfcheck.js modelReviewCheck) }
function createSelfCheck(d) {
  const now = d.now || Date.now;
  const log = d.log || ((m) => console.log("selfcheck: " + m));
  const home = d.home || os.homedir();
  const projectsDir = path.join(home, ".claude", "projects") + path.sep;
  let inflight = null, due = SC.nextRun(now()), timers = [];

  const codeId = d.codeId || CODE_ID;
  const installedVersion = () => (d.version ? d.version() : claudeVersion(d.claudeBins));

  // Whether this Mac's Claude Code updates itself (claudebin.js); tests that stub the version pass none.
  const installOf = () => { if (d.install) return d.install(); if (d.version) return null; try { return require("./claudebin").install(); } catch { return null; } };

  async function readJson(file) { try { return parse(await fs.promises.readFile(file, "utf8")); } catch { return null; } }

  async function doRun(trigger) {
    const start = now(), deadline = start + BUDGET_MS, late = () => now() > deadline;
    const checks = [];
    const lanes = d.lanes(), w = d.words ? d.words() : null;
    const sessions = await Promise.all(lanes.map((l) => readJson(path.join(home, ".claude", "sessions", `${l.pid}.json`))));

    // 1. version
    const version = await installedVersion();
    checks.push(SC.versionCheck(version, sessions.map((s) => s && s.version), w));
    const channel = d.newest ? "stable" : chosenChannel(home);
    const newest = await (d.newest ? d.newest() : newestVersion(require("../lib/claudeupdates").CHANNEL_URL[channel]));
    // The pids the update queue holds (lib/updatequeue.js markers): those agents are already set to restart.
    let queuedPids = new Set();
    try {
      const UQ = require("../lib/updatequeue"), dir = path.join(crHome(home), UQ.DIR);
      const ms = await Promise.all((await fs.promises.readdir(dir)).filter((n) => /^\d+\.json$/.test(n)).map((n) => readJson(path.join(dir, n))));
      queuedPids = new Set(ms.map((m) => UQ.readMarker(m)).filter(Boolean).map((m) => m.pid));
    } catch { queuedPids = new Set(); }
    checks.push(SC.currentCheck(version, newest, sessions.map((s) => s && s.version), w, installOf(), lanes.map((l) => queuedPids.has(l.pid)), channel));
    // The field report's evidence logs (main.js): counts only, never the saved screens.
    // A "Mark reviewed" time (reviewed-through.json) later than 24 h ago starts that check's count instead.
    const daySince = start - SC.EVENTS_WINDOW_MS, rev = SC.reviewedTimes(await readJson(path.join(crHome(home), SC.REVIEWED_FILE)));
    const from = (id) => SC.countFrom(daySince, rev[id]);
    const logCount = async (id) => { try { return SC.countSince(await tailLines(path.join(crHome(home), SC.REVIEWABLE[id]), 1 << 20), from(id)); } catch { return 0; } };
    checks.push(SC.heldSendsCheck(await logCount("held-sends"), from("held-sends") > daySince),
      SC.cantReadCheck(await logCount("cant-read"), from("cant-read") > daySince));

    // 2. hook wiring (settings read, never written)
    const settingsFile = path.join(home, ".claude", "settings.json");   // no file at all = no hooks yet (a new Mac), not "could not be read"
    const settings = await readJson(settingsFile) || await fs.promises.access(settingsFile).then(() => null, (e) => (e && e.code === "ENOENT" ? {} : null));
    checks.push(SC.hookWiringCheck(settings), SC.listenWiringCheck(settings), SC.agentsWiringCheck(settings));
    // Self-clear's advice hook, only while self-clear is on (config selfClear.on)
    if (d.setupConfig) { const c = SC.clearWiringCheck(settings, require("../lib/selfclear").settings(d.setupConfig()).on); if (c) checks.push(c); }

    // 2–3. the events log's last 24 hours, the lanes' lines only
    let events = [];
    const sids = new Set(lanes.map((l) => l.sessionId).filter(Boolean)), panes = new Set(lanes.flatMap((l) => l.panes || []));
    // The rotated file first: a run right after a rotation would otherwise see minutes, not 24 h (11-21 false fail).
    const eventsSince = start - SC.EVENTS_WINDOW_MS;
    for (const name of ["events.1.jsonl", "events.jsonl"]) {
      let lines = [];
      try { lines = await tailLines(path.join(crHome(home), "events", name), EVENTS_TAIL_BYTES); } catch { /* none */ }
      for (const line of lines) {
        const e = parse(line);
        if (!e || !(Date.parse(e.ts) >= eventsSince)) continue;
        if ((e.session_id && sids.has(e.session_id)) || (e.pane && panes.has(e.pane))) events.push(e);
      }
    }
    const activity = await Promise.all(lanes.map(async (l) => {
      let active = false;
      try { active = !!l.transcriptPath && start - SC.lastTurnAt((await tailLines(l.transcriptPath, ACTIVITY_TAIL_BYTES)).map(parse)) < SC.EVENTS_WINDOW_MS; } catch { /* none */ }
      return { key: l.key, sessionId: l.sessionId, panes: l.panes || [], active };
    }));
    checks.push(SC.hookActivityCheck(events, activity, w));
    checks.push(SC.eventShapeCheck(events, w));

    // 4. transcript shapes, the last 7 days of the files the app tracks or the lanes run now
    const files = [...new Set([...lanes.map((l) => l.transcriptPath), ...d.tracked()].filter(Boolean).map((p) => path.resolve(String(p))))]
      .filter((p) => p.startsWith(projectsDir) && p.endsWith(".jsonl"));
    const scan = SC.newScan(), since = start - SC.TRANSCRIPT_WINDOW_MS;
    let cut = false;
    for (const file of files) {
      if (late()) { cut = true; break; }
      let lines = [];
      try { lines = await tailLines(file, TRANSCRIPT_TAIL_BYTES); } catch { continue; }
      for (let i = 0; i < lines.length; i++) {
        if (i % YIELD_EVERY === YIELD_EVERY - 1) await pause();
        // Rows with no time of their own (permission-mode rows carry none on 2.1.285) are judged by the tail they sit in.
        const o = parse(lines[i]), ts = o ? Date.parse(o.timestamp) : NaN;
        if (o && (ts >= since || !Number.isFinite(ts))) SC.scanRow(scan, o);
      }
      await pause();
    }
    const tchecks = SC.transcriptChecks(scan, SC.eventPeerCounts(events));
    checks.push(...(cut ? tchecks.map((c) => (c.result === "pass" ? c : { ...c, result: "unknown", reason: "ran out of time before every transcript was read" })) : tchecks));

    // 5. session status files
    checks.push(SC.sessionStatusCheck(sessions.filter(Boolean).map((s) => s.status), w));
    // 6. folder access: the stored answer of the user's last click (never a read here)
    if (d.folderAccess) checks.push(SC.folderAccessCheck(d.folderAccess()));
    // 7. start-read meter: the stored starts (main.js), numbers only
    if (d.startReads) checks.push(SC.startReadCheck(d.startReads(), start, w));
    // 8. setup steps an update added, not yet done or answered (config keys only)
    if (d.setupConfig) { const c = SC.setupStepsCheck(d.setupConfig()); if (c) checks.push(c); }
    // 9. start-file caps: each capped file's length now against the cap its project's agent agreed (config startCaps)
    //    A file newly over its cap waits out CAPS_WAIT_MS before it is a card (lib capsHold; the tick runs again then).
    if (d.setupConfig) {
      const c = SC.startCapsCheck(d.setupConfig(), d.fileChars || fileChars);
      if (c) {
        const was = d.store.get(CAPS_SINCE), h = SC.capsHold(c, was, start);
        if (h.since !== (Number.isFinite(was) ? was : null)) d.store.set(CAPS_SINCE, h.since);
        checks.push(h.check);
      }
    }
    // 10. Tailscale, where the phone door is set up (one read of its status; never changed here)
    if (d.tailnet) { const c = SC.tailnetCheck(await d.tailnet().catch(() => null)); if (c) checks.push(c); }

    // 10b. the phone's direct switch, set and ignored (the reason main.js read at start; no row otherwise)
    if (d.phoneDirect) { const c = SC.phoneDirectCheck(d.phoneDirect()); if (c) checks.push(c); }

    // 10c. a model no one here has reviewed (config keys and the lanes' resolved models; no read of its own)
    if (d.setupConfig && d.models) { const c = SC.modelReviewCheck(d.setupConfig(), d.models()); if (c) checks.push(c); }

    // 11. the command-line tools Homebrew installed (two reads of Homebrew, nothing fetched, nothing installed)
    if (d.tools) { const c = SC.toolsCheck(await d.tools().catch(() => null)); if (c) checks.push(c); }

    const sum = SC.summarize(checks);
    const result = { runId: start, at: start, atCentral: centralText(start), trigger, version, codeId, ...(d.appVersion ? { appVersion: d.appVersion } : {}), ms: now() - start, ...sum, checks };
    d.store.set("selfcheck", result);
    log(`${trigger} run: ${sum.passed} pass, ${sum.failed} fail, ${sum.unknown} unknown` + (sum.failed ? " (" + checks.filter((c) => c.result === "fail").map((c) => c.id).join(", ") + ")" : ""));
    return result;
  }

  // One run at a time: a second ask while one runs gets that run's result.
  function run(trigger = "manual") {
    if (inflight) return inflight;
    // The Claude Code signals check rides along on the Monday run and the user's click (its own version trigger is hourly).
    if (d.signals && (trigger === "weekly" || trigger === "manual")) d.signals.run(trigger);
    inflight = doRun(trigger)
      .catch((e) => { log("run failed: " + (e && e.name ? e.name : "error")); return d.store.get("selfcheck") || null; })
      .finally(() => { inflight = null; d.onChange(); });
    d.onChange();
    return inflight;
  }

  // Once after launch: only when the installed version is not the one last checked, other self-check code made it, or
  // another version of the app did (deps.appVersion: an update's fix can live in any file, and a card it cleared must
  // not sit until Monday; a report 2026-12-14).
  async function launch() {
    const last = d.store.get("selfcheck");
    const v = await installedVersion();
    if (!last || last.version !== v || last.codeId !== codeId || (d.appVersion && last.appVersion !== d.appVersion)) await run("launch");
  }

  // A lane's recheck (SPEC "Self-check" § Recheck from a lane): touching ~/.control-room/selfcheck-recheck after a fix
  // runs the check at the next tick, so a fixed card clears without his click. Only the file's time is read.
  const recheckFile = path.join(crHome(home), SC.RECHECK_FILE);
  function recheckAsked() {
    let t = 0;
    try { t = fs.statSync(recheckFile).mtimeMs; } catch { return false; }
    const last = d.store.get("selfcheck");
    return !inflight && t > ((last && last.at) || 0);
  }

  // A start file was over its cap and its wait is up (lib capsHold): measure again; still over → the card.
  function capsAsked() {
    const last = d.store.get("selfcheck");
    return !inflight && SC.capsRecheckDue(d.store.get(CAPS_SINCE), (last && last.at) || 0, now());
  }

  // A lane now runs a model no one reviewed, and the last run did not say so (an update moved an alias, or a pick): run
  // now, so the card shows within a minute, not next Monday. Config and lanes' models only, no file read.
  function modelAsked() {
    if (inflight || !d.setupConfig || !d.models) return false;
    const c = SC.modelReviewCheck(d.setupConfig(), d.models());
    if (!c || c.result !== "fail") return false;
    const last = d.store.get("selfcheck"), was = last && (last.checks || []).find((x) => x && x.id === "model-review");
    return !was || was.result !== "fail" || was.reason !== c.reason;
  }

  // The weekly run, due-based (a timer of a week would drift over sleep).
  function tick() {
    if (recheckAsked() || capsAsked()) { run("recheck"); return true; }
    if (modelAsked()) { run("model"); return true; }
    if (now() < due) return false;
    due = SC.nextRun(now());
    run("weekly");
    return true;
  }

  return {
    run, launch, tick,
    get due() { return due; },
    start() {
      timers.push(setTimeout(() => { launch().catch(() => {}); }, LAUNCH_DELAY_MS));
      timers.push(setInterval(tick, TICK_MS));
    },
    stop() { for (const t of timers) { clearTimeout(t); clearInterval(t); } timers = []; },
    // The snapshot's part: the banner's numbers only (the details come from details()).
    view() {
      const r = d.store.get("selfcheck") || null;
      const v = r ? { runId: r.runId, at: r.at, version: r.version || null, failed: r.failed || 0, setup: r.setup || 0,
          folders: (r.checks || []).some((c) => c.id === "folders" && c.result === "fail"), dismissed: d.store.get("selfcheckDismissed") === r.runId }
        : { runId: null, at: null, version: null, failed: 0, setup: 0, dismissed: false };
      const sig = d.signals ? d.signals.check() : null;
      return { ...v, running: !!inflight, notice: SC.noticeText(v), signalsFailed: !!(sig && sig.result === "fail") };
    },
    details() {
      const sig = d.signals && d.signals.result ? d.signals.result() : null;
      return { running: !!inflight, result: d.store.get("selfcheck") || null, due,
        signals: d.signals ? d.signals.check() : null, signalsRunning: !!(d.signals && d.signals.running), signalsAt: sig && Number.isFinite(sig.at) ? sig.at : null,
        keeper: d.keeper ? d.keeper() || null : null };
    },
    // "Mark reviewed" on the held-sends / cant-read card: that id's time → now in reviewed-through.json (other ids kept,
    // 0600, written whole then renamed), then a run so the card clears. → { ok } | { ok: false, error }.
    async markReviewed(id) {
      if (!Object.prototype.hasOwnProperty.call(SC.REVIEWABLE, id)) return { ok: false, error: "That check can't be marked reviewed." };
      const file = path.join(crHome(home), SC.REVIEWED_FILE);
      const cur = (await readJson(file)) || {};
      const next = {};
      for (const k of Object.keys(SC.REVIEWABLE)) if (typeof cur[k] === "string") next[k] = cur[k];
      next[id] = new Date(now()).toISOString();
      try {
        await fs.promises.mkdir(path.dirname(file), { recursive: true });
        const tmp = `${file}.${process.pid}.tmp`;
        await fs.promises.writeFile(tmp, JSON.stringify(next, null, 2) + "\n", { mode: 0o600 });
        await fs.promises.rename(tmp, file);
      } catch (e) { return { ok: false, error: `Couldn't save it (${(e && e.code) || "error"}).` }; }
      run("manual");
      return { ok: true };
    },
    // "Send to <keeper>" on a failing card: the stored failing check (or the signals check) by id → { key, text } |
    // { cleared: true } | { error }. A self-check card is measured again first (field report 2026-12-12: a card read
    // the day before sent a fix already made), so a fixed problem clears instead of going out; the signals check keeps
    // its own run (3 minutes; Settings freshens it).
    async keeperAsk(id) {
      const key = d.keeper ? d.keeper() : null;
      if (!key) return { error: "No keeper is set." };
      if (id !== "signals") {
        await run("recheck");
        const now = d.store.get("selfcheck");
        if (!((now && now.checks) || []).some((x) => x && x.id === id && x.result === "fail")) return { cleared: true };
      }
      const r = d.store.get("selfcheck"), sig = d.signals ? d.signals.check() : null;
      const c = [...((r && r.checks) || []), ...(sig ? [sig] : [])].find((x) => x && x.id === id && x.result === "fail");
      if (!c) return { error: "That problem is no longer failing." };
      return { key, text: V.keeperAsk(c, r && r.version, d.words ? d.words() : null) };
    },
    // Settings › Self-check opened (state-api selfCheckDetails): a stale signals result runs first (signalcheck.js
    // freshen), so the panel opens on "Checking…" instead of a fail from older code. Robots read details() only.
    open() {
      const r = d.store.get("selfcheck");
      if (d.signals && d.signals.freshen) d.signals.freshen(r && r.version);
      return this.details();
    },
    // Hides the banner for this run only (both doors); the next run with a fail shows it again.
    dismiss(runId) {
      const r = d.store.get("selfcheck");
      if (!r || r.runId !== runId) return false;
      d.store.set("selfcheckDismissed", runId);
      d.onChange();
      return true;
    },
  };
}

module.exports = { createSelfCheck, claudeVersion, newestVersion, chosenChannel, toolsNow, LAUNCH_DELAY_MS };
