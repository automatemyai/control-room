#!/usr/bin/env node
// Template "noBlanks" (keeper hook-templates.md), on Stop: a reply whose shell block holds a fill-in blank
// (PASTE_HERE, YOUR_TOKEN, <your-key>, REPLACE_ME…) is sent back before the user sees it. A command handed to the
// user must run as written; Control Room's Run button sends a block exactly as it is. The agent is told to make the
// command ask for the value instead (read -rs …). Only shell-language blocks count; prose and code blocks don't.
import { main, block } from "./_lib.mjs";

const FENCE = /```[ \t]*([\w+-]*)[^\n]*\n([\s\S]*?)```/g;
const SHELLISH = new Set(["", "bash", "sh", "zsh", "shell", "console", "terminal"]);
const BLANK = new RegExp(
  String.raw`PASTE[_-]?(?:[A-Z0-9]+[_-])*HERE|\bPASTE_[A-Z0-9_]+|\bYOUR_[A-Z0-9_]{2,}|\bREPLACE[_-]?ME\b|` +
  String.raw`\bCHANGE[_-]?ME\b|\bFILL[_-]?(?:ME|IN)\b|<\s*(?:your|paste|insert|enter|put)\b[^>\n]*>|` +
  String.raw`\b(?:sk|rk|pk)_(?:live|test)_(?:x{3,}|\.{3}|…)`, "i");

export function blankIn(text) {
  for (const m of String(text || "").matchAll(FENCE)) {
    if (!SHELLISH.has(m[1].toLowerCase())) continue;
    const b = BLANK.exec(m[2]);
    if (b) return b[0].slice(0, 40);
  }
  return null;
}

export function decide(input) {
  if (input.stop_hook_active) return null; // the reply was already sent back once
  const hit = blankIn(input.last_assistant_message);
  if (!hit) return null;
  return block(`Not sent: a command in your reply has a blank to fill in (${hit}). A command for the user runs exactly ` +
    `as written. If it needs a value only they know, make the command ask for it (zsh: read -rs "V?Paste it: " && … "$V"), ` +
    `or fill the value in yourself if you can find it.`);
}

main(import.meta, "noBlanks", decide);
