#!/usr/bin/env node
// cr-context: tells an agent its own context size once it is big, so it writes a handoff note and clears itself
// (SPEC "Self-clear"; the bands and words: src/lib/selfclear.js). Claude Code runs it on UserPromptSubmit (advice for
// this turn) and PostToolUse (once per band crossed, so an agent working on its own still hears it).
//
// Silent unless ~/.control-room/config.json has selfClear.on true, the agent runs in tmux (TMUX_PANE), and the project
// either is listed in selfClear.projects (its note path, words and flush sender) or has no context hook of its own
// (.claude/hooks/context-size.py unlisted: that project's rules win, no double advice).
// A lifecycle prompt (the ring's notes message, a wake line) gets nothing: that turn's last line is already owned.
// On a session's first prompt it also says who the other agents are and how to reach them (hooks/cr-roster.mjs), whatever
// self-clear's switch says, and, once per session, that a self-check Restart queued it to restart on a newer Claude Code
// when its turn ends (src/lib/updatequeue.js; the marker main wrote for its pane), whatever self-clear's switch says.
// Fails open: any error prints nothing and exits 0. CR_CONFIG_FILE / CR_SELFCLEAR_DIR / CR_TMUX override paths (tests).

import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, statSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { compactMark, sayOnce } from "./cr-once.mjs";
import { createRequire as homeRequire } from "node:module";
const { crHome } = homeRequire(import.meta.url)("../src/lib/home.js"); // the app's home folder (src/lib/home.js)

const bail = setTimeout(() => process.exit(0), 4000);
bail.unref();

const HERE = dirname(fileURLToPath(import.meta.url));
const S = createRequire(import.meta.url)("../src/lib/selfclear.js");
const UQ = createRequire(import.meta.url)("../src/lib/updatequeue.js");
const CL = createRequire(import.meta.url)("../src/lib/clearlock.js");
const HOME = homedir();
const CONFIG = process.env.CR_CONFIG_FILE || join(crHome(HOME), "config.json");
const STATE = process.env.CR_SELFCLEAR_DIR || join(crHome(HOME), "selfclear");
const UPDATE = process.env.CR_UPDATE_DIR || join(crHome(HOME), UQ.DIR);
const TAIL = 4 * 1024 * 1024;

function tail(file) {
  const size = statSync(file).size, start = Math.max(0, size - TAIL), buf = Buffer.alloc(size - start);
  const fd = openSync(file, "r");
  try { readSync(fd, buf, 0, buf.length, start); } finally { closeSync(fd); }
  const s = buf.toString("utf8");
  return (start ? s.slice(s.indexOf("\n") + 1) : s).split("\n");
}

// True the first time this session reaches band b; a clear starts a new session id, so it speaks again after.
function crossed(sid, b) {
  mkdirSync(join(STATE, "band"), { recursive: true, mode: 0o700 });
  const p = join(STATE, "band", String(sid).replace(/[^A-Za-z0-9-]/g, "_"));
  let last = 0;
  try { last = Number(readFileSync(p, "utf8").trim()) || 0; } catch {}
  writeFileSync(p, String(b));
  return b > last;
}

