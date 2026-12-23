#!/usr/bin/env node
// cr-message: the PreToolUse hook on SendMessage (SPEC § Agent lookup › The SendMessage check; § Proposals (g) step 1,
// his yes 2026-12-10 7:21 PM CST). ListAgents lists every session the account ever had, names repeat and a name goes
// stale at a restart or a clear, so a message sent to an agent's key, letter or old name can reach no one. This checks
// the `to` against the roster's live sessions (cr-agents.mjs readRows, read fresh) before the send:
//   - names a roster agent by its live session's name → allowed
//   - names a roster agent another way (key, letter, name, an old session name) → refused with the name to send to
//   - names a roster agent that is not running → refused: a message would reach no one
//   - "<agent>@<Mac>" for another Mac → refused: SendMessage reaches this Mac only (hooks/cr-send.mjs is the way to another Mac)
//   - names nothing on the roster → allowed (a peer this Mac does not manage), unless it reads as a linked Mac or one
//     of its agents ("LBC Graphics Mac" for Graphics@LBC Graphics Mac Mini) and no live session here has that name:
//     refused ONCE per session and name with the cr-send line; the same send again passes (it may be a helper's name)
// Two checks read the message itself (moved from the desk Mac's project guard, 2026-12-16; SPEC § Agent lookup):
//   - a `to` carrying an HTML-escaped "&" (&amp;) → refused: such a send is accepted and reaches no one (measured)
//   - a message asking the recipient who it is ("who are you?", "which lane are you", "identify yourself") → refused
//     with the cr-agents lines that answer it locally. Lines starting ">", backticked spans and fenced blocks are
//     skipped first, so quoting the rule or a transcript passes.
// A no-op in a project that has its own SendMessage guard in .claude/settings.json or settings.local.json (the
// Integrator's condition 2026-12-10: one send never gets two different refusals). Any error allows the send: the
// check may never be the reason a message is lost.
// Tests: test/cr-message.test.js (CR_CONFIG_FILE, CR_SESSIONS_DIR, CR_TMUX, CR_HOSTNAME, CR_SEND_SOCK as cr-agents; CR_MESSAGE_DIR).

import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readRows, match, preferLive, splitAddress, line, askApp, farRows } from "./cr-agents.mjs";
import { createRequire as homeRequire } from "node:module";
const { crHome } = homeRequire(import.meta.url)("../src/lib/home.js"); // the app's home folder (src/lib/home.js)

const norm = (s) => String(s ?? "").trim().toLowerCase().replace(/\s+/g, " ");

// True when the project's own settings guard SendMessage with a hook that is not this one.
export function projectGuards(dir) {
  for (const f of ["settings.json", "settings.local.json"]) {
    let s;
    try { s = JSON.parse(readFileSync(join(dir, ".claude", f), "utf8")); } catch { continue; }
    const pre = s && s.hooks && Array.isArray(s.hooks.PreToolUse) ? s.hooks.PreToolUse : [];
    for (const e of pre) {
      if (!e || typeof e.matcher !== "string" || !e.matcher.includes("SendMessage")) continue;
      const cmds = Array.isArray(e.hooks) ? e.hooks.map((h) => String((h && h.command) || "")) : [];
      if (cmds.some((c) => !c.includes("cr-message.mjs"))) return true;
    }
  }
  return false;
}

