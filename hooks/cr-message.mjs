#!/usr/bin/env node
// cr-message: the PreToolUse hook on SendMessage (SPEC § Agent lookup › The SendMessage check; § Proposals (g) step 1,
// his yes 2026-12-10 7:21 PM CST). ListAgents lists every session the account ever had, names repeat and a name goes
// stale at a restart or a clear, so a message sent to an agent's key, letter or old name can reach no one. This checks
// the `to` against the roster's live sessions (cr-agents.mjs readRows, read fresh) before the send:
//   - names a roster agent by its live session's name → allowed
//   - names a roster agent another way (key, letter, name, an old session name) → refused with the name to send to
//   - names a roster agent that is not running → refused: a message would reach no one
//   - "<agent>@<Mac>" for another Mac → refused: SendMessage reaches this Mac only (hooks/cr-send.mjs is the way to another Mac)
//   - names nothing on the roster → allowed (a peer this Mac does not manage)
// A no-op in a project that has its own SendMessage guard in .claude/settings.json or settings.local.json (the
// Integrator's condition 2026-12-10: one send never gets two different refusals). Any error allows the send: the
// check may never be the reason a message is lost.
// Tests: test/cr-message.test.js (CR_CONFIG_FILE, CR_SESSIONS_DIR, CR_TMUX, CR_HOSTNAME as cr-agents).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readRows, match, preferLive, splitAddress, line } from "./cr-agents.mjs";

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

function main(raw, env) {
  let input;
  try { input = JSON.parse(raw); } catch { return; }
  if (!input || input.tool_name !== "SendMessage") return;
  const to = input.tool_input && input.tool_input.to;
  if (typeof to !== "string" || !to.trim()) return;
  const dir = env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
  if (projectGuards(dir)) return;
  const { rows, device } = readRows(env);
  const why = verdict(to, rows, device);
  if (!why) return;
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: `Control Room: ${why}` } }) + "\n");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  let raw = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (c) => { raw += c; });
  process.stdin.on("end", () => { try { main(raw, process.env); } catch { /* any error: allow */ } process.exit(0); });
}
