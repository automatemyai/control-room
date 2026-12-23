#!/usr/bin/env node
// Control Room hook. Claude Code runs it on UserPromptSubmit, Stop, Notification,
// PreToolUse(AskUserQuestion) and PostToolUse. It appends one JSON line to ~/.control-room/events/events.jsonl.
// Tool inputs are never logged, except AskUserQuestion's (for the question buttons) and SendMessage's
// target (for the "waiting on" chip). A SendMessage body is never logged.
//
// It must never block or break Claude Code: everything is in try/catch, it prints nothing, and it
// always exits 0. A hard timer ends it even if stdin never closes.
// CR_EVENTS_FILE overrides the output path (tests).

import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import { createRequire } from "node:module";
import { createRequire as homeRequire } from "node:module";
const { crHome } = homeRequire(import.meta.url)("../src/lib/home.js"); // the app's home folder (src/lib/home.js)

const PROMPT_HEAD = 200;
const PEER_PREFIX = "<cross-session-message";
const TARGET_MAX = 200;

function sendTarget(input) {
  if (input.tool_name !== "SendMessage" || !input.tool_input || typeof input.tool_input !== "object") return null;
  const t = input.tool_input.to ?? input.tool_input.recipient;
  return typeof t === "string" ? t.slice(0, TARGET_MAX) : null;
}

const bail = setTimeout(() => process.exit(0), 1500);
bail.unref();

// The sign-off rule is the app's own (lib/turns.js), so the hook and the chat never disagree. Loaded lazily: a broken
// require must not stop the line being written.
function signoffOf(text) {
  try {
    const T = createRequire(import.meta.url)("../src/lib/turns.js");
    if (T.notReadyReason(text) !== null) return "not_ready";
    if (T.isReadyToCompact(text)) return "compact";
    if (T.isReadyToClear(text)) return "clear";
    if (T.signedOff(text, /^Ready to switch\.*$/)) return "switch";
    return null;
  } catch { return null; }
}

// Claude Code's plan-limit notice ("You've hit your session limit · resets 5pm"); lib/limits.js LIMIT_TEXT.
const PLAN_LIMIT = /\b(?:hit|reached)\s+your\s+(?:[\w-]+\s+){0,2}limit\b/i;

// StopFailure: the API refused this Claude Code as too old (400 claude_code_version_too_old; field report 2026-12-08).
// Kept: true, or the version it names as required (digits only), never the text. Unmeasured: the code's wording.
const TOO_OLD = /claude_code_version_too_old|version (?:is )?too old|update claude code/i;
function tooOld(text) {
  if (!TOO_OLD.test(text)) return {};
  const v = /\b(\d+\.\d+\.\d+)\b/.exec(text);
  return { too_old: v ? v[1] : true };
}

const LISTEN = new Set(["PermissionRequest", "StopFailure", "PreCompact", "PostCompact", "SessionStart", "SessionEnd", "SubagentStart", "SubagentStop"]);

