#!/usr/bin/env node
// cr-context: tells an agent its own context size once it is big, so it writes a handoff note and clears itself
// (SPEC "Self-clear"; the bands and words: src/lib/selfclear.js). Claude Code runs it on UserPromptSubmit (advice for
// this turn) and PostToolUse (once per band crossed, so an agent working on its own still hears it).
//
// Silent unless ~/.control-room/config.json has selfClear.on true, the agent runs in tmux (TMUX_PANE), and the project
// has no context hook of its own (.claude/hooks/context-size.py: that project's rules win, no double advice).
// A lifecycle prompt (the ring's notes message, a wake line) gets nothing: that turn's last line is already owned.
// Fails open: any error prints nothing and exits 0. CR_CONFIG_FILE / CR_SELFCLEAR_DIR / CR_TMUX override paths (tests).

import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, statSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const bail = setTimeout(() => process.exit(0), 4000);
bail.unref();

const HERE = dirname(fileURLToPath(import.meta.url));
const S = createRequire(import.meta.url)("../src/lib/selfclear.js");
const HOME = homedir();
const CONFIG = process.env.CR_CONFIG_FILE || join(HOME, ".control-room", "config.json");
const STATE = process.env.CR_SELFCLEAR_DIR || join(HOME, ".control-room", "selfclear");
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

export function adviceFor(input, env = process.env) {
  const sc = S.settings(JSON.parse(readFileSync(CONFIG, "utf8")));
  if (!sc.on || !env.TMUX_PANE || !input || typeof input.transcript_path !== "string") return null;
  if (typeof input.cwd === "string" && existsSync(join(input.cwd, ".claude", "hooks", "context-size.py"))) return null;
  const event = input.hook_event_name || "UserPromptSubmit";
  const tokens = S.contextTokens(tail(input.transcript_path));
  if (typeof tokens !== "number") return null;
  let human = false;
  if (event === "PostToolUse") { if (!crossed(input.session_id || "x", S.band(tokens, sc.clearAt))) return null; }
  else { const kind = S.promptKind(input.prompt); if (kind === "lifecycle") return null; human = kind === "human"; }
  if (!S.band(tokens, sc.clearAt)) return null;
  const name = S.noteName(windowName(env.TMUX_PANE));
  if (!name) return null;
  const notePath = join(HOME, ".control-room", "handoff", `${name}.md`);
  const clearCmd = `${NODE} ${q(join(HERE, "cr-clear.mjs"))} --self "$TMUX_PANE"`;
  const msg = S.advice({ tokens, clearAt: sc.clearAt, human, clearCmd, notePath });
  return msg ? { hookSpecificOutput: { hookEventName: event, additionalContext: msg } } : null;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const chunks = [];
    process.stdin.on("data", (c) => chunks.push(c));
    process.stdin.on("end", () => {
      try { const out = adviceFor(JSON.parse(Buffer.concat(chunks).toString("utf8"))); if (out) process.stdout.write(JSON.stringify(out) + "\n"); } catch {}
      process.exit(0);
    });
    process.stdin.on("error", () => process.exit(0));
  } catch { process.exit(0); }
}