const ASKS = [
  /who\s+are\s+you\s*[?.!]/i, /who\s+are\s+you\s*$/im, /wh(?:ich|at)\s+(?:lane|agent)\s+(?:are|is)\s+(?:you|this)/i,
  /wh(?:ich|at)\s+(?:lane|agent)\s+am\s+i\s+(?:talking|speaking)\s+to/i, /what(?:'s|\s+is)\s+your\s+(?:lane|agent\s+name)/i,
  /your\s+lane\s+letter/i, /are\s+you\s+lane\s+[a-z]\b/i, /identify\s+yourself/i, /confirm\s+(?:your|which)\s+(?:lane|agent)/i,
];
export const ESCAPED = /&(?:amp|#38|#x26);/i;
// The text with quoted lines, fenced blocks and backticked spans removed (fences first: the inline rule would eat them).
export function unquoted(message) {
  const body = String(message ?? "").split("\n").filter((l) => !l.trimStart().startsWith(">")).join("\n");
  return body.replace(/```[\s\S]*?```/g, " ").replace(/`[^`]*`/g, " ");
}
// The refusal for what the message itself says (an escaped `to`, an identity ask), or null.
export function textVerdict(to, message) {
  if (ESCAPED.test(String(to ?? ""))) return `the recipient name is HTML-escaped (${to}), so the send would be accepted and reach no one. Send to the raw "&", exactly as ListAgents printed the name.`;
  const body = unquoted(message);
  const hit = ASKS.map((re) => body.match(re)).find(Boolean);
  if (!hit) return null;
  return `this message asks a peer who it is ("${hit[0].trim()}"). Answer it here instead, without spending the peer's turn: node ${CMD} resolve <agent> (someone else's live address) or node ${CMD} who (your own). Names change at a restart or a clear, so a peer's self-report is the weaker answer. Quoting the phrase? Put it after a leading ">" or in backticks.`;
}
const CMD = JSON.stringify(fileURLToPath(new URL("./cr-agents.mjs", import.meta.url)));

// The verdict for one `to`. → null (allow) or the reason to refuse.
export function verdict(to, rows, device) {
  const { word, mac } = splitAddress(to);
  if (!word) return null;
  if (mac && norm(mac) !== norm(device)) return `${word} is on ${mac}, not this Mac (${device}). SendMessage reaches this Mac only: another Mac's agent takes hooks/cr-send.mjs "${word}@${mac}", where the user turned that on.`;
  const hit = match(rows, word, { exact: true });
  if (!hit.length) return null;
  if (hit.some((r) => r.live && r.session && norm(r.session) === norm(word))) return null;
  const left = preferLive(hit);
  if (left.length > 1) return `"${word}" names ${left.length} agents. Send to one of these:\n${left.map(line).join("\n")}`;
  return `"${word}" is not the name of a running session. ${line(left[0])}`;
}

// A name that matches nothing here but reads as a linked Mac's agent, or as that Mac itself. macs: askApp's; liveNames:
// the (normalised) names of every live session on this Mac. → null or the reason to refuse.
export function farVerdict(to, macs, liveNames, device) {
  const { word, mac } = splitAddress(to);
  const w = norm(word);
  if (!w || mac || liveNames.has(w)) return null;
  const open = (macs || []).filter((m) => !m.gone);
  const how = (rs) => rs.map((r) => `${r.key}@${r.mac} (${r.label})`).join(", ");
  const tail = `SendMessage reaches this Mac (${device}) only: another Mac's agent takes hooks/cr-send.mjs "<agent>@<Mac>" --file <text file>, and hooks/cr-agents.mjs resolve "<agent>@<Mac>" says whether it is idle. If you do mean a helper or session of your own with this name, send again: this stops a name only once.`;
  const agents = open.flatMap(farRows).filter((r) => norm(r.key) === w || norm(r.name) === w || norm(r.label) === w);
  if (agents.length) return `"${word}" is no session on this Mac. It reads as ${how(agents)}. ${tail}`;
  const near = open.filter((m) => { const n = norm(m.name); return n === w || (w.length >= 4 && n.length >= 4 && (n.startsWith(w) || w.startsWith(n))); });
  if (near.length) return `"${word}" is no session on this Mac. It reads as the linked Mac ${near.map((m) => m.name).join(" or ")}, whose agents are: ${how(near.flatMap(farRows)) || "none shared"}. ${tail}`;
  return null;
}

// The names of every live Claude Code session on this Mac (any project, roster or not).
function liveNames(dir) {
  const out = new Set();
  let files = [];
  try { files = readdirSync(dir); } catch { return out; }
  for (const f of files) {
    const m = f.match(/^(\d+)\.json$/);
    if (!m) continue;
    try { process.kill(Number(m[1]), 0); } catch (e) { if (!e || e.code !== "EPERM") continue; }
    try { const s = JSON.parse(readFileSync(join(dir, f), "utf8")); if (s && typeof s.name === "string") out.add(norm(s.name)); } catch {}
  }
  return out;
}

// True the first time this session sends to this name (the far refusal is said once).
function firstRefusal(dir, sid, to) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const p = join(dir, String(sid || "x").replace(/[^A-Za-z0-9-]/g, "_"));
  let seen = [];
  try { seen = JSON.parse(readFileSync(p, "utf8")); } catch {}
  if (!Array.isArray(seen)) seen = [];
  if (seen.includes(norm(to))) return false;
  writeFileSync(p, JSON.stringify([...seen, norm(to)].slice(-50)));
  return true;
}

async function main(raw, env) {
  let input;
  try { input = JSON.parse(raw); } catch { return; }
  if (!input || input.tool_name !== "SendMessage") return;
  const to = input.tool_input && input.tool_input.to;
  if (typeof to !== "string" || !to.trim()) return;
  const dir = env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
  if (projectGuards(dir)) return;
  let why = textVerdict(to, input.tool_input.message);
  if (why) { deny(why); return; }
  const { rows, device } = readRows(env);
  why = verdict(to, rows, device);
  if (!why && !match(rows, splitAddress(to).word, { exact: true }).length) {
    const app = await askApp(env, 1200);
    why = app && !app.off ? farVerdict(to, app.macs, liveNames(env.CR_SESSIONS_DIR || join(homedir(), ".claude", "sessions")), device) : null;
    if (why && !firstRefusal(env.CR_MESSAGE_DIR || join(crHome(homedir()), "selfclear", "message-once"), input.session_id, to)) why = null;
  }
  if (why) deny(why);
}
function deny(why) {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: `Control Room: ${why}` } }) + "\n");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  let raw = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (c) => { raw += c; });
  process.stdin.on("end", () => { main(raw, process.env).catch(() => { /* any error: allow */ }).then(() => process.exit(0)); });
}