function record(input) {
  const prompt = typeof input.prompt === "string" ? input.prompt : null;
  return {
    pane: process.env.TMUX_PANE || null,
    session_id: input.session_id ?? null,
    transcript_path: input.transcript_path ?? null,
    event: input.hook_event_name ?? null,
    notification_type: input.notification_type ?? null,
    tool_name: input.tool_name ?? null,
    tool_input: input.tool_name === "AskUserQuestion" ? (input.tool_input ?? null) : null,
    send_to: sendTarget(input),
    // An ask that wants an answer is sent with notify_when_idle (coordination rule); only those start a "waiting on" chip.
    send_wants_reply: input.tool_name === "SendMessage" && input.tool_input && input.tool_input.notify_when_idle === true,
    agent_id: typeof input.agent_id === "string" ? input.agent_id : null,
    // The listening hooks (2026-11-05): a few short words only, never content.
    ...(LISTEN.has(input.hook_event_name) ? { extra: Object.fromEntries(["error", "error_type", "source", "trigger", "reason", "agent_type"]
      .filter((k) => typeof input[k] === "string").map((k) => [k, input[k].slice(0, 40)])) } : {}),
    // StopFailure: a plan limit and a per-minute 429 both give error "rate_limit" (measured 2026-11-05, 2.1.285, mock API);
    // only the synthetic error text tells them apart. A yes/no is kept, never the text.
    ...(input.hook_event_name === "StopFailure" && typeof input.last_assistant_message === "string"
      ? { plan_limit: PLAN_LIMIT.test(input.last_assistant_message), ...tooOld(input.last_assistant_message) } : {}),
    // Stop: which sign-off the reply ended on (compact | clear | switch | not_ready | null), never the reply text
    // (Integrator 2026-11-05 10:21 PM CST; the flush and the compact check read it).
    ...(input.hook_event_name === "Stop" && typeof input.last_assistant_message === "string"
      ? { signoff: signoffOf(input.last_assistant_message) } : {}),
    // Stop: counts only, never contents (2026-11-05): background tasks and session crons still live at the turn's end
    // (lib/bgtasks.js bgCount, lib/schedules.js withStopCrons), and whether a Stop hook already sent this turn back
    // once (stop_hook_active: such a Stop cannot be sent back again by the project's sign-off gate; lib/turns.js stopSignoff).
    // An Artifact publish's auto-armed watch is the harness's, never the lane's (lib/bgtasks.js harnessOwned): left out.
    ...(input.hook_event_name === "Stop" && Array.isArray(input.background_tasks) ? { bg_tasks: laneTasks(input.background_tasks).length } : {}),
    // Which tasks, never their command text (ruled 11-19, ghost tasks a lane can't close): each entry's
    // id / type / status words, its description (12-07) and its key names, so a task Claude Code still lists can be named.
    ...(input.hook_event_name === "Stop" && Array.isArray(input.background_tasks) && laneTasks(input.background_tasks).length
      ? { bg_list: laneTasks(input.background_tasks).slice(0, 10).map(bgShape) } : {}),
    ...(input.hook_event_name === "Stop" && Array.isArray(input.session_crons) ? { crons: input.session_crons.length } : {}),
    ...(input.hook_event_name === "Stop" && typeof input.stop_hook_active === "boolean" ? { hook_active: input.stop_hook_active } : {}),
    prompt_head: prompt === null ? null : prompt.slice(0, PROMPT_HEAD),
    from_peer: prompt === null ? false : prompt.trimStart().startsWith(PEER_PREFIX),
    ts: new Date().toISOString(),
  };
}

// The lane's own background tasks: the harness's Artifact watches dropped. A broken require keeps them all (the old count).
function laneTasks(tasks) {
  try {
    const { harnessOwned } = createRequire(import.meta.url)("../src/lib/bgtasks.js");
    return tasks.filter((t) => !harnessOwned(t));
  } catch { return tasks; }
}

function bgShape(t) {
  if (!t || typeof t !== "object") return { kind: typeof t };
  const word = (v) => (typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? String(v).slice(0, 40) : undefined);
  const out = { keys: Object.keys(t).slice(0, 20) };
  for (const k of ["id", "task_id", "taskId", "shell_id", "type", "kind", "status", "state", "started_at", "startedAt"]) if (word(t[k]) !== undefined) out[k] = word(t[k]);
  // The task's one-line description (the agent's own summary, the name the bar shows), never its command (12-07).
  if (typeof t.description === "string" && t.description.trim()) out.description = t.description.trim().replace(/\s+/g, " ").slice(0, 80);
  return out;
}

function write(raw) {
  try {
    const input = JSON.parse(raw);
    if (!input || typeof input !== "object" || Array.isArray(input)) return;
    const file = process.env.CR_EVENTS_FILE || join(crHome(homedir()), "events", "events.jsonl");
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    appendFileSync(file, JSON.stringify(record(input)) + "\n", { mode: 0o600 });
  } catch {
    // never surface anything to Claude Code
  }
}

try {
  const chunks = [];
  process.stdin.on("data", (c) => chunks.push(c));
  process.stdin.on("end", () => { write(Buffer.concat(chunks).toString("utf8")); process.exit(0); });
  process.stdin.on("error", () => process.exit(0));
} catch {
  process.exit(0);
}
