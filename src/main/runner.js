"use strict";
const { crHome } = require("../lib/home"); // the app's home folder (lib/home.js)
// Run and Copy: runs a command the user approved in the Run confirm, in the app's OWN tmux session `crrun`
// (never `cc`), one window per run named run-<id>, started in the lane's folder. The command text is
// written to ~/.control-room/runs/<id>.sh (0600, dir 0700) and never put into a tmux, shell or osascript
// argument: the window runs a fixed wrapper that gets only file paths. The wrapper waits until the log
// pipe is on, runs the file with the user's login shell (zsh -l, so zsh syntax: bash-only `read -p` fails, as
// it would pasted into the user's Terminal), appends the exit code to <id>.exit, then stays open as an
// interactive shell. The command's output goes to <id>.log (tmux pipe-pane, stopped once it ends). Runs outlive the app;
// on launch the records (<id>.json) are read back. Nothing here runs anything on its own: start() is
// called only by the cr:run-start handler (run-actions.js) with a command the confirm modal showed.
// Cleanup (maintain(), on launch and every minute): a finished run's window is killed 15 minutes after it ended, or
// after a tmux client last looked at it (list-clients), never while its command runs; files of runs past the newest
// 10 per lane or older than 14 days are deleted once finished. The record keeps those times, so a relaunch resumes.
// Reply types one line + Enter into a running run's window (send-keys -l), only from the handler behind the user's tap.
// Every tmux call goes to the app's OWN server (`tmux -L crrun`), never the default server that holds `cc`:
// if that server were down, starting it here would put it in the app's process tree, and a force-quit
// of the app would kill every lane.

const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");
const { execFile } = require("child_process");
const { parseSteps, stepMark, MAX_STEPS, secretLine, plainOk, lastLine } = require("../lib/runcard");
const { literalKeys } = require("../lib/prompt");

const RUN_SESSION = "crrun";
const RUN_SOCKET = "crrun"; // tmux -L: the app's own tmux server
const ID_RE = /^[a-z0-9]{8,24}$/;
const MAX_COMMAND = 100000;
const SHELL = "/bin/zsh";
const OUTPUT_LINES = 1000;
const KEEP_PER_KEY = 10;
const KEEP_MS = 14 * 24 * 60 * 60 * 1000;
const CLEANUP_MS = 15 * 60 * 1000;
const WAIT_MS = 2 * 60 * 1000;
const MAX_REPLY = 200;
const SCRUB_MS = 250; // how often a run's log is checked for a hidden answer that was printed back
const SCRUB_TAIL_MS = 1000; // and for how long after its end (the log pipe may still be writing)
const MIN_MASK = 4; // a shorter answer ("y", "no") is not masked: it would blank ordinary output

// The window's only program. $1 the command file, $2 the exit file, $3 the go flag (log pipe ready), $4 the lane's pane
// on the cc server ("" when unknown). The command runs as if in the lane's pane: TMUX_PANE is the lane's and TMUX is
// unset, so tmux means the default server (cc). Never the crrun window's own TMUX_PANE: its %1 is lane B's id on cc
// (2026-11-06 2:22 PM CST: a lane's `lane-compact.mjs --self` run from its chat read %1 and was refused).
// $5 the lane's Claude session id ("" when unknown): the command is that lane's, as a `!` run in its window is, so a
// browser the lane holds lets it in (2026-11-13 10:55 PM CST: E's line, run from its chat, was refused "port 9333 is
// held by someone else": with no id it read as the user's terminal). Never an id inherited from whatever started tmux.
// $6 the lane's launch markers ("" when none): "NAME=value" words from the lane watchdog's manifest row env, only the
// names in config `launchMarks` (laneMarks). $7 those names, unset first so none is inherited from whatever started tmux.
// A project's hooks may name an agent by such a marker, not its session id, so without it a Run in that agent's chat
// was nobody (ruled 2026-11-20: a lend from a lane session refused).
// $8 the hand-run pipe ("" when none; handrun.js): opened as fd 3 for the command, `$8.open` touched so the app closes
// its ends; closed again once the command ends. Only a pipe: anything else there is ignored, and the run has no fd 3.
// trap: Stop's C-c ends the command, not this wrapper, so the exit code is still written.
// After the command the window only SHOWS its output: `cat > /dev/null` swallows anything typed there. It never
// ends in an interactive shell, which would run a Reply line still queued in the terminal as a command nobody
// confirmed (security review 2026-11-05: `sleep 60` + Reply "curl x | sh" ran at the exit).
const WRAPPER = [
  "trap : INT",
  'i=0; while [ ! -e "$3" ] && [ $i -lt 60 ]; do sleep 0.05; i=$((i+1)); done',
  'unset TMUX TMUX_PANE; [ -n "$4" ] && export TMUX_PANE="$4"',
  'unset CLAUDE_CODE_SESSION_ID; [ -n "$5" ] && export CLAUDE_CODE_SESSION_ID="$5"',
  '[ -n "$7" ] && unset ${=7}; [ -n "$6" ] && export ${=6}',
  'exec 3<&-; [ -n "$8" ] && [ -p "$8" ] && exec 3<"$8" && : > "$8.open"',
  `${SHELL} -l "$1"`,
  'echo $? >> "$2"',
  "exec 3<&-",
  "stty -echo 2>/dev/null",
  "exec cat > /dev/null",
].join("\n");

