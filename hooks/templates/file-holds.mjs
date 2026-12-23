#!/usr/bin/env node
// Template "fileHolds" (keeper hook-templates.md), on PreToolUse and PostToolUse for the editing tools: one agent may
// not edit a file another agent holds, unless the holder lent it. Two agents editing one file at once can each erase
// the other's change (seen on the desk Mac 2026-10-08: both copies briefly held neither change). A lease lock: a hold
// lasts only while the holder's change is unshipped, and the holder can lend it for a few minutes.
//
// An agent HOLDS a file in a listed project when:
//   - it edited the file (recorded on PostToolUse) and the file still differs from HEAD. A commit touching the file
//     after the hold was taken ends it for good, so a later edit (by anyone, or through Bash) never revives it; or
//   - the project's owners file (JSON { "<path relative to the project>": "<AGENT>" }) names it the file's owner.
//     An owner that is not a known agent (e.g. "SHARED") holds nothing; or
//   - SHIPPING (option shipping): HEAD has commits `shipping.base` lacks, the oldest under `maxHours` old, and the file
//     is in `git diff <base> HEAD`. Every agent is refused but `shipping.by`, so a red check is fixed on a file nobody
//     half-edited since. It ends by itself when the base moves. `shipping.by` lends one file back with --fix.
//
// Options:
//   projects: { "<abs dir>": { owners?, stateDir?, shipping?: { base?: "origin/main", by, maxHours?: 2 } } }
//     Only files inside a listed project are guarded. owners: path relative to the project. stateDir: where
//     file-holds.json and file-grants.json live (relative to the project, or absolute); default
//     ~/.control-room/hook-state/fileHolds/<project>/.
//   envAgents: { "<ENV NAME>": "<AGENT>" }: a session started with that variable set to 1 is that agent.
// Who an agent is: the registry row (~/.control-room/registry.json) whose pane is this TMUX_PANE, or whose sessionId is
// this session's; its key, upper-cased. Not found → the hook allows (fails open). Edits made through Bash are not seen.
//
// CLI (the holder lends; run from the holder's own session):
//   file-holds.mjs --grant <AGENT> <path> [minutes, default 30]
//   file-holds.mjs --fix <AGENT> <path> [minutes]     shipping.by only, a shipping file only
// CR_REGISTRY_FILE overrides the registry path (tests).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { HOME, main, deny, expand, readOptions } from "./_lib.mjs";
import { createRequire as homeRequire } from "node:module";
const { crHome } = homeRequire(import.meta.url)("../../src/lib/home.js"); // the app's home folder (src/lib/home.js)

const ID = "fileHolds";
const SELF = fileURLToPath(import.meta.url);
const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const nodeCmd = () => (process.versions.electron ? `ELECTRON_RUN_AS_NODE=1 "${process.execPath}"` : `"${process.execPath}"`);
const real = (p) => { try { return realpathSync(p); } catch { return p; } };
const readJson = (f, d) => { try { const v = JSON.parse(readFileSync(f, "utf8")); return v && typeof v === "object" && !Array.isArray(v) ? v : d; } catch { return d; } };

// The listed project holding an absolute path, and the path relative to it. Longest project dir wins.
export function projectOf(opts, abs) {
  const projects = opts.projects && typeof opts.projects === "object" ? opts.projects : {};
  let best = null;
  for (const [dir, p] of Object.entries(projects)) {
    const d = real(expand(dir));
    const rel = relative(d, abs);
    if (!rel || rel.startsWith("..") || isAbsolute(rel)) continue;
    if (!best || d.length > best.dir.length) best = { dir: d, rel, ...(p && typeof p === "object" ? p : {}) };
  }
  return best;
}

// The file's absolute path: its real folder plus its name (a file about to be written may not exist yet).
function absPath(p, cwd) {
  const a = expand(p, cwd);
  return a ? join(real(dirname(a)), a.slice(dirname(a).length + 1)) : "";
}

