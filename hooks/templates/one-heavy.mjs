#!/usr/bin/env node
// Template "oneHeavy" (keeper hook-templates.md), on PreToolUse for Bash: a heavy job (a type check, a test suite, a
// build) started without the one-at-a-time runner is refused with the line that runs it through run-one.mjs, so two
// agents never run two heavy jobs at once. Options: commands (regexes, each tested against the start of one simple
// command; default below), maxHeapMb (refuse a --max-old-space-size above it; unset = no limit).
// Passes: anything already through run-one.mjs, a mention of those words that is not the start of a command (grep,
// a commit message), `--version`.
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { main, deny, segments, leadingEnv, regex } from "./_lib.mjs";

export const DEFAULT_COMMANDS = [
  String.raw`^(npx |pnpm (exec |dlx )?|yarn |bunx )?(tsc|vitest|jest|mocha|playwright test|next build|vite build|webpack)\b`,
  String.raw`^(npm|pnpm|yarn|bun) (run )?(test|build|typecheck)\b`,
  String.raw`^npm (run-script |run )?(test|build)\b`,
];
const RUNNER = join(dirname(fileURLToPath(import.meta.url)), "run-one.mjs");
const nodeCmd = () => (process.versions.electron ? `ELECTRON_RUN_AS_NODE=1 "${process.execPath}"` : `"${process.execPath}"`);

export function check(command, opts) {
  const pats = (Array.isArray(opts.commands) && opts.commands.length ? opts.commands : DEFAULT_COMMANDS).map((s) => regex(s)).filter(Boolean);
  const cap = Number(opts.maxHeapMb) > 0 ? Number(opts.maxHeapMb) : 0;
  for (const seg of segments(command)) {
    const w = leadingEnv(seg).rest;
    if (!w.length) continue;
    if (w.slice(0, 3).some((x) => /(^|\/)run-one\.mjs$/.test(x))) continue;
    if (cap) {
      const heap = seg.join(" ").match(/--max-old-space-size=(\d+)/);
      if (heap && Number(heap[1]) > cap) return { heap: Number(heap[1]), cap };
    }
    if (w.includes("--version") || w.includes("-v")) continue;
    const line = w.join(" ");
    if (pats.some((p) => p.test(line))) return { job: line.slice(0, 200) };
  }
  return null;
}

export function decide(input, opts) {
  if (input.tool_name !== "Bash") return null;
  const hit = check((input.tool_input || {}).command, opts);
  if (!hit) return null;
  if (hit.heap) return deny(`Refused: a memory limit of ${hit.heap} MB is above this Mac's cap of ${hit.cap} MB.`);
  return deny(`Heavy jobs run one at a time on this Mac. Put ${nodeCmd()} "${RUNNER}" in front of the command ` +
    `(${hit.job}), keeping its own quoting. It waits for any other heavy job to finish first.`);
}

main(import.meta, "oneHeavy", decide);
