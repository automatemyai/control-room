#!/usr/bin/env node
// cr-caps: the live half of start-file caps (keeper lean-start.md § Size caps, step 5). Claude Code runs it on
// PostToolUse for Write|Edit|MultiEdit. When the file just written is in ~/.control-room/config.json startCaps.files
// and is now over its cap, it tells the agent at once to move detail out before it finishes. It WARNS, never blocks:
// a hard stop could cut a handoff off halfway through saving. Optional: the keeper wires it only on the user's yes.
//
// Silent when: caps are off or unset, the file is not capped, it is within its cap, or anything fails (fails open,
// exits 0). CR_CONFIG_FILE overrides the config path (tests).

import { readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const bail = setTimeout(() => process.exit(0), 3000);
bail.unref();

const HOME = homedir();
const CONFIG = process.env.CR_CONFIG_FILE || join(HOME, ".control-room", "config.json");

const expand = (p) => (p.startsWith("~/") ? join(HOME, p.slice(2)) : p);
const real = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
const n = (x) => Number(x).toLocaleString("en-US");

export function warningFor(input, cfg) {
  const sc = cfg && cfg.startCaps;
  if (!sc || sc.on === false || !Array.isArray(sc.files) || !input) return null;
  const fp = input.tool_input && input.tool_input.file_path;
  if (typeof fp !== "string" || !fp) return null;
  const target = real(fp);
  const hit = sc.files.find((f) => f && typeof f.path === "string" && f.cap > 0 && real(expand(f.path)) === target);
  if (!hit) return null;
  const len = readFileSync(target, "utf8").length;
  if (len <= hit.cap) return null;
  const msg = `${hit.path} is now ${n(len)} characters; its start cap is ${n(hit.cap)} (every fresh start reads it). ` +
    `Before you finish this turn, move detail out of it (into a task doc it points to) until it is under the cap. ` +
    `Finish saving what you were saving first. Never raise the cap yourself: only the user does.`;
  return { hookSpecificOutput: { hookEventName: input.hook_event_name || "PostToolUse", additionalContext: msg } };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const chunks = [];
  process.stdin.on("data", (c) => chunks.push(c));
  process.stdin.on("end", () => {
    try {
      const out = warningFor(JSON.parse(Buffer.concat(chunks).toString("utf8")), JSON.parse(readFileSync(CONFIG, "utf8")));
      if (out) process.stdout.write(JSON.stringify(out) + "\n");
    } catch {}
    process.exit(0);
  });
}