export function agentOf(opts, env, sessionId) {
  const envAgents = opts.envAgents && typeof opts.envAgents === "object" ? opts.envAgents : {};
  for (const [k, v] of Object.entries(envAgents)) if (env[k] === "1" && typeof v === "string" && v) return v.toUpperCase();
  const reg = readJson(env.CR_REGISTRY_FILE || join(crHome(HOME), "registry.json"), {});
  const rows = Array.isArray(reg.agents) ? reg.agents : [];
  const row = (env.TMUX_PANE && rows.find((r) => r && r.running && r.pane === env.TMUX_PANE)) ||
    (sessionId && rows.find((r) => r && r.running && r.sessionId === sessionId));
  return row && row.key ? String(row.key).toUpperCase() : null;
}
const knownAgents = (env) => {
  const reg = readJson(env.CR_REGISTRY_FILE || join(crHome(HOME), "registry.json"), {});
  return new Set((Array.isArray(reg.agents) ? reg.agents : []).filter((r) => r && r.key).map((r) => String(r.key).toUpperCase()));
};

const git = (dir, args) => {
  try { return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", timeout: 3000, stdio: ["ignore", "pipe", "ignore"], env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" } }); } catch { return null; }
};
const gitOk = (dir, args) => {
  try { execFileSync("git", ["-C", dir, ...args], { timeout: 3000, stdio: "ignore", env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" } }); return true; } catch { return false; }
};

// The working copy differs from HEAD (an untracked file that exists counts).
export function unshipped(dir, rel) {
  if (!gitOk(dir, ["ls-files", "--error-unmatch", "--", rel])) return existsSync(join(dir, rel));
  return !gitOk(dir, ["diff", "--quiet", "HEAD", "--", rel]);
}
const lastCommit = (dir, rel, fmt = "%H") => (git(dir, ["log", "-1", `--format=${fmt}`, "HEAD", "--", rel]) || "").trim();

// A commit touching the file landed after the hold was taken (a hold without `head` falls back to time).
function committedSince(dir, rel, h) {
  if ("head" in h) return lastCommit(dir, rel) !== h.head;
  return Number(lastCommit(dir, rel, "%ct") || 0) > Number(h.at || 0);
}

// Files a pushed-but-not-live change ships. Any git trouble → none (fails open).
export function inFlight(dir, shipping, now = Date.now()) {
  if (!shipping || typeof shipping !== "object") return new Set();
  const base = typeof shipping.base === "string" && shipping.base ? shipping.base : "origin/main";
  const maxS = (Number(shipping.maxHours) > 0 ? Number(shipping.maxHours) : 2) * 3600;
  const ts = (git(dir, ["log", "--format=%ct", `${base}..HEAD`]) || "").split(/\s+/).filter(Boolean).map(Number);
  if (!ts.length || now / 1000 - Math.min(...ts) > maxS) return new Set();
  return new Set((git(dir, ["diff", "--name-only", base, "HEAD"]) || "").split("\n").filter(Boolean));
}

const stateDirOf = (p) => p.stateDir ? (isAbsolute(p.stateDir) ? p.stateDir : join(p.dir, p.stateDir))
  : join(crHome(HOME), "hook-state", ID, p.dir.replace(/[^A-Za-z0-9]+/g, "_").slice(-80));

// Read-modify-write one state file under a mkdir lock (a lock older than 10 s is a dead writer's: taken over).
export function update(file, fn) {
  mkdirSync(dirname(file), { recursive: true });
  const lock = file + ".lock", until = Date.now() + 1500;
  for (;;) {
    try { mkdirSync(lock); break; } catch {
      try { if (Date.now() - statSync(lock).mtimeMs > 10000) { rmSync(lock, { recursive: true, force: true }); continue; } } catch { continue; }
      if (Date.now() > until) return false;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
  try {
    const data = readJson(file, {});
    fn(data);
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(data, null, 1));
    renameSync(tmp, file);
    return true;
  } finally { rmSync(lock, { recursive: true, force: true }); }
}

function granted(p, rel, me, now) {
  const g = readJson(join(stateDirOf(p), "file-grants.json"), {})[rel];
  return !!g && g.to === me && Number(g.until) * 1000 > now;
}

// Who holds the file against `me`: [agent, why] or null.
export function holder(p, rel, me, env) {
  const h = readJson(join(stateDirOf(p), "file-holds.json"), {})[rel];
  if (h && h.lane && h.lane !== me && unshipped(p.dir, rel) && !committedSince(p.dir, rel, h)) return [h.lane, "has unshipped changes in it"];
  if (p.owners) {
    const owner = readJson(isAbsolute(p.owners) ? p.owners : join(p.dir, p.owners), {})[rel];
    if (typeof owner === "string" && owner.toUpperCase() !== me && knownAgents(env).has(owner.toUpperCase())) return [owner.toUpperCase(), `owns this file (${p.owners})`];
  }
  return null;
}

export function decide(input, opts, env = process.env, now = Date.now()) {
  if (!EDIT_TOOLS.has(input.tool_name)) return null;
  const ti = input.tool_input || {};
  const abs = absPath(ti.file_path || ti.notebook_path || "", input.cwd);
  const p = abs && projectOf(opts, abs);
  if (!p) return null;
  const me = agentOf(opts, env, input.session_id);
  if (!me) return null;
  if (input.hook_event_name === "PostToolUse") {
    update(join(stateDirOf(p), "file-holds.json"), (d) => { d[p.rel] = { lane: me, at: Math.floor(now / 1000), head: lastCommit(p.dir, p.rel) }; });
    return null;
  }
  if (input.hook_event_name !== "PreToolUse" || granted(p, p.rel, me, now)) return null;
  const by = p.shipping && typeof p.shipping.by === "string" ? p.shipping.by.toUpperCase() : "";
  if (by && me !== by && inFlight(p.dir, p.shipping, now).has(p.rel)) {
    return deny(`Refused: ${p.rel} is SHIPPING: its change is pushed and waiting for the checks, and the file frees itself ` +
      `the moment ${p.shipping.base || "origin/main"} moves. Work on other files meanwhile. If the checks went red and the fix ` +
      `is yours, ${by} lends it: ${nodeCmd()} "${SELF}" --fix ${me} ${p.rel} 30`);
  }
  const h = holder(p, p.rel, me, env);
  if (!h) return null;
  return deny(`Refused: ${h[0]} ${h[1]}: ${p.rel}. Two agents in one file at once can erase each other's work. Ask ${h[0]} ` +
    `to make the edit, or to lend it to you; from ${h[0]}'s own session: ${nodeCmd()} "${SELF}" --grant ${me} ${p.rel} 30`);
}

// --grant / --fix. → exit code; messages to out/err.
export function cli(args, opts, env = process.env, cwd = process.cwd(), now = Date.now(), log = console) {
  const mode = args[0];
  const to = String(args[1] || "").toUpperCase(), abs = args[2] ? absPath(args[2], cwd) : "";
  const minutes = args[3] ? Number(args[3]) : 30;
  const p = opts && abs && projectOf(opts, abs);
  const me = opts && agentOf(opts, env, env.CLAUDE_CODE_SESSION_ID);
  if (!to || !p || !me || !(minutes > 0 && minutes <= 240)) {
    log.error(`usage: ${mode} <AGENT> <path in a listed project> [minutes, 1-240]; run from an agent's session (fileHolds on)`);
    return 2;
  }
  const until = Math.floor(now / 1000) + minutes * 60;
  if (mode === "--fix") {
    const by = p.shipping && typeof p.shipping.by === "string" ? p.shipping.by.toUpperCase() : "";
    if (!by || me !== by) { log.error(`Refused: only ${by || "the shipping agent"} lends a shipping file.`); return 2; }
    if (!inFlight(p.dir, p.shipping, now).has(p.rel)) { log.error(`Refused: ${p.rel} is not shipping; nothing to lend.`); return 1; }
    update(join(stateDirOf(p), "file-grants.json"), (d) => { d[p.rel] = { to, by: me, until }; });
    log.log(`${to} may edit shipping ${p.rel} for ${minutes} minutes, to fix the red (lent by ${me}).`);
    return 0;
  }
  const h = holder(p, p.rel, to, env);
  if (!h || h[0] !== me) { log.error(`Refused: ${p.rel} is not held by ${me}, so ${me} cannot lend it.`); return 1; }
  update(join(stateDirOf(p), "file-grants.json"), (d) => { d[p.rel] = { to, by: me, until }; });
  log.log(`${to} may edit ${p.rel} for ${minutes} minutes (lent by ${me}).`);
  return 0;
}

const argv = process.argv.slice(2);
let ran = "";
try { ran = realpathSync(process.argv[1] || ""); } catch { /* imported */ }
if (ran === real(SELF) && (argv[0] === "--grant" || argv[0] === "--fix")) {
  process.exit(cli(argv, readOptions(ID)));
} else {
  main(import.meta, ID, (input, opts) => decide(input, opts));
}