const shq = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";
const validId = (id) => typeof id === "string" && ID_RE.test(id);
const target = (id) => `=${RUN_SESSION}:=run-${id}`;
const newId = (now = Date.now()) => now.toString(36) + Math.random().toString(36).slice(2, 8).padEnd(6, "0");

function files(dir, id) {
  if (!validId(id)) throw new Error("Bad run id.");
  const f = (ext) => path.join(dir, `${id}.${ext}`);
  return { sh: f("sh"), exit: f("exit"), log: f("log"), go: f("go"), json: f("json"), steps: f("steps"), hand: f("hand") };
}

// "Run all": the commands of one reply, in order, in ONE window, stopping at the first failure. Each command's text sits
// in a quoted here-doc (never parsed by this script; its end word carries a random tag no command contains) and runs
// in its own shell with the terminal as its input, so a prompt still reaches Reply / Open in Terminal. Before each
// command a "── i of n ──" line splits the output (lib/runcard.js splitOutput); after it, "i exit" goes to the steps
// file. A failure exits with that code, so the later commands never start (Skipped).
function batchScript(steps, stepsFile, shell = SHELL) {
  let tag;
  do tag = "CR_STEP_" + crypto.randomBytes(6).toString("hex"); while (steps.some((c) => c.includes(tag)));
  const n = steps.length, lines = [];
  steps.forEach((c, i) => {
    lines.push(`printf '\\n%s\\n' ${shq(stepMark(i + 1, n))}`, `__cr_cmd=$(cat <<'${tag}'`, c.replace(/\s+$/, ""), tag, ")",
      `${shell} -c "$__cr_cmd"; __cr_c=$?`, `echo "${i + 1} $__cr_c" >> ${shq(stepsFile)}`, `[ $__cr_c -eq 0 ] || exit $__cr_c`);
  });
  return lines.join("\n") + "\nexit 0";
}

// The tmux argv that opens a run's window. The command text is not in it: only paths and the run id.
// tmux expands #{} formats in -c, so a # in the folder is doubled.
const validPane = (p) => typeof p === "string" && /^%\d+$/.test(p);
const validSession = (s) => typeof s === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(s);
// names: config launchMarks (env names; config.js checks them). Only those names, each value a plain word.
const MARK_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const markNames = (names) => (Array.isArray(names) ? names.filter((k) => typeof k === "string" && MARK_NAME.test(k)) : []);
const laneMarks = (env, names) => (env && typeof env === "object" ? markNames(names).filter((k) => typeof env[k] === "string" && /^[\w.-]{1,40}$/.test(env[k]))
  .map((k) => `${k}=${env[k]}`).join(" ") : "");
