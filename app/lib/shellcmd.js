"use strict";
// Run and Copy: which chat code blocks get a Run button, the command a block stands for, and a risk flag
// for the confirm. Pure; shared with the renderer (a plain script there, so the block keeps names out of
// global scope). The risk check is a HEURISTIC and incomplete by design: the confirm always shows the full
// command, and every run needs the user's click there whatever this says.

{
const SHELL_LANGS = new Set(["sh", "bash", "zsh", "shell", "console", "shell-session", "shellsession"]);

// First words that mark an untagged block as a shell command. Conservative: prose, SQL, JSON and code
// in other languages start with none of these.
const KNOWN = new Set(("cd ls node npm npx pnpm yarn bun git gh tmux brew curl wget cat echo printf grep rg sed awk " +
  "mkdir cp mv rm rmdir chmod chown ln touch open python python3 pip pip3 psql supabase vercel sudo kill pkill killall " +
  "launchctl export source env bash zsh sh make docker osascript defaults security jq head tail find tar unzip zip " +
  "ssh scp which claude du df ps lsof diff tee xargs pbcopy pbpaste mdfind plutil codesign xattr").split(" "));

// A program path: absolute, ~/ or ./ with no file extension or a shell one (/opt/homebrew/bin/tmux,
// ./run.sh), or a relative shell script (web/scripts/heavy.sh). A path to a .js or .md file is a mention.
function isProgramPath(word) {
  const w = String(word).replace(/^["']|["']$/g, "");
  if (!w.includes("/")) return false;
  const ext = (/\.([A-Za-z0-9]+)$/.exec(w.split("/").pop()) || [])[1];
  if (/^(\/|~\/|\.{1,2}\/)/.test(w)) return !ext || /^(sh|zsh|bash)$/.test(ext);
  return /^[\w.-]+(\/[\w.-]+)+$/.test(w) && /^(sh|zsh|bash)$/.test(ext || "");
}
const ENV_ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*=\S*$/;

// Lines of a "console" block all start with a prompt: "$ cmd". Those prompts are not part of the command.
function stripPrompts(text) {
  const lines = String(text ?? "").split("\n");
  const body = lines.filter((l) => l.trim());
  if (!body.length || !body.every((l) => /^\s*[$%] /.test(l))) return String(text ?? "");
  return lines.map((l) => l.replace(/^\s*[$%] /, "")).join("\n");
}

// The first word that is a command, skipping VAR=value prefixes; "" when none.
function firstCommandWord(text) {
  const line = String(text ?? "").split("\n").map((l) => l.trim()).find((l) => l && !l.startsWith("#")) || "";
  const words = line.split(/\s+/);
  let i = 0;
  while (i < words.length && ENV_ASSIGN.test(words[i])) i++;
  return words[i] || "";
}

// Run is offered on fenced blocks tagged as shell, and on untagged blocks whose first word is a known
// command or a path. Never on other tagged languages.
function isShellBlock(lang, text) {
  const body = stripBang(stripPrompts(text)).trim();
  if (!body || body.length > 100000) return false;
  const l = String(lang ?? "").trim().toLowerCase().split(/\s+/)[0];
  if (l) return SHELL_LANGS.has(l);
  const w = firstCommandWord(body);
  return KNOWN.has(w) || isProgramPath(w);
}

// A block of plain writing (a message to paste, a note, an email's words): its lines wrap inside the box, so nobody
// scrolls sideways to read a paragraph (ruled 2026-12-29 9:36 AM CST, after a copy block's lines ran off the right
// edge). Copy still takes the block's own text, so a wrapped line copies as the one line it is. A command never wraps
// (a wrapped command misleads a copy), nor does code or anything laid out in columns. Tagged text / markdown → yes;
// untagged → only when it reads as writing: a line of five words or more, almost no code symbols, no column gaps,
// tabs, table bars or code shapes. A HEURISTIC: a miss leaves the block as it was, scrolling sideways.
const PROSE_LANGS = new Set(["text", "txt", "plain", "plaintext", "md", "markdown", "email", "message", "note"]);
function isProseBlock(lang, text) {
  const body = String(text ?? "");
  if (!body.trim() || body.length > 100000) return false;
  if (isShellBlock(lang, body)) return false;
  const l = String(lang ?? "").trim().toLowerCase().split(/\s+/)[0];
  if (l) return PROSE_LANGS.has(l);
  const lines = body.split("\n").filter((x) => x.trim());
  if (lines.some((x) => /\t|\S {3,}\S|^\s*[|+]|[│┌└├┬┴┼─═]/.test(x))) return false;
  if (lines.some((x) => /[A-Za-z_]\(|[;{}]\s*$|^\s*(\/\/|#!|<)/.test(x))) return false; // a call, a statement's end, a comment, a tag
  if (!lines.some((x) => (x.match(/[A-Za-z][A-Za-z'’-]*/g) || []).length >= 5)) return false;
  const odd = (body.match(/[^A-Za-z0-9\s.,'’"“”!?:;()\-–—$%&\/@#]/g) || []).length;
  return odd <= body.length * 0.03;
}

// Claude Code's "! cmd" (run it in the lane's own session): the "!" is that prompt's, not the command's. Left in,
// zsh reads it as "invert the exit code", so `! cd web && …` stops at a "failed" cd and runs nothing (E's
// a lane's batch, 1:06 PM CST 2026-11-24). Only a "!" that starts the block, followed by a space.
const stripBang = (text) => String(text ?? "").replace(/^(\s*)! +(?=\S)/, "$1");

// What Run runs for a block: its text, minus console prompts and a leading Claude Code "! ".
function commandFromBlock(text) { return stripBang(stripPrompts(text)).replace(/\s+$/, ""); }

// What a command looks like it does, for the confirm's red banner. Each rule: [label, test].
const SQL_WRITE = /\b(insert\s+into|update\s+[\w."]+\s+set|delete\s+from|drop\s+(table|schema|view|function|index|policy|trigger|type|role|extension|materialized)|alter\s+(table|function|view|role|policy|schema|type|default|database|materialized)|truncate\b|create\s+(or\s+replace\s+)?(table|function|view|index|unique|policy|trigger|schema|role|type|extension|materialized)|(grant|revoke)\s+[\w, ]+\s+on\b)/i;
const RISKS = [
  ["Writes to the database", (c) => /\bpsql\b|\bsupabase\s+(db|migration)\b/.test(c) || SQL_WRITE.test(c)],
  ["Pushes or commits code", (c) => /\bgit\b[^\n;|&]*\s(push|commit)\b/.test(c)],
  ["Throws away uncommitted work", (c) => /\bgit\s+(reset\s+--hard|clean\s+-\w*f|checkout\s+--\s|restore\b)/.test(c)],
  ["Deletes files", (c) => /(^|[\s;&|(`])(rm|rmdir|unlink|shred)\s/.test(c) || /\bfind\b.*\s-delete\b/.test(c)],
  ["Runs as administrator (sudo)", (c) => /(^|[\s;&|(])sudo\s/.test(c)],
  ["Stops processes", (c) => /(^|[\s;&|(])(kill|pkill|killall)\s/.test(c) || /\btmux\s+kill-/.test(c)],
  ["Changes background services (launchctl)", (c) => /\blaunchctl\b/.test(c)],
  ["Touches a settings file", (c) => /settings(\.local)?\.json\b/.test(c)],
  ["Runs a script downloaded from the internet", (c) => /\b(curl|wget)\b[^|\n]*\|\s*(sudo\s+)?(ba|z)?sh\b/.test(c)],
  ["Skips a safety check (--execute / --force)", (c) => /(^|\s)--(execute|force|force-with-lease)\b/.test(c)],
  ["Sends an email", (c) => /\b(smtp\w*|sendmail|gmail)\b|\bsend[-_]e?mail\b/i.test(c)],
  ["Installs software", (c) => /\b(npm|pnpm)\s+(install|i|add|ci)\b|\byarn\s+add\b|\bbrew\s+(install|reinstall|upgrade)\b|\bpip3?\s+install\b/.test(c)],
];

// dbWords: the user's own database-writing script names (config dbWriteWords). A command naming one, with no letter
// or digit touching it on either side, counts as the first rule too.
const namesOne = (c, words) => (Array.isArray(words) ? words : []).some((w) => typeof w === "string" && w &&
  new RegExp("(?<![A-Za-z0-9])" + w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![A-Za-z0-9])").test(c));

// Labels of every rule the command matches, in order; [] when none (which is NOT a promise it is safe).
function riskOf(command, dbWords) {
  const c = String(command ?? "");
  return RISKS.filter(([, t], i) => t(c) || (i === 0 && namesOne(c, dbWords))).map(([label]) => label);
}

// Blanks the writer meant the user to fill in before running ("rk_live_PASTE_HERE", "YOUR_API_KEY", "<your-key>"). Run
// sends a block exactly as written, so one of these would run as literal text: the confirm refuses the run and offers to
// send the command back to the lane (run.js). A HEURISTIC like riskOf: a blank it misses still runs as written.
const BLANKS = [
  /(?<![A-Za-z0-9_$])(?:[A-Za-z0-9]+_)*(?:PASTE|REPLACE|INSERT|FILL|CHANGE|YOUR)(?:_[A-Z0-9]+)*_(?:HERE|ME|IN)(?![A-Za-z0-9_])/g,
  /(?<![A-Za-z0-9_${])YOUR_[A-Z0-9]+(?:_[A-Z0-9]+)*(?![A-Za-z0-9_])/g,
  /<(?:paste|your|insert|replace|put|fill)[ _-][^<>\n]{1,60}>/gi,
];
// Each distinct blank, in the order found; [] when none.
function blanksOf(command) {
  const c = String(command ?? ""), found = [];
  for (const re of BLANKS) for (const m of c.matchAll(re)) found.push([m.index, m[0]]);
  found.sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const [, w] of found) if (!out.some((o) => o.includes(w) || w.includes(o))) out.push(w);
  return out.slice(0, 5);
}
// What Switchboard sends the lane when the user sends such a command back (the user's click; run.js).
function blankMessage(blanks) {
  const list = blanks.map((b) => `"${b}"`).join(", ");
  return `Switchboard did not run your command: it has a blank for me to fill in (${list}). Run sends a block exactly as written. ` +
    `Give me one command that runs as written and asks me for the value itself. For a secret, in zsh: read -rs "V?Paste the secret key: " and then use "$V" ` +
    `(the prompt must name it a password, secret, token, PIN or API key and end in a colon, so I get a hidden box and the value never shows in chat). ` +
    `For any other value: read "V?Question: ". Never ask me to edit a command before running it.`;
}

// A program path with a space, left unquoted ("/Users/x/Home Server/scripts/save.sh"): the shell runs "/Users/x/Home"
// and fails. A keeper report 2026-12-19. For each line's first command word that looks like a path and is not on disk,
// joins it with the words after it until one is; returns each such path (at most 5), [] when none. exists(path) is the
// caller's (main: fs, against the run's folder), so this stays pure. Never flags a path that exists as written.
function spacedPathsOf(command, exists) {
  const out = [];
  for (const raw of String(command ?? "").split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const words = line.split(/\s+/);
    let i = 0;
    while (i < words.length && ENV_ASSIGN.test(words[i])) i++;
    const w = words[i] || "";
    if (!/^(\/|~\/|\.{1,2}\/)/.test(w) || /["'\\]/.test(w)) continue;
    try { if (exists(w)) continue; } catch { continue; }
    for (let j = i + 1, p = w; j < words.length && j < i + 12; j++) {
      p += " " + words[j];
      let hit = false;
      try { hit = !!exists(p); } catch {}
      if (hit) { if (!out.includes(p)) out.push(p); break; }
    }
  }
  return out.slice(0, 5);
}
// What Switchboard sends the lane when the user sends such a command back (the user's click; run.js).
function spacedMessage(paths) {
  const list = paths.map((x) => `"${x}"`).join(", ");
  return `Switchboard did not run your command: a path with a space is not quoted (${list}), so the shell would run only the part before the space. ` +
    `Send it again in its own fenced bash block with the path in double quotes.`;
}

const api = { isShellBlock, isProseBlock, commandFromBlock, riskOf, blanksOf, blankMessage, spacedPathsOf, spacedMessage };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRShell = api;
}
