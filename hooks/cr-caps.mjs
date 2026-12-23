#!/usr/bin/env node
// cr-caps: the live half of start-file caps (keeper lean-start.md § Size caps, step 5). Claude Code runs it on
// PostToolUse for Write|Edit|MultiEdit, and on Stop (below). When the file just written is in ~/.control-room/config.json startCaps.files
// and is now over its cap, it tells the agent at once to move detail out before it finishes. It WARNS, never blocks:
// a hard stop could cut a handoff off halfway through saving. Optional: the keeper wires it only on the user's yes.
//
// Silent when: caps are off or unset, the file is not capped, it is within its cap, or anything fails (fails open,
// exits 0). CR_CONFIG_FILE overrides the config path (tests).
//
// On Stop it BLOCKS (a keeper report 2026-12-16: agents edit capped files with Bash sed/python, which PostToolUse
// Write|Edit never sees, and a warning alone let a file grow past its cap): when a capped file is over its cap, was
// changed since this session began, and this session's tool calls name it (a Write/Edit path or a Bash command), the
// stop is refused once with "trim it first". Stop comes after every save, so nothing is cut off halfway. Never twice
// in a row: stop_hook_active lets the next stop through.

import { closeSync, openSync, readFileSync, readSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire as homeRequire } from "node:module";
const { crHome } = homeRequire(import.meta.url)("../src/lib/home.js"); // the app's home folder (src/lib/home.js)

const bail = setTimeout(() => process.exit(0), 3000);
bail.unref();

const HOME = homedir();
const CONFIG = process.env.CR_CONFIG_FILE || join(crHome(HOME), "config.json");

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

function tailLines(file, bytes = 8_000_000) {
  const size = statSync(file).size, start = Math.max(0, size - bytes), buf = Buffer.alloc(size - start);
  const fd = openSync(file, "r");
  try { readSync(fd, buf, 0, buf.length, start); } finally { closeSync(fd); }
  const t = buf.toString("utf8");
  return (start ? t.slice(t.indexOf("\n") + 1) : t).split("\n");
}

// The paths and commands this session's tool calls carried (Write/Edit/MultiEdit file_path, Bash command).
function toolTexts(lines) {
  const out = [];
  for (const l of lines) {
    if (!l || l.indexOf('"tool_use"') < 0) continue;
    let d;
    try { d = JSON.parse(l); } catch { continue; }
    const c = d && d.type === "assistant" && d.message && d.message.content;
    for (const b of Array.isArray(c) ? c : []) {
      if (!b || b.type !== "tool_use" || !b.input) continue;
      if (typeof b.input.file_path === "string") out.push(b.input.file_path);
      if (typeof b.input.command === "string") out.push(b.input.command);
    }
  }
  return out;
}

// Stop: { decision: "block", reason } naming each capped file this session pushed over its cap, or null.
// fileInfo(path) → { len, mtimeMs }; sessionStartMs: when this session's transcript began.
export function stopBlockFor(input, cfg, { texts = [], sessionStartMs = 0, fileInfo } = {}) {
  const sc = cfg && cfg.startCaps;
  if (!sc || sc.on === false || !Array.isArray(sc.files) || !input || input.stop_hook_active) return null;
  const over = [];
  for (const f of sc.files) {
    if (!f || typeof f.path !== "string" || !(f.cap > 0)) continue;
    const abs = real(expand(f.path)), name = basename(abs);
    let info;
    try { info = fileInfo(abs); } catch { continue; }
    if (!info || info.len <= f.cap || info.mtimeMs < sessionStartMs) continue;
    if (!texts.some((t) => t.includes(name))) continue;
    over.push(`${f.path} is ${n(info.len)} characters, over its start cap of ${n(f.cap)}`);
  }
  if (!over.length) return null;
  return { decision: "block", reason: `${over.join("; ")} (every fresh start reads it). Trim it now, before you stop: ` +
    `move detail into a task doc it points to until it is under the cap. Never raise the cap yourself: only the user ` +
    `does. If another agent wrote it, not you, say so in one line and stop.` };
}

function stopMain(input, cfg) {
  const tp = input && input.transcript_path;
  if (typeof tp !== "string") return null;
  let startMs = 0;
  try { const st = statSync(tp); startMs = st.birthtimeMs || 0; } catch { return null; }
  return stopBlockFor(input, cfg, {
    texts: toolTexts(tailLines(tp)), sessionStartMs: startMs,
    fileInfo: (p) => ({ len: readFileSync(p, "utf8").length, mtimeMs: statSync(p).mtimeMs }),
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const chunks = [];
  process.stdin.on("data", (c) => chunks.push(c));
  process.stdin.on("end", () => {
    try {
      const input = JSON.parse(Buffer.concat(chunks).toString("utf8")), cfg = JSON.parse(readFileSync(CONFIG, "utf8"));
      const out = input && input.hook_event_name === "Stop" ? stopMain(input, cfg) : warningFor(input, cfg);
      if (out) process.stdout.write(JSON.stringify(out) + "\n");
    } catch {}
    process.exit(0);
  });
}
