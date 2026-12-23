// Shared by the hook templates (keeper hook-templates.md). Each template is a Claude Code hook the keeper wires into
// ~/.claude/settings.json only on the user's yes, and each one does nothing unless ~/.control-room/config.json
// hookTemplates.<id> is true or an options object (so the user turns one off without touching Claude Code's settings).
// Every template fails open: a broken input, config or state file exits 0 and says nothing.
//
// CR_CONFIG_FILE and CR_HOOK_STATE override the config and state paths (tests).

import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync, unlinkSync, renameSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";
import { join, resolve, isAbsolute } from "node:path";
import { createRequire as homeRequire } from "node:module";
const { crHome } = homeRequire(import.meta.url)("../../src/lib/home.js"); // the app's home folder (src/lib/home.js)

export const HOME = homedir();
const CONFIG = () => process.env.CR_CONFIG_FILE || join(crHome(HOME), "config.json");
const STATE = () => process.env.CR_HOOK_STATE || join(crHome(HOME), "hook-state");
const WEEK = 7 * 24 * 3600 * 1000;

// hookTemplates.<id>: true → {}, an object without on:false → that object, anything else → null (off).
export function optionsFor(cfg, id) {
  const all = cfg && cfg.hookTemplates;
  const v = all && typeof all === "object" && !Array.isArray(all) ? all[id] : undefined;
  if (v === true) return {};
  return v && typeof v === "object" && !Array.isArray(v) && v.on !== false ? v : null;
}

// The template's options from the live config (a CLI half reads them this way), or null when off or unreadable.
export function readOptions(id) {
  try { return optionsFor(JSON.parse(readFileSync(CONFIG(), "utf8")), id); } catch { return null; }
}

// "~/x" → under home; relative → against cwd; else as given.
export function expand(p, cwd) {
  if (typeof p !== "string" || !p) return "";
  if (p.startsWith("~/")) return join(HOME, p.slice(2));
  return isAbsolute(p) ? p : resolve(cwd || process.cwd(), p);
}

// A user-written pattern → RegExp, else null (a bad pattern turns that rule off, never the whole hook).
export function regex(src, flags = "") {
  if (typeof src !== "string" || !src || src.length > 500) return null;
  try { return new RegExp(src, flags); } catch { return null; }
}

// One small JSON file per template and session. A session id is a uuid; anything else gets no state.
const safeId = (s) => (typeof s === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(s) ? s : "");
export function loadState(id, session) {
  const s = safeId(session);
  if (!s) return {};
  try { const v = JSON.parse(readFileSync(join(STATE(), id, s + ".json"), "utf8")); return v && typeof v === "object" ? v : {}; } catch { return {}; }
}
export function saveState(id, session, value) {
  const s = safeId(session);
  if (!s) return;
  const dir = join(STATE(), id);
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = join(dir, `.${s}.${process.pid}.tmp`);
    writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 });
    renameSync(tmp, join(dir, s + ".json"));
    // A session's file is dropped a week after its last write.
    const now = Date.now();
    for (const f of readdirSync(dir)) {
      try { if (now - statSync(join(dir, f)).mtimeMs > WEEK) unlinkSync(join(dir, f)); } catch { /* gone */ }
    }
  } catch { /* no state: the hook acts as on a fresh session */ }
}

// A shell command → its simple commands, each a list of words with quotes removed. Splits on unquoted ; & | and
// newlines; text inside quotes never starts a command (a commit message saying "git push" is one word).
export function segments(cmd) {
  const out = [];
  let words = [], word = "", has = false, q = null;
  const endWord = () => { if (has) words.push(word); word = ""; has = false; };
  const endSeg = () => { endWord(); if (words.length) out.push(words); words = []; };
  const s = String(cmd || "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === q) q = null;
      else if (c === "\\" && q === '"' && i + 1 < s.length) word += s[++i];
      else word += c;
      continue;
    }
    if (c === "'" || c === '"') { q = c; has = true; continue; }
    if (c === "\\" && i + 1 < s.length) { word += s[++i]; has = true; continue; }
    if (c === ";" || c === "&" || c === "|" || c === "\n" || c === "(" || c === ")") { endSeg(); continue; }
    if (c === " " || c === "\t") { endWord(); continue; }
    word += c; has = true;
  }
  endSeg();
  return out;
}

// A segment's leading NAME=value words → { env: {NAME: value}, rest: [words after them] }.
export function leadingEnv(words) {
  const env = {};
  let i = 0;
  for (; i < words.length; i++) {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/s.exec(words[i]);
    if (!m) break;
    env[m[1]] = m[2];
  }
  return { env, rest: words.slice(i) };
}

export const deny = (reason) => ({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } });
export const context = (event, text) => ({ hookSpecificOutput: { hookEventName: event, additionalContext: text } });
export const block = (reason) => ({ decision: "block", reason });

// The CLI half every template shares: stdin JSON + config → decide(input, options) → one JSON line, or nothing.
// Runs only when the file is the script node was started with (a test importing it gets the functions alone).
// bailMs: the hook's own time limit, under the timeout its settings group gives Claude Code.
export function main(meta, id, decide, bailMs = 4000) {
  let self = "";
  try { self = realpathSync(fileURLToPath(meta.url)); } catch { return; }
  let ran = "";
  try { ran = realpathSync(process.argv[1] || ""); } catch { return; }
  if (self !== ran) return;
  const bail = setTimeout(() => process.exit(0), bailMs);
  bail.unref();
  const chunks = [];
  process.stdin.on("data", (c) => chunks.push(c));
  process.stdin.on("end", () => {
    try {
      const opts = optionsFor(JSON.parse(readFileSync(CONFIG(), "utf8")), id);
      if (opts) {
        const out = decide(JSON.parse(Buffer.concat(chunks).toString("utf8")), opts);
        if (out) process.stdout.write(JSON.stringify(out) + "\n");
      }
    } catch { /* fail open */ }
    process.exit(0);
  });
}
