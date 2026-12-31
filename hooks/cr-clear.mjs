#!/usr/bin/env node
// cr-clear: an agent clears itself (SPEC "Self-clear"; rules: src/lib/selfclear.js, the agent's words: src/keeper/self-clear.md).
//
//   cr-clear.mjs --self "$TMUX_PANE" [--yes | --flush-end | --flush-mid]
//
// Run by the agent in the FOREGROUND as its turn's last act: it checks what the agent can still fix (a note written in
// this session, line 1 CURRENT TASK:, the loop guard) and prints REFUSED <why> (exit 65), or detaches and prints
// STARTED (exit 0). The detached run waits until the agent is idle with an empty input box, types /clear, confirms the
// pane's session changed, and types the wake line unless the note says CURRENT TASK: none or the user already wrote.
// When the user's last message was this final turn's (userWaiting) it wakes even an idle note, with REPLY_WAKE_LINE.
// If the user writes after the start it holds until the note is re-saved (--yes: they just said yes), and tells the agent
// so once it goes idle. One run per pane.
// Its result line goes to ~/.control-room/selfclear/run-<pane>.log. The Clear button runs it with CR_CLEAR_CHILD=1 and
// no TMUX_PANE, in the foreground: then its last line is the result (CLEARED … | SKIP <why> | TIMEOUT …).
// The agent's name is its tmux window's name; its note is ~/.control-room/handoff/<name>.md, or the pattern of the
// selfClear.projects entry its folder is in (S.notePathFor). A listed project with a flush sender (its `flush` field): a
// plain clear started while a flush runs (addons/flush/lib.js inFlush) waits for it to end and says HELD at launch;
// --flush-end clears mid-flush and never wakes (a flush ends idle); --flush-mid clears mid-flush and wakes as usual.
// A /clear typed as a new turn begins can be lost: no new session after it → wait for quiet again and type it once more.

import { execFileSync, spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, statSync, unlinkSync, writeFileSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createRequire as homeRequire } from "node:module";
const { crHome } = homeRequire(import.meta.url)("../src/lib/home.js"); // the app's home folder (src/lib/home.js)

const S = createRequire(import.meta.url)("../src/lib/selfclear.js");
const HOME = homedir();
const EVENTS = process.env.CR_EVENTS_FILE || join(crHome(HOME), "events", "events.jsonl");
const SESSIONS = join(HOME, ".claude", "sessions");
const STATE = process.env.CR_SELFCLEAR_DIR || join(crHome(HOME), "selfclear");
const CONFIG = process.env.CR_CONFIG_FILE || join(crHome(HOME), "config.json");
const F = createRequire(import.meta.url)("../src/addons/flush/lib.js");
const TMUX = process.env.CR_TMUX || (existsSync("/opt/homebrew/bin/tmux") ? "/opt/homebrew/bin/tmux" : existsSync("/usr/local/bin/tmux") ? "/usr/local/bin/tmux" : "tmux");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// -u: started by the app (no LANG), tmux printed the tab in "#{…}\t#{pane_tty}" as "_", so no session file ever
// matched the pane and every clear said "no live session" (12-17 6:41 and 7:47 AM CST, all 11 lanes; measured).
const tmux = (...a) => execFileSync(TMUX, ["-u", ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 10000 });

function tail(file, bytes) {
  try {
    const size = statSync(file).size, start = Math.max(0, size - bytes), buf = Buffer.alloc(size - start);
    const fd = openSync(file, "r");
    try { readSync(fd, buf, 0, buf.length, start); } finally { closeSync(fd); }
    const s = buf.toString("utf8");
    return (start ? s.slice(s.indexOf("\n") + 1) : s).split("\n");
  } catch { return []; }
}
const events = () => tail(EVENTS, 4_000_000);
const readJson = (f) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return null; } };

