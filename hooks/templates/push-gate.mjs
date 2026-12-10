#!/usr/bin/env node
// Template "pushGate" (keeper hook-templates.md), on PreToolUse for Bash: before an agent's `git push`, run the
// user's own check (their tests, a linter, a build) in that repo; a non-zero exit refuses the push with the check's
// last lines. A written rule ("tests pass before a push") is advice; this is the shell refusing.
// Options: gate (the check, one shell command, run with /bin/sh in the repo; unset = this hook does nothing),
// timeoutSec (default 120, at most 540; the settings group's timeout must be longer). A check that runs out of time
// refuses too. Gates agents only: the user's own pushes from a terminal pass through nothing.
import { spawnSync } from "node:child_process";
import { main, deny, segments, leadingEnv, expand } from "./_lib.mjs";

// The repo folder a push names (git -C <dir> push …), cwd when none; null when no segment is a push.
export function pushDir(command, cwd) {
  for (const seg of segments(command)) {
    const w = leadingEnv(seg).rest;
    if (w[0] !== "git") continue;
    let i = 1, dir = cwd;
    while (i < w.length && (w[i] === "-C" || w[i] === "-c")) { if (w[i] === "-C") dir = expand(w[i + 1] || "", dir); i += 2; }
    if (w[i] === "push") return dir;
  }
  return null;
}

export const limit = (opts) => Math.min(540, Math.max(5, Number(opts.timeoutSec) || 120));

export function decide(input, opts, run = (gate, cwd, ms) => spawnSync("/bin/sh", ["-c", gate], { cwd, timeout: ms, encoding: "utf8", maxBuffer: 8 << 20 })) {
  if (input.tool_name !== "Bash" || typeof opts.gate !== "string" || !opts.gate.trim()) return null;
  const dir = pushDir((input.tool_input || {}).command, input.cwd || process.cwd());
  if (!dir) return null;
  const r = run(opts.gate, dir, limit(opts) * 1000);
  if (r && r.status === 0) return null;
  const tail = String(((r && r.stdout) || "") + ((r && r.stderr) || "")).trimEnd().split("\n").slice(-15).join("\n").slice(-1500);
  const what = r && r.error && r.error.code === "ETIMEDOUT" ? `ran past ${limit(opts)} s` : `failed (exit ${r ? r.status : "?"})`;
  return deny(`Push refused: the check before every push (${opts.gate}) ${what}. Fix it and push again; never ` +
    `push around it.\n${tail}`);
}

main(import.meta, "pushGate", (input, opts) => decide(input, opts), 545 * 1000);
