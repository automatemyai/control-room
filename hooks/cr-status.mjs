#!/usr/bin/env node
// Control Room status line. Claude Code runs it as `statusLine` (after each assistant message, /compact,
// a mode change) with session JSON on stdin. It saves the numbers the app shows (context ring, plan usage)
// to ~/.control-room/status/<session_id>.json and prints one short line for the terminal.
// Stored: session_id, the model's display name and id, and numbers only. Never prompts, paths or anything else.
//
// It must never break Claude Code: everything is in try/catch, it always exits 0, and a hard timer ends it
// even if stdin never closes. CR_STATUS_DIR overrides the output folder (tests).

import { writeFileSync, renameSync, mkdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { createRequire as homeRequire } from "node:module";
const { crHome } = homeRequire(import.meta.url)("../src/lib/home.js"); // the app's home folder (src/lib/home.js)

const SESSION_RE = /^[A-Za-z0-9_-]{1,100}$/;

const bail = setTimeout(() => process.exit(0), 1500);
bail.unref();

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});

function windowOf(w) {
  const pct = num(obj(w).used_percentage), resets = num(obj(w).resets_at);
  return pct === null ? null : { used_pct: pct, resets_at: resets };
}

function record(input) {
  const cw = obj(input.context_window), rl = input.rate_limits && typeof input.rate_limits === "object" ? obj(input.rate_limits) : null;
  const name = obj(input.model).display_name, id = obj(input.model).id;
  return {
    session_id: input.session_id,
    model: typeof name === "string" ? name.replace(/[^\x20-\x7e]/g, "").slice(0, 60) : null,
    model_id: typeof id === "string" && /^[a-z0-9][a-z0-9.\[\]-]{0,59}$/i.test(id) ? id : null, // the model switch's check (SPEC "Model switch")
    ctx: {
      used_pct: num(cw.used_percentage),
      size: num(cw.context_window_size),
      input_tokens: num(cw.total_input_tokens),
    },
    rate_limits: rl && { five_hour: windowOf(rl.five_hour), seven_day: windowOf(rl.seven_day) },
    ts: Date.now(),
  };
}

function save(rec) {
  const dir = process.env.CR_STATUS_DIR || join(crHome(homedir()), "status");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, `${rec.session_id}.json`), tmp = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(rec), { mode: 0o600 });
    renameSync(tmp, file);
  } catch {
    try { unlinkSync(tmp); } catch { /* nothing to clean */ }
  }
}

function line(rec) {
  const pct = rec.ctx.used_pct;
  return [rec.model, pct === null ? null : `${Math.round(pct)}% context`].filter(Boolean).join(" · ");
}

function run(raw) {
  let out = "";
  try {
    const input = JSON.parse(raw);
    if (!input || typeof input !== "object" || Array.isArray(input)) return;
    const rec = record(input);
    out = line(rec);
    if (typeof rec.session_id === "string" && SESSION_RE.test(rec.session_id)) save(rec);
  } catch {
    // never surface an error to Claude Code
  } finally {
    if (out) try { process.stdout.write(out + "\n"); } catch { /* closed pipe */ }
  }
}

try {
  const chunks = [];
  process.stdin.on("data", (c) => chunks.push(c));
  process.stdin.on("end", () => { run(Buffer.concat(chunks).toString("utf8")); process.exitCode = 0; });
  process.stdin.on("error", () => process.exit(0));
} catch {
  process.exit(0);
}