const q = (p) => (/[\s"'$`\\]/.test(p) ? JSON.stringify(p) : p);
// The node that runs this hook runs the clear too (the app's own binary as node, for a disk-image install).
const NODE = process.versions.electron ? `ELECTRON_RUN_AS_NODE=1 ${q(process.execPath)}` : q(process.execPath);

function windowName(pane) {
  const tmux = process.env.CR_TMUX || (existsSync("/opt/homebrew/bin/tmux") ? "/opt/homebrew/bin/tmux" : existsSync("/usr/local/bin/tmux") ? "/usr/local/bin/tmux" : "tmux");
  return execFileSync(tmux, ["display-message", "-p", "-t", pane, "#{window_name}"], { encoding: "utf8", timeout: 2000, stdio: ["ignore", "pipe", "ignore"] }).trim();
}

// The project's own context hook, in the working folder or any folder above it (an agent that cd'd into a
// subfolder still belongs to its project: a field report 2026-12-16 had both voices in one turn).
export function hasOwnHook(cwd) {
  if (typeof cwd !== "string" || !cwd.startsWith("/")) return false;
  for (let d = cwd.replace(/\/+$/, ""); d; d = d.slice(0, d.lastIndexOf("/"))) {
    if (existsSync(join(d, ".claude", "hooks", "context-size.py"))) return true;
  }
  return false;
}

export function adviceFor(input, env = process.env) {
  const cfg = JSON.parse(readFileSync(CONFIG, "utf8")), sc = S.settings(cfg);
  if (!sc.on || !env.TMUX_PANE || !input || typeof input.transcript_path !== "string") return null;
  // A listed project (selfClear.projects) is served here even if its own hook file is still on disk.
  const project = S.projectFor(S.projectsOf(cfg), input.cwd);
  const ownHook = hasOwnHook(input.cwd);
  if (!S.served({ listed: !!project, ownHook })) return null;
  const event = input.hook_event_name || "UserPromptSubmit";
  const lines = tail(input.transcript_path);
  const tokens = S.contextTokens(lines);
  if (typeof tokens !== "number") return null;
  const scale = S.scaleFor(sc, project); // a listed project's own band list, else the clear point
  let human = false;
  if (event === "PostToolUse") { if (!crossed(input.session_id || "x", S.band(tokens, scale))) return null; }
  else { const kind = S.promptKind(input.prompt); if (kind === "lifecycle") return null; human = kind === "human"; }
  if (!S.band(tokens, scale)) return null;
  const name = S.noteName(windowName(env.TMUX_PANE));
  if (!name) return null;
  const notePath = S.notePathFor({ home: HOME, name, project });
  const clearCmd = `${NODE} ${q(join(HERE, "cr-clear.mjs"))} --self "$TMUX_PANE"`;
  const flushing = !!(project && project.flush) && createRequire(import.meta.url)("../src/addons/flush/lib.js").inFlush(lines, Date.now(), project.flush);
  const msg = S.advice({ tokens, clearAt: scale, human, clearCmd, notePath, heads: project && project.heads, rules: project && project.rules, flushing });
  return msg ? { hookSpecificOutput: { hookEventName: event, additionalContext: msg } } : null;
}

// The user wrote while this agent's own clear waits: the clear is held until the note is newer (lib heldForNote), and
// the agent is told in this same turn, whatever its size. A run that never holds (--yes) says nothing.
export function heldFor(input, env = process.env) {
  if (!input || (input.hook_event_name || "UserPromptSubmit") !== "UserPromptSubmit" || S.promptKind(input.prompt) !== "human") return null;
  const w = CL.waitingClear(STATE, env.TMUX_PANE);
  if (!w || w.yes) return null;
  const name = S.noteName(windowName(env.TMUX_PANE));
  if (!name) return null;
  let cfg = {};
  try { cfg = JSON.parse(readFileSync(CONFIG, "utf8")); } catch {}
  return S.heldAdvice(S.notePathFor({ home: HOME, name, project: S.projectFor(S.projectsOf(cfg), input.cwd) }));
}

// The text this agent wrote just before the tool call that ended is hidden from the user (lib unseenReply): said at once,
// while its turn is open, whatever its size and whatever self-clear's switch says. Never to a sub-agent.
export function unseenFor(input, env = process.env) {
  if (!input || input.hook_event_name !== "PostToolUse" || !env.TMUX_PANE || input.agent_id || !input.tool_use_id) return null;
  const u = S.unseenReply(tail(input.transcript_path));
  return u && u.toolId === input.tool_use_id ? S.UNSEEN_TOOL : null;
}

// The update queue's word to this agent (SPEC "Self-check"), once per session: its pane has a marker and this session
// id is not yet in the pane's .told file. Both events, so an agent working on its own hears it on its next tool call.
export function updateWaitFor(input, env = process.env) {
  const f = UQ.files(env.TMUX_PANE);
  if (!f || !input) return null;
  let m = null;
  try { m = UQ.readMarker(JSON.parse(readFileSync(join(UPDATE, f.marker), "utf8"))); } catch { return null; }
  if (!m) return null;
  const sid = String(input.session_id || "x").replace(/[^A-Za-z0-9-]/g, "_"), toldPath = join(UPDATE, f.told);
  let told = [];
  try { told = readFileSync(toldPath, "utf8").split("\n").filter(Boolean); } catch {}
  if (told.includes(sid)) return null;
  writeFileSync(toldPath, [...told, sid].join("\n") + "\n", { mode: 0o600 });
  return UQ.waitWords(m.version, `touch ${q(join(UPDATE, f.wake))}`);
}

// How to hand the user a command he can Run (SPEC "Run and Copy" › Telling agents), once per session at its first
// prompt and again after each compact (cr-once.mjs), in any project, whatever self-clear's switch says; config `runHint: false` turns it off. Before it, nothing an
// agent read said HOW: a lane told "Control Room can run scripts" wrote a path as inline code and he got Copy only
// (a keeper report 2026-12-19); nor that a run can ask him for input, or how (a second keeper report, same day).
export const RUN_HINT = "Switchboard: to give the user a command to run, put it alone in a fenced ```bash block (one command " +
  "per block; quote any path with a space). Switchboard shows a Run button on it; inline `code` gets Copy only. " +
  "A run may ask him for input: end the prompt with `:` or `?` and he gets an answer box (one line, 200 characters); " +
  "for a secret use `read -rs \"VAR?<what> (secret): \"` and he gets a hidden box (runs are zsh: `read -p` fails there).";
export function runHintFor(input, env = process.env) {
  if (!input || (input.hook_event_name || "UserPromptSubmit") !== "UserPromptSubmit" || !env.TMUX_PANE) return null;
  const sid = input.session_id;
  if (typeof sid !== "string" || !sid) return null;
  let cfg = {};
  try { cfg = JSON.parse(readFileSync(CONFIG, "utf8")); } catch { return null; }
  if (cfg.runHint === false) return null;
  return sayOnce(join(STATE, "runhint"), sid, compactMark(input.transcript_path)) ? RUN_HINT : null;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const chunks = [];
    process.stdin.on("data", (c) => chunks.push(c));
    process.stdin.on("end", () => {
      let input = null, out = null, roster = null, wait = null, hint = null, held = null, unseen = null;
      try { input = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch {}
      try { out = adviceFor(input); } catch {}
      try { held = heldFor(input); } catch {}
      if (held) out = null; // the size advice would tell it to start the clear that already waits
      try { wait = updateWaitFor(input); } catch {}
      try { hint = runHintFor(input); } catch {}
      try { unseen = unseenFor(input); } catch {}
      // Who the other agents are, once per session (hooks/cr-roster.mjs); its own switch, not self-clear's.
      const done = () => {
        try {
          const text = [roster, hint, wait, held, unseen, out && out.hookSpecificOutput.additionalContext].filter(Boolean).join("\n\n");
          if (text) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: (input && input.hook_event_name) || "UserPromptSubmit", additionalContext: text } }) + "\n");
        } catch {}
        process.exit(0);
      };
      if (!input || (input.hook_event_name || "UserPromptSubmit") !== "UserPromptSubmit") return done();
      import("./cr-roster.mjs").then((m) => m.rosterFor(input, process.env, NODE)).then((t) => { roster = t; }, () => {}).then(done);
    });
    process.stdin.on("error", () => process.exit(0));
  } catch { process.exit(0); }
}