function windowArgs({ id, cwd, dir, create, pane = null, session = null, env = null, marks = [], hand = false }) {
  const p = files(dir, id);
  const where = create ? ["new-session", "-d", "-s", RUN_SESSION, "-x", "200", "-y", "50"] : ["new-window", "-d", "-t", `=${RUN_SESSION}:`];
  return [...where, "-n", `run-${id}`, "-c", String(cwd).replace(/#/g, "##"), "--", SHELL, "-l", "-c", WRAPPER, `crrun-${id}`, p.sh, p.exit, p.go, validPane(pane) ? pane : "", validSession(session) ? session : "", laneMarks(env, marks), markNames(marks).join(" "), hand ? p.hand : ""];
}

// tmux pipe-pane runs its argument through sh: only our own log path, quoted.
const pipeArgs = (id, dir) => ["pipe-pane", "-o", "-t", target(id), `cat >> ${shq(files(dir, id).log)}`];

// Terminal.app attached to the run's window (the user's click only; Terminal takes focus).
function terminalScript(id, tmuxBin) {
  if (!validId(id)) throw new Error("Bad run id.");
  if (!/^[\w ./-]+$/.test(tmuxBin)) throw new Error("Bad tmux path.");
  const bin = tmuxBin.includes(" ") ? `'${tmuxBin}'` : tmuxBin; // the tmux inside the app: "Control Room.app"
  return ["-e", 'tell application "Terminal"', "-e", `do script "exec ${bin} -L ${RUN_SOCKET} attach-session -t '${target(id)}'"`, "-e", "activate", "-e", "end tell"];
}

// Terminal.app showing a LANE's window, for a prompt Switchboard can't read (the field report of 2026-12-08: an
// AskUserQuestion dialog sat unanswered). A grouped session of its own (new-session -t), so the window it selects is
// never the current window of any other view of the lanes' session; it goes when Terminal closes (destroy-unattached).
// The user's click only. Lanes run on tmux's default server: no -L.
function laneTerminalScript(session, key, tmuxBin) {
  if (!/^[\w. -]{1,60}$/.test(String(session))) throw new Error("Bad session name."); // a space is safe: the name sits in single quotes
  if (!/^[\w.-]{1,40}$/.test(String(key))) throw new Error("Bad lane name.");
  if (!/^[\w ./-]+$/.test(tmuxBin)) throw new Error("Bad tmux path.");
  const bin = tmuxBin.includes(" ") ? `'${tmuxBin}'` : tmuxBin;
  return ["-e", 'tell application "Terminal"', "-e",
    `do script "exec ${bin} new-session -t '=${session}' \\\\; select-window -t ':=${key}' \\\\; set-option destroy-unattached on"`,
    "-e", "activate", "-e", "end tell"];
}

// Reuse a Terminal already showing that lane (SPEC "Menu bar icon" › Agents): tmux's clients, one per line as
// LANE_CLIENTS_FMT prints them, → the tty of one whose session is the lanes' session or one grouped with it and whose
// current window is that lane's, else null.
const LANE_CLIENTS_FMT = "#{client_tty}\t#{session_name}\t#{session_group}\t#{window_name}";
function laneClientTty(out, session, key) {
  for (const line of String(out || "").split("\n")) {
    const [tty, name, group, win] = line.split("\t");
    if (/^\/dev\/ttys\d{1,4}$/.test(tty || "") && (name === session || group === session) && win === key) return tty;
  }
  return null;
}
// Brings the Terminal tab on that tty to the front; prints "found", or "none" when no Terminal tab has it (another app's).
function focusTtyScript(tty) {
  if (!/^\/dev\/ttys\d{1,4}$/.test(String(tty))) throw new Error("Bad tty.");
  return ["-e", 'tell application "Terminal"', "-e", "repeat with w in windows", "-e", "repeat with t in tabs of w",
    "-e", `if tty of t is "${tty}" then`, "-e", "set selected of t to true", "-e", "set index of w to 1", "-e", "activate",
    "-e", 'return "found"', "-e", "end if", "-e", "end repeat", "-e", "end repeat", "-e", 'return "none"', "-e", "end tell"];
}

// A saved record, or null when anything is off. endedAt / seenAttachedAt (cleanup's clock) only when saved.
function parseRecord(text) {
  let r;
  try { r = JSON.parse(text); } catch { return null; }
  if (!r || typeof r !== "object" || !validId(r.id) || typeof r.key !== "string" || !r.key || r.key.length > 40) return null;
  if (typeof r.cwd !== "string" || !path.isAbsolute(r.cwd) || !Number.isFinite(r.startedAt)) return null;
  const out = { id: r.id, key: r.key, lane: typeof r.lane === "string" ? r.lane : r.key, cwd: r.cwd, startedAt: r.startedAt,
    head: typeof r.head === "string" ? r.head.slice(0, 300) : "" };
  if (Array.isArray(r.steps) && r.steps.length >= 2 && r.steps.length <= MAX_STEPS && r.steps.every((c) => typeof c === "string")) out.steps = r.steps;
  for (const k of ["endedAt", "seenAttachedAt", "answerAt"]) if (Number.isFinite(r[k])) out[k] = r[k];
  if (r.leaked === true) out.leaked = true;
  return out;
}
const RECORD_KEYS = ["id", "key", "lane", "cwd", "startedAt", "head", "steps", "endedAt", "seenAttachedAt", "answerAt", "leaked"];
const recordJson = (rec) => JSON.stringify(Object.fromEntries(RECORD_KEYS.filter((k) => rec[k] !== undefined).map((k) => [k, rec[k]])));

// waiting: a running command with no new output (the log file untouched) for 2 minutes. Drawn nowhere (runcard.js, 12-08):
// nothing ever stops a run for it.
const waitingForInput = (r, now) => !!r && r.status === "running" && Number.isFinite(r.lastOutputAt) && now - r.lastOutputAt >= WAIT_MS;

// Kill a run's window now? Only a finished run (its exit code written) whose window is still open, no tmux client
// looking at it, and 15 minutes past both its end and the last time a client was seen on it. Never while running.
function cleanupDue(r, now) {
  if (!r || r.status !== "done" || !r.window || r.attached || !Number.isFinite(r.endedAt)) return false;
  return now - Math.max(r.endedAt, Number.isFinite(r.seenAttachedAt) ? r.seenAttachedAt : 0) >= CLEANUP_MS;
}

// Which runs' files to delete: beyond the newest 10 of their lane, or ended (else started) over 14 days ago; only
// finished ones (not running, window gone). runs: [{ id, key, startedAt, endedAt?, status, window }].
function pruneSelect(runs, now, keep = KEEP_PER_KEY, maxAge = KEEP_MS) {
  const byKey = new Map();
  for (const r of runs) { if (!byKey.has(r.key)) byKey.set(r.key, []); byKey.get(r.key).push(r); }
  const out = [];
  for (const list of byKey.values()) {
    list.sort((a, b) => b.startedAt - a.startedAt).forEach((r, i) => {
      const finished = r.status !== "running" && !r.window;
      const old = now - (Number.isFinite(r.endedAt) ? r.endedAt : r.startedAt) > maxAge;
      if (finished && (i >= keep || old)) out.push(r.id);
    });
  }
  return out;
}

// The tmux calls for Reply: the line typed literally (prompt.js literalKeys), then Enter, into that
// run's window on the crrun server only. One line, at most 200 characters, no control characters; empty = Enter alone.
function replyArgs(id, text) {
  if (!validId(id)) throw new Error("Bad run id.");
  const s = typeof text === "string" ? text : "";
  if (typeof text !== "string" || s.length > MAX_REPLY) throw new Error(`A reply is one line of at most ${MAX_REPLY} characters.`);
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f\x7f-\x9f]/.test(s)) throw new Error("A reply is one line of plain text.");
  return [...literalKeys(target(id), s), ["send-keys", "-t", target(id), "Enter"]];
}

