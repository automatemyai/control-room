// Adds Control Room's self-clear advice hook (cr-context.mjs) and its observe-only hooks for the events Claude Code reports itself: PermissionRequest, StopFailure, PreCompact, PostCompact, SessionStart, SessionEnd,
// SubagentStart, SubagentStop. Each runs hooks/cr-hook.mjs async (it only appends a line to the events log; it never
// answers or blocks), the SendMessage check (cr-message.mjs) and the read gate (cr-canon.mjs) when missing. Backs up ~/.claude/settings.json first and keeps every other key. Re-running adds nothing twice.
// Agents pick the hooks up when they restart. The command names this checkout's hooks/cr-hook.mjs and the node that
// runs this script (Homebrew's stable link when that is the one, so a node upgrade does not break it); an existing
// cr-hook.mjs entry counts as already there, whatever path it was written with.
import { readFileSync, writeFileSync, copyFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const EVENTS = ["PermissionRequest", "StopFailure", "PreCompact", "PostCompact", "SessionStart", "SessionEnd", "SubagentStart", "SubagentStop", "PermissionDenied", "PostToolUseFailure"];
const HOOK = join(dirname(dirname(fileURLToPath(import.meta.url))), "hooks", "cr-hook.mjs");
const sameFile = (a, b) => { try { return realpathSync(a) === realpathSync(b); } catch { return false; } };
// Run by the app's own binary (a copy from the disk image: `ELECTRON_RUN_AS_NODE=1 "<app>/Contents/MacOS/Electron"`), the
// hook command must say so too, or Claude Code would open a second app instead of running the script.
const q = (p) => (/[\s"'$`\\]/.test(p) ? JSON.stringify(p) : p);
const NODE = process.versions.electron ? `ELECTRON_RUN_AS_NODE=1 ${q(process.execPath)}`
  : q(["/opt/homebrew/bin/node", "/usr/local/bin/node"].find((p) => sameFile(p, process.execPath)) || process.execPath);
const CMD = `${NODE} ${JSON.stringify(HOOK)}`;
const file = join(homedir(), ".claude", "settings.json");
const text = readFileSync(file, "utf8");
const cfg = JSON.parse(text);
const backup = `${file}.before-cr-listen-${Date.now()}`;
copyFileSync(file, backup);
cfg.hooks = cfg.hooks || {};
const added = [];
for (const ev of EVENTS) {
  const list = (cfg.hooks[ev] = cfg.hooks[ev] || []);
  if (list.some((g) => (g.hooks || []).some((h) => /cr-hook\.mjs/.test(h.command || "")))) continue;
  list.push({ hooks: [{ type: "command", command: CMD, timeout: 5, async: true }] });
  added.push(ev);
}
// The self-clear advice hook (cr-context.mjs, SPEC "Self-clear"): not async, its output is the advice. Silent unless
// config.json selfClear.on, so adding it changes nothing for a user who has not turned self-clear on.
const CTX = join(dirname(HOOK), "cr-context.mjs");
for (const [ev, matcher] of [["UserPromptSubmit", null], ["PostToolUse", "*"]]) {
  const list = (cfg.hooks[ev] = cfg.hooks[ev] || []);
  if (list.some((g) => (g.hooks || []).some((h) => /cr-context\.mjs/.test(h.command || "")))) continue;
  list.push({ ...(matcher ? { matcher } : {}), hooks: [{ type: "command", command: `${NODE} ${JSON.stringify(CTX)}`, timeout: 5 }] });
  added.push(`${ev} (self-clear advice)`);
}
// The SendMessage check (cr-message.mjs, SPEC "Agent lookup"): in the install snippet since 2026-12-10, so a Mac wired
// before then lacks it. It can refuse a send that would reach no one; any error lets the send through.
const MSG = join(dirname(HOOK), "cr-message.mjs");
{
  const list = (cfg.hooks.PreToolUse = cfg.hooks.PreToolUse || []);
  if (!list.some((g) => (g.hooks || []).some((h) => /cr-message\.mjs/.test(h.command || "")))) {
    list.push({ matcher: "SendMessage", hooks: [{ type: "command", command: `${NODE} ${JSON.stringify(MSG)}`, timeout: 5 }] });
    added.push("PreToolUse SendMessage (message check)");
  }
}
// The read gate (cr-canon.mjs, SPEC "Self-clear › The read gate"): off unless a project lists `reads` in
// selfClear.projects, so adding it changes nothing until then. Any error allows.
const CANON = join(dirname(HOOK), "cr-canon.mjs");
for (const [ev, matcher] of [["SessionStart", "compact|resume|clear"], ["PostToolUse", "Read|Bash"], ["PreToolUse", "Edit|Write|NotebookEdit|SendMessage"]]) {
  const list = (cfg.hooks[ev] = cfg.hooks[ev] || []);
  if (list.some((g) => (g.hooks || []).some((h) => /cr-canon\.mjs/.test(h.command || "")))) continue;
  list.push({ matcher, hooks: [{ type: "command", command: `${NODE} ${JSON.stringify(CANON)}`, timeout: 5 }] });
  added.push(`${ev} (read gate)`);
}
writeFileSync(file, JSON.stringify(cfg, null, 2) + (text.endsWith("\n") ? "\n" : ""));
console.log(added.length ? `Added: ${added.join(", ")}` : "Nothing to add (already there).");
console.log(`Backup: ${backup}`);
