#!/usr/bin/env node
// Template "noBlanks" (keeper hook-templates.md), on Stop: a reply whose shell block holds a fill-in blank
// (PASTE_HERE, YOUR_TOKEN, <your-key>, REPLACE_ME…) is sent back before the user sees it. A command handed to the
// user must run as written; Control Room's Run button sends a block exactly as it is. The agent is told to make the
// command ask for the value instead (read -rs …). Only shell-language blocks count; prose and code blocks don't.
//
// Option keyHelpers: { "<abs project dir>": { helper: "<path to the project's save-a-key script>", say?: "<one more
// sentence>" } }. In a listed project (the agent's cwd is the dir or under it) a block that writes NAME=value into
// an env file by hand (echo/printf/cat/tee >> .env…, sed on .env…) is sent back too, and every refusal there names
// the helper as the one line to hand the user. A block that already calls the helper passes. Unlisted: blanks only.
import { realpathSync } from "node:fs";
import { isAbsolute, join, resolve, sep } from "node:path";
import { main, block, expand } from "./_lib.mjs";

const FENCE = /```[ \t]*([\w+-]*)[^\n]*\n([\s\S]*?)```/g;
const SHELLISH = new Set(["", "bash", "sh", "zsh", "shell", "console", "terminal"]);
const BLANK = new RegExp(
  String.raw`PASTE[_-]?(?:[A-Z0-9]+[_-])*HERE|\bPASTE_[A-Z0-9_]+|\bYOUR_[A-Z0-9_]{2,}|\bREPLACE[_-]?ME\b|` +
  String.raw`\bCHANGE[_-]?ME\b|\bFILL[_-]?(?:ME|IN)\b|<\s*(?:your|paste|insert|enter|put)\b[^>\n]*>|` +
  String.raw`\b(?:sk|rk|pk)_(?:live|test)_(?:x{3,}|\.{3}|…)`, "i");
const ENV_FILE = String.raw`[^\s'"]*\.env(?:\.[\w.-]+)?['"]?`;
const HAND_ENV = new RegExp(String.raw`(?:printf|echo|cat|tee)\b[^\n]*\b[A-Z][A-Z0-9_]{2,}=[^\n]*(?:>>?|tee(?:\s+-a)?)\s*['"]?` + ENV_FILE);
const SED_ENV = new RegExp(String.raw`\bsed\b[^\n]*\b[A-Z][A-Z0-9_]{2,}=[^\n]*` + ENV_FILE);

const real = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };

// The keyHelpers entry whose project holds cwd → { helper (absolute), helperRel, say }, else null.
export function helperFor(cwd, opts) {
  const all = opts && opts.keyHelpers;
  if (!all || typeof all !== "object" || Array.isArray(all) || typeof cwd !== "string" || !cwd) return null;
  const here = real(cwd);
  for (const [dir, e] of Object.entries(all)) {
    if (!e || typeof e !== "object" || typeof e.helper !== "string" || !e.helper) continue;
    const root = real(expand(dir));
    if (here !== root && !here.startsWith(root + sep)) continue;
    const helper = isAbsolute(e.helper) || e.helper.startsWith("~/") ? expand(e.helper) : join(root, e.helper);
    const rel = e.helper.replace(/^~\//, "").replace(/^\/+/, "");
    return { helper, helperRel: isAbsolute(e.helper) ? helper : rel, say: typeof e.say === "string" ? e.say.slice(0, 400) : "" };
  }
  return null;
}

// The first problem in a reply's shell blocks, or null. kh: helperFor's result (turns the hand-env check on).
export function problemIn(text, kh) {
  for (const m of String(text || "").matchAll(FENCE)) {
    if (!SHELLISH.has(m[1].toLowerCase())) continue;
    const body = m[2];
    const b = BLANK.exec(body);
    if (b) return `a blank to fill in: ${b[0].slice(0, 40)}`;
    if (kh && !body.includes(kh.helperRel) && !body.includes(kh.helper) && (HAND_ENV.test(body) || SED_ENV.test(body)))
      return "it writes a key into an env file by hand";
  }
  return null;
}

export function blankIn(text) {
  const p = problemIn(text, null);
  return p ? p.replace(/^a blank to fill in: /, "") : null;
}

export function decide(input, opts = {}) {
  if (input.stop_hook_active) return null; // the reply was already sent back once
  const kh = helperFor(input.cwd, opts);
  const why = problemIn(input.last_assistant_message, kh);
  if (!why) return null;
  const ask = `If it needs a value only they know, make the command ask for it (zsh: read -rs "V?Paste it: " && … "$V"), ` +
    `or fill the value in yourself if you can find it.`;
  const key = kh ? `A key or secret they hold: hand them exactly one line, "${kh.helper}" NAME; it asks them hidden and saves it. ` : "";
  return block(`Not sent: a command in your reply would not run as written (${why}). A command for the user runs exactly ` +
    `as written. ${key}${ask}${kh && kh.say ? " " + kh.say : ""}`);
}

main(import.meta, "noBlanks", decide);