// The live Claude Code session in this pane: its record's "tmux" field is "<session>:<window>.<pane>".
// keepPid: the process this run started on; while it lives and names the pane it stays the answer.
// A miss leaves its reasons in lastMiss for the run log (his 2026-12-17 6:41 AM CST report: the Clear button said "no
// live session" for a lane that was right there, and nothing recorded why).
let lastMiss = "";
const firstLine = (e) => String((e && (e.code || e.message)) || e).split("\n")[0];
function record(pane, keepPid = 0) {
  let want = null, paneTty = "";
  const miss = [];
  try { [want, paneTty = ""] = tmux("display-message", "-p", "-t", pane, "#{session_name}:#{window_id}.#{pane_id}\t#{pane_tty}").trim().split("\t"); } catch (e) { miss.push(`tmux: ${firstLine(e)}`); }
  // A command in the pane can start another Claude Code that names the same pane (it inherits TMUX_PANE), headless
  // `claude -p` included: S.paneOwner picks the agent's own, never a headless one off the pane's terminal.
  const named = [];
  for (const f of existsSync(SESSIONS) ? readdirSync(SESSIONS) : []) {
    if (!f.endsWith(".json")) continue;
    try {
      const r = JSON.parse(readFileSync(join(SESSIONS, f), "utf8"));
      if (want ? r.tmux !== want : !String(r.tmux || "").endsWith(`.${pane}`)) continue;
      process.kill(r.pid, 0);
      named.push(r);
    } catch (e) { if (!e || e.code !== "ESRCH") miss.push(`${f}: ${firstLine(e)}`); }
  }
  if (named.length) {
    let ttys = new Map();
    if (named.length > 1 || S.headless(named[0])) { try { ttys = S.ttyMap(execFileSync("/bin/ps", ["-A", "-o", "pid=,tty="], { encoding: "utf8", timeout: 10000 })); } catch {} }
    const own = S.paneOwner(named, { ttys, paneTty, keepPid });
    if (own) return own;
  }
  // No file names the pane: its own process or a child's session file (S.panePids).
  try {
    const ps = execFileSync("/bin/ps", ["-A", "-o", "pid=,ppid="], { encoding: "utf8", timeout: 10000 });
    for (const pid of S.panePids(ps, tmux("display-message", "-p", "-t", pane, "#{pane_pid}").trim())) {
      const r = readJson(join(SESSIONS, `${pid}.json`));
      if (!r || r.pid !== pid || !r.sessionId) continue;
      if (r.tmux && want && r.tmux !== want) continue; // named another pane
      try { process.kill(pid, 0); return r; } catch {}
    }
  } catch (e) { miss.push(`ps: ${firstLine(e)}`); }
  lastMiss = miss.join("; ") || "no session file names the pane";
  return null;
}
// One line in the pane's run log (the Clear button's foreground run writes nothing else there).
function logRun(pane, text) {
  try { mkdirSync(STATE, { recursive: true }); writeFileSync(join(STATE, `run-${pane.slice(1)}.log`), `${new Date().toISOString()} ${text}\n`, { flag: "a" }); } catch {}
}
const agentOf = (pane) => { try { return S.noteName(tmux("display-message", "-p", "-t", pane, "#{window_name}").trim()); } catch { return null; } };
const windowOf = (pane) => { try { return tmux("display-message", "-p", "-t", pane, "#{window_name}").trim(); } catch { return ""; } };
const projectOf = (r) => { try { return S.projectFor(S.projectsOf(JSON.parse(readFileSync(CONFIG, "utf8"))), r && r.cwd); } catch { return null; } };
const notePath = (agent, r) => S.notePathFor({ home: HOME, name: agent, project: projectOf(r) });
const flushingIn = (r, transcript) => { const p = projectOf(r); return !!(p && p.flush) && F.inFlush(tail(transcript, 4_000_000), Date.now(), p.flush); };
const transcriptOf = (r) => join(HOME, ".claude", "projects", r.cwd.replace(/[^A-Za-z0-9]/g, "-"), `${r.sessionId}.jsonl`);
const birthMs = (f) => { try { return statSync(f).birthtimeMs; } catch { return 0; } };
const screenOf = (pane) => S.plainScreen(tmux("capture-pane", "-p", "-e", "-t", pane));
const stateFile = (agent) => join(STATE, `${agent}.json`);

function noteCheck(agent, r) {
  let note = "no handoff note", noteMs = 0;
  const file = agent && notePath(agent, r);
  if (file) { try { noteMs = statSync(file).mtimeMs; note = S.noteProblem(readFileSync(file, "utf8"), noteMs, birthMs(transcriptOf(r))); } catch {} }
  return { note, noteMs };
}

