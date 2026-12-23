#!/usr/bin/env node
// cr-canon: after a clear, a compact or a resume, an agent reads its project's named docs IN FULL before it may Edit,
// Write or SendMessage (SPEC § Self-clear › The read gate; moved from the desk Mac's project guard 2026-12-16). Its summary
// is a claim, not evidence, and nothing in the clear or compact path asks for the read; this gives it a tool boundary.
// It sees that a Read happened, never that it was understood: it closes only "acted before opening the files at all".
//
// One script, three events (hook_event_name):
//   SessionStart (compact|resume|clear)   records what is owed and tells the session
//   PostToolUse  (Read|Bash)              strikes a doc once read in full (a Read with no offset/limit, or `cat <path>`)
//   PreToolUse   (Edit|Write|NotebookEdit|SendMessage)  denied while anything is owed
//
// Off unless the session's project is listed in ~/.control-room/config.json selfClear.projects with `reads`: a list of
// paths relative to the project ({name} = the agent's note name, from its tmux window). After a clear the handoff note
// (that entry's `note`) is owed too when it was written in the last hour. A path that does not exist is dropped, never
// owed (a renamed doc must not wedge every agent). Silent outside tmux. Any error: prints nothing, allows, exits 0.
// State: ~/.control-room/selfclear/canon/<session id>.json. CR_CONFIG_FILE / CR_SELFCLEAR_DIR / CR_TMUX (tests).

import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { join, relative } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createRequire as homeRequire } from "node:module";
const { crHome } = homeRequire(import.meta.url)("../src/lib/home.js"); // the app's home folder (src/lib/home.js)

const S = createRequire(import.meta.url)("../src/lib/selfclear.js");
const HOME = homedir();
export const NOTE_FRESH_MS = 60 * 60 * 1000;
const VERBS = { compact: "compacted", resume: "resumed", clear: "cleared" };

const real = (p) => { try { return realpathSync(p); } catch { return p; } };
const stateFile = (env, sid) => join(env.CR_SELFCLEAR_DIR || join(crHome(HOME), "selfclear"), "canon", String(sid).replace(/[^A-Za-z0-9-]/g, "_") + ".json");

function windowName(env) {
  const tmux = env.CR_TMUX || ["/opt/homebrew/bin/tmux", "/usr/local/bin/tmux"].find((p) => existsSync(p)) || "tmux";
  return execFileSync(tmux, ["display-message", "-p", "-t", env.TMUX_PANE, "#{window_name}"], { encoding: "utf8", timeout: 2000, stdio: ["ignore", "pipe", "ignore"] }).trim();
}

// The paths owed at a start: the project's reads that exist, plus a fresh note after a clear. All relative to the project.
export function owedAt({ project, name, source, now = Date.now() }) {
  const owed = [];
  for (const r of project.reads || []) {
    const p = r.split("{name}").join(name);
    if (!owed.includes(p) && existsSync(join(project.dir, p))) owed.push(p);
  }
  if (source === "clear") {
    const note = S.notePathFor({ home: HOME, name, project });
    try {
      const rel = relative(project.dir, note);
      if (now - statSync(note).mtimeMs < NOTE_FRESH_MS && !owed.includes(rel)) owed.push(rel.startsWith("..") ? note : rel);
    } catch { /* no note: nothing owed for it */ }
  }
  return owed;
}

// The owed paths this tool call read in full.
export function struck(tool, input, owed, dir) {
  if (!input || typeof input !== "object") return [];
  if (tool === "Read") {
    if (input.offset || input.limit || typeof input.file_path !== "string") return [];
    const got = real(input.file_path);
    return owed.filter((p) => real(p.startsWith("/") ? p : join(dir, p)) === got);
  }
  if (tool === "Bash") {
    const cmd = String(input.command || "").trim();
    return cmd.startsWith("cat ") ? owed.filter((p) => cmd.includes(p)) : [];
  }
  return [];
}

export const startText = ({ verb, name, owed, note }) =>
  `You were just ${verb} as ${name}. Your summary is a claim, not evidence. Before any Edit, Write or SendMessage, Read IN FULL (no offset/limit): ${owed.join(", ")}. A hook blocks those tools until you do.` +
  (note ? " Your handoff note is your task: restate its CURRENT TASK in one line, then continue it." : "");
export const denyText = (owed) => `Control Room: read before acting. Read IN FULL first (Read with no offset/limit, or cat): ${owed.join(", ")}.`;

export function run(input, env = process.env) {
  if (!input || typeof input !== "object" || !input.session_id) return null;
  const event = input.hook_event_name, file = stateFile(env, input.session_id);
  const load = () => { try { const v = JSON.parse(readFileSync(file, "utf8")); return v && Array.isArray(v.owed) ? v : null; } catch { return null; } };

  if (event === "SessionStart") {
    rmSync(file, { force: true });
    const verb = VERBS[input.source];
    if (!verb || !env.TMUX_PANE) return null;
    const cfg = JSON.parse(readFileSync(env.CR_CONFIG_FILE || join(crHome(HOME), "config.json"), "utf8"));
    const project = S.projectFor(S.projectsOf(cfg), input.cwd);
    if (!project || !project.reads) return null;
    const win = windowName(env), name = S.noteName(win);
    if (!name) return null;
    const owed = owedAt({ project, name, source: input.source });
    if (!owed.length) return null;
    const notePath = S.notePathFor({ home: HOME, name, project });
    const note = owed.some((p) => real(p.startsWith("/") ? p : join(project.dir, p)) === real(notePath));
    mkdirSync(join(file, ".."), { recursive: true, mode: 0o700 });
    writeFileSync(file, JSON.stringify({ dir: project.dir, owed }), { mode: 0o600 });
    return { hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: startText({ verb, name: win, owed, note }) } };
  }
  const st = load();
  if (!st || !st.owed.length) return null;
  if (event === "PostToolUse") {
    const done = struck(input.tool_name, input.tool_input, st.owed, st.dir);
    if (done.length) {
      const left = st.owed.filter((p) => !done.includes(p));
      if (left.length) writeFileSync(file, JSON.stringify({ ...st, owed: left }), { mode: 0o600 });
      else rmSync(file, { force: true });
    }
    return null;
  }
  if (event === "PreToolUse" && ["Edit", "Write", "NotebookEdit", "SendMessage"].includes(input.tool_name)) {
    return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: denyText(st.owed) } };
  }
  return null;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const bail = setTimeout(() => process.exit(0), 4000);
  bail.unref();
  let raw = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (c) => { raw += c; });
  process.stdin.on("end", () => {
    try { const out = run(JSON.parse(raw)); if (out) process.stdout.write(JSON.stringify(out) + "\n"); } catch { /* any error: allow */ }
    process.exit(0);
  });
}
