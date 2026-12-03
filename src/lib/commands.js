"use strict";
// The slash-command list for one agent: built-ins that simply run, then skills and custom commands from
// ~/.claude and the agent's project (its cwd). Read in main, cached by mtime; the renderer gets only
// { name, description, kind }.

const fs = require("fs");
const path = require("path");

// Built-ins that run without a menu in Claude Code 2.1.285 (docs: code.claude.com/docs/en/commands, read
// 2026-11-04). Left out: anything that opens a picker, dialog or settings tab (/model also saves the default
// for every new session), sign-in, toggles, mode changes, and commands that write files or settings.
const BUILTINS = [
  ["compact", "Free up context by summarizing the conversation so far"],
  ["clear", "Start a new conversation with empty context"],
  ["context", "Show context usage as a colored grid"],
  ["recap", "A one-line summary of this session"],
  ["list-agents", "List the agents and sessions it can message"],
  ["reload-skills", "Re-scan skills and commands changed on disk"],
  // Control Room's own: opens the Connectors sheet, never sent to the agent (SPEC § "/mcp in Control Room").
  ["mcp", "Connectors"],
].map(([name, description]) => ({ name, description, kind: "built-in" }));

// Never offered, even when a skill or command file carries the name: the built-in would win and open a menu.
const INTERACTIVE = new Set(["model", "config", "settings", "resume", "continue", "agents", "permissions", "allowed-tools",
  "login", "logout", "help", "status", "doctor", "hooks", "ide", "memory", "export", "rewind", "checkpoint",
  "undo", "tasks", "bashes", "theme", "plugin", "plugins", "skills", "stats", "vim", "bug", "feedback", "init",
  "statusline", "terminal-setup", "privacy-settings", "release-notes", "keybindings", "add-dir", "cd", "exit", "quit",
  "fast", "plan", "effort", "tui", "sandbox", "voice", "focus", "copy", "branch", "fork", "teleport", "tp", "restart",
  "background", "stop", "btw", "workflows", "output-style", "remote-control", "rate-limit-options", "upgrade",
  "usage-credits", "artifacts", "import", "powerup", "mobile", "desktop", "app", "chrome", "advisor", "autocompact",
  "goal", "color", "rename", "scroll-speed", "install-github-app", "install-slack-app", "remote-env", "web-setup"]);

const HEAD_BYTES = 16 << 10; // frontmatter and first line only
const NAME_RE = /^[a-z0-9][\w.:-]{0,63}$/i;

function oneLine(s, n = 140) {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n - 1) + "…" : t;
}

function unquote(v) {
  const t = v.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) return t.slice(1, -1);
  return t;
}

// "---\nkey: value\n---\nbody" → { fields, body }. Handles quoted values, `>` / `|` blocks and indented
// continuation lines; anything it cannot read is simply not a field.
function parseFrontmatter(text) {
  const src = String(text ?? "").replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  const m = src.match(/^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/);
  if (!m) return { fields: {}, body: src };
  const fields = {};
  let cur = null;
  for (const line of m[1].split("\n")) {
    const kv = line.match(/^([A-Za-z][\w-]*):[ \t]*(.*)$/);
    if (kv) {
      cur = kv[1].toLowerCase();
      fields[cur] = /^[>|][+-]?$/.test(kv[2].trim()) ? "" : unquote(kv[2]);
    } else if (cur && /^\s+\S/.test(line)) {
      fields[cur] = (fields[cur] ? fields[cur] + " " : "") + line.trim();
    } else if (line.trim()) cur = null;
  }
  return { fields, body: src.slice(m[0].length) };
}

