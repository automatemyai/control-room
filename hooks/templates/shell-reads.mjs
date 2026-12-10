#!/usr/bin/env node
// Template "shellReads" (keeper hook-templates.md), on PreToolUse for Bash: a plain shell read of a file in the
// agent's own folder (head, tail, less, more, sed -n) is steered to the Read tool. Read is usually pre-approved; the
// same read through the shell can stop for a permission ask (or an auto-mode check) and stall the agent.
// Refuses ONLY one simple command (no pipe, chain, redirect or substitution) whose reader's file arguments all exist
// inside the folder. Searches (grep, rg), cat, pipelines and files elsewhere pass untouched.
import { existsSync, realpathSync } from "node:fs";
import { join, isAbsolute, sep } from "node:path";
import { main, deny, segments, expand } from "./_lib.mjs";

const READERS = new Set(["head", "tail", "less", "more"]);
const COMPOUND = ["|", ";", "&&", "||", ">", "<", "$(", "`", "\n"];
const real = (p) => { try { return realpathSync(p); } catch { return p; } };

export function steer(command, root) {
  const cmd = String(command || "").trim();
  if (!cmd || !root || COMPOUND.some((t) => cmd.includes(t))) return false;
  const seg = segments(cmd);
  if (seg.length !== 1) return false;
  const [verb, ...rest] = seg[0];
  if (verb === "sed") { if (!rest.includes("-n")) return false; } else if (!READERS.has(verb)) return false;
  const base = real(root);
  const files = rest.filter((w) => !w.startsWith("-")).map((w) => (isAbsolute(w) || w.startsWith("~/") ? expand(w) : join(root, w))).filter((p) => existsSync(p));
  return files.length > 0 && files.every((p) => { const r = real(p); return r === base || r.startsWith(base + sep); });
}

export function decide(input) {
  if (input.tool_name !== "Bash") return null;
  const root = input.cwd || process.env.CLAUDE_PROJECT_DIR || "";
  if (!steer((input.tool_input || {}).command, root)) return null;
  return deny("Use the Read tool for this (offset and limit for a slice): it reads files in this folder without a " +
    "permission stop. Searches (grep) are fine in the shell.");
}

main(import.meta, "shellReads", decide);