// A labelled line: its line breaks typed as C-j (a new line in the box, never Enter), then one Enter.
function type(pane, text) { String(text).split("\n").forEach((l, i) => { if (i) tmux("send-keys", "-t", pane, "C-j"); if (l) tmux("send-keys", "-t", pane, "-l", "--", l); }); tmux("send-keys", "-t", pane, "Enter"); }

// type(), then make sure it was sent: that one Enter can be lost, and the line then sits in the box for good (the agent
// never woken, and its next clear held by "the input box has text"). While the box still holds our own line, press
// Enter again (4 at most). landed(): the session got a prompt. → "prompt" | "gone" (box no longer ours) | "stuck".
async function typeSure(pane, text, landed = () => false) {
  type(pane, text);
  for (let i = 0; i < 4; i++) {
    await sleep(1500);
    if (landed()) return "prompt";
    let screen = null;
    try { screen = screenOf(pane); } catch {}
    if (screen === null) continue;
    if (!S.holdsOwn(screen, text)) { await sleep(1500); return landed() ? "prompt" : "gone"; }
    tmux("send-keys", "-t", pane, "Enter");
  }
  await sleep(1500);
  if (landed()) return "prompt";
  try { return S.holdsOwn(screenOf(pane), text) ? "stuck" : "gone"; } catch { return "gone"; }
}

// "/clear" opens the slash menu; an Enter sent in the same instant can be lost.
async function typeSlash(pane, text) {
  tmux("send-keys", "-t", pane, "-l", text);
  await sleep(400);
  tmux("send-keys", "-t", pane, "Enter");
  await sleep(1500);
  let screen = "";
  try { screen = screenOf(pane); } catch {}
  if (screen.split("\n").some((l) => l.startsWith("❯") && l.slice(1).trim() === text)) tmux("send-keys", "-t", pane, "Enter");
}

// A refusal the detached run hits is typed into the pane once it sits idle at an empty prompt (2 min at most).
async function tellPane(pane, sid, text, pid = 0) {
  for (let i = 0; i < 60; i++) {
    const r = record(pane, pid);
    let screen = "";
    try { screen = screenOf(pane); } catch {}
    if (r && r.sessionId === sid && (r.status === "idle" || r.status === "shell") && S.inputEmpty(screen)) return typeSure(pane, text);
    await sleep(2000);
  }
}