// The first line of the body that says something: headings lose their #s.
function firstLine(body) {
  for (const l of String(body ?? "").split("\n")) {
    const t = l.replace(/^#+\s*/, "").trim();
    if (t && !/^(---|```|<!--)/.test(t)) return t;
  }
  return "";
}

function readHead(file) {
  const fd = fs.openSync(file, "r");
  try {
    const buf = Buffer.alloc(HEAD_BYTES);
    return buf.toString("utf8", 0, fs.readSync(fd, buf, 0, HEAD_BYTES, 0));
  } finally { fs.closeSync(fd); }
}

// One file → { name, description } or null (hidden from the / menu, unnamed, or unreadable).
function entryFrom(text, fallbackName, isSkill) {
  const { fields, body } = parseFrontmatter(text);
  if (String(fields["user-invocable"] || "").toLowerCase() === "false") return null;
  const name = (isSkill && fields.name && NAME_RE.test(fields.name.trim()) ? fields.name.trim() : fallbackName);
  if (!NAME_RE.test(name) || INTERACTIVE.has(name.toLowerCase())) return null;
  return { name, description: oneLine(fields.description || firstLine(body)) };
}

function safeDir(dir) {
  try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
}

class CommandReader {
  constructor({ home }) { this.home = home; this.cache = new Map(); } // file -> { mtimeMs, entry }

  entry(file, name, isSkill) {
    let st;
    try { st = fs.statSync(file); } catch { this.cache.delete(file); return null; }
    if (!st.isFile()) return null;
    const hit = this.cache.get(file);
    if (hit && hit.mtimeMs === st.mtimeMs) return hit.entry;
    let entry = null;
    try { entry = entryFrom(readHead(file), name, isSkill); } catch { entry = null; }
    this.cache.set(file, { mtimeMs: st.mtimeMs, entry });
    return entry;
  }

  // <root>/.claude/skills/<dir>/SKILL.md
  skills(root, kind) {
    const dir = path.join(root, ".claude", "skills");
    return safeDir(dir).filter((d) => d.isDirectory() || d.isSymbolicLink())
      .map((d) => this.entry(path.join(dir, d.name, "SKILL.md"), d.name, true))
      .filter(Boolean).map((e) => ({ ...e, kind }));
  }

  // <root>/.claude/commands/**/*.md; a subfolder becomes a "folder:" prefix (Claude Code's naming).
  commands(root, kind) {
    const out = [];
    const walk = (dir, prefix, depth) => {
      for (const d of safeDir(dir)) {
        const p = path.join(dir, d.name);
        if (d.isDirectory() && depth < 3) walk(p, prefix + d.name + ":", depth + 1);
        else if (d.name.endsWith(".md")) { const e = this.entry(p, prefix + d.name.slice(0, -3), false); if (e) out.push({ ...e, kind }); }
      }
    };
    walk(path.join(root, ".claude", "commands"), "", 0);
    return out;
  }

  // Built-ins first, then personal and project skills and commands, each A–Z; the first of a name wins
  // (Claude Code: built-ins cannot be overridden, a skill beats a command, personal beats project).
  list(cwd) {
    const project = typeof cwd === "string" && path.isAbsolute(cwd) && path.resolve(cwd) !== path.resolve(this.home) ? cwd : null;
    const az = (l) => l.sort((a, b) => a.name.localeCompare(b.name));
    const groups = [BUILTINS, az(this.skills(this.home, "skill")), az(this.commands(this.home, "command"))];
    if (project) groups.push(az(this.skills(project, "project skill")), az(this.commands(project, "project command")));
    const seen = new Set(), out = [];
    for (const g of groups) for (const e of g) {
      const k = e.name.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ name: e.name, description: e.description, kind: e.kind });
    }
    return out;
  }
}


// Real commands that list() leaves out (pickers, dialogs) but that are still commands, never the user's typo.
const OTHER_REAL = new Set(["review", "security-review", "pr-comments", "cost", "loop", "schedule", "simplify", "code-review", "insights", "agents"]);
const editDistance = (a, b) => {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
};

// A message that starts with a slash word Claude Code does not know ("/clewar"): Claude Code hands it to the lane as
// an ordinary message, and the chat draws it like a command (ruled 2026-11-10 10:47 AM CST, lane G). list: this
// agent's list(). → the refusal text, or null (not a slash word, or a real command). A path ("/tmp/…") is not a word.
function unknownCommand(text, list) {
  const m = /^\/([a-z][\w:-]*)(\s|$)/i.exec(String(text ?? "").trim());
  if (!m) return null;
  const name = m[1].toLowerCase(), names = (list || []).map((c) => String(c.name || "").toLowerCase());
  if (names.includes(name) || INTERACTIVE.has(name) || OTHER_REAL.has(name)) return null;
  let best = null, bestD = 3;
  for (const n of names) { const dd = editDistance(name, n); if (dd < bestD) { best = n; bestD = dd; } }
  return `Not sent: /${m[1]} isn't a command.${best ? ` Did you mean /${best}?` : ""} Send it again to send it anyway.`;
}

module.exports = { unknownCommand, CommandReader, BUILTINS, INTERACTIVE, parseFrontmatter, entryFrom, firstLine };