// A secret prompt ("Password:", "Enter passphrase for key ...:", "PIN:"): the pane's last non-blank line asks for one.
// Only a hint that decides the Reply box is masked; the real gate is echoOff (below), checked again at send time.
const secretPrompt = secretLine; // lib/runcard.js: the card reads the same rule
// With echo already off, any prompt-shaped last line (ends `:` or `?`) is a hidden ask: a near-miss wording ("Enter WireGuard
// key:") must still get the masked box, never the plain one that shows what he types (a keeper report 2026-12-19).
const hiddenPrompt = (text) => secretPrompt(text) || /[:?]\s*$/.test(String(text ?? "").split("\n").filter((l) => l.trim()).pop() || "");
// `stty -a` of a terminal: is its ECHO flag off (what sudo, ssh and `read -s` do while they ask)? null when it cannot be told.
const echoOff = (stty) => { const t = String(stty ?? ""); return /(^|\s)-?echo(\s|$)/.test(t) ? /(^|\s)-echo(\s|$)/.test(t) : null; };

// Did the program print anything since a hidden answer (raw log text)? Not the stars it shows per key and their erasing,
// a blank line, or a color code: after those the same prompt can stand there again though it was answered.
const printedAnew = (raw) => {
  // eslint-disable-next-line no-control-regex
  const t = stripAnsi(String(raw ?? "").replace(/\x1b(\[[0-9;?]*[ -/]*)?$/, "")).replace(/[\x00-\x20\x7f*\u2022\u25cf\ufffd]/g, "");
  return t !== "";
};

// The exit file's last number, or null while the command runs.
function parseExit(text) {
  const m = String(text ?? "").trim().split("\n").pop().trim().match(/^(\d{1,3})$/);
  return m ? Number(m[1]) : null;
}

const firstLine = (s) => (String(s).split("\n").find((l) => l.trim()) || "").trim();
// eslint-disable-next-line no-control-regex
const stripAnsi = (s) => String(s).replace(/\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(\x07|\x1b\\)|\x1b[@-_]/g, "").replace(/\r(?!\n)/g, "\n").replace(/\r/g, "");
const trimLines = (s) => String(s).split("\n").map((l) => l.replace(/\s+$/, "")).join("\n").replace(/\n+$/, "");

const defaultStty = (tty) => new Promise((res, rej) => execFile("/bin/stty", ["-f", tty, "-a"], { timeout: 3000 }, (err, out) => (err ? rej(err) : res(out))));

class Runner {
  // run(args) → Promise<stdout> runs tmux; dir: where the run files live.
  // marks: config launchMarks, the env names a run carries over from its lane's launch (WRAPPER's $6/$7).
  // handRun: handrun.js, so a run started with `hand` (the user's Run click) carries its one-time token on fd 3.
  constructor({ run, dir = path.join(crHome(os.homedir()), "runs"), now = Date.now, stty = defaultStty, marks = [], handRun = null }) {
    this.marks = markNames(marks);
    this.handRun = handRun;
    this.run = (args) => run(["-L", RUN_SOCKET, ...args]); // never the default server
    this.stty = stty; // (tty path) -> Promise<`stty -a` text>
    this.dir = dir;
    this.now = now;
    this.runs = new Map(); // id -> record + { endedAt? }
    this.hiddenAsk = new Map(); // run id → the last line it asked hidden (memory only; a prompt, never an answer)
    // run id → { words: [Buffer], from: log offset checked so far, endedAt? }: the hidden answers typed into a run, in memory
    // only and only until just after it ends, so one the program prints back is starred out of the log and the window's text.
    this.typed = new Map();
    this.scrubTimer = null;
    this.chain = Promise.resolve(); // starts one at a time (two could both create the session)
  }

  ensureDir() {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    fs.chmodSync(this.dir, 0o700);
  }

  // Records from earlier launches; a run whose window is gone still shows its log and exit code.
  load() {
    let names = [];
    try { names = fs.readdirSync(this.dir).filter((n) => n.endsWith(".json")); } catch { return; }
    for (const n of names) {
      let r = null;
      try { r = parseRecord(fs.readFileSync(path.join(this.dir, n), "utf8")); } catch { r = null; }
      if (r && !this.runs.has(r.id)) this.runs.set(r.id, r);
    }
  }

  async sessionExists() {
    try { await this.run(["has-session", "-t", `=${RUN_SESSION}`]); return true; } catch { return false; }
  }

  // Window names a client is looking at (each client's current window in crrun), or null when that can't be read.
  async clients() {
    try {
      const out = await this.run(["list-clients", "-F", "#{session_name}\t#{window_name}"]);
      return new Set(out.split("\n").map((l) => l.split("\t")).filter((p) => p[0] === RUN_SESSION && p[1]).map((p) => p[1]));
    } catch (e) {
      return /no server running|error connecting/i.test(String(e && e.message)) ? new Set() : null;
    }
  }

  async windows() {
    // null = could not tell (a slow or busy tmux): never read as "no windows", which would mark running runs gone.
    try { return new Set((await this.run(["list-windows", "-t", `=${RUN_SESSION}`, "-F", "#{window_name}"])).split("\n").filter(Boolean)); }
    catch (e) { return /no server running|error connecting|can't find session|session not found/i.test(String(e && e.message)) ? new Set() : null; }
  }

  // steps (Run all): 2+ commands run in order in one window, stopping at the first failure; else command.
  // pane: the lane's tmux pane on cc (the wrapper's $4). session: the lane's Claude session id (its $5). env: the lane's
  // launch env (its $6, laneMarks). hand: the user's own Run click (run-actions.js), so the run gets a hand-run token.
  start({ key, lane, cwd, command, steps, pane, session, env, hand }) {
    const p = this.chain.then(() => this.startNow({ key, lane, cwd, command, steps, pane, session, env, hand }));
    this.chain = p.catch(() => {});
    return p;
  }

  async startNow({ key, lane, cwd, command, steps, pane, session, env, hand }) {
    const batch = Array.isArray(steps) ? steps.map((c) => String(c ?? "").replace(/\s+$/, "")) : null;
    if (batch && (batch.length < 2 || batch.length > MAX_STEPS || batch.some((c) => !c.trim()))) throw new Error("Nothing to run.");
    const text = batch ? batch.join("\n") : String(command ?? "");
    if (!text.trim()) throw new Error("Nothing to run.");
    if (text.length > MAX_COMMAND) throw new Error("That command is too long.");
    if (typeof cwd !== "string" || !path.isAbsolute(cwd)) throw new Error("No folder to run it in.");
    let st; try { st = fs.statSync(cwd); } catch { st = null; }
    if (!st || !st.isDirectory()) throw new Error("Its folder does not exist: " + cwd);
    this.ensureDir();
    const id = newId(this.now()), p = files(this.dir, id);
    const rec = { id, key: String(key), lane: String(lane || key), cwd, startedAt: this.now(), head: firstLine(text).slice(0, 300) };
    if (batch) { rec.steps = batch; fs.writeFileSync(p.steps, "", { mode: 0o600, flag: "wx" }); }
    fs.writeFileSync(p.sh, (batch ? batchScript(batch, p.steps) : text.replace(/\s+$/, "")) + "\n", { mode: 0o600, flag: "wx" });
    fs.writeFileSync(p.log, "", { mode: 0o600, flag: "wx" });
    fs.writeFileSync(p.exit, "", { mode: 0o600, flag: "wx" }); // the wrapper appends; created here so it is 0600
    fs.writeFileSync(p.json, JSON.stringify(rec), { mode: 0o600, flag: "wx" });
    const create = !(await this.sessionExists());
    // The token's pipe exists before the window does; one that can't be made: the run starts without it (refused by any
    // runner that wants it, as before this existed).
    let offer = null, token = null;
    if (hand === true && this.handRun) {
      token = this.handRun.mint(id);
      try { offer = this.handRun.offer(p.hand, token); } catch { this.handRun.drop(token); token = null; }
    }
    try { await this.run(windowArgs({ id, cwd, dir: this.dir, create, pane, session, env, marks: this.marks, hand: !!offer })); }
    catch (err) { if (offer) { offer.close(); this.handRun.drop(token); } throw err; }
    if (create) { try { await this.run(["set-option", "-t", `=${RUN_SESSION}`, "history-limit", "50000"]); } catch { /* the first window keeps tmux's default */ } }
    // The wrapper starts the command on the go file, or after 3 s without it. A log pipe that fails: the window is
    // killed first, so nothing ran and a retry cannot run it twice; a window that will not die runs, tracked, unlogged.
    try { await this.run(pipeArgs(id, this.dir)); } catch (err) {
      let killed = false;
      try { await this.run(["kill-window", "-t", target(id)]); killed = true; } catch { /* it runs after all, below */ }
      if (killed) { if (offer) { offer.close(); this.handRun.drop(token); } try { fs.unlinkSync(p.json); } catch { /* gone */ } throw new Error("Not started: its output log could not be opened (" + String(err && err.message || err) + ")."); }
    }
    fs.writeFileSync(p.go, "", { mode: 0o600 });
    this.runs.set(id, rec);
    return { ...this.info(rec, new Set([`run-${id}`])), ...(batch ? {} : { command: text.replace(/\s+$/, "") }) };
  }

  exitOf(id) {
    try { return parseExit(fs.readFileSync(files(this.dir, id).exit, "utf8")); } catch { return null; }
  }

  // { id, key, lane, cwd, head, startedAt, status: running | done | gone, exit, window, lastOutputAt, waiting }
  info(rec, wins) {
    // wins null (tmux could not be asked): with no exit code yet the run counts as running, never as gone.
    const exit = this.exitOf(rec.id), window = wins ? wins.has(`run-${rec.id}`) : exit === null;
    const status = exit !== null ? "done" : window ? "running" : "gone";
    this.scrub(rec);
    if (status !== "running" && this.typed.has(rec.id)) this.typed.get(rec.id).endedAt ??= Date.now();
    // Once the command ends the log stops: what the user types in the window afterwards is not logged.
    if (status === "done" && window && !rec.unpiped) { rec.unpiped = true; this.run(["pipe-pane", "-t", target(rec.id)]).catch(() => {}); }
    if (status !== "running" && !rec.endedAt) {
      try { rec.endedAt = Math.round(fs.statSync(files(this.dir, rec.id)[exit !== null ? "exit" : "log"]).mtimeMs); } catch { rec.endedAt = this.now(); }
    }
    let lastOutputAt = rec.startedAt;
    if (status === "running") { try { lastOutputAt = Math.max(rec.startedAt, Math.round(fs.statSync(files(this.dir, rec.id).log).mtimeMs)); } catch { /* no log yet */ } }
    const out = { ...rec, status, exit, window, lastOutputAt };
    if (rec.steps) { try { out.stepExits = parseSteps(fs.readFileSync(files(this.dir, rec.id).steps, "utf8")); } catch { out.stepExits = []; } }
    for (const k of ["unpiped", "answerAt", "leaked"]) delete out[k];
    return { ...out, waiting: waitingForInput(out, this.now()) };
  }

  // The record rewritten (temp file + rename, 0600), so cleanup's times survive a relaunch.
  saveRecord(rec) {
    try {
      const f = files(this.dir, rec.id).json, tmp = f + ".tmp";
      fs.writeFileSync(tmp, recordJson(rec), { mode: 0o600 });
      fs.chmodSync(tmp, 0o600);
      fs.renameSync(tmp, f);
    } catch { /* kept in memory; the next check tries again */ }
  }

  // On launch and every minute (main.js). Never starts tmux: with no crrun server there are no windows to kill.
  async maintain() {
    const wins = await this.windows(), now = this.now();
    if (!wins) return; // tmux did not answer: kill nothing, delete nothing, stamp nothing
    const seen = wins.size ? await this.clients() : new Set();
    const infos = [];
    for (const rec of [...this.runs.values()]) {
      const before = recordJson(rec), info = this.info(rec, wins), name = `run-${rec.id}`;
      const attached = !seen || seen.has(name); // unreadable clients: treat every window as looked at
      if (seen && info.window && attached) rec.seenAttachedAt = now;
      if (cleanupDue({ ...info, seenAttachedAt: rec.seenAttachedAt, attached }, now) && this.exitOf(rec.id) !== null) {
        try { await this.run(["kill-window", "-t", target(rec.id)]); wins.delete(name); } catch { /* already gone */ }
      }
      if (rec.leaked && info.status === "done" && wins.has(name) && await this.closeLeaked(rec)) wins.delete(name);
      if (recordJson(rec) !== before) this.saveRecord(rec);
      infos.push({ ...info, window: wins.has(name) });
    }
    for (const id of pruneSelect(infos, now)) {
      for (const f of Object.values(files(this.dir, id))) { try { fs.unlinkSync(f); } catch { /* not there */ } }
      this.runs.delete(id);
      this.hiddenAsk.delete(id);
      this.typed.delete(id);
    }
  }

  logSize(id) { try { return fs.statSync(files(this.dir, id).log).size; } catch { return 0; } }

  // A hidden answer was sent and the program has printed nothing since (printedAnew): no box, hidden or plain, may take
  // another. `ssh -t` keeps this terminal's echo off for the whole run, and sudo erases its stars, so the prompt stands
  // there again, answered (a keeper report 2026-12-29: a second password was printed into the log). rec.answerAt = the
  // log's size when it was sent; saved with the record, so a relaunch still knows. An unreadable log counts as nothing new.
  spent(rec) {
    if (!Number.isFinite(rec.answerAt)) return false;
    this.scrub(rec); // an answer printed back is stars by now, never "something new"
    try {
      const fd = fs.openSync(files(this.dir, rec.id).log, "r"), buf = Buffer.alloc(1 << 16);
      let n = 0;
      try { n = fs.readSync(fd, buf, 0, buf.length, rec.answerAt); } finally { fs.closeSync(fd); }
      if (!printedAnew(buf.toString("utf8", 0, n))) return true;
    } catch { return true; }
    delete rec.answerAt;
    this.saveRecord(rec);
    return false;
  }

  // Keeps a hidden answer to look for (memory only), from this point of the log on.
  watchFor(rec, text) {
    const word = Buffer.from(text);
    if (text.trim().length < MIN_MASK) return;
    const t = this.typed.get(rec.id) || { words: [], from: this.logSize(rec.id) };
    if (!t.words.some((w) => w.equals(word))) t.words.push(word);
    this.typed.set(rec.id, t);
    if (!this.scrubTimer) { this.scrubTimer = setInterval(() => this.scrubAll(), SCRUB_MS); this.scrubTimer.unref?.(); }
  }

  // Overwrites a hidden answer in the log with as many stars, in place: the log pipe only appends, so it never moves.
  scrub(rec) {
    const t = this.typed.get(rec.id);
    if (!t) return;
    const over = Math.max(...t.words.map((w) => w.length)) - 1;
    let fd = null;
    try {
      const f = files(this.dir, rec.id).log;
      if (fs.statSync(f).size <= t.from) return;
      fd = fs.openSync(f, "r+");
      const buf = Buffer.alloc(1 << 20);
      for (let at = Math.max(0, t.from - over), n; (n = fs.readSync(fd, buf, 0, buf.length, at)) > 0;) {
        const seen = buf.subarray(0, n);
        for (const w of t.words) {
          for (let i = seen.indexOf(w); i >= 0; i = seen.indexOf(w, i + w.length)) {
            fs.writeSync(fd, Buffer.alloc(w.length, "*"), 0, w.length, at + i);
            if (!rec.leaked) { rec.leaked = true; this.saveRecord(rec); }
          }
        }
        t.from = at + n;
        if (n < buf.length) break;
        at += n - over;
      }
    } catch { /* tried again at the next check */ } finally { if (fd !== null) fs.closeSync(fd); }
  }

  async scrubAll() {
    for (const [id, t] of [...this.typed]) {
      const rec = this.runs.get(id);
      if (!rec) { this.typed.delete(id); continue; }
      this.scrub(rec);
      if (this.exitOf(id) !== null) t.endedAt ??= Date.now();
      if (!t.endedAt || Date.now() - t.endedAt < SCRUB_TAIL_MS) continue;
      if (rec.leaked && this.exitOf(id) !== null) await this.closeLeaked(rec);
      this.scrub(rec);
      this.typed.delete(id);
    }
    if (!this.typed.size && this.scrubTimer) { clearInterval(this.scrubTimer); this.scrubTimer = null; }
  }

  // A finished run whose window shows a hidden answer: the window goes now (its log, starred, stays), not in 15 minutes.
  async closeLeaked(rec) {
    try { await this.run(["kill-window", "-t", target(rec.id)]); return true; } catch { return false; }
  }

  // The window's text with every hidden answer typed into the run starred out.
  masked(id, text) {
    for (const w of this.typed.get(id)?.words || []) text = text.split(w.toString()).join("*".repeat(w.length));
    return text;
  }

  // Is this running command asking for a secret right now? The window's terminal has echo off (nothing typed shows) AND its
  // last line reads as a prompt (hiddenPrompt). Never persisted: asked live, each look. false when anything cannot be told.
  async secretOf(id, text) {
    try {
      const tty = (await this.run(["display-message", "-p", "-t", target(id), "#{pane_tty}"])).trim();
      if (!/^\/dev\/tty[\w]+$/.test(tty)) return false;
      if (echoOff(await this.stty(tty)) !== true) return false;
      const t = typeof text === "string" ? text : await this.tail(id);
      if (!hiddenPrompt(t)) return false;
      this.hiddenAsk.set(id, lastLine(t));
      return true;
    } catch { return false; }
  }

  // The last line a run asked HIDDEN is still its last line: `read -s` prints no newline, so after the answer the prompt
  // stands there with echo back on. Never a question again until something new prints (a keeper report 2026-12-29: a
  // plain box came up, and the password typed into it went into the run's log).
  async wasHidden(id, text) {
    if (!this.hiddenAsk.has(id)) return false;
    try { return lastLine(typeof text === "string" ? text : await this.tail(id)) === this.hiddenAsk.get(id); } catch { return true; }
  }
  tail(id) { return this.run(["capture-pane", "-p", "-J", "-t", target(id), "-S", "-5"]); }

  // The run as the card reads it, plus `secret` (and `waiting`, so the card opens like any other wait) while it asks for one.
  async withSecret(info, text) {
    if (info.status !== "running" || !info.window) return info;
    if (this.spent(this.get(info.id))) return { ...info, answered: true };
    const secret = await this.secretOf(info.id, text);
    if (secret) return { ...info, secret: true, waiting: true };
    return (await this.wasHidden(info.id, text)) ? { ...info, answered: true } : info;
  }

  async list(key) {
    const wins = await this.windows();
    const rows = [...this.runs.values()].filter((r) => r.key === key).sort((a, b) => b.startedAt - a.startedAt).slice(0, KEEP_PER_KEY);
    return Promise.all(rows.map(async (r) => ({ ...(await this.withSecret(this.info(r, wins))), ...this.commandOf(r) })));
  }

  // A single run's exact command text (its .sh), so a chat code block can find its own runs (lib/runcard.js blockRuns).
  // A Run all keeps its commands in steps.
  commandOf(rec) {
    if (rec.steps) return {};
    try { return { command: fs.readFileSync(files(this.dir, rec.id).sh, "utf8").replace(/\s+$/, "") }; } catch { return {}; }
  }

  get(id) {
    if (!validId(id) || !this.runs.has(id)) throw new Error("Unknown run.");
    return this.runs.get(id);
  }

  // The run's latest output: the window's scrollback while it exists (ANSI already dropped by tmux), else
  // the end of its log file.
  async output(id, lines = OUTPUT_LINES) {
    const rec = this.get(id), wins = await this.windows(), info = this.info(rec, wins);
    let text = "";
    const fromLog = !info.window || (rec.leaked && !this.typed.has(id)); // the window shows an answer no longer known here (a relaunch)
    if (!fromLog) {
      try { text = this.masked(id, await this.run(["capture-pane", "-p", "-J", "-t", target(id), "-S", `-${lines}`])); } catch { text = ""; }
    } else {
      try {
        const f = files(this.dir, id).log, size = fs.statSync(f).size, fd = fs.openSync(f, "r");
        const n = Math.min(size, 1 << 20), buf = Buffer.alloc(n);
        try { fs.readSync(fd, buf, 0, n, size - n); } finally { fs.closeSync(fd); }
        text = stripAnsi(buf.toString("utf8"));
      } catch { text = ""; }
    }
    const all = trimLines(text).split("\n");
    let command = "";
    try { command = fs.readFileSync(files(this.dir, id).sh, "utf8").replace(/\n$/, ""); } catch { command = rec.head; }
    return { ...(await this.withSecret(info, fromLog ? undefined : text)), command, text: all.slice(-lines).join("\n") };
  }

  // Stop: C-c into that window, only while its command runs.
  async stop(id) {
    const rec = this.get(id), info = this.info(rec, await this.windows());
    if (info.status !== "running") throw new Error("It is not running.");
    await this.run(["send-keys", "-t", target(id), "C-c"]);
    return {};
  }

  // Reply: one typed line + Enter into that window, only while its command runs (never a cc pane: -L crrun, =crrun:).
  // secret: true only from the masked box. Typed only while the window's echo is off right now, so the secret is never
  // shown in the pane, never reaches the log pipe or a capture, and is never kept here (nothing logs a reply's text).
  async reply(id, text, secret = false) {
    const args = replyArgs(id, text), rec = this.get(id), info = this.info(rec, await this.windows());
    if (info.status !== "running") throw new Error("It is not running.");
    if (secret === true && !(await this.secretOf(id))) throw new Error("That prompt is not asking for a hidden answer any more, so nothing was typed.");
    // The plain box types with echo on: what it types shows in the window and lands in the log. Refused here too, whatever
    // the page drew (an older phone page or linked Mac).
    if (secret !== true && text !== "") {
      const t = await this.tail(id).catch(() => "");
      if (!plainOk(t) || (await this.wasHidden(id, t))) throw new Error("That line asks for a secret and what you type would show, so nothing was typed.");
    }
    if (text !== "" || secret === true) {
      // No await between this check and answerAt: two doors answering at once type once.
      if (this.spent(rec)) throw new Error("That prompt was already answered, so nothing was typed. If it is still waiting, use Open in Terminal.");
      if (secret === true) { rec.answerAt = this.logSize(id); this.saveRecord(rec); this.watchFor(rec, text); }
    }
    try { for (const a of args) await this.run(a); }
    catch (e) { if (secret === true) { delete rec.answerAt; this.saveRecord(rec); } throw e; }
    return {};
  }
}

module.exports = { Runner, WRAPPER, batchScript, windowArgs, laneMarks, pipeArgs, terminalScript, laneTerminalScript, LANE_CLIENTS_FMT, laneClientTty, focusTtyScript, parseRecord, parseExit, files, validId, target, stripAnsi, shq,
  waitingForInput, secretPrompt, hiddenPrompt, printedAnew, echoOff, cleanupDue, pruneSelect, replyArgs, WAIT_MS, KEEP_MS, MAX_REPLY };