async function clearSelf(pane, { yes = false, flushEnd = false, flushMid = false } = {}) {
  let r0 = await S.steadyRecord(() => record(pane));
  if (!r0) return logRun(pane, `SKIP no live session (${lastMiss})`), console.log("SKIP no live session"), 65;
  let sid = r0.sessionId, transcript = transcriptOf(r0);
  const agent = agentOf(pane), startMs = Date.now(), startIso = new Date(startMs).toISOString();
  const stamp = () => new Date().toISOString();
  const giveUpMs = Number(process.env.CR_CLEAR_IDLE_MS) > 0 ? Number(process.env.CR_CLEAR_IDLE_MS) : S.IDLE_GIVE_UP_MS;
  const tell = async (why) => {
    // `at` is the last clear that WENT THROUGH (the loop guard reads it): a refusal keeps it, never sets it.
    if (agent) { mkdirSync(STATE, { recursive: true }); const prev = readJson(stateFile(agent)) || {}; writeFileSync(stateFile(agent), JSON.stringify({ ...(prev.at ? { at: prev.at } : {}), refusedAt: Date.now(), refused: why }) + "\n"); }
    await tellPane(pane, sid, S.crRefusedLine(why), r0.pid);
    return console.log(`SKIP ${why}`), 65;
  };
  // Every minute it waits, the run logs why; once the agent has sat idle giveUpMs without the clear going through, it
  // gives up and tells the agent (a run that waited silently forever: a report, 2026-12-11).
  let fresh = null, sentIso = "", waiting = false, toldFor = null, toldUnseen = "";
  for (let attempt = 1; attempt <= 2 && !fresh; attempt++) {
  let idleSince = 0, saidAt = Date.now();
  for (;; await sleep(1500)) {
    let r = await S.steadyRecord(() => record(pane, r0.pid));
    if (!r) return console.log(`SKIP the agent's session ended`), 65;
    const sw = S.sessionSwitch(r0, r);
    if (sw === "stop") return console.log(`SKIP this pane's session changed (${sid} -> ${r.sessionId}) without this run's clear`), 65;
    if (sw === "follow") {
      console.log(`${stamp()} FOLLOW ${pane}: the start matched pid ${r0.pid} session ${sid}; the pane's Claude Code is pid ${r.pid} session ${r.sessionId}`);
      r0 = r; sid = r.sessionId; transcript = transcriptOf(r);
    }
    if (sw === "restarted") {
      console.log(`${stamp()} RESTARTED ${pane}: pid ${r0.pid} -> ${r.pid}, same session ${sid}`);
      r0 = r;
    }
    const { note, noteMs } = noteCheck(agent, r0);
    const why = S.clearRefusal({ agent, note, lastClearMs: agent && (readJson(stateFile(agent)) || {}).at, noteMs });
    if (why) return tell(why);
    if (S.clearedTo(events(), pane, sid, startIso)) return console.log(`SKIP this pane was already cleared`), 65;
    const lastHumanMs = yes ? null : S.lastHuman(tail(transcript, 8_000_000));
    const held = S.heldForNote({ yes, lastHumanMs, startMs, noteMs });
    // A flush is running: wait it out, however long (inFlush drops it after an hour); no give-up clock meanwhile.
    const flushWait = !flushEnd && !flushMid && flushingIn(r0, transcript);
    let wait = flushWait ? "a flush is running in this session (--flush-end or --flush-mid clears now)" : S.waitReason({ r, sid, held, lastHumanMs, boxEmpty: true, turn: S.lastTurn(events(), sid) });
    if (!wait) {
      await sleep(1500);
      let screen = "";
      try { screen = screenOf(pane); } catch {}
      r = record(pane, r0.pid);
      wait = S.waitReason({ r, sid, held, lastHumanMs, boxEmpty: S.inputEmpty(screen), turn: S.lastTurn(events(), sid) });
      // The reply it wrote before this command never reached the screen (lib unseenReply): say so once, and wait for that
      // turn to end. Only an agent's own run: the Clear button is the user's click, and he has read what he wanted.
      if (!wait && !toldUnseen && process.env.CR_CLEAR_CHILD === "agent" && S.unseenReply(tail(transcript, 8_000_000))) {
        toldUnseen = new Date(Date.now() - 2000).toISOString();
        const how = await typeSure(pane, S.crUnseenLine(), () => S.promptSince(events(), sid, toldUnseen));
        console.log(`${stamp()} UNSEEN ${pane}: told the agent its reply was hidden (${how})`);
        idleSince = 0;
        continue;
      }
      if (!wait && toldUnseen) { const t = S.lastTurn(events(), sid); if (t && t.event === "UserPromptSubmit" && t.ts >= toldUnseen) wait = "the agent is writing out a reply the user had not seen"; }
      if (!wait) break;
      if (wait === "the input box has text") wait += ` (${S.boxKind(screen)})`;
    }
    idleSince = !flushWait && r && S.quiet(r.status, S.lastTurn(events(), sid)) ? idleSince || Date.now() : 0;
    if (Date.now() - saidAt >= 60_000) {
      saidAt = Date.now();
      console.log(`${stamp()} WAITING ${pane}: ${wait} (status ${r ? r.status : "none"}, session ${sid}${idleSince ? `, idle since ${new Date(idleSince).toISOString()}` : ""})`);
    }
    // Held, and the agent sits idle not knowing it: say so in the pane, once per message of the user's.
    if (!flushWait && S.tellHeld({ held, lastHumanMs, toldFor, idleSince, now: Date.now() })) {
      let screen = "";
      try { screen = screenOf(pane); } catch {}
      if (S.inputEmpty(screen)) {
        toldFor = lastHumanMs;
        const typedIso = new Date(Date.now() - 2000).toISOString();
        const how = await typeSure(pane, S.crHeldLine(), () => S.promptSince(events(), sid, typedIso));
        console.log(`${stamp()} HELD ${pane}: told the agent to re-save its note (${how})`);
        idleSince = 0;
        continue;
      }
    }
    if (idleSince && Date.now() - idleSince >= giveUpMs) return tell(`gave up after ${Math.round(giveUpMs / 60000)} min with you idle and the clear still waiting (${wait})`);
  }
  waiting = !yes && S.userWaiting(events(), sid, S.lastHuman(tail(transcript, 8_000_000)), startIso);
  sentIso = new Date(Date.now() - 2000).toISOString();
  await typeSlash(pane, "/clear");
  for (let i = 0; i < 30 && !fresh; i++) {
    await sleep(2000);
    const r = record(pane, r0.pid);
    fresh = S.clearedTo(events(), pane, sid, sentIso) || (r && r.pid === r0.pid && r.sessionId !== sid ? r.sessionId : null);
  }
  if (!fresh) console.log(`${stamp()} TIMEOUT /clear sent (try ${attempt} of 2), no new session seen`);
  }
  if (!fresh) { await tell(S.TIMEOUT_WHY); return console.log("TIMEOUT twice; told the agent, not woken"), 1; }
  mkdirSync(STATE, { recursive: true });
  writeFileSync(stateFile(agent), JSON.stringify({ at: Date.now(), from: sid, to: fresh }) + "\n");
  if (flushEnd) return console.log(`CLEARED ${agent} ${sid} -> ${fresh} (flush end, not woken)`), 0;
  let idle = false;
  try { idle = S.noteIdle(readFileSync(notePath(agent, r0), "utf8")); } catch {}
  if (idle && !waiting) return console.log(`CLEARED ${agent} ${sid} -> ${fresh} (idle note, not woken)`), 0;
  for (let i = 0; i < 90; i++) {
    await sleep(2000);
    const r = record(pane, r0.pid);
    let screen = "";
    try { screen = screenOf(pane); } catch {}
    if (r && r.pid !== r0.pid && r.sessionId === fresh) { console.log(`${stamp()} RESTARTED ${pane}: pid ${r0.pid} -> ${r.pid} before its wake`); r0 = r; }
    const atPrompt = r && (r.status === "idle" || r.status === "shell" || (r.status === "busy" && S.noPromptSince(events(), fresh, sentIso)));
    if (S.heSpokeSince(events(), fresh, sentIso)) return console.log(`CLEARED ${agent} ${sid} -> ${fresh} (user already spoke, not woken)`), 0;
    if (r && r.pid === r0.pid && atPrompt && S.inputEmpty(screen)) {
      // "woken" is said only once the line is out of the box; a prompt event in the fresh session is the proof.
      const typedIso = new Date(Date.now() - 2000).toISOString();
      const how = await typeSure(pane, S.crWakeLine({ who: windowOf(pane), note: notePath(agent, r0), dir: (projectOf(r0) || {}).dir || r0.cwd, waiting }), () => S.promptSince(events(), fresh, typedIso));
      if (how === "stuck") return console.log(`CLEARED ${agent} ${sid} -> ${fresh}; NOT woken (the wake line was typed and is still in the input box after 4 more Enters)`), 1;
      return console.log(`CLEARED ${agent} ${sid} -> ${fresh}, woken${waiting ? " (the user was waiting)" : ""}${how === "gone" ? " (the line left the box; no prompt event seen yet)" : ""}`), 0;
    }
  }
  return console.log(`CLEARED ${agent} ${sid} -> ${fresh}; NOT woken (pane never idle with an empty input box)`), 1;
}

