#!/usr/bin/env node
// Template "oneHeavy" (keeper hook-templates.md), on PreToolUse for Bash: a heavy job (a type check, a test suite, a
// build) started without the one-at-a-time runner is refused with the line that runs it through run-one.mjs, so two
// agents never run two heavy jobs at once.
// Options: commands (regexes, each tested against the start of one simple command after it is normalised, below;
// default list below), maxHeapMb (refuse a --max-old-space-size above it; unset = no limit), runners (base names of
// the project's own runners that count as run-one, e.g. "heavy.sh"), devServer: { door } (refuse starting a dev
// server, runner or not, and give the door line that brings up the shared one).
// Normalising: leading NAME=value, env, time, exec, nice, nohup are dropped; npx/bunx/pnpm exec|dlx give their tool;
// `node path/to/tsc` gives `tsc`; npm/pnpm/yarn/bun drop flags and `--prefix X` / `-C X`. `bash -c '<text>'` and
// `eval <text>` are checked as commands, since that text runs.
// Passes: anything already through a runner, a mention of those words that is not the start of a command (grep,
// a commit message), `--version`.
import { dirname, join, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { main, deny, segments, leadingEnv, regex } from "./_lib.mjs";

export const DEFAULT_COMMANDS = [
  String.raw`^(npx |pnpm (exec |dlx )?|yarn |bunx )?(tsc|vitest|jest|mocha|playwright test|next build|vite build|webpack)\b`,
  String.raw`^(npm|pnpm|yarn|bun) (run )?(test|build|typecheck)\b`,
  String.raw`^npm (run-script |run )?(test|build)\b`,
];
const RUNNER = join(dirname(fileURLToPath(import.meta.url)), "run-one.mjs");
const nodeCmd = () => (process.versions.electron ? `ELECTRON_RUN_AS_NODE=1 "${process.execPath}"` : `"${process.execPath}"`);
const WRAPPERS = new Set(["env", "time", "exec", "nohup", "command"]);
const SHELLS = new Set(["bash", "sh", "zsh"]);
const TOOLS = new Set(["tsc", "vitest", "jest", "mocha", "playwright", "next", "vite", "webpack"]);
const PMS = new Set(["npm", "pnpm", "yarn", "bun"]);

// One simple command's words → the words a heavy-job pattern is tested against (see the header).
export function normalize(words) {
  let w = leadingEnv(words).rest;
  for (;;) {
    if (!w.length) return w;
    const b = basename(w[0]);
    if (WRAPPERS.has(b)) { w = w.slice(1); while (w.length && w[0].startsWith("-")) w = w.slice(1); w = leadingEnv(w).rest; continue; }
    if (b === "nice") { let i = 1; while (i < w.length && w[i].startsWith("-")) i += w[i] === "-n" ? 2 : 1; w = w.slice(i); continue; }
    break;
  }
  const b = basename(w[0]);
  if (b === "npx" || b === "bunx" || (b === "pnpm" && (w[1] === "exec" || w[1] === "dlx"))) {
    const rest = w.slice(b === "pnpm" ? 2 : 1);
    const i = rest.findIndex((x) => !x.startsWith("-"));
    return i < 0 ? [b] : [b, ...normalize(rest.slice(i))];
  }
  if (b === "node") {
    const i = w.findIndex((x, j) => j > 0 && !x.startsWith("-"));
    const tool = i > 0 ? basename(w[i]).replace(/\.(m?js|cjs)$/, "") : "";
    return TOOLS.has(tool) ? [tool, ...w.slice(i + 1)] : w;
  }
  if (TOOLS.has(b)) return [b, ...w.slice(1)];
  if (PMS.has(b)) {
    const out = [b];
    for (let i = 1; i < w.length; i++) {
      if (w[i] === "--prefix" || w[i] === "-C" || w[i] === "--cwd" || w[i] === "--filter") { i++; continue; }
      if (!w[i].startsWith("-")) out.push(w[i]);
    }
    return out;
  }
  return w;
}

// The words after a runner, or null when the command does not go through one.
function afterRunner(w, runners) {
  for (let i = 0; i < Math.min(w.length, 4); i++) {
    const b = basename(w[i]);
    if (b === "run-one.mjs" || runners.includes(b)) return w.slice(i + 1);
    // Before the runner: the program that runs it (node, a shell, Electron as node) and its flags.
    if (i > 0 && !(b === "node" || SHELLS.has(b) || w[i].startsWith("-"))) return null;
  }
  return null;
}

const isDev = (n) => (["npx", "bunx", "pnpm"].includes(n[0]) && n[1] === "next" ? isDev(n.slice(1)) : false) || (n[0] === "next" && n[1] === "dev") || (PMS.has(n[0]) && (n[1] === "dev" || (n[1] === "run" && n[2] === "dev")));

// Text a shell runs as a command: `bash -c '<text>'`, `eval <text…>`.
function fedText(n) {
  if (SHELLS.has(n[0])) { const i = n.findIndex((x, j) => j > 0 && /^-[a-z]*c[a-z]*$/.test(x)); return i > 0 && n[i + 1] ? n[i + 1] : null; }
  if (n[0] === "eval") return n.slice(1).join(" ");
  return null;
}

export function check(command, opts, depth = 0) {
  const pats = (Array.isArray(opts.commands) && opts.commands.length ? opts.commands : DEFAULT_COMMANDS).map((s) => regex(s)).filter(Boolean);
  const cap = Number(opts.maxHeapMb) > 0 ? Number(opts.maxHeapMb) : 0;
  const runners = Array.isArray(opts.runners) ? opts.runners.map(String) : [];
  const door = opts.devServer && typeof opts.devServer === "object" && typeof opts.devServer.door === "string" ? opts.devServer.door : "";
  for (const seg of segments(command)) {
    if (!leadingEnv(seg).rest.length) continue;
    if (cap) {
      const heap = seg.join(" ").match(/--max-old-space-size=(\d+)/);
      if (heap && Number(heap[1]) > cap) return { heap: Number(heap[1]), cap };
    }
    const via = afterRunner(leadingEnv(seg).rest, runners);
    const n = normalize(via || seg);
    if (door && isDev(n)) return { dev: door };
    if (via) continue;
    const fed = depth < 3 && fedText(n);
    if (fed) { const hit = check(fed, opts, depth + 1); if (hit) return hit; continue; }
    if (n.includes("--version") || n.includes("-v")) continue;
    const line = n.join(" ");
    if (pats.some((p) => p.test(line))) return { job: line.slice(0, 200) };
  }
  return null;
}

export function decide(input, opts) {
  if (input.tool_name !== "Bash") return null;
  const hit = check((input.tool_input || {}).command, opts);
  if (!hit) return null;
  if (hit.heap) return deny(`Refused: a memory limit of ${hit.heap} MB is above this Mac's cap of ${hit.cap} MB.`);
  if (hit.dev) return deny(`Agents never start their own dev server; one shared one serves this project. Bring it up (or find it already running) with:\n  ${hit.dev}\nNever stop it.`);
  return deny(`Heavy jobs run one at a time on this Mac. Put ${nodeCmd()} "${RUNNER}" in front of the command ` +
    `(${hit.job}), keeping its own quoting. It waits for any other heavy job to finish first.`);
}

main(import.meta, "oneHeavy", decide);
