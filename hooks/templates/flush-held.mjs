#!/usr/bin/env node
// Template "flushHeld" (keeper hook-templates.md), on PreToolUse for SendMessage: during a flush (the flush add-on),
// an agent's FIRST message to an agent still held in it is paused once, with who is held and since when; the same send
// again goes through (it may carry a defect or a blocker). Never a hard block.
//
// WHO IS HELD is the flush add-on's own rule (src/addons/flush/lib.js openRead + heldKeys, the same functions the flush
// view uses), from git alone: the newest queue read ("chore(queue): read flush N …") holds every agent with an entry in
// the project's manifest AT that read whose commit is not yet in HEAD. Nobody is held after a close newer than the read,
// or an hour after it. The runner (the agent that runs the flush) is never paused, and a message to it never is.
//
// Options:
//   projects: { "<abs dir>": { manifest?: "web/src/lib/flush-manifest.json", runner?: "Integrator" } }
//     The project is the session's cwd (longest listed dir containing it). Not listed → nothing.
//   envAgents: { "<ENV NAME>": "<AGENT>" }: a session started with that variable set to 1 is that agent.
// Who the sender is: file-holds.mjs agentOf (the registry row on this TMUX_PANE, or this session id). The recipient: the
// roster row the `to` names (cr-agents.mjs match, exact). Either unknown → allowed. Any error → allowed.
// Once per sender session, recipient and flush: the mark lives in the template's hook state.
//
// CR_REGISTRY_FILE, CR_CONFIG_FILE, CR_HOOK_STATE, CR_TMUX as the other templates (tests); deps.git replaces git (tests).
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { realpathSync } from "node:fs";
import { isAbsolute, relative } from "node:path";
import { main, deny, expand, loadState, saveState } from "./_lib.mjs";
import { agentOf } from "./file-holds.mjs";
import { readRows, match, preferLive } from "../cr-agents.mjs";

const ID = "flushHeld";
const require = createRequire(import.meta.url);
const { parseGitLog, parseManifest, openRead, heldKeys } = require("../../src/addons/flush/lib.js");
const real = (p) => { try { return realpathSync(p); } catch { return p; } };
const norm = (s) => String(s ?? "").trim().toLowerCase();

export function projectOf(opts, cwd) {
  const projects = opts.projects && typeof opts.projects === "object" ? opts.projects : {};
  const at = real(cwd || "");
  let best = null;
  for (const [dir, p] of Object.entries(projects)) {
    const d = real(expand(dir));
    const rel = relative(d, at);
    if (rel.startsWith("..") || isAbsolute(rel)) continue;
    if (!best || d.length > best.dir.length) best = { dir: d, ...(p && typeof p === "object" ? p : {}) };
  }
  return best;
}

const realGit = (dir, args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", timeout: 3000, stdio: ["ignore", "pipe", "ignore"],
  env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" } });

// The flush still holding agents in this project: { n, at, held: Set } or null.
export function heldNow(p, now = Date.now(), git = realGit) {
  const head = parseGitLog(git(p.dir, ["log", "--format=%ct%x09%H%x09%s", "-n", "80", "HEAD", "--"]));
  const read = openRead(head, now);
  if (!read || !read.sha) return null;
  const list = parseManifest(git(p.dir, ["show", `${read.sha}:${p.manifest || "web/src/lib/flush-manifest.json"}`]));
  if (!list) return null;
  const held = heldKeys(list, head, read.at);
  return held.size ? { n: read.n, at: read.at, held } : null;
}

const clock = (ms) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

// → the pause text, or null. me/to: roster keys. runner: the agent that runs the flush.
export function notice(me, to, flush, runner = "Integrator") {
  if (!flush || !me || !to || norm(me) === norm(to) || norm(me) === norm(runner) || norm(to) === norm(runner)) return null;
  if (![...flush.held].some((k) => norm(k) === norm(to))) return null;
  const others = [...flush.held].filter((k) => norm(k) !== norm(runner)).sort();
  return `PAUSED ONCE: ${to} is held in flush ${flush.n} (committing since ${clock(flush.at)}; held: ${others.join(", ")}). ` +
    "Wait until its entry is committed (minutes), or send the same message again now if it carries a defect or a blocker: the resend goes through.";
}

export function decide(input, opts, env = process.env, now = Date.now(), deps = {}) {
  if (input.tool_name !== "SendMessage" || input.hook_event_name !== "PreToolUse") return null;
  const p = projectOf(opts, input.cwd);
  if (!p) return null;
  const meRaw = agentOf(opts, env, input.session_id);
  if (!meRaw) return null;
  const rows = deps.rows || readRows(env).rows;
  const meRow = rows.find((r) => norm(r.key) === norm(meRaw));
  const me = meRow ? meRow.key : meRaw;
  const hit = preferLive(match(rows, (input.tool_input || {}).to || "", { exact: true }));
  if (hit.length !== 1) return null;
  const to = hit[0].key;
  const flush = heldNow(p, now, deps.git || realGit);
  const text = notice(me, to, flush, typeof p.runner === "string" && p.runner ? p.runner : "Integrator");
  if (!text) return null;
  const st = loadState(ID, input.session_id);
  const mark = `${flush.n}:${to}`;
  if (st[mark]) return null;
  saveState(ID, input.session_id, { ...st, [mark]: now });
  return deny(text);
}

main(import.meta, ID, (input, opts) => decide(input, opts));