// ---------- one run per pane ----------
const lockPath = (pane) => join(STATE, `lock-${pane.slice(1)}.pid`);
const heldBy = (pane) => { try { return S.lockHolder(readFileSync(lockPath(pane), "utf8")); } catch { return null; } };
function takeLock(pane) {
  mkdirSync(STATE, { recursive: true });
  for (let i = 0; i < 2; i++) {
    try { const fd = openSync(lockPath(pane), "wx"); writeSync(fd, `${process.pid}\n`); closeSync(fd); break; }
    catch (e) {
      if (!e || e.code !== "EEXIST") throw e;
      const pid = heldBy(pane);
      if (pid) return pid;
      try { unlinkSync(lockPath(pane)); } catch {}
    }
  }
  process.on("exit", () => { try { if (Number(readFileSync(lockPath(pane), "utf8").trim()) === process.pid) unlinkSync(lockPath(pane)); } catch {} });
  return null;
}
// Is the run already waiting held on a message the user wrote after it started? Its start is its lock file's write.
async function waitingHeld(pane) {
  try {
    const r = await S.steadyRecord(() => record(pane));
    if (!r) return false;
    // A --yes run never holds; its start line is the last "--self" line in the pane's run log.
    const starts = readFileSync(join(STATE, `run-${pane.slice(1)}.log`), "utf8").split("\n").filter((l) => l.includes(" --self "));
    if (starts.length && starts[starts.length - 1].includes(" --yes")) return false;
    const startMs = statSync(lockPath(pane)).mtimeMs, { noteMs } = noteCheck(agentOf(pane), r);
    return S.heldForNote({ lastHumanMs: S.lastHuman(tail(transcriptOf(r), 8_000_000)), startMs, noteMs });
  } catch { return false; }
}
const ALREADY = "a clear is already waiting on this pane";

