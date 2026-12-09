#!/usr/bin/env node
"use strict";
// The keeper's 60-day deny list (src/keeper/lean-start.md, SPEC "Lean start"): reads this Mac's Claude Code transcripts
// (~/.claude/projects, every .jsonl below it, helpers included) and prints which connector tools were offered and never
// called in the last 60 days. Reads tool names only, never message text.
//
//   node src/bin/lean-unused.js          → prints the answer as JSON, changes nothing
//   node src/bin/lean-unused.js --write  → also merges it into ~/.control-room/lean-extra.json (backup first, then
//                                          read back); refused while the transcripts reach back less than 60 days
//   --keep "n8n,Canva"   connectors (or mcp__ tool names) the user keeps although unused
//   --deny "Slack"     connectors the user turns off whole although an agent used them
//   Both apply to the printed answer and to --write; a name that matches no offered connector refuses the write.
//
// Claude Code deletes transcripts older than its cleanupPeriodDays (30 unless set), so a Mac on the default never
// reaches 60: the answer prints that setting so the keeper can offer to raise it.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const readline = require("node:readline");
const L = require("../lib/leanstart");

const HOME = os.homedir();
const PROJECTS = path.join(HOME, ".claude", "projects");
const CR_DIR = path.join(HOME, ".control-room");

function transcripts(dir, out = []) {
  let ents = [];
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) transcripts(p, out);
    else if (e.isFile() && e.name.endsWith(".jsonl")) out.push(p);
  }
  return out;
}

// One transcript → { at, offered, called }. Only lines that can hold a tool name are parsed.
async function readOne(file, at, recent) {
  const offered = new Set(), called = new Set();
  if (recent) {
    const rl = readline.createInterface({ input: fs.createReadStream(file, "utf8"), crlfDelay: Infinity });
    for await (const line of rl) {
      const delta = line.includes('"deferred_tools_delta"'), use = line.includes('"tool_use"');
      if (!delta && !use) continue;
      let o;
      try { o = JSON.parse(line); } catch { continue; }
      const a = o && o.attachment;
      if (delta && a && a.type === "deferred_tools_delta") for (const n of a.addedNames || []) offered.add(n);
      const content = o && o.message && Array.isArray(o.message.content) ? o.message.content : [];
      for (const c of content) if (c && c.type === "tool_use" && typeof c.name === "string") called.add(c.name);
    }
  }
  return { at, offered: [...offered], called: [...called] };
}

function cleanupDays() {
  try { const v = JSON.parse(fs.readFileSync(path.join(HOME, ".claude", "settings.json"), "utf8")).cleanupPeriodDays; return Number.isFinite(v) ? v : null; } catch { return null; }
}

function listArg(flag) {
  const i = process.argv.indexOf(flag);
  if (i < 0) return [];
  return String(process.argv[i + 1] || "").split(",").map((x) => x.trim()).filter(Boolean);
}

async function main() {
  const write = process.argv.includes("--write");
  const now = Date.now(), since = now - L.UNUSED_DAYS * 24 * 60 * 60 * 1000;
  const sessions = [];
  for (const f of transcripts(PROJECTS)) {
    let at;
    try { at = fs.statSync(f).mtimeMs; } catch { continue; }
    sessions.push(await readOne(f, at, at >= since));
  }
  const u = L.applyPicks(L.unusedTools(sessions, now), { keep: listArg("--keep"), deny: listArg("--deny") });
  const { offered, ...shown } = u;
  const answer = { ...shown, groups: L.groupsOf(u), cleanupPeriodDays: cleanupDays(), extra: L.denyExtra(u) };
  if (!write) { process.stdout.write(JSON.stringify(answer, null, 2) + "\n"); return; }
  if (u.unknown.length) { process.stderr.write(`REFUSED: no offered connector matches ${u.unknown.join(", ")}; nothing written\n`); process.exit(65); }
  if (u.short) { process.stderr.write(`REFUSED: the transcripts reach back ${u.days} days, fewer than ${L.UNUSED_DAYS}; nothing written\n`); process.exit(65); }
  const file = path.join(CR_DIR, L.EXTRA_NAME);
  let text = null;
  try { text = fs.readFileSync(file, "utf8"); } catch { /* none yet */ }
  const { extra, error } = L.parseExtra(text);
  if (error) { process.stderr.write(`REFUSED: ${error}; fix it first, nothing written\n`); process.exit(65); }
  if (text != null) fs.copyFileSync(file, `${file}.bak-${new Date(now).toISOString().slice(0, 10)}`);
  const next = JSON.stringify(L.merge(extra || {}, answer.extra), null, 2) + "\n";
  fs.writeFileSync(`${file}.tmp`, next, { mode: 0o644 });
  fs.renameSync(`${file}.tmp`, file);
  const back = fs.readFileSync(file, "utf8");
  if (back !== next) { process.stderr.write("FAILED: the file read back differently\n"); process.exit(1); }
  process.stdout.write(`WROTE ${file}: ${u.servers.length} connectors off, ${u.deny.length} tools denied (${u.sessions} sessions, ${u.days} days). Control Room installs it at its next start.\n`);
}

main().catch((e) => { process.stderr.write(`FAILED: ${String((e && e.message) || e)}\n`); process.exit(1); });