async function preflight(pane) {
  const r0 = await S.steadyRecord(() => record(pane));
  if (!r0) return logRun(pane, `REFUSED no live session (${lastMiss})`), "no live session";
  const agent = agentOf(pane), { note, noteMs } = noteCheck(agent, r0);
  return S.clearRefusal({ agent, note, lastClearMs: agent && (readJson(stateFile(agent)) || {}).at, noteMs });
}

// The run outlives the clear it types; started as a background shell its exit notice would wake the fresh session, so
// the parent re-runs itself detached and returns at once.
async function detach(pane, args) {
  if (process.env.CR_CLEAR_CHILD) {
    const pid = takeLock(pane);
    if (pid) { console.log(`SKIP ${ALREADY} (pid ${pid})`); process.exit(0); }
    return;
  }
  const holder = heldBy(pane);
  if (holder) { console.log(S.alreadyLine(holder, await waitingHeld(pane))); process.exit(0); }
  const why = await preflight(pane);
  if (why) { console.log(`REFUSED ${why}: fix it now and run the clear again`); process.exit(65); }
  mkdirSync(STATE, { recursive: true });
  const log = join(STATE, `run-${pane.slice(1)}.log`), fd = openSync(log, "a");
  writeSync(fd, `${new Date().toISOString()} ${args.join(" ")}\n`);
  // A plain clear started mid-flush waits for the flush, and that wait was silent once (the project copy, 2026-11-13).
  const r0 = !args.includes("--flush-end") && !args.includes("--flush-mid") && record(pane);
  if (r0 && flushingIn(r0, transcriptOf(r0))) { writeSync(fd, S.HELD_LINE + "\n"); console.log(S.HELD_LINE); }
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), ...args], { detached: true, stdio: ["ignore", fd, fd], env: { ...process.env, CR_CLEAR_CHILD: "agent" } });
  child.unref();
  console.log(`STARTED pid ${child.pid}: runs once this turn ends; result in ${log}`);
  process.exit(0);
}

const args = process.argv.slice(2);
const FLAGS = ["--yes", "--flush-end", "--flush-mid"];
if (args[0] !== "--self" || !/^%\d+$/.test(args[1] || "") || args.slice(2).some((a) => !FLAGS.includes(a)) || (args.includes("--flush-end") && args.includes("--flush-mid"))) {
  console.error('usage: cr-clear.mjs --self "$TMUX_PANE" [--yes | --flush-end | --flush-mid]');
  process.exit(64);
}
if (process.env.TMUX_PANE && process.env.TMUX_PANE !== args[1]) {
  console.error(`refused: --self ${args[1]} is not this session's pane (${process.env.TMUX_PANE})`);
  process.exit(64);
}
await detach(args[1], args);
process.exit(await clearSelf(args[1], { yes: args.includes("--yes"), flushEnd: args.includes("--flush-end"), flushMid: args.includes("--flush-mid") }));
